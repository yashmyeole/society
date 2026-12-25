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
  getFinancialYearRange,
  normaliseDemands,
  normaliseInterest,
  keepsOldDues,
} from "@/lib/memberDues";
import { type SocietyProfile, normaliseSociety } from "@/lib/society";
import type { IssuedBills } from "@/lib/reports";
import type { OpeningItem } from "@/lib/brs";
import { yearsWithoutGap } from "@/lib/bankYear";
import { type ChartConfig, type FixedDeposit, type Journal, type OpeningBalanceItem, chartOfYear, fixedDeposits } from "@/lib/accounts";
import type { AuditorDetails } from "@/lib/auditor";
import type { Vendor } from "@/lib/tds";
import type { YearBudget } from "@/lib/budget";
import type { LastYearFigures } from "@/lib/finalStatements";
import { membersOfYear } from "@/lib/lockedMembers";
import { type YearToLock, societyOfBooks } from "@/lib/lockedYear";
import type { MemberRegister } from "@/lib/registers";
import type { SentMark } from "@/lib/send";

/** A month-end balance read off the bank's own statement. */
export interface StatementBalance {
  balance: number;
  savedAt?: number;
  byEmail?: string;
  source?: string;
  /** Where it was read: "statement", "passbook" or "certificate" of the bank. */
  paper?: string | null;
  /** The day that paper was seen. */
  seenOn?: number | null;
}

export interface YearData {
  id: string;
  year: string;
  societyId?: string;
  userId?: string;
  createdAt?: number;
  bankOpeningBalance?: number;
  /** Opening balances of the bank accounts added later (see banks.ts). */
  bankOpenings?: Record<string, number> | null;
  cashOpeningBalance?: number;
  demands?: Record<string, unknown>;
  maintenance?: unknown;
  memberDues?: Record<string, MemberDuesRecord>;
  interest?: unknown;
  /** Bills issued per month ("2026-03"). */
  issuedBills?: Record<string, IssuedBills>;
  /** Bills opened in WhatsApp, SMS or e-mail: month key → member → mark. */
  billsSent?: Record<string, Record<string, SentMark>>;
  /** Payment reminders: member → reminder key → mark. */
  reminders?: Record<string, Record<string, SentMark>>;
  /** Bank statement balance per month end ("2026-03"). */
  brs?: Record<string, StatementBalance>;
  /** The same for each bank account added later: account id → month end. */
  brsBanks?: Record<string, Record<string, StatementBalance>>;
  /** Uncleared cheques from before the first year kept in the app. */
  brsOpening?: Record<string, Omit<OpeningItem, "id">>;
  /** Balance-sheet items on the first day of the year (besides cash, bank, members). */
  openingBalances?: Record<string, OpeningBalanceItem>;
  /** The year its opening figures were brought forward from, or TYPED_OPENINGS. Missing: not known (openingsUnsure). */
  openingFrom?: string | null;
  /** Year-end adjustments. */
  journals?: Record<string, Omit<Journal, "id">>;
  /** Depreciation of the year in % (account → rate), as saved on the Assets page (see assets.ts). */
  depreciationRates?: Record<string, number> | null;
  /** Original cost of each asset on the first day, where it is known (see assets.ts, costsOf). */
  assetCosts?: Record<string, number> | null;
  /** Budget per income/expense account (see budget.ts). */
  budget?: YearBudget | null;
  /** Income and expenditure of the year before, when it isn't in the app (see finalStatements.ts). */
  lastYearFigures?: LastYearFigures | null;
  /** Who audited the year, printed where the auditor signs (auditor.ts). */
  auditor?: Partial<AuditorDetails> | null;
  /** Notes to the accounts, one on each line (accountNotes.ts). */
  accountNotes?: string | null;
  /** Heads setup frozen when the year was locked. */
  chartSnapshot?: ChartConfig | null;
  /** Where heads went in this year, when their place was changed from a later year on (ownHeads.ts: headChange). */
  headPlaces?: Record<string, string> | null;
  lock?: { lockedAt?: number } | null;
}

export interface YearMember extends DuesMember {
  contactNumber: string;
  email?: string;
  /** Statutory register details (see registers.ts). */
  register?: MemberRegister | null;
}

export interface YearTransaction extends DuesTransaction {
  userId?: string;
  createdAt?: number;
  vendorId?: string | null;
  tdsAmount?: number | null;
  tdsSection?: string | null;
  /** Entered when a fixed deposit ended (fdClosing.ts): which. */
  endedFdId?: string | null;
  /** Interest the bank paid out: of which fixed deposit, when it was said. */
  interestOfFdId?: string | null;
  cancelled?: { at: number; reason?: string; by?: string } | null;
}

interface MemberRecord {
  name?: string;
  wing?: string;
  flatNumber?: string;
  contactNumber?: string;
  email?: string;
  societyId?: string;
  userId?: string;
  joinDate?: number | null;
  exitDate?: number | null;
  previousMemberId?: string | null;
  nextMemberId?: string | null;
  transferBalance?: DuesMember["transferBalance"];
  register?: MemberRegister | null;
}

const yearMember = (m: MemberRecord & { id: string }): YearMember => ({
  id: m.id,
  name: m.name || "",
  wing: m.wing || "",
  flatNumber: m.flatNumber || "",
  contactNumber: m.contactNumber || "",
  email: m.email || "",
  joinDate: m.joinDate ?? null,
  exitDate: m.exitDate ?? null,
  previousMemberId: m.previousMemberId ?? null,
  nextMemberId: m.nextMemberId ?? null,
  transferBalance: m.transferBalance ?? null,
  register: m.register ?? null,
});

/** Every entry of the given years, cancelled receipts included, by date. */
async function loadEntries(yearIds: Array<string | undefined>, ownerId: string): Promise<YearTransaction[]> {
  const records = await loadYearTransactions<Omit<YearTransaction, "id">>(yearIds, ownerId);
  return records.map((t) => ({ ...t, amount: Number(t.amount) || 0, date: t.date || 0 })).sort((a, b) => a.date - b.date);
}

/** Opening balances of the oldest books, kept by the member's name. */
export async function loadLegacyOpening(societyId: string, yearId: string | undefined): Promise<Record<string, number>> {
  const legacy: Record<string, number> = {};
  if (!yearId) return legacy;
  try {
    const snap = await get(ref(db, `personOpeningBalances/${societyId}/${yearId}`));
    if (snap.exists()) {
      Object.entries(snap.val() as Record<string, number>).forEach(([name, value]) => {
        legacy[decodeDbKey(name)] = Number(value) || 0;
      });
    }
  } catch {
    // Not readable with the current rules: nothing to use.
  }
  return legacy;
}

/** One year's own records, for a page that isn't inside a year (adding the year after it). */
export async function loadYearRecords(societyId: string, yearId: string, ownerId: string) {
  const [societySnap, yearSnap, memberRecords, entries, legacyOpening] = await Promise.all([
    get(ref(db, `societies/${societyId}`)),
    get(ref(db, `financialYears/${yearId}`)),
    loadSocietyRecords<MemberRecord>("members", societyId, ownerId),
    loadEntries([yearId], ownerId),
    loadLegacyOpening(societyId, yearId),
  ]);
  if (!yearSnap.exists()) throw new Error("The year before couldn't be read.");
  return {
    chart: ((societySnap.val() as { accounts?: ChartConfig } | null)?.accounts || {}) as ChartConfig,
    year: { ...(yearSnap.val() as Omit<YearData, "id">), id: yearId } as YearData,
    members: memberRecords.map(yearMember),
    transactions: activeEntries(entries),
    legacyOpening,
  };
}

/** Everything a year's papers read, afresh, for what is kept when it is locked (lockedYear.ts). */
export async function loadYearToLock(societyId: string, yearId: string, ownerId: string): Promise<YearToLock> {
  const [societySnap, yearRecords, memberRecords] = await Promise.all([
    get(ref(db, `societies/${societyId}`)),
    loadSocietyRecords<Omit<YearData, "id">>("financialYears", societyId, ownerId),
    loadSocietyRecords<MemberRecord>("members", societyId, ownerId),
  ]);
  const years: YearData[] = yearRecords.map((y) => ({ ...y, year: y.year || "" }));
  const year = years.find((y) => y.id === yearId);
  if (!societySnap.exists() || !year) throw new Error("The year couldn't be read.");
  const society = societySnap.val() as { accounts?: ChartConfig; fds?: YearToLock["fds"] };
  const previousYear = findPreviousYear(years, year) || null;
  const started = (y: YearData) => getFinancialYearRange(y.year)?.start ?? 0;
  const earlier = years.filter((y) => y.id === previousYear?.id || started(y) < started(year)).sort((a, b) => started(b) - started(a));
  const [entries, legacyOpening, previousLegacyOpening] = await Promise.all([
    loadEntries([yearId, ...earlier.map((y) => y.id)], ownerId),
    loadLegacyOpening(societyId, yearId),
    loadLegacyOpening(societyId, previousYear?.id),
  ]);
  const entriesOf = (id?: string) => activeEntries(entries.filter((t) => t.yearId === id));
  return {
    society: normaliseSociety(societySnap.val()),
    chart: society.accounts || {},
    fds: society.fds || null,
    members: memberRecords.map(yearMember),
    year,
    transactions: entriesOf(yearId),
    legacyOpening,
    previousYear,
    previousTransactions: previousYear ? entriesOf(previousYear.id) : [],
    previousLegacyOpening,
    earlierYears: yearsWithoutGap(earlier.map((y) => ({ year: y, entries: entriesOf(y.id) })), started(year)),
    societyYears: years,
  };
}

/**
 * Everything the year's reports need, loaded once: society details, the
 * year and the year before it, members, entries and the year's statements
 * (with interest on late payment, when the society has set a rate).
 *
 * `bank`: also the entries of the other years, for the bank reconciliation:
 * of the "earlier" ones (cheques still on the way), or of "all" of them.
 */
export function useYearData(societyId: string, yearId: string, { bank }: { bank?: "earlier" | "all" } = {}) {
  const { ownerId } = useYearAccess();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [society, setSociety] = useState<SocietyProfile>(normaliseSociety(null));
  /** The society record as stored (accounts setup, FDs, vendors …). */
  const [societyRecord, setSocietyRecord] = useState<Record<string, unknown>>({});
  const [year, setYear] = useState<YearData | null>(null);
  const [previousYear, setPreviousYear] = useState<YearData | null>(null);
  /** The year after this one, when it was started already. */
  const [nextYear, setNextYear] = useState<YearData | null>(null);
  const [members, setMembers] = useState<YearMember[]>([]);
  const [allTransactions, setAllTransactions] = useState<YearTransaction[]>([]);
  /** Every year of the society that is in the app. */
  const [societyYears, setSocietyYears] = useState<Array<Pick<YearData, "id" | "year" | "lock" | "journals" | "openingBalances" | "memberDues">>>([]);
  /** The years whose entries are loaded, this one included, the latest first. */
  const [loadedYears, setLoadedYears] = useState<YearData[]>([]);
  const [legacyOpening, setLegacyOpening] = useState<Record<string, number>>({});
  /** The same for the year before, so that its books close with what its ledger carries forward. */
  const [previousLegacyOpening, setPreviousLegacyOpening] = useState<Record<string, number>>({});
  const [version, setVersion] = useState(0);
  /** The year that has been loaded in full: a reload after a save keeps showing it. */
  const [loadedYear, setLoadedYear] = useState("");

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
        setSocietyRecord(societySnap.exists() ? (societySnap.val() as Record<string, unknown>) : {});

        const yearList: YearData[] = years.map((y) => ({ ...y, year: y.year || "" }));
        const current = yearList.find((y) => y.id === yearId) || null;
        const previous = current ? findPreviousYear(yearList, current) || null : null;
        setYear(current);
        setSocietyYears(yearList);
        setPreviousYear(previous);
        const next = (current && yearList.find((y) => findPreviousYear(yearList, y)?.id === current.id)) || null;
        setNextYear(next);

        setMembers(membersOfYear(current, memberRecords).map(yearMember));

        const started = (y: YearData) => getFinancialYearRange(y.year)?.start ?? 0;
        const wanted = yearList
          .filter(
            (y) => y.id === yearId || y.id === previous?.id || (bank && current && (bank === "all" || started(y) < started(current))),
          )
          .sort((a, b) => started(b) - started(a));
        // The year after goes on with this one's receipt book.
        const list = await loadEntries([yearId, ...wanted.map((y) => y.id), bank ? next?.id : undefined], ownerId);
        if (cancelled) return;
        setLoadedYears(wanted);
        setAllTransactions(list);

        const [legacy, previousLegacy] = await Promise.all([
          loadLegacyOpening(societyId, yearId),
          loadLegacyOpening(societyId, previous?.id),
        ]);
        if (!cancelled) {
          setLegacyOpening(legacy);
          setPreviousLegacyOpening(previousLegacy);
          setLoadedYear(yearId);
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
  }, [ownerId, societyId, yearId, version, bank]);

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
  /** The entries of the years beside this one, cancelled receipts included: their receipts can be of the same book. The year after: only with `bank`. */
  const numbersBeside = useMemo(() => {
    const beside = (y: YearData | null) => y && { year: y.year, entries: allTransactions.filter((t) => t.yearId === y.id) };
    return { before: beside(previousYear), after: bank ? beside(nextYear) : null };
  }, [allTransactions, previousYear, nextYear, bank]);
  /** Every year loaded, with the entries that count, the latest first. */
  const otherYears = useMemo(
    () => loadedYears.map((y) => ({ year: y, entries: activeEntries(allTransactions.filter((t) => t.yearId === y.id)) })),
    [loadedYears, allTransactions],
  );
  /** The years before this one without a gap, the latest first: last year only, unless `bank` asks for more. */
  const earlierYears = useMemo(() => {
    const start = getFinancialYearRange(year?.year)?.start;
    return start === undefined ? [] : yearsWithoutGap(otherYears, start);
  }, [otherYears, year]);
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
        asLocked: keepsOldDues(year),
      }),
    [members, year, demands, legacyOpening, transactions, interest],
  );

  const chart = useMemo(() => (societyRecord.accounts || {}) as ChartConfig, [societyRecord]);
  const fds: FixedDeposit[] = useMemo(
    () => fixedDeposits(societyRecord.fds as Record<string, Omit<FixedDeposit, "id">> | undefined),
    [societyRecord],
  );

  const vendors: Vendor[] = useMemo(
    () =>
      Object.entries((societyRecord.vendors || {}) as Record<string, Omit<Vendor, "id">>)
        .map(([id, v]) => ({
          ...v,
          id,
          name: v.name || "",
          kind: v.kind === "individual" ? ("individual" as const) : ("other" as const),
          nature: v.nature || "none",
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [societyRecord],
  );

  const societyOfYear = useMemo(() => societyOfBooks(chartOfYear(year, chart), society), [year, chart, society]);

  return {
    loading,
    /** False only until the year has loaded once; `loading` is also true while it is read again after a save. */
    ready: loadedYear === yearId,
    error,
    reload,
    /** As the year's papers are headed: a locked year keeps the name and address it was printed with. */
    society: societyOfYear,
    /** As it is today: for what is written today, such as a letter. */
    societyNow: society,
    societyRecord,
    chart,
    fds,
    vendors,
    year,
    previousYear,
    nextYear,
    societyYears,
    members,
    transactions,
    yearEntries,
    previousTransactions,
    numbersBeside,
    earlierYears,
    otherYears,
    legacyOpening,
    previousLegacyOpening,
    demands,
    interest,
    statements,
  };
}
