/**
 * What a new financial year starts with: the closing figures of the year
 * before it. Everything a balance sheet carries goes along (cash, each bank
 * account, funds, assets after their depreciation, deposits, unpaid bills,
 * what each member owes), and the depreciation rates. The balance of the
 * Income & Expenditure A/c isn't copied: it is what makes the two sides
 * equal, so it can't come out differently.
 *
 * It is a copy, made once: when the older year is corrected later, the new
 * year says so and offers to copy again (openingDifferences and
 * openingBookDifferences in accounts.ts).
 *
 * Income, expenditure, charges to members and the budget belong to their own
 * year and start afresh.
 */
import {
  type AccountsResult,
  type ChartConfig,
  type OpeningBalanceItem,
  SYSTEM_ACCOUNTS,
  accountInfo,
  chartOfYear,
  closingAsOpening,
  closingGeneralFund,
  isDebitNature,
  notLinkedForward,
  openingBookDifferences,
  openingDifferences,
} from "@/lib/accounts";
import { type RatesOfYear, ratesOf } from "@/lib/assets";
import { MAIN_BANK, bankBalances, bankOpenings, isBankLedger } from "@/lib/banks";
import { cashBalances } from "@/lib/cash";
import { formatDate } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";
import {
  type DemandHead,
  type DuesMember,
  type MemberStatement,
  type MembersCarriedForward,
  hasAnyDemand,
  membersCarriedForward,
} from "@/lib/memberDues";
import { isMembersMoney } from "@/lib/openingDues";
import type { YearData, YearTransaction } from "@/lib/useYearData";
import { accountsOfYear, statementsOfYear } from "@/lib/yearBooks";

export interface CarriedForward {
  cash: number;
  /** Closing balance of each bank account (account id → amount). */
  banks: Record<string, number>;
  /** Everything else in the balance sheet, besides the members. */
  items: OpeningBalanceItem[];
  /** null: nothing was charged to members last year, so every payment would look like an advance. */
  members: MembersCarriedForward | null;
  rates: RatesOfYear;
}

export function carriedForward({
  last,
  accounts,
  transactions,
  statements,
  demands,
  members,
  chart,
  yearLabel,
}: {
  /** The year before, and its books. */
  last: YearData;
  accounts: AccountsResult;
  transactions: YearTransaction[];
  statements: Map<string, MemberStatement>;
  demands: DemandHead[];
  members: DuesMember[];
  chart: ChartConfig;
  /** The year that starts. */
  yearLabel: string;
}): CarriedForward {
  return {
    cash: cashBalances(transactions, { cash: last.cashOpeningBalance }).cash,
    banks: bankBalances(transactions, bankOpenings(last)),
    items: closingAsOpening(accounts, last.journals),
    members: hasAnyDemand(demands) ? membersCarriedForward(members, yearLabel, statements, demands) : null,
    rates: ratesOf(chart, last),
  };
}

/** The fields of a new financialYears/{id} record that hold it. Nil balances are left out. */
export function openingFields(carried: CarriedForward, newKey: () => string): Partial<Record<keyof YearData, unknown>> {
  const { [MAIN_BANK]: main = 0, ...others } = carried.banks;
  const banks = Object.fromEntries(Object.entries(others).filter(([, amount]) => amount));
  const dues = Object.entries(carried.members?.dues || {}).filter(([, d]) => d.openingDue || d.openingInterest);
  const some = <T>(value: Record<string, T>) => (Object.keys(value).length ? value : undefined);
  const fields: Partial<Record<keyof YearData, unknown>> = {
    cashOpeningBalance: carried.cash || undefined,
    bankOpeningBalance: main || undefined,
    bankOpenings: some(banks),
    openingBalances: some(Object.fromEntries(carried.items.map((item) => [newKey(), item]))),
    memberDues: some(Object.fromEntries(dues)),
    depreciationRates: some(carried.rates),
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}

/** The same from the records of the year before, as "Add financial year" reads them. */
export function carriedFromRecords(
  records: {
    /** The society's setup of heads, funds and assets. */
    chart: ChartConfig;
    year: YearData;
    members: DuesMember[];
    transactions: YearTransaction[];
    legacyOpening: Record<string, number>;
  },
  yearLabel: string,
  now = Date.now(),
): CarriedForward | null {
  const { year: last, members, transactions } = records;
  const chart = chartOfYear(last, records.chart);
  const { statements, demands } = statementsOfYear(last, members, transactions, records.legacyOpening);
  const accounts = accountsOfYear(last, transactions, { statements, demands }, chart, now);
  return accounts && carriedForward({ last, accounts, transactions, statements, demands, members, chart, yearLabel });
}

// ---------------------------------------------------------------------------
// Last year's closing beside this year's opening
// ---------------------------------------------------------------------------

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;

/** openingFrom of a year whose opening figures were typed from a printed balance sheet. */
export const TYPED_OPENINGS = "typed";

type YearWithOpenings = Partial<Pick<YearData, "createdAt" | "cashOpeningBalance" | "openingBalances" | "openingFrom" | "bankOpeningBalance" | "bankOpenings" | "memberDues">>;

/**
 * It is known that this year's opening figures were typed from a printed
 * (audited) balance sheet, not brought forward. They then outrank the books
 * of the year before: when the two differ, those aren't entered in full yet,
 * or not right.
 */
export function openingsTyped(year: YearWithOpenings): boolean {
  // Bringing forward leaves the Income & Expenditure A/c to be worked out.
  if (Object.values(year.openingBalances || {}).some((o) => o?.account === "generalFund")) return true;
  return year.openingFrom === TYPED_OPENINGS;
}

/**
 * It can't be known: the older year was added after this one had its figures,
 * and those of years from before openingFrom was kept may have been brought
 * forward since, or typed. Then only the treasurer can say (OpeningsQuestion).
 */
export function openingsUnsure(year: YearWithOpenings, last: Pick<YearData, "id" | "createdAt">): boolean {
  if (openingsTyped(year) || year.openingFrom === last.id) return false;
  const any =
    Object.keys(year.openingBalances || {}).length > 0 ||
    [year.cashOpeningBalance, ...Object.values(bankOpenings(year as YearData)), ...Object.values(year.memberDues || {}).map((d) => d?.openingDue)].some(
      (n) => Number(n),
    );
  // A year added after the one before it was filled in from it.
  return any && (last.createdAt ?? 0) > (year.createdAt ?? 0);
}

export interface ClosingAndOpening {
  account: string;
  name: string;
  side: "liabilities" | "assets";
  /** What last year closed with, and what this year starts with: in the direction of its side. */
  closing: number;
  opening: number;
  /** Opening less closing. */
  difference: number;
}

/**
 * Every balance last year closed with, or this year starts with, side by
 * side: liabilities, assets, then the Income & Expenditure A/c.
 */
export function openingAgainstClosing(previous: AccountsResult, current: AccountsResult, chart?: ChartConfig): ClosingAndOpening[] {
  const lines = new Map<string, { closing: number; opening: number }>();
  // Debits are positive here. Members' dues or advances as one amount and in the members' list are the same money.
  const add = (id: string, part: "closing" | "opening", amount: number) => {
    const account = isMembersMoney(accountInfo(id, chart)) ? "members" : id;
    const line = lines.get(account) || { closing: 0, opening: 0 };
    lines.set(account, { ...line, [part]: round2(line[part] + amount) });
  };
  const counts = (id: string) => id !== "generalFund" && !/^(inc|exp):/.test(id);
  previous.balances.forEach((r, id) => counts(id) && add(id, "closing", id === "members" ? r.closing - previous.members.unlinked : r.closing));
  const notLinked = notLinkedForward(previous);
  if (notLinked) add(notLinked.account, "closing", notLinked.account === "notLinked" ? -notLinked.amount : notLinked.amount);
  current.balances.forEach((r, id) => counts(id) && add(id, "opening", r.opening));

  // Last year kept as one bank account, shared between several since: compared together.
  const banks = [...lines.keys()].filter(isBankLedger);
  const apart = (id: string) => Math.abs((lines.get(id)?.opening || 0) - (lines.get(id)?.closing || 0)) > 0.004;
  if (banks.some(apart) && !openingBookDifferences(previous, current, chart).some((d) => isBankLedger(d.account))) {
    banks.forEach((id) => {
      const line = lines.get(id);
      lines.delete(id);
      add("bank", "closing", line?.closing || 0);
      add("bank", "opening", line?.opening || 0);
    });
  }

  const order = Object.keys(SYSTEM_ACCOUNTS);
  const rows = [...lines].flatMap(([account, line]): ClosingAndOpening[] => {
    if (Math.abs(line.closing) < 0.005 && Math.abs(line.opening) < 0.005) return [];
    const info = accountInfo(account, chart);
    const asset = isDebitNature(info.type);
    const [closing, opening] = [line.closing, line.opening].map((n) => round2(asset ? n : -n));
    const name = account === "members" ? "Members' dues less advances" : info.name;
    return [{ account, name, side: asset ? "assets" : "liabilities", closing, opening, difference: round2(opening - closing) }];
  });
  const place = (r: ClosingAndOpening) => {
    const at = order.indexOf(isBankLedger(r.account) ? "bank" : r.account);
    // The society's own: funds after the reserve fund, other items before what is unpaid, or owed by members.
    const own = /^(fund|reserve):/.test(r.account) ? order.indexOf("reserveFund") + 0.5 : order.indexOf(r.side === "assets" ? "members" : "payables") - 0.5;
    return (r.side === "assets" ? 1000 : 0) + (at < 0 ? own : at);
  };
  rows.sort((a, b) => place(a) - place(b));
  const closing = closingGeneralFund(previous);
  const opening = current.openingGeneralFund;
  return [
    ...rows,
    { account: "generalFund", name: "Income & Expenditure A/c", side: "liabilities", closing, opening, difference: round2(opening - closing) },
  ];
}

/**
 * What differs, as Final accounts lists it: opening balances, and what comes
 * from the cash book and the members' accounts. A part of last year's dues in
 * one amount that was entered for a member makes the one less and the other
 * more: that is no difference while the two together are what it closed with.
 */
export function openingsApart(previous: AccountsResult, current: AccountsResult, opening: Record<string, OpeningBalanceItem> | null | undefined, chart?: ChartConfig) {
  const items = openingDifferences(previous, opening, chart);
  const books = openingBookDifferences(previous, current, chart);
  const dues = openingAgainstClosing(previous, current, chart).find((r) => r.account === "members");
  if (!books.some((d) => d.account === "members") || Math.abs(dues?.difference || 0) > 0.004) return { items, books };
  return { items: items.filter((d) => !isMembersMoney(accountInfo(d.account, chart))), books: books.filter((d) => d.account !== "members") };
}

/** They agree. Paise don't count: a printed balance sheet is often in whole rupees. */
export const closesWithOpenings = (rows: ClosingAndOpening[]): boolean => rows.every((r) => Math.abs(r.difference) < 1);

// ---------------------------------------------------------------------------
// Receipts linked to no member
// ---------------------------------------------------------------------------

/** The entries that went to the members' account and are in no member's ledger. */
export function notLinkedEntries<T extends { id: string }>(
  accounts: AccountsResult,
  statements: Map<string, MemberStatement>,
  entries: T[],
): T[] {
  if (Math.abs(accounts.members.unlinked) < 0.005) return [];
  const listed = new Set(Array.from(statements.values()).flatMap((s) => s.rows.map((r) => r.key)));
  const ids = new Set(
    accounts.postings
      .filter((p) => p.source === "entry" && !listed.has(p.ref) && p.lines.some((l) => l.account === "members"))
      .map((p) => p.ref),
  );
  return entries.filter((t) => ids.has(t.id));
}

/** "receipt no. 12 of 03/05/2025, Old Owner, ₹700.00; …" */
export function notLinkedText(
  entries: Array<{ date: number; amount: number; receiptNumber?: string; memberName?: string; type?: string; transactionType?: string }>,
): string {
  const shown = entries.slice(0, 5).map((t) => {
    const what = t.transactionType === "expense" ? "payment" : t.type === "debit" ? "reversal" : "receipt";
    return `${what}${t.receiptNumber ? ` no. ${t.receiptNumber}` : ""} of ${formatDate(t.date)}, ${t.memberName?.trim() || "no name"}, ${formatMoney(Number(t.amount) || 0)}`;
  });
  return `${shown.join("; ")}${entries.length > 5 ? `; and ${entries.length - 5} more` : ""}`;
}
