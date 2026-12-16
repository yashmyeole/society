"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { ref, get } from "firebase/database";
import { db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { AppShell } from "@/components/AppShell";
import { Icon, type IconName } from "@/components/Icon";

interface YearEntry {
  id: string;
  year: string;
  createdAt: number;
}

interface YearRecord {
  year?: string;
  societyId?: string;
  userId?: string;
  createdAt?: number;
}

const SECTIONS: Array<{
  path: string;
  label: string;
  icon: IconName;
  /** Pages shown under this tab (first = where the tab goes). */
  pages?: Array<{ path: string; label: string }>;
}> = [
  { path: "", label: "Overview", icon: "overview" },
  { path: "/transactions", label: "Transactions", icon: "transactions" },
  { path: "/cashbook", label: "Cashbook", icon: "book" },
  {
    path: "/ledger",
    label: "Ledger",
    icon: "ledger",
    pages: [
      { path: "/ledger", label: "Member ledgers" },
      { path: "/defaulters", label: "Defaulters" },
    ],
  },
  {
    path: "/bills",
    label: "Billing",
    icon: "receipt",
    pages: [
      { path: "/bills", label: "Bills" },
      { path: "/demands", label: "Demands & interest" },
    ],
  },
  { path: "/members", label: "Members", icon: "users" },
  { path: "/reports", label: "Reports", icon: "chart" },
];

/** Tab of a section path ("/demands" -> Billing). */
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
  const [societyName, setSocietyName] = useState("");
  const [years, setYears] = useState<YearEntry[]>([]);
  const tabsRef = useRef<HTMLElement>(null);
  const [moreTabs, setMoreTabs] = useState(false);

  // Fade the right edge while more tabs are hidden off-screen (phones)
  const updateTabsFade = useCallback(() => {
    const el = tabsRef.current;
    if (!el) return;
    setMoreTabs(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  // Keep the current tab in view and refresh the fade
  useEffect(() => {
    const el = tabsRef.current;
    if (!el) return;
    const active = el.querySelector<HTMLElement>('[aria-current="page"]');
    if (active) {
      const left = active.offsetLeft - el.offsetLeft;
      if (left < el.scrollLeft || left + active.offsetWidth > el.scrollLeft + el.clientWidth) {
        el.scrollTo({ left: Math.max(0, left - 16) });
      }
    }
    const frame = window.requestAnimationFrame(updateTabsFade);
    window.addEventListener("resize", updateTabsFade);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", updateTabsFade);
    };
    // `user`: the tabs only exist once sign-in has been confirmed
  }, [pathname, user, updateTabsFade]);

  useEffect(() => {
    if (!user || !societyId) return;
    let cancelled = false;
    (async () => {
      try {
        const societySnap = await get(ref(db, `societies/${societyId}`));
        if (!cancelled && societySnap.exists()) {
          setSocietyName((societySnap.val() as { name?: string }).name || "");
        }
        const yearsSnap = await get(ref(db, "financialYears"));
        const list: YearEntry[] = [];
        if (yearsSnap.exists()) {
          Object.entries(yearsSnap.val() as Record<string, YearRecord>).forEach(
            ([key, value]) => {
              if (value.societyId === societyId && value.userId === user.uid) {
                list.push({
                  id: key,
                  year: value.year || "",
                  createdAt: value.createdAt || 0,
                });
              }
            },
          );
        }
        list.sort((a, b) => b.year.localeCompare(a.year));
        if (!cancelled) setYears(list);
      } catch (error) {
        console.error("Error loading financial year:", error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, societyId, yearId]);

  const base = `/society/${societyId}/year/${yearId}`;
  const section = pathname.startsWith(base) ? pathname.slice(base.length) : "";
  const activeSection = sectionOf(section);
  const current = years.find((y) => y.id === yearId);
  const yearLabel = current ? `FY ${current.year}` : "Financial year";

  const switchYear = (id: string) => {
    if (id && id !== yearId) {
      router.push(`/society/${societyId}/year/${id}${section}`);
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
                      className={`flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-sm font-semibold transition-colors ${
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
              {years.length > 1 && (
                <label className="hidden shrink-0 items-center gap-2 py-2 text-sm text-slate-500 sm:flex">
                  <span className="sr-only sm:not-sr-only">Year</span>
                  <select
                    value={yearId}
                    onChange={(e) => switchYear(e.target.value)}
                    className="input h-9 min-h-0 w-auto py-1 pr-8 text-sm font-semibold"
                    aria-label="Switch financial year"
                  >
                    {years.map((y) => (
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
            {years.length > 1 && (
              <div className="border-t border-slate-100 px-4 py-2 sm:hidden">
                <select
                  value={yearId}
                  onChange={(e) => switchYear(e.target.value)}
                  className="input h-9 min-h-0 py-1 text-sm font-semibold"
                  aria-label="Switch financial year"
                >
                  {years.map((y) => (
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
        {children}
      </AppShell>
    </ProtectedRoute>
  );
}
