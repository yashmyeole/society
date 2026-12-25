/**
 * Bank reconciliation: why the bank column of the cash book and the bank
 * statement show different balances on a date.
 *
 * Every bank entry (cheque, UPI, bank transfer) reaches the bank on the day
 * it "clears". UPI and bank transfers clear the day they are entered unless
 * marked otherwise; cheques clear when the bank says so (clearedOn).
 *
 *   Balance as per cash book (bank)
 *   + cheques issued but not yet presented (money still in the bank)
 *   − cheques deposited but not yet credited (money not yet in the bank)
 *   = balance the bank statement should show.
 *
 * What the bank had before the day it was entered under is added the same
 * way. Whatever is left over is in the statement but not in the books (bank
 * charges, interest, a member's direct deposit) or a mistake.
 *
 * A cheque the bank returned and the entry that takes it back cancel each
 * other: from the day of the return neither is on the way to the bank.
 */
import { MAIN_BANK, bankIdOf } from "@/lib/banks";
import { cashEffect, type CashEntry } from "@/lib/cash";
import { formatDate } from "@/lib/dateFormat";
import { activeEntries, paidFor } from "@/lib/entries";
import { formatMoney } from "@/lib/format";
import { getFinancialYearRange } from "@/lib/memberDues";

export interface BankEntry extends CashEntry {
  id: string;
  date: number;
  yearId?: string;
  /** > 0: date it reached the bank; 0: marked "not yet"; absent: default. */
  clearedOn?: number | null;
  chequeNumber?: string;
  receiptNumber?: string;
  memberName?: string;
  incomeType?: string;
  expenseType?: string;
  reason?: string;
  payee?: string | null;
  /** UPI or bank transfer: its reference number. */
  paymentRef?: string | null;
  /** On the entry that takes back a returned cheque: the receipt's id. */
  bounceOf?: string | null;
  memberId?: string;
  /** Entered when a fixed deposit ended (fdClosing.ts): which. */
  endedFdId?: string | null;
}

/** An uncleared item from before the first year kept in the app. */
export interface OpeningItem {
  id: string;
  date: number;
  particulars: string;
  chequeNumber?: string;
  amount: number;
  /** "in": deposited, not yet credited. "out": issued, not yet presented. */
  direction: "in" | "out";
  clearedOn?: number | null;
  /** Bank account it belongs to; absent: the main one. */
  bankId?: string | null;
}

export interface ReconItem {
  /** "entry": this year; "earlier": an entry of an earlier year; "opening": typed in. */
  source: "entry" | "earlier" | "opening";
  id: string;
  date: number;
  particulars: string;
  chequeNumber?: string;
  /** Reference number of a UPI payment or bank transfer. */
  paymentRef?: string;
  method?: string;
  /** + money in, − money out. */
  effect: number;
  clearedOn: number | null;
  /** clearedOn was set by hand (not the UPI / transfer default). */
  explicit: boolean;
  /** Takes back a cheque the bank returned: the receipt's id. */
  returnOf?: string;
  /** Receipt or voucher number, who paid or was paid, and the deposit that ended: what one payment has in common. */
  number?: string;
  payer?: string;
  endedFdId?: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Methods that reach the bank on the day of the entry. */
export const clearsSameDay = (method?: string) => method === "upi" || method === "bank";

/** Date the entry reached the bank, or null while it hasn't. */
export function clearedDate(t: { paymentMethod?: string; date: number; clearedOn?: number | null }): number | null {
  if (typeof t.clearedOn === "number") return t.clearedOn > 0 ? t.clearedOn : null;
  return clearsSameDay(t.paymentMethod) ? t.date : null;
}

export function entryParticulars(t: BankEntry): string {
  const income = t.transactionType === "income";
  if (income) {
    const reversal = t.type === "debit";
    const who = t.memberName || t.incomeType || "Receipt";
    const no = t.receiptNumber ? ` (receipt ${t.receiptNumber})` : "";
    return `${reversal ? (t.bounceOf ? "Returned cheque: " : "Reversal: ") : ""}${who}${no}${t.reason && !reversal ? ` – ${t.reason}` : ""}`;
  }
  const head = t.expenseType || "Payment";
  return `${head}${paidFor(t) ? ` – ${paidFor(t)}` : ""}`;
}

function fromEntry(t: BankEntry, source: ReconItem["source"]): ReconItem {
  const payer = t.transactionType === "income" ? t.memberId || t.memberName : t.payee;
  return {
    source,
    id: t.id,
    date: t.date,
    particulars: entryParticulars(t),
    chequeNumber: t.chequeNumber || undefined,
    ...(t.paymentRef ? { paymentRef: t.paymentRef } : {}),
    method: t.paymentMethod,
    effect: round2(cashEffect(t)),
    clearedOn: clearedDate(t),
    explicit: typeof t.clearedOn === "number",
    ...(t.receiptNumber ? { number: t.receiptNumber } : {}),
    ...(payer ? { payer } : {}),
    ...(t.endedFdId ? { endedFdId: t.endedFdId } : {}),
  };
}

const chequeKey = (t: BankEntry) => String(t.chequeNumber ?? "").replace(/\D/g, "").replace(/^0+/, "");

/**
 * The entries that take back a returned cheque → the receipt. Typed by hand
 * they carry no link: then it is the receipt of the same member, cheque
 * number, amount and bank account.
 */
export function returnedReceipts(entries: BankEntry[]): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  const back = entries.filter((t) => t.transactionType === "income" && t.type === "debit");
  const pair = (reversal: BankEntry, receiptId: string) => {
    out.set(reversal.id, receiptId);
    used.add(receiptId);
  };
  back.forEach((t) => t.bounceOf && pair(t, t.bounceOf));
  back.forEach((t) => {
    if (t.bounceOf || t.paymentMethod !== "cheque" || !chequeKey(t)) return;
    const receipt = entries.find(
      (r) =>
        r.transactionType === "income" &&
        r.type !== "debit" &&
        r.paymentMethod === "cheque" &&
        !used.has(r.id) &&
        r.date <= t.date &&
        chequeKey(r) === chequeKey(t) &&
        bankIdOf(r) === bankIdOf(t) &&
        Math.abs(Number(r.amount) - Number(t.amount)) < 0.005 &&
        (r.memberName || "").trim().toLowerCase() === (t.memberName || "").trim().toLowerCase(),
    );
    if (receipt) pair(t, receipt.id);
  });
  return out;
}

type YearEntry = BankEntry & { cancelled?: { at: number } | null; bounced?: unknown };

/** Cheques of a year that the bank returned in a later one: the receipt's id → the day, and the year it is entered in. */
export function returnedLater(entries: YearEntry[], later: YearEntry[]): Map<string, { on: number; label: string }> {
  const own = new Set(entries.map((t) => t.id));
  const back = activeEntries(later);
  const receipts = returnedReceipts([...activeEntries(entries), ...back]);
  const out = new Map<string, { on: number; label: string }>();
  back.forEach((t) => {
    const receipt = receipts.get(t.id);
    if (receipt && own.has(receipt)) out.set(receipt, { on: t.date, label: financialYearLabel(t.date) });
  });
  return out;
}

/**
 * The later years that can have such a return: the next one, and those after
 * it only for a cheque that was still on the way when they began.
 */
export function yearsWithReturns<T extends { year: string }>(entries: YearEntry[], years: T[], label: string | undefined): T[] {
  const end = getFinancialYearRange(label)?.end;
  const cheques = activeEntries(entries).filter(
    (t) => t.transactionType === "income" && t.type !== "debit" && t.paymentMethod === "cheque" && t.incomeType !== "Contra" && !t.bounced,
  );
  if (!end || !cheques.length) return [];
  return years
    .map((y) => ({ y, start: getFinancialYearRange(y.year)?.start ?? 0 }))
    .filter(({ start }) => start === end || (start > end && cheques.some((t) => !(Number(t.clearedOn) > 0) || Number(t.clearedOn) >= start)))
    .sort((a, b) => a.start - b.start)
    .map(({ y }) => y);
}

/**
 * When a returned cheque and the entry that takes it back are done with. The
 * bank gives a cheque back on the day of the return, so that entry never
 * waits; and a cheque that was still on the way is then on the way no more.
 */
function returnDays(entries: BankEntry[], receipts: Map<string, string>): Map<string, number> {
  const days = new Map<string, number>();
  entries.forEach((t) => {
    const receipt = receipts.get(t.id);
    if (!receipt) return;
    const on = Number(t.clearedOn) > 0 ? Number(t.clearedOn) : t.date;
    days.set(t.id, on);
    days.set(receipt, on);
  });
  return days;
}

function settleReturned(item: ReconItem, t: BankEntry, days: Map<string, number>, receipts: Map<string, string>): ReconItem {
  const on = days.get(t.id);
  if (on === undefined) return item;
  const returnOf = receipts.get(t.id);
  if (returnOf) return { ...item, clearedOn: on, explicit: Number(t.clearedOn) > 0, returnOf };
  if (item.clearedOn !== null && item.clearedOn <= on) return item;
  return { ...item, clearedOn: on, explicit: false };
}

/**
 * Everything that can matter for this year's reconciliation of one bank
 * account: its entries this year, and its earlier entries or typed-in items
 * still uncleared when the year began.
 */
export function bankItems(
  entries: BankEntry[],
  earlier: BankEntry[],
  opening: OpeningItem[],
  yearStart: number,
  bankId: string = MAIN_BANK,
): ReconItem[] {
  const items: ReconItem[] = [];
  const all = [...earlier, ...entries];
  const receipts = returnedReceipts(all);
  const returned = returnDays(all, receipts);
  entries.forEach((t) => {
    if (bankIdOf(t) === bankId) items.push(settleReturned(fromEntry(t, "entry"), t, returned, receipts));
  });
  earlier.forEach((t) => {
    if (bankIdOf(t) !== bankId || t.date >= yearStart) return;
    const item = settleReturned(fromEntry(t, "earlier"), t, returned, receipts);
    if (item.clearedOn === null || item.clearedOn >= yearStart) items.push(item);
  });
  opening.forEach((o) => {
    const amount = Math.abs(Number(o.amount) || 0);
    if (!amount || (o.bankId || MAIN_BANK) !== bankId) return;
    const cleared = typeof o.clearedOn === "number" && o.clearedOn > 0 ? o.clearedOn : null;
    if (cleared !== null && cleared < yearStart) return;
    items.push({
      source: "opening",
      id: o.id,
      date: o.date,
      particulars: o.particulars || (o.direction === "in" ? "Deposit" : "Payment"),
      chequeNumber: o.chequeNumber || undefined,
      effect: round2(o.direction === "in" ? amount : -amount),
      clearedOn: cleared,
      explicit: true,
    });
  });
  return items.sort((a, b) => a.date - b.date || a.particulars.localeCompare(b.particulars));
}

/** Uncleared on `asOf` (end of that day). */
export const isOutstanding = (item: ReconItem, asOf: number) =>
  item.date <= asOf && (item.clearedOn === null || item.clearedOn > asOf);

/** In the bank by `asOf`, but entered in the books under a later day. */
const isEnteredLater = (item: ReconItem, asOf: number) =>
  item.date > asOf && item.clearedOn !== null && item.clearedOn <= asOf;

/** A cheque the bank returned, with the entry that takes it back. */
export interface ReturnedCheque {
  reversal: ReconItem;
  /** Not there when the cheque was received and credited in an earlier year. */
  receipt?: ReconItem;
}

/** The cheques the bank returned between two days. */
export function returnedCheques(items: ReconItem[], from: number, to: number): ReturnedCheque[] {
  return items
    .filter((i) => i.returnOf && i.clearedOn !== null && i.clearedOn >= from && i.clearedOn <= to)
    .map((reversal) => ({ reversal, receipt: items.find((i) => i.source !== "opening" && i.id === reversal.returnOf) }));
}

/** "Asha Demo (receipt 12) · received 05/11/2026, returned 10/11/2026" */
export function returnedWords({ reversal, receipt }: ReturnedCheque): string {
  const what = receipt?.particulars || reversal.particulars.replace(/^(Reversal|Returned cheque): /, "");
  return `${what} · ${receipt ? `received ${formatDate(receipt.date)}, ` : ""}returned ${formatDate(reversal.date)}`;
}

export interface Reconciliation {
  asOf: number;
  booksBalance: number;
  /** Payments in the books, not yet out of the bank. */
  unpresented: ReconItem[];
  unpresentedTotal: number;
  /** Deposits in the books, not yet in the bank. */
  uncredited: ReconItem[];
  uncreditedTotal: number;
  /** In the bank by then, but entered in the books under a later day. */
  enteredLater: ReconItem[];
  /** + money in, − money out. */
  enteredLaterTotal: number;
  /** Cheques the bank returned in the month of that day: they change nothing. */
  returned: ReturnedCheque[];
  /** What the statement should show on asOf. */
  expectedStatement: number;
  statementBalance: number | null;
  /** statement − expected; null without a statement balance. */
  difference: number | null;
}

/** `asOf` is the last moment counted (e.g. 23:59:59.999 of a month end). */
export function reconcile({
  items,
  openingBalance,
  asOf,
  statementBalance,
}: {
  items: ReconItem[];
  openingBalance: number;
  asOf: number;
  statementBalance?: number | null;
}): Reconciliation {
  let books = Number(openingBalance) || 0;
  items.forEach((i) => {
    if (i.source === "entry" && i.date <= asOf) books += i.effect;
  });
  const outstanding = items.filter((i) => isOutstanding(i, asOf));
  const unpresented = outstanding.filter((i) => i.effect < 0);
  const uncredited = outstanding.filter((i) => i.effect > 0);
  const unpresentedTotal = round2(unpresented.reduce((s, i) => s - i.effect, 0));
  const uncreditedTotal = round2(uncredited.reduce((s, i) => s + i.effect, 0));
  const enteredLater = items.filter((i) => isEnteredLater(i, asOf));
  const enteredLaterTotal = round2(enteredLater.reduce((s, i) => s + i.effect, 0));
  const expected = round2(books + unpresentedTotal - uncreditedTotal + enteredLaterTotal);
  const statement =
    statementBalance === null || statementBalance === undefined || Number.isNaN(statementBalance)
      ? null
      : round2(statementBalance);
  return {
    asOf,
    booksBalance: round2(books),
    unpresented,
    unpresentedTotal,
    uncredited,
    uncreditedTotal,
    enteredLater,
    enteredLaterTotal,
    returned: returnedCheques(items, monthBegin(asOf), asOf),
    expectedStatement: expected,
    statementBalance: statement,
    difference: statement === null ? null : round2(statement - expected),
  };
}

const monthBegin = (ms: number) => new Date(new Date(ms).getFullYear(), new Date(ms).getMonth(), 1).getTime();

/** End of the month that contains `ms` (last millisecond). */
export function monthEnd(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime() - 1;
}

/** The financial year a day falls in: "2026-2027". */
export function financialYearLabel(day: number): string {
  const d = new Date(day);
  const start = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  return `${start}-${start + 1}`;
}

/**
 * The first settled day (a month's end that agrees with the bank, or one of
 * a locked year) on which another bank date would change what was in the
 * bank by then; null when none is touched.
 */
export function settledDayChanged(item: ReconItem, clearedOn: number | null, settled: number[]): number | null {
  const by = (on: number | null, day: number) => on !== null && on <= day;
  const changed = settled.filter((day) => by(item.clearedOn, day) !== by(clearedOn, day));
  return changed.length ? Math.min(...changed) : null;
}

/** The first day on which the bank can have passed an entry that was still on the way on every settled day so far. */
export function earliestBankDate(item: ReconItem, settled: number[]): number {
  const waiting = settled.filter((day) => item.clearedOn === null || item.clearedOn > day);
  return Math.max(item.date, ...waiting.map((day) => day + 1));
}

// ---------------------------------------------------------------------------
// Bank statement import
// ---------------------------------------------------------------------------

export interface StatementLine {
  row: number;
  date: number;
  description: string;
  reference: string;
  /** Money out of the account. */
  debit: number;
  /** Money into the account. */
  credit: number;
  balance: number | null;
}

/** A tiny CSV reader: quotes, escaped quotes, commas or semicolons or tabs. */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^﻿/, "");
  const firstLine = clean.split(/\r?\n/, 1)[0] || "";
  const counts = { ",": 0, ";": 0, "\t": 0 } as Record<string, number>;
  for (const ch of firstLine) if (ch in counts) counts[ch]++;
  const sep = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][1] > 0
    ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0]
    : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Indian statements: 05/04/2025, 05-04-25, 05-Apr-2025, 05 Apr 2025, 2025-04-05, Excel dates. */
export function parseStatementDate(value: unknown): number | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    // Excel dates come as UTC midnight.
    return new Date(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()).getTime();
  }
  if (typeof value === "number" && value > 20000 && value < 80000) {
    const d = new Date(Math.round((value - 25569) * 86400000));
    return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime();
  }
  const text = String(value ?? "").trim();
  if (!text) return null;
  let m = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return make(Number(m[3]), Number(m[2]), Number(m[1]));
  m = text.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2,4})\b/);
  if (m) return make(Number(m[1]), Number(m[2]), year(m[3]));
  m = text.match(/^(\d{1,2})[-/. ]([A-Za-z]{3,9})[-/., ]+(\d{2,4})\b/);
  if (m) {
    const month = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1;
    if (month > 0) return make(Number(m[1]), month, year(m[3]));
  }
  return null;

  function year(y: string) {
    const n = Number(y);
    return y.length === 2 ? 2000 + n : n;
  }
  function make(day: number, month: number, y: number) {
    const d = new Date(y, month - 1, day);
    if (d.getFullYear() !== y || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
    return d.getTime();
  }
}

/** "1,23,456.78", "1,234.00 Cr", "1,234.00(Dr)", "(500)", "-" → number (NaN if not a number). */
export function parseAmount(value: unknown): number {
  if (typeof value === "number") return value;
  let text = String(value ?? "").trim();
  if (!text || text === "-" || text === "--") return 0;
  let sign = 1;
  // The bank's own Cr or Dr, with or without a space or brackets: "500.00Cr", "500.00 (Dr)".
  const side = text.match(/\(?\s*\b(cr|dr)\.?\s*\)?$/i) || text.match(/(?<=[\d.])\s*\(?(cr|dr)\.?\)?$/i);
  if (side) text = text.slice(0, side.index);
  if (/\(.*\)/.test(text)) sign = -1;
  if (side?.[1].toLowerCase() === "dr") sign = -1;
  text = text.replace(/[₹,\s()]/g, "").replace(/^(inr|rs\.?)/i, "").replace(/\/[-=]$/, "");
  if (!text) return 0;
  const n = Number(text);
  return Number.isNaN(n) ? NaN : sign * n;
}

type Column = "date" | "description" | "reference" | "debit" | "credit" | "amount" | "drcr" | "balance";

const HEADER_WORDS: Array<[Column, RegExp]> = [
  ["date", /^((txn|transaction|trans?|tr|value|post|entry) )?(posting )?(date|dt)$|^txn date|^tran date|^transaction date/],
  ["description", /narration|description|particulars|remarks|details/],
  ["reference", /chq|cheque|ref|instrument|^inst(r|mt)?( |$)/],
  ["debit", /withdraw|debit|^dr$|^dr am(oun)?t|^am(oun)?t ?\(?dr\)?$|paid out|money out/],
  ["credit", /deposit|credit|^cr$|^cr am(oun)?t|^am(oun)?t ?\(?cr\)?$|paid in|money in/],
  ["amount", /^amount|^txn amount|^transaction amount/],
  ["drcr", /^(dr ?\/ ?cr|cr ?\/ ?dr|type|txn type)$/],
  ["balance", /balance|^bal$/],
];

/**
 * Finds the header row and reads the lines below it. Works with the CSV or
 * Excel download of most Indian banks (SBI, HDFC, ICICI, Axis, BoB, cooperative
 * banks): either separate withdrawal/deposit columns, or one amount column
 * with a Dr/Cr column.
 */
export function readStatement(rows: unknown[][]): {
  lines: StatementLine[];
  error?: string;
  /** The file has a balance column, but none of its amounts could be read. */
  balancesUnread?: boolean;
} {
  const text = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ").replace(/[.:]/g, "");
  let headerAt = -1;
  let cols: Partial<Record<Column, number>> = {};
  for (let r = 0; r < Math.min(rows.length, 60); r++) {
    const found: Partial<Record<Column, number>> = {};
    (rows[r] || []).forEach((cell, c) => {
      const t = text(cell);
      if (!t || t.length > 40) return;
      for (const [col, re] of HEADER_WORDS) {
        if (found[col] === undefined && re.test(t)) {
          // "Value date" is a second date column: keep the first date only.
          found[col] = c;
          break;
        }
      }
    });
    const hasAmounts = (found.debit !== undefined && found.credit !== undefined) || found.amount !== undefined;
    if (found.date !== undefined && hasAmounts) {
      headerAt = r;
      cols = found;
      break;
    }
  }
  if (headerAt < 0) {
    return {
      lines: [],
      error:
        "Couldn't find the columns. The file needs a header row with Date and either Withdrawal/Debit and Deposit/Credit columns, or Amount with Dr/Cr.",
    };
  }
  const lines: StatementLine[] = [];
  let unread = false;
  for (let r = headerAt + 1; r < rows.length; r++) {
    const row = rows[r] || [];
    const date = parseStatementDate(row[cols.date!]);
    if (date === null) continue;
    let debit = 0;
    let credit = 0;
    if (cols.debit !== undefined && cols.credit !== undefined) {
      debit = Math.abs(parseAmount(row[cols.debit]) || 0);
      credit = Math.abs(parseAmount(row[cols.credit]) || 0);
    } else if (cols.amount !== undefined) {
      const amount = parseAmount(row[cols.amount]);
      if (Number.isNaN(amount)) continue;
      const kind = cols.drcr !== undefined ? text(row[cols.drcr]) : "";
      const out = kind.startsWith("d") || kind === "withdrawal" || (!kind && amount < 0);
      if (out) debit = Math.abs(amount);
      else credit = Math.abs(amount);
    }
    if (!debit && !credit) continue;
    const balanceValue = cols.balance !== undefined ? parseAmount(row[cols.balance]) : NaN;
    if (cols.balance !== undefined && Number.isNaN(balanceValue)) unread = true;
    lines.push({
      row: r + 1,
      date,
      description: cols.description !== undefined ? String(row[cols.description] ?? "").trim() : "",
      reference: cols.reference !== undefined ? String(row[cols.reference] ?? "").trim() : "",
      debit: round2(debit),
      credit: round2(credit),
      balance: Number.isNaN(balanceValue) || (cols.balance !== undefined && String(row[cols.balance] ?? "").trim() === "")
        ? null
        : round2(balanceValue),
    });
  }
  if (lines.length === 0) return { lines, error: "No transactions found below the header row." };
  return { lines, ...(unread && lines.every((l) => l.balance === null) ? { balancesUnread: true } : {}) };
}

export interface StatementMatch {
  line: StatementLine;
  /** The first of `items`. */
  item: ReconItem;
  /** More than one when the bank has several entries as one line. */
  items: ReconItem[];
  /** Same cheque number, or UPI / transfer reference, seen in the line. */
  byCheque: boolean;
  /** A word of the entry's name (e.g. the member's surname) is in the line. */
  byName: boolean;
  /** Between the line and the nearest of the entries. */
  days: number;
}

const nameWords = (s: string) =>
  (s.toLowerCase().match(/[a-z]{4,}/g) || []).filter(
    (w) => !["receipt", "payment", "member", "contribution", "maintenance", "reversal", "charges", "interest"].includes(w),
  );

const DAY = 86400000;
const digits = (s?: string) => (s || "").replace(/\D/g, "").replace(/^0+/, "");
const lettersAndDigits = (s?: string) => (s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Reference numbers have digits; a word typed there ("salary") says nothing. */
const isReference = (ref: string) => ref.length >= 6 && ref.replace(/\D/g, "").length >= 5;
/** The bank's own charge for something: its line can name the cheque it was for. */
const BANK_FEE = /\b(charges?|chgs?|chrgs?|fees?)\b/i;

/**
 * Entries the bank can have as one line: one cheque, one payment with a
 * reference, a fixed deposit that ended with its interest, one voucher, or
 * what one payer paid on one day. `bound`: of one cheque and one day; the
 * bank never has these one by one.
 */
function oneLineGroups(items: ReconItem[]): { groups: ReconItem[][]; bound: Set<ReconItem> } {
  const returned = new Set(items.map((i) => i.returnOf));
  const byKey = new Map<string, ReconItem[]>();
  items.forEach((i) => {
    const add = (key: string) => byKey.set(key, [...(byKey.get(key) || []), i]);
    // Money in and out apart, and a cheque that came back apart from the same one paid in again.
    const side = `${i.effect > 0}:${returned.has(i.id)}`;
    const cheque = digits(i.chequeNumber);
    const reference = lettersAndDigits(i.paymentRef);
    if (cheque) add(`cheque:${cheque}:${side}`);
    if (cheque) add(`day:${cheque}:${side}:${i.date}`);
    if (isReference(reference)) add(`reference:${reference}:${side}`);
    if (i.endedFdId) add(`fd:${i.endedFdId}`);
    const payment = `${i.date}:${i.method}:${cheque}:${reference}:${side}`;
    if (i.number) add(`number:${i.number}:${payment}`);
    if (i.payer) add(`payer:${i.payer}:${payment}`);
  });
  const groups = new Map<string, ReconItem[]>();
  const bound = new Set<ReconItem>();
  byKey.forEach((list, key) => {
    if (list.length < 2) return;
    groups.set(list.map(itemKey).join(), list);
    // Two members' banks can have given out the same number.
    if (key.startsWith("day:") && (list[0].effect < 0 || list.every((i) => i.payer === list[0].payer))) list.forEach((i) => bound.add(i));
  });
  return { groups: [...groups.values()], bound };
}

const itemKey = (i: ReconItem) => `${i.source}:${i.id}`;
const sumOf = (items: ReconItem[]) => round2(items.reduce((sum, i) => sum + i.effect, 0));

/**
 * Pairs statement lines with book entries of the same amount and direction:
 * one entry, or several that are one line for the bank (oneLineGroups).
 * A cheque or reference number found in the line wins; otherwise the nearest date. An
 * entry can be up to 3 days after the line (entered late). A cheque can reach
 * the bank up to 95 days after its entry (it stays valid for 3 months), UPI
 * and transfers within 5: the same dues come every month, and next month's
 * are another payment. Several entries with the number in the line can each
 * have the day of their own month.
 *
 * A line with the number of one entry is never paired with another one for
 * its amount. When it fits none, `sameNumber` has the entries of that number.
 *
 * An entry marked in the bank on a day this file doesn't cover belongs to
 * another statement. Marked within it, the line of that very day comes first;
 * without one the mark was a guess, and the file knows better. No pair may
 * change a settled day (settledDayChanged).
 */
export function matchStatement(lines: StatementLine[], items: ReconItem[], settled: number[] = []) {
  const candidates: StatementMatch[] = [];
  const first = Math.min(...lines.map((l) => l.date));
  const last = monthEnd(Math.max(...lines.map((l) => l.date)));
  const marked = (c: StatementMatch) => c.items.every((i) => i.explicit && i.clearedOn === c.line.date);
  const { groups, bound } = oneLineGroups(items);
  const payments = [...items.filter((i) => !bound.has(i)).map((i) => [i]), ...groups].map((list) => ({ list, effect: sumOf(list) }));
  const numbers = items.map((item) => ({ item, cheque: digits(item.chequeNumber), reference: lettersAndDigits(item.paymentRef) }));
  /** The entries whose number is in the line for certain: not four digits that can be a year. */
  const named = new Map<StatementLine, Set<ReconItem>>();
  lines.forEach((line) => {
    const effect = line.credit > 0 ? line.credit : -line.debit;
    const lineText = `${line.reference} ${line.description}`;
    const bare = (list: string[] | null) => new Set((list || []).map((n) => n.replace(/^0+/, "")).filter(Boolean));
    const lineNumbers = bare(lineText.match(/\d{4,}/g));
    const sureNumbers = bare([...(lineText.match(/\d{5,}/g) || []), ...(line.reference.match(/\d{4,}|^\d{3}$/g) || [])]);
    const lineLetters = lettersAndDigits(lineText);
    const lineLower = lineText.toLowerCase();
    const seen = new Set<ReconItem>();
    const sure = new Set<ReconItem>();
    const cheques = new Set<string>();
    numbers.forEach(({ item, cheque, reference }) => {
      const inLine = reference.length >= 6 && lineLetters.includes(reference);
      if (sureNumbers.has(cheque)) cheques.add(cheque);
      if (sureNumbers.has(cheque) || (inLine && isReference(reference))) sure.add(item);
      if (sure.has(item) || inLine || (cheque.length >= 4 && lineNumbers.has(cheque))) seen.add(item);
    });
    named.set(line, sure);
    /** The line has the number of other entries, and nothing else speaks for this one. */
    const another = (item: ReconItem, byName: boolean) =>
      sure.size > 0 &&
      !seen.has(item) &&
      !(BANK_FEE.test(lineText) && BANK_FEE.test(item.particulars)) &&
      !(item.particulars.match(/\d+/g) || []).some((n) => cheques.has(n.replace(/^0+/, ""))) &&
      !(byName && [...sure].every((i) => i.effect > 0 !== effect > 0));
    payments.forEach(({ list, effect: sum }) => {
      if (Math.abs(sum - effect) > 0.005) return;
      const together = list.length > 1 && list.every((i) => sure.has(i));
      const days = list.map((i) => Math.round((line.date - i.date) / DAY));
      const fits = list.every((item, n) => {
        if (days[n] < (together ? -95 : -3) || days[n] > (clearsSameDay(item.method) && !together ? 5 : 95)) return false;
        if (item.explicit && item.clearedOn !== null && (item.clearedOn < first || item.clearedOn > last)) return false;
        return settledDayChanged(item, line.date, settled) === null;
      });
      if (!fits || Math.max(...days) < -3) return;
      const byName = list.some((item) => nameWords(item.particulars).some((w) => lineLower.includes(w)));
      if (list.some((item) => another(item, byName))) return;
      candidates.push({ line, item: list[0], items: list, byCheque: list.every((i) => seen.has(i)), byName, days: Math.min(...days.map(Math.abs)) });
    });
  });
  candidates.sort(
    (a, b) =>
      Number(b.byCheque) - Number(a.byCheque) ||
      Number(marked(b)) - Number(marked(a)) ||
      Number(b.byName) - Number(a.byName) ||
      a.days - b.days ||
      b.items.length - a.items.length ||
      a.line.row - b.line.row,
  );
  const usedLines = new Set<number>();
  const usedItems = new Set<string>();
  const matches: StatementMatch[] = [];
  candidates.forEach((c) => {
    if (usedLines.has(c.line.row) || c.items.some((i) => usedItems.has(itemKey(i)))) return;
    usedLines.add(c.line.row);
    c.items.forEach((i) => usedItems.add(itemKey(i)));
    matches.push(c);
  });
  matches.sort((a, b) => a.line.date - b.line.date || a.line.row - b.line.row);
  const sameNumber: SameNumber[] = [];
  const unmatchedLines = lines.filter((line) => {
    if (usedLines.has(line.row)) return false;
    const there = [...(named.get(line) || [])].filter((i) => i.effect > 0 === line.credit > 0 && !usedItems.has(itemKey(i)));
    if (!there.length || BANK_FEE.test(`${line.reference} ${line.description}`)) return true;
    sameNumber.push({ line, items: there });
    return false;
  });
  return { matches, unmatchedLines, sameNumber };
}

/** A line whose number the books have, but that fits none of the entries with it. */
export interface SameNumber {
  line: StatementLine;
  items: ReconItem[];
}

export function sameNumberWords({ line, items }: SameNumber): string {
  const [first] = items;
  const which = first.chequeNumber ? `Cheque ${first.chequeNumber}` : `The payment with reference ${first.paymentRef}`;
  const inBooks = Math.abs(sumOf(items));
  const entries = items.map((i) => `${i.particulars}, ${formatDate(i.date)}`).join("; ");
  return Math.abs(inBooks - (line.credit || line.debit)) < 0.005
    ? `${which} is in the books already, with this amount: ${entries}. Don't enter it again. Look at its date, and at the day it was marked as in the bank.`
    : `${which} is in the books already, with another amount: ${formatMoney(inBooks)} (${entries}). Don't enter it again. Compare the two amounts and correct the one that is wrong.`;
}

export interface MonthBalance {
  /** "2026-03" */
  key: string;
  /** First day of the month. */
  month: number;
  /** Day of the line the balance was read from. */
  date: number;
  balance: number;
  /** The file runs to the end of the month. */
  whole: boolean;
}

/**
 * The balances a file gives for the year `from`–`to`: at the end of every
 * month it covers, also one without a line (the balance is still that of the
 * line before), and on its last day.
 */
export function statementBalances(lines: StatementLine[], from: number, to: number): MonthBalance[] {
  if (!lines.length) return [];
  const read = monthEndBalances(lines);
  const last = Math.max(...lines.map((l) => l.date));
  const out: MonthBalance[] = [];
  let before: { date: number; balance: number } | null = null;
  for (let m = monthBegin(Math.min(...lines.map((l) => l.date))); m <= last; m = monthEnd(m) + 1) {
    const d = new Date(m);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const own = read.get(key);
    // Lines without a balance: what the month ended with isn't known.
    const unknown = !own && lines.some((l) => l.date >= m && l.date <= monthEnd(m));
    before = unknown ? null : own || before;
    if (before && m >= from && m < to) {
      out.push({ key, month: m, ...before, whole: monthEnd(m) < last + DAY });
    }
  }
  return out;
}

/** Closing balance of each month the statement covers ("2026-03" → balance). */
export function monthEndBalances(lines: StatementLine[]): Map<string, { date: number; balance: number }> {
  const out = new Map<string, { date: number; balance: number }>();
  const oldestFirst = lineOrder(lines) > 0;
  lines.forEach((l) => {
    if (l.balance === null) return;
    const d = new Date(l.date);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const seen = out.get(key);
    // The latest line wins; on the same day, the one later in time (further
    // down an oldest-first file, further up a newest-first one).
    if (!seen || l.date > seen.date || (l.date === seen.date && oldestFirst)) {
      out.set(key, { date: l.date, balance: l.balance });
    }
  });
  return out;
}

/**
 * +1 when the file lists the oldest line first, −1 when newest first: read
 * from the running balance, else from the dates.
 */
export function lineOrder(lines: StatementLine[]): number {
  let up = 0;
  let down = 0;
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1];
    const b = lines[i];
    if (a.balance === null || b.balance === null) continue;
    if (Math.abs(a.balance + b.credit - b.debit - b.balance) < 0.01) up++;
    if (Math.abs(b.balance + a.credit - a.debit - a.balance) < 0.01) down++;
  }
  if (up !== down) return up > down ? 1 : -1;
  if (lines.length < 2) return 1;
  return lines[lines.length - 1].date >= lines[0].date ? 1 : -1;
}
