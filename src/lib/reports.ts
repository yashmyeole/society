/**
 * Bills, defaulter ageing and the year-end statements, worked out from the
 * same member statements as the Ledger so every page shows the same figures.
 * No UI and no database here.
 */
import {
  type DemandFrequency,
  type DemandHead,
  type DuesMember,
  type DuesTransaction,
  type InterestSettings,
  type MemberStatement,
  type StatementRow,
  INTEREST_HEAD_ID,
  INTEREST_HEAD_NAME,
  amountInMonth,
  amountsInLedgers,
  annualAmount,
  billDueDate,
  chargedInMonth,
  countedIncomeHeads,
  duesPartOf,
  formatMemberLocation,
  getFinancialYearRange,
  interestRateCap,
  isIncomeFromMember,
  isInterestOn,
  isMemberOnDate,
  monthKey,
  monthYear,
  startOfDay,
} from "@/lib/memberDues";
import { type DuesLot, EARLIER_DUES, TAKEN_OVER_DUES, interestIn, kindsOfDues, unpaidLots, unpaidOf } from "@/lib/duesKinds";
import { type CashEntry, cashBalances, cashEffect, isBankMethod } from "@/lib/cash";
import type { ChartConfig } from "@/lib/accounts";
import { startsAgain } from "@/lib/entryDetails";
import { givesReceipt } from "@/lib/ownHeads";
import { type SocietyProfile, hasPaymentDetails, isMaharashtra } from "@/lib/society";

export { monthKey };

const round2 = (n: number) => Math.round(n * 100) / 100;
const DAY = 24 * 60 * 60 * 1000;

/** The 12 months (1st of each) of a financial year. */
export function yearMonths(yearLabel?: string): number[] {
  const range = getFinancialYearRange(yearLabel);
  if (!range) return [];
  const start = new Date(range.start);
  return Array.from({ length: 12 }, (_, k) =>
    new Date(start.getFullYear(), start.getMonth() + k, 1).getTime(),
  );
}

const nextMonth = (ms: number) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
};

/** "2025-26" from "2025-2026". */
export function shortYear(yearLabel?: string): string {
  const m = yearLabel?.match(/(\d{4})/);
  if (!m) return yearLabel || "";
  const start = Number(m[1]);
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------
// Bills
// ---------------------------------------------------------------------------

export interface BillLine {
  particulars: string;
  amount: number;
  /** A one-time charge that wasn't raised on the bill date: when it was, and its own last day to pay. */
  raisedOn?: number;
  payBy?: number;
}

export interface Bill {
  memberId: string;
  memberName: string;
  location: string;
  contactNumber?: string;
  billNo: string;
  /** Its number within the month. */
  serial: number;
  billDate: number;
  dueDate: number;
  /** Balance before this bill, without last month's interest (+ arrears, - advance). */
  previousBalance: number;
  interestLines: BillLine[];
  interest: number;
  charges: BillLine[];
  current: number;
  totalPayable: number;
  /** Bill date is after today. */
  upcoming: boolean;
}

/** What was billed when a month's bills were issued (stored with the year). */
export interface IssuedBills {
  at: number;
  by?: string;
  byEmail?: string;
  revision: number;
  /** memberId -> total payable as issued. */
  totals: Record<string, number>;
  /** memberId -> number of the bill in the month, which it keeps. Missing in what was issued before this was kept. */
  numbers?: Record<string, number>;
  count: number;
  payable: number;
}

export function issuedSnapshot(
  bills: Bill[],
  previous: IssuedBills | null | undefined,
  by: { uid: string; email?: string | null },
): IssuedBills {
  const totals: Record<string, number> = {};
  bills.forEach((b) => (totals[b.memberId] = round2(b.totalPayable)));
  return {
    at: Date.now(),
    by: by.uid,
    byEmail: by.email || "",
    revision: (previous?.revision || 0) + 1,
    totals,
    numbers: { ...previous?.numbers, ...Object.fromEntries(bills.map((b) => [b.memberId, b.serial])) },
    count: bills.length,
    payable: round2(bills.reduce((s, b) => s + Math.max(b.totalPayable, 0), 0)),
  };
}

export interface BillChange {
  memberId: string;
  name: string;
  location: string;
  /** null: no bill then / now. */
  was: number | null;
  now: number | null;
}

/** Bills whose total payable differs from what was issued. */
export function billChanges(bills: Bill[], issued: IssuedBills): BillChange[] {
  const changes: BillChange[] = [];
  const seen = new Set<string>();
  bills.forEach((b) => {
    seen.add(b.memberId);
    const was = issued.totals?.[b.memberId];
    if (was === undefined || Math.abs(was - b.totalPayable) > 0.004) {
      changes.push({
        memberId: b.memberId,
        name: b.memberName,
        location: b.location,
        was: was === undefined ? null : was,
        now: round2(b.totalPayable),
      });
    }
  });
  Object.entries(issued.totals || {}).forEach(([memberId, was]) => {
    if (!seen.has(memberId)) changes.push({ memberId, name: "", location: "", was, now: null });
  });
  return changes;
}

/**
 * The bill of one member for the month starting `billDate`:
 * previous balance + interest posted up to the bill date + this month's
 * charges. Receipts after the bill date show on the next bill.
 *
 * A one-time charge raised during a month is on the first bill after it: a
 * bill can't ask for what wasn't charged yet. `sameMonth` names the rows
 * that were on the bill of their own month (issued before this rule, or in
 * a year locked then).
 */
export function buildBill({
  statement,
  billDate,
  serial,
  yearLabel,
  demands,
  interest,
  contactNumber,
  sameMonth,
  now = Date.now(),
}: {
  statement: MemberStatement;
  billDate: number;
  serial: number;
  yearLabel?: string;
  demands: DemandHead[];
  interest: InterestSettings;
  contactNumber?: string;
  sameMonth?: (row: StatementRow) => boolean;
  now?: number;
}): Bill {
  const end = nextMonth(billDate);
  const previousMonth = new Date(
    new Date(billDate).getFullYear(),
    new Date(billDate).getMonth() - 1,
    1,
  ).getTime();
  const frequencies = new Map<string, DemandFrequency>(
    demands.map((h) => [h.id, h.frequency]),
  );

  let before = statement.openingDue;
  const interestLines: BillLine[] = [];
  const charges: BillLine[] = [];
  let dueDate = Number.POSITIVE_INFINITY;
  let ownDueDate = Number.POSITIVE_INFINITY;

  statement.rows.forEach((row) => {
    if (row.date === null) return;
    if (isRaisedDuringMonth(row, frequencies) && !sameMonth?.(row)) {
      if (row.date > previousMonth && row.date < billDate) {
        const payBy = billDueDate(row.date, interest.graceDays, "one-time");
        charges.push({ particulars: row.particulars, amount: row.debit, raisedOn: row.date, payBy });
        ownDueDate = Math.min(ownDueDate, payBy);
      } else if (row.date < billDate) before = round2(before + row.debit);
      return;
    }
    const isInterest = row.kind === "demand" && row.headId === INTEREST_HEAD_ID;
    const beforeBill =
      row.date < billDate || (row.kind === "transfer-in" && row.date <= billDate);
    if (beforeBill) {
      before = round2(before + row.debit - row.credit);
      if (isInterest && row.date >= previousMonth) {
        interestLines.push({ particulars: row.particulars, amount: row.debit });
      }
    } else if (row.kind === "demand" && !isInterest && row.date < end) {
      charges.push({ particulars: row.particulars, amount: row.debit });
      dueDate = Math.min(
        dueDate,
        billDueDate(row.date, interest.graceDays, (row.headId && frequencies.get(row.headId)) || "monthly"),
      );
    }
  });

  const interestAmount = round2(interestLines.reduce((s, l) => s + l.amount, 0));
  const current = round2(charges.reduce((s, l) => s + l.amount, 0));
  const previousBalance = round2(before - interestAmount);
  const member = statement.member;
  const month = new Date(billDate);
  return {
    memberId: member.id,
    memberName: member.name,
    location: formatMemberLocation(member),
    contactNumber,
    serial,
    billNo: `${shortYear(yearLabel)}/${String(month.getMonth() + 1).padStart(2, "0")}/${String(serial).padStart(3, "0")}`,
    billDate,
    dueDate: Number.isFinite(dueDate)
      ? dueDate
      : Number.isFinite(ownDueDate) && ownDueDate >= billDate
        ? ownDueDate
        : billDueDate(billDate, interest.graceDays),
    previousBalance,
    interestLines,
    interest: interestAmount,
    charges,
    current,
    totalPayable: round2(previousBalance + interestAmount + current),
    upcoming: billDate > now,
  };
}

/** A one-time charge that isn't dated the 1st, the day of the bills. */
const isRaisedDuringMonth = (row: StatementRow, frequencies: Map<string, DemandFrequency>): boolean =>
  row.kind === "demand" && row.date !== null && frequencies.get(row.headId || "") === "one-time" && new Date(row.date).getDate() !== 1;

/** Bills of a month for everyone who is a member on the bill date or is charged in it. */
export function buildMonthBills({
  statements,
  orderedMembers,
  billDate,
  yearLabel,
  demands,
  interest,
  contactOf,
  issued = {},
  asLocked = false,
  now = Date.now(),
}: {
  statements: Map<string, MemberStatement>;
  orderedMembers: DuesMember[];
  billDate: number;
  yearLabel?: string;
  demands: DemandHead[];
  interest: InterestSettings;
  contactOf?: (memberId: string) => string | undefined;
  /** The bills issued so far, by month: they keep their numbers. */
  issued?: Record<string, IssuedBills>;
  /** A year locked before these rules (keepsOldDues): printed as it was. */
  asLocked?: boolean;
  now?: number;
}): Bill[] {
  const bills: Bill[] = [];
  const frequencies = new Map<string, DemandFrequency>(demands.map((h) => [h.id, h.frequency]));
  const theirs = asLocked ? undefined : issued[monthKey(billDate)];
  // Issued before the numbers were kept: they went by the order of the flats.
  const numbers =
    theirs?.numbers ||
    Object.fromEntries(orderedMembers.filter((m) => theirs?.totals?.[m.id] !== undefined).map((m, i) => [m.id, i + 1]));
  let last = Math.max(0, ...Object.values(numbers));
  orderedMembers.forEach((member) => {
    const statement = statements.get(member.id);
    if (!statement) return;
    const build = (date: number, serial: number, sameMonth?: (row: StatementRow) => boolean) =>
      buildBill({ statement, billDate: date, serial, yearLabel, demands, interest, contactNumber: contactOf?.(member.id), sameMonth, now });
    /** It was on the bill of its own month, by what was issued then. */
    const wasOnItsMonth = (row: StatementRow): boolean => {
      const month = new Date(row.date as number);
      const first = new Date(month.getFullYear(), month.getMonth(), 1).getTime();
      const then = issued[monthKey(first)];
      const total = then && !then.numbers ? then.totals?.[member.id] : undefined;
      if (total === undefined) return false;
      const raised = statement.rows.filter((r) => isRaisedDuringMonth(r, frequencies) && monthKey(r.date as number) === monthKey(first));
      const without = build(first, 0).totalPayable;
      return Math.abs(total - without) > 0.004 && Math.abs(total - without - raised.reduce((sum, r) => sum + r.debit, 0)) < 0.005;
    };
    const bill = build(billDate, numbers[member.id] || last + 1, asLocked ? () => true : wasOnItsMonth);
    const member0 = isMemberOnDate(member, billDate);
    if (bill.charges.length > 0 || (member0 && Math.abs(bill.totalPayable) > 0.004)) {
      bills.push(bill);
      if (!numbers[member.id]) last += 1;
    }
  });
  return bills;
}

/** Text of a bill for WhatsApp. */
export function billMessage(bill: Bill, society: SocietyProfile, formatMoney: (n: number) => string, formatDate: (n: number) => string): string {
  const lines = [
    `*${society.name || "Society"}* – Maintenance bill ${monthYear(new Date(bill.billDate))}`,
    `${bill.memberName}${bill.location ? ` (${bill.location})` : ""}`,
    `Bill no. ${bill.billNo}, dated ${formatDate(bill.billDate)}`,
    "",
  ];
  if (bill.previousBalance > 0) lines.push(`Arrears: ${formatMoney(bill.previousBalance)}`);
  if (bill.previousBalance < 0) lines.push(`Advance: -${formatMoney(-bill.previousBalance)}`);
  if (bill.interest > 0) lines.push(`Interest on arrears: ${formatMoney(bill.interest)}`);
  bill.charges.forEach((c) => lines.push(`${c.particulars}${c.raisedOn ? ` (of ${formatDate(c.raisedOn)})` : ""}: ${formatMoney(c.amount)}`));
  lines.push("");
  lines.push(
    bill.totalPayable > 0
      ? `*Total payable: ${formatMoney(bill.totalPayable)}* by ${formatDate(bill.dueDate)}`
      : bill.totalPayable < 0
        ? `Nothing to pay – advance of ${formatMoney(-bill.totalPayable)} held.`
        : "Nothing to pay. Thank you.",
  );
  if (society.upiId) lines.push(`UPI: ${society.upiId}`);
  if (society.bankAccountNumber) {
    lines.push(`Bank: A/c ${society.bankAccountNumber}${society.ifsc ? `, IFSC ${society.ifsc}` : ""}`);
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Defaulters (ageing)
// ---------------------------------------------------------------------------

export type AgeBucket = "broughtForward" | "upTo1" | "upTo3" | "upTo6" | "over6";

export const AGE_BUCKETS: Array<{ key: AgeBucket; label: string }> = [
  { key: "broughtForward", label: "From before, date not known" },
  { key: "upTo1", label: "Up to 1 month" },
  { key: "upTo3", label: "1–3 months" },
  { key: "upTo6", label: "3–6 months" },
  { key: "over6", label: "Over 6 months" },
];

export interface DuesAgeing {
  statement: MemberStatement;
  total: number;
  interest: number;
  buckets: Record<AgeBucket, number>;
  /** Date of the oldest unpaid amount (FY start for brought-forward dues of no known date). */
  oldestDate: number | null;
  /** What it is made of, the oldest last year's first. */
  lots: AgedLot[];
  /** The oldest is from before that date, or from last year without a date. */
  oldestIs?: "before" | "unknown";
  /** The part that is older than three months. */
  older: number;
  /** Owed from last year, it isn't known since when, and it can be less than three months. */
  undated: number;
  /** Of bills for several months: the months still to come, which aren't in the total. */
  later: number;
  overThreeMonths: boolean;
}

/** A lot with what is known of its date. */
export type AgedLot = DuesLot & { known?: "date" | "before" | "unknown" };

/** A bill for several months as one for each month: who pays month by month is behind only with the months that have begun. */
const monthByMonth = (s: MemberStatement): MemberStatement => ({
  ...s,
  rows: s.rows.flatMap((row): StatementRow[] =>
    row.kind === "demand" && row.monthParts
      ? row.monthParts.map((p, i) => ({ ...row, key: `${row.key}-${i}`, date: p.month, debit: p.amount, monthParts: undefined }))
      : [row],
  ),
});

/**
 * What this year started with, by the dates last year's books have for it.
 * What was paid since cleared the oldest of it first. Where last year isn't
 * in the app, or closed with another amount, the date isn't known.
 */
function dateOpening(own: DuesLot[], openingDue: number, last: MemberStatement | undefined, lastStart: number): AgedLot[] {
  if (!last || Math.abs(last.closingDue - openingDue) > 0.01) return own.map((lot) => ({ ...lot, known: "unknown" }));
  const prior = unpaidOf(monthByMonth(last)).reverse();
  const names = new Map(last.charges.map((c) => [c.headId, c.name]));
  return [true, false].flatMap((interest): AgedLot[] => {
    let left = round2(own.reduce((sum, lot) => (!!lot.interest === interest ? sum + lot.amount : sum), 0));
    const lots = prior.flatMap((lot): AgedLot[] => {
      const amount = !!lot.interest === interest ? Math.min(lot.amount, left) : 0;
      if (!(amount > 0)) return [];
      left = round2(left - amount);
      const name = lot.name || names.get(lot.headId);
      return [{ ...lot, ...(name ? { name } : {}), amount, before: true, date: lot.date ?? lastStart, known: lot.date === null ? "before" : "date" }];
    });
    return left > 0 ? [...lots, { headId: EARLIER_DUES, amount: left, before: true, date: null, known: "unknown", ...(interest ? { interest } : {}) }] : lots;
  });
}

/**
 * What a year locked before the ages followed the charges leaves unpaid, as
 * it was printed then: everything paid clears the oldest dues first, a
 * returned cheque is a new bill, and interest brought forward isn't told apart.
 */
function lotsAsPrinted(s: MemberStatement, start: number, asOf: number): DuesLot[] {
  const lots: Array<DuesLot & { on: number; bf: boolean }> = [];
  let credit = Math.max(-s.openingDue, 0);
  if (s.openingDue > 0) {
    (s.openingParts?.length ? s.openingParts : [{ name: "", amount: s.openingDue }]).forEach((p) =>
      lots.push({ headId: EARLIER_DUES, ...(p.name ? { name: p.name } : {}), amount: p.amount, before: true, date: null, on: start, bf: true }),
    );
  }
  s.rows.forEach((row) => {
    if (row.date === null || row.date > asOf) return;
    if (row.debit > 0) {
      const bf = row.kind === "transfer-in";
      const interest = row.headId === INTEREST_HEAD_ID;
      lots.push({ headId: row.headId || (bf ? TAKEN_OVER_DUES : EARLIER_DUES), amount: row.debit, before: false, date: row.date, on: row.date, bf, ...(bf ? { takenOver: true } : {}), ...(interest ? { interest } : {}) });
    }
    credit += row.credit;
  });
  lots.sort((a, b) => Number(b.bf) - Number(a.bf) || a.on - b.on);
  return lots.flatMap(({ on: _on, bf: _bf, ...lot }) => {
    void [_on, _bf];
    const used = Math.min(lot.amount, credit);
    credit = round2(credit - used);
    const amount = round2(lot.amount - used);
    return amount > 0 ? [{ ...lot, amount }] : [];
  });
}

/**
 * Outstanding dues of one member split by age: what the charges leave unpaid
 * (unpaidOf, as in the balance sheet); entries dated after `asOf` are left out.
 *
 * `lastYear`: the members' accounts of the year before, for the dates of what
 * was brought forward; `statements`: this year's, for arrears taken over with
 * a flat. A year locked before these were used stays as it was printed.
 */
export function ageDues(
  statement: MemberStatement,
  yearLabel: string | undefined,
  asOf: number,
  { lastYear, statements }: { lastYear?: Map<string, MemberStatement> | null; statements?: Map<string, MemberStatement> } = {},
): DuesAgeing | null {
  const start = getFinancialYearRange(yearLabel)?.start ?? 0;
  const lastStart = new Date(new Date(start).getFullYear() - 1, 3, 1).getTime();
  const counts = (row: StatementRow) => row.date !== null && row.date <= asOf;
  const unpaid = (s: MemberStatement, whenSold: boolean, depth = 0): AgedLot[] => {
    const seller = depth < 6 ? statements?.get(s.transferredIn?.fromMemberId || "") : undefined;
    const all: AgedLot[] = unpaidOf(monthByMonth(s), {
      counts,
      whenSold,
      sellerLots: seller && (() => unpaid(seller, true, depth + 1).map((lot) => ({ ...lot, known: lot.known || "date" }))),
    });
    const opening = (lot: AgedLot) => lot.date === null && !lot.known;
    const own = all.filter(opening);
    return own.length ? [...dateOpening(own, s.openingDue, lastYear?.get(s.member.id), lastStart), ...all.filter((lot) => !opening(lot))] : all;
  };
  const lots: AgedLot[] = statement.duesOldestFirst ? lotsAsPrinted(statement, start, asOf) : unpaid(statement, false);

  const buckets: Record<AgeBucket, number> = {
    broughtForward: 0,
    upTo1: 0,
    upTo3: 0,
    upTo6: 0,
    over6: 0,
  };
  let total = 0;
  let older = 0;
  let undated = 0;
  let oldest: number | null = null;
  let oldestIs: DuesAgeing["oldestIs"];
  for (const lot of lots) {
    const date = lot.date ?? start;
    total += lot.amount;
    if (oldest === null || date < oldest || (date === oldest && lot.known === "unknown")) {
      oldest = date;
      oldestIs = lot.known === "before" || lot.known === "unknown" ? lot.known : undefined;
    }
    const days = Math.round((startOfDay(asOf) - startOfDay(date)) / DAY);
    if (days > 91) older += lot.amount;
    else if (lot.known === "unknown") undated += lot.amount;
    const key: AgeBucket = lot.date === null || (lot.takenOver && !lot.known)
      ? "broughtForward"
      : days <= 30
        ? "upTo1"
        : days <= 91
          ? "upTo3"
          : days <= 182
            ? "upTo6"
            : "over6";
    buckets[key] = round2(buckets[key] + lot.amount);
  }
  total = round2(total);
  if (total <= 0.004) return null;
  lots.sort((a, b) => (a.date ?? 0) - (b.date ?? 0));
  const balance = statement.rows.reduce((sum, row) => (counts(row) ? sum + row.debit - row.credit : sum), statement.openingDue);
  return {
    statement,
    total,
    lots,
    older: round2(older),
    undated: round2(undated),
    later: Math.max(round2(balance - total), 0),
    ...(oldestIs ? { oldestIs } : {}),
    interest: interestIn(lots),
    buckets,
    oldestDate: oldest,
    overThreeMonths: older > 0.004,
  };
}

/** Everyone's dues by age. `lastYear`: see ageDues. */
export function ageAll(list: MemberStatement[], yearLabel: string | undefined, asOf: number, lastYear?: Map<string, MemberStatement> | null): DuesAgeing[] {
  const statements = new Map(list.map((s) => [s.member.id, s]));
  return list.map((s) => ageDues(s, yearLabel, asOf, { lastYear, statements })).filter((a): a is DuesAgeing => !!a);
}

/**
 * Of bills for several months, what is for the months still to come: in the
 * members' accounts, but not pending yet. Also of members who owe nothing
 * else, so that the pending dues and this come to what the accounts say.
 */
export function billedAhead(list: MemberStatement[], ageing: DuesAgeing[], asOf: number): number {
  const due = list.reduce(
    (sum, s) => sum + Math.max(s.rows.reduce((balance, row) => (row.date !== null && row.date <= asOf ? balance + row.debit - row.credit : balance), s.openingDue), 0),
    0,
  );
  return Math.max(round2(due - ageing.reduce((sum, a) => sum + a.total, 0)), 0);
}

/** What a member owes by what it is for, and since when; null: from last year, date not known. */
export function owedByKind(a: DuesAgeing, demands: DemandHead[]): Array<{ name: string; amount: number; since: number | null }> {
  const { ofLot, compare } = kindsOfDues(demands);
  const kinds = new Map<string, { key: string; name: string; amount: number; since: number | null }>();
  a.lots.forEach((lot) => {
    const kind = ofLot(lot);
    const date = lot.known === "unknown" || lot.known === "before" ? null : lot.date;
    const was = kinds.get(kind.key);
    kinds.set(kind.key, {
      ...kind,
      amount: round2((was?.amount || 0) + lot.amount),
      since: was ? (was.since === null || date === null ? null : Math.min(was.since, date)) : date,
    });
  });
  return Array.from(kinds.values()).sort(compare);
}

/** "Unpaid since 01/04/2026" */
export const unpaidSince = (a: Pick<DuesAgeing, "oldestDate" | "oldestIs">, formatDate: (n: number) => string): string =>
  a.oldestDate === null ? "" : a.oldestIs === "unknown" ? "From last year, date not known" : `Unpaid since ${a.oldestIs === "before" ? "before " : ""}${formatDate(a.oldestDate)}`;

export interface HeadDues {
  /** Demand head, INTEREST_HEAD_ID, EARLIER_DUES, TAKEN_OVER_DUES, or a kind only last year had. */
  headId: string;
  name: string;
  amount: number;
}

/**
 * What members owe, by the charge it is for (duesKinds.ts); the amounts add
 * up to the members' dues of the balance sheet.
 */
export function duesByHead(statements: Iterable<MemberStatement>, demands: DemandHead[], wholeYear: boolean): HeadDues[] {
  const { ofLot, compare } = kindsOfDues(demands);
  const totals = new Map<string, HeadDues>();
  unpaidLots(statements, wholeYear).forEach((lots) =>
    lots.forEach((lot) => {
      const { key, name } = ofLot(lot);
      totals.set(key, { headId: key, name, amount: round2((totals.get(key)?.amount || 0) + lot.amount) });
    }),
  );
  return Array.from(totals.values())
    .filter((h) => Math.abs(h.amount) > 0.004)
    .sort((a, b) => compare({ key: a.headId, name: a.name }, { key: b.headId, name: b.name }));
}

/** "As on" date for a year: today, the last day of a past year, or the first of one that hasn't begun. */
export function yearAsOf(yearLabel?: string, now = Date.now()): number {
  const range = getFinancialYearRange(yearLabel);
  if (!range) return now;
  return Math.max(range.start, Math.min(now, range.end - 1));
}

export function reminderMessage(
  a: DuesAgeing,
  society: SocietyProfile,
  asOf: number,
  formatMoney: (n: number) => string,
  formatDate: (n: number) => string,
): string {
  const m = a.statement.member;
  const location = formatMemberLocation(m);
  const lines = [
    `Dear ${m.name},`,
    "",
    `This is a gentle reminder from ${society.name || "the society"} that ${formatMoney(a.total)} is outstanding${
      location ? ` for flat ${location}` : ""
    } as on ${formatDate(asOf)}${a.interest > 0 ? ` (including interest of ${formatMoney(a.interest)})` : ""}.`,
    ...(a.older > 0.004 && a.older < a.total - 0.004 ? [`Of it ${formatMoney(a.older)} is older than 3 months.`] : []),
    "Kindly pay at the earliest.",
  ];
  if (society.upiId) lines.push(`UPI: ${society.upiId}`);
  if (society.bankAccountNumber) {
    lines.push(`Bank: A/c ${society.bankAccountNumber}${society.ifsc ? `, IFSC ${society.ifsc}` : ""}`);
  }
  lines.push("", "Please ignore this message if already paid.", `– ${society.signatory || "Treasurer"}, ${society.name || ""}`.trim());
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Receipts & Payments account
// ---------------------------------------------------------------------------

export const CONTRA_HEAD = "Contra";

export interface HeadTotal {
  head: string;
  amount: number;
  count: number;
}

export interface ReceiptsPayments {
  opening: { bank: number; cash: number };
  receipts: HeadTotal[];
  payments: HeadTotal[];
  /** Contra entries in minus out; not zero when they don't pair up. */
  contraNet: number;
  totalReceipts: number;
  totalPayments: number;
  closing: { bank: number; cash: number };
}

type Entry = CashEntry & {
  incomeType?: string;
  expenseType?: string;
  date: number;
};

export function buildReceiptsPayments(
  entries: Entry[],
  opening: { bank?: number; cash?: number },
): ReceiptsPayments {
  const receipts = new Map<string, HeadTotal>();
  const payments = new Map<string, HeadTotal>();
  let contraNet = 0;
  const add = (map: Map<string, HeadTotal>, head: string, amount: number) => {
    const row = map.get(head) || { head, amount: 0, count: 0 };
    row.amount = round2(row.amount + amount);
    row.count += 1;
    map.set(head, row);
  };
  entries.forEach((t) => {
    const head =
      (t.transactionType === "income" ? t.incomeType : t.expenseType)?.trim() || "";
    if (head.toLowerCase() === CONTRA_HEAD.toLowerCase()) {
      contraNet = round2(contraNet + cashEffect(t));
      return;
    }
    if (t.transactionType === "income") add(receipts, head || "Other receipts", cashEffect(t));
    else add(payments, head || "Other payments", Number(t.amount) || 0);
  });
  const sort = (m: Map<string, HeadTotal>) =>
    Array.from(m.values())
      .filter((r) => Math.abs(r.amount) > 0.004 || r.count > 0)
      .sort((a, b) => b.amount - a.amount);
  const r = sort(receipts);
  const p = sort(payments);
  const open = { bank: Number(opening.bank) || 0, cash: Number(opening.cash) || 0 };
  return {
    opening: open,
    receipts: r,
    payments: p,
    contraNet,
    totalReceipts: round2(r.reduce((s, x) => s + x.amount, 0)),
    totalPayments: round2(p.reduce((s, x) => s + x.amount, 0)),
    closing: cashBalances(entries, open),
  };
}

/** Lowest cash-in-hand balance in the year (a negative one is an audit objection). */
export function lowestCashBalance(
  entries: Entry[],
  openingCash: number,
): { balance: number; date: number | null } {
  let lowest = { balance: Number(openingCash) || 0, date: null as number | null };
  balancesByDay(entries.filter((t) => !isBankMethod(t.paymentMethod)), openingCash).forEach(({ day, balance }) => {
    if (balance < lowest.balance) lowest = { balance, date: day };
  });
  return lowest;
}

/** What cash or one bank account held at the end of every day that had an entry. */
export function balancesByDay(entries: Array<CashEntry & { date: number }>, opening: number): Array<{ day: number; balance: number }> {
  const byDay = new Map<number, number>();
  entries.forEach((t) => {
    const day = startOfDay(t.date);
    byDay.set(day, (byDay.get(day) || 0) + cashEffect(t));
  });
  let balance = Number(opening) || 0;
  return Array.from(byDay.keys())
    .sort((a, b) => a - b)
    .map((day) => ({ day, balance: (balance = round2(balance + (byDay.get(day) || 0))) }));
}

// ---------------------------------------------------------------------------
// Member dues control account
// ---------------------------------------------------------------------------

export interface DuesControl {
  openingArrears: number;
  openingAdvance: number;
  demandByHead: Array<{ headId: string; name: string; amount: number }>;
  interest: number;
  reversals: number;
  receipts: number;
  /** Dues given up for good: no longer owed, though never received. */
  writtenOff: number;
  transfersNet: number;
  closingNet: number;
  closingArrears: number;
  closingAdvance: number;
  /** Dues receipts in the cash book (up to the same date). */
  cashbookReceipts: number;
  /** Dues receipts that match no member: they are in no ledger. */
  unallocated: DuesTransaction[];
  difference: number;
}

export function buildDuesControl({
  statements,
  members,
  transactions,
  demands,
  asOf,
}: {
  statements: MemberStatement[];
  members: DuesMember[];
  transactions: DuesTransaction[];
  demands: DemandHead[];
  asOf: number;
}): DuesControl {
  let openingArrears = 0;
  let openingAdvance = 0;
  let interest = 0;
  let reversals = 0;
  let receipts = 0;
  let writtenOff = 0;
  let transfersNet = 0;
  let closingArrears = 0;
  let closingAdvance = 0;
  const byHead = new Map<string, { headId: string; name: string; amount: number }>();
  demands.forEach((h) => byHead.set(h.id, { headId: h.id, name: h.name, amount: 0 }));

  statements.forEach((s) => {
    if (s.openingDue > 0) openingArrears += s.openingDue;
    else openingAdvance += -s.openingDue;
    let balance = s.openingDue;
    s.rows.forEach((row) => {
      if (row.date !== null && row.date > asOf) return;
      balance += row.debit - row.credit;
      if (row.kind === "demand") {
        if (row.headId === INTEREST_HEAD_ID) interest += row.debit;
        else {
          const key = row.headId || "other";
          const entry = byHead.get(key) || { headId: key, name: row.particulars, amount: 0 };
          entry.amount += row.debit;
          byHead.set(key, entry);
        }
      } else if (row.kind === "payment") receipts += row.credit;
      else if (row.kind === "write-off") writtenOff += row.credit;
      else if (row.kind === "reversal" || row.kind === "refund") reversals += row.debit;
      else transfersNet += row.debit - row.credit;
    });
    balance = round2(balance);
    if (balance > 0) closingArrears += balance;
    else closingAdvance += -balance;
  });

  const counted = countedIncomeHeads(demands, statements.some((s) => s.duesOldestFirst));
  const inLedgers = amountsInLedgers(statements);
  const unallocated: DuesTransaction[] = [];
  let cashbookReceipts = 0;
  transactions.forEach((t) => {
    if (t.date > asOf || t.type === "debit" || t.transactionType !== "income") return;
    const dues = duesPartOf(t, counted, inLedgers, members);
    if (!dues) return;
    cashbookReceipts += dues;
    if (!members.some((m) => isIncomeFromMember(t, m))) unallocated.push(t);
  });

  const demandByHead = Array.from(byHead.values())
    .map((h) => ({ ...h, amount: round2(h.amount) }))
    .filter((h) => h.amount > 0);
  const opening = openingArrears - openingAdvance;
  const closingNet = round2(
    opening +
      demandByHead.reduce((s, h) => s + h.amount, 0) +
      interest +
      reversals -
      receipts -
      writtenOff +
      transfersNet,
  );
  const unallocatedTotal = unallocated.reduce((s, t) => s + (Number(t.amount) || 0), 0);
  return {
    openingArrears: round2(openingArrears),
    openingAdvance: round2(openingAdvance),
    demandByHead,
    interest: round2(interest),
    reversals: round2(reversals),
    receipts: round2(receipts),
    writtenOff: round2(writtenOff),
    transfersNet: round2(transfersNet),
    closingNet,
    closingArrears: round2(closingArrears),
    closingAdvance: round2(closingAdvance),
    cashbookReceipts: round2(cashbookReceipts),
    unallocated,
    difference: round2(cashbookReceipts - unallocatedTotal - receipts),
  };
}

// ---------------------------------------------------------------------------
// Demand register (month x head)
// ---------------------------------------------------------------------------

export interface DemandRegisterRow {
  month: number;
  byHead: Record<string, number>;
  interest: number;
  total: number;
  received: number;
  /** All members' dues at the end of the month (+ due, - advance). */
  closing: number;
  /** Refunds, transfers and dues written off in the month (net). */
  other?: number;
  upcoming: boolean;
}

export function buildDemandRegister(
  statements: MemberStatement[],
  yearLabel: string | undefined,
  now = Date.now(),
): {
  heads: Array<{ id: string; name: string }>;
  rows: DemandRegisterRow[];
  opening: number;
  /** Charged and received up to today, as in the dues control account; the rows have the whole year. */
  soFar: Pick<DemandRegisterRow, "byHead" | "interest" | "total" | "received">;
} {
  const months = yearMonths(yearLabel);
  const heads: Array<{ id: string; name: string }> = [];
  const rows: DemandRegisterRow[] = months.map((month) => ({
    month,
    byHead: {},
    interest: 0,
    total: 0,
    received: 0,
    closing: 0,
    upcoming: month > now,
  }));
  const soFar = { byHead: {} as Record<string, number>, interest: 0, total: 0, received: 0 };
  const rowOf = (date: number | null) => {
    if (date === null) return undefined;
    for (let k = months.length - 1; k >= 0; k--) if (date >= months[k]) return rows[k];
    return undefined;
  };
  statements.forEach((s) =>
    s.rows.forEach((row) => {
      const target = rowOf(row.date);
      if (!target) return;
      const counts = (row.date as number) <= now;
      if (row.kind === "demand") {
        if (row.headId === INTEREST_HEAD_ID) target.interest += row.debit;
        else {
          const id = row.headId || "other";
          if (!heads.some((h) => h.id === id)) {
            const charge = s.charges.find((c) => c.headId === id);
            heads.push({ id, name: charge?.name || "Other" });
          }
          target.byHead[id] = round2((target.byHead[id] || 0) + row.debit);
          if (counts) soFar.byHead[id] = round2((soFar.byHead[id] || 0) + row.debit);
        }
        target.total = round2(target.total + row.debit);
        if (counts) soFar.total = round2(soFar.total + row.debit);
      } else if (row.kind === "payment" || row.kind === "reversal") {
        const received = row.kind === "payment" ? row.credit : -row.debit;
        target.received = round2(target.received + received);
        if (counts) soFar.received = round2(soFar.received + received);
      } else {
        // Refunds, flat transfers and dues written off move the balance too.
        target.other = round2((target.other || 0) + row.debit - row.credit);
      }
    }),
  );
  const opening = round2(statements.reduce((s, x) => s + x.openingDue, 0));
  let running = opening;
  rows.forEach((r) => {
    r.interest = round2(r.interest);
    running = round2(running + r.total - r.received + (r.other || 0));
    r.closing = running;
  });
  soFar.interest = round2(soFar.total - Object.values(soFar.byHead).reduce((sum, n) => sum + n, 0));
  return { heads, rows, opening, soFar };
}

// ---------------------------------------------------------------------------
// Receipt numbers
// ---------------------------------------------------------------------------

/** Typed where a paper has no number. */
const NO_NUMBER = /^(n\.?\s*\/?\s*a\.?|nil|none|no|0+|[-–—.]+)$/i;
/** A year at the end of a number: "001/2025-26", "001/25-26". */
const YEAR_AT_END = /^(.*\d)(\s*[/_\s-]\s*(?:(?:19|20)?(\d\d)\s*-\s*(?:19|20)?(\d\d)))$/;

interface TypedNumber {
  prefix: string;
  digits: string;
  /** The year at the end, as typed and as the last two digits it starts with. */
  suffix: string;
  year: string;
}

/** The parts of a receipt or voucher number; null when it doesn't end in a number, or in one too long to count on from: a bank's reference. */
function readNumber(value: string): TypedNumber | null {
  const y = value.match(YEAR_AT_END);
  const dated = !!y && (Number(y[3]) + 1) % 100 === Number(y[4]);
  const m = (dated ? y[1] : value).match(/^(.*?)(\d+)$/);
  return m && Number.isSafeInteger(Number(m[2])) ? { prefix: m[1], digits: m[2], suffix: dated ? y[2] : "", year: dated ? y[3] : "" } : null;
}

/** The same book: capitals and spaces don't matter. */
const bookKey = (n: TypedNumber) => `${n.prefix.toLowerCase().replace(/\s+/g, "")}|${n.year}`;

/** Equal for the same number however it was typed (12 and 012); "" when there is none. */
function receiptKey(value?: string): string {
  const typed = String(value ?? "").trim();
  if (!typed || NO_NUMBER.test(typed)) return "";
  const n = readNumber(typed);
  return n ? `${bookKey(n)}|${n.digits.replace(/^0+(?=\d)/, "")}` : typed.toLowerCase();
}

type Numbered = Pick<DuesTransaction, "transactionType" | "receiptNumber" | "type">;

/** The parts of a receipt's number, or of a payment's voucher number; null for any other entry, and without a number. */
function numberOf(t: Numbered, kind: "income" | "expense"): TypedNumber | null {
  if (t.transactionType !== kind || (kind === "income" && t.type === "debit") || !receiptKey(t.receiptNumber)) return null;
  return readNumber(String(t.receiptNumber).trim());
}

/** Numbers that follow each other: one receipt book. */
export interface NumberSeries {
  prefix: string;
  suffix: string;
  from: number;
  to: number;
  /** Digits the numbers were typed with, when they have zeros in front. */
  width: number;
}

const numberText = (s: NumberSeries, n: number) => `${s.prefix}${String(n).padStart(s.width, "0")}${s.suffix}`;

/** "R-001 to R-040" */
export const seriesText = (s: NumberSeries): string => `${numberText(s, s.from)} to ${numberText(s, s.to)}`;

export interface ReceiptCheck {
  duplicates: Array<{ number: string; entries: DuesTransaction[] }>;
  withoutNumber: DuesTransaction[];
  /** Cancelled receipts or vouchers (their numbers count as used, not as missing). */
  cancelled: DuesTransaction[];
  /** The first of the missing numbers, of every series; `gapCount`: all of them. */
  gaps: string[];
  gapCount: number;
  /** The longest series. */
  series: NumberSeries | null;
  /** Every series, the longest first. */
  list: NumberSeries[];
  /** Numbers far from all others, or that aren't numbers: nothing can be said about what is missing beside them. */
  odd: DuesTransaction[];
  /** Given when the next year had gone on with the book already. */
  late: string[];
  /** Between this year's numbers, but used in a year beside it. */
  elsewhere: Array<{ number: string; year: string }>;
  /** Used in this year and in one beside it. */
  both: Array<{ number: string; year: string }>;
}

/** A receipt pad has up to 100 numbers: one number alone, further off than that, was mistyped or is no receipt number. */
const FAR = 100;
/** Two pads further from each other than this are two series, not one with hundreds missing. */
const ANOTHER_BOOK = 500;
/** So many receipts in a row can have been forgotten; more are a pad that was in use. */
const FEW = 5;
/** Between the last number of a year and the first of the next so many can be missing; more are pages left free, or not entered yet. */
const BETWEEN_YEARS = 20;

function runsOf(numbers: number[]): number[][] {
  const runs: number[][] = [];
  numbers.forEach((n) => {
    const run = runs[runs.length - 1];
    if (run && n - run[run.length - 1] <= FAR) run.push(n);
    else runs.push([n]);
  });
  const long = runs.filter((r) => r.length > 1);
  if (!long.length) return numbers.length > 1 && numbers[numbers.length - 1] - numbers[0] <= ANOTHER_BOOK ? [numbers] : [];
  return long.reduce<number[][]>((books, r) => {
    const book = books[books.length - 1];
    if (book && r[0] - book[book.length - 1] <= ANOTHER_BOOK) book.push(...r);
    else books.push([...r]);
    return books;
  }, []);
}

/**
 * Of this year's numbers in a book, those given when the next year had gone
 * on with it: a few in a row, close behind a number of that year. A longer
 * row is another pad of this year's, and one further off was mistyped.
 */
function givenLate(own: number[], next: Iterable<number>): number[] {
  const mine = new Set(own);
  // Each row starts with a number of the next year; this year's that come after it follow.
  const rows: number[][] = [];
  Array.from(new Set([...own, ...next]))
    .sort((a, b) => a - b)
    .forEach((n) => {
      if (mine.has(n)) rows[rows.length - 1]?.push(n);
      else rows.push([n]);
    });
  return rows.flatMap(([before, ...row]) => (row.length <= FEW ? row.filter((n) => n - before <= FAR) : []));
}

const isContra = (t: DuesTransaction) => ((t.transactionType === "expense" ? t.expenseType : t.incomeType) || "") === CONTRA_HEAD;

/** Receipts that should have a number: not what the bank pays in by itself. */
export const receiptsWithoutNumber = (check: ReceiptCheck, chart?: ChartConfig): DuesTransaction[] => check.withoutNumber.filter((t) => givesReceipt(t.incomeType || "", chart));

/** Numbers that have to do with another year, year by year. */
const byYear = (list: Array<{ number: string; year: string }>) =>
  Array.from(new Set(list.map((x) => x.year)), (year) => ({ year, numbers: list.filter((x) => x.year === year).map((x) => x.number) }));

/** What is wrong with the numbers, in words. */
export function numbersInWords({ duplicates, gapCount, gaps, odd = [], both = [] }: ReceiptCheck, what: "receipt" | "voucher"): string[] {
  const some = (n: number) => `${n} ${what} number${n === 1 ? "" : "s"}`;
  const few = (list: string[], all: number) => `${list.slice(0, 5).join(", ")}${all > 5 ? " …" : ""}`;
  return [
    duplicates.length && `${some(duplicates.length)} used twice (${few(duplicates.map((d) => d.number), duplicates.length)})`,
    ...byYear(both).map(({ year, numbers }) => `${some(numbers.length)} used in FY ${year} too (${few(numbers, numbers.length)})`),
    gapCount && `${some(gapCount)} missing (${few(gaps, gapCount)})`,
    odd.length && `${some(odd.length)} far from the others or not a number (${few(odd.map((t) => String(t.receiptNumber).trim()), odd.length)})`,
  ].filter((text): text is string => !!text);
}

/** A year beside this one, with every entry of it, cancelled receipts included. */
export interface YearBeside {
  year: string;
  entries: DuesTransaction[];
}

/**
 * `kind`: receipts, or the vouchers of payments, a series of their own.
 * `beside`: the year before and the year after, which can use the same book.
 */
export function checkReceiptNumbers(
  transactions: DuesTransaction[],
  kind: "income" | "expense" = "income",
  { before, after }: { before?: YearBeside | null; after?: YearBeside | null } = {},
): ReceiptCheck {
  // Pass every entry of the year, the cancelled ones included: their
  // numbers are used, so they are neither missing nor free.
  const receipts = transactions.filter(
    (t) => t.transactionType === kind && (kind === "expense" || t.type !== "debit"),
  );
  const cancelled = receipts.filter((t) => !!t.cancelled);
  const byNumber = new Map<string, DuesTransaction[]>();
  const withoutNumber: DuesTransaction[] = [];
  receipts.forEach((t) => {
    const key = receiptKey(t.receiptNumber);
    if (!key) {
      // A cancelled entry needs none.
      if (!t.cancelled && (kind === "income" || !isContra(t))) withoutNumber.push(t);
      return;
    }
    byNumber.set(key, [...(byNumber.get(key) || []), t]);
  });
  const duplicates = Array.from(byNumber.values())
    .filter((list) => list.length > 1)
    .map((entries) => ({ number: (entries[0].receiptNumber || "").trim(), entries }));

  // What the years beside this one used of the same book isn't missing here.
  const thereIn = new Map<string, string>();
  const [lastYear, nextYear] = [new Map<string, Set<number>>(), new Map<string, Set<number>>()];
  const same = yearsOfSameBooks(transactions, { before, after }, kind);
  [same.before, same.after].forEach((beside) =>
    beside?.entries.forEach((t) => {
      const typed = numberOf(t, kind);
      if (!typed) return;
      const [book, n] = [bookKey(typed), Number(typed.digits)];
      thereIn.set(`${book}|${n}`, beside.year);
      const used = beside === same.after ? nextYear : lastYear;
      used.set(book, (used.get(book) || new Set<number>()).add(n));
    }),
  );
  const late: string[] = [];
  const elsewhere: ReceiptCheck["elsewhere"] = [];
  const both: ReceiptCheck["both"] = [];

  // The numbers of each book, and what is missing between its first and last.
  const books = new Map<string, { typed: TypedNumber; width: number; numbers: Map<number, DuesTransaction[]> }>();
  const odd: DuesTransaction[] = [];
  byNumber.forEach((entries) => {
    const typed = readNumber(String(entries[0].receiptNumber).trim());
    if (!typed) {
      odd.push(...entries);
      return;
    }
    const book = books.get(bookKey(typed)) || { typed, width: 0, numbers: new Map() };
    book.numbers.set(Number(typed.digits), entries);
    if (typed.digits.startsWith("0")) book.width = Math.max(book.width, typed.digits.length);
    books.set(bookKey(typed), book);
  });
  const found: Array<{ series: NumberSeries; count: number; missing: number[] }> = [];
  books.forEach(({ typed, width, numbers }, book) => {
    const all = Array.from(numbers.keys()).sort((a, b) => a - b);
    const text = (n: number) => numberText({ prefix: typed.prefix, suffix: typed.suffix, width, from: n, to: n }, n);
    const behind = new Set(givenLate(all, nextYear.get(book) || []));
    all.forEach((n) => {
      const year = thereIn.get(`${book}|${n}`);
      if (year) both.push({ number: text(n), year });
      else if (behind.has(n)) late.push(text(n));
    });
    // A forgotten receipt, numbered after the next year's: what is missing there is looked for in that year.
    const sorted = all.filter((n) => !behind.has(n));
    const runs = runsOf(sorted);
    const theirs = runsOf(Array.from(lastYear.get(book) || []).sort((a, b) => a - b)).flat();
    runs.forEach((run) => {
      const [first, to] = [run[0], run[run.length - 1]];
      // Forgotten at the turn of the year, in neither: looked for right after the last number of the year before.
      const last = theirs.filter((n) => n < first).pop();
      const from = last !== undefined && first - last - 1 <= BETWEEN_YEARS ? last + 1 : first;
      const missing: number[] = [];
      for (let n = from; n <= to; n++) {
        if (numbers.has(n)) continue;
        const year = thereIn.get(`${book}|${n}`);
        if (year) elsewhere.push({ number: text(n), year });
        else missing.push(n);
      }
      found.push({ series: { prefix: typed.prefix, suffix: typed.suffix, from, to, width }, count: run.length, missing });
    });
    sorted.filter((n) => !runs.some((r) => n >= r[0] && n <= r[r.length - 1])).forEach((n) => odd.push(...(numbers.get(n) || [])));
  });
  found.sort((a, b) => b.count - a.count);
  const gaps = found.flatMap(({ series, missing }) => missing.map((n) => numberText(series, n)));
  const list = found.map((f) => f.series);
  return {
    duplicates,
    withoutNumber,
    cancelled,
    gaps: gaps.slice(0, 60),
    gapCount: gaps.length,
    series: list[0] || null,
    list,
    // The one number there is so far isn't odd.
    odd: byNumber.size > 1 ? odd.sort((a, b) => a.date - b.date) : [],
    late,
    elsewhere,
    both,
  };
}

/** What the numbers have to do with the years beside this one: what it is, and the numbers. */
export function numbersBeside({ late, elsewhere, both }: ReceiptCheck): Array<{ what: string; numbers: string; wrong?: boolean }> {
  return [
    ...byYear(both).map(({ year, numbers }) => ({ what: `Used in FY ${year} too`, numbers: numbers.join(", "), wrong: true })),
    ...byYear(elsewhere).map(({ year, numbers }) => ({ what: `Not missing, but used in FY ${year}`, numbers: numbers.join(", ") })),
    ...(late.length ? [{ what: "Entered late, with a number after the next year's first ones", numbers: late.join(", ") }] : []),
  ];
}

export interface NumberedLine<T> {
  entry: T;
  number: string;
  /** Less when a receipt was taken back; nothing for a cancelled one. */
  amount: number;
}

/**
 * Receipts given, or the vouchers of payments, in the order of their
 * numbers, as counterfoils and vouchers are filed; those without a number
 * at the end. Money no receipt is given for (bank interest) is in `others`;
 * money that only moved between cash and bank is in neither.
 */
export function numberedList<T extends DuesTransaction>(
  transactions: T[],
  kind: "income" | "expense",
  chart?: ChartConfig,
): { rows: Array<NumberedLine<T>>; total: number; others: number } {
  const rows: Array<NumberedLine<T> & { key: string; n: number }> = [];
  let others = 0;
  transactions.forEach((t) => {
    if (t.transactionType !== kind) return;
    const key = receiptKey(t.receiptNumber);
    const amount = t.cancelled ? 0 : kind === "income" ? cashEffect(t) : Number(t.amount) || 0;
    if (!key && isContra(t)) return;
    if (!key && kind === "income" && !givesReceipt(t.incomeType || "", chart)) {
      others = round2(others + amount);
      return;
    }
    const typed = key ? readNumber(String(t.receiptNumber).trim()) : null;
    rows.push({ entry: t, number: key ? String(t.receiptNumber).trim() : "", amount, key: typed ? bookKey(typed) : key, n: typed ? Number(typed.digits) : 0 });
  });
  rows.sort(
    (a, b) =>
      Number(!a.number) - Number(!b.number) ||
      a.key.localeCompare(b.key, "en", { numeric: true }) ||
      a.n - b.n ||
      a.entry.date - b.entry.date,
  );
  return {
    rows: rows.map(({ entry, number, amount }) => ({ entry, number, amount })),
    total: round2(rows.reduce((sum, r) => sum + r.amount, 0)),
    others,
  };
}

/**
 * The highest receipt number used in the year for income (receipts) or
 * expenses (payment vouchers, a series of their own), and the one after
 * it: shown under the number box so the next one is easy to enter. With
 * no number ending in digits, the last one entered and no next.
 */
export function lastReceiptNumber(
  transactions: Array<Pick<DuesTransaction, "transactionType" | "receiptNumber" | "type"> & { createdAt?: number }>,
  kind: "income" | "expense" = "income",
): { last: string; next: string } {
  let best: { value: string; prefix: string; suffix: string; n: number; width: number } | null = null;
  let latest: { value: string; at: number } | null = null;
  transactions.forEach((t) => {
    // A returned cheque is taken back under the receipt's own number, perhaps one of last year's.
    if (t.transactionType !== kind || (kind === "income" && t.type === "debit")) return;
    const value = String(t.receiptNumber ?? "").trim();
    if (!value || NO_NUMBER.test(value)) return;
    const at = t.createdAt || 0;
    if (!latest || at >= latest.at) latest = { value, at };
    const typed = readNumber(value);
    // Twelve digits and more: the reference of a UPI payment or transfer.
    if (!typed || typed.digits.length >= 12) return;
    const n = Number(typed.digits);
    if (!best || n > best.n) best = { value, prefix: typed.prefix, suffix: typed.suffix, n, width: typed.digits.length };
  });
  const b = best as { value: string; prefix: string; suffix: string; n: number; width: number } | null;
  if (!b) return { last: (latest as { value: string } | null)?.value || "", next: "" };
  const next = String(b.n + 1);
  return { last: b.value, next: `${b.prefix}${next.padStart(b.width, "0")}${b.suffix}` };
}

/**
 * Whether the year after this one went on with its receipts (or vouchers):
 * most numbers of this year's book are lower than the first there. A
 * forgotten entry of this year then takes the number after the last of both;
 * a year that began again at 1 has numbers of its own.
 */
export function numbersWentOn(transactions: Numbered[], after: Numbered[], kind: "income" | "expense" = "income"): boolean {
  const numbers = (list: Numbered[]) =>
    list.flatMap((t) => {
      const typed = numberOf(t, kind);
      return typed && typed.digits.length < 12 ? [{ book: bookKey(typed), n: Number(typed.digits) }] : [];
    });
  const own = numbers(transactions);
  if (!own.length) return false;
  const last = own.reduce((a, b) => (b.n > a.n ? b : a));
  const inBook = (list: typeof own) => list.filter((x) => x.book === last.book).map((x) => x.n);
  const [ours, theirs] = [inBook(own), inBook(numbers(after))];
  if (!theirs.length) return false;
  const first = theirs.reduce((a, b) => Math.min(a, b));
  if (ours.filter((n) => n < first).length * 2 > ours.length) return true;
  // Or two pads are in use side by side: it goes on right behind one of this year's numbers, with numbers this year left free.
  const between = theirs.filter((n) => n <= last.n);
  return ours.includes(first - 1) && between.filter((n) => ours.includes(n)).length * 10 <= between.length;
}

/**
 * The years beside this one, each with only its entries of the books that
 * went on from one year to the next: the main book can go on while another,
 * with a prefix of its own, begins again at 1 every year.
 */
export function yearsOfSameBooks(
  transactions: DuesTransaction[],
  { before, after }: { before?: YearBeside | null; after?: YearBeside | null },
  kind: "income" | "expense",
): { before: YearBeside | null; after: YearBeside | null } {
  const byBook = (entries: DuesTransaction[]) => {
    const books = new Map<string, DuesTransaction[]>();
    entries.forEach((t) => {
      const typed = numberOf(t, kind);
      if (!typed) return;
      const book = books.get(bookKey(typed)) || [];
      book.push(t);
      books.set(bookKey(typed), book);
    });
    return books;
  };
  const own = byBook(transactions);
  const only = ({ year, entries }: YearBeside, wentOn: (ours: DuesTransaction[], theirs: DuesTransaction[]) => boolean): YearBeside => ({
    year,
    entries: Array.from(byBook(entries)).flatMap(([book, theirs]) => (wentOn(own.get(book) || [], theirs) ? theirs : [])),
  });
  return {
    before: before ? only(before, (ours, theirs) => numbersWentOn(theirs, ours, kind)) : null,
    after: after ? only(after, (ours, theirs) => numbersWentOn(ours, theirs, kind)) : null,
  };
}

/**
 * The last number given, and the next one, which the entry forms offer: this
 * year's, or a later one that a year beside it gave from the same book, with
 * that `year`. A year without a number goes on from last year's.
 */
export function lastNumberGiven(
  transactions: DuesTransaction[],
  beside: { before?: YearBeside | null; after?: YearBeside | null },
  kind: "income" | "expense",
): { last: string; next: string; year?: string } {
  const own = lastReceiptNumber(transactions, kind);
  const same = own.last ? yearsOfSameBooks(transactions, beside, kind) : { before: beside.before, after: null };
  const others = [same.before, same.after].filter((y): y is YearBeside => !!y);
  const theirs = others.flatMap((y) => y.entries);
  // One of theirs far from all others was mistyped there: the next one doesn't go on from it, unless there is no other.
  const { odd } = checkReceiptNumbers([...transactions, ...theirs], kind);
  const sure = lastReceiptNumber([...transactions, ...theirs.filter((t) => !odd.includes(t))], kind);
  const { last, next } = sure.last ? sure : lastReceiptNumber(theirs, kind);
  if (last === own.last) return own;
  const year = others.find((y) => y.entries.some((t) => String(t.receiptNumber ?? "").trim() === last))?.year;
  // Numbers with the year in them begin again in a new year.
  return { last, next: !own.last && startsAgain(last) ? "" : next, year };
}

/** Next receipt number after the highest one used in the year ("" if none are numbered). */
export function suggestNextReceiptNumber(transactions: DuesTransaction[]): string {
  return lastReceiptNumber(transactions, "income").next;
}

export function isReceiptNumberUsed(
  transactions: DuesTransaction[],
  number: string,
  exceptId?: string,
): boolean {
  const key = receiptKey(number);
  if (!key) return false;
  return transactions.some(
    (t) =>
      t.id !== exceptId &&
      t.transactionType === "income" &&
      t.type !== "debit" &&
      receiptKey(t.receiptNumber) === key,
  );
}

/** A payment voucher number already on another expense of the year. */
export function isVoucherNumberUsed(
  transactions: Array<Pick<DuesTransaction, "transactionType" | "receiptNumber"> & { id?: string }>,
  number: string,
  exceptId?: string,
): boolean {
  const key = receiptKey(number);
  if (!key) return false;
  return transactions.some(
    (t) => t.id !== exceptId && t.transactionType === "expense" && receiptKey(t.receiptNumber) === key,
  );
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

export const GST_MONTHLY_LIMIT = 7500;
export const GST_TURNOVER_LIMIT = 2000000;

export interface ComplianceCheck {
  id: string;
  tone: "ok" | "warning" | "info";
  title: string;
  detail: string;
  link?: { label: string; path: string };
}

/** Highest monthly charge per flat (recurring heads; one-time levies left out). */
export function monthlyChargeByMember(statements: MemberStatement[]): Array<{ statement: MemberStatement; monthly: number }> {
  return statements.map((s) => {
    const recurring = s.charges.filter((c) => c.headId !== INTEREST_HEAD_ID && c.frequency !== "one-time");
    // The last months of what changed during the year, and the end of it: every sum there was is in one of them.
    const months = new Set(["9999-12", ...recurring.flatMap((c) => [...(c.earlier || []).map((e) => e.until), ...(c.lastMonth ? [c.lastMonth] : [])])]);
    const inMonth = (month: string) =>
      recurring.reduce((sum, c) => (chargedInMonth(c, month) ? sum + annualAmount(amountInMonth(c.amount, c.earlier, month), c.frequency) / 12 : sum), 0);
    return { statement: s, monthly: round2(Math.max(...Array.from(months, inMonth))) };
  });
}

export function buildChecks({
  yearLabel,
  society,
  interest,
  statements,
  ageing,
  duesControl,
  receiptCheck,
  chart,
  lowestCash,
  openingMismatch,
  formatMoney,
  formatDate,
}: {
  yearLabel?: string;
  society: SocietyProfile;
  interest: InterestSettings;
  statements: MemberStatement[];
  ageing: DuesAgeing[];
  duesControl: DuesControl;
  receiptCheck: ReceiptCheck;
  /** Where the heads go: no receipt is given for a deposit that ended. */
  chart?: ChartConfig;
  lowestCash: { balance: number; date: number | null };
  /** Cash and the bank accounts that don't start with what last year's books closed with. */
  openingMismatch: Array<{ name: string; opening: number; closing: number }> | null;
  formatMoney: (n: number) => string;
  formatDate: (n: number) => string;
}): ComplianceCheck[] {
  const checks: ComplianceCheck[] = [];
  const mh = isMaharashtra(society.state);
  const cap = interestRateCap(yearLabel);

  // Interest on late payment
  if (!isInterestOn(interest)) {
    checks.push({
      id: "interest",
      tone: "info",
      title: "Interest on late payment is off",
      detail:
        "If your general body has fixed a rate, set it in Bills → Charges & interest so it is charged the same way to everyone.",
      link: { label: "Set interest", path: "/demands#interest" },
    });
  } else if (mh && interest.rate > cap) {
    checks.push({
      id: "interest",
      tone: "warning",
      title: `Interest rate ${interest.rate}% is above ${cap}%`,
      detail:
        "Since 22 June 2026 the Maharashtra rules (rule 106C-12) allow at most 12% simple interest a year on late payment. Please check with your general body and auditor.",
      link: { label: "Change rate", path: "/demands#interest" },
    });
  } else if (!interest.resolution) {
    checks.push({
      id: "interest",
      tone: "info",
      title: `Interest at ${interest.rate}% – resolution not recorded`,
      detail: "Note the general body resolution that fixed the rate; it is printed on bills.",
      link: { label: "Add resolution", path: "/demands#interest" },
    });
  } else {
    checks.push({
      id: "interest",
      tone: "ok",
      title: `Interest at ${interest.rate}% a year (simple)`,
      detail: `As per ${interest.resolution}.`,
    });
  }

  // Without charges there is nothing to test: a green tick would say too much.
  const charged = statements.some((s) => s.demandTotal > 0);
  const owing = charged || ageing.length > 0 || statements.some((s) => s.openingDue > 0);
  if (!charged) {
    checks.push({
      id: "charges",
      tone: "info",
      title: "No charges are entered for this year",
      detail: `So ${owing ? "GST was" : "dues and GST were"} not checked. If the members were charged, enter it in Bills → Charges & interest.`,
      link: { label: "Charges & interest", path: "/demands" },
    });
  }

  // GST on maintenance (Circular 109/28/2019)
  const monthly = monthlyChargeByMember(statements).filter((m) => m.monthly > GST_MONTHLY_LIMIT);
  if (charged && monthly.length === 0) {
    checks.push({
      id: "gst",
      tone: "ok",
      title: "GST: every flat pays up to ₹7,500 a month",
      detail: "Maintenance up to ₹7,500 per flat per month is exempt from GST.",
    });
  } else if (charged) {
    const yearly = statements.reduce((s, x) => s + x.demandTotal - x.interestTotal, 0);
    const over = yearly > GST_TURNOVER_LIMIT;
    checks.push({
      id: "gst",
      tone: over ? "warning" : "info",
      title: `GST: ${monthly.length} flat${monthly.length === 1 ? " pays" : "s pay"} more than ₹7,500 a month`,
      detail: over
        ? `The year's charges (${formatMoney(yearly)}) are above ₹20 lakh, so GST at 18% may apply to the whole maintenance of these flats. Please check with your CA.${society.gstin ? "" : " No GSTIN is saved for the society."}`
        : `GST applies only if the society's yearly turnover is above ₹20 lakh; this year's charges are ${formatMoney(yearly)}.`,
    });
  }

  // Defaulters
  const old = ageing.filter((a) => a.overThreeMonths);
  const undated = ageing.filter((a) => a.undated > 0.004);
  const seeDues = { label: "See pending dues", path: "/defaulters" };
  if (owing) checks.push(
    old.length
      ? {
          id: "defaulters",
          tone: "warning",
          title: `${old.length} member${old.length === 1 ? " has" : "s have"} dues older than 3 months`,
          detail: `${formatMoney(old.reduce((s, a) => s + a.older, 0))} is older than 3 months; ${old.length === 1 ? "this member owes" : "these members owe"} ${formatMoney(old.reduce((s, a) => s + a.total, 0))} in all. Send reminders; please check your bye-laws before calling a member a defaulter.`,
          link: seeDues,
        }
      : undated.length
        ? {
            id: "defaulters",
            tone: "warning",
            title: `${undated.length} member${undated.length === 1 ? " still owes" : "s still owe"} from last year`,
            detail: `${formatMoney(undated.reduce((s, a) => s + a.undated, 0))} is from last year. Since when it is owed isn't known here, so it may be older than 3 months. Send reminders.`,
            link: seeDues,
          }
        : {
          id: "defaulters",
          tone: "ok",
          title: "No dues older than 3 months",
          detail: "Every member is up to date within 3 months.",
        },
  );

  // Ledger vs cash book
  if (duesControl.unallocated.length > 0) {
    checks.push({
      id: "unallocated",
      tone: "warning",
      title: `${duesControl.unallocated.length} receipt${duesControl.unallocated.length === 1 ? "" : "s"} not linked to any member`,
      detail: "These member-contribution receipts are in the cash book but in no member's ledger. Edit them and pick the member.",
      link: { label: "See list", path: "/statements?tab=dues" },
    });
  }

  // Receipt numbers
  const receipts = numbersInWords(receiptCheck, "receipt");
  const unnumbered = receiptsWithoutNumber(receiptCheck, chart).length;
  if (receipts.length || unnumbered) {
    checks.push({
      id: "receipts",
      tone: receipts.length ? "warning" : "info",
      title: receipts.length ? "Receipt numbers need a look" : `${unnumbered} receipt${unnumbered === 1 ? " has" : "s have"} no number`,
      detail: [
        receipts.length && `${receipts.join("; ")}.`,
        receipts.length && unnumbered && `${unnumbered} receipt${unnumbered === 1 ? " has" : "s have"} no number.`,
        "The auditor compares every number with the receipt book. For a spoilt receipt, enter it and cancel it.",
      ]
        .filter(Boolean)
        .join(" "),
      link: { label: "See the numbers", path: "/statements?tab=receipts" },
    });
  } else if (receiptCheck.list?.length) {
    checks.push({
      id: "receipts",
      tone: "ok",
      title: "No receipt number is missing or used twice",
      detail: `${receiptCheck.list.map(seriesText).join("; ")}.`,
    });
  }

  // Cash in hand
  if (lowestCash.balance < -0.004 && lowestCash.date !== null) {
    checks.push({
      id: "cash",
      tone: "warning",
      title: "Cash in hand went below zero",
      detail: `Cash was ${formatMoney(lowestCash.balance)} on ${formatDate(lowestCash.date)}. Usually a receipt or a bank withdrawal (contra) is missing or dated wrongly.`,
      link: { label: "Cash book", path: "/cashbook" },
    });
  }

  // Opening balances
  if (openingMismatch) {
    checks.push({
      id: "opening",
      tone: "warning",
      title: "Opening balances differ from last year's closing",
      detail: `${openingMismatch
        .map((d) => `${d.name}: this year starts with ${formatMoney(d.opening)}, but last year ended with ${formatMoney(d.closing)}`)
        .join(". ")}. If last year's books are right, correct this year's opening balance in Cash & bank → Cash book.`,
      link: { label: "Cash book", path: "/cashbook" },
    });
  }

  // Society details
  if (!hasPaymentDetails(society) || !society.registrationNo) {
    checks.push({
      id: "society",
      tone: "info",
      title: "Society details are incomplete",
      detail: "Add the registration number and bank/UPI details – they are printed on bills and receipts.",
      link: { label: "Edit details", path: "society" },
    });
  }
  return checks;
}

/** Interest settings described in one line, for bills. A bill that can be paid later than the usual days says its own date. */
export function interestTerms(interest: InterestSettings, formatDate: (n: number) => string, bill?: Pick<Bill, "billDate" | "dueDate">): string {
  if (!isInterestOn(interest)) return "";
  const from = interest.fromDate ? ` from ${formatDate(interest.fromDate)}` : "";
  return `Simple interest @ ${interest.rate}% p.a.${from} is charged on dues not paid ${
    bill && bill.dueDate !== billDueDate(bill.billDate, interest.graceDays) ? `by ${formatDate(bill.dueDate)}` : `within ${interest.graceDays} days of the bill date`
  }${
    interest.resolution ? ` (${interest.resolution})` : ""
  }. ${INTEREST_HEAD_NAME} is not charged on interest.`;
}
