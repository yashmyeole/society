"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ref, get } from "firebase/database";
import { db } from "@/lib/firebase";
import { useYearAccess } from "@/context/SocietyAccess";
import { loadSocietyRecords, loadYearTransactions } from "@/lib/access";
import { activeEntries } from "@/lib/entries";
import {
  type DemandHead,
  type DuesMember,
  type DuesTransaction,
  type InterestSettings,
  type MemberDuesRecord,
  type MemberStatement,
  buildYearStatements,
  decodeDbKey,
  findPreviousYear,
  normaliseDemands,
  normaliseInterest,
} from "@/lib/memberDues";
import { type SocietyProfile, normaliseSociety } from "@/lib/society";
import type { IssuedBills } from "@/lib/reports";
import type { OpeningItem } from "@/lib/brs";

export interface YearData {
  id: string;
  year: string;
  societyId?: string;
  userId?: string;
  createdAt?: number;
  bankOpeningBalance?: number;
  cashOpeningBalance?: number;
  demands?: Record<string, unknown>;
  maintenance?: unknown;
  memberDues?: Record<string, MemberDuesRecord>;
  interest?: unknown;
  /** Bills issued per month ("2026-03"). */
  issuedBills?: Record<string, IssuedBills>;
  /** Bank statement balance per month end ("2026-03"). */
  brs?: Record<string, { balance: number; savedAt?: number; byEmail?: string; source?: string }>;
  /** Uncleared cheques from before the first year kept in the app. */
  brsOpening?: Record<string, Omit<OpeningItem, "id">>;
  lock?: unknown;
}

export interface YearMember extends DuesMember {
  contactNumber: string;
}

export interface YearTransaction extends DuesTransaction {
  userId?: string;
  createdAt?: number;
  cancelled?: { at: number; reason?: string; by?: string } | null;
}

interface MemberRecord {
  name?: string;
  wing?: string;
  flatNumber?: string;
  contactNumber?: string;
  societyId?: string;
  userId?: string;
  joinDate?: number | null;
  exitDate?: number | null;
  previousMemberId?: string | null;
  nextMemberId?: string | null;
  transferBalance?: DuesMember["transferBalance"];
}

/**
 * Everything the year's reports need, loaded once: society details, the
 * year and the year before it, members, entries and the year's statements
 * (with interest on late payment, when the society has set a rate).
 */
export function useYearData(societyId: string, yearId: string) {
  const { ownerId } = useYearAccess();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [society, setSociety] = useState<SocietyProfile>(normaliseSociety(null));
  const [year, setYear] = useState<YearData | null>(null);
  const [previousYear, setPreviousYear] = useState<YearData | null>(null);
  const [members, setMembers] = useState<YearMember[]>([]);
  const [allTransactions, setAllTransactions] = useState<YearTransaction[]>([]);
  const [legacyOpening, setLegacyOpening] = useState<Record<string, number>>({});
  const [version, setVersion] = useState(0);

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!ownerId || !societyId || !yearId) return;
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        setError("");
        const [societySnap, years, memberRecords] = await Promise.all([
          get(ref(db, `societies/${societyId}`)),
          loadSocietyRecords<Omit<YearData, "id">>("financialYears", societyId, ownerId),
          loadSocietyRecords<MemberRecord>("members", societyId, ownerId),
        ]);
        if (cancelled) return;

        setSociety(normaliseSociety(societySnap.exists() ? societySnap.val() : null));

        const yearList: YearData[] = years.map((y) => ({ ...y, year: y.year || "" }));
        const current = yearList.find((y) => y.id === yearId) || null;
        const previous = current ? findPreviousYear(yearList, current) || null : null;
        setYear(current);
        setPreviousYear(previous);

        setMembers(
          memberRecords.map((m) => ({
            id: m.id,
            name: m.name || "",
            wing: m.wing || "",
            flatNumber: m.flatNumber || "",
            contactNumber: m.contactNumber || "",
            joinDate: m.joinDate ?? null,
            exitDate: m.exitDate ?? null,
            previousMemberId: m.previousMemberId ?? null,
            nextMemberId: m.nextMemberId ?? null,
            transferBalance: m.transferBalance ?? null,
          })),
        );

        const records = await loadYearTransactions<Omit<YearTransaction, "id">>(
          [yearId, previous?.id],
          ownerId,
        );
        if (cancelled) return;
        const list: YearTransaction[] = records.map((t) => ({
          ...t,
          amount: Number(t.amount) || 0,
          date: t.date || 0,
        }));
        list.sort((a, b) => a.date - b.date);
        setAllTransactions(list);

        try {
          const legacySnap = await get(ref(db, `personOpeningBalances/${societyId}/${yearId}`));
          const legacy: Record<string, number> = {};
          if (legacySnap.exists()) {
            Object.entries(legacySnap.val() as Record<string, number>).forEach(([name, value]) => {
              legacy[decodeDbKey(name)] = Number(value) || 0;
            });
          }
          if (!cancelled) setLegacyOpening(legacy);
        } catch {
          // Not readable with the current rules: nothing to use.
        }
      } catch (e) {
        console.error("Error loading year data:", e);
        if (!cancelled) setError("Couldn't load this financial year. Please refresh the page.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ownerId, societyId, yearId, version]);

  /** This year's entries, cancelled receipts included (for receipt numbers). */
  const yearEntries = useMemo(
    () => allTransactions.filter((t) => t.yearId === yearId),
    [allTransactions, yearId],
  );
  /** Entries that count (cancelled receipts left out). */
  const transactions = useMemo(() => activeEntries(yearEntries), [yearEntries]);
  const previousTransactions = useMemo(
    () =>
      previousYear
        ? activeEntries(allTransactions.filter((t) => t.yearId === previousYear.id))
        : [],
    [allTransactions, previousYear],
  );
  const demands: DemandHead[] = useMemo(() => normaliseDemands(year), [year]);
  const interest: InterestSettings = useMemo(() => normaliseInterest(year?.interest), [year]);

  const statements: Map<string, MemberStatement> = useMemo(
    () =>
      buildYearStatements({
        members,
        yearLabel: year?.year,
        demands,
        memberDues: year?.memberDues || {},
        legacyOpeningByName: legacyOpening,
        transactions,
        interest,
      }),
    [members, year, demands, legacyOpening, transactions, interest],
  );

  return {
    loading,
    error,
    reload,
    society,
    year,
    previousYear,
    members,
    transactions,
    yearEntries,
    previousTransactions,
    legacyOpening,
    demands,
    interest,
    statements,
  };
}
