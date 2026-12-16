"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { SendButtons } from "@/components/SendButtons";
import { Alert, Badge, EmptyState, PageHeader, PageLoader, StatCard } from "@/components/ui";
import { useAuth } from "@/context/AuthContext";
import { useYearAccess } from "@/context/SocietyAccess";
import { isPermissionError, saveChanges, saveErrorMessage } from "@/lib/audit";
import { formatDate } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";
import {
  formatMemberLocation,
  hasAnyDemand,
  isStatementRelevant,
  orderMembersByFlat,
} from "@/lib/memberDues";
import {
  NEEDS_PUBLISHING,
  type PortalEntry,
  applyPortalUpdates,
  type PortalStatus,
  dueOn,
  portalEmail,
  portalInviteMessage,
  portalStatus,
  publishUpdates,
  removeYearUpdates,
  statementFingerprint,
} from "@/lib/memberPortal";
import { type PublicStatement, buildPublicStatement } from "@/lib/publicStatement";
import { type SendVia, type SentMark, sentLabel } from "@/lib/send";
import { type SocietyProfile, paymentDetailLines } from "@/lib/society";
import type { MemberStatement } from "@/lib/memberDues";
import { type YearMember, useYearData } from "@/lib/useYearData";

type Filter = "all" | "todo" | "email";

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "all", label: "All" },
  { id: "todo", label: "To publish" },
  { id: "email", label: "Without an e-mail" },
];

const REFUSED =
  "The database refused this. The database rules with the member portal may not be published yet: publish database.rules.json in the Firebase console (Realtime Database → Rules), then try again.";

function StatusCell({ status, at }: { status: PortalStatus; at: number | null }) {
  const when = at ? formatDate(at) : "";
  switch (status) {
    case "current":
      return (
        <>
          <Badge tone="green">Up to date</Badge>
          {when && <span className="mt-0.5 block text-xs text-slate-500">Published {when}</span>}
        </>
      );
    case "changed":
      return (
        <>
          <Badge tone="amber">Changed</Badge>
          {when && <span className="mt-0.5 block text-xs text-slate-500">Since {when}</span>}
        </>
      );
    case "new":
      return <Badge>Not published</Badge>;
    case "moved":
      return (
        <>
          <Badge tone="amber">E-mail changed</Badge>
          <span className="mt-0.5 block text-xs text-slate-500">Moves to the new e-mail</span>
        </>
      );
    case "remove":
      return (
        <>
          <Badge tone="amber">E-mail removed</Badge>
          <span className="mt-0.5 block text-xs text-slate-500">Will be taken off</span>
        </>
      );
    case "bad-email":
      return <Badge tone="red">E-mail can&apos;t be used</Badge>;
    default:
      return <span className="text-sm text-slate-500">No e-mail</span>;
  }
}

/** The copy of a member's statement that goes to the portal. */
function memberCopy(
  books: {
    societyId: string;
    yearId: string;
    yearLabel: string;
    society: SocietyProfile;
    statements: Map<string, MemberStatement>;
  },
  member: YearMember,
  at: number,
  by: string,
): PublicStatement | null {
  const statement = books.statements.get(member.id);
  if (!statement) return null;
  return buildPublicStatement({
    societyId: books.societyId,
    yearId: books.yearId,
    yearLabel: books.yearLabel,
    society: books.society,
    paymentLines: paymentDetailLines(books.society),
    statement,
    location: formatMemberLocation(member),
    by,
    now: at,
  });
}

const ACTION_LABELS: Partial<Record<PortalStatus, string>> = {
  new: "Publish",
  changed: "Update",
  moved: "Move",
  remove: "Take off",
};

/** Publish members' statements for them to see after signing in. */
export default function MemberPortalPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const data = useYearData(societyId, yearId);
  const { user } = useAuth();
  const { canEditSociety } = useYearAccess();
  const [now] = useState(() => Date.now());
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  // Changes saved on this page, shown without loading everything again.
  const [saved, setSaved] = useState<Array<Record<string, unknown>>>([]);
  const yearLabel = data.year?.year || "";

  const entries = useMemo(
    () => applyPortalUpdates(data.societyRecord.portal as Record<string, PortalEntry>, societyId, saved),
    [data.societyRecord, societyId, saved],
  );
  const books = useMemo(
    () => ({ societyId, yearId, yearLabel, society: data.society, statements: data.statements }),
    [societyId, yearId, yearLabel, data.society, data.statements],
  );

  const rows = useMemo(
    () =>
      orderMembersByFlat(data.members).flatMap((member) => {
        const statement = data.statements.get(member.id);
        const copy = memberCopy(books, member, now, "");
        if (!statement || !copy || !isStatementRelevant(statement, yearLabel)) return [];
        const entry = entries[member.id];
        const status = portalStatus({
          entry,
          yearId,
          savedEmail: member.email,
          fingerprint: statementFingerprint(copy),
        });
        return [{ member, status, entry, due: dueOn(copy, now), at: entry?.years?.[yearId]?.at ?? null }];
      }),
    [data.members, data.statements, books, entries, yearId, yearLabel, now],
  );

  const todo = rows.filter((r) => NEEDS_PUBLISHING.has(r.status));
  const publishedCount = rows.filter((r) => r.status === "current" || r.status === "changed").length;
  const withoutEmail = rows.filter((r) => r.status === "no-email" || r.status === "bad-email").length;
  const publishedThisYear = Object.values(entries).filter((e) => e?.email && e.years?.[yearId]).length;
  const signupUrl = `${typeof window === "undefined" ? "" : window.location.origin}/signup`;

  const shown = rows.filter((r) => {
    if (filter === "todo" && !NEEDS_PUBLISHING.has(r.status)) return false;
    if (filter === "email" && r.status !== "no-email" && r.status !== "bad-email") return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      r.member.name.toLowerCase().includes(q) ||
      formatMemberLocation(r.member).toLowerCase().includes(q) ||
      (r.member.email || "").toLowerCase().includes(q)
    );
  });

  const failed = (err: unknown) => setError(isPermissionError(err) ? REFUSED : saveErrorMessage(err));

  const publish = async (targets: typeof rows) => {
    if (!user || !targets.length) return;
    const at = Date.now();
    const { updates, published, removed } = publishUpdates({
      societyId,
      yearId,
      entries,
      items: targets.map((r) => ({
        memberId: r.member.id,
        savedEmail: r.member.email,
        statement: portalEmail(r.member.email) ? memberCopy(books, r.member, at, user.uid) : null,
      })),
      byEmail: user.email || null,
      now: at,
    });
    if (!Object.keys(updates).length) return;
    const one = targets.length === 1 ? targets[0].member : null;
    const who = one ? [formatMemberLocation(one), one.name].filter(Boolean).join(" ") : "";
    const parts = [
      published && `published ${one ? `the statement of ${who}` : `${published} members' statements`}`,
      removed && `took ${removed === 1 ? "1 copy" : `${removed} copies`} off${one && !published ? ` for ${who}` : ""}`,
    ].filter(Boolean);
    const summary = `Member portal, FY ${yearLabel}: ${parts.join(", ")}`;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await saveChanges(updates, {
        societyId,
        yearId,
        action: published ? "publish" : "unshare",
        entity: "portal",
        entityId: one?.id || null,
        summary,
        after: { published, removed },
      });
      setSaved((before) => [...before, updates]);
      setNotice(summary.replace(/^Member portal, FY [^:]+: /, "Done: ") + ".");
    } catch (err) {
      failed(err);
    } finally {
      setBusy(false);
    }
  };

  const removeYear = async () => {
    const updates = removeYearUpdates(societyId, yearId, entries);
    const count = publishedThisYear;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await saveChanges(updates, {
        societyId,
        yearId,
        action: "unshare",
        entity: "portal",
        summary: `Took the FY ${yearLabel} statements off the member portal (${count} ${count === 1 ? "member" : "members"})`,
        after: { removed: count },
      });
      setSaved((before) => [...before, updates]);
      setConfirmRemove(false);
      setNotice(`Done: members no longer see FY ${yearLabel}.`);
    } catch (err) {
      setConfirmRemove(false);
      failed(err);
    } finally {
      setBusy(false);
    }
  };

  const recordInvite = async (member: YearMember, via: SendVia, due: number) => {
    if (!user || !canEditSociety) return;
    const mark: SentMark = { at: Date.now(), via, byEmail: user.email || null, total: due };
    const updates = { [`societies/${societyId}/portal/${member.id}/invited`]: mark };
    try {
      await saveChanges(
        updates,
        {
          societyId,
          yearId,
          action: "send",
          entity: "portal",
          entityId: member.id,
          summary: `Invited ${[formatMemberLocation(member), member.name].filter(Boolean).join(" ")} to the member portal`,
          after: mark,
        },
      );
      setSaved((before) => [...before, updates]);
    } catch (err) {
      failed(err);
    }
  };

  if (data.loading) return <PageLoader />;

  return (
    <div className="page">
      <PageHeader
        title="Member portal"
        description={`Members sign in with the e-mail saved for them and see their own statement for FY ${yearLabel}: bills, payments, what is due and a UPI link to pay. Nothing else of the society's books.`}
        actions={
          canEditSociety &&
          rows.length > 0 && (
            <button type="button" className="btn btn-primary" onClick={() => publish(todo)} disabled={busy || !todo.length}>
              <Icon name="check" />{" "}
              {busy
                ? "Saving…"
                : todo.length
                  ? `Publish ${todo.length} ${todo.length === 1 ? "change" : "changes"}`
                  : publishedCount
                    ? "All up to date"
                    : "Nothing to publish"}
            </button>
          )
        }
      />

      {data.error && <Alert tone="danger">{data.error}</Alert>}
      {error && (
        <div className="mb-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      {notice && (
        <div className="mb-4">
          <Alert tone="success">{notice}</Alert>
        </div>
      )}

      {!hasAnyDemand(data.demands) ? (
        <div className="card">
          <EmptyState
            icon="receipt"
            title="Set up demands first"
            description="Statements show what each flat is charged and what it paid."
            action={
              <Link href={`${base}/demands`} className="btn btn-primary">
                Go to Demands
              </Link>
            }
          />
        </div>
      ) : (
        <>
          <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
            <StatCard label="Published" value={`${publishedCount} of ${rows.length}`} icon="users" />
            <StatCard label="To publish" value={String(todo.length)} icon="clock" />
            <StatCard label="Without an e-mail" value={String(withoutEmail)} icon="mail" />
          </div>

          <div className="card mb-6 p-5 text-sm text-slate-700">
            <p className="font-semibold text-slate-900">How members get in</p>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li>
                Save each member&apos;s e-mail in{" "}
                <Link href={`${base}/members`} className="link">
                  Members
                </Link>
                .
              </li>
              <li>
                Publish here. Publish again after recording payments: this page shows whose statement changed. Bills fall
                due on their own; members see them as due on the day.
              </li>
              <li>
                Invite them. They create an account at <span className="font-medium">{signupUrl}</span> with that e-mail and
                open the verification link. They see their own statement only.
              </li>
            </ol>
            {!canEditSociety && <p className="mt-3 text-slate-500">Only the owner and editors can publish.</p>}
          </div>

          <div className="card">
            <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap gap-2" role="tablist" aria-label="Show">
                {FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    role="tab"
                    aria-selected={filter === f.id}
                    className={`btn btn-sm ${filter === f.id ? "btn-primary" : "btn-secondary"}`}
                    onClick={() => setFilter(f.id)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <input
                type="search"
                className="input sm:max-w-xs"
                placeholder="Search flat, name or e-mail"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Search members"
              />
            </div>
            {shown.length === 0 ? (
              <EmptyState icon="users" title="No members here" description="Try another filter or search." />
            ) : (
              <div className="overflow-x-auto">
                <table className="table min-w-[760px]">
                  <thead>
                    <tr>
                      <th>Flat</th>
                      <th>Member</th>
                      <th>E-mail</th>
                      <th>Portal</th>
                      <th className="num">Due today</th>
                      <th>Invite</th>
                      {canEditSociety && <th />}
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((r) => {
                      const location = formatMemberLocation(r.member);
                      const email = portalEmail(r.member.email);
                      const published = r.status === "current" || r.status === "changed";
                      const action = ACTION_LABELS[r.status];
                      return (
                        <tr key={r.member.id}>
                          <td className="whitespace-nowrap font-semibold text-slate-900">{location || "—"}</td>
                          <td>{r.member.name}</td>
                          <td className="text-sm">
                            {r.member.email ? (
                              <span className="break-all">{r.member.email}</span>
                            ) : (
                              <Link href={`${base}/members`} className="link">
                                Add in Members
                              </Link>
                            )}
                          </td>
                          <td>
                            <StatusCell status={r.status} at={r.at} />
                          </td>
                          <td className="num whitespace-nowrap">
                            {Math.abs(r.due) < 0.005
                              ? "Nil"
                              : r.due > 0
                                ? formatMoney(r.due)
                                : `${formatMoney(-r.due)} adv.`}
                          </td>
                          <td>
                            {published && email ? (
                              <>
                                <SendButtons
                                  compact
                                  action="Invite"
                                  text={portalInviteMessage({
                                    societyName: data.society.name,
                                    memberName: r.member.name,
                                    location,
                                    email,
                                    signupUrl,
                                  })}
                                  subject={`${data.society.name || "Society"} – your maintenance account online`}
                                  phone={r.member.contactNumber}
                                  email={email}
                                  onSend={(via) => recordInvite(r.member, via, r.due)}
                                />
                                {r.entry?.invited && (
                                  <span className="mt-0.5 block text-xs text-slate-500">
                                    Invited {sentLabel(r.entry.invited, formatDate)}
                                  </span>
                                )}
                              </>
                            ) : (
                              <span className="text-xs text-slate-400">After publishing</span>
                            )}
                          </td>
                          {canEditSociety && (
                            <td className="text-right">
                              {action && (
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() => publish([r])}
                                  disabled={busy}
                                >
                                  {action}
                                </button>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {canEditSociety && publishedThisYear > 0 && (
            <div className="mt-6 flex justify-end">
              <button
                type="button"
                className="btn btn-danger-ghost btn-sm"
                onClick={() => setConfirmRemove(true)}
                disabled={busy}
              >
                <Icon name="trash" /> Take FY {yearLabel} off the portal
              </button>
            </div>
          )}
        </>
      )}

      <Modal
        isOpen={confirmRemove}
        onClose={() => setConfirmRemove(false)}
        title={`Take FY ${yearLabel} off the portal?`}
        description={`Members will no longer see their FY ${yearLabel} statement (${publishedThisYear} ${
          publishedThisYear === 1 ? "member" : "members"
        }). Other years stay. You can publish again at any time.`}
      >
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-secondary" onClick={() => setConfirmRemove(false)} disabled={busy}>
            Keep it
          </button>
          <button type="button" className="btn btn-danger" onClick={removeYear} disabled={busy}>
            {busy ? "Removing…" : "Take it off"}
          </button>
        </div>
      </Modal>
    </div>
  );
}
