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
import { type AccountsResult, type ChartConfig, type OpeningBalanceItem, chartOfYear, closingAsOpening } from "@/lib/accounts";
import { type RatesOfYear, ratesOf } from "@/lib/assets";
import { MAIN_BANK, bankBalances, bankOpenings } from "@/lib/banks";
import { cashBalances } from "@/lib/cash";
import {
  type DemandHead,
  type DuesMember,
  type MemberStatement,
  type MembersCarriedForward,
  hasAnyDemand,
  membersCarriedForward,
} from "@/lib/memberDues";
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
