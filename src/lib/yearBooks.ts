/** A year's books from its records: the members' accounts, then the final accounts. */
import { type AccountsResult, type ChartConfig, buildAccounts } from "@/lib/accounts";
import { membersOfYear } from "@/lib/lockedMembers";
import {
  type DemandHead,
  type DuesMember,
  type MemberStatement,
  buildYearStatements,
  getFinancialYearRange,
  normaliseDemands,
  normaliseInterest,
  keepsOldDues,
} from "@/lib/memberDues";
import type { YearData, YearTransaction } from "@/lib/useYearData";

/** Each member's account in a year, and what was charged then. */
export function statementsOfYear(
  year: YearData,
  members: DuesMember[],
  transactions: YearTransaction[],
  legacyOpening: Record<string, number> = {},
): { statements: Map<string, MemberStatement>; demands: DemandHead[] } {
  const demands = normaliseDemands(year);
  return {
    demands,
    statements: buildYearStatements({
      members: membersOfYear(year, members),
      yearLabel: year.year,
      demands,
      memberDues: year.memberDues || {},
      legacyOpeningByName: legacyOpening,
      transactions,
      interest: normaliseInterest(year.interest),
      asLocked: keepsOldDues(year),
    }),
  };
}

/** A year's final accounts; null when its dates can't be read from its name. */
export function accountsOfYear(
  year: YearData | null | undefined,
  transactions: YearTransaction[],
  members: { statements: Map<string, MemberStatement>; demands: DemandHead[] },
  chart: ChartConfig,
  now: number,
): AccountsResult | null {
  const range = getFinancialYearRange(year?.year);
  if (!year || !range) return null;
  return buildAccounts({
    yearStart: range.start,
    yearEnd: range.end,
    now,
    bankOpening: Number(year.bankOpeningBalance) || 0,
    bankOpenings: year.bankOpenings,
    cashOpening: Number(year.cashOpeningBalance) || 0,
    transactions,
    statements: members.statements,
    demands: members.demands,
    chart,
    opening: year.openingBalances,
    journals: year.journals,
  });
}
