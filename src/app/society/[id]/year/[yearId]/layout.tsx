"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { get, ref } from "firebase/database";
import { useAuth } from "@/context/AuthContext";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { AppShell } from "@/components/AppShell";
import { Icon, type IconName } from "@/components/Icon";
import { LockChecks } from "@/components/LockChecks";
import { Alert, Field } from "@/components/ui";
import { Modal } from "@/components/Modal";
import { loadSocietyRecords, ROLE_LABELS } from "@/lib/access";
import { CHART_DEFAULTS, type ChartConfig } from "@/lib/accounts";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { formatDate } from "@/lib/dateFormat";
import { db } from "@/lib/firebase";
import { snapshotForLock } from "@/lib/lockedYear";
import { placesAsLocked } from "@/lib/ownHeads";
import { loadYearToLock } from "@/lib/useYearData";
import { type YearLock, YearAccessProvider, useSocietyAccess } from "@/context/SocietyAccess";

interface YearEntry {
  id: string;
  year: string;
  createdAt: number;
  lock: YearLock | null;
  /** Locked when some lines were still worked out in another way (CHART_DEFAULTS). */
  olderWay: boolean;
}

interface YearRecord {
  year?: string;
  createdAt?: number;
  lock?: YearLock | null;
  chartSnapshot?: ChartConfig | null;
}

// In the order they're used: the summary, then daily work (money in and
// out), monthly work (bills, dues, cash and bank), then reports, the
// year-end and the audit after it. Members are on the society's page (the same for every year).
const SECTIONS: Array<{
  path: string;
  label: string;
  icon: IconName;
  /** Pages shown under this tab (first = where the tab goes). */
  pages?: Array<{ path: string; label: string }>;
}> = [
  { path: "", label: "Summary", icon: "overview" },
  { path: "/transactions", label: "Money in & out", icon: "transactions" },
  {
    path: "/bills",
    label: "Bills",
    icon: "receipt",
    pages: [
      { path: "/bills", label: "Bills" },
      { path: "/demands", label: "Charges & interest" },
    ],
  },
  {
    path: "/ledger",
    label: "Member dues",
    icon: "ledger",
    pages: [
      { path: "/ledger", label: "Each member's account" },
      { path: "/defaulters", label: "Pending dues" },
      { path: "/portal", label: "Member portal" },
      { path: "/no-dues", label: "No dues letter" },
    ],
  },
  {
    path: "/cashbook",
    label: "Cash & bank",
    icon: "book",
    pages: [
      { path: "/cashbook", label: "Cash book" },
      { path: "/bank", label: "Bank check" },
    ],
  },
  {
    path: "/reports",
    label: "Reports",
    icon: "chart",
    pages: [
      { path: "/reports", label: "All reports" },
      { path: "/papers", label: "Letters & papers" },
      { path: "/statements", label: "Statements & checks" },
      { path: "/registers", label: "Registers" },
    ],
  },
  {
    path: "/accounts",
    label: "Year-end & setup",
    icon: "wallet",
    pages: [
      { path: "/accounts", label: "Final accounts" },
      { path: "/last-year", label: "Last year's figures" },
      { path: "/funds", label: "Funds & FDs" },
      { path: "/assets", label: "Assets & depreciation" },
      { path: "/adjustments", label: "Adjustments" },
      { path: "/vendors", label: "Vendors & TDS" },
      { path: "/budget", label: "Budget" },
      { path: "/heads", label: "Income & expense heads" },
    ],
  },
  {
    path: "/audit",
    label: "Audit",
    icon: "check",
    pages: [
      { path: "/audit", label: "For the auditor" },
      { path: "/meetings", label: "Meetings" },
      { path: "/dates", label: "Dates to keep" },
    ],
  },
];

/** Tab of a section path ("/demands" -> Bills). */
const sectionOf = (path: string) =>
  SECTIONS.find((s) =>
    s.pages ? s.pages.some((p) => path.startsWith(p.path)) : s.path === path || (s.path !== "" && path.startsWith(s.path)),
  );

/**
 * Every page of a financial year shares this frame: where you are
 * (Societies › Society › FY), the year's sections as tabs, and a switch to
 * another financial year that keeps you on the same section.
 */
export default function YearLayout({ children }: { children: ReactNode }) {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const pathname = usePathname();
  const router = useRouter();
  const { user } = useAuth();
  const access = useSocietyAccess(societyId);
  const ownerId = access.ownerId;
  const societyName = (access.society?.name as string | undefined) || "";
  const [years, setYears] = useState<YearEntry[] | null>(null);
  const [yearsVersion, setYearsVersion] = useState(0);
  const [lockBusy, setLockBusy] = useState(false);
  const [lockError, setLockError] = useState("");
  const [lockDialog, setLockDialog] = useState<"lock" | "unlock" | null>(null);
  const [lockNote, setLockNote] = useState("");
  const tabsRef = useRef<HTMLElement>(null);
  /** The row of pages under a tab. */
  const pagesRef = useRef<HTMLElement>(null);
  const [moreTabs, setMoreTabs] = useState(false);

  // Fade the right edge while more tabs are hidden off-screen (phones)
  const updateTabsFade = useCallback(() => {
    const el = tabsRef.current;
    if (!el) return;
    setMoreTabs(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  // Keep the current tab, and the current page under it, in view and refresh the fade
  useEffect(() => {
    if (!tabsRef.current) return;
    [tabsRef.current, pagesRef.current].forEach((el) => {
      const active = el?.querySelector<HTMLElement>('[aria-current="page"]');
      if (!el || !active) return;
      const left = active.offsetLeft - el.offsetLeft;
      if (left < el.scrollLeft || left + active.offsetWidth > el.scrollLeft + el.clientWidth) {
        el.scrollTo({ left: Math.max(0, left - 16) });
      }
    });
    const frame = window.requestAnimationFrame(updateTabsFade);
    window.addEventListener("resize", updateTabsFade);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", updateTabsFade);
    };
    // `user`: the tabs only exist once sign-in has been confirmed; `years`: their list takes some of the room
  }, [pathname, user, years, updateTabsFade]);

  useEffect(() => {
    if (!ownerId || !societyId) return;
    let cancelled = false;
    loadSocietyRecords<YearRecord>("financialYears", societyId, ownerId)
      .then((records) => {
        if (cancelled) return;
        const list: YearEntry[] = records.map((value) => ({
          id: value.id,
          year: value.year || "",
          createdAt: value.createdAt || 0,
          lock: value.lock || null,
          olderWay: !!value.lock && (value.chartSnapshot?.defaults ?? 1) < CHART_DEFAULTS,
        }));
        list.sort((a, b) => b.year.localeCompare(a.year));
        setYears(list);
      })
      .catch((error) => {
        console.error("Error loading financial years:", error);
        if (!cancelled) setYears([]);
      });
    return () => {
      cancelled = true;
    };
  }, [ownerId, societyId, yearsVersion]);

  const accessReload = access.reload;
  const reloadAccess = useCallback(() => {
    accessReload();
    setYearsVersion((v) => v + 1);
  }, [accessReload]);

  const base = `/society/${societyId}/year/${yearId}`;
  const section = pathname.startsWith(base) ? pathname.slice(base.length) : "";
  const activeSection = sectionOf(section);
  const yearList = years || [];
  const current = yearList.find((y) => y.id === yearId);
  const yearLabel = current ? `FY ${current.year}` : "Financial year";
  const lock = current?.lock || null;
  // Without access there is no owner whose years could be read: the page says so.
  const ready = !access.loading && (years !== null || !ownerId);
  const yearAccess = {
    ready,
    ownerId,
    role: access.role,
    canEdit: ready && access.canEdit && !lock,
    canEditSociety: ready && access.canEdit,
    canManage: ready && access.canManage,
    lock,
    societyName,
    yearLabel: current?.year || "",
    reload: reloadAccess,
  };

  const switchYear = (id: string) => {
    if (id && id !== yearId) {
      router.push(`/society/${societyId}/year/${id}${section}`);
    }
  };

  const openLock = (mode: "lock" | "unlock") => {
    setLockNote("");
    setLockError("");
    setLockDialog(mode);
  };

  const saveLock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !lockDialog) return;
    const locking = lockDialog === "lock";
    const note = lockNote.trim();
    if (!locking && !note) {
      setLockError("Please give a reason for unlocking.");
      return;
    }
    setLockBusy(true);
    setLockError("");
    try {
      const value: YearLock | null = locking
        ? { lockedAt: Date.now(), lockedBy: user.uid, lockedByEmail: user.email || "", note }
        : null;
      // Read now, not taken from what this page loaded when it was opened: an
      // asset, a fund or a head's treatment may have been saved since. The
      // locked year keeps the setup its accounts were made with, and all else
      // they were printed with that goes on changing: deposits, shares,
      // members, last year's figures.
      const snapshot = locking ? snapshotForLock(await loadYearToLock(societyId, yearId, access.ownerId || user.uid), Date.now()) : null;
      // Unlocked, it goes by the society's setup again, where a head may have another place by now.
      const kept = locking
        ? {}
        : placesAsLocked(
            {
              chartSnapshot: (await get(ref(db, `financialYears/${yearId}/chartSnapshot`))).val() as ChartConfig | null,
              headPlaces: (await get(ref(db, `financialYears/${yearId}/headPlaces`))).val() as Record<string, string> | null,
            },
            (await get(ref(db, `societies/${societyId}/accounts`))).val() as ChartConfig | null,
          );
      await saveChanges(
        {
          [`financialYears/${yearId}/lock`]: value,
          [`financialYears/${yearId}/chartSnapshot`]: snapshot,
        },
        {
          societyId,
          yearId,
          action: locking ? "lock" : "unlock",
          entity: "year",
          entityId: yearId,
          summary: `${locking ? "Locked" : "Unlocked"} ${yearLabel}${note ? ` – ${note}` : ""}`,
          before: lock,
          after: value,
        },
      );
      if (Object.keys(kept).length) {
        // A save of its own: the database lets nothing into a year until its lock is off.
        const heads = [...new Set(Object.keys(kept).map((key) => decodeURIComponent(key).replace(/^(income|expense|demand):/, "")))].join(", ");
        const keep = () =>
          saveChanges(Object.fromEntries(Object.entries(kept).map(([key, place]) => [`financialYears/${yearId}/headPlaces/${key}`, place])), {
            societyId,
            yearId,
            action: "update",
            entity: "accounts",
            entityId: yearId,
            summary: `${yearLabel} keeps the place its heads had when it was locked: ${heads}`,
            after: kept,
          });
        await keep()
          .catch(keep)
          .catch(() => alert(`${yearLabel} is unlocked. But where ${heads} stood when it was locked couldn't be saved: look at it in Income & expense heads.`));
      }
      setLockDialog(null);
      reloadAccess();
    } catch (error) {
      setLockError(saveErrorMessage(error));
    } finally {
      setLockBusy(false);
    }
  };

  return (
    <ProtectedRoute>
      <AppShell
        crumbs={[
          { label: "Societies", href: "/home" },
          { label: societyName || "Society", href: `/society/${societyId}` },
          { label: yearLabel },
        ]}
        subheader={
          <div className="border-t border-slate-100 bg-white">
            <div className="mx-auto flex max-w-6xl items-center gap-2 px-2 sm:px-4">
              <nav
                ref={tabsRef}
                onScroll={updateTabsFade}
                aria-label="Sections of this financial year"
                className="no-scrollbar -mb-px flex min-w-0 flex-1 overflow-x-auto"
                style={
                  moreTabs
                    ? {
                        maskImage:
                          "linear-gradient(to right, #000 calc(100% - 48px), transparent)",
                        WebkitMaskImage:
                          "linear-gradient(to right, #000 calc(100% - 48px), transparent)",
                      }
                    : undefined
                }
              >
                {SECTIONS.map((s) => {
                  const active = activeSection === s;
                  return (
                    <Link
                      key={s.path}
                      href={`${base}${s.path}`}
                      aria-current={active ? "page" : undefined}
                      className={`flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 py-3 text-sm font-semibold transition-colors ${
                        active
                          ? "border-blue-600 text-blue-700"
                          : "border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-900"
                      }`}
                    >
                      <Icon name={s.icon} className="h-4 w-4" />
                      {s.label}
                    </Link>
                  );
                })}
              </nav>
              {yearList.length > 1 && (
                <label className="hidden shrink-0 items-center gap-2 py-2 text-sm text-slate-500 sm:flex">
                  <select
                    value={yearId}
                    onChange={(e) => switchYear(e.target.value)}
                    className="input h-9 min-h-0 w-auto py-1 pr-8 text-sm font-semibold"
                    aria-label="Switch financial year"
                  >
                    {yearList.map((y) => (
                      <option key={y.id} value={y.id}>
                        FY {y.year}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            {activeSection?.pages && (
              <div className="border-t border-slate-100 bg-slate-50/70">
                <nav
                  ref={pagesRef}
                  aria-label={`${activeSection.label} pages`}
                  className="no-scrollbar mx-auto flex max-w-6xl gap-1 overflow-x-auto px-2 py-1.5 sm:px-4"
                >
                  {activeSection.pages.map((p) => {
                    const on = section.startsWith(p.path);
                    return (
                      <Link
                        key={p.path}
                        href={`${base}${p.path}`}
                        aria-current={on ? "page" : undefined}
                        className={`shrink-0 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                          on
                            ? "bg-white text-blue-700 shadow-sm ring-1 ring-slate-200"
                            : "text-slate-600 hover:bg-white hover:text-slate-900"
                        }`}
                      >
                        {p.label}
                      </Link>
                    );
                  })}
                </nav>
              </div>
            )}
            {yearList.length > 1 && (
              <div className="border-t border-slate-100 px-4 py-2 sm:hidden">
                <select
                  value={yearId}
                  onChange={(e) => switchYear(e.target.value)}
                  className="input h-9 min-h-0 py-1 text-sm font-semibold"
                  aria-label="Switch financial year"
                >
                  {yearList.map((y) => (
                    <option key={y.id} value={y.id}>
                      FY {y.year}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        }
      >
        <YearAccessProvider value={yearAccess}>
          {ready && (lock || access.role === "viewer") && (
            <div className="no-print mx-auto max-w-6xl px-4 pt-4 sm:px-6">
              {lock ? (
                <Alert
                  tone="info"
                  title={`${yearLabel} is locked`}
                  action={
                    access.canManage ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={lockBusy}
                        onClick={() => openLock("unlock")}
                      >
                        <Icon name="key" /> Unlock
                      </button>
                    ) : undefined
                  }
                >
                  Locked on {formatDate(lock.lockedAt)}
                  {lock.lockedByEmail ? ` by ${lock.lockedByEmail}` : ""}
                  {lock.note ? ` – ${lock.note}` : ""}. Its entries can be viewed, printed and downloaded,
                  but not changed.
                </Alert>
              ) : access.role === "viewer" ? (
                <Alert tone="info" title={`${ROLE_LABELS.viewer} access`}>
                  You can see, print and download everything in this society, but not change it.
                </Alert>
              ) : null}
            </div>
          )}
          {ready && !access.role ? (
            <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
              <Alert tone="warning" title="No access">
                {access.error ||
                  "This society hasn't been shared with you. Ask its owner to share it with your email address."}
              </Alert>
            </div>
          ) : (
            children
          )}
          {ready && access.canManage && !lock && current && (
            <YearLockButton busy={lockBusy} onLock={() => openLock("lock")} />
          )}
          <Modal
            isOpen={lockDialog !== null}
            onClose={() => setLockDialog(null)}
            title={lockDialog === "lock" ? `Lock ${yearLabel}?` : `Unlock ${yearLabel}?`}
            description={
              lockDialog === "lock"
                ? "Nobody can add, change or delete this year's entries, charges or opening balances until it is unlocked. Do this after the accounts are audited. Bank clearing dates can still be marked. What is changed later in Members, in the society's name and address or in the year before doesn't change what this year prints."
                : "Entries can be changed again. The year then prints with today's name, address and bank of the society, and goes by today's list of members, deposits and last year's figures. This stays so when you lock it again. The unlock and its reason are kept in the activity log."
            }
          >
            <form onSubmit={saveLock} className="space-y-4">
              {lockDialog === "lock" && (
                <LockChecks societyId={societyId} yearId={yearId} onLeave={() => setLockDialog(null)} />
              )}
              {lockDialog === "unlock" && current?.olderWay && (
                <Alert tone="warning">
                  When this year was locked, some lines were worked out in another way than today. Its accounts can print differently once it is
                  unlocked: print them first, to compare.
                </Alert>
              )}
              <Field
                label={lockDialog === "lock" ? "Note (optional)" : "Reason"}
                htmlFor="lock-note"
                required={lockDialog === "unlock"}
                hint={lockDialog === "lock" ? "e.g. Audited by M/s ABC & Co. on 15/07/2026" : undefined}
                error={lockError || undefined}
              >
                <input
                  id="lock-note"
                  className="input"
                  value={lockNote}
                  onChange={(e) => setLockNote(e.target.value)}
                  maxLength={200}
                />
              </Field>
              <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                <button type="button" className="btn btn-secondary" onClick={() => setLockDialog(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={lockBusy}>
                  <Icon name="key" /> {lockBusy ? "Saving…" : lockDialog === "lock" ? "Lock year" : "Unlock year"}
                </button>
              </div>
            </form>
          </Modal>
        </YearAccessProvider>
      </AppShell>
    </ProtectedRoute>
  );
}

/** Small "Lock year" link at the foot of every page of an unlocked year (owner only). */
function YearLockButton({ busy, onLock }: { busy: boolean; onLock: () => void }) {
  return (
    <div className="no-print mx-auto max-w-6xl px-4 pb-8 sm:px-6">
      <button type="button" className="link text-sm" disabled={busy} onClick={onLock}>
        <Icon name="key" className="mr-1 inline h-4 w-4" />
        Lock this year after the audit
      </button>
    </div>
  );
}
