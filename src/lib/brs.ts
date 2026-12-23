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
 * Whatever is left over is in the statement but not in the books (bank
 * charges, interest, a member's direct deposit) or a mistake.
 */
import { MAIN_BANK, bankIdOf } from "@/lib/banks";
import { cashEffect, type CashEntry } from "@/lib/cash";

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
  method?: string;
  /** + money in, − money out. */
  effect: number;
  clearedOn: number | null;
  /** clearedOn was set by hand (not the UPI / transfer default). */
  explicit: boolean;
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
    return `${reversal ? "Reversal: " : ""}${who}${no}${t.reason && !reversal ? ` – ${t.reason}` : ""}`;
  }
  const head = t.expenseType || "Payment";
  return `${head}${t.reason ? ` – ${t.reason}` : ""}`;
}

function fromEntry(t: BankEntry, source: ReconItem["source"]): ReconItem {
  return {
    source,
    id: t.id,
    date: t.date,
    particulars: entryParticulars(t),
    chequeNumber: t.chequeNumber || undefined,
    method: t.paymentMethod,
    effect: round2(cashEffect(t)),
    clearedOn: clearedDate(t),
    explicit: typeof t.clearedOn === "number",
  };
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
  entries.forEach((t) => {
    if (bankIdOf(t) === bankId) items.push(fromEntry(t, "entry"));
  });
  earlier.forEach((t) => {
    if (bankIdOf(t) !== bankId || t.date >= yearStart) return;
    const item = fromEntry(t, "earlier");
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

export interface Reconciliation {
  asOf: number;
  booksBalance: number;
  /** Payments in the books, not yet out of the bank. */
  unpresented: ReconItem[];
  unpresentedTotal: number;
  /** Deposits in the books, not yet in the bank. */
  uncredited: ReconItem[];
  uncreditedTotal: number;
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
  const expected = round2(books + unpresentedTotal - uncreditedTotal);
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
    expectedStatement: expected,
    statementBalance: statement,
    difference: statement === null ? null : round2(statement - expected),
  };
}

/** End of the month that contains `ms` (last millisecond). */
export function monthEnd(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime() - 1;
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

/** "1,23,456.78", "1,234.00 Cr", "(500)", "-" → number (NaN if not a number). */
export function parseAmount(value: unknown): number {
  if (typeof value === "number") return value;
  let text = String(value ?? "").trim();
  if (!text || text === "-" || text === "--") return 0;
  let sign = 1;
  if (/\(.*\)/.test(text)) sign = -1;
  if (/\bdr\.?$/i.test(text)) sign = -1;
  text = text.replace(/\b(cr|dr)\.?$/i, "").replace(/[₹,\s()]/g, "").replace(/^inr/i, "");
  if (!text) return 0;
  const n = Number(text);
  return Number.isNaN(n) ? NaN : sign * n;
}

type Column = "date" | "description" | "reference" | "debit" | "credit" | "amount" | "drcr" | "balance";

const HEADER_WORDS: Array<[Column, RegExp]> = [
  ["date", /^(txn |transaction |tran |value )?(posting )?date$|^date$|^txn date|^tran date|^transaction date/],
  ["description", /narration|description|particulars|remarks|details/],
  ["reference", /chq|cheque|ref|instrument/],
  ["debit", /withdraw|debit|^dr$|paid out|money out/],
  ["credit", /deposit|credit|^cr$|paid in|money in/],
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
export function readStatement(rows: unknown[][]): { lines: StatementLine[]; error?: string } {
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
  return { lines };
}

export interface StatementMatch {
  line: StatementLine;
  item: ReconItem;
  /** Same cheque number seen in the line. */
  byCheque: boolean;
  /** A word of the entry's name (e.g. the member's surname) is in the line. */
  byName: boolean;
  days: number;
}

const nameWords = (s: string) =>
  (s.toLowerCase().match(/[a-z]{4,}/g) || []).filter(
    (w) => !["receipt", "payment", "member", "contribution", "maintenance", "reversal", "charges", "interest"].includes(w),
  );

const DAY = 86400000;
const digits = (s?: string) => (s || "").replace(/\D/g, "").replace(/^0+/, "");

/**
 * Pairs statement lines with book entries of the same amount and direction.
 * A cheque number found in the line wins; otherwise the nearest date. An
 * entry can be up to 3 days after the line (entered late) and the line up
 * to 95 days after the entry (cheques stay valid for 3 months).
 */
export function matchStatement(lines: StatementLine[], items: ReconItem[]) {
  const candidates: StatementMatch[] = [];
  lines.forEach((line) => {
    const effect = line.credit > 0 ? line.credit : -line.debit;
    const lineText = `${line.reference} ${line.description}`;
    const lineNumbers = new Set((lineText.match(/\d{4,}/g) || []).map((n) => n.replace(/^0+/, "")));
    const lineLower = lineText.toLowerCase();
    items.forEach((item) => {
      if (Math.abs(item.effect - effect) > 0.005) return;
      const days = Math.round((line.date - item.date) / DAY);
      if (days < -3 || days > 95) return;
      const cheque = digits(item.chequeNumber);
      const byCheque = !!cheque && cheque.length >= 4 && lineNumbers.has(cheque);
      const byName = nameWords(item.particulars).some((w) => lineLower.includes(w));
      candidates.push({ line, item, byCheque, byName, days });
    });
  });
  candidates.sort(
    (a, b) =>
      Number(b.byCheque) - Number(a.byCheque) ||
      Number(b.byName) - Number(a.byName) ||
      Math.abs(a.days) - Math.abs(b.days) ||
      a.line.row - b.line.row,
  );
  const usedLines = new Set<number>();
  const usedItems = new Set<string>();
  const matches: StatementMatch[] = [];
  candidates.forEach((c) => {
    const key = `${c.item.source}:${c.item.id}`;
    if (usedLines.has(c.line.row) || usedItems.has(key)) return;
    usedLines.add(c.line.row);
    usedItems.add(key);
    matches.push(c);
  });
  matches.sort((a, b) => a.line.date - b.line.date || a.line.row - b.line.row);
  const unmatchedLines = lines.filter((l) => !usedLines.has(l.row));
  return { matches, unmatchedLines };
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
