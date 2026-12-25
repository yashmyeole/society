"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { DocumentHeader } from "@/components/DocumentHeader";
import { Alert, Badge, EmptyState, Field, PageHeader, PageLoader, StatCard } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import {
  DUES_INCOME_TYPES,
  formatMemberLocation,
  hasAnyDemand,
  isInterestOn,
  isStatementRelevant,
  orderMembersByFlat,
} from "@/lib/memberDues";
import { AGE_BUCKETS, type DuesAgeing, ageAll, billedAhead, reminderMessage, unpaidSince, yearAsOf } from "@/lib/reports";
import { DatePicker } from "@/components/DatePicker";
import { LastYearDuesNotice } from "@/components/LastYearDuesNotice";
import { Modal } from "@/components/Modal";
import { ReminderLetter } from "@/components/ReminderLetter";
import { SendButtons } from "@/components/SendButtons";
import { useAuth } from "@/context/AuthContext";
import { useYearAccess } from "@/context/SocietyAccess";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { SEND_LABELS, type SendVia, type SentMark, sentLabel } from "@/lib/send";
import { fileName } from "@/lib/tableExcel";
import { type FileKind, saveTables } from "@/lib/reportFiles";
import { AutoDownload } from "@/components/AutoDownload";
import { useYearData } from "@/lib/useYearData";
import { usePreviousStatements } from "@/lib/useAccounts";

type Filter = "all" | "old";

export default function DefaultersPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const data = useYearData(societyId, yearId);
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [exporting, setExporting] = useState(false);
  const { user } = useAuth();
  const { canEdit } = useYearAccess();
  // Reminders recorded in this visit, per member.
  const [remindedNow, setRemindedNow] = useState<Record<string, SentMark[]>>({});
  const [remindError, setRemindError] = useState("");

  const yearLabel = data.year?.year;
  const asOf = yearAsOf(yearLabel);

  const last = usePreviousStatements(data);
  const ageing = useMemo(() => {
    const relevant = orderMembersByFlat(data.members).flatMap((m) => {
      const s = data.statements.get(m.id);
      return s && isStatementRelevant(s, yearLabel) ? [s] : [];
    });
    return ageAll(relevant, yearLabel, asOf, last?.statements).sort((a, b) => b.total - a.total);
  }, [data.members, data.statements, yearLabel, asOf, last]);

  // A letter for one member: only the letter is on the page while the print window is open.
  const [asking, setAsking] = useState<DuesAgeing | null>(null);
  const [payByText, setPayByText] = useState("");
  const [letter, setLetter] = useState<{ dues: DuesAgeing; payBy: number; written: number } | null>(null);
  useEffect(() => {
    if (!letter) return;
    const done = () => setLetter(null);
    window.addEventListener("afterprint", done);
    const frame = window.requestAnimationFrame(() => window.print());
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("afterprint", done);
    };
  }, [letter]);
  const askLetter = (a: DuesAgeing) => {
    setPayByText(formatDate(Date.now() + 15 * 86400000));
    setAsking(a);
  };
  const printLetter = () => {
    const payBy = parseDDMMYYYY(payByText);
    if (!asking || payBy === null) {
      alert("Please enter the date to pay by.");
      return;
    }
    setLetter({ dues: asking, payBy, written: Date.now() });
    recordReminder(asking, "letter");
    setAsking(null);
  };

  const contacts = useMemo(
    () => new Map(data.members.map((m) => [m.id, m.contactNumber])),
    [data.members],
  );
  const emails = useMemo(() => new Map(data.members.map((m) => [m.id, m.email || ""])), [data.members]);

  /** Newest first. */
  const remindersOf = (memberId: string): SentMark[] =>
    [...Object.values(data.year?.reminders?.[memberId] || {}), ...(remindedNow[memberId] || [])].sort(
      (a, b) => b.at - a.at,
    );
  const reminderNote = (memberId: string) => {
    const list = remindersOf(memberId);
    if (list.length === 0) return "";
    return `Reminded ${list.length === 1 ? "once" : `${list.length} times`}, last ${sentLabel(list[0], formatDate)}`;
  };

  const recordReminder = async (a: DuesAgeing, via: SendVia) => {
    if (!canEdit) return;
    const m = a.statement.member;
    const mark: SentMark = { at: Date.now(), via, byEmail: user?.email || null, total: a.total };
    setRemindedNow((r) => ({ ...r, [m.id]: [...(r[m.id] || []), mark] }));
    setRemindError("");
    try {
      const path = `financialYears/${yearId}/reminders/${m.id}`;
      await saveChanges(
        { [`${path}/${newKey(path)}`]: mark },
        {
          societyId,
          yearId,
          action: "send",
          entity: "reminder",
          entityId: m.id,
          summary: `Reminded ${[formatMemberLocation(m), m.name].filter(Boolean).join(" ")} of ${formatMoney(a.total)} due, by ${SEND_LABELS[via]}`,
          after: mark,
        },
      );
    } catch (error) {
      setRemindedNow((r) => ({ ...r, [m.id]: (r[m.id] || []).filter((x) => x !== mark) }));
      setRemindError(saveErrorMessage(error));
    }
  };

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ageing.filter((a) => {
      if (filter === "old" && !a.overThreeMonths) return false;
      if (!q) return true;
      const m = a.statement.member;
      return m.name.toLowerCase().includes(q) || formatMemberLocation(m).toLowerCase().includes(q);
    });
  }, [ageing, filter, search]);

  const sum = (list: DuesAgeing[], pick: (a: DuesAgeing) => number) =>
    list.reduce((s, a) => s + pick(a), 0);
  const old = ageing.filter((a) => a.overThreeMonths);
  const hasBroughtForward = ageing.some((a) => a.buckets.broughtForward > 0);
  const buckets = AGE_BUCKETS.filter((b) => b.key !== "broughtForward" || hasBroughtForward);

  /** What a payment clears first, as the interest setting has it (duesKinds.ts). */
  const settled = `Payments clear ${
    !isInterestOn(data.interest)
      ? "the oldest dues first"
      : data.interest.applyTo === "interest-first"
        ? "interest first, then the oldest bills"
        : "the oldest bills first, then interest"
  }.${
    data.demands.some((h) => h.incomeHead && !DUES_INCOME_TYPES.includes(h.incomeHead))
      ? " A receipt under a charge's own income head clears that charge first."
      : ""
  } A returned cheque counts as not paid.`;
  const undated = ageing.some((a) => a.undated > 0.004);
  const later = billedAhead(Array.from(data.statements.values()), ageing, asOf);
  const noCharges = !hasAnyDemand(data.demands);

  const exportExcel = async (kind: FileKind = "excel") => {
    setExporting(true);
    try {
      await saveTables(kind, 
        [
          {
            sheet: "Pending dues",
            title: [
              data.society.name || "Society",
              `Outstanding dues as on ${formatDate(asOf)} – FY ${yearLabel || ""}`,
            ],
            columns: [
              { header: "Flat", width: 10 },
              { header: "Member", width: 26 },
              { header: "Phone", width: 14 },
              ...buckets.map((b) => ({ header: b.label, money: true })),
              { header: "Total", money: true },
              { header: "Of which interest", money: true },
              { header: "Unpaid since", width: 16 },
              { header: "Reminders", width: 34 },
            ],
            rows: shown.map((a) => [
              formatMemberLocation(a.statement.member),
              a.statement.member.name,
              contacts.get(a.statement.member.id) || "",
              ...buckets.map((b) => a.buckets[b.key] || null),
              a.total,
              a.interest || null,
              unpaidSince(a, formatDate).replace("Unpaid since ", ""),
              reminderNote(a.statement.member.id),
            ]),
            footer: [
              [
                "Total",
                `${shown.length} members`,
                "",
                ...buckets.map((b) => sum(shown, (a) => a.buckets[b.key])),
                sum(shown, (a) => a.total),
                sum(shown, (a) => a.interest),
                "",
                "",
              ],
            ],
            notes: [
              `${settled}${hasBroughtForward ? " From before, date not known = dues of earlier years, or taken over with a flat, whose bills aren't in the app." : ""}`,
              "Confidential – for the managing committee. Do not circulate in member groups.",
            ],
          },
        ],
        fileName(data.society.name, "Pending dues", `FY ${yearLabel || ""}`),
      );
    } finally {
      setExporting(false);
    }
  };

  if (data.loading) return <div className="page"><PageLoader /></div>;
  if (data.error) {
    return (
      <div className="page">
        <Alert tone="danger">{data.error}</Alert>
      </div>
    );
  }

  return (
    <div className="page">
      {letter && (
        <div className="print-only">
          <ReminderLetter
            dues={letter.dues}
            demands={data.demands}
            interest={data.interest}
            society={data.society}
            asOf={asOf}
            written={letter.written}
            payBy={letter.payBy}
          />
        </div>
      )}
      {asking && (
        <Modal
          isOpen
          onClose={() => setAsking(null)}
          title={`Reminder letter – ${asking.statement.member.name}`}
          description={`${formatMoney(asking.total)} is owed as on ${formatDate(asOf)}. The letter says for what and since when, and how to pay.`}
        >
          <div className="space-y-4">
            <Field label="To be paid by" required>
              <DatePicker value={payByText} onChange={setPayByText} />
            </Field>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className="btn btn-secondary" onClick={() => setAsking(null)}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={printLetter}>
                <Icon name="printer" /> Print letter
              </button>
            </div>
          </div>
        </Modal>
      )}
      <div className="no-print">
        <PageHeader
          title="Pending dues"
          description={`Who owes the society and for how long, as on ${formatDate(asOf)}. Send a reminder in one tap.`}
          actions={
            ageing.length > 0 && (
              <>
                <button type="button" className="btn btn-secondary" onClick={() => window.print()}>
                  <Icon name="printer" /> Print
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => exportExcel("word")} disabled={exporting} title="Download as a Word file">
                  <Icon name="file" /> {exporting ? "Preparing…" : "Word"}
                </button>
                <AutoDownload run={() => exportExcel("word")} />
                <button type="button" className="btn btn-secondary" onClick={() => exportExcel("excel")} disabled={exporting}>
                  <Icon name="download" /> {exporting ? "Preparing…" : "Excel"}
                </button>
              </>
            )
          }
        />
      </div>

      {noCharges && ageing.length === 0 ? (
        <div className="space-y-5">
          <LastYearDuesNotice societyId={societyId} yearId={yearId} data={data} last={last} />
          <div className="card">
            <EmptyState
              icon="receipt"
              title="Enter the charges first"
              description="Dues are worked out from what each flat is charged."
              action={
                <Link href={`${base}/demands`} className="btn btn-primary">
                  Go to Charges &amp; interest
                </Link>
              }
            />
          </div>
        </div>
      ) : (
        <div className={`space-y-5 ${letter ? "no-print" : ""}`}>
          {noCharges && (
            <div className="no-print">
              <Alert
                tone="warning"
                title="No charges are entered for this year yet"
                action={
                  <Link href={`${base}/demands`} className="btn btn-secondary btn-sm">
                    Go to Charges &amp; interest
                  </Link>
                }
              >
                Below is only what was owed at the end of last year, less what was paid since.
              </Alert>
            </div>
          )}
          <LastYearDuesNotice societyId={societyId} yearId={yearId} data={data} last={last} />
          <div className="no-print grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <StatCard
              label="Outstanding"
              value={formatMoney(sum(ageing, (a) => a.total))}
              tone={ageing.length ? "red" : "green"}
              icon="wallet"
              hint={`${ageing.length} member${ageing.length === 1 ? " owes" : "s owe"}`}
            />
            <StatCard
              label="Older than 3 months"
              value={formatMoney(sum(old, (a) => a.older))}
              tone={old.length || undated ? "amber" : "default"}
              icon="clock"
              hint={
                old.length
                  ? `${old.length === 1 ? "This member owes" : `These ${old.length} members owe`} ${formatMoney(sum(old, (a) => a.total))} in all`
                  : undated
                    ? `Not known for ${formatMoney(sum(ageing, (a) => a.undated))} from last year`
                    : "Nobody"
              }
            />
            <StatCard
              label="Of which interest"
              value={formatMoney(sum(ageing, (a) => a.interest))}
              icon="info"
              hint="Interest on late payment"
            />
            <StatCard
              label="Up to 1 month"
              value={formatMoney(sum(ageing, (a) => a.buckets.upTo1))}
              icon="calendar"
              hint="Recent bills not yet paid"
            />
          </div>

          {remindError && (
            <div className="no-print">
              <Alert tone="danger">{remindError}</Alert>
            </div>
          )}
          <div className="no-print flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="segmented" role="group" aria-label="Show">
              <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
                Everyone who owes ({ageing.length})
              </button>
              <button type="button" aria-pressed={filter === "old"} onClick={() => setFilter("old")}>
                Older than 3 months ({old.length})
              </button>
            </div>
            <div className="relative">
              <Icon
                name="search"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              />
              <input
                className="input pl-9 sm:w-64"
                placeholder="Find flat or member"
                aria-label="Find flat or member"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          <section className="card print-part print-wide overflow-hidden">
            <div className="print-only p-4">
              <DocumentHeader
                society={data.society}
                title="Outstanding dues"
                subtitle={`As on ${formatDate(asOf)} · FY ${yearLabel || ""}`}
              />
            </div>
            {shown.length === 0 ? (
              <EmptyState
                icon="check"
                title={ageing.length === 0 ? "Nobody owes anything" : "Nobody matches"}
                description={
                  ageing.length === 0
                    ? "Every member has paid what is due up to today."
                    : "Try another filter or search."
                }
              />
            ) : (
              <div className="relative overflow-x-auto print:overflow-visible">
                <table className="table min-w-[52rem] print:min-w-0">
                  <thead>
                    <tr>
                      <th>Flat</th>
                      <th>Member</th>
                      {buckets.map((b) => (
                        <th key={b.key} className="num">
                          {b.label}
                        </th>
                      ))}
                      <th className="num">Total</th>
                      <th className="no-print">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((a) => {
                      const m = a.statement.member;
                      const phone = contacts.get(m.id);
                      return (
                        <tr key={m.id}>
                          <td className="whitespace-nowrap font-semibold text-slate-900">
                            {formatMemberLocation(m) || "—"}
                          </td>
                          <td>
                            <span className="text-slate-900">{m.name}</span>
                            <span className="block text-sm font-bold text-red-600 sm:hidden print:hidden">Owes {formatMoney(a.total)}</span>
                            <span className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                              {unpaidSince(a, formatDate)}
                              {a.overThreeMonths && (
                                <Badge tone="amber">
                                  {a.older < a.total - 0.004 ? `${formatMoney(a.older)} older than 3 months` : "Older than 3 months"}
                                </Badge>
                              )}
                              {a.interest > 0 && <span>· incl. interest {formatMoney(a.interest)}</span>}
                            </span>
                            {reminderNote(m.id) && (
                              <span className="block text-xs text-slate-500">{reminderNote(m.id)}</span>
                            )}
                          </td>
                          {buckets.map((b) => (
                            <td key={b.key} className="num">
                              {a.buckets[b.key] > 0 ? (
                                formatMoney(a.buckets[b.key])
                              ) : (
                                <span className="text-slate-300">—</span>
                              )}
                            </td>
                          ))}
                          <td className="num font-bold text-red-600">{formatMoney(a.total)}</td>
                          <td className="no-print">
                            <div className="ml-auto flex w-36 flex-wrap justify-end gap-1">
                              <SendButtons
                                compact
                                action="Remind"
                                text={reminderMessage(a, data.societyNow, asOf, formatMoney, formatDate)}
                                subject={`${data.societyNow.name || "Society"} – Payment reminder${
                                  formatMemberLocation(m) ? ` – ${formatMemberLocation(m)}` : ""
                                }`}
                                phone={phone}
                                email={emails.get(m.id)}
                                onSend={(via) => recordReminder(a, via)}
                              />
                              {canEdit && (
                                <button type="button" className="btn btn-ghost btn-sm" onClick={() => askLetter(a)}>
                                  Letter
                                </button>
                              )}
                              <Link
                                className="btn btn-ghost btn-sm"
                                href={`${base}/ledger?member=${encodeURIComponent(m.id)}`}
                              >
                                Ledger
                              </Link>
                              {a.overThreeMonths && (
                                <Link className="btn btn-ghost btn-sm" href={`${base}/papers/recovery?member=${encodeURIComponent(m.id)}`} title="Notices and papers to recover old dues">
                                  Recover
                                </Link>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="print:table-row-group">
                    <tr>
                      <td colSpan={2}>
                        Total · {shown.length} member{shown.length === 1 ? "" : "s"}
                      </td>
                      {buckets.map((b) => (
                        <td key={b.key} className="num">
                          {formatMoney(sum(shown, (a) => a.buckets[b.key]))}
                        </td>
                      ))}
                      <td className="num">{formatMoney(sum(shown, (a) => a.total))}</td>
                      <td className="no-print" />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>

          <div className="no-print space-y-1 text-xs text-slate-500">
            <p>
              {settled} What is left is shown by age.
              {hasBroughtForward &&
                " “From before, date not known” is dues of earlier years, or taken over when a flat was bought, whose bills aren't in the app."}{" "}
              Bills dated after today are not counted
              {later > 0 && `, nor ${formatMoney(later)} for the months still to come of quarterly, half-yearly or yearly bills`}.
            </p>
            <p>
              Usually a member is called a defaulter only for dues older than 3 months – check your bye-laws before treating
              anybody as one. Send reminders one-to-one; don&apos;t share this list in group
              chats (Digital Personal Data Protection Act, 2023).
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
