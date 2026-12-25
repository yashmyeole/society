/**
 * Writing off a member's dues that can never be recovered.
 *
 * Rule 49 of the Maharashtra Co-operative Societies Rules and the model
 * bye-laws allow it only once the general body has agreed and the auditor has
 * certified that the money can't be recovered. The Registrar approves it too,
 * unless the society was classed A or B at its last audit and takes it from
 * the reserve it keeps for bad debts. The certificate also says that the
 * society has provided for it, so the form asks for that when the reserve is
 * short.
 *
 * It is taken from that reserve first. What the reserve doesn't hold is this
 * year's expenditure ("Bad debts written off", the line Form N has for it) or
 * comes out of the Reserve Fund. There is no cash or bank entry and no receipt.
 *
 * It is kept with the member's dues of the year, memberDues/{memberId}/
 * writeOffs/{id}: their statement shows it as a row (memberDues.ts) and the
 * final accounts post that same row (accounts.ts), so the two always agree.
 */
import { interestIn, unpaidOf } from "@/lib/duesKinds";
import { formatMoney } from "@/lib/format";
import { type AccountsResult, type ChartConfig, accountInfo } from "@/lib/accounts";
import { BAD_DEBTS, BAD_DEBTS_WRITTEN_OFF } from "@/lib/badDebts";
import { INTEREST_HEAD_ID, type MemberStatement, type WriteOffRecord, startOfDay } from "@/lib/memberDues";
import { NEW_FUND, usualPlace } from "@/lib/provisions";

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;

export const WRITE_OFF_EXPENSE = `exp:${BAD_DEBTS_WRITTEN_OFF}`;

export const writeOffPath = (yearId: string, memberId: string, id = "") =>
  `financialYears/${yearId}/memberDues/${memberId}/writeOffs${id ? `/${id}` : ""}`;

/** What the member owes at the end of a day (− paid ahead). */
export function balanceOn(statement: MemberStatement, date: number): number {
  const day = startOfDay(date);
  return statement.rows.reduce((balance, row) => (row.date === null || startOfDay(row.date) <= day ? row.balance : balance), statement.openingDue);
}

/**
 * The most that can be written off on a day: what the member owed then, less
 * whatever was paid since. A debt that was paid wasn't lost, and writing it
 * off too would leave the member with an advance.
 */
export function mostToWriteOff(statement: MemberStatement, date: number): number {
  const day = startOfDay(date);
  let most = balanceOn(statement, date);
  // Interest charged after that day falls away with the debt it is on.
  let interest = 0;
  statement.rows.forEach((row) => {
    if (row.date === null || row.upcoming || startOfDay(row.date) <= day) return;
    if (row.headId === INTEREST_HEAD_ID) interest += row.debit;
    most = Math.min(most, row.balance - interest);
  });
  return Math.max(0, round2(most));
}

/**
 * Where more was written off than these statements say was owed by then, as
 * with other interest settings: the rest would stand as an advance.
 */
export const writtenOffTooMuch = (statements: Iterable<MemberStatement>): string[] =>
  Array.from(statements).flatMap((s) =>
    s.rows.flatMap((r) =>
      r.writeOff && !r.writeOff.interestOnly && r.balance < -0.005 ? [`${s.member.name}: ${formatMoney(r.credit)} was written off, only ${formatMoney(Math.max(r.credit + r.balance, 0))} is owed by then`] : [],
    ),
  );

export interface Source {
  account: string;
  name: string;
  /** What it holds now. */
  holds: number;
}

const held = (account: string, accounts: AccountsResult, chart: ChartConfig): Source | null => {
  const holds = round2(-(accounts.balances.get(account)?.closing || 0));
  return holds > 0.004 ? { account, name: accountInfo(account, chart).name, holds } : null;
};

/** The reserve kept for bad debts, when it holds something. */
export function badDebtReserve(accounts: AccountsResult, chart: ChartConfig): Source | null {
  const place = usualPlace(BAD_DEBTS, chart);
  return place.startsWith(NEW_FUND) ? null : held(place, accounts, chart);
}

/** The Reserve Fund, when it holds something: rule 49 lets other dues be written off against it. */
export const generalReserve = (accounts: AccountsResult, chart: ChartConfig): Source | null =>
  held(usualPlace("Reserve Fund", chart), accounts, chart);

/** What an amount is taken from: the reserve for bad debts as far as it goes, then `rest`. */
export function writeOffLines(amount: number, reserve: Source | null, rest: string): WriteOffRecord["lines"] {
  const fromReserve = round2(Math.min(amount, reserve?.holds || 0));
  const left = round2(amount - fromReserve);
  return [
    ...(reserve && fromReserve > 0 ? [{ account: reserve.account, amount: fromReserve }] : []),
    ...(left > 0 ? [{ account: rest, amount: left }] : []),
  ];
}

export interface WriteOffForm {
  /** null: not a date. */
  date: number | null;
  amount: number;
  meetingDate: number | null;
  certificate: string;
}

/** What is wrong with the form, in words; "" when it can be saved. */
export function writeOffProblem(
  form: WriteOffForm,
  { most, start, end, now, label }: { most: number; start: number; end: number; now: number; label: string },
): string {
  if (form.meetingDate === null) return "Enter the date of the general body meeting that agreed to it.";
  if (form.meetingDate > now) return "The general body meeting is in the future. The dues can be written off once it has agreed.";
  if (!form.certificate.trim()) return "Enter the auditor's certificate: its number or date, or where the audit report says it.";
  if (form.date === null || form.date < start || form.date >= end) return `Enter a date of writing off within ${label}.`;
  if (form.date > now) return "The date of writing off is in the future.";
  if (!(form.amount > 0)) return "Enter the amount to write off.";
  if (form.amount > most + 0.004) return "That is more than can be written off on this date.";
  return "";
}

// ---------------------------------------------------------------------------
// Interest let off
// ---------------------------------------------------------------------------

/** Interest of an earlier year that is let off: it was that year's income, so it is an expense of this one. */
export const INTEREST_GIVEN_UP = "exp:Interest on dues given up";

/** The most interest that can be let off on a day: what was unpaid of it then, less what was paid since. */
export function mostInterestOff(statement: MemberStatement, date: number): number {
  const day = startOfDay(date);
  const unpaid = (until: number) => interestIn(unpaidOf(statement, { counts: (row) => row.date === null || startOfDay(row.date) <= until }));
  const last = statement.rows.reduce((max, row) => (!row.upcoming && row.date !== null ? Math.max(max, startOfDay(row.date)) : max), day);
  return round2(Math.min(unpaid(day), unpaid(last)));
}

/** It takes that much off this year's interest income (`account`), as far as the member was charged interest this year. */
export function interestOffLines(amount: number, statement: MemberStatement, account: string): WriteOffRecord["lines"] {
  let ofThisYear = 0;
  statement.rows.forEach((row) => {
    if (row.headId === INTEREST_HEAD_ID && !row.upcoming) ofThisYear += row.debit;
    if (row.writeOff?.interestOnly) row.writeOff.lines.forEach((l) => l.account !== INTEREST_GIVEN_UP && (ofThisYear -= l.amount));
  });
  const now = round2(Math.min(amount, Math.max(ofThisYear, 0)));
  const before = round2(amount - now);
  return [...(now > 0 ? [{ account, amount: now }] : []), ...(before > 0 ? [{ account: INTEREST_GIVEN_UP, amount: before }] : [])];
}
