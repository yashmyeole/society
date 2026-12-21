/**
 * Income for several months in one go (Add income → "Several months"):
 * one entry per month, dated the same day of each month, with receipt
 * numbers that follow on from the first and the same or a different
 * amount for each month. Every month can be changed before it is saved.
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

export interface MonthRow {
  month: string;
  /** dd/mm/yyyy */
  date: string;
  receiptNumber: string;
  amount: string;
}

export interface MonthPlanInput {
  months: string[];
  /** dd/mm/yyyy: its day is used in every month. */
  date: string;
  /** The first month's receipt number; the others follow on. */
  receiptNumber: string;
  /** The amount for every month, and where "different" starts from. */
  amount: string;
  sameAmount: boolean;
  /** Months changed by hand. */
  edits: Record<string, { receiptNumber?: string; amount?: string }>;
}

/** One row per month, with what was changed by hand. */
export function planMonths(input: MonthPlanInput): MonthRow[] {
  const parsed = parseDDMMYYYY(input.date);
  const day = parsed ? new Date(parsed).getDate() : 1;
  return input.months.map((month, i) => {
    const edit = input.edits[month] || {};
    return {
      month,
      date: dayInMonth(month, day),
      receiptNumber: edit.receiptNumber ?? receiptNumberAfter(input.receiptNumber, i),
      amount: input.sameAmount ? input.amount : (edit.amount ?? input.amount),
    };
  });
}

export const rowAmount = (row: MonthRow) => {
  const n = parseFloat(row.amount);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
};

/**
 * What is wrong with each month, by month ("" months are fine):
 * an amount, a receipt number missing, a number used already this year
 * (`isUsed`) or twice among the months.
 */
export function rowProblems(rows: MonthRow[], isUsed: (receiptNumber: string) => boolean): Record<string, string> {
  const problems: Record<string, string> = {};
  const seen = new Map<string, number>();
  rows.forEach((r) => {
    const key = r.receiptNumber.trim().toLowerCase();
    if (key) seen.set(key, (seen.get(key) || 0) + 1);
  });
  rows.forEach((r) => {
    const amount = rowAmount(r);
    const key = r.receiptNumber.trim().toLowerCase();
    if (!(amount > 0)) problems[r.month] = "Enter the amount.";
    else if (!key) problems[r.month] = "Enter the receipt no.";
    else if ((seen.get(key) || 0) > 1) problems[r.month] = `Receipt no. ${r.receiptNumber.trim()} is used twice here.`;
    else if (isUsed(r.receiptNumber)) problems[r.month] = `Receipt no. ${r.receiptNumber.trim()} is already used this year.`;
  });
  return problems;
}
