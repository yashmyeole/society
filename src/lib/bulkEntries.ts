/**
 * Entries in bulk: Add income → "Several months at once" and/or "Several
 * members at once", and Add expense → "Several months at once" (one payee,
 * one head). One entry per month (and member), dated the same day of each
 * month, with receipt or voucher numbers that follow on from the first and
 * the same or a different amount for each. Every entry can be changed
 * before it is saved.
 */
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";

/** "2025-04" for a time in April 2025. */
export function monthKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** "Apr 2025". */
export function monthName(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleString("en-IN", { month: "short", year: "numeric" });
}

/** The months from `from` to `to` (both included) among `months`, in order. */
export function monthsFrom(from: string, to: string, months: string[]): string[] {
  const a = months.indexOf(from);
  const b = months.indexOf(to);
  if (a < 0 || b < 0 || b < a) return [];
  return months.slice(a, b + 1);
}

/** dd/mm/yyyy: day `day` of `month`, or its last day when the month is shorter. */
export function dayInMonth(month: string, day: number): string {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  return formatDate(new Date(y, m - 1, Math.min(Math.max(day, 1), last)));
}

/**
 * The receipt number `n` places after `first`, keeping its prefix and zeros
 * ("R-099", 2 → "R-101"). "" when `first` doesn't end in digits: that
 * month's number is then filled in by hand.
 */
export function receiptNumberAfter(first: string, n: number): string {
  const value = first.trim();
  if (n === 0) return value;
  const m = value.match(/^(.*?)(\d+)$/);
  if (!m) return "";
  const next = String(Number(m[2]) + n);
  return `${m[1]}${next.length < m[2].length ? next.padStart(m[2].length, "0") : next}`;
}

/** One entry to add: a month (and a member, when several are chosen). */
export interface EntryRow {
  /** "2025-04|memberId" */
  key: string;
  month: string;
  /** "" when no member or one member is chosen in the form itself. */
  memberId: string;
  /** dd/mm/yyyy */
  date: string;
  receiptNumber: string;
  amount: string;
  chequeNumber: string;
  /** Left out by hand (e.g. that month is already entered): not saved, not numbered. */
  skipped: boolean;
}

export type EntryEdit = { receiptNumber?: string; amount?: string; chequeNumber?: string; tds?: string; skip?: boolean };

export interface EntryPlanInput {
  /** The months: one entry each (per member). */
  months: string[];
  /** Several members: one entry each (per month), in this order; [""] for one. */
  memberIds: string[];
  /** dd/mm/yyyy: its day is used in every month. */
  date: string;
  /**
   * Paid together: every entry is dated `date` itself (the month it is for
   * goes in its notes), not the same day of its own month.
   */
  oneDate?: boolean;
  /** The first entry's receipt number; the others follow on. */
  receiptNumber: string;
  /** The amount for every entry, and where "different" starts from. */
  amount: string;
  sameAmount: boolean;
  /** The cheque no. for every entry (one member's cheque); "" for several members' own. */
  chequeNumber: string;
  /** Entries changed by hand, by key. */
  edits: Record<string, EntryEdit>;
}

export const entryKey = (month: string, memberId: string) => `${month}|${memberId}`;

/**
 * One row per month and member, month by month (receipts are written in
 * date order), members in the order given, with what was changed by hand.
 */
export function planEntries(input: EntryPlanInput): EntryRow[] {
  const parsed = parseDDMMYYYY(input.date);
  const day = parsed ? new Date(parsed).getDate() : 1;
  const memberIds = input.memberIds.length ? input.memberIds : [""];
  let index = 0;
  return input.months.flatMap((month) =>
    memberIds.map((memberId) => {
      const key = entryKey(month, memberId);
      const edit = input.edits[key] || {};
      const skipped = !!edit.skip;
      const row: EntryRow = {
        key,
        month,
        memberId,
        date: input.oneDate && parsed ? formatDate(new Date(parsed)) : dayInMonth(month, day),
        receiptNumber: skipped ? "" : (edit.receiptNumber ?? receiptNumberAfter(input.receiptNumber, index)),
        amount: input.sameAmount ? input.amount : (edit.amount ?? input.amount),
        chequeNumber: edit.chequeNumber ?? input.chequeNumber,
        skipped,
      };
      // A month left out takes no number: the next one follows on.
      if (!skipped) index++;
      return row;
    }),
  );
}

export const rowAmount = (row: Pick<EntryRow, "amount">) => {
  const n = parseFloat(row.amount);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
};

/**
 * What is wrong with each entry, by key (fine entries aren't listed): an
 * amount, a receipt number or (paid by cheque) a cheque number missing, a
 * receipt number used already (`usedIn`: "this year"; "" when it is free) or twice here.
 * Expenses: `numberLabel` "Voucher no.", and `needNumber` false (optional).
 */
export function rowProblems(
  rows: EntryRow[],
  usedIn: (receiptNumber: string) => string,
  options: { needCheque?: boolean; needNumber?: boolean; numberLabel?: string } = {},
): Record<string, string> {
  const label = options.numberLabel || "Receipt no.";
  const problems: Record<string, string> = {};
  const seen = new Map<string, number>();
  const kept = rows.filter((r) => !r.skipped);
  kept.forEach((r) => {
    const key = r.receiptNumber.trim().toLowerCase();
    if (key) seen.set(key, (seen.get(key) || 0) + 1);
  });
  kept.forEach((r) => {
    const amount = rowAmount(r);
    const key = r.receiptNumber.trim().toLowerCase();
    if (!(amount > 0)) problems[r.key] = "Enter the amount.";
    else if (!key && options.needNumber !== false) problems[r.key] = `Enter the ${label.toLowerCase()}`;
    else if (key && (seen.get(key) || 0) > 1) problems[r.key] = `${label} ${r.receiptNumber.trim()} is used twice here.`;
    else if (key && usedIn(r.receiptNumber)) problems[r.key] = `${label} ${r.receiptNumber.trim()} is already used ${usedIn(r.receiptNumber)}.`;
    else if (options.needCheque && !r.chequeNumber.trim()) problems[r.key] = "Enter the cheque no.";
  });
  return problems;
}

/** An entry already in the year, as far as `alreadyEntered` needs it. */
export interface YearEntry {
  id?: string;
  date: number;
  amount: number;
  transactionType?: string;
  expenseType?: string;
  vendorId?: string | null;
  cancelled?: unknown;
}

/**
 * Expenses already entered in `month` under `head` (to `vendorId`, when one
 * is chosen): a month's salary or bill entered twice is the likeliest
 * mistake when adding several months at once.
 */
export function alreadyEntered<T extends YearEntry>(
  entries: T[],
  month: string,
  head: string,
  vendorId?: string | null,
): T[] {
  return entries.filter(
    (t) =>
      t.transactionType === "expense" &&
      !t.cancelled &&
      t.expenseType === head &&
      (!vendorId || t.vendorId === vendorId) &&
      monthKey(t.date) === month,
  );
}

/** "Watchman salary – May 2025": the month each entry is for, added to its notes. */
export function notesForMonth(notes: string, month: string): string {
  const text = notes.trim();
  return text ? `${text} – ${monthName(month)}` : monthName(month);
}
