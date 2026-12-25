"use client";

import type { ReactNode } from "react";
import { YearAccessProvider, useYearAccess } from "@/context/SocietyAccess";
import { financialYearLabel } from "@/lib/brs";

/**
 * Date fields that open in the financial year of `day` and complete "15/7"
 * to it, and not to the year on screen: the reply to an audit and the annual
 * meeting come in the year after the one they belong to.
 */
export function DatesIn({ day, children }: { day: number; children: ReactNode }) {
  const access = useYearAccess();
  return <YearAccessProvider value={{ ...access, yearLabel: financialYearLabel(day) }}>{children}</YearAccessProvider>;
}
