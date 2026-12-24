/**
 * Member dues: Demand (what the society charges each flat) vs Actual (what
 * the member paid).
 *
 * A financial year can have several demand heads (Maintenance, Sinking Fund,
 * Parking, a one-time Painting contribution, …). Each head is charged either
 * the same amount to every flat or a different amount per flat. All heads
 * are added to one member account and every receipt reduces that account.
 *
 * Sign convention used everywhere in this module (member account, as seen by
 * the society):
 *   balance > 0  -> DUE      (member owes the society / arrears)
 *   balance < 0  -> ADVANCE  (member paid more than demanded / credit)
 *   balance = 0  -> NIL
 *
 * Storage (Firebase Realtime Database):
 *   financialYears/{yearId}/demands/{headId}      -> DemandHead (without id)
 *   financialYears/{yearId}/memberDues/{memberId} -> { openingDue,
 *     writeOffs/{id} -> WriteOffRecord }
 *   members/{memberId}.joinDate / exitDate / previousMemberId /
 *     nextMemberId / transferBalance              -> flat transfers
 *
 * Flat transfer: the seller keeps their member record (exitDate = transfer
 * date) and the buyer gets a new record for the same flat (joinDate = the
 * same date). A month belongs to whoever is the member on the 1st of that
 * month, so the seller is charged up to the transfer month and the buyer from
 * the next month. A buyer without their own amount for a head pays the
 * seller's amount: demands belong to the flat.
 *
 * Legacy data still read:
 *   financialYears/{yearId}/maintenance {monthlyCharge, billingCycle} and
 *   memberDues/{memberId}.monthlyCharge -> becomes a "Maintenance" head
 *   while the year has no demands yet.
 *   personOpeningBalances/{societyId}/{yearId}/{personName} (positive =
 *   owed TO the member) -> opening balance fallback.
 */

import { formatDate } from "./dateFormat";
import { type DuesPart, openingParts, partsOf, unpaidLots } from "./duesKinds";
import { formatMoney } from "./format";
import { PREVIOUS_DUES_HEAD, demandHeadOptions } from "./transactionHeads";

export type BillingCycle = "monthly" | "quarterly" | "half-yearly" | "yearly";
export type DemandFrequency = BillingCycle | "one-time";

/**
 * "same": every flat pays `amount`, except flats listed in memberAmounts
 * (0 = exempt). "per-member": only flats listed in memberAmounts pay.
 */
export type DemandMode = "same" | "per-member";

/** What happens to the seller's balance when a flat is transferred. */
export type TransferBalanceMode = "settle" | "carry";

export interface DemandHead {
  id: string;
  name: string;
  frequency: DemandFrequency;
  mode: DemandMode;
  /** Per bill (month/quarter/half-year/year) or the one-time amount. */
  amount: number;
  /** Per-member amounts, same unit as `amount`. */
  memberAmounts: Record<string, number>;
  /** One-time demands: date the demand is raised. */
  dueDate: number | null;
  /** Receipts with this income head pay the demand. */
  incomeHead: string;
  order: number;
}

/** Legacy single-maintenance setting. */
export interface MaintenanceSettings {
  monthlyCharge: number;
  billingCycle: BillingCycle;
}

export interface MemberDuesRecord {
  /** Opening balance for the year: + arrears (member owes), - advance. */
  openingDue?: number | null;
  /** Legacy: per-member monthly maintenance. */
  monthlyCharge?: number | null;
  /** Part of a positive openingDue that is unpaid interest (never earns interest). */
  openingInterest?: number | null;
  /** What a positive openingDue is for (duesKinds.ts); counts only while the parts add up to it. */
  openingParts?: DuesPart[] | null;
  /** Dues given up for good during the year (see writeOffs.ts). */
  writeOffs?: Record<string, WriteOffRecord> | null;
}

/** financialYears/{yearId}/memberDues/{memberId}/writeOffs/{id} */
export interface WriteOffRecord {
  date: number;
  /** What it is taken from (accounts.ts); together they are the amount written off. */
  lines: Array<{ account: string; amount: number }>;
  /** The general body meeting that agreed to it, and its resolution. */
  meetingDate: number;
  resolution?: string | null;
  /** The auditor's certificate that it can't be recovered. */
  certificate: string;
  /** The Registrar's approval, where one was needed. */
  approval?: string | null;
  createdAt?: number;
  byEmail?: string;
}

export type WriteOff = WriteOffRecord & { id: string };

export interface DuesMember {
  id: string;
  name: string;
  wing?: string;
  flatNumber?: string;
  /** First day as member (e.g. the date the flat was bought). */
  joinDate?: number | null;
  /** Date the flat was transferred away; member till the day before. */
  exitDate?: number | null;
  /** Seller of the flat, when this member bought it from another member. */
  previousMemberId?: string | null;
  /** Buyer of the flat, when this member sold it. */
  nextMemberId?: string | null;
  /** Set on the buyer: whether the seller's balance moved to the buyer. */
  transferBalance?: TransferBalanceMode | null;
}

export interface DuesTransaction {
  id: string;
  date: number;
  amount: number;
  transactionType: "income" | "expense";
  type?: "debit" | "credit";
  memberId?: string;
  memberName?: string;
  incomeType?: string;
  expenseType?: string;
  reason?: string;
  receiptNumber?: string;
  paymentMethod?: string;
  /** Bank account of a cheque, UPI or transfer (see banks.ts). */
  bankId?: string | null;
  chequeNumber?: string;
  yearId?: string;
  societyId?: string;
  /** Cancelled receipt: keeps its number, counts for nothing. */
  cancelled?: { at: number; reason?: string } | null;
  /** Cheque receipt that came back unpaid (a reversal was added). */
  bounced?: { on: number; reversalId?: string } | null;
  /** On the reversal a bounced cheque created: the receipt's id. */
  bounceOf?: string | null;
  /** Date the bank actually credited / debited the entry (bank reconciliation). */
  clearedOn?: number | null;
  /** Last year's dues received: the balance-sheet item they were in, when there are several (previousDues.ts). */
  duesOf?: string | null;
}

export type StatementRowKind =
  | "transfer-in"
  | "demand"
  | "payment"
  | "reversal"
  | "refund"
  | "write-off"
  | "transfer-out";

/** One month's part of a bill for several months. */
export interface MonthPart {
  /** First day of the month. */
  month: number;
  amount: number;
}

export interface StatementRow {
  key: string;
  /** null when the financial year label could not be parsed. */
  date: number | null;
  particulars: string;
  receiptNumber?: string;
  kind: StatementRowKind;
  /** Demand rows: the head that raised it. */
  headId?: string;
  /** Increases the member's due (demand, reversal, refund of advance). */
  debit: number;
  /** Reduces the member's due (payment received, dues written off). */
  credit: number;
  /** Running balance after this row (+ due, - advance). */
  balance: number;
  /** Dated after today (demand for a period that has not started yet). */
  upcoming: boolean;
  /** A bill for several months: what each month comes to (left out when the whole bill is payable at once, see paidUpToMonth). */
  monthParts?: MonthPart[];
  /** Set when the balance is only for months still to come: the last month that is paid (its first day). */
  paidUpTo?: number;
  /** Write-off rows: who agreed to it, and what it was taken from. */
  writeOff?: WriteOff;
}

export type ChargeSource = "member" | "inherited" | "default" | "none";

export interface MemberCharge {
  headId: string;
  name: string;
  frequency: DemandFrequency;
  /** This member's amount per bill (or one-time amount). */
  amount: number;
  /** member: set for this member · inherited: from the seller of the flat · default: the head's common amount · none: not charged. */
  source: ChargeSource;
  /** Total demanded from this member by this head in the year. */
  demand: number;
}

export interface TransferInInfo {
  date: number;
  fromMemberId: string;
  fromName: string;
  carry: boolean;
  /** Balance taken over from the seller (+ arrears, - advance). */
  amount: number;
}

export interface TransferOutInfo {
  date: number;
  toMemberId?: string;
  toName?: string;
  carry: boolean;
  /** Seller's balance on the transfer date (+ due, - advance). */
  balanceAtTransfer: number;
  /** With interest on: the balance split into bills and interest, for the buyer. */
  interestPosition?: InterestPosition;
}

export interface MemberStatement {
  member: DuesMember;
  charges: MemberCharge[];
  openingDue: number;
  /** What the opening dues are for, when that is known. */
  openingParts?: DuesPart[];
  openingIsLegacy: boolean;
  rows: StatementRow[];
  /** Total demand of the year (all heads, only this member's months; includes interest). */
  demandTotal: number;
  /** Interest on late payment included in demandTotal (0 when interest is off). */
  interestTotal: number;
  /** Unpaid interest inside closingDue (carried forward as openingInterest). */
  closingInterestDue: number;
  /** Payments received. */
  paymentTotal: number;
  /** Payments by income head. */
  paidByHead: Array<{ incomeHead: string; amount: number }>;
  /** Reversed receipts (bounced cheques etc.) and advances refunded. */
  reversalTotal: number;
  /** Payments net of reversals and refunds. */
  netPaid: number;
  /** Dues written off: no longer owed, though never paid. */
  writtenOff: number;
  /** Net balance moved by a flat transfer (+ taken over, - handed over). */
  transferNet: number;
  /** Total of the Demand (Dr) column. */
  debitTotal: number;
  /** Total of the Paid (Cr) column. */
  creditTotal: number;
  /** Balance at the end of the financial year (+ due, - advance). */
  closingDue: number;
  /** Balance counting only entries dated today or earlier. */
  dueAsOfToday: number;
  /** Like StatementRow.paidUpTo, for the two balances above as things stand today. */
  closingPaidUpTo?: number;
  todayPaidUpTo?: number;
  hasUpcomingDemand: boolean;
  transferredIn?: TransferInInfo;
  transferredOut?: TransferOutInfo;
  /** Receipts/payments for this member that do not count towards dues. */
  otherEntries: DuesTransaction[];
}

export const DEMAND_FREQUENCY_OPTIONS: Array<{
  value: DemandFrequency;
  label: string;
  /** Months per bill; 0 for one-time. */
  months: number;
  /** "per month", "one-time", … */
  per: string;
}> = [
  { value: "monthly", label: "Monthly", months: 1, per: "per month" },
  { value: "quarterly", label: "Quarterly", months: 3, per: "per quarter" },
  {
    value: "half-yearly",
    label: "Half-yearly",
    months: 6,
    per: "per half-year",
  },
  { value: "yearly", label: "Yearly", months: 12, per: "per year" },
  { value: "one-time", label: "One-time", months: 0, per: "one-time" },
];

export const LEGACY_MAINTENANCE_HEAD_ID = "maintenance";

/** Default income head for paying demands. */
export const DEFAULT_PAID_VIA = "Member Contribution A/C";

const headWords = (text: string) =>
  text
    .toLowerCase()
    .replace(/\ba\/c\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * The income head a demand's receipts go under, from its purpose, so the
 * head isn't asked for a second time: the head of that name ("Conveyance
 * Deed Contribution", "Transfer Fee", also typed shorter: "Conveyance
 * Deed"), otherwise members' contributions (maintenance, funds, charges).
 */
export function paidViaForPurpose(purpose: string): string {
  const words = headWords(purpose);
  if (!words) return DEFAULT_PAID_VIA;
  const heads = demandHeadOptions.map((o) => o.value);
  const exact = heads.find((h) => headWords(h) === words);
  if (exact) return exact;
  const longer = words.length >= 6 ? heads.find((h) => headWords(h).startsWith(`${words} `)) : undefined;
  return longer || DEFAULT_PAID_VIA;
}

/**
 * Income heads that always count as a member paying their dues.
 * "Member Contribution" (without A/C) is included because the Add Income
 * form used to reset to that value, so older receipts may carry it.
 * Receipts with no income head pre-date income heads, when every income
 * entry was a member contribution.
 */
export const DUES_INCOME_TYPES = [
  "Member Contribution A/C",
  "Member Contribution",
  "Advance A/C",
];

/** Suggestions for the purpose of a demand. */
export const DEMAND_NAME_SUGGESTIONS = [
  "Maintenance",
  "Sinking Fund",
  "Repair Fund",
  "Major Repair Fund",
  "Parking Charges",
  "Water Charges",
  "Non-Occupancy Charges",
  "Lift Maintenance",
  "Festival Fund",
  "Conveyance Deed Contribution",
  "Painting Contribution",
  "Shares Fee",
];

/** Expense head used when the society refunds a member's advance. */
export const ADVANCE_REFUND_EXPENSE_TYPE = "Advance Return";

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

// Order of entries that share a date: the ownership change is recorded
// first for the buyer and last for the seller (so the seller's same-day
// payment still counts towards their own account), and a demand is raised
// before reversals/refunds and payments. What is written off is what they
// leave unpaid.
const KIND_ORDER: Record<StatementRowKind, number> = {
  "transfer-in": -1,
  demand: 0,
  reversal: 1,
  refund: 1,
  payment: 2,
  "write-off": 3,
  "transfer-out": 4,
};

const round2 = (n: number) => Math.round(n * 100) / 100;

export const monthYear = (d: Date) =>
  `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;

const normaliseName = (name?: string) =>
  (name || "").trim().replace(/\s+/g, " ").toLowerCase();

const isValidDate = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isAmount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

export function startOfDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function frequencyMonths(frequency: DemandFrequency): number {
  return DEMAND_FREQUENCY_OPTIONS.find((f) => f.value === frequency)?.months ?? 1;
}

export function frequencyLabel(frequency: DemandFrequency): string {
  return (
    DEMAND_FREQUENCY_OPTIONS.find((f) => f.value === frequency)?.label ??
    "Monthly"
  );
}

export function frequencyPer(frequency: DemandFrequency): string {
  return (
    DEMAND_FREQUENCY_OPTIONS.find((f) => f.value === frequency)?.per ??
    "per month"
  );
}

/** Amount over a full year for one flat paying `amount` per bill. */
export function annualAmount(amount: number, frequency: DemandFrequency) {
  const months = frequencyMonths(frequency);
  return months === 0 ? amount : round2((amount * 12) / months);
}

export function normaliseSettings(raw: unknown): MaintenanceSettings {
  const value = (raw || {}) as Partial<MaintenanceSettings>;
  const monthlyCharge = Number(value.monthlyCharge);
  const billingCycle = (
    ["monthly", "quarterly", "half-yearly", "yearly"] as BillingCycle[]
  ).includes(value.billingCycle as BillingCycle)
    ? (value.billingCycle as BillingCycle)
    : "monthly";
  return {
    monthlyCharge:
      Number.isFinite(monthlyCharge) && monthlyCharge > 0 ? monthlyCharge : 0,
    billingCycle,
  };
}

/**
 * Demand heads of a financial year, sorted. While a year has no `demands`
 * yet, the old single maintenance setting (and per-member monthly charges)
 * is turned into a "Maintenance" head.
 */
export function normaliseDemands(record?: {
  demands?: unknown;
  maintenance?: unknown;
  memberDues?: Record<string, MemberDuesRecord | undefined> | null;
} | null): DemandHead[] {
  const rawDemands = record?.demands;
  if (rawDemands && typeof rawDemands === "object") {
    return Object.entries(rawDemands as Record<string, Partial<DemandHead>>)
      .map(([id, raw], index): DemandHead | null => {
        const name = String(raw?.name || "").trim();
        if (!name) return null;
        const frequency = DEMAND_FREQUENCY_OPTIONS.some(
          (f) => f.value === raw.frequency,
        )
          ? (raw.frequency as DemandFrequency)
          : "monthly";
        const memberAmounts: Record<string, number> = {};
        Object.entries(raw.memberAmounts || {}).forEach(([memberId, v]) => {
          const n = Number(v);
          if (Number.isFinite(n) && n >= 0) memberAmounts[memberId] = n;
        });
        const amount = Number(raw.amount);
        return {
          id,
          name,
          frequency,
          mode: raw.mode === "per-member" ? "per-member" : "same",
          amount: Number.isFinite(amount) && amount > 0 ? amount : 0,
          memberAmounts,
          dueDate: isValidDate(raw.dueDate) ? raw.dueDate : null,
          incomeHead: String(raw.incomeHead || DEFAULT_PAID_VIA),
          order: Number.isFinite(Number(raw.order)) ? Number(raw.order) : index,
        };
      })
      .filter((h): h is DemandHead => h !== null)
      .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  }

  // Old single setting; only while it still exists (saving demands clears
  // it, so a deleted Maintenance head does not come back).
  if (!record?.maintenance) return [];
  const legacy = normaliseSettings(record.maintenance);
  const months = frequencyMonths(legacy.billingCycle);
  const memberAmounts: Record<string, number> = {};
  Object.entries(record?.memberDues || {}).forEach(([memberId, dues]) => {
    if (isAmount(dues?.monthlyCharge)) {
      memberAmounts[memberId] = round2(dues.monthlyCharge * months);
    }
  });
  if (!legacy.monthlyCharge && Object.keys(memberAmounts).length === 0) {
    return [];
  }
  return [
    {
      id: LEGACY_MAINTENANCE_HEAD_ID,
      name: "Maintenance",
      frequency: legacy.billingCycle,
      mode: "same",
      amount: round2(legacy.monthlyCharge * months),
      memberAmounts,
      dueDate: null,
      incomeHead: DEFAULT_PAID_VIA,
      order: 0,
    },
  ];
}

/** Firebase form of a head (the id is the key). */
export function demandHeadRecord(head: DemandHead) {
  return {
    name: head.name,
    frequency: head.frequency,
    mode: head.mode,
    amount: head.amount,
    memberAmounts: head.memberAmounts,
    dueDate: head.frequency === "one-time" ? head.dueDate : null,
    incomeHead: head.incomeHead,
    order: head.order,
  };
}

/** Does any head charge anybody anything? */
export function hasAnyDemand(heads: DemandHead[]): boolean {
  return heads.some(
    (h) =>
      (h.mode === "same" && h.amount > 0) ||
      Object.values(h.memberAmounts).some((v) => v > 0),
  );
}

/**
 * A member's amount for a head. A buyer with no amount of their own pays
 * what was set for the seller of the flat.
 */
export function resolveMemberHeadAmount(
  head: DemandHead,
  member: DuesMember,
  membersById?: Map<string, DuesMember>,
): { amount: number; source: ChargeSource } {
  let current: DuesMember | undefined = member;
  for (let depth = 0; current && depth < 20; depth++) {
    const value = head.memberAmounts[current.id];
    if (isAmount(value)) {
      return { amount: value, source: depth === 0 ? "member" : "inherited" };
    }
    current =
      current.previousMemberId && membersById
        ? membersById.get(current.previousMemberId)
        : undefined;
  }
  return head.mode === "same"
    ? { amount: head.amount, source: "default" }
    : { amount: 0, source: "none" };
}

/**
 * Indian financial year: 1 April of the first 4-digit year in the label
 * ("2025-2026", "2025-26", "FY 2025-26" -> 1 Apr 2025).
 */
export function getFinancialYearStart(label?: string): Date | null {
  const match = label?.match(/(\d{4})/);
  if (!match) return null;
  return new Date(Number(match[1]), 3, 1);
}

export function getFinancialYearRange(
  label?: string,
): { start: number; end: number } | null {
  const start = getFinancialYearStart(label);
  if (!start) return null;
  return {
    start: start.getTime(),
    end: new Date(start.getFullYear() + 1, 3, 1).getTime(),
  };
}

/**
 * The financial year before `current` among a society's years: the year
 * whose label starts one calendar year earlier. Years are entered in any
 * order (old ones often last), so no other year stands in for it: when the
 * year just before isn't in the app, there is none, and nothing is brought
 * forward or compared.
 *
 * Only when the label can't be read, or with `nearest` (to copy a setup
 * from, where any year will do), is it the latest year created before it.
 */
export function findPreviousYear<
  T extends { id: string; year: string; createdAt?: number },
>(
  years: T[],
  current: { id: string; year?: string; createdAt?: number },
  options: { nearest?: boolean } = {},
): T | undefined {
  const others = years.filter((y) => y.id !== current.id);
  const currentStart = getFinancialYearStart(current.year);
  if (currentStart) {
    const match = others.find(
      (y) =>
        getFinancialYearStart(y.year)?.getFullYear() ===
        currentStart.getFullYear() - 1,
    );
    if (match || !options.nearest) return match;
  }
  const currentCreated = current.createdAt ?? Number.POSITIVE_INFINITY;
  return others
    .filter((y) => (y.createdAt ?? 0) < currentCreated)
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0];
}

// ---------------------------------------------------------------------------
// Membership periods
// ---------------------------------------------------------------------------

/** First month the member is charged for (month starting on/after join). */
export function firstChargeableMonth(joinDate: number): Date {
  const d = new Date(joinDate);
  return new Date(d.getFullYear(), d.getMonth() + (d.getDate() === 1 ? 0 : 1), 1);
}

/** Last month the member is charged for (month starting before exit). */
export function lastChargeableMonth(exitDate: number): Date {
  const d = new Date(exitDate);
  return new Date(d.getFullYear(), d.getMonth() - (d.getDate() === 1 ? 1 : 0), 1);
}

/** Is the member liable for the month that starts on `monthStart`? */
export function isChargeableMonth(member: DuesMember, monthStart: number) {
  return isMemberOnDate(member, monthStart);
}

/** Was the person the member of their flat on this date? */
export function isMemberOnDate(member: DuesMember, date: number) {
  if (isValidDate(member.joinDate) && date < startOfDay(member.joinDate))
    return false;
  if (isValidDate(member.exitDate) && date >= startOfDay(member.exitDate))
    return false;
  return true;
}

/** "from Oct 2025", "till Sep 2025", "Oct 2025 – Jan 2026" or "". */
export function membershipLabel(member: DuesMember): string {
  const from = isValidDate(member.joinDate)
    ? monthYear(firstChargeableMonth(member.joinDate))
    : null;
  const till = isValidDate(member.exitDate)
    ? monthYear(lastChargeableMonth(member.exitDate))
    : null;
  if (from && till) return `${from} – ${till}`;
  if (from) return `from ${from}`;
  if (till) return `till ${till}`;
  return "";
}

/** Has the member left (flat transferred) on or before `at`? */
export function isFormerMember(member: DuesMember, at: number = Date.now()) {
  return isValidDate(member.exitDate) && startOfDay(member.exitDate) <= at;
}

/** Is the member liable for at least one month of this financial year? */
export function isMemberActiveInYear(
  member: DuesMember,
  yearLabel?: string,
): boolean {
  const range = getFinancialYearRange(yearLabel);
  if (!range) return true;
  if (
    isValidDate(member.joinDate) &&
    firstChargeableMonth(member.joinDate).getTime() >= range.end
  )
    return false;
  if (
    isValidDate(member.exitDate) &&
    lastChargeableMonth(member.exitDate).getTime() < range.start
  )
    return false;
  return true;
}

/**
 * Identifies a flat: wing + flat number, ignoring case and extra spaces.
 * A member without either is treated as a flat of their own.
 */
export function flatKeyOf(m: DuesMember): string {
  const clean = (v?: string) => (v || "").trim().replace(/\s+/g, " ");
  const wing = clean(m.wing);
  const flat = clean(m.flatNumber);
  return wing || flat ? `${wing}|${flat}`.toLowerCase() : `id:${m.id}`;
}

const flatKey = flatKeyOf;

/**
 * Keep the society's own order of flats (the order members were added) and
 * list the owners of one flat together, earlier owner first.
 */
export function orderMembersByFlat<T extends DuesMember>(members: T[]): T[] {
  const firstIndex = new Map<string, number>();
  members.forEach((m, i) => {
    const key = flatKey(m);
    if (!firstIndex.has(key)) firstIndex.set(key, i);
  });
  return members
    .map((m, i) => ({ m, i }))
    .sort((a, b) => {
      const fa = firstIndex.get(flatKey(a.m)) ?? a.i;
      const fb = firstIndex.get(flatKey(b.m)) ?? b.i;
      if (fa !== fb) return fa - fb;
      const ja = isValidDate(a.m.joinDate)
        ? a.m.joinDate
        : Number.NEGATIVE_INFINITY;
      const jb = isValidDate(b.m.joinDate)
        ? b.m.joinDate
        : Number.NEGATIVE_INFINITY;
      if (ja !== jb) return ja - jb;
      return a.i - b.i;
    })
    .map(({ m }) => m);
}

export function formatMemberLocation(member: DuesMember): string {
  return [member.wing, member.flatNumber].filter(Boolean).join(" - ");
}

/** "A - 101 - Ranjana S.Patil (till Sep 2025)" */
export function formatMemberOptionLabel(member: DuesMember): string {
  const location = formatMemberLocation(member);
  const period = membershipLabel(member);
  return `${location ? `${location} - ` : ""}${member.name}${
    period ? ` (${period})` : ""
  }`;
}

// ---------------------------------------------------------------------------
// Demand schedule
// ---------------------------------------------------------------------------

export interface DemandEntry {
  headId: string;
  date: number | null;
  particulars: string;
  amount: number;
  /** First day of each month the bill is for, when it is for more than one. */
  months?: number[];
}

/**
 * Bills raised for one head in a financial year. Recurring heads raise one
 * bill per period; when a member joins or leaves mid-period only their
 * months are charged ("part period"). A one-time head is charged to whoever
 * is the member on its date.
 */
export function buildHeadSchedule(
  yearLabel: string | undefined,
  head: DemandHead,
  amount: number,
  member?: DuesMember,
): DemandEntry[] {
  if (!(amount > 0)) return [];
  const start = getFinancialYearStart(yearLabel);

  if (head.frequency === "one-time") {
    const date = head.dueDate ?? start?.getTime() ?? null;
    if (member && date !== null && !isMemberOnDate(member, date)) return [];
    return [{ headId: head.id, date, particulars: head.name, amount }];
  }

  const months = frequencyMonths(head.frequency);
  if (!start) {
    return [
      {
        headId: head.id,
        date: null,
        particulars: `${head.name} – for the year`,
        amount: annualAmount(amount, head.frequency),
      },
    ];
  }

  const entries: DemandEntry[] = [];
  for (let offset = 0; offset < 12; offset += months) {
    const charged: Date[] = [];
    for (let k = 0; k < months; k++) {
      const monthStart = new Date(
        start.getFullYear(),
        start.getMonth() + offset + k,
        1,
      );
      if (!member || isChargeableMonth(member, monthStart.getTime())) {
        charged.push(monthStart);
      }
    }
    if (charged.length === 0) continue;

    const first = charged[0];
    const last = charged[charged.length - 1];
    const period =
      charged.length === 1
        ? monthYear(first)
        : `${monthYear(first)} – ${monthYear(last)}`;
    const partial = charged.length < months;
    entries.push({
      headId: head.id,
      date: first.getTime(),
      particulars: `${head.name} – ${period}${partial ? " (part period)" : ""}`,
      amount: partial
        ? round2((amount * charged.length) / months)
        : round2(amount),
      ...(charged.length > 1 ? { months: charged.map((m) => m.getTime()) } : {}),
    });
  }
  return entries;
}

// ---------------------------------------------------------------------------
// Paid up to which month
// ---------------------------------------------------------------------------

/** What each month of a bill comes to; the months add up to the bill. */
function splitByMonth(amount: number, months: number[]): MonthPart[] {
  const upTo = (n: number) => round2((amount * n) / months.length);
  return months.map((month, i) => ({
    month,
    amount: round2(upTo(i + 1) - upTo(i)),
  }));
}

/**
 * A bill for a quarter or a year is entered once, on its first day, but most
 * members pay it month by month. Someone who has paid every month so far
 * isn't "Due", though the balance still holds the months to come.
 *
 * Returns the last month that is paid (its first day) when the balance on
 * the day `at` is only for later months, otherwise undefined: something is
 * due by then, or nothing is owed at all.
 *
 * `oneCharge`: with a single recurring charge the money can be read as months
 * paid ahead ("paid up to September" in April). With several, which of them
 * was paid ahead isn't known, so it says the month of `at`.
 *
 * Not for years with interest on late payment: there the whole bill is
 * payable by its due date (billDueDate) and earns interest from then.
 */
function paidUpToMonth(
  balance: number,
  parts: MonthPart[],
  at: number,
  oneCharge: boolean,
): number | undefined {
  if (!(balance > 0.004)) return undefined;
  const later = parts.filter((p) => p.month > at);
  const notYetDue = later.reduce((sum, p) => sum + p.amount, 0);
  if (balance - notYetDue > 0.004) return undefined;
  const day = new Date(at);
  const thisMonth = new Date(day.getFullYear(), day.getMonth(), 1).getTime();
  if (!oneCharge) return thisMonth;
  // What is left is for the last months: count back to the first unpaid one.
  let left = balance;
  for (const part of later.sort((a, b) => b.month - a.month)) {
    left = round2(left - part.amount);
    if (left > 0.004) continue;
    const unpaid = new Date(part.month);
    return new Date(unpaid.getFullYear(), unpaid.getMonth() - 1, 1).getTime();
  }
  return thisMonth;
}

/** Fills in up to which month each entry, today and the closing balance are paid. */
function markPaidUpTo<R extends StatementRow | FlatStatementRow>(
  rows: R[],
  charges: MemberCharge[],
  totals: { closingDue: number; dueAsOfToday: number; now: number },
): { rows: R[]; closingPaidUpTo?: number; todayPaidUpTo?: number } {
  const recurring = new Set(
    charges
      .filter((c) => c.demand > 0 && c.frequency !== "one-time")
      .map((c) => c.headId),
  );
  const oneCharge = recurring.size === 1;
  const parts: MonthPart[] = [];
  const partsToday: MonthPart[] = [];
  const marked = rows.map((row) => {
    if (row.monthParts) {
      parts.push(...row.monthParts);
      if (!row.upcoming) partsToday.push(...row.monthParts);
    }
    return {
      ...row,
      paidUpTo:
        row.date === null
          ? undefined
          : paidUpToMonth(row.balance, parts, row.date, oneCharge),
    };
  });
  return {
    rows: marked,
    closingPaidUpTo: paidUpToMonth(totals.closingDue, parts, totals.now, oneCharge),
    todayPaidUpTo: paidUpToMonth(totals.dueAsOfToday, partsToday, totals.now, oneCharge),
  };
}

// ---------------------------------------------------------------------------
// Matching transactions to members
// ---------------------------------------------------------------------------

/** Income heads whose receipts reduce a member's dues. */
export function countedIncomeHeads(heads: DemandHead[]): string[] {
  const set = new Set(DUES_INCOME_TYPES);
  heads.forEach((h) => set.add(h.incomeHead));
  return Array.from(set);
}

export function isDuesReceipt(
  t: DuesTransaction,
  countedHeads: string[] = DUES_INCOME_TYPES,
): boolean {
  if (t.transactionType !== "income") return false;
  if (!t.incomeType) return true;
  return countedHeads.includes(t.incomeType);
}

/**
 * The receipts and reversals the members' own ledgers have, by entry id.
 * "Previous Year Member Dues" is among them only for a member who owed
 * something on the first day (buildMemberStatement); otherwise accounts.ts
 * says what such a receipt was for.
 */
export function entriesInLedgers(statements: Iterable<MemberStatement>): Set<string> {
  const ids = new Set<string>();
  for (const s of statements) {
    s.rows.forEach((r) => {
      if (r.kind === "payment" || r.kind === "reversal") ids.add(r.key);
    });
  }
  return ids;
}

/**
 * Income entries are matched by memberId, so a seller's payments stay on the
 * seller's account even though the buyer now has the same flat. Older entries
 * only carry a name and are matched by name.
 */
export function isIncomeFromMember(
  t: DuesTransaction,
  member: DuesMember,
): boolean {
  if (t.transactionType !== "income") return false;
  if (t.memberId) return t.memberId === member.id;
  return normaliseName(t.memberName) === normaliseName(member.name);
}

/**
 * "A - 101" for the member an income entry is from; "" for expenses, other
 * income (bank interest …) and names found in more than one flat.
 */
export function entryLocation(t: DuesTransaction, members: DuesMember[]): string {
  if (!t.memberId && !normaliseName(t.memberName)) return "";
  const found = new Set(
    members.filter((m) => isIncomeFromMember(t, m)).map(formatMemberLocation).filter(Boolean),
  );
  return found.size === 1 ? Array.from(found)[0] : "";
}

/** Expenses have no memberId; a refund names the member in its notes. */
export function isExpenseToMember(
  t: DuesTransaction,
  member: DuesMember,
): boolean {
  return (
    t.transactionType === "expense" &&
    normaliseName(t.reason) !== "" &&
    normaliseName(t.reason) === normaliseName(member.name)
  );
}

/** "Dues written off (general body meeting 12/08/2025; auditor's certificate 7/2025)" */
function describeWriteOff(w: WriteOffRecord): string {
  const by = [
    isValidDate(w.meetingDate) ? `general body meeting ${formatDate(w.meetingDate)}${w.resolution ? `, resolution ${w.resolution}` : ""}` : "",
    w.certificate ? `auditor's certificate ${w.certificate}` : "",
  ].filter(Boolean);
  return `Dues written off${by.length ? ` (${by.join("; ")})` : ""}`;
}

function describePayment(t: DuesTransaction): string {
  const method = (t.paymentMethod || "").toUpperCase();
  const cheque =
    t.paymentMethod === "cheque" && t.chequeNumber
      ? ` – Chq ${t.chequeNumber}`
      : "";
  const head =
    t.incomeType && t.incomeType !== DEFAULT_PAID_VIA
      ? ` (${t.incomeType})`
      : "";
  return `Received${method ? ` by ${method}` : ""}${cheque}${head}`;
}

// ---------------------------------------------------------------------------
// Interest on late payment
// ---------------------------------------------------------------------------

type Draft = Omit<StatementRow, "balance" | "upcoming" | "paidUpTo">;

export const INTEREST_HEAD_ID = "interest";
export const INTEREST_HEAD_NAME = "Interest on arrears";
/** Maharashtra (Rule 106C-12, 2026 amendment): at most 12 % simple interest a year. */
export const INTEREST_RATE_CAP_MAHARASHTRA = 12;
/** Highest rate the form accepts (older model bye-laws allowed 21 %). */
export const INTEREST_RATE_MAX = 21;
export const DEFAULT_GRACE_DAYS = 15;

/** Which part of the dues a payment clears first. */
export type PaymentOrder = "dues-first" | "interest-first";

/**
 * Interest on late payment, fixed by the general body for the year.
 *
 * Method (simple interest – no interest on interest):
 * - a monthly or one-time bill is due `graceDays` days after its date; a
 *   quarterly, half-yearly or yearly bill gets at least one month,
 * - every day, interest = overdue dues x rate / 365,
 * - payments clear the oldest bills first; interest already charged is
 *   cleared before (interest-first) or after (dues-first) the bills,
 * - a month's interest is posted on its last day, rounded to whole rupees
 *   (the paise are carried to the next month). The current month is posted
 *   once it is over.
 * - arrears brought forward (opening balance, arrears taken over on a flat
 *   transfer) are overdue from day one; interest brought forward never
 *   earns interest,
 * - a bounced cheque (reversal with the same receipt number) cancels the
 *   payment as if it had never been made,
 * - dues written off earn no interest from the next day on. When all that
 *   was charged so far is written off, the interest of that month that isn't
 *   charged yet is given up with it,
 * - interest stops on the day the member's ownership ends.
 */
export interface InterestSettings {
  /** Simple interest, % a year. 0 = no interest. */
  rate: number;
  /** Days after the bill date allowed for payment. */
  graceDays: number;
  /** Interest is counted only for days from this date (null = whole year). */
  fromDate: number | null;
  applyTo: PaymentOrder;
  /** General body resolution that fixed the rate (shown on bills). */
  resolution: string;
}

export const NO_INTEREST: InterestSettings = {
  rate: 0,
  graceDays: DEFAULT_GRACE_DAYS,
  fromDate: null,
  applyTo: "dues-first",
  resolution: "",
};

export function normaliseInterest(raw: unknown): InterestSettings {
  const value = (raw || {}) as Partial<Record<keyof InterestSettings, unknown>>;
  const rate = Number(value.rate);
  const grace = Number(value.graceDays);
  return {
    rate:
      Number.isFinite(rate) && rate > 0
        ? Math.min(round2(rate), INTEREST_RATE_MAX)
        : 0,
    graceDays:
      Number.isFinite(grace) && grace >= 0
        ? Math.min(Math.round(grace), 365)
        : DEFAULT_GRACE_DAYS,
    fromDate: isValidDate(value.fromDate) ? startOfDay(value.fromDate) : null,
    applyTo: value.applyTo === "interest-first" ? "interest-first" : "dues-first",
    resolution: typeof value.resolution === "string" ? value.resolution.trim() : "",
  };
}

export function isInterestOn(settings?: InterestSettings | null): boolean {
  return !!settings && settings.rate > 0;
}

const addDays = (ms: number, days: number) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
};

/** Last day to pay a bill of this date without interest. */
export function billDueDate(
  billDate: number,
  graceDays: number,
  frequency: DemandFrequency = "monthly",
): number {
  const day = startOfDay(billDate);
  const grace = addDays(day, graceDays);
  if (frequency === "monthly" || frequency === "one-time") return grace;
  const d = new Date(day);
  const monthLater = new Date(d.getFullYear(), d.getMonth() + 1, d.getDate() - 1).getTime();
  return Math.max(grace, monthLater);
}

export interface InterestLot {
  remaining: number;
  /** Overdue on the days after this one. */
  dueBy: number;
}

/** What a member owes, split for interest: bills (by due date) and interest. */
export interface InterestPosition {
  lots: InterestLot[];
  interestDue: number;
  advance: number;
}

const positionTotal = (p: InterestPosition) =>
  round2(p.lots.reduce((s, l) => s + l.remaining, 0) + p.interestDue - p.advance);

const normaliseReceipt = (value?: string) =>
  (value || "").trim().toLowerCase();

/**
 * Interest lines for one member's year, from the statement entries that are
 * not interest. See InterestSettings for the method.
 */
function buildInterest({
  drafts,
  openingDue,
  openingInterest,
  takenOver,
  frequencyOf,
  settings,
  yearLabel,
  member,
  now,
}: {
  drafts: Draft[];
  openingDue: number;
  openingInterest: number;
  /** The seller's position handed over with the flat (carry mode). */
  takenOver?: InterestPosition;
  frequencyOf: (headId?: string) => DemandFrequency;
  settings: InterestSettings;
  yearLabel?: string;
  member: DuesMember;
  now: number;
}): { drafts: Draft[]; position: InterestPosition; complete: boolean } {
  const empty = { lots: [], interestDue: 0, advance: 0 };
  const range = getFinancialYearRange(yearLabel);
  if (!range || !(settings.rate > 0)) {
    return { drafts: [], position: empty, complete: false };
  }

  const exit = isValidDate(member.exitDate)
    ? startOfDay(member.exitDate)
    : Number.POSITIVE_INFINITY;
  const today = startOfDay(now);
  const until = Math.min(range.end, exit, today);
  const from = Math.max(
    range.start,
    isValidDate(member.joinDate) ? startOfDay(member.joinDate) : range.start,
    settings.fromDate ?? range.start,
  );

  type Event =
    | { date: number; order: number; type: "lot"; amount: number; dueBy: number }
    | { date: number; order: number; type: "interest"; amount: number }
    | { date: number; order: number; type: "position"; position: InterestPosition }
    | { date: number; order: number; type: "credit"; amount: number };
  const events: Event[] = [];
  const dayBefore = (ms: number) => addDays(startOfDay(ms), -1);

  // Opening balance: bills overdue from 1 April, plus interest brought forward.
  if (openingDue > 0) {
    const interestPart = Math.min(Math.max(openingInterest, 0), openingDue);
    const principal = round2(openingDue - interestPart);
    if (principal > 0) {
      events.push({ date: range.start, order: 0, type: "lot", amount: principal, dueBy: dayBefore(range.start) });
    }
    if (interestPart > 0) {
      events.push({ date: range.start, order: 0, type: "interest", amount: interestPart });
    }
  } else if (openingDue < 0) {
    events.push({ date: range.start, order: 2, type: "credit", amount: -openingDue });
  }

  // A bounced cheque cancels its payment: leave both out.
  const cancelled = new Set<string>();
  drafts.forEach((rev) => {
    if (rev.kind !== "reversal" || !normaliseReceipt(rev.receiptNumber)) return;
    const match = drafts.find(
      (p) =>
        p.kind === "payment" &&
        !cancelled.has(p.key) &&
        normaliseReceipt(p.receiptNumber) === normaliseReceipt(rev.receiptNumber) &&
        round2(p.credit) === round2(rev.debit) &&
        (p.date ?? 0) <= (rev.date ?? 0),
    );
    if (match) {
      cancelled.add(match.key);
      cancelled.add(rev.key);
    }
  });

  /** Day → what is written off at the end of it. */
  const givenUp = new Map<number, number>();

  drafts.forEach((d) => {
    if (d.date === null || cancelled.has(d.key)) return;
    const date = startOfDay(d.date);
    if (d.kind === "write-off") {
      givenUp.set(date, round2((givenUp.get(date) || 0) + d.credit));
    } else if (d.kind === "demand") {
      if (d.debit > 0) {
        events.push({
          date,
          order: 0,
          type: "lot",
          amount: d.debit,
          dueBy: billDueDate(date, settings.graceDays, frequencyOf(d.headId)),
        });
      }
    } else if (d.kind === "transfer-in" && d.debit > 0) {
      if (takenOver && Math.abs(positionTotal(takenOver) - d.debit) < 0.05) {
        events.push({ date, order: -1, type: "position", position: takenOver });
      } else {
        events.push({ date, order: -1, type: "lot", amount: d.debit, dueBy: dayBefore(date) });
      }
    } else if (d.debit > 0) {
      // Reversal without its receipt, advance refunded: due at once.
      events.push({ date, order: 1, type: "lot", amount: d.debit, dueBy: dayBefore(date) });
    } else if (d.credit > 0) {
      events.push({ date, order: 2, type: "credit", amount: d.credit });
    }
  });
  events.sort((a, b) => a.date - b.date || a.order - b.order);

  const lots: InterestLot[] = [];
  let interestDue = 0;
  let advance = 0;

  const payInterest = (left: number) => {
    const used = Math.min(interestDue, left);
    interestDue = round2(interestDue - used);
    return round2(left - used);
  };
  const payLots = (left: number) => {
    for (const lot of lots) {
      if (left <= 0) break;
      const used = Math.min(lot.remaining, left);
      lot.remaining = round2(lot.remaining - used);
      left = round2(left - used);
    }
    return left;
  };
  const applyCredit = (amount: number) => {
    let left = amount;
    if (settings.applyTo === "interest-first") left = payLots(payInterest(left));
    else left = payInterest(payLots(left));
    if (left > 0) advance = round2(advance + left);
  };
  const addLot = (amount: number, dueBy: number) => {
    const used = Math.min(advance, amount);
    advance = round2(advance - used);
    if (amount - used > 0) lots.push({ remaining: round2(amount - used), dueBy });
  };
  const addInterest = (amount: number) => {
    const used = Math.min(advance, amount);
    advance = round2(advance - used);
    interestDue = round2(interestDue + amount - used);
  };
  const apply = (e: Event) => {
    if (e.type === "lot") addLot(e.amount, e.dueBy);
    else if (e.type === "interest") addInterest(e.amount);
    else if (e.type === "credit") applyCredit(e.amount);
    else {
      e.position.lots.forEach((l) => addLot(l.remaining, l.dueBy));
      if (e.position.interestDue > 0) addInterest(e.position.interestDue);
      if (e.position.advance > 0) applyCredit(e.position.advance);
    }
  };

  const result: Draft[] = [];
  const rate = settings.rate;
  let bucket = 0;
  let eventIndex = 0;

  const post = (day: number, final: boolean) => {
    const amount = Math.round(bucket);
    if (amount >= 1) {
      const monthStart = new Date(new Date(day).getFullYear(), new Date(day).getMonth(), 1);
      result.push({
        key: `interest-${monthStart.getFullYear()}-${monthStart.getMonth() + 1}`,
        date: day,
        particulars: `${INTEREST_HEAD_NAME} @ ${rate}% p.a. – ${monthYear(monthStart)}${
          final && addDays(day, 1) < range.end && new Date(addDays(day, 1)).getDate() !== 1
            ? " (part month)"
            : ""
        }`,
        kind: "demand",
        headId: INTEREST_HEAD_ID,
        debit: amount,
        credit: 0,
      });
      addInterest(amount);
      bucket -= amount;
    }
    if (final) bucket = 0;
  };

  const owed = () => positionTotal({ lots, interestDue, advance });
  const giveUp = (day: number) => {
    const amount = givenUp.get(day);
    if (!amount) return;
    applyCredit(amount);
    if (owed() < 0.005) bucket = 0;
  };

  for (let day = range.start; day < until; day = addDays(day, 1)) {
    while (eventIndex < events.length && events[eventIndex].date <= day) {
      apply(events[eventIndex++]);
    }
    if (day >= from) {
      let overdue = 0;
      for (const lot of lots) {
        if (lot.remaining > 0 && lot.dueBy < day) overdue += lot.remaining;
      }
      bucket += (overdue * rate) / 100 / 365;
    }
    // All that was charged so far is written off today: no more is charged for
    // the month. (Written off with this month's interest in it, that is charged first.)
    const amount = givenUp.get(day) || 0;
    if (amount && amount > owed() - 0.005 && amount < owed() + Math.round(bucket) - 0.004) bucket = 0;
    const next = addDays(day, 1);
    if (next >= range.end) post(day, true);
    else if (new Date(next).getDate() === 1) post(day, false);
    else if (next >= until && until === exit) post(day, true); // ownership ended
    giveUp(day);
  }
  // Entries on the last day (payments on the transfer date) belong to it.
  while (eventIndex < events.length && events[eventIndex].date <= until) {
    apply(events[eventIndex++]);
  }
  if (until < range.end) giveUp(until);

  return {
    drafts: result,
    position: { lots: lots.filter((l) => l.remaining > 0), interestDue, advance },
    complete: until === range.end || until === exit,
  };
}

// ---------------------------------------------------------------------------
// Statements
// ---------------------------------------------------------------------------

export function resolveOpeningDue(
  dues?: MemberDuesRecord | null,
  legacyOpening?: number | null,
): { openingDue: number; isLegacy: boolean } {
  const saved = dues?.openingDue;
  if (typeof saved === "number" && Number.isFinite(saved)) {
    return { openingDue: saved, isLegacy: false };
  }
  if (typeof legacyOpening === "number" && Number.isFinite(legacyOpening)) {
    return {
      openingDue: legacyOpening === 0 ? 0 : -legacyOpening,
      isLegacy: true,
    };
  }
  return { openingDue: 0, isLegacy: false };
}

export interface BuildStatementInput {
  member: DuesMember;
  yearLabel?: string;
  demands: DemandHead[];
  /** Resolved amounts per head (buildYearStatements fills this in). */
  headAmounts?: Record<string, { amount: number; source: ChargeSource }>;
  dues?: MemberDuesRecord | null;
  /** Legacy personOpeningBalances value (positive = owed TO member). */
  legacyOpening?: number | null;
  /** Transactions of this financial year only. */
  transactions: DuesTransaction[];
  /** Buyer side of a transfer that happened in this financial year. */
  transferIn?: Omit<TransferInInfo, "fromMemberId"> & {
    fromMemberId?: string;
    interestPosition?: InterestPosition;
  };
  /** Seller side of a transfer that happened in this financial year. */
  transferOut?: Omit<TransferOutInfo, "balanceAtTransfer">;
  /** Interest on late payment; leave out where only the demand is shown. */
  interest?: InterestSettings | null;
  now?: number;
}

export function buildMemberStatement({
  member,
  yearLabel,
  demands,
  headAmounts,
  dues,
  legacyOpening,
  transactions,
  transferIn,
  transferOut,
  interest,
  now = Date.now(),
}: BuildStatementInput): MemberStatement {
  const { openingDue, isLegacy } = resolveOpeningDue(dues, legacyOpening);
  const countedHeads = countedIncomeHeads(demands);

  const drafts: Draft[] = [];
  const otherEntries: DuesTransaction[] = [];
  const charges: MemberCharge[] = [];
  const wholeBillDue = !!interest && isInterestOn(interest);
  // Dues of last year this member starts with, or took over with the flat.
  const owedBefore = openingDue > 0 || (!!transferIn?.carry && transferIn.amount > 0);

  if (transferIn) {
    const amount = transferIn.carry ? round2(transferIn.amount) : 0;
    let particulars = `Flat bought from ${transferIn.fromName} – member from this date`;
    if (amount > 0) {
      particulars = `Arrears taken over from ${transferIn.fromName} (flat transfer)`;
    } else if (amount < 0) {
      particulars = `Advance taken over from ${transferIn.fromName} (flat transfer)`;
    }
    drafts.push({
      key: "transfer-in",
      date: transferIn.date,
      particulars,
      kind: "transfer-in",
      debit: amount > 0 ? amount : 0,
      credit: amount < 0 ? -amount : 0,
    });
  }

  demands.forEach((head) => {
    const resolved =
      headAmounts?.[head.id] ?? resolveMemberHeadAmount(head, member);
    const entries = buildHeadSchedule(
      yearLabel,
      head,
      resolved.amount,
      member,
    );
    charges.push({
      headId: head.id,
      name: head.name,
      frequency: head.frequency,
      amount: resolved.amount,
      source: resolved.source,
      demand: round2(entries.reduce((sum, e) => sum + e.amount, 0)),
    });
    entries.forEach((entry, index) => {
      drafts.push({
        key: `demand-${head.id}-${index}`,
        date: entry.date,
        particulars: entry.particulars,
        kind: "demand",
        headId: head.id,
        debit: entry.amount,
        credit: 0,
        ...(entry.months && !wholeBillDue
          ? { monthParts: splitByMonth(entry.amount, entry.months) }
          : {}),
      });
    });
  });

  const paidByHead = new Map<string, number>();
  transactions.forEach((t) => {
    const amount = Number(t.amount) || 0;
    if (isIncomeFromMember(t, member)) {
      if (!isDuesReceipt(t, countedHeads) && !(owedBefore && t.incomeType === PREVIOUS_DUES_HEAD)) {
        otherEntries.push(t);
        return;
      }
      if (t.type === "debit") {
        drafts.push({
          key: t.id,
          date: t.date,
          particulars: t.bounceOf
            ? t.reason || "Cheque returned unpaid"
            : `Reversal / debit entry${t.incomeType ? ` (${t.incomeType})` : ""}`,
          receiptNumber: t.receiptNumber,
          kind: "reversal",
          debit: amount,
          credit: 0,
        });
      } else {
        const head = t.incomeType || DEFAULT_PAID_VIA;
        paidByHead.set(head, (paidByHead.get(head) || 0) + amount);
        drafts.push({
          key: t.id,
          date: t.date,
          particulars: describePayment(t),
          receiptNumber: t.receiptNumber,
          kind: "payment",
          debit: 0,
          credit: amount,
        });
      }
    } else if (isExpenseToMember(t, member)) {
      if (t.expenseType === ADVANCE_REFUND_EXPENSE_TYPE) {
        drafts.push({
          key: t.id,
          date: t.date,
          particulars: "Advance refunded to member",
          receiptNumber: t.receiptNumber,
          kind: "refund",
          debit: amount,
          credit: 0,
        });
      } else {
        otherEntries.push(t);
      }
    }
  });

  Object.entries(dues?.writeOffs || {}).forEach(([id, w]) => {
    const lines = (w?.lines || []).filter((l) => l?.account && Number(l.amount) > 0);
    const amount = round2(lines.reduce((sum, l) => sum + Number(l.amount), 0));
    if (!(amount > 0) || !isValidDate(w.date)) return;
    drafts.push({
      key: `write-off-${id}`,
      date: startOfDay(w.date),
      particulars: describeWriteOff(w),
      kind: "write-off",
      debit: 0,
      credit: amount,
      writeOff: { ...w, lines, id },
    });
  });

  if (transferOut) {
    // Amount is filled in below from the running balance on that date.
    drafts.push({
      key: "transfer-out",
      date: transferOut.date,
      particulars: "",
      kind: "transfer-out",
      debit: 0,
      credit: 0,
    });
  }

  let interestTotal = 0;
  let interestPosition: InterestPosition | undefined;
  let interestComplete = false;
  if (interest && isInterestOn(interest)) {
    const frequencies = new Map(demands.map((h) => [h.id, h.frequency]));
    const built = buildInterest({
      drafts,
      openingDue,
      openingInterest: Number(dues?.openingInterest) || 0,
      takenOver: transferIn?.interestPosition,
      frequencyOf: (headId) => (headId && frequencies.get(headId)) || "monthly",
      settings: interest,
      yearLabel,
      member,
      now,
    });
    const interestDrafts = built.drafts;
    interestPosition = built.position;
    interestComplete = built.complete;
    interestTotal = round2(interestDrafts.reduce((sum, d) => sum + d.debit, 0));
    drafts.push(...interestDrafts);
    charges.push({
      headId: INTEREST_HEAD_ID,
      name: INTEREST_HEAD_NAME,
      frequency: "monthly",
      amount: 0,
      source: "default",
      demand: interestTotal,
    });
  }

  // Undated (annual) demand first, then by date and KIND_ORDER. The sort is
  // stable, so demands of one date stay in the order of the heads.
  drafts.sort((a, b) => {
    const da = a.date ?? Number.NEGATIVE_INFINITY;
    const dbb = b.date ?? Number.NEGATIVE_INFINITY;
    if (da !== dbb) return da - dbb;
    return KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
  });

  let balance = openingDue;
  let dueAsOfToday = openingDue;
  let hasUpcomingDemand = false;
  let demandTotal = 0;
  let paymentTotal = 0;
  let reversalTotal = 0;
  let writtenOff = 0;
  let transferNet = 0;
  let debitTotal = 0;
  let creditTotal = 0;
  let transferredOut: TransferOutInfo | undefined;

  const entries: StatementRow[] = drafts.map((draft) => {
    const row = { ...draft };

    if (row.kind === "transfer-out" && transferOut) {
      const balanceAtTransfer = balance;
      const to = transferOut.toName || "the new owner";
      if (transferOut.carry && balanceAtTransfer !== 0) {
        if (balanceAtTransfer > 0) row.credit = balanceAtTransfer;
        else row.debit = -balanceAtTransfer;
        row.particulars = `${
          balanceAtTransfer > 0 ? "Arrears" : "Advance"
        } handed over to ${to} (flat transfer)`;
      } else if (transferOut.toName || transferOut.toMemberId) {
        row.particulars = `Flat transferred to ${to}${
          balanceAtTransfer !== 0 ? " – balance to be settled by this member" : ""
        }`;
      } else {
        row.particulars = "Membership ended";
      }
      transferredOut = { ...transferOut, balanceAtTransfer };
      if (
        interestPosition &&
        interestComplete &&
        Math.abs(positionTotal(interestPosition) - balanceAtTransfer) < 0.05
      ) {
        transferredOut.interestPosition = interestPosition;
      }
    }

    balance = round2(balance + row.debit - row.credit);
    const upcoming = row.date !== null && row.date > now;
    if (upcoming) {
      if (row.kind === "demand") hasUpcomingDemand = true;
    } else {
      dueAsOfToday = round2(dueAsOfToday + row.debit - row.credit);
    }

    if (row.kind === "demand") demandTotal += row.debit;
    if (row.kind === "payment") paymentTotal += row.credit;
    if (row.kind === "write-off") writtenOff += row.credit;
    if (row.kind === "reversal" || row.kind === "refund")
      reversalTotal += row.debit;
    if (row.kind === "transfer-in" || row.kind === "transfer-out")
      transferNet += row.debit - row.credit;
    debitTotal += row.debit;
    creditTotal += row.credit;

    return { ...row, balance, upcoming };
  });
  const { rows, closingPaidUpTo, todayPaidUpTo } = markPaidUpTo(entries, charges, {
    closingDue: balance,
    dueAsOfToday,
    now,
  });

  const parts = openingParts(dues?.openingParts, openingDue);
  return {
    member,
    charges,
    openingDue,
    ...(parts.length ? { openingParts: parts } : {}),
    openingIsLegacy: isLegacy,
    rows,
    demandTotal: round2(demandTotal),
    interestTotal,
    closingInterestDue:
      interestPosition && balance > 0
        ? round2(Math.min(interestPosition.interestDue, balance))
        : 0,
    paymentTotal: round2(paymentTotal),
    paidByHead: Array.from(paidByHead, ([incomeHead, amount]) => ({
      incomeHead,
      amount: round2(amount),
    })),
    reversalTotal: round2(reversalTotal),
    netPaid: round2(paymentTotal - reversalTotal),
    writtenOff: round2(writtenOff),
    transferNet: round2(transferNet),
    debitTotal: round2(debitTotal),
    creditTotal: round2(creditTotal),
    closingDue: balance,
    dueAsOfToday,
    closingPaidUpTo,
    todayPaidUpTo,
    hasUpcomingDemand,
    transferredIn: transferIn
      ? {
          date: transferIn.date,
          fromName: transferIn.fromName,
          carry: transferIn.carry,
          fromMemberId: transferIn.fromMemberId || "",
          amount: transferIn.carry ? round2(transferIn.amount) : 0,
        }
      : undefined,
    transferredOut,
    otherEntries,
  };
}

export interface YearStatementsInput {
  members: DuesMember[];
  yearLabel?: string;
  demands: DemandHead[];
  memberDues?: Record<string, MemberDuesRecord | undefined>;
  /** Legacy personOpeningBalances for this year, keyed by person name. */
  legacyOpeningByName?: Record<string, number | undefined>;
  /** Transactions of this financial year only. */
  transactions: DuesTransaction[];
  /** Interest on late payment; leave out where only the demand is shown. */
  interest?: InterestSettings | null;
  now?: number;
}

/**
 * Statements for every member of the society for one financial year,
 * including the seller -> buyer link for flats transferred during the year.
 */
export function buildYearStatements({
  members,
  yearLabel,
  demands,
  memberDues = {},
  legacyOpeningByName = {},
  transactions,
  interest,
  now = Date.now(),
}: YearStatementsInput): Map<string, MemberStatement> {
  const byId = new Map(members.map((m) => [m.id, m]));
  const range = getFinancialYearRange(yearLabel);
  const inYear = (ms: number | null | undefined): ms is number =>
    !!range && isValidDate(ms) && ms >= range.start && ms < range.end;

  const cache = new Map<string, MemberStatement>();
  const inProgress = new Set<string>();

  const compute = (member: DuesMember): MemberStatement => {
    const cached = cache.get(member.id);
    if (cached) return cached;
    inProgress.add(member.id);

    let transferIn: BuildStatementInput["transferIn"];
    const seller = member.previousMemberId
      ? byId.get(member.previousMemberId)
      : undefined;
    if (seller && inYear(member.joinDate)) {
      const carry = member.transferBalance === "carry";
      let amount = 0;
      if (carry && !inProgress.has(seller.id)) {
        amount = compute(seller).transferredOut?.balanceAtTransfer ?? 0;
      }
      const sellerOut =
        carry && !inProgress.has(seller.id)
          ? compute(seller).transferredOut
          : undefined;
      transferIn = {
        date: startOfDay(member.joinDate),
        fromMemberId: seller.id,
        fromName: seller.name,
        carry,
        amount,
        interestPosition: sellerOut?.interestPosition,
      };
    }

    let transferOut: BuildStatementInput["transferOut"];
    if (inYear(member.exitDate)) {
      const buyer = member.nextMemberId
        ? byId.get(member.nextMemberId)
        : undefined;
      transferOut = {
        date: startOfDay(member.exitDate),
        toMemberId: buyer?.id,
        toName: buyer?.name,
        carry: buyer?.transferBalance === "carry",
      };
    }

    const headAmounts: Record<string, { amount: number; source: ChargeSource }> =
      {};
    demands.forEach((head) => {
      headAmounts[head.id] = resolveMemberHeadAmount(head, member, byId);
    });

    const statement = buildMemberStatement({
      member,
      yearLabel,
      demands,
      headAmounts,
      dues: memberDues[member.id],
      legacyOpening: legacyOpeningByName[member.name],
      transactions,
      transferIn,
      transferOut,
      interest,
      now,
    });
    inProgress.delete(member.id);
    cache.set(member.id, statement);
    return statement;
  };

  members.forEach(compute);
  return cache;
}

export interface MembersCarriedForward {
  /** Member id → what the year starts with. Unpaid interest is kept apart so that it never earns interest. */
  dues: Record<string, { openingDue: number; openingInterest: number | null; openingParts?: DuesPart[] }>;
  count: number;
  arrears: number;
  advance: number;
  /** Interest inside the arrears. */
  interest: number;
}

/** What each member closed last year with, as this year's opening balances. `demands`: last year's charges, for what is owed. */
export function membersCarriedForward(
  members: DuesMember[],
  yearLabel: string | undefined,
  lastYear: Map<string, MemberStatement>,
  demands: DemandHead[] = [],
): MembersCarriedForward {
  const lots = unpaidLots(lastYear.values(), true);
  const out: MembersCarriedForward = { dues: {}, count: 0, arrears: 0, advance: 0, interest: 0 };
  members.forEach((m) => {
    const closing = lastYear.get(m.id)?.closingDue ?? 0;
    if (!isMemberActiveInYear(m, yearLabel) && closing === 0) return;
    const interest = lastYear.get(m.id)?.closingInterestDue ?? 0;
    const statement = lastYear.get(m.id);
    const parts = openingParts(demands.length && statement ? partsOf(lots.get(statement), demands) : null, closing);
    out.dues[m.id] = { openingDue: closing, openingInterest: interest > 0 ? interest : null, ...(parts.length ? { openingParts: parts } : {}) };
    out.interest += interest;
    out.count++;
    if (closing > 0) out.arrears += closing;
    else out.advance -= closing;
  });
  return out;
}

/** Members whose dues last year's list can have: not someone who bought a flat during this year. */
export function membersOnFirstDay<T extends DuesMember>(members: T[], yearLabel?: string): T[] {
  const start = getFinancialYearRange(yearLabel)?.start;
  return members.filter(
    (m) =>
      isMemberActiveInYear(m, yearLabel) &&
      !(m.previousMemberId && start !== undefined && isValidDate(m.joinDate) && m.joinDate > start),
  );
}

/** Should this member appear in the year's dues summary? */
export function isStatementRelevant(
  statement: MemberStatement,
  yearLabel?: string,
): boolean {
  return (
    isMemberActiveInYear(statement.member, yearLabel) ||
    statement.openingDue !== 0 ||
    statement.closingDue !== 0 ||
    statement.rows.length > 0
  );
}

// ---------------------------------------------------------------------------
// Flat-wise statements
// ---------------------------------------------------------------------------

/** "ownership": the flat changed hands (no amount; replaces the pair of transfer rows). */
export type FlatRowKind = StatementRowKind | "ownership";

export interface FlatStatementRow extends Omit<StatementRow, "kind"> {
  kind: FlatRowKind;
  /** Owner the entry belongs to. */
  memberId: string;
  memberName: string;
}

export interface FlatCharge {
  headId: string;
  name: string;
  demand: number;
}

export interface FlatStatement {
  key: string;
  /** "A - 101" (or the member's name when the flat is not filled in). */
  location: string;
  /** Owners in this financial year, earlier owner first. */
  owners: MemberStatement[];
  openingDue: number;
  rows: FlatStatementRow[];
  /** Demand of the year by purpose, all owners together. */
  charges: FlatCharge[];
  demandTotal: number;
  paymentTotal: number;
  reversalTotal: number;
  netPaid: number;
  writtenOff: number;
  /** Balance moved by a transfer to/from a different flat record (normally 0). */
  transferNet: number;
  debitTotal: number;
  creditTotal: number;
  /** Sum of the owners' closing balances (+ due, - advance). */
  closingDue: number;
  dueAsOfToday: number;
  /** As in MemberStatement, for the flat as a whole. */
  closingPaidUpTo?: number;
  todayPaidUpTo?: number;
  hasUpcomingDemand: boolean;
  /**
   * Two members are charged the same demand for the same period (e.g. a
   * duplicate member record, or a sale entered without "Transfer Flat").
   */
  doubleCharged: boolean;
  otherEntries: Array<{ memberName: string; transaction: DuesTransaction }>;
}

const FLAT_KIND_ORDER: Record<FlatRowKind, number> = {
  ...KIND_ORDER,
  ownership: -1,
};

/** "Ranjana S.Patil → Suresh Joshi" */
export function flatOwnersLabel(flat: FlatStatement): string {
  return flat.owners.map((o) => o.member.name).join(" → ");
}

/**
 * One statement per flat: the statements of everyone who owned the flat in
 * the year, merged by date with one running balance. The member statements
 * stay the official record (membership ends on the date of sale); this is
 * a view of the flat as a whole.
 *
 * When both owners are in the flat, the pair of transfer rows (seller hands
 * over / buyer takes over) is replaced by one "ownership" row without an
 * amount, because inside the flat the carried balance simply continues.
 * The flat's closing balance is always the sum of its owners' closing
 * balances.
 *
 * `statements` should be in flat order (see orderMembersByFlat).
 */
export function buildFlatStatements(
  statements: MemberStatement[],
  now: number = Date.now(),
): FlatStatement[] {
  const groups = new Map<string, MemberStatement[]>();
  statements.forEach((st) => {
    const key = flatKeyOf(st.member);
    const list = groups.get(key);
    if (list) list.push(st);
    else groups.set(key, [st]);
  });

  return Array.from(groups, ([key, owners]) => {
    const ownerIds = new Set(owners.map((o) => o.member.id));
    const byId = new Map(owners.map((o) => [o.member.id, o]));

    type Sortable = { row: FlatStatementRow; owner: number; index: number };
    const items: Sortable[] = [];
    owners.forEach((owner, ownerIndex) => {
      const { member } = owner;
      owner.rows.forEach((row, index) => {
        const base = {
          ...row,
          memberId: member.id,
          memberName: member.name,
        };

        if (row.kind === "transfer-in") {
          const sellerId = owner.transferredIn?.fromMemberId;
          const seller = sellerId ? byId.get(sellerId) : undefined;
          if (seller) {
            const carried = owner.transferredIn?.carry
              ? owner.transferredIn.amount
              : 0;
            const sellerBalance =
              seller.transferredOut?.balanceAtTransfer ?? 0;
            let note = "";
            if (owner.transferredIn?.carry) {
              note =
                balanceStatus(carried) === "nil"
                  ? " – nothing to carry over"
                  : ` – ${formatDueBalance(carried)} carried to the new owner`;
            } else if (balanceStatus(sellerBalance) !== "nil") {
              note = ` – ${formatDueBalance(sellerBalance)} to be settled by ${seller.member.name}`;
            }
            items.push({
              row: {
                ...base,
                key: `ownership-${member.id}`,
                kind: "ownership",
                particulars: `Flat transferred from ${seller.member.name} to ${member.name}${note}`,
                memberName: `${seller.member.name} → ${member.name}`,
                debit: 0,
                credit: 0,
              },
              owner: ownerIndex,
              index,
            });
            return;
          }
        }

        if (row.kind === "transfer-out") {
          const buyerId = owner.transferredOut?.toMemberId;
          const buyer = buyerId ? byId.get(buyerId) : undefined;
          // Shown once, as the buyer's ownership row.
          if (
            buyer &&
            ownerIds.has(buyer.member.id) &&
            buyer.transferredIn?.fromMemberId === member.id
          ) {
            return;
          }
        }

        items.push({ row: base, owner: ownerIndex, index });
      });
    });

    items.sort((a, b) => {
      const da = a.row.date ?? Number.NEGATIVE_INFINITY;
      const dbb = b.row.date ?? Number.NEGATIVE_INFINITY;
      if (da !== dbb) return da - dbb;
      const ka = FLAT_KIND_ORDER[a.row.kind];
      const kb = FLAT_KIND_ORDER[b.row.kind];
      if (ka !== kb) return ka - kb;
      if (a.owner !== b.owner) return a.owner - b.owner;
      return a.index - b.index;
    });

    const openingDue = round2(owners.reduce((sum, o) => sum + o.openingDue, 0));
    let balance = openingDue;
    let dueAsOfToday = openingDue;
    let hasUpcomingDemand = false;
    let demandTotal = 0;
    let paymentTotal = 0;
    let reversalTotal = 0;
    let transferNet = 0;
    let debitTotal = 0;
    let creditTotal = 0;

    const entries = items.map(({ row }) => {
      balance = round2(balance + row.debit - row.credit);
      if (row.upcoming) {
        if (row.kind === "demand") hasUpcomingDemand = true;
      } else {
        dueAsOfToday = round2(dueAsOfToday + row.debit - row.credit);
      }
      if (row.kind === "demand") demandTotal += row.debit;
      if (row.kind === "payment") paymentTotal += row.credit;
      if (row.kind === "reversal" || row.kind === "refund")
        reversalTotal += row.debit;
      if (row.kind === "transfer-in" || row.kind === "transfer-out")
        transferNet += row.debit - row.credit;
      debitTotal += row.debit;
      creditTotal += row.credit;
      return { ...row, balance };
    });
    const { rows, closingPaidUpTo, todayPaidUpTo } = markPaidUpTo(
      entries,
      owners.flatMap((o) => o.charges),
      { closingDue: balance, dueAsOfToday, now },
    );

    const charges: FlatCharge[] = [];
    owners.forEach((o) =>
      o.charges.forEach((c) => {
        const existing = charges.find((x) => x.headId === c.headId);
        if (existing) existing.demand = round2(existing.demand + c.demand);
        else charges.push({ headId: c.headId, name: c.name, demand: c.demand });
      }),
    );

    const charged = new Map<string, string>();
    let doubleCharged = false;
    owners.forEach((o) =>
      o.rows.forEach((r) => {
        if (r.kind !== "demand" || !r.headId || r.headId === INTEREST_HEAD_ID) return;
        const slot = `${r.headId}|${r.date ?? ""}`;
        const by = charged.get(slot);
        if (by && by !== o.member.id) doubleCharged = true;
        charged.set(slot, o.member.id);
      }),
    );

    const first = owners[0].member;
    return {
      key,
      location: formatMemberLocation(first) || first.name,
      owners,
      openingDue,
      rows,
      charges,
      demandTotal: round2(demandTotal),
      paymentTotal: round2(paymentTotal),
      reversalTotal: round2(reversalTotal),
      netPaid: round2(paymentTotal - reversalTotal),
      writtenOff: round2(owners.reduce((sum, o) => sum + o.writtenOff, 0)),
      transferNet: round2(transferNet),
      debitTotal: round2(debitTotal),
      creditTotal: round2(creditTotal),
      closingDue: balance,
      dueAsOfToday,
      closingPaidUpTo,
      todayPaidUpTo,
      hasUpcomingDemand,
      doubleCharged,
      otherEntries: owners.flatMap((o) =>
        o.otherEntries.map((transaction) => ({
          memberName: o.member.name,
          transaction,
        })),
      ),
    };
  });
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

export type BalanceStatus = "due" | "advance" | "nil";

export function balanceStatus(balance: number): BalanceStatus {
  if (balance > 0.004) return "due";
  if (balance < -0.004) return "advance";
  return "nil";
}

/** "Paid up to Apr 2026" */
export const paidUpToLabel = (month: number) =>
  `Paid up to ${monthYear(new Date(month))}`;

/**
 * "₹140.00 Advance", "₹500.00 Due", "Nil"; with `paidUpTo` (the balance is
 * only for months still to come) "₹2,200.00 (paid up to Apr 2026)".
 */
export function formatDueBalance(balance: number, paidUpTo?: number): string {
  const status = balanceStatus(balance);
  if (status === "nil") return "Nil";
  if (status === "due" && paidUpTo !== undefined) {
    return `${formatMoney(balance)} (paid up to ${monthYear(new Date(paidUpTo))})`;
  }
  return `${formatMoney(Math.abs(balance))} ${
    status === "due" ? "Due" : "Advance"
  }`;
}

/** "Due", "Advance", "Nil" or "Paid up to Apr 2026". */
export function balanceStatusLabel(balance: number, paidUpTo?: number): string {
  const status = balanceStatus(balance);
  if (status === "due" && paidUpTo !== undefined) return paidUpToLabel(paidUpTo);
  return status === "due" ? "Due" : status === "advance" ? "Advance" : "Nil";
}

/**
 * Firebase RTDB keys cannot contain . # $ [ ] /  — person names such as
 * "Ranjana S.Patil" must be encoded before being used as a key.
 */
export function encodeDbKey(name: string): string {
  return name.replace(
    /[%.#$[\]/]/g,
    (ch) =>
      `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`,
  );
}

export function decodeDbKey(key: string): string {
  return key.replace(/%(25|2E|23|24|5B|5D|2F)/g, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );
}
