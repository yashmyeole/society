"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { DocumentHeader, SignatureBlock } from "@/components/DocumentHeader";
import { Alert, Badge, EmptyState, PageHeader, PageLoader } from "@/components/ui";
import { amountInWords, formatAmount, formatMoney, monthName } from "@/lib/format";
import { formatDate } from "@/lib/dateFormat";
import { hasAnyDemand, isInterestOn, keepsOldDues, orderMembersByFlat } from "@/lib/memberDues";
import {
  type Bill,
  billChanges,
  billMessage,
  buildMonthBills,
  interestTerms,
  issuedSnapshot,
  monthKey,
  yearMonths,
} from "@/lib/reports";
import { useAuth } from "@/context/AuthContext";
import { useYearAccess } from "@/context/SocietyAccess";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { type SocietyProfile, hasPaymentDetails, paymentDetailLines } from "@/lib/society";
import { SEND_LABELS, type SendVia, type SentMark, sentLabel } from "@/lib/send";
import { SendButtons } from "@/components/SendButtons";
import { UpiQr } from "@/components/UpiQr";
import { useYearData } from "@/lib/useYearData";
import { usePreviousStatements } from "@/lib/useAccounts";
import { LastYearDuesNotice } from "@/components/LastYearDuesNotice";

/** Month to open with: this month in the current year, else the year's first or last. */
function defaultMonth(months: number[], now = Date.now()): number | null {
  if (months.length === 0) return null;
  const current = [...months].reverse().find((m) => m <= now);
  return current ?? months[0];
}

export default function BillsPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const data = useYearData(societyId, yearId);
  const months = useMemo(() => yearMonths(data.year?.year), [data.year]);
  const [month, setMonth] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [printOnly, setPrintOnly] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  const { user } = useAuth();
  const { canEdit } = useYearAccess();
  const [issuing, setIssuing] = useState(false);
  const [issueError, setIssueError] = useState("");
  const [view, setView] = useState<"bills" | "send">("bills");
  const [notSentOnly, setNotSentOnly] = useState(false);
  // Sent marks saved in this visit ("month/member" → mark, null = cleared).
  const [sentLocal, setSentLocal] = useState<Record<string, SentMark | null>>({});

  const selectedMonth = month ?? defaultMonth(months, now);

  const contacts = useMemo(
    () => new Map(data.members.map((m) => [m.id, m.contactNumber])),
    [data.members],
  );
  const emails = useMemo(() => new Map(data.members.map((m) => [m.id, m.email || ""])), [data.members]);

  const bills = useMemo(() => {
    if (selectedMonth === null) return [];
    return buildMonthBills({
      statements: data.statements,
      orderedMembers: orderMembersByFlat(data.members),
      billDate: selectedMonth,
      yearLabel: data.year?.year,
      demands: data.demands,
      interest: data.interest,
      contactOf: (id) => contacts.get(id),
      issued: data.year?.issuedBills,
      asLocked: keepsOldDues(data.year),
      now,
    });
  }, [selectedMonth, data.statements, data.members, data.year, data.demands, data.interest, contacts, now]);
  const last = usePreviousStatements(data);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return bills;
    return bills.filter(
      (b) => b.memberName.toLowerCase().includes(q) || b.location.toLowerCase().includes(q),
    );
  }, [bills, search]);

  const totals = useMemo(
    () => ({
      current: shown.reduce((s, b) => s + b.current, 0),
      payable: shown.reduce((s, b) => s + Math.max(b.totalPayable, 0), 0),
    }),
    [shown],
  );

  // Print one bill: hide the others while the print window is open.
  useEffect(() => {
    if (!printOnly) return;
    const done = () => setPrintOnly(null);
    window.addEventListener("afterprint", done);
    const frame = window.requestAnimationFrame(() => window.print());
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("afterprint", done);
    };
  }, [printOnly]);

  const key = selectedMonth !== null ? monthKey(selectedMonth) : "";
  const issued = key ? data.year?.issuedBills?.[key] || null : null;
  const changes = issued ? billChanges(bills, issued) : [];

  const sentFor = (memberId: string): SentMark | null => {
    const local = sentLocal[`${key}/${memberId}`];
    return local !== undefined ? local : data.year?.billsSent?.[key]?.[memberId] || null;
  };
  const sentCount = bills.filter((b) => sentFor(b.memberId)).length;
  const changedSinceSent = bills.filter((b) => {
    const mark = sentFor(b.memberId);
    return mark?.total !== undefined && Math.abs(mark.total - b.totalPayable) > 0.005;
  }).length;

  const saveSent = async (bill: Bill, mark: SentMark | null) => {
    const id = `${key}/${bill.memberId}`;
    const before = sentFor(bill.memberId);
    const who = `${bill.location ? `${bill.location} ` : ""}${bill.memberName}`;
    setSentLocal((m) => ({ ...m, [id]: mark }));
    setIssueError("");
    try {
      await saveChanges(
        { [`financialYears/${yearId}/billsSent/${id}`]: mark },
        {
          societyId,
          yearId,
          action: mark ? "send" : "update",
          entity: "bills",
          entityId: id,
          summary: mark
            ? `Sent the ${monthName(bill.billDate)} bill of ${who} (${formatMoney(bill.totalPayable)}) by ${SEND_LABELS[mark.via]}`
            : `Marked the ${monthName(bill.billDate)} bill of ${who} as not sent`,
          before,
          after: mark,
        },
      );
    } catch (error) {
      setSentLocal((m) => ({ ...m, [id]: before }));
      setIssueError(saveErrorMessage(error));
    }
  };
  const markSent = (bill: Bill, via: SendVia) => {
    if (!canEdit) return;
    saveSent(bill, { at: Date.now(), via, byEmail: user?.email || null, total: bill.totalPayable });
  };

  const issueBills = async () => {
    if (!user || selectedMonth === null || bills.length === 0) return;
    const reissue = !!issued;
    if (
      reissue &&
      !window.confirm(
        `Issue the ${monthName(selectedMonth)} bills again (${changes.length} changed)? Only the totals of the sent bills are kept, and these are replaced now. Send the changed bills to the members again.`,
      )
    ) {
      return;
    }
    setIssuing(true);
    setIssueError("");
    try {
      const snapshot = issuedSnapshot(bills, issued, user);
      await saveChanges(
        { [`financialYears/${yearId}/issuedBills/${key}`]: snapshot },
        {
          societyId,
          yearId,
          action: "issue",
          entity: "bills",
          entityId: key,
          summary: `${reissue ? `Re-issued (revision ${snapshot.revision})` : "Issued"} ${snapshot.count} bills for ${monthName(selectedMonth)} – total payable ${formatMoney(snapshot.payable)}`,
          before: issued ? { revision: issued.revision, payable: issued.payable } : null,
          after: { revision: snapshot.revision, payable: snapshot.payable, count: snapshot.count },
        },
      );
      data.reload();
    } catch (error) {
      setIssueError(saveErrorMessage(error));
    } finally {
      setIssuing(false);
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

  const fy = data.year?.year ? `FY ${data.year.year}` : "this year";
  const termsOf = (bill: Bill) => interestTerms(data.interest, formatDate, keepsOldDues(data.year) ? undefined : bill);
  const noCharges = !hasAnyDemand(data.demands);

  return (
    <div className="page">
      <div className="no-print">
        <PageHeader
          title="Maintenance bills"
          description={`A bill for each flat for the month: this month's charges, previous balance and interest. Print them or choose “Save as PDF” in the print window.`}
          actions={
            bills.length > 0 && (
              <>
                {canEdit && !issued && selectedMonth !== null && selectedMonth <= now && (
                  <button type="button" className="btn btn-secondary" disabled={issuing} onClick={issueBills}>
                    <Icon name="check" /> {issuing ? "Saving…" : "Mark as issued"}
                  </button>
                )}
                {view === "bills" && (
                  <button type="button" className="btn btn-primary" onClick={() => window.print()}>
                    <Icon name="printer" /> Print {shown.length === bills.length ? "all" : shown.length} bill
                    {shown.length === 1 ? "" : "s"}
                  </button>
                )}
              </>
            )
          }
        />
      </div>

      {noCharges && !bills.some((b) => b.totalPayable > 0) ? (
        <div className="space-y-5">
          <LastYearDuesNotice societyId={societyId} yearId={yearId} data={data} last={last} />
          <div className="card">
            <EmptyState
              icon="receipt"
              title="Enter the charges first"
              description={`Bills list what each flat is charged. Add maintenance and the other charges of ${fy}.`}
              action={
                <Link href={`${base}/demands`} className="btn btn-primary">
                  Go to Charges &amp; interest
                </Link>
              }
            />
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="no-print space-y-4">
            {noCharges && (
              <Alert
                tone="warning"
                title={`No charges are entered for ${fy} yet`}
                action={
                  <Link href={`${base}/demands`} className="btn btn-secondary btn-sm">
                    Go to Charges &amp; interest
                  </Link>
                }
              >
                These bills have only what was owed at the end of last year, less what was paid since.
              </Alert>
            )}
            <LastYearDuesNotice societyId={societyId} yearId={yearId} data={data} last={last} />
            {!hasPaymentDetails(data.society) && (
              <Alert
                tone="info"
                title="Add bank or UPI details"
                action={
                  <Link href={`/society/${societyId}`} className="btn btn-secondary btn-sm">
                    Society details
                  </Link>
                }
              >
                They are printed on every bill so members know where to pay.
              </Alert>
            )}
            <div className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div>
                  <label className="label" htmlFor="bill-month">
                    Bill for
                  </label>
                  <select
                    id="bill-month"
                    className="input sm:w-56"
                    value={selectedMonth ?? ""}
                    onChange={(e) => setMonth(Number(e.target.value))}
                  >
                    {months.map((m) => (
                      <option key={m} value={m}>
                        {monthName(m)}
                        {m > now ? " (upcoming)" : ""}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor="bill-search">
                    Find a flat or member
                  </label>
                  <div className="relative">
                    <Icon
                      name="search"
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                    />
                    <input
                      id="bill-search"
                      className="input pl-9 sm:w-64"
                      placeholder="e.g. A-101 or name"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </div>
                </div>
              </div>
              <dl className="flex gap-6 text-sm">
                <div>
                  <dt className="text-slate-500">Bills</dt>
                  <dd className="tabular text-lg font-bold text-slate-900">{shown.length}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">This month&apos;s charges</dt>
                  <dd className="tabular text-lg font-bold text-slate-900">{formatMoney(totals.current)}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Total payable</dt>
                  <dd className="tabular text-lg font-bold text-red-600">{formatMoney(totals.payable)}</dd>
                </div>
              </dl>
            </div>
            {bills.length > 0 && (
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex gap-1 rounded-xl bg-slate-100 p-1" role="tablist" aria-label="Show">
                  {(
                    [
                      ["bills", "Bills"],
                      ["send", `Send list · ${sentCount} of ${bills.length} sent`],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={view === id}
                      className={`btn btn-sm ${view === id ? "bg-white text-slate-900 shadow-sm" : "btn-ghost"}`}
                      onClick={() => setView(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {changedSinceSent > 0 && (
                  <Badge tone="amber">
                    {changedSinceSent} bill{changedSinceSent === 1 ? "" : "s"} changed after sending
                  </Badge>
                )}
              </div>
            )}
            {issueError && <Alert tone="danger">{issueError}</Alert>}
            {issued && (
              <Alert
                tone={changes.length > 0 ? "warning" : "success"}
                title={
                  changes.length > 0
                    ? `${changes.length} bill${changes.length === 1 ? "" : "s"} changed since they were issued`
                    : `Issued on ${formatDate(issued.at)}${issued.revision > 1 ? ` (revision ${issued.revision})` : ""}`
                }
                action={
                  changes.length > 0 && canEdit ? (
                    <button type="button" className="btn btn-secondary btn-sm" disabled={issuing} onClick={issueBills}>
                      Issue again
                    </button>
                  ) : undefined
                }
              >
                {changes.length > 0 ? (
                  <>
                    Issued on {formatDate(issued.at)}
                    {issued.byEmail ? ` by ${issued.byEmail}` : ""}. An entry, a charge or an opening balance
                    changed after that:{" "}
                    {changes
                      .slice(0, 6)
                      .map((c) => {
                        const bill = bills.find((b) => b.memberId === c.memberId);
                        const who = bill ? `${bill.location || bill.memberName}` : c.name || "a former member";
                        return `${who}: ${c.was === null ? "not billed" : formatMoney(c.was)} → ${
                          c.now === null ? "no bill" : formatMoney(c.now)
                        }`;
                      })
                      .join("; ")}
                    {changes.length > 6 ? ` and ${changes.length - 6} more` : ""}. Issue the bills again and
                    send them to these members.
                  </>
                ) : (
                  <>
                    {issued.count} bills, total payable {formatMoney(issued.payable)}
                    {issued.byEmail ? `, by ${issued.byEmail}` : ""}. The bills below still match.
                  </>
                )}
              </Alert>
            )}
            {selectedMonth !== null && selectedMonth > now && (
              <Alert tone="info">
                This month hasn&apos;t started yet. Interest and payments up to the bill date will be
                added when it does.
              </Alert>
            )}
          </div>

          {shown.length === 0 ? (
            <div className="card no-print">
              <EmptyState
                icon="receipt"
                title={bills.length === 0 ? "No bills for this month" : "No bill matches your search"}
                description={
                  bills.length === 0
                    ? "No flat is charged in this month and nobody has a balance."
                    : "Try another flat number or name."
                }
              />
            </div>
          ) : view === "send" ? (
            <SendList
              bills={notSentOnly ? shown.filter((b) => !sentFor(b.memberId)) : shown}
              society={data.society}
              emails={emails}
              sentFor={sentFor}
              canEdit={canEdit}
              onSend={markSent}
              onClear={(bill) => saveSent(bill, null)}
              notSentOnly={notSentOnly}
              setNotSentOnly={setNotSentOnly}
            />
          ) : (
            (printOnly ? shown.filter((b) => b.memberId === printOnly) : shown).map((bill) => (
              <BillSheet
                key={bill.memberId}
                bill={bill}
                society={data.society}
                payTo={data.societyNow}
                terms={termsOf(bill)}
                interestOn={isInterestOn(data.interest)}
                onPrint={() => setPrintOnly(bill.memberId)}
                email={emails.get(bill.memberId)}
                sent={sentFor(bill.memberId)}
                onSend={(via) => markSent(bill, via)}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
}

const billSubject = (bill: Bill, society: SocietyProfile) =>
  `${society.name || "Society"} – Maintenance bill ${monthName(bill.billDate)}${bill.location ? ` – ${bill.location}` : ""}`;

function SentNote({ bill, mark }: { bill: Bill; mark: SentMark | null }) {
  if (!mark) return <span className="text-xs text-slate-400">Not sent</span>;
  const changed = mark.total !== undefined && Math.abs(mark.total - bill.totalPayable) > 0.005;
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
      <Icon name="check" className="h-3.5 w-3.5 text-emerald-600" />
      Sent {sentLabel(mark, formatDate)}
      {changed && <Badge tone="amber">Was {formatMoney(mark.total as number)}: send again</Badge>}
    </span>
  );
}

function SendList({
  bills,
  society,
  emails,
  sentFor,
  canEdit,
  onSend,
  onClear,
  notSentOnly,
  setNotSentOnly,
}: {
  bills: Bill[];
  society: SocietyProfile;
  emails: Map<string, string>;
  sentFor: (memberId: string) => SentMark | null;
  canEdit: boolean;
  onSend: (bill: Bill, via: SendVia) => void;
  onClear: (bill: Bill) => void;
  notSentOnly: boolean;
  setNotSentOnly: (v: boolean) => void;
}) {
  return (
    <div className="card no-print overflow-hidden">
      <div className="flex flex-col gap-2 border-b border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-slate-600">
          Each button opens WhatsApp, your SMS app or your e-mail app with the bill filled in; press send there.
          {canEdit ? " The bill is then ticked as sent." : ""}
        </p>
        <label className="flex shrink-0 items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={notSentOnly} onChange={(e) => setNotSentOnly(e.target.checked)} />
          Not sent yet only
        </label>
      </div>
      {bills.length === 0 ? (
        <p className="p-6 text-center text-sm text-slate-500">Every bill here has been sent.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="table text-sm">
            <thead>
              <tr>
                <th>Flat</th>
                <th>Member</th>
                <th className="num">Payable</th>
                <th>Send</th>
                <th>Sent</th>
              </tr>
            </thead>
            <tbody>
              {bills.map((bill) => {
                const mark = sentFor(bill.memberId);
                return (
                  <tr key={bill.memberId}>
                    <td className="whitespace-nowrap font-semibold text-slate-900">{bill.location || "—"}</td>
                    <td>{bill.memberName}</td>
                    <td className="num">{bill.totalPayable > 0 ? formatMoney(bill.totalPayable) : "—"}</td>
                    <td>
                      <div className="flex flex-wrap gap-1">
                        <SendButtons
                          text={billMessage(bill, society, formatMoney, formatDate)}
                          subject={billSubject(bill, society)}
                          phone={bill.contactNumber}
                          email={emails.get(bill.memberId)}
                          onSend={(via) => onSend(bill, via)}
                        />
                      </div>
                    </td>
                    <td>
                      <div className="flex items-center gap-1">
                        <SentNote bill={bill} mark={mark} />
                        {mark && canEdit && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon btn-sm"
                            aria-label={`Mark the bill of ${bill.memberName} as not sent`}
                            title="Mark as not sent"
                            onClick={() => onClear(bill)}
                          >
                            <Icon name="x" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function BillSheet({
  bill,
  society,
  payTo,
  terms,
  interestOn,
  onPrint,
  email,
  sent,
  onSend,
}: {
  bill: Bill;
  society: SocietyProfile;
  /** The society as it is today: an old bill of a locked year is paid to today's name and account, too. */
  payTo: SocietyProfile;
  terms: string;
  interestOn: boolean;
  onPrint: () => void;
  email?: string;
  sent: SentMark | null;
  onSend: (via: SendVia) => void;
}) {
  const payment = paymentDetailLines(payTo);
  const message = billMessage(bill, society, formatMoney, formatDate);
  return (
    <article className="card print-sheet p-5 sm:p-7">
      <div className="no-print -mt-1 mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm">
          <span className="font-semibold text-slate-900">{bill.location || bill.memberName}</span>
          {bill.totalPayable > 0 ? (
            <Badge tone="red">Payable {formatMoney(bill.totalPayable)}</Badge>
          ) : (
            <Badge tone="green">Nothing to pay</Badge>
          )}
          {bill.upcoming && <Badge tone="amber">Upcoming</Badge>}
          <SentNote bill={bill} mark={sent} />
        </div>
        <div className="flex flex-wrap gap-1">
          <SendButtons
            text={message}
            subject={billSubject(bill, society)}
            phone={bill.contactNumber}
            email={email}
            onSend={onSend}
          />
          <button type="button" className="btn btn-secondary btn-sm" onClick={onPrint}>
            <Icon name="printer" /> Print
          </button>
        </div>
      </div>

      <DocumentHeader society={society} title="Maintenance bill" subtitle={monthName(bill.billDate)} />

      <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
        <p>
          <span className="text-slate-500">Bill no.: </span>
          <span className="font-semibold text-slate-900">{bill.billNo}</span>
        </p>
        <p className="text-right">
          <span className="text-slate-500">Bill date: </span>
          <span className="font-semibold text-slate-900">{formatDate(bill.billDate)}</span>
        </p>
        <p>
          <span className="text-slate-500">Member: </span>
          <span className="font-semibold text-slate-900">{bill.memberName}</span>
        </p>
        <p className="text-right">
          <span className="text-slate-500">Flat: </span>
          <span className="font-semibold text-slate-900">{bill.location || "—"}</span>
        </p>
        <p className="col-span-2 sm:col-span-1">
          <span className="text-slate-500">Pay by: </span>
          <span className="font-semibold text-slate-900">{formatDate(bill.dueDate)}</span>
        </p>
      </div>

      <table className="table mt-4 border border-slate-200">
        <thead>
          <tr>
            <th>Particulars</th>
            <th className="num">Amount (₹)</th>
          </tr>
        </thead>
        <tbody>
          {bill.charges.length === 0 ? (
            <tr>
              <td className="text-slate-500">No charges this month</td>
              <td className="num">—</td>
            </tr>
          ) : (
            bill.charges.map((c, i) => (
              <tr key={i}>
                <td>
                  {c.particulars}
                  {c.raisedOn && c.payBy && (
                    <span className="block text-xs text-slate-500">
                      Charged on {formatDate(c.raisedOn)}, to be paid by {formatDate(c.payBy)}
                    </span>
                  )}
                </td>
                <td className="num">{formatAmount(c.amount)}</td>
              </tr>
            ))
          )}
          <tr className="bg-slate-50">
            <td className="font-semibold">This month&apos;s charges</td>
            <td className="num font-semibold">{formatAmount(bill.current)}</td>
          </tr>
          <tr>
            <td>
              {bill.previousBalance < 0 ? "Less: advance paid earlier" : "Add: previous balance (arrears)"}
            </td>
            <td className="num">
              {bill.previousBalance < 0 ? "−" : ""}
              {formatAmount(Math.abs(bill.previousBalance))}
            </td>
          </tr>
          {(interestOn || bill.interest > 0) && (
            <tr>
              <td>
                Add: interest on arrears
                {bill.interestLines.length > 0 && (
                  <span className="block text-xs text-slate-500">
                    {bill.interestLines.map((l) => l.particulars).join("; ")}
                  </span>
                )}
              </td>
              <td className="num">{formatAmount(bill.interest)}</td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr>
            <td>{bill.totalPayable > 0 ? "Total payable" : bill.totalPayable < 0 ? "Advance held (nothing to pay)" : "Nothing to pay"}</td>
            <td className="num">{formatAmount(Math.abs(bill.totalPayable))}</td>
          </tr>
        </tfoot>
      </table>
      {bill.totalPayable > 0 && (
        <p className="mt-2 text-sm font-medium text-slate-800">{amountInWords(bill.totalPayable)}</p>
      )}

      <div className="mt-4 flex items-start gap-4">
        <div className="min-w-0 flex-1 space-y-1 text-xs text-slate-600">
          {payment.length > 0 && (
            <p>
              <span className="font-semibold text-slate-800">How to pay: </span>
              {payment.join(" · ")}
              {payTo.name ? ` · Cheques in favour of “${payTo.name}”` : ""}
            </p>
          )}
          {terms && <p>{terms}</p>}
          <p>Payments received on or after {formatDate(bill.billDate)} will show on the next bill.</p>
        </div>
        {bill.totalPayable > 0 && (
          <UpiQr
            upiId={payTo.upiId}
            payee={payTo.bankAccountName || payTo.name}
            amount={bill.totalPayable}
            note={`Bill ${bill.billNo} ${bill.location || bill.memberName}`}
            size={96}
          />
        )}
      </div>

      <SignatureBlock society={society} />
      <p className="mt-4 text-center text-[11px] text-slate-400">Computer-generated bill.</p>
    </article>
  );
}
