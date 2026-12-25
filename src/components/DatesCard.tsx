"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { get, ref } from "firebase/database";
import { Icon } from "@/components/Icon";
import { Section } from "@/components/ui";
import { useYearAccess } from "@/context/SocietyAccess";
import { loadSocietyRecords, loadYearTransactions } from "@/lib/access";
import { type ChartConfig, type FixedDeposit, fixedDeposits } from "@/lib/accounts";
import { formatDate } from "@/lib/dateFormat";
import { activeEntries } from "@/lib/entries";
import { db } from "@/lib/firebase";
import { findPreviousYear, getFinancialYearRange } from "@/lib/memberDues";
import { societyRecords } from "@/lib/societyRecords";
import { type TdsEntry, openingTds, tdsOfYear } from "@/lib/tds";
import type { YearData } from "@/lib/useYearData";
import { type DateRow, daysAway, isForEveryState, nearDates, otherStateText, yearDates } from "@/lib/yearDates";

type NearDate = DateRow & { year: YearData };

async function loadNearDates(societyId: string, yearId: string, ownerId: string, now: number): Promise<NearDate[]> {
  const [snap, years] = await Promise.all([
    get(ref(db, `societies/${societyId}`)),
    loadSocietyRecords<YearData>("financialYears", societyId, ownerId),
  ]);
  const year = years.find((y) => y.id === yearId);
  if (!year) return [];
  const society = (snap.val() || {}) as { state?: string; accounts?: ChartConfig; fds?: Record<string, Omit<FixedDeposit, "id">>; vendors?: object };
  const previous = findPreviousYear(years, year);
  const next = years.find((y) => findPreviousYear(years, y)?.id === yearId);
  // While a year runs, the audit, meeting and returns of the one before it fall due.
  const running = now < (getFinancialYearRange(year.year)?.end ?? 0);
  const loaded = [year, running ? previous : next].filter((y) => !!y);
  // Tax that was owed before is paid first: back to a year that says what it began with.
  for (let first = running && previous ? previous : year; openingTds(first) === null; ) {
    const before = findPreviousYear(years, first);
    if (!before || loaded.includes(before)) break;
    loaded.push(before);
    first = before;
  }
  const entries = society.vendors
    ? activeEntries(await loadYearTransactions<Omit<TdsEntry, "id"> & { yearId?: string }>(loaded.map((y) => y.id), ownerId))
    : [];
  const withEntries = loaded.map((of) => ({ year: of, entries: entries.filter((t) => t.yearId === of.id) }));
  const same = { now, records: societyRecords(society.accounts), fds: fixedDeposits(society.fds) };
  const listOf = (of: YearData, followed: boolean) =>
    yearDates({ year: of, followed, tds: tdsOfYear(of.year, withEntries, now), ...same }).map((row) => ({ ...row, year: of }));
  const rows = nearDates([...listOf(year, !!next), ...(running && previous ? listOf(previous, true) : [])], now);
  return otherStateText(society.state) ? rows.filter(isForEveryState) : rows;
}

/** The next two dates to keep, for the Summary page: nothing when none comes up. */
export function DatesCard({ societyId, yearId }: { societyId: string; yearId: string }) {
  const { ownerId } = useYearAccess();
  const [now] = useState(() => Date.now());
  const [near, setNear] = useState<{ yearId: string; rows: NearDate[] } | null>(null);

  useEffect(() => {
    if (!ownerId) return;
    let cancelled = false;
    loadNearDates(societyId, yearId, ownerId, now)
      .then((rows) => {
        if (!cancelled) setNear({ yearId, rows });
      })
      .catch((e) => console.error("Error loading the dates to keep:", e));
    return () => {
      cancelled = true;
    };
  }, [societyId, yearId, ownerId, now]);

  if (near?.yearId !== yearId || !near.rows.length) return null;
  const listOf = (id: string) => `/society/${societyId}/year/${id}/dates`;
  const missed = near.rows.filter((r) => r.state === "late");

  return (
    <Section
      flush
      title="Dates to keep"
      actions={
        <Link href={listOf(yearId)} className="btn btn-ghost btn-sm">
          See all <Icon name="arrowRight" />
        </Link>
      }
    >
      <ul className="divide-y divide-slate-100">
        {near.rows
          .filter((r) => r.state === "next")
          .slice(0, 2)
          .map((row) => (
            <li key={`${row.year.id}-${row.id}`} className="flex flex-col gap-x-4 px-4 py-3 sm:flex-row sm:items-baseline sm:px-5">
              <p className="shrink-0 sm:w-48">
                <span className="font-semibold text-slate-900">{row.by && formatDate(row.by)}</span>{" "}
                <span className="text-sm text-slate-600">{row.by && daysAway(row.by, now)}</span>
              </p>
              <Link href={listOf(row.year.id)} className="min-w-0 text-slate-900 hover:underline">
                {row.what}
                {row.year.id !== yearId && ` (FY ${row.year.year})`}
              </Link>
            </li>
          ))}
        {missed.length > 0 && (
          <li className="px-4 py-3 text-sm text-amber-800 sm:px-5">
            {missed.length === 1 ? `The day has passed for: ${missed[0].what} (${formatDate(missed[0].by || 0)}).` : `The day has passed for ${missed.length} more.`}{" "}
            <Link href={listOf(missed[0].year.id)} className="link">
              See the list
            </Link>
          </li>
        )}
      </ul>
    </Section>
  );
}
