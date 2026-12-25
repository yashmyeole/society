/**
 * Bank books and the cash book: the entries of an account with the balance
 * after each. Used by the Cash & bank page and by the full year-end report,
 * so both show the same books.
 */
import { type BankAccount, bankIdOf } from "@/lib/banks";
import { type CashEntry, cashEffect } from "@/lib/cash";
import { paidFor } from "@/lib/entries";
import { DUES_INCOME_TYPES } from "@/lib/memberDues";

export interface BookEntry extends CashEntry {
  id: string;
  date: number;
  receiptNumber?: string;
  chequeNumber?: string;
  memberName?: string;
  reason?: string;
  incomeType?: string;
  expenseType?: string;
  payee?: string | null;
}

/** The bank book of one account, or the cash book, for a period. */
export interface Book {
  entries: BookEntry[];
  opening: number;
  income: number;
  expense: number;
  closing: number;
  /** Balance after each entry. */
  balances: number[];
}

/** To the paisa (and never "-0"). */
const round2 = (n: number) => Math.round(n * 100) / 100 || 0;

/** Money going out: an expense, or a reversed receipt (e.g. a bounced cheque). */
export const isMoneyOut = (t: Pick<CashEntry, "transactionType" | "type">) =>
  t.transactionType === "expense" || t.type === "debit";

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * What a book shows for an entry. A payment: its head, then who was paid and
 * what was typed about it ("Salary – Watchman, March"). A receipt: who paid,
 * the head when it isn't the member's ordinary contribution, and its notes
 * ("Asha Demo – Entrance Fee").
 */
export function entryDetails(t: BookEntry): string {
  if (t.transactionType === "income") {
    const name = (t.memberName || "").trim();
    const head = (t.incomeType || "").trim();
    const named = head && !sameText(head, name) && !DUES_INCOME_TYPES.some((d) => sameText(d, head));
    // A reversal's notes say why; that is in its receipt.
    const notes = t.type === "debit" ? " (receipt reversed)" : (t.reason || "").trim() ? ` (${(t.reason || "").trim()})` : "";
    return `${[name, named ? head : ""].filter(Boolean).join(" – ")}${notes}`;
  }
  const head = (t.expenseType || "").trim();
  const notes = paidFor(t);
  // Notes that already begin with the head ("Salary of March") say it all.
  if (!head || !notes) return head || notes;
  return notes.toLowerCase().startsWith(head.toLowerCase()) ? notes : `${head} – ${notes}`;
}

/**
 * The number of an entry's paper: a receipt's as it is, a payment voucher's
 * marked as one ("Vr. 12"), as the two are series of their own.
 */
export function entryNumber(t: Pick<BookEntry, "transactionType" | "receiptNumber">): string {
  const number = String(t.receiptNumber ?? "").trim();
  return number && t.transactionType === "expense" && !/^v/i.test(number) ? `Vr. ${number}` : number;
}

const dayOf = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);

/**
 * In date order, and within a day money received first: a payment typed before
 * the cash it was made with would otherwise leave less than nothing in hand.
 */
const inBookOrder = <T extends BookEntry>(entries: T[]): T[] =>
  [...entries].sort((a, b) => dayOf(a.date) - dayOf(b.date) || Number(isMoneyOut(a)) - Number(isMoneyOut(b)));

export function bookOf(list: BookEntry[], opening: number): Book {
  const entries = inBookOrder(list);
  const book: Book = { entries, opening, income: 0, expense: 0, closing: opening, balances: [] };
  entries.forEach((t) => {
    const effect = cashEffect(t);
    if (isMoneyOut(t)) book.expense = round2(book.expense - effect);
    else book.income = round2(book.income + effect);
    book.closing = round2(book.closing + effect);
    book.balances.push(book.closing);
  });
  return book;
}

/** "2026-04" for a date; months sort in this form. */
export function monthKey(date: number): string {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** First day of a month ("2026-04" → 1 April 2026). */
export const monthStart = (key: string) => {
  const [year, month] = key.split("-").map(Number);
  return new Date(year, month - 1, 1).getTime();
};

/** Last day of a month ("2026-04" → 30 April 2026). */
export const monthEnd = (key: string) => {
  const [year, month] = key.split("-").map(Number);
  return new Date(year, month, 0).getTime();
};

export interface MonthBooks {
  /** "2026-04" */
  month: string;
  banks: Array<{ bank: BankAccount; book: Book }>;
  cash: Book;
}

/**
 * Every bank book and the cash book, month by month. Each month opens with
 * what the month before closed with. All months from `start` to `end` are
 * there, also those without entries, and any other month an entry is dated in.
 */
export function monthlyBooks({
  entries,
  banks,
  openings,
  cashOpening,
  start,
  end,
}: {
  /** In date order. */
  entries: BookEntry[];
  banks: BankAccount[];
  /** Opening balances of the year: bank account id → amount. */
  openings: Record<string, number>;
  cashOpening: number;
  start: number;
  end: number;
}): MonthBooks[] {
  const months = new Set(entries.map((t) => monthKey(t.date)));
  for (let d = new Date(start); d.getTime() <= end; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    months.add(monthKey(d.getTime()));
  }
  const bankBalance = new Map(banks.map((b) => [b.id, openings[b.id] || 0]));
  let cashBalance = cashOpening;
  return Array.from(months)
    .sort()
    .map((month) => {
      const inMonth = entries.filter((t) => monthKey(t.date) === month);
      const result: MonthBooks = {
        month,
        banks: banks.map((bank) => {
          const book = bookOf(inMonth.filter((t) => bankIdOf(t) === bank.id), bankBalance.get(bank.id) || 0);
          bankBalance.set(bank.id, book.closing);
          return { bank, book };
        }),
        cash: bookOf(inMonth.filter((t) => bankIdOf(t) === null), cashBalance),
      };
      cashBalance = result.cash.closing;
      return result;
    });
}
