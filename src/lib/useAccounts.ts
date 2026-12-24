"use client";

import { useMemo, useState } from "react";
import { type AccountsResult, type ChartConfig, buildAccounts, chartOfYear } from "@/lib/accounts";
import {
  type DemandHead,
  type MemberStatement,
  buildYearStatements,
  getFinancialYearRange,
  normaliseDemands,
  normaliseInterest,
} from "@/lib/memberDues";
import type { useYearData } from "@/lib/useYearData";

type YearDataResult = ReturnType<typeof useYearData>;

/** The heads setup a year's accounts use: frozen with the lock, else the society's. */
export function chartFor(data: YearDataResult, which: "current" | "previous" = "current"): ChartConfig {
  return chartOfYear(which === "current" ? data.year : data.previousYear, data.chart);
}

/** Final accounts of the year being viewed. */
export function useAccounts(data: YearDataResult): AccountsResult | null {
  const [now] = useState(() => Date.now());
  const chart = chartFor(data);
  return useMemo(() => {
    const range = getFinancialYearRange(data.year?.year);
    if (!range || !data.year) return null;
    return buildAccounts({
      yearStart: range.start,
      yearEnd: range.end,
      now,
      bankOpening: Number(data.year.bankOpeningBalance) || 0,
      bankOpenings: data.year.bankOpenings,
      cashOpening: Number(data.year.cashOpeningBalance) || 0,
      transactions: data.transactions,
      statements: data.statements,
      demands: data.demands,
      chart,
      opening: data.year.openingBalances,
      journals: data.year.journals,
    });
  }, [data.year, data.transactions, data.statements, data.demands, chart, now]);
}

/** Each member's account in the year before, and what was charged then. */
export function usePreviousStatements(data: YearDataResult): { statements: Map<string, MemberStatement>; demands: DemandHead[] } | null {
  return useMemo(() => {
    const prev = data.previousYear;
    if (!prev) return null;
    const demands = normaliseDemands(prev);
    return {
      demands,
      statements: buildYearStatements({
        members: data.members,
        yearLabel: prev.year,
        demands,
        memberDues: prev.memberDues || {},
        legacyOpeningByName: data.previousLegacyOpening,
        transactions: data.previousTransactions,
        interest: normaliseInterest(prev.interest),
      }),
    };
  }, [data.previousYear, data.members, data.previousTransactions, data.previousLegacyOpening]);
}

/** Final accounts of the year before (for bringing balances forward). */
export function usePreviousAccounts(data: YearDataResult): AccountsResult | null {
  const [now] = useState(() => Date.now());
  const chart = chartFor(data, "previous");
  const members = usePreviousStatements(data);
  return useMemo(() => {
    const prev = data.previousYear;
    const range = getFinancialYearRange(prev?.year);
    if (!prev || !range || !members) return null;
    return buildAccounts({
      yearStart: range.start,
      yearEnd: range.end,
      now,
      bankOpening: Number(prev.bankOpeningBalance) || 0,
      bankOpenings: prev.bankOpenings,
      cashOpening: Number(prev.cashOpeningBalance) || 0,
      transactions: data.previousTransactions,
      statements: members.statements,
      demands: members.demands,
      chart,
      opening: prev.openingBalances,
      journals: prev.journals,
    });
  }, [data.previousYear, data.previousTransactions, members, chart, now]);
}
