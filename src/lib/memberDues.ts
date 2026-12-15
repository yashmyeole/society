/**
 * Member maintenance dues: Demand (what the society charges) vs Actual (what
 * the member paid).
 *
 * Sign convention used everywhere in this module (member account, as seen by
 * the society):
 *   balance > 0  -> DUE      (member owes the society / arrears)
 *   balance < 0  -> ADVANCE  (member paid more than demanded / credit)
 *   balance = 0  -> NIL
 *
 * Storage (Firebase Realtime Database):
 *   financialYears/{yearId}/maintenance           -> MaintenanceSettings
 *   financialYears/{yearId}/memberDues/{memberId} -> MemberDuesRecord
 *   members/{memberId}.joinDate / exitDate / previousMemberId /
 *     nextMemberId / transferBalance              -> flat transfers
 *
 * Flat transfer: the seller keeps their member record (exitDate = transfer
 * date) and the buyer gets a new record for the same flat (joinDate = the
 * same date). A month belongs to whoever is the member on the 1st of that
 * month, so the seller is charged up to the transfer month and the buyer from
 * the next month (a transfer dated the 1st gives that month to the buyer).
 *
 * Legacy: personOpeningBalances/{societyId}/{yearId}/{personName} held a
 * per-name opening balance with the OPPOSITE sign (positive = owed to the
 * member). It is only read as a fallback for members that have no
 * memberDues.openingDue yet.
 */

export type BillingCycle = "monthly" | "quarterly" | "half-yearly" | "yearly";

/** What happens to the seller's balance when a flat is transferred. */
export type TransferBalanceMode = "settle" | "carry";

export interface MaintenanceSettings {
  /** Default maintenance per flat, per month (₹). */
  monthlyCharge: number;
  billingCycle: BillingCycle;
}

export interface MemberDuesRecord {
  /** Opening balance for the year: + arrears (member owes), - advance. */
  openingDue?: number | null;
  /** Per-member monthly charge. Empty = use the year's default. */
  monthlyCharge?: number | null;
}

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
  chequeNumber?: string;
  yearId?: string;
  societyId?: string;
}

export type StatementRowKind =
  | "transfer-in"
  | "demand"
  | "payment"
  | "reversal"
  | "refund"
  | "transfer-out";

export interface StatementRow {
  key: string;
  /** null when the financial year label could not be parsed. */
  date: number | null;
  particulars: string;
  receiptNumber?: string;
  kind: StatementRowKind;
  /** Increases the member's due (demand, reversal, refund of advance). */
  debit: number;
  /** Reduces the member's due (payment received). */
  credit: number;
  /** Running balance after this row (+ due, - advance). */
  balance: number;
  /** Dated after today (demand for a period that has not started yet). */
  upcoming: boolean;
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
}

export interface MemberStatement {
  member: DuesMember;
  monthlyCharge: number;
  chargeIsOverride: boolean;
  openingDue: number;
  openingIsLegacy: boolean;
  rows: StatementRow[];
  /** Maintenance demand for the year (only this member's months). */
  demandTotal: number;
  /** Payments received. */
  paymentTotal: number;
  /** Reversed receipts (bounced cheques etc.) and advances refunded. */
  reversalTotal: number;
  /** Payments net of reversals and refunds. */
  netPaid: number;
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
  hasUpcomingDemand: boolean;
  transferredIn?: TransferInInfo;
  transferredOut?: TransferOutInfo;
  /** Receipts/payments for this member that are not part of maintenance. */
  otherEntries: DuesTransaction[];
}

export const BILLING_CYCLE_OPTIONS: Array<{
  value: BillingCycle;
  label: string;
  months: number;
}> = [
  { value: "monthly", label: "Monthly", months: 1 },
  { value: "quarterly", label: "Quarterly", months: 3 },
  { value: "half-yearly", label: "Half-yearly", months: 6 },
  { value: "yearly", label: "Yearly", months: 12 },
];

export const DEFAULT_MAINTENANCE_SETTINGS: MaintenanceSettings = {
  monthlyCharge: 0,
  billingCycle: "monthly",
};

/**
 * Income heads that are adjusted against the maintenance demand.
 * "Member Contribution" (without A/C) is included because the Add Income
 * form used to reset to that value, so older receipts may carry it.
 * Receipts with no income head pre-date income heads, when every income
 * entry was a member contribution.
 */
export const MAINTENANCE_INCOME_TYPES = [
  "Member Contribution A/C",
  "Member Contribution",
  "Advance A/C",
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
// before reversals/refunds and payments.
const KIND_ORDER: Record<StatementRowKind, number> = {
  "transfer-in": -1,
  demand: 0,
  reversal: 1,
  refund: 1,
  payment: 2,
  "transfer-out": 3,
};

const round2 = (n: number) => Math.round(n * 100) / 100;

export const monthYear = (d: Date) =>
  `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;

const normaliseName = (name?: string) =>
  (name || "").trim().replace(/\s+/g, " ").toLowerCase();

const isValidDate = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

export function startOfDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function cycleMonths(cycle: BillingCycle): number {
  return BILLING_CYCLE_OPTIONS.find((c) => c.value === cycle)?.months ?? 1;
}

export function normaliseSettings(raw: unknown): MaintenanceSettings {
  const value = (raw || {}) as Partial<MaintenanceSettings>;
  const monthlyCharge = Number(value.monthlyCharge);
  const billingCycle = BILLING_CYCLE_OPTIONS.some(
    (c) => c.value === value.billingCycle,
  )
    ? (value.billingCycle as BillingCycle)
    : DEFAULT_MAINTENANCE_SETTINGS.billingCycle;
  return {
    monthlyCharge:
      Number.isFinite(monthlyCharge) && monthlyCharge > 0 ? monthlyCharge : 0,
    billingCycle,
  };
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
  if (isValidDate(member.joinDate) && monthStart < startOfDay(member.joinDate))
    return false;
  if (isValidDate(member.exitDate) && monthStart >= startOfDay(member.exitDate))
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

const flatKey = (m: DuesMember) => {
  const key = `${(m.wing || "").trim()}|${(m.flatNumber || "").trim()}`;
  return key === "|" ? `id:${m.id}` : key.toLowerCase();
};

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
// Demand
// ---------------------------------------------------------------------------

export interface DemandEntry {
  date: number | null;
  particulars: string;
  amount: number;
}

/**
 * One demand per billing period of the financial year. When a member joins
 * or leaves mid-period only their months are charged ("part period").
 */
export function buildDemandSchedule(
  yearLabel: string | undefined,
  monthlyCharge: number,
  billingCycle: BillingCycle,
  member?: DuesMember,
): DemandEntry[] {
  if (!(monthlyCharge > 0)) return [];

  const start = getFinancialYearStart(yearLabel);
  if (!start) {
    return [
      {
        date: null,
        particulars: "Maintenance demand for the year",
        amount: round2(monthlyCharge * 12),
      },
    ];
  }

  const months = cycleMonths(billingCycle);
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
    entries.push({
      date: first.getTime(),
      particulars: `Maintenance – ${period}${
        charged.length < months ? " (part period)" : ""
      }`,
      amount: round2(monthlyCharge * charged.length),
    });
  }
  return entries;
}

// ---------------------------------------------------------------------------
// Matching transactions to members
// ---------------------------------------------------------------------------

export function isMaintenanceReceipt(t: DuesTransaction): boolean {
  if (t.transactionType !== "income") return false;
  if (!t.incomeType) return true;
  return MAINTENANCE_INCOME_TYPES.includes(t.incomeType);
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

function describePayment(t: DuesTransaction): string {
  const method = (t.paymentMethod || "").toUpperCase();
  const cheque =
    t.paymentMethod === "cheque" && t.chequeNumber
      ? ` – Chq ${t.chequeNumber}`
      : "";
  const head =
    t.incomeType && t.incomeType !== "Member Contribution A/C"
      ? ` (${t.incomeType})`
      : "";
  return `Received${method ? ` by ${method}` : ""}${cheque}${head}`;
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

export function resolveMonthlyCharge(
  settings: MaintenanceSettings,
  dues?: MemberDuesRecord | null,
): { monthlyCharge: number; isOverride: boolean } {
  const override = dues?.monthlyCharge;
  if (
    typeof override === "number" &&
    Number.isFinite(override) &&
    override >= 0
  ) {
    return { monthlyCharge: override, isOverride: true };
  }
  return { monthlyCharge: settings.monthlyCharge, isOverride: false };
}

export interface BuildStatementInput {
  member: DuesMember;
  yearLabel?: string;
  settings: MaintenanceSettings;
  dues?: MemberDuesRecord | null;
  /** Legacy personOpeningBalances value (positive = owed TO member). */
  legacyOpening?: number | null;
  /** Transactions of this financial year only. */
  transactions: DuesTransaction[];
  /** Buyer side of a transfer that happened in this financial year. */
  transferIn?: Omit<TransferInInfo, "fromMemberId"> & { fromMemberId?: string };
  /** Seller side of a transfer that happened in this financial year. */
  transferOut?: Omit<TransferOutInfo, "balanceAtTransfer">;
  now?: number;
}

type Draft = Omit<StatementRow, "balance" | "upcoming">;

export function buildMemberStatement({
  member,
  yearLabel,
  settings,
  dues,
  legacyOpening,
  transactions,
  transferIn,
  transferOut,
  now = Date.now(),
}: BuildStatementInput): MemberStatement {
  const { openingDue, isLegacy } = resolveOpeningDue(dues, legacyOpening);
  const { monthlyCharge, isOverride } = resolveMonthlyCharge(settings, dues);

  const drafts: Draft[] = [];
  const otherEntries: DuesTransaction[] = [];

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

  buildDemandSchedule(
    yearLabel,
    monthlyCharge,
    settings.billingCycle,
    member,
  ).forEach((entry, index) => {
    drafts.push({
      key: `demand-${index}`,
      date: entry.date,
      particulars: entry.particulars,
      kind: "demand",
      debit: entry.amount,
      credit: 0,
    });
  });

  transactions.forEach((t) => {
    const amount = Number(t.amount) || 0;
    if (isIncomeFromMember(t, member)) {
      if (!isMaintenanceReceipt(t)) {
        otherEntries.push(t);
        return;
      }
      if (t.type === "debit") {
        drafts.push({
          key: t.id,
          date: t.date,
          particulars: `Reversal / debit entry${
            t.incomeType ? ` (${t.incomeType})` : ""
          }`,
          receiptNumber: t.receiptNumber,
          kind: "reversal",
          debit: amount,
          credit: 0,
        });
      } else {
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

  // Undated (annual) demand first, then by date and KIND_ORDER.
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
  let transferNet = 0;
  let debitTotal = 0;
  let creditTotal = 0;
  let transferredOut: TransferOutInfo | undefined;

  const rows: StatementRow[] = drafts.map((draft) => {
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
    if (row.kind === "reversal" || row.kind === "refund")
      reversalTotal += row.debit;
    if (row.kind === "transfer-in" || row.kind === "transfer-out")
      transferNet += row.debit - row.credit;
    debitTotal += row.debit;
    creditTotal += row.credit;

    return { ...row, balance, upcoming };
  });

  return {
    member,
    monthlyCharge,
    chargeIsOverride: isOverride,
    openingDue,
    openingIsLegacy: isLegacy,
    rows,
    demandTotal: round2(demandTotal),
    paymentTotal: round2(paymentTotal),
    reversalTotal: round2(reversalTotal),
    netPaid: round2(paymentTotal - reversalTotal),
    transferNet: round2(transferNet),
    debitTotal: round2(debitTotal),
    creditTotal: round2(creditTotal),
    closingDue: balance,
    dueAsOfToday,
    hasUpcomingDemand,
    transferredIn: transferIn
      ? {
          ...transferIn,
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
  settings: MaintenanceSettings;
  memberDues?: Record<string, MemberDuesRecord | undefined>;
  /** Legacy personOpeningBalances for this year, keyed by person name. */
  legacyOpeningByName?: Record<string, number | undefined>;
  /** Transactions of this financial year only. */
  transactions: DuesTransaction[];
  now?: number;
}

/**
 * Statements for every member of the society for one financial year,
 * including the seller -> buyer link for flats transferred during the year.
 */
export function buildYearStatements({
  members,
  yearLabel,
  settings,
  memberDues = {},
  legacyOpeningByName = {},
  transactions,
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
      transferIn = {
        date: startOfDay(member.joinDate),
        fromMemberId: seller.id,
        fromName: seller.name,
        carry,
        amount,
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

    const statement = buildMemberStatement({
      member,
      yearLabel,
      settings,
      dues: memberDues[member.id],
      legacyOpening: legacyOpeningByName[member.name],
      transactions,
      transferIn,
      transferOut,
      now,
    });
    inProgress.delete(member.id);
    cache.set(member.id, statement);
    return statement;
  };

  members.forEach(compute);
  return cache;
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
// Formatting
// ---------------------------------------------------------------------------

export type BalanceStatus = "due" | "advance" | "nil";

export function balanceStatus(balance: number): BalanceStatus {
  if (balance > 0.004) return "due";
  if (balance < -0.004) return "advance";
  return "nil";
}

/** "₹140.00 Advance", "₹500.00 Due", "Nil". */
export function formatDueBalance(balance: number): string {
  const status = balanceStatus(balance);
  if (status === "nil") return "Nil";
  return `₹${Math.abs(balance).toFixed(2)} ${
    status === "due" ? "Due" : "Advance"
  }`;
}

export function balanceStatusLabel(balance: number): string {
  const status = balanceStatus(balance);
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
