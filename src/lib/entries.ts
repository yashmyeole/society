import { formatMoney } from "@/lib/format";

/** The parts of an entry the shared helpers need. */
export interface EntryLike {
  transactionType?: "income" | "expense";
  type?: "debit" | "credit";
  amount?: number;
  receiptNumber?: string;
  memberName?: string;
  incomeType?: string;
  expenseType?: string;
  reason?: string;
  cancelled?: { at: number; reason?: string; by?: string } | null;
}

/** One line for the activity log, e.g. "Receipt 12 ₹500.00 – A. Patil". */
export function describeEntry(t: EntryLike): string {
  const amount = formatMoney(Number(t.amount) || 0);
  if (t.transactionType === "expense") {
    return `Expense ${amount} – ${t.expenseType || "Expense"}${t.reason ? ` (${t.reason})` : ""}`;
  }
  const what = t.type === "debit" ? "Reversal" : "Receipt";
  return `${what}${t.receiptNumber ? ` ${t.receiptNumber}` : ""} ${amount} – ${t.memberName || t.incomeType || "Income"}${
    t.incomeType && t.memberName !== t.incomeType ? ` (${t.incomeType})` : ""
  }`;
}

/** Cancelled receipts keep their number but count for nothing. */
export const isCancelled = (t: EntryLike) => !!t.cancelled;

/** Entries that count in balances, dues and reports. */
export function activeEntries<T extends EntryLike>(list: T[]): T[] {
  return list.filter((t) => !t.cancelled);
}
