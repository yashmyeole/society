"use client";

import { useMemo, useState } from "react";
import { type AccountsResult, type ChartConfig, buildAccounts, chartOfYear } from "@/lib/accounts";
import {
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

/** Final accounts of the year before (for bringing balances forward). */
export function usePreviousAccounts(data: YearDataResult): AccountsResult | null {
  const [now] = useState(() => Date.now());
  const chart = chartFor(data, "previous");
  return useMemo(() => {
    const prev = data.previousYear;
    const range = getFinancialYearRange(prev?.year);
    if (!prev || !range) return null;
    const demands = normaliseDemands(prev);
    const statements = buildYearStatements({
      members: data.members,
      yearLabel: prev.year,
      demands,
      memberDues: prev.memberDues || {},
      legacyOpeningByName: data.previousLegacyOpening,
      transactions: data.previousTransactions,
      interest: normaliseInterest(prev.interest),
    });
    return buildAccounts({
      yearStart: range.start,
      yearEnd: range.end,
      now,
      bankOpening: Number(prev.bankOpeningBalance) || 0,
      bankOpenings: prev.bankOpenings,
      cashOpening: Number(prev.cashOpeningBalance) || 0,
      transactions: data.previousTransactions,
      statements,
      demands,
      chart,
      opening: prev.openingBalances,
      journals: prev.journals,
    });
  }, [data.previousYear, data.members, data.previousTransactions, data.previousLegacyOpening, chart, now]);
}
