/** What a member owes on a day, and what the letter that nothing is owed can say. */
import type { AccountsResult, ChartConfig } from "@/lib/accounts";
import { openingsTyped, openingsUnsure } from "@/lib/carryForward";
import { formatDate } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";
import { membersOfYear } from "@/lib/lockedMembers";
import {
  DEFAULT_PAID_VIA,
  type DemandHead,
  type DuesMember,
  type DuesTransaction,
  INTEREST_HEAD_ID,
  type InterestSettings,
  type MemberDuesRecord,
  type MemberStatement,
  buildYearStatements,
  formatMemberLocation,
  getFinancialYearRange,
  hasAnyDemand,
  isInterestOn,
  keepsOldDues,
  orderMembersByFlat,
  statementsAsOn,
} from "@/lib/memberDues";
import { duesInOneAmount } from "@/lib/membersContribution";
import { changedSinceLastYear, duesAsOneAmount } from "@/lib/openingDues";

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;
const dayAfter = (day: number) => {
  const d = new Date(day);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
};

interface YearBooks {
  year: { year?: string; memberDues?: Record<string, MemberDuesRecord>; lock?: unknown; chartSnapshot?: ChartConfig | null } | null;
  members: DuesMember[];
  demands: DemandHead[];
  interest: InterestSettings;
  transactions: DuesTransaction[];
  legacyOpening?: Record<string, number>;
}

/** The members' accounts as if `now` were the time, with other dues or entries than the saved ones. */
const accountsAt = (data: YearBooks, now: number, transactions: DuesTransaction[], memberDues = data.year?.memberDues || {}) =>
  buildYearStatements({
    members: membersOfYear(data.year, data.members),
    yearLabel: data.year?.year,
    demands: data.demands,
    memberDues,
    legacyOpeningByName: data.legacyOpening,
    transactions,
    interest: data.interest,
    asLocked: keepsOldDues(data.year),
    now,
  });

/** Charges, interest and money received up to the end of the day; below zero: paid in advance. Null: no such member. */
export function owedOn(data: YearBooks, memberId: string, day: number): number | null {
  const next = dayAfter(day);
  // With the interest charged on that very day.
  const statements = accountsAt(data, next, data.transactions.filter((t) => t.date < next));
  return statementsAsOn(statements, next - 1).get(memberId)?.dueAsOfToday ?? null;
}

/** Interest of the month up to a day, and the day on which the books charge it. */
export interface RunningInterest {
  amount: number;
  chargedOn: number;
}

/**
 * The interest that has run in the month up to the end of the day and isn't
 * in the account yet: what the books charge at the month's end when everything
 * is paid on the next day. Null: none.
 */
export function runningInterest(data: YearBooks, memberId: string, day: number): RunningInterest | null {
  const next = dayAfter(day);
  const d = new Date(next);
  if (!isInterestOn(data.interest) || d.getDate() === 1) return null;
  const monthOver = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
  const paidUp: DuesTransaction = { id: "paid-up", date: next, amount: 1e9, transactionType: "income", type: "credit", memberId, incomeType: DEFAULT_PAID_VIA };
  const dues = data.year?.memberDues?.[memberId];
  const writeOffs = Object.fromEntries(Object.entries(dues?.writeOffs || {}).filter(([, w]) => w.date < next));
  const statements = accountsAt(data, monthOver, [...data.transactions.filter((t) => t.date < next), paidUp], { ...data.year?.memberDues, [memberId]: { ...dues, writeOffs } });
  const row = statements.get(memberId)?.rows.find((r) => r.headId === INTEREST_HEAD_ID && r.date !== null && r.date >= next && r.date < monthOver);
  return row ? { amount: row.debit, chargedOn: row.date as number } : null;
}

/** What a letter says a member owes: with the interest that is running, which the books charge only at the month's end. */
export function owedForLetter(data: YearBooks, memberId: string, day: number): { owed: number; interest: RunningInterest | null } | null {
  const booked = owedOn(data, memberId, day);
  if (booked === null) return null;
  const interest = runningInterest(data, memberId, day);
  return { owed: round2(booked + (interest?.amount || 0)), interest };
}

const plain = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/** The other flats in the same name that owe on a day. Each flat has a member of its own, so what is owed for one says nothing of the others. */
export function otherFlatsOwing(data: YearBooks, member: DuesMember, day: number): Array<{ member: DuesMember; owed: number }> {
  return orderMembersByFlat(data.members)
    .filter((m) => m.id !== member.id && plain(m.name) === plain(member.name) && formatMemberLocation(m) !== formatMemberLocation(member))
    .map((m) => ({ member: m, owed: owedForLetter(data, m.id, day)?.owed ?? 0 }))
    .filter(({ owed }) => owed >= 0.005);
}

/** What is left, at the end of a day, of last year's dues that the books have as one amount: without names, so any member can owe some of it. */
export function unnamedDues(accounts: AccountsResult, day: number): number {
  const { accounts: ids, left } = duesInOneAmount(accounts);
  const next = dayAfter(day);
  const later = accounts.postings.filter((p) => p.date >= next).flatMap((p) => p.lines.filter((l) => ids.includes(l.account)));
  return Math.max(round2(left - later.reduce((sum, l) => sum + l.amount, 0)), 0);
}

/**
 * Last year closed with other dues than this year starts with, as the notice
 * on Bills says (LastYearDuesNotice): the member's own, or those of the seller
 * whose dues they took over. Null: nothing of it concerns this member.
 */
export function otherDuesLastYear(
  data: {
    year: (Parameters<typeof openingsTyped>[0] & { year: string; lock?: unknown }) | null;
    previousYear: (Parameters<typeof openingsUnsure>[1] & { year: string }) | null;
    members: DuesMember[];
    statements: Map<string, MemberStatement>;
    /** The society's setup of accounts. */
    chart?: ChartConfig;
  },
  last: { statements: Map<string, MemberStatement>; demands: DemandHead[] } | null,
  memberId: string,
  now: number,
): { member: DuesMember; closing: number; opening: number } | null {
  const { year, previousYear, members, statements, chart = {} } = data;
  const end = getFinancialYearRange(previousYear?.year)?.end;
  if (!year || !previousYear || !last || year.lock || !end || end > now || !hasAnyDemand(last.demands)) return null;
  if (openingsTyped(year) || openingsUnsure(year, previousYear)) return null;
  const changed = changedSinceLastYear(members, year.year, last, statements, duesAsOneAmount(year.openingBalances, chart));
  const seen = new Set<string>();
  for (let id: string | undefined = memberId; id && !seen.has(id); ) {
    seen.add(id);
    const found = changed.find((c) => c.member.id === id);
    if (found) return found;
    const from: MemberStatement["transferredIn"] = statements.get(id)?.transferredIn;
    id = from?.carry ? from.fromMemberId : undefined;
  }
  return null;
}

/** Dues that went out of a member's account and were never paid by them. */
export interface NotPaid {
  how: "writtenOff" | "interestOff" | "takenOver";
  amount: number;
  date: number;
  /** The new owner who took them over. */
  by?: string;
}

/**
 * Up to the end of a day. `statement` and `lastYear`: the accounts of the
 * year and of the one before, which have what was really taken off (less than
 * was entered, once the rate was lowered); `otherYears`: the society's years
 * besides them, as dues given up in an earlier one were not paid either.
 */
export function notPaid(
  otherYears: Array<{ memberDues?: Record<string, MemberDuesRecord> | null }>,
  statement: MemberStatement | undefined,
  memberId: string,
  day: number,
  lastYear?: MemberStatement,
): NotPaid[] {
  const next = dayAfter(day);
  return [
    ...otherYears.flatMap((y) =>
      Object.values(y.memberDues?.[memberId]?.writeOffs || {}).map((w): NotPaid => ({
        how: w.interestOnly ? "interestOff" : "writtenOff",
        amount: round2((w.lines || []).reduce((sum, l) => sum + (Number(l?.amount) || 0), 0)),
        date: w.date,
      })),
    ),
    ...[lastYear, statement].flatMap((s) =>
      (s?.rows || []).flatMap((r): NotPaid[] => {
        if (r.date === null) return [];
        if (r.writeOff) return [{ how: r.writeOff.interestOnly ? "interestOff" : "writtenOff", amount: r.credit, date: r.date }];
        if (r.kind !== "transfer-out" || !(r.credit > 0)) return [];
        // The sale was undone after last year was locked: the dues are the member's own again.
        if (s === lastYear && statement && statement.member.nextMemberId !== s?.transferredOut?.toMemberId) return [];
        return [{ how: "takenOver", amount: r.credit, date: r.date, by: s?.transferredOut?.toName }];
      }),
    ),
  ]
    .filter((n) => n.amount > 0 && n.date < next)
    .sort((a, b) => a.date - b.date);
}

/** What the letter says about the charges up to its day: never that dues are paid which were given up or taken over, or those of another flat. */
export function paidText(owed: number, unpaid: NotPaid[], thisFlatOnly = false): string {
  const said = unpaid.map(({ how, amount, date, by }) => {
    const [sum, on] = [formatMoney(amount), formatDate(date)];
    if (how === "takenOver") return `${by || "The new owner"} took over ${sum} of the dues with the flat on ${on}.`;
    return how === "interestOff" ? `The society took off ${sum} of interest on ${on}; it was not paid.` : `The society gave up ${sum} of the dues and wrote it off in its books on ${on}; it was not paid.`;
  });
  const advance = owed < -0.005 ? `, and ${formatMoney(-owed)} is paid in advance` : "";
  return [...said, `All ${said.length ? "the other" : "maintenance and other"} charges ${thisFlatOnly ? "for this flat " : ""}up to that date are paid, as the society's books show${advance}.`].join(" ");
}
