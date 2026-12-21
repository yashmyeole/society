/**
 * Income in bulk (Add income → "Several months at once" and/or "Several
 * members at once"): one entry per month and member, dated the same day of
 * each month, with receipt numbers that follow on from the first and the
 * same or a different amount for each. Every entry can be changed before
 * it is saved.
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
}

export type EntryEdit = { receiptNumber?: string; amount?: string; chequeNumber?: string };

export interface EntryPlanInput {
  /** The months: one entry each (per member). */
  months: string[];
  /** Several members: one entry each (per month), in this order; [""] for one. */
  memberIds: string[];
  /** dd/mm/yyyy: its day is used in every month. */
  date: string;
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
      const row: EntryRow = {
        key,
        month,
        memberId,
        date: dayInMonth(month, day),
        receiptNumber: edit.receiptNumber ?? receiptNumberAfter(input.receiptNumber, index),
        amount: input.sameAmount ? input.amount : (edit.amount ?? input.amount),
        chequeNumber: edit.chequeNumber ?? input.chequeNumber,
      };
      index++;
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
 * receipt number used already this year (`isUsed`) or twice here.
 */
export function rowProblems(
  rows: EntryRow[],
  isUsed: (receiptNumber: string) => boolean,
  options: { needCheque?: boolean } = {},
): Record<string, string> {
  const problems: Record<string, string> = {};
  const seen = new Map<string, number>();
  rows.forEach((r) => {
    const key = r.receiptNumber.trim().toLowerCase();
    if (key) seen.set(key, (seen.get(key) || 0) + 1);
  });
  rows.forEach((r) => {
    const amount = rowAmount(r);
    const key = r.receiptNumber.trim().toLowerCase();
    if (!(amount > 0)) problems[r.key] = "Enter the amount.";
    else if (!key) problems[r.key] = "Enter the receipt no.";
    else if ((seen.get(key) || 0) > 1) problems[r.key] = `Receipt no. ${r.receiptNumber.trim()} is used twice here.`;
    else if (isUsed(r.receiptNumber)) problems[r.key] = `Receipt no. ${r.receiptNumber.trim()} is already used this year.`;
    else if (options.needCheque && !r.chequeNumber.trim()) problems[r.key] = "Enter the cheque no.";
  });
  return problems;
}
