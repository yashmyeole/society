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
  INTEREST_HEAD_ID,
  INTEREST_HEAD_NAME,
  INTEREST_RATE_CAP_MAHARASHTRA,
  annualAmount,
  billDueDate,
  countedIncomeHeads,
  entriesInLedgers,
  formatMemberLocation,
  getFinancialYearRange,
  isDuesReceipt,
  isIncomeFromMember,
  isInterestOn,
  isMemberOnDate,
  monthYear,
  startOfDay,
} from "@/lib/memberDues";
import { type CashEntry, cashBalances, cashEffect, isBankMethod } from "@/lib/cash";
import { type SocietyProfile, hasPaymentDetails, isMaharashtra } from "@/lib/society";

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
}

export interface Bill {
  memberId: string;
  memberName: string;
  location: string;
  contactNumber?: string;
  billNo: string;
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
  count: number;
  payable: number;
}

/** "2026-03" for the month containing `ms`. */
export function monthKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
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
 */
export function buildBill({
  statement,
  billDate,
  serial,
  yearLabel,
  demands,
  interest,
  contactNumber,
  now = Date.now(),
}: {
  statement: MemberStatement;
  billDate: number;
  serial: number;
  yearLabel?: string;
  demands: DemandHead[];
  interest: InterestSettings;
  contactNumber?: string;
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

  statement.rows.forEach((row) => {
    if (row.date === null) return;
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
    billNo: `${shortYear(yearLabel)}/${String(month.getMonth() + 1).padStart(2, "0")}/${String(serial).padStart(3, "0")}`,
    billDate,
    dueDate: Number.isFinite(dueDate)
      ? dueDate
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

/** Bills of a month for everyone who is a member on the bill date or is charged in it. */
export function buildMonthBills({
  statements,
  orderedMembers,
  billDate,
  yearLabel,
  demands,
  interest,
  contactOf,
  now = Date.now(),
}: {
  statements: Map<string, MemberStatement>;
  orderedMembers: DuesMember[];
  billDate: number;
  yearLabel?: string;
  demands: DemandHead[];
  interest: InterestSettings;
  contactOf?: (memberId: string) => string | undefined;
  now?: number;
}): Bill[] {
  const bills: Bill[] = [];
  orderedMembers.forEach((member) => {
    const statement = statements.get(member.id);
    if (!statement) return;
    const bill = buildBill({
      statement,
      billDate,
      serial: bills.length + 1,
      yearLabel,
      demands,
      interest,
      contactNumber: contactOf?.(member.id),
      now,
    });
    const member0 = isMemberOnDate(member, billDate);
    if (bill.charges.length > 0 || (member0 && Math.abs(bill.totalPayable) > 0.004)) {
      bills.push(bill);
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
  bill.charges.forEach((c) => lines.push(`${c.particulars}: ${formatMoney(c.amount)}`));
  lines.push("");
  lines.push(
    bill.totalPayable > 0
      ? `*Total payable: ${formatMoney(bill.totalPayable)}* by ${formatDate(bill.dueDate)}`
      : `Nothing to pay – advance of ${formatMoney(-bill.totalPayable)} held.`,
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
  { key: "broughtForward", label: "Brought forward" },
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
  /** Date of the oldest unpaid amount (FY start for brought-forward dues). */
  oldestDate: number | null;
  overThreeMonths: boolean;
}

/**
 * Outstanding dues of one member split by age. Payments clear the oldest
 * amounts first; entries dated after `asOf` are left out.
 */
export function ageDues(
  statement: MemberStatement,
  yearLabel: string | undefined,
  asOf: number,
): DuesAgeing | null {
  const range = getFinancialYearRange(yearLabel);
  const start = range?.start ?? 0;
  type Lot = { date: number; amount: number; bf: boolean; interest: boolean };
  const lots: Lot[] = [];
  let credit = 0;
  if (statement.openingDue > 0) {
    lots.push({ date: start, amount: statement.openingDue, bf: true, interest: false });
  } else {
    credit += -statement.openingDue;
  }
  statement.rows.forEach((row) => {
    if (row.date === null || row.date > asOf) return;
    if (row.debit > 0) {
      lots.push({
        date: row.date,
        amount: row.debit,
        bf: row.kind === "transfer-in",
        interest: row.headId === INTEREST_HEAD_ID,
      });
    }
    credit += row.credit;
  });
  lots.sort((a, b) => Number(b.bf) - Number(a.bf) || a.date - b.date);

  const buckets: Record<AgeBucket, number> = {
    broughtForward: 0,
    upTo1: 0,
    upTo3: 0,
    upTo6: 0,
    over6: 0,
  };
  let total = 0;
  let interest = 0;
  let oldest: number | null = null;
  for (const lot of lots) {
    const used = Math.min(lot.amount, credit);
    credit = round2(credit - used);
    const left = round2(lot.amount - used);
    if (left <= 0) continue;
    total += left;
    if (lot.interest) interest += left;
    if (oldest === null || lot.date < oldest) oldest = lot.date;
    const days = (startOfDay(asOf) - startOfDay(lot.date)) / DAY;
    const key: AgeBucket = lot.bf
      ? "broughtForward"
      : days <= 30
        ? "upTo1"
        : days <= 91
          ? "upTo3"
          : days <= 182
            ? "upTo6"
            : "over6";
    buckets[key] = round2(buckets[key] + left);
  }
  total = round2(total);
  if (total <= 0.004) return null;
  return {
    statement,
    total,
    interest: round2(interest),
    buckets,
    oldestDate: oldest,
    overThreeMonths:
      oldest !== null && (startOfDay(asOf) - startOfDay(oldest)) / DAY > 91,
  };
}

/** Dues that came from before the year, and dues no charge of the year explains. */
export const EARLIER_DUES = "earlier";
/** Arrears taken over with a flat that the seller's own charges don't account for. */
export const TAKEN_OVER_DUES = "takenOver";

export interface HeadDues {
  /** Demand head, INTEREST_HEAD_ID, EARLIER_DUES or TAKEN_OVER_DUES. */
  headId: string;
  name: string;
  amount: number;
}

/**
 * What members owe, by the charge it is for. Money received settles the
 * oldest charges first, and charges of one date in the order of the heads
 * (the rule the list of pending dues follows). Members who are in advance
 * owe nothing; the amounts add up to the members' dues of the balance sheet.
 *
 * Arrears a buyer took over with a flat stay under the charges the seller
 * left unpaid: they are this year's maintenance as much as before the sale.
 *
 * `wholeYear`: a finished year (every row counts); otherwise as on today.
 */
export function duesByHead(statements: Iterable<MemberStatement>, demands: DemandHead[], wholeYear: boolean): HeadDues[] {
  const names = new Map(demands.map((h) => [h.id, h.name]));
  const totals = new Map<string, number>();
  const add = (headId: string, amount: number) => totals.set(headId, round2((totals.get(headId) || 0) + amount));
  const all = Array.from(statements);
  const byMember = new Map(all.flatMap((s) => (s.member?.id ? [[s.member.id, s] as const] : [])));

  type Lot = { headId: string; amount: number };
  /**
   * What a member's charges leave unpaid, the oldest settled first.
   * `whenSold`: as it stood when the flat was handed over, for the buyer.
   */
  const unpaid = (s: MemberStatement, whenSold: boolean, depth = 0): Lot[] => {
    const lots: Lot[] = [];
    let credit = 0;
    if (s.openingDue > 0) lots.push({ headId: EARLIER_DUES, amount: s.openingDue });
    else credit -= s.openingDue;
    s.rows.forEach((row) => {
      if (!wholeYear && row.upcoming) return;
      if (whenSold && row.kind === "transfer-out") return;
      if (row.kind === "demand") {
        if (row.debit > 0) lots.push({ headId: row.headId || EARLIER_DUES, amount: row.debit });
      } else if (row.kind === "transfer-in" && row.debit > 0) {
        // Arrears taken over with the flat: the seller's unpaid charges, when they add up to it.
        const seller = depth < 6 ? byMember.get(s.transferredIn?.fromMemberId || "") : undefined;
        const theirs = seller ? unpaid(seller, true, depth + 1) : [];
        const explained = Math.abs(theirs.reduce((sum, lot) => sum + lot.amount, 0) - row.debit) < 0.01;
        lots.push(...(explained ? theirs : [{ headId: TAKEN_OVER_DUES, amount: row.debit }]));
      } else {
        // A returned cheque or a refund takes back what had been paid.
        credit -= row.debit;
      }
      credit += row.credit;
    });
    return lots.flatMap((lot) => {
      const paid = Math.min(lot.amount, Math.max(credit, 0));
      credit = round2(credit - paid);
      const left = round2(lot.amount - paid);
      return left > 0 ? [{ headId: lot.headId, amount: left }] : [];
    });
  };

  for (const s of all) {
    const closing = wholeYear ? s.closingDue : s.dueAsOfToday;
    if (!(closing > 0.004)) continue;
    let owed = 0;
    unpaid(s, false).forEach((lot) => {
      add(lot.headId, lot.amount);
      owed = round2(owed + lot.amount);
    });
    // Whatever the charges don't explain (more taken back than was paid).
    if (Math.abs(closing - owed) > 0.004) add(EARLIER_DUES, round2(closing - owed));
  }

  const order = [EARLIER_DUES, TAKEN_OVER_DUES, ...demands.map((h) => h.id), INTEREST_HEAD_ID];
  const place = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
  const nameOf = (headId: string) =>
    headId === EARLIER_DUES
      ? "Earlier years"
      : headId === TAKEN_OVER_DUES
        ? "Taken over with a flat"
        : headId === INTEREST_HEAD_ID
          ? INTEREST_HEAD_NAME
          : names.get(headId) || "Other charges";
  return Array.from(totals, ([headId, amount]) => ({ headId, name: nameOf(headId), amount }))
    .filter((h) => Math.abs(h.amount) > 0.004)
    .sort((a, b) => place(a.headId) - place(b.headId));
}

/** "As on" date for a year: today, or the year's last day for a past year. */
export function yearAsOf(yearLabel?: string, now = Date.now()): number {
  const range = getFinancialYearRange(yearLabel);
  if (!range) return now;
  return Math.min(now, range.end - 1);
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
  let cash = Number(openingCash) || 0;
  let lowest = { balance: cash, date: null as number | null };
  const byDay = new Map<number, number>();
  entries.forEach((t) => {
    if (isBankMethod(t.paymentMethod)) return;
    const day = startOfDay(t.date);
    byDay.set(day, (byDay.get(day) || 0) + cashEffect(t));
  });
  Array.from(byDay.keys())
    .sort((a, b) => a - b)
    .forEach((day) => {
      cash = round2(cash + (byDay.get(day) || 0));
      if (cash < lowest.balance) lowest = { balance: cash, date: day };
    });
  return lowest;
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

  const counted = countedIncomeHeads(demands);
  const inLedgers = entriesInLedgers(statements);
  const unallocated: DuesTransaction[] = [];
  let cashbookReceipts = 0;
  transactions.forEach((t) => {
    if (t.date > asOf || t.type === "debit" || !(isDuesReceipt(t, counted) || inLedgers.has(t.id))) return;
    cashbookReceipts += Number(t.amount) || 0;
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
): { heads: Array<{ id: string; name: string }>; rows: DemandRegisterRow[]; opening: number } {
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
  const rowOf = (date: number | null) => {
    if (date === null) return undefined;
    for (let k = months.length - 1; k >= 0; k--) if (date >= months[k]) return rows[k];
    return undefined;
  };
  statements.forEach((s) =>
    s.rows.forEach((row) => {
      const target = rowOf(row.date);
      if (!target) return;
      if (row.kind === "demand") {
        if (row.headId === INTEREST_HEAD_ID) target.interest += row.debit;
        else {
          const id = row.headId || "other";
          if (!heads.some((h) => h.id === id)) {
            const charge = s.charges.find((c) => c.headId === id);
            heads.push({ id, name: charge?.name || "Other" });
          }
          target.byHead[id] = round2((target.byHead[id] || 0) + row.debit);
        }
        target.total = round2(target.total + row.debit);
      } else if (row.kind === "payment") {
        target.received = round2(target.received + row.credit);
      } else if (row.kind === "reversal") {
        target.received = round2(target.received - row.debit);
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
  return { heads, rows, opening };
}

// ---------------------------------------------------------------------------
// Receipt numbers
// ---------------------------------------------------------------------------

const receiptKey = (value?: string) => (value || "").trim().toLowerCase();

export interface ReceiptCheck {
  duplicates: Array<{ number: string; entries: DuesTransaction[] }>;
  withoutNumber: DuesTransaction[];
  /** Cancelled receipts (their numbers count as used, not as missing). */
  cancelled: DuesTransaction[];
  gaps: string[];
  gapCount: number;
  series: { prefix: string; from: number; to: number } | null;
}

export function checkReceiptNumbers(transactions: DuesTransaction[]): ReceiptCheck {
  // Pass every entry of the year, cancelled receipts included: their
  // numbers are used, so they are neither missing nor free.
  const receipts = transactions.filter(
    (t) => t.transactionType === "income" && t.type !== "debit",
  );
  const cancelled = receipts.filter((t) => !!t.cancelled);
  const byNumber = new Map<string, DuesTransaction[]>();
  const withoutNumber: DuesTransaction[] = [];
  receipts.forEach((t) => {
    const key = receiptKey(t.receiptNumber);
    if (!key) {
      withoutNumber.push(t);
      return;
    }
    byNumber.set(key, [...(byNumber.get(key) || []), t]);
  });
  const duplicates = Array.from(byNumber.values())
    .filter((list) => list.length > 1)
    .map((entries) => ({ number: (entries[0].receiptNumber || "").trim(), entries }));

  // Largest numbered series (same prefix), then the numbers missing in it.
  const series = new Map<string, { display: string; numbers: Set<number>; width: number }>();
  byNumber.forEach((list, key) => {
    const m = key.match(/^(.*?)(\d+)$/);
    if (!m) return;
    const s = series.get(m[1]) || {
      display: (list[0].receiptNumber || "").trim().slice(0, m[1].length),
      numbers: new Set<number>(),
      width: 0,
    };
    s.numbers.add(Number(m[2]));
    s.width = Math.max(s.width, m[2].length);
    series.set(m[1], s);
  });
  let main: { prefix: string; display: string; numbers: Set<number>; width: number } | null = null;
  series.forEach((s, prefix) => {
    if (!main || s.numbers.size > main.numbers.size) main = { prefix, ...s };
  });
  const gaps: string[] = [];
  let gapCount = 0;
  let info: ReceiptCheck["series"] = null;
  const chosen = main as { prefix: string; display: string; numbers: Set<number>; width: number } | null;
  if (chosen && chosen.numbers.size >= 2) {
    const nums = Array.from(chosen.numbers);
    const from = Math.min(...nums);
    const to = Math.max(...nums);
    info = { prefix: chosen.display, from, to };
    if (to - from <= 20000) {
      const padded = nums.some((n) => String(n).length < chosen.width);
      for (let n = from; n <= to; n++) {
        if (chosen.numbers.has(n)) continue;
        gapCount++;
        if (gaps.length < 60) {
          gaps.push(`${chosen.display}${padded ? String(n).padStart(chosen.width, "0") : n}`);
        }
      }
    }
  }
  return { duplicates, withoutNumber, cancelled, gaps, gapCount, series: info };
}

/**
 * The highest receipt number used in the year for income (receipts) or
 * expenses (payment vouchers, a series of their own), and the one after
 * it: shown under the number box so the next one is easy to enter. With
 * no number ending in digits, the last one entered and no next.
 */
export function lastReceiptNumber(
  transactions: Array<Pick<DuesTransaction, "transactionType" | "receiptNumber"> & { createdAt?: number }>,
  kind: "income" | "expense" = "income",
): { last: string; next: string } {
  let best: { value: string; prefix: string; n: number; width: number } | null = null;
  let latest: { value: string; at: number } | null = null;
  transactions.forEach((t) => {
    if (t.transactionType !== kind) return;
    const value = String(t.receiptNumber ?? "").trim();
    if (!value) return;
    const at = t.createdAt || 0;
    if (!latest || at >= latest.at) latest = { value, at };
    const m = value.match(/^(.*?)(\d+)$/);
    if (!m) return;
    const n = Number(m[2]);
    if (!best || n > best.n) best = { value, prefix: m[1], n, width: m[2].length };
  });
  const b = best as { value: string; prefix: string; n: number; width: number } | null;
  if (!b) return { last: (latest as { value: string } | null)?.value || "", next: "" };
  const next = String(b.n + 1);
  return { last: b.value, next: `${b.prefix}${next.length < b.width ? next.padStart(b.width, "0") : next}` };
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
  return statements.map((s) => ({
    statement: s,
    monthly: round2(
      s.charges
        .filter((c) => c.headId !== INTEREST_HEAD_ID && c.frequency !== "one-time")
        .reduce((sum, c) => sum + annualAmount(c.amount, c.frequency) / 12, 0),
    ),
  }));
}

export function buildChecks({
  society,
  interest,
  statements,
  ageing,
  duesControl,
  receiptCheck,
  lowestCash,
  openingMismatch,
  formatMoney,
  formatDate,
}: {
  society: SocietyProfile;
  interest: InterestSettings;
  statements: MemberStatement[];
  ageing: DuesAgeing[];
  duesControl: DuesControl;
  receiptCheck: ReceiptCheck;
  lowestCash: { balance: number; date: number | null };
  /** `banks`: each account that differs, when the society has several. */
  openingMismatch: { bank: number; cash: number; banks?: Array<{ name: string; amount: number }> } | null;
  formatMoney: (n: number) => string;
  formatDate: (n: number) => string;
}): ComplianceCheck[] {
  const checks: ComplianceCheck[] = [];
  const mh = isMaharashtra(society.state);

  // Interest on late payment
  if (!isInterestOn(interest)) {
    checks.push({
      id: "interest",
      tone: "info",
      title: "Interest on late payment is off",
      detail:
        "If your general body has fixed a rate, set it under Billing → Demands & interest so it is charged the same way to everyone.",
      link: { label: "Set interest", path: "/demands#interest" },
    });
  } else if (mh && interest.rate > INTEREST_RATE_CAP_MAHARASHTRA) {
    checks.push({
      id: "interest",
      tone: "warning",
      title: `Interest rate ${interest.rate}% is above ${INTEREST_RATE_CAP_MAHARASHTRA}%`,
      detail:
        "The Maharashtra co-operative housing rules of 2026 allow at most 12% simple interest a year on late payment. Please check with your general body and auditor.",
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

  // GST on maintenance (Circular 109/28/2019)
  const monthly = monthlyChargeByMember(statements).filter((m) => m.monthly > GST_MONTHLY_LIMIT);
  if (monthly.length === 0) {
    checks.push({
      id: "gst",
      tone: "ok",
      title: "GST: every flat pays up to ₹7,500 a month",
      detail: "Maintenance up to ₹7,500 per flat per month is exempt from GST.",
    });
  } else {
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
  checks.push(
    old.length
      ? {
          id: "defaulters",
          tone: "warning",
          title: `${old.length} member${old.length === 1 ? " has" : "s have"} dues older than 3 months`,
          detail: `Together ${formatMoney(old.reduce((s, a) => s + a.total, 0))}. Send reminders; please verify under your bye-laws whether they count as defaulters.`,
          link: { label: "See defaulters", path: "/defaulters" },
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
  if (receiptCheck.duplicates.length || receiptCheck.gapCount) {
    const parts = [
      receiptCheck.duplicates.length && `${receiptCheck.duplicates.length} receipt number${receiptCheck.duplicates.length === 1 ? " is" : "s are"} used twice`,
      receiptCheck.gapCount && `${receiptCheck.gapCount} number${receiptCheck.gapCount === 1 ? " is" : "s are"} missing in the series`,
    ].filter(Boolean);
    checks.push({
      id: "receipts",
      tone: "warning",
      title: "Receipt numbers need a look",
      detail: `${parts.join(" and ")}. Auditors ask about duplicate and missing receipt numbers (e.g. cancelled receipts).`,
      link: { label: "See receipts", path: "/statements?tab=receipts" },
    });
  }

  // Cash in hand
  if (lowestCash.balance < -0.004 && lowestCash.date !== null) {
    checks.push({
      id: "cash",
      tone: "warning",
      title: "Cash in hand went below zero",
      detail: `Cash was ${formatMoney(lowestCash.balance)} on ${formatDate(lowestCash.date)}. Usually a receipt or a bank withdrawal (contra) is missing or dated wrongly.`,
      link: { label: "Open cashbook", path: "/cashbook" },
    });
  }

  // Opening balances
  if (openingMismatch) {
    checks.push({
      id: "opening",
      tone: "warning",
      title: "Opening balances differ from last year's closing",
      detail: openingMismatch.banks
        ? `Differences: ${[...openingMismatch.banks, { name: "Cash", amount: openingMismatch.cash }]
            .filter((d) => d.amount)
            .map((d) => `${d.name} ${formatMoney(d.amount)}`)
            .join(", ")}.`
        : `Bank differs by ${formatMoney(openingMismatch.bank)}, cash by ${formatMoney(openingMismatch.cash)}.`,
      link: { label: "Open cashbook", path: "/cashbook" },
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

/** Interest settings described in one line, for bills. */
export function interestTerms(interest: InterestSettings, formatDate: (n: number) => string): string {
  if (!isInterestOn(interest)) return "";
  const from = interest.fromDate ? ` from ${formatDate(interest.fromDate)}` : "";
  return `Simple interest @ ${interest.rate}% p.a.${from} is charged on dues not paid within ${interest.graceDays} days of the bill date${
    interest.resolution ? ` (${interest.resolution})` : ""
  }. ${INTEREST_HEAD_NAME} is not charged on interest.`;
}
