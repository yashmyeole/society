/**
 * How the interest in a member's account was worked out: on what amount, for
 * how many days. The books keep only what each month came to (buildInterest
 * in memberDues.ts), so the bills overdue on each day are read from the same
 * account again. The working is given only when it comes to what was charged.
 */
import { unpaidOf } from "@/lib/duesKinds";
import {
  type DemandHead,
  INTEREST_HEAD_ID,
  type InterestSettings,
  type MemberStatement,
  type StatementRow,
  billDueDate,
  getFinancialYearRange,
  returnedPayments,
  startOfDay,
} from "@/lib/memberDues";

/** Days one after the other on which the same amount was overdue. */
export interface InterestSpan {
  from: number;
  to: number;
  days: number;
  overdue: number;
  interest: number;
}

export interface InterestWorking {
  /** Interest is charged at the end of a month: the last one charged. */
  upTo: number;
  /** In the books, in whole rupees. */
  charged: number;
  /** Empty when they don't come to what was charged, in any month. */
  spans: InterestSpan[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const nextDay = (ms: number) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
};

/** The working of one year's interest, up to a day; null when none was charged. */
export function interestWorking(
  statement: MemberStatement,
  { label, demands, interest, statements }: { label: string; demands: DemandHead[]; interest: InterestSettings; statements?: Map<string, MemberStatement> },
  until: number,
): InterestWorking | null {
  const range = getFinancialYearRange(label);
  const posted = statement.rows.filter((r) => r.kind === "demand" && r.headId === INTEREST_HEAD_ID && r.date !== null && r.date <= until);
  if (!range || !posted.length) return null;

  const isInterest = (r: StatementRow) => r.headId === INTEREST_HEAD_ID;
  // A bounced cheque and its receipt are left out, as if nothing had been paid.
  const returned = returnedPayments(statement.rows);
  const rows = statement.rows.flatMap((r) => (r.date === null || returned.has(r.key) ? [] : [{ row: r, day: startOfDay(r.date) }]));
  const frequencies = new Map(demands.map((h) => [h.id, h.frequency]));
  const lastDayToPay = (date: number, headId?: string) => billDueDate(date, interest.graceDays, frequencies.get(headId || ""));

  /** What a line adds to the bills, each with the last day to pay it; null: overdue at once. */
  const seller = statements?.get(statement.transferredIn?.fromMemberId || "");
  const billsOf = (r: StatementRow): Array<{ amount: number; dueBy: number | null }> =>
    r.kind === "transfer-in" && seller
      ? unpaidOf(seller, { whenSold: true }).flatMap((lot) => (lot.interest ? [] : [{ amount: lot.amount, dueBy: lot.date === null ? null : lastDayToPay(lot.date, lot.headId) }]))
      : [{ amount: r.debit, dueBy: r.kind === "demand" ? lastDayToPay(r.date as number, r.headId) : null }];

  /** What is paid on a day counts on it already; what is written off, and the interest of the month, only after it. */
  const overdueOn = (day: number): number => {
    const known = rows.filter((x) => x.day < day || (x.day === day && x.row.kind !== "write-off" && !isInterest(x.row))).map((x) => x.row);
    let left = unpaidOf(statement, { counts: (r) => known.includes(r) }).reduce((sum, lot) => (lot.interest ? sum : sum + lot.amount), 0);
    let overdue = left;
    // The oldest bill is paid first: what is unpaid is the newest bills.
    for (const bill of known.filter((r) => r.debit > 0 && !isInterest(r)).flatMap(billsOf).reverse()) {
      const unpaid = Math.min(bill.amount, left);
      left -= unpaid;
      if (bill.dueBy !== null && bill.dueBy >= day) overdue -= unpaid;
    }
    return round2(overdue);
  };

  const upTo = startOfDay(posted[posted.length - 1].date as number);
  const from = Math.max(range.start, startOfDay(statement.member.joinDate || range.start), interest.fromDate ?? range.start);
  const spans: InterestSpan[] = [];
  let worked = 0;
  let agrees = true;
  for (let day = from; day <= upTo; day = nextDay(day)) {
    const overdue = overdueOn(day);
    const last = spans[spans.length - 1];
    if (last && last.overdue === overdue && nextDay(last.to) === day) Object.assign(last, { to: day, days: last.days + 1 });
    else if (overdue > 0) spans.push({ from: day, to: day, days: 1, overdue, interest: 0 });
    worked += (overdue * interest.rate) / 100 / 365;
    // Paise are carried to the next month, so the books are never a rupee away.
    if (new Date(nextDay(day)).getDate() === 1) {
      const charged = posted.reduce((sum, r) => ((r.date as number) <= day ? sum + r.debit : sum), 0);
      if (Math.abs(worked - charged) >= 1) agrees = false;
    }
  }
  return {
    upTo,
    charged: round2(posted.reduce((sum, r) => sum + r.debit, 0)),
    spans: agrees ? spans.map((s) => ({ ...s, interest: round2((s.overdue * s.days * interest.rate) / 100 / 365) })) : [],
  };
}
