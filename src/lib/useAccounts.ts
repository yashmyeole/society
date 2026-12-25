"use client";

import { useMemo, useState } from "react";
import { type AccountsResult, type ChartConfig, chartOfYear } from "@/lib/accounts";
import type { DemandHead, MemberStatement } from "@/lib/memberDues";
import { lastYearShown } from "@/lib/lockedYear";
import type { useYearData } from "@/lib/useYearData";
import { accountsOfYear, statementsOfYear } from "@/lib/yearBooks";

type YearDataResult = ReturnType<typeof useYearData>;

/** The heads setup a year's accounts use: frozen with the lock, else the society's. */
export function chartFor(data: YearDataResult, which: "current" | "previous" = "current"): ChartConfig {
  return chartOfYear(which === "current" ? data.year : data.previousYear, data.chart);
}

/** Final accounts of the year being viewed. */
export function useAccounts(data: YearDataResult): AccountsResult | null {
  const [now] = useState(() => Date.now());
  const chart = chartFor(data);
  return useMemo(
    () => accountsOfYear(data.year, data.transactions, { statements: data.statements, demands: data.demands }, chart, now),
    [data.year, data.transactions, data.statements, data.demands, chart, now],
  );
}

/** Each member's account in the year before, and what was charged then. */
export function usePreviousStatements(data: YearDataResult): { statements: Map<string, MemberStatement>; demands: DemandHead[] } | null {
  return useMemo(
    () => (data.previousYear ? statementsOfYear(data.previousYear, data.members, data.previousTransactions, data.previousLegacyOpening) : null),
    [data.previousYear, data.members, data.previousTransactions, data.previousLegacyOpening],
  );
}

/** The books of the year before as they are kept in the app, entered in full or not. */
export function usePreviousBooks(data: YearDataResult): AccountsResult | null {
  const [now] = useState(() => Date.now());
  const chart = chartFor(data, "previous");
  const members = usePreviousStatements(data);
  return useMemo(
    () => (members ? accountsOfYear(data.previousYear, data.previousTransactions, members, chart, now) : null),
    [data.previousYear, data.previousTransactions, members, chart, now],
  );
}

/** Final accounts of the year before, for the "last year" column; null when it has none (lastYearShown). */
export function usePreviousAccounts(data: YearDataResult): AccountsResult | null {
  const [now] = useState(() => Date.now());
  const books = usePreviousBooks(data);
  const chart = chartFor(data);
  return useMemo(
    () => lastYearShown({ year: data.year, previousYear: data.previousYear, books, statements: data.statements, chart, now }),
    [books, data.year, data.previousYear, data.statements, chart, now],
  );
}
