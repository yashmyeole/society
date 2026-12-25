/**
 * The bank reconciliation of every account of a year on one day, for the
 * checks of the year and for the year-end report. The Bank check page works
 * with brs.ts itself, month by month.
 */
import type { ChartConfig } from "@/lib/accounts";
import { type BankAccount, MAIN_BANK, bankAccountsOf, bankIdOf, bankOpenings, bankStatementsOf } from "@/lib/banks";
import {
  type BankEntry,
  type OpeningItem,
  type ReconItem,
  type Reconciliation,
  bankItems,
  monthEnd,
  reconcile,
  returnedWords,
} from "@/lib/brs";
import { formatDate } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";
import { getFinancialYearRange, keepsOldDues } from "@/lib/memberDues";
import { cashEffect } from "@/lib/cash";
import type { ExcelCell, ExcelTable } from "@/lib/tableExcel";
import type { StatementBalance, YearData } from "@/lib/useYearData";

type BankYearRecord = Pick<YearData, "bankOpeningBalance" | "bankOpenings" | "brs" | "brsBanks" | "brsOpening"> &
  Partial<Pick<YearData, "year" | "lock" | "chartSnapshot">>;

/** Another year of the society, with its entries. */
export interface OtherYear {
  year: BankYearRecord;
  entries: BankEntry[];
}

export interface YearBankData {
  year: BankYearRecord | null;
  transactions: BankEntry[];
  previousTransactions: BankEntry[];
  /** The years before this one without a gap, the latest first (see useYearData). Missing: last year's entries only. */
  earlierYears?: OtherYear[];
}

const typedItems = (year: BankYearRecord | null | undefined): OpeningItem[] =>
  Object.entries(year?.brsOpening || {}).map(([id, v]) => ({ ...v, id, amount: Number(v.amount) || 0 }));

export interface CarriedOver {
  /** Entries of earlier years. */
  entries: BankEntry[];
  /** Typed items: this year's, and those of earlier years. */
  typed: OpeningItem[];
}

/**
 * What of earlier years can still be on the way to the bank. A cheque stays
 * on the list until it clears, however long that takes. From further back
 * than last year it only comes along when the years between were compared
 * with the bank: in a year nobody compared, nobody marked the cheques that
 * did clear either.
 *
 * An item typed again, or marked as cleared, in a later year stands for the
 * earlier one, so an earlier year keeps its own as it was. It stands for one
 * of each year: two that a year has itself are two, however alike.
 */
export function carriedOver(data: YearBankData, bankId: string): CarriedOver {
  const own = typedItems(data.year);
  const years = data.earlierYears;
  // A locked year keeps those it was printed with; when the bank passed them can still be marked.
  const kept = data.year?.lock ? data.year.chartSnapshot?.audited?.outside?.cheques : null;
  if (kept) {
    const today = new Map([...data.previousTransactions, ...(years || []).flatMap((y) => y.entries)].map((t) => [t.id, t]));
    return {
      entries: (kept.entries || []).map((t) => ({ ...t, clearedOn: (today.get(t.id) || t).clearedOn })),
      typed: [...own, ...(kept.typed || [])],
    };
  }
  // A year locked before this was so prints the list it was locked with.
  if (!years?.length || keepsOldDues(data.year)) return { entries: data.previousTransactions, typed: own };
  const ofBank = (o: OpeningItem) => (o.bankId || MAIN_BANK) === bankId;
  const typed = own.filter(ofBank);
  const known = [...typed];
  const number = (cheque?: string) => (cheque || "").trim().replace(/^0+/, "");
  const effectOf = (o: OpeningItem) => (o.direction === "in" ? 1 : -1) * Math.abs(o.amount);
  // Two cheques with numbers are told apart by them; the day decides only where a number is missing.
  const same = (o: OpeningItem, date: number, effect: number, cheque?: string) =>
    Math.abs(effectOf(o) - effect) < 0.005 &&
    (number(o.chequeNumber) && number(cheque) ? number(o.chequeNumber) === number(cheque) : o.date === date);
  let entries: BankEntry[] = [];
  for (let i = 0; i < years.length; i++) {
    const { year, entries: list } = years[i];
    const kept = typedItems(year).filter(ofBank);
    // Those of later years that haven't found their earlier one in this year yet.
    const free = new Set(known.filter((k) => !kept.some((o) => o.id === k.id)));
    const again = (date: number, effect: number, cheque?: string) => {
      const alike = [...free].filter((k) => same(k, date, effect, cheque));
      const later = alike.find((k) => number(k.chequeNumber) === number(cheque)) || alike[0];
      return !!later && free.delete(later);
    };
    entries = entries.concat(i === 0 ? list : list.filter((t) => bankIdOf(t) === bankId && !again(t.date, cashEffect(t), t.chequeNumber)));
    const more = kept.filter((o) => !known.some((k) => k.id === o.id) && !again(o.date, effectOf(o), o.chequeNumber));
    known.push(...more);
    typed.push(...more);
    if (!Object.keys(bankStatementsOf<StatementBalance>(year, bankId) || {}).length) break;
  }
  return { entries, typed };
}

/** Everything that matters for one account's reconciliations of a year (see bankItems). */
export function bankItemsOfYear(data: YearBankData, yearStart: number, bankId: string): ReconItem[] {
  const carried = carriedOver(data, bankId);
  return bankItems(data.transactions, carried.entries, carried.typed, yearStart, bankId);
}

/**
 * The days whose reconciliation must stay as it is, over all the years given
 * (in any order): every month's end that agrees with the bank, and every one
 * of a locked year.
 */
export function settledDays(years: OtherYear[], bankId: string): number[] {
  const dated = years
    .map((y) => ({ ...y, range: getFinancialYearRange(y.year.year) }))
    .filter((y): y is OtherYear & { range: { start: number; end: number } } => !!y.range)
    .sort((a, b) => b.range.start - a.range.start);
  return dated.flatMap(({ year, entries, range }, at) => {
    const ends: number[] = [];
    for (let day = monthEnd(range.start); day < range.end; day = monthEnd(day + 1)) ends.push(day);
    if (year.lock) return ends;
    const saved = bankStatementsOf<StatementBalance>(year, bankId) || {};
    const compared = ends.filter((day) => saved[keyOfMonth(day)]);
    if (!compared.length) return [];
    const earlierYears = yearsWithoutGap(dated.slice(at + 1), range.start);
    const data = { year, transactions: entries, previousTransactions: earlierYears[0]?.entries || [], earlierYears };
    const items = bankItemsOfYear(data, range.start, bankId);
    return compared.filter((asOf) => {
      const { difference } = reconcile({
        items,
        openingBalance: bankOpenings(year)[bankId] || 0,
        asOf,
        statementBalance: Number(saved[keyOfMonth(asOf)].balance),
      });
      return Math.abs(difference || 0) < 0.005;
    });
  });
}

/** Of years sorted latest first, those that lead up to `start` one after the other. */
export function yearsWithoutGap<T extends { year: { year?: string } }>(years: T[], start: number): T[] {
  const out: T[] = [];
  let next = start;
  years.forEach((y) => {
    const range = getFinancialYearRange(y.year.year);
    if (range?.end !== next) return;
    out.push(y);
    next = range.start;
  });
  return out;
}

export interface BankOnDay {
  bank: BankAccount;
  recon: Reconciliation;
  /** Balances of the bank's own statement were typed for some month. */
  compared: boolean;
  /** The bank's balance on that day, as it was typed. */
  seen?: StatementBalance;
}

const PAPERS: Record<string, string> = { statement: "the bank statement", passbook: "the passbook", certificate: "the bank's certificate" };

/** "the bank's certificate, seen on 05/04/2026" */
export function paperWords(seen: StatementBalance | null | undefined): string {
  const paper = PAPERS[seen?.paper || ""] || "the bank statement or passbook";
  return seen?.seenOn ? `${paper}, seen on ${formatDate(seen.seenOn)}` : paper;
}

const keyOfMonth = (ms: number) => `${new Date(ms).getFullYear()}-${String(new Date(ms).getMonth() + 1).padStart(2, "0")}`;

/** Every account that was used in the year, as on the last moment `asOf`; the bank's balance only at a month's end. */
export function reconciliationsOn(data: YearBankData, chart: ChartConfig, yearStart: number, asOf: number): BankOnDay[] {
  const openings = bankOpenings(data.year);
  return bankAccountsOf(chart, data.transactions, openings)
    .filter((b) => openings[b.id] || data.transactions.some((t) => bankIdOf(t) === b.id))
    .map((bank) => {
      const typed = bankStatementsOf<StatementBalance>(data.year, bank.id) || {};
      const shown = monthEnd(asOf) === asOf ? typed[keyOfMonth(asOf)] : undefined;
      return {
        bank,
        recon: reconcile({
          items: bankItemsOfYear(data, yearStart, bank.id),
          openingBalance: openings[bank.id] || 0,
          asOf,
          statementBalance: shown ? Number(shown.balance) : null,
        }),
        compared: Object.keys(typed).length > 0,
        seen: shown,
      };
    });
}

export const ENTERED_LATER = "Add: in the bank by then, entered in the books under a later date (paid out: minus)";
export const RETURNED = "Cheques the bank returned this month (the receipt and its return cancel each other)";

/** A reconciliation on paper, in Word and in Excel. `several`: the society has more than one account. */
export function reconciliationTable({ bank, recon, seen }: Pick<BankOnDay, "bank" | "recon" | "seen">, society: string, several: boolean): ExcelTable {
  const line = (i: ReconItem): ExcelCell[] => [formatDate(i.date), i.particulars, i.chequeNumber || i.paymentRef || "", Math.abs(i.effect)];
  const part = (title: string, items: ReconItem[], total: number): ExcelCell[][] =>
    items.length ? [["", title, "", null], ...items.map(line), ["", "Together", "", total]] : [["", title, "", 0]];
  return {
    sheet: several ? `BRS ${bank.name}` : "BRS",
    title: [
      society,
      `Bank reconciliation as on ${formatDate(recon.asOf)}${several ? ` – ${bank.name}` : ""}`,
      ...(several && bank.number ? [`A/c no. ${bank.number}`] : []),
    ],
    columns: [
      { header: "Date", width: 12, nowrap: true },
      { header: "Particulars", width: 48 },
      { header: "Cheque / ref. no.", width: 16 },
      { header: "Amount (₹)", width: 16, money: true },
    ],
    rows: [
      ["", "Balance as per the bank book", "", recon.booksBalance],
      ...part("Add: paid by the society, not yet taken from the bank", recon.unpresented, recon.unpresentedTotal),
      ...part("Less: deposited, not yet credited by the bank", recon.uncredited, recon.uncreditedTotal),
      ...(recon.enteredLater.length
        ? [
            ["", ENTERED_LATER, "", null],
            ...recon.enteredLater.map((i) => [...line(i).slice(0, 3), i.effect]),
            ["", "Together", "", recon.enteredLaterTotal],
          ]
        : []),
      ...(recon.returned.length
        ? [
            ["", RETURNED, "", null],
            ...recon.returned.map((r) => [
              "",
              `${returnedWords(r)}: ${formatMoney(Math.abs(r.reversal.effect))}`,
              r.reversal.chequeNumber || "",
              null,
            ]),
          ]
        : []),
    ],
    footer: [
      ["", "Balance the bank should show", "", recon.expectedStatement],
      ...(recon.statementBalance === null
        ? []
        : [
            ["", `Balance as per ${paperWords(seen)}`, "", recon.statementBalance],
            ["", "Difference", "", recon.difference],
          ]),
    ],
    ...(recon.statementBalance === null ? { notes: ["The balance of the bank statement or passbook on this day isn't entered."] } : {}),
  };
}
