"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { DocumentHeader, SignatureBlock } from "@/components/DocumentHeader";
import { Alert, Badge, EmptyState, PageHeader, PageLoader } from "@/components/ui";
import { amountInWords, formatAmount, formatMoney, monthName } from "@/lib/format";
import { formatDate } from "@/lib/dateFormat";
import { hasAnyDemand, isInterestOn, orderMembersByFlat } from "@/lib/memberDues";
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
import { type SocietyProfile, hasPaymentDetails, paymentDetailLines, whatsappLink } from "@/lib/society";
import { UpiQr } from "@/components/UpiQr";
import { useYearData } from "@/lib/useYearData";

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

  const selectedMonth = month ?? defaultMonth(months, now);

  const contacts = useMemo(
    () => new Map(data.members.map((m) => [m.id, m.contactNumber])),
    [data.members],
  );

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
      now,
    });
  }, [selectedMonth, data.statements, data.members, data.year, data.demands, data.interest, contacts, now]);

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

  const issueBills = async () => {
    if (!user || selectedMonth === null || bills.length === 0) return;
    const reissue = !!issued;
    if (
      reissue &&
      !window.confirm(
        `Re-issue the ${monthName(selectedMonth)} bills? The saved copy is replaced with the bills as they are now (${changes.length} changed).`,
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
  const terms = interestTerms(data.interest, formatDate);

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
                <button type="button" className="btn btn-primary" onClick={() => window.print()}>
                  <Icon name="printer" /> Print {shown.length === bills.length ? "all" : shown.length} bill
                  {shown.length === 1 ? "" : "s"}
                </button>
              </>
            )
          }
        />
      </div>

      {!hasAnyDemand(data.demands) ? (
        <div className="card">
          <EmptyState
            icon="receipt"
            title="Set up demands first"
            description={`Bills list what each flat is charged. Add maintenance and other demands for ${fy}.`}
            action={
              <Link href={`${base}/demands`} className="btn btn-primary">
                Go to Demands
              </Link>
            }
          />
        </div>
      ) : (
        <div className="space-y-5">
          <div className="no-print space-y-4">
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
                      Re-issue
                    </button>
                  ) : undefined
                }
              >
                {changes.length > 0 ? (
                  <>
                    Issued on {formatDate(issued.at)}
                    {issued.byEmail ? ` by ${issued.byEmail}` : ""}. An entry, demand or opening balance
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
                    {changes.length > 6 ? ` and ${changes.length - 6} more` : ""}. Send revised bills to these
                    members and re-issue.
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
          ) : (
            (printOnly ? shown.filter((b) => b.memberId === printOnly) : shown).map((bill) => (
              <BillSheet
                key={bill.memberId}
                bill={bill}
                society={data.society}
                terms={terms}
                interestOn={isInterestOn(data.interest)}
                onPrint={() => setPrintOnly(bill.memberId)}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
}

function BillSheet({
  bill,
  society,
  terms,
  interestOn,
  onPrint,
}: {
  bill: Bill;
  society: SocietyProfile;
  terms: string;
  interestOn: boolean;
  onPrint: () => void;
}) {
  const payment = paymentDetailLines(society);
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
        </div>
        <div className="flex gap-2">
          <a
            className="btn btn-ghost btn-sm"
            href={whatsappLink(message, bill.contactNumber)}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Icon name="message" /> WhatsApp
          </a>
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
                <td>{c.particulars}</td>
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
            <td>{bill.totalPayable >= 0 ? "Total payable" : "Advance held (nothing to pay)"}</td>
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
              {society.name ? ` · Cheques in favour of “${society.name}”` : ""}
            </p>
          )}
          {terms && <p>{terms}</p>}
          <p>Payments received after the bill date will show on the next bill.</p>
        </div>
        {bill.totalPayable > 0 && (
          <UpiQr
            upiId={society.upiId}
            payee={society.bankAccountName || society.name}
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
