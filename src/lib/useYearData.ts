"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ref, get } from "firebase/database";
import { db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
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

export interface YearData {
  id: string;
  year: string;
  createdAt?: number;
  bankOpeningBalance?: number;
  cashOpeningBalance?: number;
  demands?: Record<string, unknown>;
  maintenance?: unknown;
  memberDues?: Record<string, MemberDuesRecord>;
  interest?: unknown;
}

export interface YearMember extends DuesMember {
  contactNumber: string;
}

export interface YearTransaction extends DuesTransaction {
  userId?: string;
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
  const { user } = useAuth();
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
    if (!user || !societyId || !yearId) return;
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        setError("");
        const [societySnap, yearsSnap, membersSnap, transSnap] = await Promise.all([
          get(ref(db, `societies/${societyId}`)),
          get(ref(db, "financialYears")),
          get(ref(db, "members")),
          get(ref(db, "transactions")),
        ]);
        if (cancelled) return;

        setSociety(normaliseSociety(societySnap.exists() ? societySnap.val() : null));

        const years: YearData[] = [];
        if (yearsSnap.exists()) {
          Object.entries(
            yearsSnap.val() as Record<string, Omit<YearData, "id"> & { societyId?: string; userId?: string }>,
          ).forEach(([id, y]) => {
            if (y.societyId === societyId && y.userId === user.uid) {
              years.push({ ...y, id, year: y.year || "" });
            }
          });
        }
        const current = years.find((y) => y.id === yearId) || null;
        setYear(current);
        setPreviousYear(current ? findPreviousYear(years, current) || null : null);

        const memberList: YearMember[] = [];
        if (membersSnap.exists()) {
          Object.entries(membersSnap.val() as Record<string, MemberRecord>).forEach(
            ([id, m]) => {
              if (m.societyId === societyId && m.userId === user.uid) {
                memberList.push({
                  id,
                  name: m.name || "",
                  wing: m.wing || "",
                  flatNumber: m.flatNumber || "",
                  contactNumber: m.contactNumber || "",
                  joinDate: m.joinDate ?? null,
                  exitDate: m.exitDate ?? null,
                  previousMemberId: m.previousMemberId ?? null,
                  nextMemberId: m.nextMemberId ?? null,
                  transferBalance: m.transferBalance ?? null,
                });
              }
            },
          );
        }
        setMembers(memberList);

        const list: YearTransaction[] = [];
        if (transSnap.exists()) {
          Object.entries(
            transSnap.val() as Record<string, Omit<YearTransaction, "id">>,
          ).forEach(([id, t]) => {
            if (t.societyId === societyId && t.userId === user.uid) {
              list.push({ ...t, id, amount: Number(t.amount) || 0, date: t.date || 0 });
            }
          });
        }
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
  }, [user, societyId, yearId, version]);

  const transactions = useMemo(
    () => allTransactions.filter((t) => t.yearId === yearId),
    [allTransactions, yearId],
  );
  const previousTransactions = useMemo(
    () => (previousYear ? allTransactions.filter((t) => t.yearId === previousYear.id) : []),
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
    previousTransactions,
    legacyOpening,
    demands,
    interest,
    statements,
  };
}
