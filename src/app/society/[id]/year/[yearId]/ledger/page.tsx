"use client";

import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ref, get } from "firebase/database";
import ExcelJS from "exceljs";
import { db } from "@/lib/firebase";
import { membersOfYear } from "@/lib/lockedMembers";
import { useYearAccess } from "@/context/SocietyAccess";
import { loadSocietyRecords, loadYearTransactions } from "@/lib/access";
import { type ChartConfig, type OpeningBalanceItem, chartOfYear } from "@/lib/accounts";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { activeEntries } from "@/lib/entries";
import { DocumentHeader } from "@/components/DocumentHeader";
import { SearchableSelect } from "@/components/SearchableSelect";
import { StatementShare } from "@/components/StatementShare";
import { InterestOffDialog } from "@/components/InterestOffDialog";
import { WriteOffDialog } from "@/components/WriteOffDialog";
import type { StatementLink } from "@/lib/publicStatement";
import {
  Alert,
  Badge,
  EmptyState,
  Field,
  PageHeader,
  PageLoader,
  Section,
  StatCard,
} from "@/components/ui";
import { Icon } from "@/components/Icon";
import { societyOfBooks } from "@/lib/lockedYear";
import { type OneAmount, duesAsOneAmount, forwardUpdates, interestPart, keptOut, moveFromOneAmount, oneAmountsForward, oneAmountsForwardText, openingChanged, openingMoved } from "@/lib/openingDues";
import { normaliseSociety } from "@/lib/society";
import { PREVIOUS_DUES_HEAD } from "@/lib/transactionHeads";
import type { YearData, YearTransaction } from "@/lib/useYearData";
import { accountsOfYear } from "@/lib/yearBooks";
import { formatMoney } from "@/lib/format";
import { formatDate } from "@/lib/dateFormat";
import {
  type DemandHead,
  type DuesMember,
  type DuesTransaction,
  type FlatStatement,
  type MemberCharge,
  type MemberDuesRecord,
  type MemberStatement,
  type WriteOff,
  type WriteOffRecord,
  ADVANCE_REFUND_EXPENSE_TYPE,
  annualAmount,
  balanceStatus,
  buildFlatStatements,
  buildYearStatements,
  countedIncomeHeads,
  decodeDbKey,
  encodeDbKey,
  findPreviousYear,
  flatKeyOf,
  flatOwnersLabel,
  formatDueBalance,
  formatMemberLocation,
  formatMemberOptionLabel,
  frequencyLabel,
  frequencyPer,
  hasAnyDemand,
  isFormerMember,
  isInterestOn,
  isStatementRelevant,
  lastDayToCome,
  letOffWords,
  membersCarriedForward,
  membershipLabel,
  normaliseDemands,
  normaliseInterest,
  orderMembersByFlat,
  otherEntry,
  paidUpToLabel,
  keepsOldDues,
} from "@/lib/memberDues";
import {
  addDuesSummarySheet,
  addFlatStatementSheet,
  addFlatSummarySheet,
  addMemberStatementSheet,
  addSimpleLedgerSheet,
  downloadWorkbook,
  uniqueSheetName,
} from "@/lib/ledgerExcel";
import { downloadWord } from "@/lib/docx";
import { duesSummaryTable, flatStatementTable, flatSummaryTable, memberStatementTable } from "@/lib/ledgerWord";
import { whenCharged } from "@/lib/charges";
import { mostInterestOff, writeOffPath } from "@/lib/writeOffs";
import { AutoDownload } from "@/components/AutoDownload";

interface LedgerTransaction extends DuesTransaction {
  memberName: string;
  userId?: string;
}

interface FinancialYearRecord {
  year: string;
  societyId?: string;
  userId?: string;
  createdAt?: number;
  /** Demand heads of the year (see memberDues.ts). */
  demands?: Record<string, unknown>;
  /** Legacy single maintenance setting. */
  maintenance?: unknown;
  memberDues?: Record<string, MemberDuesRecord>;
  /** Interest on late payment (see InterestSettings). */
  interest?: unknown;
  /** Opening balances for non-member ledgers, keyed by encoded name. */
  personOpeningBalances?: Record<string, number>;
  /** Members' statements shared by link, by member id. */
  statementLinks?: Record<string, StatementLink>;
  /** Last year's balance sheet: it can have the members' dues as one amount. */
  openingBalances?: Record<string, OpeningBalanceItem>;
  lock?: { lockedAt?: number } | null;
  chartSnapshot?: ChartConfig | null;
}

interface FinancialYearEntry extends FinancialYearRecord {
  id: string;
}

interface Society {
  name: string;
  address: string;
  accounts?: ChartConfig;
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
}

type LegacyBalances = Record<string, Record<string, number>>;

/** A member with the details used to send them their statement. */
type LedgerMember = DuesMember & { contactNumber?: string; email?: string };

const MEMBER_PREFIX = "m:";
const PERSON_PREFIX = "p:";
const FLAT_PREFIX = "f:";

/** Member-wise: one ledger per member. Flat-wise: one ledger per flat (all owners). */
type LedgerView = "member" | "flat";
const VIEW_STORAGE_KEY = "ledgerView";

/** Due = red, advance = green, nil or only later months left = neutral. */
const balanceClass = (balance: number, paidUpTo?: number) => {
  const status = balanceStatus(balance);
  if (status === "due" && paidUpTo !== undefined) return "text-slate-900";
  if (status === "due") return "text-out";
  if (status === "advance") return "text-in";
  return "text-slate-600";
};

/** StatCard tone for a dues balance (same colours as balanceClass). */
const balanceTone = (balance: number, paidUpTo?: number): "red" | "green" | "default" => {
  const status = balanceStatus(balance);
  if (status === "due" && paidUpTo !== undefined) return "default";
  if (status === "due") return "red";
  if (status === "advance") return "green";
  return "default";
};

/**
 * "₹500.00 Due"; for someone who has paid every month so far, what is left
 * of the bill and, below it, up to which month it is paid.
 */
function Balance({ amount, paidUpTo }: { amount: number; paidUpTo?: number }) {
  if (paidUpTo === undefined) return formatDueBalance(amount);
  return (
    <>
      {formatMoney(amount)}
      <span className="block whitespace-nowrap text-xs font-medium text-in">
        {paidUpToLabel(paidUpTo)}
      </span>
    </>
  );
}

/** Link-styled button/anchor inside an Alert (inherits the alert colour). */
const inlineLink = "font-semibold underline underline-offset-2 hover:no-underline";

const normaliseName = (name?: string) =>
  (name || "").trim().replace(/\s+/g, " ").toLowerCase();

/** Income adds (a debit-type income is a reversal), expense subtracts. */
const signedAmount = (t: DuesTransaction) =>
  t.transactionType === "income"
    ? t.type === "debit"
      ? -t.amount
      : t.amount
    : -t.amount;

/** "Maintenance ₹3,700.00, Interest on arrears ₹293.00" */
const partsText = (parts: Array<{ name: string; amount: number }>) =>
  parts.map((p) => `${p.name || "not said for what"} ${formatMoney(p.amount)}`).join(", ");

/** A record with changes of saveChanges() made in it (paths below `base`), so that the page needn't be read again. */
function withChanges<T extends object>(record: T, base: string, updates: Record<string, unknown>): T {
  const next = structuredClone(record);
  Object.entries(updates).forEach(([path, value]) => {
    if (!path.startsWith(`${base}/`)) return;
    const keys = path.slice(base.length + 1).split("/");
    let at = next as Record<string, unknown>;
    keys.slice(0, -1).forEach((key) => {
      if (!at[key] || typeof at[key] !== "object") at[key] = {};
      at = at[key] as Record<string, unknown>;
    });
    const last = keys[keys.length - 1];
    if (value === null || value === undefined) delete at[last];
    else at[last] = value;
  });
  return next;
}

/** On paper: closer together, so that a member's year fits on fewer pages. */
const ledgerTable =
  "table min-w-175 print:min-w-0 print:[&_td]:px-2! print:[&_td]:py-[0.2rem]! print:[&_td]:text-xs! print:[&_th]:px-2!";

/** On a phone the amounts are off to the right. */
const SlideHint = () => (
  <p className="no-print sticky left-0 border-b border-slate-100 px-4 py-2 text-xs text-slate-600 md:hidden">
    Slide the table to the left to see the amounts.
  </p>
);

/** "Maintenance ₹500.00 per month" for a member's charge. */
const describeCharge = (c: MemberCharge) =>
  `${c.name} ${formatMoney(c.amount)} ${frequencyPer(c.frequency)}${
    c.source === "member"
      ? " (this flat)"
      : c.source === "inherited"
        ? " (as seller)"
        : ""
  }${whenCharged(c.amount, c)}`;

/** From when a charge that is the same for every flat has its amount. */
const when = (d: DemandHead) =>
  whenCharged(d.amount, { ...d, earlier: Object.entries(d.earlier || {}).map(([until, e]) => ({ until, amount: e.amount })) });

const transactionHeadOptions = (
  heads: Array<{ head: string; type: "income" | "expense" }>,
) =>
  heads.map((headData) => ({
    value: `${headData.type}:${headData.head}`,
    label: `${headData.head} (${headData.type === "income" ? "Income" : "Expense"})`,
  }));

export default function LedgerPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const [society, setSociety] = useState<Society | null>(null);
  const [year, setYear] = useState<FinancialYearRecord | null>(null);
  const [societyYears, setSocietyYears] = useState<FinancialYearEntry[]>([]);
  const [members, setMembers] = useState<LedgerMember[]>([]);
  const [societyTransactions, setSocietyTransactions] = useState<
    LedgerTransaction[]
  >([]);
  const [legacyBalances, setLegacyBalances] = useState<LegacyBalances>({});
  const [loading, setLoading] = useState(true);
  const [selectedPerson, setSelectedPerson] = useState<string>("");
  const [selectedTransactionHead, setSelectedTransactionHead] =
    useState<string>("");
  const [fetched, setFetched] = useState(false);
  const [saving, setSaving] = useState(false);
  // The page renders "Loading..." first, so reading localStorage here does
  // not cause a hydration mismatch.
  const [view, setView] = useState<LedgerView>(() =>
    typeof window !== "undefined" &&
    window.localStorage.getItem(VIEW_STORAGE_KEY) === "flat"
      ? "flat"
      : "member",
  );

  // Member opening balance editor
  const [editingDues, setEditingDues] = useState(false);
  const [duesForm, setDuesForm] = useState({
    openingAmount: "",
    openingType: "arrears" as "arrears" | "advance",
    /** The part of it that is interest. */
    interest: "",
    /** The one amount it comes out of, when the balance sheet has several. */
    from: "",
    /** What the member's own account closed last year with; 0 until that is brought forward. */
    closing: 0,
  });

  /** The member whose dues are being written off. */
  const [writingOff, setWritingOff] = useState("");
  /** The member whose interest is being taken off. */
  const [interestOff, setInterestOff] = useState("");

  const resultsRef = useRef<HTMLDivElement>(null);
  const { ownerId, canEdit, canEditSociety } = useYearAccess();

  useEffect(() => {
    fetchData();
  }, [ownerId, societyId, yearId]);

  /** `quiet`: read again after a save, with the page (and an open window) staying as it is. */
  const fetchData = async (quiet = false) => {
    if (!ownerId || !societyId || !yearId) return;

    try {
      if (!quiet) setLoading(true);

      const societySnapshot = await get(ref(db, `societies/${societyId}`));
      if (societySnapshot.exists()) {
        setSociety(societySnapshot.val() as Society);
      }

      const yearSnapshot = await get(ref(db, `financialYears/${yearId}`));
      if (yearSnapshot.exists()) {
        setYear(yearSnapshot.val() as FinancialYearRecord);
      }

      // Members (including former members of transferred flats)
      const memberRecords = await loadSocietyRecords<MemberRecord>("members", societyId, ownerId);
      const membersData: LedgerMember[] = membersOfYear(yearSnapshot.val() as FinancialYearRecord | null, memberRecords).map((value) => ({
        id: value.id,
        name: value.name || "",
        wing: value.wing || "",
        flatNumber: value.flatNumber || "",
        contactNumber: value.contactNumber || "",
        email: value.email || "",
        joinDate: value.joinDate ?? null,
        exitDate: value.exitDate ?? null,
        previousMemberId: value.previousMemberId ?? null,
        nextMemberId: value.nextMemberId ?? null,
        transferBalance: value.transferBalance ?? null,
      }));
      setMembers(orderMembersByFlat(membersData));

      // Other financial years of this society (for carry forward)
      let years: FinancialYearEntry[] = [];
      try {
        years = await loadSocietyRecords<FinancialYearRecord>("financialYears", societyId, ownerId);
      } catch (error) {
        console.error("Error fetching financial years:", error);
      }
      setSocietyYears(years);

      // Entries of this year and the one before it (to carry closing
      // balances forward); cancelled receipts don't count.
      const current = years.find((y) => y.id === yearId);
      const previous = current ? findPreviousYear(years, current) : undefined;
      const records = activeEntries(
        await loadYearTransactions<Omit<LedgerTransaction, "id">>([yearId, previous?.id], ownerId),
      );
      const transData: LedgerTransaction[] = records.map((value) => ({
        ...value,
        memberName: value.memberName || "",
        amount: Number(value.amount) || 0,
        date: value.date || Date.now(),
      }));
      transData.sort((a, b) => a.date - b.date);
      setSocietyTransactions(transData);

      // Legacy per-name opening balances (old storage location)
      try {
        const legacySnapshot = await get(
          ref(db, `personOpeningBalances/${societyId}`),
        );
        const legacy: LegacyBalances = {};
        if (legacySnapshot.exists()) {
          const raw = legacySnapshot.val() as Record<
            string,
            Record<string, number>
          >;
          Object.entries(raw).forEach(([yId, byName]) => {
            legacy[yId] = {};
            Object.entries(byName || {}).forEach(([name, value]) => {
              legacy[yId][decodeDbKey(name)] = Number(value) || 0;
            });
          });
        }
        setLegacyBalances(legacy);
      } catch (error) {
        // Not readable with the current database rules: nothing to migrate.
        console.warn("Legacy opening balances not available:", error);
        setLegacyBalances({});
      }
    } catch (error) {
      console.error("Error fetching data:", error);
    } finally {
      setLoading(false);
    }
  };

  // ---------------------------------------------------------------------
  // Derived data
  // ---------------------------------------------------------------------

  const yearLabel = year?.year || "";
  /** A locked year keeps the name and address it was printed with. */
  const profile = societyOfBooks(chartOfYear(year, society?.accounts), normaliseSociety(society));
  const demands = useMemo(() => normaliseDemands(year), [year]);
  const memberDues = useMemo(() => year?.memberDues || {}, [year]);

  const yearTransactions = useMemo(
    () => societyTransactions.filter((t) => t.yearId === yearId),
    [societyTransactions, yearId],
  );

  const interest = useMemo(() => normaliseInterest(year?.interest), [year]);

  const statements = useMemo(
    () =>
      buildYearStatements({
        members,
        yearLabel,
        demands,
        memberDues,
        legacyOpeningByName: legacyBalances[yearId],
        transactions: yearTransactions,
        interest,
        asLocked: keepsOldDues(year),
      }),
    [members, yearLabel, demands, memberDues, legacyBalances, yearId, yearTransactions, interest, year],
  );
  /** Members' dues and advances that last year's balance sheet has as one amount. */
  const oneAmounts = useMemo(() => duesAsOneAmount(year?.openingBalances, chartOfYear(year, society?.accounts)), [year, society]);
  /** The year isn't over: its closing balances have bills still to come. */
  const lastDay = lastDayToCome(yearLabel);
  const closingHeading = lastDay === null ? "Closing" : `On ${formatDate(lastDay)}, with bills to come`;

  const summaryStatements = useMemo(
    () =>
      members
        .map((m) => statements.get(m.id))
        .filter(
          (s): s is MemberStatement => !!s && isStatementRelevant(s, yearLabel),
        ),
    [members, statements, yearLabel],
  );

  const summaryTotals = useMemo(() => {
    let demand = 0;
    let paid = 0;
    let writtenOff = 0;
    let due = 0;
    let advance = 0;
    let dueToday = 0;
    let advanceToday = 0;
    summaryStatements.forEach((s) => {
      demand += s.demandTotal;
      paid += s.netPaid;
      writtenOff += s.writtenOff;
      if (s.closingDue > 0) due += s.closingDue;
      else advance += -s.closingDue;
      dueToday += Math.max(s.dueAsOfToday, 0);
      advanceToday += Math.max(-s.dueAsOfToday, 0);
    });
    return { demand, paid, writtenOff, due, advance, dueToday, advanceToday };
  }, [summaryStatements]);

  // Year total of each demand head over all members.
  const demandHeadTotals = useMemo(() => {
    const totals = new Map<string, { total: number; flats: number }>();
    summaryStatements.forEach((s) => {
      s.charges.forEach((c) => {
        if (c.demand <= 0) return;
        const t = totals.get(c.headId) || { total: 0, flats: 0 };
        t.total += c.demand;
        t.flats += 1;
        totals.set(c.headId, t);
      });
    });
    return totals;
  }, [summaryStatements]);

  // Flat-wise: everyone who owned a flat this year, as one ledger per flat.
  const flatStatements = useMemo(
    () => buildFlatStatements(summaryStatements),
    [summaryStatements],
  );
  const flatByKey = useMemo(
    () => new Map(flatStatements.map((f) => [f.key, f])),
    [flatStatements],
  );
  const flatTotals = useMemo(() => {
    let due = 0;
    let advance = 0;
    let dueToday = 0;
    let advanceToday = 0;
    flatStatements.forEach((f) => {
      if (f.closingDue > 0) due += f.closingDue;
      else advance += -f.closingDue;
      dueToday += Math.max(f.dueAsOfToday, 0);
      advanceToday += Math.max(-f.dueAsOfToday, 0);
    });
    return { due, advance, dueToday, advanceToday };
  }, [flatStatements]);

  const memberNameSet = useMemo(
    () => new Set(members.map((m) => normaliseName(m.name))),
    [members],
  );

  // Expense "persons" are the free-text notes of expenses (vendors etc.).
  const expensePersons = useMemo(() => {
    const names = new Set<string>();
    yearTransactions.forEach((t) => {
      if (
        t.transactionType === "expense" &&
        t.reason &&
        !memberNameSet.has(normaliseName(t.reason))
      ) {
        names.add(t.reason);
      }
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [yearTransactions, memberNameSet]);

  const transactionHeads = useMemo(() => {
    const seen = new Set<string>();
    const heads: Array<{ head: string; type: "income" | "expense" }> = [];
    yearTransactions.forEach((t) => {
      if (t.transactionType === "income" && t.incomeType) {
        if (!seen.has(`income-${t.incomeType}`)) {
          seen.add(`income-${t.incomeType}`);
          heads.push({ head: t.incomeType, type: "income" });
        }
      } else if (t.transactionType === "expense" && t.expenseType) {
        if (!seen.has(`expense-${t.expenseType}`)) {
          seen.add(`expense-${t.expenseType}`);
          heads.push({ head: t.expenseType, type: "expense" });
        }
      }
    });
    return heads.sort((a, b) => a.head.localeCompare(b.head));
  }, [yearTransactions]);

  const selectedMember = selectedPerson.startsWith(MEMBER_PREFIX)
    ? members.find((m) => m.id === selectedPerson.slice(MEMBER_PREFIX.length))
    : undefined;
  const selectedOtherName = selectedPerson.startsWith(PERSON_PREFIX)
    ? selectedPerson.slice(PERSON_PREFIX.length)
    : "";
  const selectedStatement = selectedMember
    ? statements.get(selectedMember.id)
    : undefined;
  const selectedFlat = selectedPerson.startsWith(FLAT_PREFIX)
    ? flatByKey.get(selectedPerson.slice(FLAT_PREFIX.length))
    : undefined;

  const otherOpeningBalance = useCallback(
    (name: string): number => {
      const saved = year?.personOpeningBalances?.[encodeDbKey(name)];
      if (typeof saved === "number") return saved;
      return legacyBalances[yearId]?.[name] || 0;
    },
    [year, legacyBalances, yearId],
  );

  // Plain income/expense ledger for a transaction head or non-member person
  const simpleLedger = useMemo(() => {
    if (selectedTransactionHead) {
      // Donations received and a donation given have the same name.
      const side = selectedTransactionHead.startsWith("income:") ? "income" : "expense";
      const head = selectedTransactionHead.slice(side.length + 1);
      const both = transactionHeads.filter((h) => h.head === head).length > 1;
      return {
        title: both ? `${head} (${side === "income" ? "Income" : "Expense"})` : head,
        opening: 0,
        transactions: yearTransactions.filter(
          (t) => t.transactionType === side && (side === "income" ? t.incomeType : t.expenseType) === head,
        ),
      };
    }
    if (selectedOtherName) {
      return {
        title: selectedOtherName,
        opening: otherOpeningBalance(selectedOtherName),
        transactions: yearTransactions.filter((t) =>
          t.transactionType === "income"
            ? t.memberName === selectedOtherName
            : t.reason === selectedOtherName,
        ),
      };
    }
    return null;
  }, [selectedTransactionHead, selectedOtherName, yearTransactions, transactionHeads, otherOpeningBalance]);

  const previousYear = useMemo(
    () =>
      findPreviousYear(societyYears, {
        id: yearId,
        year: yearLabel,
        createdAt: year?.createdAt,
      }),
    [societyYears, yearId, yearLabel, year],
  );

  // ---------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------

  const selectPerson = (value: string) => {
    setSelectedPerson(value);
    setSelectedTransactionHead("");
    setFetched(false);
    setEditingDues(false);
  };

  const selectHead = (value: string) => {
    setSelectedTransactionHead(value);
    setSelectedPerson("");
    setFetched(false);
    setEditingDues(false);
  };

  const handleFetchLedger = () => {
    if (!selectedPerson && !selectedTransactionHead) {
      alert("Please select either a person or a transaction head");
      return;
    }
    setFetched(true);
  };

  // Other pages link here with ?member=<id> to open that member's ledger.
  const deepLinkHandled = useRef(false);
  useEffect(() => {
    if (loading || deepLinkHandled.current) return;
    deepLinkHandled.current = true;
    const memberId = new URLSearchParams(window.location.search).get("member");
    if (!memberId || !members.some((m) => m.id === memberId)) return;
    window.history.replaceState(null, "", window.location.pathname);
    setView("member");
    setSelectedPerson(`${MEMBER_PREFIX}${memberId}`);
    setSelectedTransactionHead("");
    setFetched(true);
  }, [loading, members]);

  const rememberView = (next: LedgerView) => {
    setView(next);
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      // Private mode etc.: the choice is just not remembered.
    }
  };

  /** Switch view and keep looking at the same flat / its owner. */
  const changeView = (next: LedgerView) => {
    if (next === view) return;
    rememberView(next);
    setEditingDues(false);
    if (next === "flat" && selectedMember) {
      setSelectedPerson(`${FLAT_PREFIX}${flatKeyOf(selectedMember)}`);
    } else if (next === "member" && selectedFlat) {
      const owner = selectedFlat.owners[selectedFlat.owners.length - 1];
      setSelectedPerson(`${MEMBER_PREFIX}${owner.member.id}`);
    }
  };

  const scrollToResults = () =>
    setTimeout(
      () => resultsRef.current?.scrollIntoView({ behavior: "smooth" }),
      50,
    );

  const openMemberLedger = (memberId: string) => {
    rememberView("member");
    selectPerson(`${MEMBER_PREFIX}${memberId}`);
    setFetched(true);
    scrollToResults();
  };

  const openFlatLedger = (key: string) => {
    rememberView("flat");
    selectPerson(`${FLAT_PREFIX}${key}`);
    setFetched(true);
    scrollToResults();
  };

  /** What the members' accounts closed last year with; null without charges there: every payment would look like an advance. */
  const closingOfLastYear = () => {
    const prevDemands = normaliseDemands(previousYear);
    if (!previousYear || !hasAnyDemand(prevDemands)) return null;
    const prevStatements = buildYearStatements({
      members: membersOfYear(previousYear, members),
      yearLabel: previousYear.year,
      demands: prevDemands,
      memberDues: previousYear.memberDues || {},
      legacyOpeningByName: legacyBalances[previousYear.id],
      transactions: societyTransactions.filter(
        (t) => t.yearId === previousYear.id,
      ),
      interest: normaliseInterest(previousYear.interest),
      asLocked: keepsOldDues(previousYear),
    });
    return { prevDemands, prevStatements, ...membersCarriedForward(members, yearLabel, prevStatements, prevDemands) };
  };

  const startEditDues = () => {
    if (!selectedMember || !selectedStatement) return;
    const opening = selectedStatement.openingDue;
    setDuesForm({
      openingAmount: opening ? String(Math.abs(opening)) : "",
      openingType: opening < 0 ? "advance" : "arrears",
      interest: selectedStatement.openingInterest ? String(selectedStatement.openingInterest) : "",
      from: oneAmounts.dues[0]?.name || "",
      closing: memberDues[selectedMember.id]?.openingDue === undefined ? 0 : closingOfLastYear()?.dues[selectedMember.id]?.openingDue || 0,
    });
    setEditingDues(true);
  };

  /**
   * What the form for the opening balance would save. What a member owed comes
   * out of the one amount last year's balance sheet has for all members, so
   * that the total stays what the audited balance sheet says.
   */
  const openingPlan = (statement: MemberStatement) => {
    const amount = Math.round((Number(duesForm.openingAmount) || 0) * 100) / 100;
    const opening = duesForm.openingType === "advance" ? -amount : amount;
    const change = openingMoved(statement.openingDue, opening, duesForm.closing, oneAmounts);
    const one = { dues: oneAmounts.dues.find((d) => d.name === duesForm.from) || oneAmounts.dues[0], advances: oneAmounts.advances[0] };
    const { parts } = openingChanged(
      statement.openingParts || [],
      opening,
      Number(duesForm.interest) || 0,
      change.dues > 0 ? one.dues?.name : undefined,
    );
    const moved = (["dues", "advances"] as const).flatMap((kind) =>
      one[kind] ? [{ one: one[kind], change: change[kind], ...moveFromOneAmount(yearId, year?.openingBalances, one[kind], change[kind]) }] : [],
    );
    const shown = moved.filter((m) => Math.abs(m.change) > 0.004 || (m.one === one.advances) === (duesForm.openingType === "advance"));
    return { opening, parts, moved, shown };
  };
  const oneAmountText = ({ one, change, left, beyond }: { one: OneAmount; change: number; left: number; beyond: number }) => {
    const where = `“${one.name}”, which last year's balance sheet has as one amount`;
    const more = beyond > 0 ? ` The members are then entered with ${formatMoney(beyond)} more than it held, so last year's total becomes ${formatMoney(beyond)} more. Check the amounts.` : "";
    if (Math.abs(change) < 0.005) return `What you enter comes out of ${where} (${formatMoney(one.amount)} is left of it), so that it isn't counted twice.`;
    const moved = Math.abs(left - one.amount);
    if (change < 0) return `${moved > 0.004 ? formatMoney(moved) : "Nothing"} goes back to ${where}: ${left > 0 ? formatMoney(left) : "nothing"} is then left as one amount.${more}`;
    return `${moved > 0.004 ? formatMoney(moved) : "Nothing"} comes out of ${where}. ${left > 0 ? formatMoney(left) : "Nothing"} is left as one amount.${more}`;
  };

  const handleSaveDues = async () => {
    if (!selectedMember || !selectedStatement) return;
    const amount = duesForm.openingAmount
      ? parseFloat(duesForm.openingAmount)
      : 0;
    if (isNaN(amount) || amount < 0) {
      alert("Please enter the opening balance as a positive amount");
      return;
    }
    if (duesForm.openingType === "arrears" && Number(duesForm.interest) > amount) {
      alert("The interest can't be more than the whole amount.");
      return;
    }
    const { opening: openingDue, parts, moved } = openingPlan(selectedStatement);
    const current = year?.memberDues?.[selectedMember.id];
    const openingInterest = interestPart(parts) || null;
    const openingParts = parts.length ? parts : null;
    const taken = moved.filter((m) => Object.keys(m.updates).length);
    setSaving(true);
    try {
      // Only these fields change: others of the record (e.g. an old
      // per-member maintenance rate the legacy setting uses) stay.
      const base = `financialYears/${yearId}/memberDues/${selectedMember.id}`;
      const updates: Record<string, unknown> = {
        [`${base}/openingDue`]: openingDue,
        [`${base}/openingInterest`]: openingInterest,
        [`${base}/openingParts`]: openingParts,
      };
      taken.forEach((m) => Object.assign(updates, m.updates));
      await saveChanges(updates, {
        societyId,
        yearId,
        action: "update",
        entity: "opening",
        entityId: selectedMember.id,
        summary: `Opening balance of ${selectedMember.name}: ${
          openingDue < 0 ? `advance ${formatMoney(-openingDue)}` : `arrears ${formatMoney(openingDue)}`
        }${taken.map((m) => `; “${m.one.name}” as one amount ${formatMoney(m.one.amount)} → ${formatMoney(m.left)}`).join("")}`,
        before: {
          openingDue: current?.openingDue ?? null,
          openingInterest: current?.openingInterest ?? null,
          ...Object.fromEntries(taken.map((m) => [m.one.name, m.one.amount])),
        },
        after: { openingDue, openingInterest, ...Object.fromEntries(taken.map((m) => [m.one.name, m.left])) },
      });
      setYear((prev) => (prev ? withChanges(prev, `financialYears/${yearId}`, updates) : prev));
      setEditingDues(false);
    } catch (error) {
      console.error("Error saving member dues:", error);
      alert(saveErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  /** The year as it is after a write-off was saved, or undone (null). */
  const keepWriteOff = (memberId: string, id: string, record: WriteOffRecord | null) =>
    setYear((prev) => {
      if (!prev) return prev;
      const dues = prev.memberDues?.[memberId] || {};
      const { [id]: _was, ...others } = dues.writeOffs || {};
      void _was;
      return {
        ...prev,
        memberDues: { ...prev.memberDues, [memberId]: { ...dues, writeOffs: record ? { ...others, [id]: record } : others } },
      };
    });

  const undoWriteOff = async (member: DuesMember, writeOff: WriteOff, amount: number) => {
    const { id, ...shown } = writeOff;
    // As it was entered: the ledger can show less of it.
    const record = year?.memberDues?.[member.id]?.writeOffs?.[id] || shown;
    const what = writeOff.interestOnly ? "Interest put back" : "Write-off undone";
    if (!window.confirm(`${writeOff.interestOnly ? "Put this interest back" : "Undo this write-off"}? ${member.name} will owe the ${formatMoney(amount)} again from ${formatDate(writeOff.date)}.`)) return;
    setSaving(true);
    try {
      await saveChanges(
        { [writeOffPath(yearId, member.id, id)]: null },
        {
          societyId,
          yearId,
          action: "delete",
          entity: "write-off",
          entityId: id,
          summary: `${what}: ${member.name} owes ${formatMoney(amount)} of ${formatDate(writeOff.date)} again`,
          before: record,
        },
      );
      keepWriteOff(member.id, id, null);
    } catch (error) {
      console.error("Error undoing the write-off:", error);
      alert(saveErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const handleCarryForward = async () => {
    if (!previousYear) return;
    const closing = closingOfLastYear();
    if (!closing) {
      alert(
        `No charges are set for FY ${previousYear.year}. Open Bills → Charges & interest of that year and add them first, otherwise every payment would look like an advance.`,
      );
      return;
    }

    const { prevDemands, prevStatements, dues, count, arrears, advance, interest: interestCarried } = closing;
    if (count === 0) {
      alert("No members to update.");
      return;
    }
    // All members at once: their list takes the place of the one amount, unless last year's books have that too.
    const lastBooks = accountsOfYear(
      previousYear as unknown as YearData,
      societyTransactions.filter((t) => t.yearId === previousYear.id) as unknown as YearTransaction[],
      { statements: prevStatements, demands: prevDemands },
      chartOfYear(previousYear, society?.accounts),
      Date.now(),
    );
    const ones = oneAmountsForward(oneAmounts, (account) => lastBooks?.balances.get(account)?.closing || 0, { arrears, advance }, keptOut(statements, dues));
    const onesText = oneAmountsForwardText(ones, formatMoney);
    const changedOnes = [...ones.replaced, ...ones.back];
    const ok = window.confirm(
      `Bring forward what each member owed or had paid ahead at the end of FY ${previousYear.year}?\n\n` +
        `${count} members\nOwed: ${formatMoney(arrears)}${
          interestCarried > 0 ? ` (of which interest ${formatMoney(interestCarried)})` : ""
        }\nPaid in advance: ${formatMoney(advance)}\n\n` +
        "This replaces what is entered for these members now." +
        (onesText ? `\n\n${onesText}` : ""),
    );
    if (!ok) return;

    setSaving(true);
    try {
      const paths = forwardUpdates(yearId, dues, ones, year?.openingBalances);
      await saveChanges(paths, {
        societyId,
        yearId,
        action: "update",
        entity: "opening",
        summary: `Opening balances of ${count} members brought forward from FY ${previousYear.year}: arrears ${formatMoney(arrears)}, advance ${formatMoney(advance)}${onesText ? `. ${onesText}` : ""}`,
        ...(changedOnes.length ? { before: Object.fromEntries(changedOnes.map((r) => [r.name, r.amount])) } : {}),
      });
      setYear((prev) => (prev ? withChanges(prev, `financialYears/${yearId}`, paths) : prev));
      alert(`Members' dues brought forward from FY ${previousYear.year}.`);
    } catch (error) {
      console.error("Error carrying balances forward:", error);
      alert(saveErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const downloadAllFlatsExcel = async () => {
    try {
      if (flatStatements.length === 0) {
        alert("No flats to download");
        return;
      }
      const workbook = new ExcelJS.Workbook();
      const used = new Set<string>(["flat summary"]);
      addFlatSummarySheet(workbook, {
        societyName: profile.name,
        yearLabel,
        flats: flatStatements,
      });
      flatStatements.forEach((flat) => {
        addFlatStatementSheet(workbook, {
          sheetName: uniqueSheetName(`Flat ${flat.location}`, used),
          societyName: profile.name,
          yearLabel,
          flat,
        });
      });
      await downloadWorkbook(
        workbook,
        `${profile.name}-All-Flats-Ledger-${yearLabel}.xlsx`,
      );
    } catch (error) {
      console.error("Download Error:", error);
      alert(`Error: ${(error as Error).message}`);
    }
  };

  const downloadAllMembersExcel = async () => {
    try {
      if (summaryStatements.length === 0) {
        alert("No members to download");
        return;
      }
      const workbook = new ExcelJS.Workbook();
      const used = new Set<string>(["dues summary"]);
      addDuesSummarySheet(workbook, {
        societyName: profile.name,
        yearLabel,
        statements: summaryStatements,
      });
      summaryStatements.forEach((statement) => {
        const location = formatMemberLocation(statement.member);
        addMemberStatementSheet(workbook, {
          sheetName: uniqueSheetName(
            `${location ? `${location} ` : ""}${statement.member.name}`,
            used,
          ),
          societyName: profile.name,
          yearLabel,
          statement,
        });
      });
      await downloadWorkbook(
        workbook,
        `${profile.name}-All-Members-Ledger-${yearLabel}.xlsx`,
      );
    } catch (error) {
      console.error("Download Error:", error);
      alert(`Error: ${(error as Error).message}`);
    }
  };

  const wordName = (...parts: string[]) => parts.filter(Boolean).join(" - ").replace(/[\\/:*?"<>|]/g, "-");

  /** Every member's (or flat's) account for the year in one Word file, a summary first. */
  const downloadAllWord = () => {
    const name = profile.name || "Society";
    if (view === "flat") {
      if (flatStatements.length === 0) {
        alert("No flats to download");
        return;
      }
      downloadWord(
        [flatSummaryTable(flatStatements, name, yearLabel), ...flatStatements.map((f) => flatStatementTable(f, name, yearLabel))],
        wordName(name, "Flats' accounts", yearLabel),
      );
      return;
    }
    if (summaryStatements.length === 0) {
      alert("No members to download");
      return;
    }
    downloadWord(
      [duesSummaryTable(summaryStatements, name, yearLabel), ...summaryStatements.map((st) => memberStatementTable(st, name, yearLabel))],
      wordName(name, "Members' accounts", yearLabel),
    );
  };

  /** The account on screen as a Word file. */
  const downloadOneWord = () => {
    const name = profile.name || "Society";
    if (selectedFlat) {
      downloadWord([flatStatementTable(selectedFlat, name, yearLabel)], wordName(name, `Flat ${selectedFlat.location}`, yearLabel));
    } else if (selectedStatement) {
      downloadWord([memberStatementTable(selectedStatement, name, yearLabel)], wordName(name, selectedStatement.member.name, yearLabel));
    }
  };

  const downloadExcel = async () => {
    try {
      const workbook = new ExcelJS.Workbook();
      if (selectedFlat) {
        addFlatStatementSheet(workbook, {
          sheetName: "Flat Ledger",
          societyName: profile.name,
          yearLabel,
          flat: selectedFlat,
        });
        await downloadWorkbook(
          workbook,
          `${profile.name}-Flat-${selectedFlat.location}-Ledger-${yearLabel}.xlsx`,
        );
        return;
      }
      if (selectedStatement) {
        addMemberStatementSheet(workbook, {
          sheetName: "Ledger",
          societyName: profile.name,
          yearLabel,
          statement: selectedStatement,
        });
        await downloadWorkbook(
          workbook,
          `${profile.name}-${selectedStatement.member.name}-Ledger-${yearLabel}.xlsx`,
        );
        return;
      }
      if (!simpleLedger || simpleLedger.transactions.length === 0) {
        alert("No transactions to download");
        return;
      }
      addSimpleLedgerSheet(workbook, {
        sheetName: "Ledger",
        societyName: profile.name,
        yearLabel,
        title: simpleLedger.title,
        openingBalance: simpleLedger.opening,
        transactions: simpleLedger.transactions,
      });
      await downloadWorkbook(
        workbook,
        `${profile.name}-${simpleLedger.title}-Ledger-${yearLabel}.xlsx`,
      );
    } catch (error) {
      console.error("Download Error:", error);
      alert(`Error: ${(error as Error).message}`);
    }
  };

  if (loading) {
    return (
      <div className="page">
        <PageLoader />
      </div>
    );
  }

  const personOptions = [
    ...(view === "flat"
      ? flatStatements.map((flat) => ({
          value: `${FLAT_PREFIX}${flat.key}`,
          label:
            flat.location === flat.owners[0].member.name
              ? flat.location
              : `${flat.location} - ${flatOwnersLabel(flat)}`,
        }))
      : members.map((m) => ({
          value: `${MEMBER_PREFIX}${m.id}`,
          label: `${formatMemberOptionLabel(m)}${isFormerMember(m) ? " – former" : ""}`,
        }))),
    ...expensePersons.map((name) => ({
      value: `${PERSON_PREFIX}${name}`,
      label: `${name} (expense)`,
    })),
  ];

  const demandsPath = `/society/${societyId}/year/${yearId}/demands`;
  const membersPath = `/society/${societyId}/members`;
  const anyDemand = hasAnyDemand(demands);
  const yearDemandTotal = Array.from(demandHeadTotals.values()).reduce(
    (sum, t) => sum + t.total,
    0,
  );
  const notSavedYet = !year?.demands && demands.length > 0;

  // ---------------------------------------------------------------------
  // Render helpers
  // ---------------------------------------------------------------------

  const dash = <span className="text-slate-300">—</span>;

  const downloadButton = (
    <>
      <button type="button" onClick={() => window.print()} className="btn btn-secondary btn-sm">
        <Icon name="printer" />
        Print
      </button>
      {(selectedFlat || selectedStatement) && (
        <button type="button" onClick={downloadOneWord} className="btn btn-secondary btn-sm">
          <Icon name="file" />
          Word
        </button>
      )}
      <button
        type="button"
        onClick={downloadExcel}
        className="btn btn-secondary btn-sm"
      >
        <Icon name="download" />
        Excel
      </button>
    </>
  );

  /** Letterhead, on paper only. */
  const printHeader = (title: string) => (
    <div className="print-only pb-4">
      <DocumentHeader society={profile} title={title} subtitle={`FY ${yearLabel}${lastDay === null ? "" : ` · as on ${formatDate(Date.now())}`}`} />
    </div>
  );

  const transferNote = (net: number) =>
    net !== 0 && (
      <p className="mt-1 text-xs text-slate-500">
        Includes {formatMoney(Math.abs(net))} {net > 0 ? "taken over" : "handed over"} on transfer
      </p>
    );

  /** What is due so far, in a year that isn't over; and apart from it the bills still to come. */
  const balanceCard = (s: MemberStatement | FlatStatement, all: string) => {
    const status = balanceStatus(s.dueAsOfToday);
    return (
      <StatCard
        label="Balance today"
        value={s.todayPaidUpTo === undefined ? formatDueBalance(s.dueAsOfToday) : formatMoney(s.dueAsOfToday)}
        tone={balanceTone(s.dueAsOfToday, s.todayPaidUpTo)}
        hint={
          s.todayPaidUpTo !== undefined
            ? `${paidUpToLabel(s.todayPaidUpTo)} – this is for the months to come`
            : all || (status === "due" ? "Owed to the society" : status === "advance" ? "Paid ahead" : "Everything due so far is paid")
        }
      >
        <p className="mt-1 text-xs text-slate-600">
          {closingHeading}: {formatDueBalance(s.closingDue)}
        </p>
        {writtenOffNote(s.writtenOff, [s])}
        {!all && transferNote(s.transferNet)}
      </StatCard>
    );
  };

  /** Money that isn't dues: received, paid, or taken back again. */
  const otherEntryCells = (t: DuesTransaction) => {
    const { text, amount } = otherEntry(t);
    return (
      <>
        <td>{text}</td>
        <td>{t.receiptNumber || "—"}</td>
        <td className={`num font-medium ${amount >= 0 ? "text-in" : "text-out"}`}>
          {formatMoney(t.transactionType === "income" ? amount : -amount)}
        </td>
      </>
    );
  };

  /** Per-head lines under "Charged this year". */
  const demandLines = (
    charges: ReadonlyArray<{ headId: string; name: string; demand: number }>,
  ) => {
    const lines = charges.filter((c) => c.demand > 0);
    if (lines.length === 0) return null;
    return (
      <ul className="mt-2 space-y-0.5 text-xs text-slate-500">
        {lines.map((c) => (
          <li key={c.headId} className="flex justify-between gap-2">
            <span className="min-w-0 truncate">{c.name}</span>
            <span className="tabular shrink-0">{formatMoney(c.demand)}</span>
          </li>
        ))}
      </ul>
    );
  };

  /** Why opening + charged − paid isn't the closing balance. */
  const writtenOffNote = (amount: number, accounts: Array<MemberStatement | FlatStatement>) =>
    amount > 0 && <span className="mt-1 block text-xs font-normal text-slate-500 print:whitespace-normal">After {formatMoney(amount)} {letOffWords(accounts)}</span>;

  /** The column of what reduces the balance. */
  const paidHeading = (s: MemberStatement | FlatStatement) => (s.writtenOff > 0 ? `Paid / ${letOffWords([s])}` : "Paid");

  const renderMemberLedger = (statement: MemberStatement) => {
    const { member } = statement;
    const seller = members.find((m) => m.id === member.previousMemberId);
    const buyer = members.find((m) => m.id === member.nextMemberId);
    const period = membershipLabel(member);
    const closingStatus = balanceStatus(statement.closingDue);
    const flat = flatByKey.get(flatKeyOf(member));
    const sharedFlat = !!flat && flat.owners.length > 1;

    return (
      <>
        {(period ||
          sharedFlat ||
          statement.transferredIn ||
          statement.transferredOut) && (
          <Alert tone="info">
            <div className="space-y-1">
              {period && (
                <p>
                  <span className="font-semibold">{member.name}</span> is
                  charged for the flat {period}.
                </p>
              )}
              {seller && member.joinDate && (
                <p>
                  Bought the flat from{" "}
                  <button
                    type="button"
                    className={inlineLink}
                    onClick={() => openMemberLedger(seller.id)}
                  >
                    {seller.name}
                  </button>{" "}
                  on {formatDate(member.joinDate)}
                  {member.transferBalance === "carry"
                    ? " and took over the seller's balance."
                    : "; the seller settles their own balance."}
                </p>
              )}
              {member.exitDate && (
                <p>
                  {buyer ? (
                    <>
                      Transferred the flat to{" "}
                      <button
                        type="button"
                        className={inlineLink}
                        onClick={() => openMemberLedger(buyer.id)}
                      >
                        {buyer.name}
                      </button>{" "}
                      on {formatDate(member.exitDate)}.
                    </>
                  ) : (
                    <>Left the society on {formatDate(member.exitDate)}.</>
                  )}
                  {statement.transferredOut &&
                    !statement.transferredOut.carry &&
                    closingStatus !== "nil" && (
                      <>
                        {" "}
                        Balance to settle with this member:{" "}
                        <span className="font-semibold">
                          {formatDueBalance(statement.closingDue)}
                        </span>
                        .
                      </>
                    )}
                </p>
              )}
              {sharedFlat && flat && (
                <p>
                  <button
                    type="button"
                    className={inlineLink}
                    onClick={() => openFlatLedger(flat.key)}
                  >
                    See flat {flat.location} as one ledger
                  </button>{" "}
                  ({flatOwnersLabel(flat)}).
                </p>
              )}
            </div>
          </Alert>
        )}

        {!statement.charges.some((c) => c.demand > 0 || c.amount > 0) && (
          <Alert
            tone="warning"
            action={
              <Link href={demandsPath} className="btn btn-secondary btn-sm">
                Add charges
              </Link>
            }
          >
            No charge is set for this member, so the ledger only shows
            payments. Add charges to see dues and advances.
          </Alert>
        )}

        <div className="no-print grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <StatCard
            label="Opening balance"
            value={formatDueBalance(statement.openingDue)}
            tone={balanceTone(statement.openingDue)}
            hint={
              balanceStatus(statement.openingDue) === "due"
                ? "Arrears from previous year"
                : balanceStatus(statement.openingDue) === "advance"
                  ? "Advance from previous year"
                  : "Nothing brought forward"
            }
          />
          <StatCard
            label="Charged this year"
            value={formatMoney(statement.demandTotal)}
          >
            {demandLines(statement.charges)}
          </StatCard>
          <StatCard
            label="Paid"
            value={formatMoney(statement.netPaid)}
            tone="green"
            hint={
              statement.reversalTotal > 0
                ? `After ${formatMoney(statement.reversalTotal)} reversed/refunded`
                : "Receipts towards dues"
            }
          />
          {statement.hasUpcomingDemand ? (
            balanceCard(statement, "")
          ) : (
            <StatCard
              label="Closing balance"
              value={
                statement.closingPaidUpTo === undefined
                  ? formatDueBalance(statement.closingDue)
                  : formatMoney(statement.closingDue)
              }
              tone={balanceTone(statement.closingDue, statement.closingPaidUpTo)}
              hint={
                statement.closingPaidUpTo !== undefined
                  ? `${paidUpToLabel(statement.closingPaidUpTo)} – this is for the months to come`
                  : closingStatus === "due"
                    ? "Member owes the society"
                    : closingStatus === "advance"
                      ? "Paid more than was charged – adjusted next year"
                      : statement.writtenOff > 0
                        ? "Nothing more is owed"
                        : "Fully settled"
              }
            >
              {writtenOffNote(statement.writtenOff, [statement])}
              {transferNote(statement.transferNet)}
            </StatCard>
          )}
        </div>

        <div id="ledger-content" className="print-part">
          {printHeader("Member's account")}
          <Section
            flush
            className="print:border-0!"
            title={`Dues ledger – ${member.name}`}
            description={[formatMemberLocation(member), `FY ${yearLabel}`]
              .filter(Boolean)
              .join(" · ")}
            actions={
              <div className="no-print flex flex-wrap gap-2">
                <StatementShare
                  societyId={societyId}
                  yearId={yearId}
                  yearLabel={yearLabel}
                  society={society}
                  statement={statement}
                  location={formatMemberLocation(member)}
                  link={year?.statementLinks?.[member.id] || null}
                  contactNumber={(member as LedgerMember).contactNumber}
                  email={(member as LedgerMember).email}
                  canShare={canEditSociety}
                  onChanged={() => fetchData(true)}
                />
                {downloadButton}
                {canEdit && balanceStatus(statement.dueAsOfToday) === "due" && statement.todayPaidUpTo === undefined && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setWritingOff(member.id)}>
                    Write off dues
                  </button>
                )}
                {canEdit && mostInterestOff(statement, Date.now()) > 0 && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setInterestOff(member.id)}>
                    Take off interest
                  </button>
                )}
              </div>
            }
          >
            <div className="overflow-x-auto">
              <SlideHint />
              <table className={ledgerTable}>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Particulars</th>
                    <th>Receipt</th>
                    <th className="num">Charged</th>
                    <th className="num">{paidHeading(statement)}</th>
                    <th className="num">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="bg-slate-50">
                    <td className="text-slate-400">—</td>
                    <td className="font-medium text-slate-900">
                      Opening balance brought forward
                    </td>
                    <td className="text-slate-400">—</td>
                    <td className="num">{dash}</td>
                    <td className="num">{dash}</td>
                    <td
                      className={`num font-semibold ${balanceClass(statement.openingDue)}`}
                    >
                      {formatDueBalance(statement.openingDue)}
                    </td>
                  </tr>
                  {statement.rows.map((row) => (
                    <tr
                      key={row.key}
                      className={`${row.upcoming ? "text-slate-400" : ""} ${
                        row.kind === "transfer-in" ||
                        row.kind === "transfer-out"
                          ? "bg-blue-50/50"
                          : ""
                      }`}
                    >
                      <td className="whitespace-nowrap">
                        {row.date === null ? "—" : formatDate(row.date)}
                      </td>
                      <td>
                        {row.particulars}
                        {row.writeOff && canEdit && (
                          <button
                            type="button"
                            className="no-print link ml-2"
                            disabled={saving}
                            onClick={() => row.writeOff && undoWriteOff(member, row.writeOff, row.credit)}
                          >
                            Undo
                          </button>
                        )}
                        {row.upcoming && (
                          <span className="ml-2 align-middle">
                            <Badge tone="slate">Upcoming</Badge>
                          </span>
                        )}
                      </td>
                      <td>{row.receiptNumber || "—"}</td>
                      <td className="num">
                        {row.debit ? (
                          <span
                            className={row.upcoming ? "" : "text-slate-900"}
                          >
                            {formatMoney(row.debit)}
                          </span>
                        ) : (
                          dash
                        )}
                      </td>
                      <td className="num">
                        {row.credit ? (
                          <span className={row.kind === "write-off" ? "text-slate-600" : "text-in"}>
                            {formatMoney(row.credit)}
                          </span>
                        ) : (
                          dash
                        )}
                      </td>
                      <td
                        className={`num font-semibold ${
                          row.upcoming ? "" : balanceClass(row.balance, row.paidUpTo)
                        }`}
                      >
                        <Balance amount={row.balance} paidUpTo={row.paidUpTo} />
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="print:table-row-group">
                  <tr>
                    <td colSpan={3}>{statement.hasUpcomingDemand ? "Total, with bills to come" : "Total / closing balance"}</td>
                    <td className="num text-slate-900">
                      {formatMoney(statement.debitTotal)}
                    </td>
                    <td className="num text-in">
                      {formatMoney(statement.creditTotal)}
                    </td>
                    <td
                      className={`num ${statement.hasUpcomingDemand ? "" : balanceClass(statement.closingDue, statement.closingPaidUpTo)}`}
                    >
                      <Balance amount={statement.closingDue} paidUpTo={statement.closingPaidUpTo} />
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </Section>
        </div>

        {statement.otherEntries.length > 0 && (
          <Section
            flush
            title={`Other entries for ${member.name}`}
            description="Not adjusted against dues (e.g. transfer fee, donation)."
          >
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Details</th>
                    <th>Receipt</th>
                    <th className="num">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {statement.otherEntries.map((t) => (
                    <tr key={t.id}>
                      <td className="whitespace-nowrap">
                        {formatDate(t.date)}
                      </td>
                      {otherEntryCells(t)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        )}
      </>
    );
  };

  const renderFlatLedger = (flat: FlatStatement) => {
    const multi = flat.owners.length > 1;
    const closingStatus = balanceStatus(flat.closingDue);
    const chargedHeads = flat.charges.filter((c) => c.demand > 0);

    return (
      <>
        {multi && (
          <Alert tone="info">
            <div className="space-y-1">
              <p>
                Flat <span className="font-semibold">{flat.location}</span>{" "}
                had {flat.owners.length} owners in FY {yearLabel}:{" "}
                {flat.owners.map((o, i) => {
                  const period = membershipLabel(o.member);
                  return (
                    <span key={o.member.id}>
                      {i > 0 && " → "}
                      <button
                        type="button"
                        className={inlineLink}
                        onClick={() => openMemberLedger(o.member.id)}
                      >
                        {o.member.name}
                      </button>
                      {period ? ` (${period})` : ""}
                    </span>
                  );
                })}
                .
              </p>
              <p>
                The balance below is for the flat as a whole. Each
                owner&apos;s own account – what they owe or get back – is in
                the Owners table.
              </p>
            </div>
          </Alert>
        )}

        {flat.doubleCharged && (
          <Alert tone="warning">
            More than one member is charged for the same months on this flat.
            If the flat was sold, record it with{" "}
            <Link href={membersPath} className={inlineLink}>
              Transfer flat
            </Link>{" "}
            on the seller (each owner is then charged only for their months);
            if one of them is a duplicate, edit or remove it.
          </Alert>
        )}

        {chargedHeads.length === 0 && (
          <Alert
            tone="warning"
            action={
              <Link href={demandsPath} className="btn btn-secondary btn-sm">
                Add charges
              </Link>
            }
          >
            No charge is set for this flat, so the ledger only shows payments.
            Add charges to see dues and advances.
          </Alert>
        )}

        <div className="no-print grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <StatCard
            label="Opening balance"
            value={formatDueBalance(flat.openingDue)}
            tone={balanceTone(flat.openingDue)}
            hint={multi ? "All owners together" : "Brought forward"}
          />
          <StatCard
            label="Charged this year"
            value={formatMoney(flat.demandTotal)}
          >
            {demandLines(chargedHeads)}
          </StatCard>
          <StatCard
            label="Paid"
            value={formatMoney(flat.netPaid)}
            tone="green"
            hint={
              flat.reversalTotal > 0
                ? `After ${formatMoney(flat.reversalTotal)} reversed/refunded`
                : "Receipts towards dues"
            }
          />
          {flat.hasUpcomingDemand ? (
            balanceCard(flat, multi ? "All owners together" : "")
          ) : (
            <StatCard
              label="Closing balance"
              value={
                flat.closingPaidUpTo === undefined
                  ? formatDueBalance(flat.closingDue)
                  : formatMoney(flat.closingDue)
              }
              tone={balanceTone(flat.closingDue, flat.closingPaidUpTo)}
              hint={
                flat.closingPaidUpTo !== undefined
                  ? `${paidUpToLabel(flat.closingPaidUpTo)} – this is for the months to come`
                  : multi
                    ? "All owners together"
                    : closingStatus === "due"
                      ? "Owed to the society"
                      : closingStatus === "advance"
                        ? "Paid more than was charged"
                        : flat.writtenOff > 0
                          ? "Nothing more is owed"
                          : "Fully settled"
              }
            >
              {writtenOffNote(flat.writtenOff, [flat])}
            </StatCard>
          )}
        </div>

        {multi && (
          <Section
            flush
            className="no-print"
            title="Owners"
            description="Each owner's own account. Click one to open their member ledger."
          >
            <div className="overflow-x-auto">
              <SlideHint />
              <table className={ledgerTable}>
                <thead>
                  <tr>
                    <th>Member</th>
                    <th className="num">Opening</th>
                    <th className="num">Charged</th>
                    <th className="num">Paid</th>
                    <th className="num">Closing</th>
                  </tr>
                </thead>
                <tbody>
                  {flat.owners.map((o) => {
                    const period = membershipLabel(o.member);
                    const settle =
                      o.transferredOut &&
                      !o.transferredOut.carry &&
                      balanceStatus(o.closingDue) !== "nil";
                    return (
                      <tr
                        key={o.member.id}
                        onClick={() => openMemberLedger(o.member.id)}
                        className="row-link"
                      >
                        <td>
                          {/* No own handler: the click reaches the row. */}
                          <button
                            type="button"
                            className="text-left font-medium text-slate-900 hover:text-blue-700"
                          >
                            {o.member.name}
                          </button>
                          {period && (
                            <span className="block text-xs text-slate-500">
                              {period}
                            </span>
                          )}
                        </td>
                        <td className={`num ${balanceClass(o.openingDue)}`}>
                          {formatDueBalance(o.openingDue)}
                        </td>
                        <td className="num text-slate-900">
                          {formatMoney(o.demandTotal)}
                        </td>
                        <td className="num text-in">
                          {formatMoney(o.netPaid)}
                        </td>
                        <td
                          className={`num font-semibold ${balanceClass(o.closingDue, o.closingPaidUpTo)}`}
                        >
                          <Balance amount={o.closingDue} paidUpTo={o.closingPaidUpTo} />
                          {writtenOffNote(o.writtenOff, [o])}
                          {settle && (
                            <span className="block text-xs font-normal text-slate-500">
                              to settle with this member
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Section>
        )}

        <div id="ledger-content" className="print-part">
          {printHeader("Flat account")}
          <Section
            flush
            className="print:border-0!"
            title={`Flat ledger – ${flat.location}`}
            description={`${flatOwnersLabel(flat)} · FY ${yearLabel}`}
            actions={<div className="no-print flex flex-wrap gap-2">{downloadButton}</div>}
          >
            <div className="overflow-x-auto">
              <SlideHint />
              <table className={ledgerTable}>
                <thead>
                  <tr>
                    <th>Date</th>
                    {multi && <th>Member</th>}
                    <th>Particulars</th>
                    <th>Receipt</th>
                    <th className="num">Charged</th>
                    <th className="num">{paidHeading(flat)}</th>
                    <th className="num">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="bg-slate-50">
                    <td className="text-slate-400">—</td>
                    {multi && <td className="text-slate-400">—</td>}
                    <td className="font-medium text-slate-900">
                      Opening balance brought forward
                    </td>
                    <td className="text-slate-400">—</td>
                    <td className="num">{dash}</td>
                    <td className="num">{dash}</td>
                    <td
                      className={`num font-semibold ${balanceClass(flat.openingDue)}`}
                    >
                      {formatDueBalance(flat.openingDue)}
                    </td>
                  </tr>
                  {flat.rows.map((row) => (
                    <tr
                      key={`${row.memberId}-${row.key}`}
                      className={`${row.upcoming ? "text-slate-400" : ""} ${
                        row.kind === "ownership" ||
                        row.kind === "transfer-in" ||
                        row.kind === "transfer-out"
                          ? "bg-blue-50/50"
                          : ""
                      }`}
                    >
                      <td className="whitespace-nowrap">
                        {row.date === null ? "—" : formatDate(row.date)}
                      </td>
                      {multi && <td>{row.memberName}</td>}
                      <td>
                        {row.particulars}
                        {row.upcoming && (
                          <span className="ml-2 align-middle">
                            <Badge tone="slate">Upcoming</Badge>
                          </span>
                        )}
                      </td>
                      <td>{row.receiptNumber || "—"}</td>
                      <td className="num">
                        {row.debit ? (
                          <span
                            className={row.upcoming ? "" : "text-slate-900"}
                          >
                            {formatMoney(row.debit)}
                          </span>
                        ) : (
                          dash
                        )}
                      </td>
                      <td className="num">
                        {row.credit ? (
                          <span className={row.kind === "write-off" ? "text-slate-600" : "text-in"}>
                            {formatMoney(row.credit)}
                          </span>
                        ) : (
                          dash
                        )}
                      </td>
                      <td
                        className={`num font-semibold ${
                          row.upcoming ? "" : balanceClass(row.balance, row.paidUpTo)
                        }`}
                      >
                        <Balance amount={row.balance} paidUpTo={row.paidUpTo} />
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="print:table-row-group">
                  <tr>
                    <td colSpan={multi ? 4 : 3}>{flat.hasUpcomingDemand ? "Total, with bills to come" : "Total / closing balance"}</td>
                    <td className="num text-slate-900">
                      {formatMoney(flat.debitTotal)}
                    </td>
                    <td className="num text-in">
                      {formatMoney(flat.creditTotal)}
                    </td>
                    <td className={`num ${flat.hasUpcomingDemand ? "" : balanceClass(flat.closingDue, flat.closingPaidUpTo)}`}>
                      <Balance amount={flat.closingDue} paidUpTo={flat.closingPaidUpTo} />
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </Section>
        </div>

        {flat.otherEntries.length > 0 && (
          <Section
            flush
            title={`Other entries for flat ${flat.location}`}
            description="Not adjusted against dues (e.g. transfer fee, donation)."
          >
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Date</th>
                    {multi && <th>Member</th>}
                    <th>Details</th>
                    <th>Receipt</th>
                    <th className="num">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {flat.otherEntries.map(({ memberName, transaction: t }) => (
                    <tr key={t.id}>
                      <td className="whitespace-nowrap">
                        {formatDate(t.date)}
                      </td>
                      {multi && <td>{memberName}</td>}
                      {otherEntryCells(t)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        )}
      </>
    );
  };

  const renderSimpleLedger = (ledger: NonNullable<typeof simpleLedger>) => {
    let running = ledger.opening;
    const totalIncome = ledger.transactions
      .filter((t) => t.transactionType === "income")
      .reduce((sum, t) => sum + signedAmount(t), 0);
    const totalExpense = ledger.transactions
      .filter((t) => t.transactionType === "expense")
      .reduce((sum, t) => sum + t.amount, 0);
    const netBalance = ledger.opening + totalIncome - totalExpense;

    return (
      <>
        <div className="no-print grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <StatCard label="Opening balance" value={formatMoney(ledger.opening)} />
          <StatCard
            label="Total income"
            value={formatMoney(totalIncome)}
            tone="green"
          />
          <StatCard
            label="Total expense"
            value={formatMoney(totalExpense)}
            tone="red"
          />
          <StatCard
            label="Net balance"
            value={formatMoney(netBalance)}
            tone={netBalance >= 0 ? "default" : "red"}
          />
        </div>

        <div id="ledger-content" className="print-part">
          {printHeader("Ledger")}
          <Section
            flush
            className="print:border-0!"
            title={`Ledger – ${ledger.title}`}
            description={`FY ${yearLabel}`}
            actions={<div className="no-print flex flex-wrap gap-2">{downloadButton}</div>}
          >
            <div className="overflow-x-auto">
              <SlideHint />
              <table className={ledgerTable}>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Details</th>
                    <th className="num">Income</th>
                    <th className="num">Expense</th>
                    <th className="num">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.opening !== 0 && (
                    <tr className="bg-slate-50">
                      <td className="text-slate-400">—</td>
                      <td className="font-medium text-slate-900">
                        Opening balance (not part of the accounts)
                      </td>
                      <td className="num">{dash}</td>
                      <td className="num">{dash}</td>
                      <td className="num font-semibold text-slate-900">
                        {formatMoney(ledger.opening)}
                      </td>
                    </tr>
                  )}
                  {ledger.transactions.map((transaction) => {
                    running += signedAmount(transaction);
                    return (
                      <tr key={transaction.id}>
                        <td className="whitespace-nowrap">
                          {formatDate(transaction.date)}
                        </td>
                        <td className="text-slate-900">
                          {transaction.transactionType === "income"
                            ? `Income from ${transaction.memberName}`
                            : `Expense: ${transaction.reason || transaction.expenseType || ""}`}
                        </td>
                        <td className="num font-medium">
                          {transaction.transactionType === "income" ? (
                            <span className="text-in">
                              {formatMoney(signedAmount(transaction))}
                            </span>
                          ) : (
                            dash
                          )}
                        </td>
                        <td className="num font-medium">
                          {transaction.transactionType === "expense" ? (
                            <span className="text-out">
                              {formatMoney(transaction.amount)}
                            </span>
                          ) : (
                            dash
                          )}
                        </td>
                        <td className="num font-semibold text-slate-900">
                          {formatMoney(running)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="print:table-row-group">
                  <tr>
                    <td colSpan={2}>Total</td>
                    <td className="num text-in">{formatMoney(totalIncome)}</td>
                    <td className="num text-out">
                      {formatMoney(totalExpense)}
                    </td>
                    <td className="num text-slate-900">
                      {formatMoney(netBalance)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </Section>
        </div>
      </>
    );
  };

  const hasResults =
    !!selectedFlat ||
    !!selectedStatement ||
    (!!simpleLedger && simpleLedger.transactions.length > 0);

  /** Printed alone, without the other members' dues. */
  const ledgerOpen = fetched && hasResults;

  return (
    <div className="page">
      <div className="no-print">
        <PageHeader
          title="Ledger"
          description="Each member's dues – what was charged and what was paid – or the ledger of any income or expense head."
          actions={
            <>
              <div className="segmented" role="group" aria-label="Ledger view">
                {(["member", "flat"] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => changeView(v)}
                    aria-pressed={view === v}
                  >
                    {v === "member" ? "Member-wise" : "Flat-wise"}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={downloadAllWord}
                className="btn btn-secondary"
                title={view === "flat" ? "Word file with a summary and every flat's account" : "Word file with a summary and every member's account"}
              >
                <Icon name="file" />
                {view === "flat" ? "All flats (Word)" : "All members (Word)"}
              </button>
              <AutoDownload run={downloadAllWord} />
              <button
                type="button"
                onClick={
                  view === "flat" ? downloadAllFlatsExcel : downloadAllMembersExcel
                }
                className="btn btn-secondary"
                title={
                  view === "flat"
                    ? "Excel file with a summary and every flat's ledger"
                    : "Excel file with a summary and every member's ledger"
                }
              >
                <Icon name="download" />
                {view === "flat" ? "All flats (Excel)" : "All members (Excel)"}
              </button>
            </>
          }
        />
      </div>

      <div className="space-y-6">
        {/* 1. Find a ledger */}
        <Section
          className="no-print"
          title="Find a ledger"
          description={
            view === "flat"
              ? "Flat-wise shows one ledger per flat. When a flat changed hands, every owner of the year is in it, with one running balance."
              : "Pick a member to see their dues for the year, or an income/expense head to see all its entries."
          }
        >
          <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:items-end">
            <Field label={view === "flat" ? "Flat or person" : "Member or person"}>
              <SearchableSelect
                value={selectedPerson}
                onChange={selectPerson}
                options={personOptions}
                placeholder={
                  view === "flat"
                    ? "Choose a flat or person"
                    : "Choose a member or person"
                }
                searchPlaceholder="Search by name or flat…"
                emptyText={view === "flat" ? "No flats found" : "No people found"}
              />
            </Field>

            <div
              className="flex items-center gap-3 md:min-h-10"
              aria-hidden="true"
            >
              <span className="h-px flex-1 bg-slate-200 md:hidden" />
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                or
              </span>
              <span className="h-px flex-1 bg-slate-200 md:hidden" />
            </div>

            <Field label="Income or expense head">
              <SearchableSelect
                value={selectedTransactionHead}
                onChange={selectHead}
                options={transactionHeadOptions(transactionHeads)}
                placeholder="Choose an income or expense head"
                searchPlaceholder="Search heads…"
                emptyText="No income or expense heads yet"
              />
            </Field>
          </div>

          <div className="mt-4">
            <button
              type="button"
              onClick={handleFetchLedger}
              className="btn btn-primary w-full sm:w-auto"
            >
              <Icon name="search" />
              Show ledger
            </button>
          </div>

          {/* Member opening balance */}
          {selectedMember && selectedStatement && (
            <div className="card-muted mt-4 p-4">
              {editingDues ? (
                <div className="space-y-3">
                  <p className="text-sm font-semibold text-slate-900">
                    Opening balance for {selectedMember.name}
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field
                      label="Amount"
                      htmlFor="ledger-opening-amount"
                      hint="Enter 0 if there is none."
                    >
                      <input
                        id="ledger-opening-amount"
                        type="number"
                        min="0"
                        step="0.01"
                        inputMode="decimal"
                        value={duesForm.openingAmount}
                        onChange={(e) =>
                          setDuesForm({
                            ...duesForm,
                            openingAmount: e.target.value,
                          })
                        }
                        className="input"
                        placeholder="0.00"
                        autoFocus
                      />
                    </Field>
                    <Field label="Type" htmlFor="ledger-opening-type">
                      <select
                        id="ledger-opening-type"
                        value={duesForm.openingType}
                        onChange={(e) =>
                          setDuesForm({
                            ...duesForm,
                            openingType: e.target.value as
                              | "arrears"
                              | "advance",
                          })
                        }
                        className="input"
                      >
                        <option value="arrears">
                          Arrears – member owes the society
                        </option>
                        <option value="advance">
                          Advance – member paid extra
                        </option>
                      </select>
                    </Field>
                    {duesForm.openingType === "arrears" && (isInterestOn(interest) || !!selectedStatement.openingInterest) && (
                      <Field label="Of which interest" htmlFor="ledger-opening-interest" hint="Interest earns no interest itself.">
                        <input
                          id="ledger-opening-interest"
                          type="number"
                          min="0"
                          step="0.01"
                          inputMode="decimal"
                          value={duesForm.interest}
                          onChange={(e) => setDuesForm({ ...duesForm, interest: e.target.value })}
                          className="input"
                          placeholder="0.00"
                        />
                      </Field>
                    )}
                    {duesForm.openingType === "arrears" && oneAmounts.dues.length > 1 && (
                      <Field label="Which dues are they?" htmlFor="ledger-opening-from">
                        <select
                          id="ledger-opening-from"
                          value={duesForm.from}
                          onChange={(e) => setDuesForm({ ...duesForm, from: e.target.value })}
                          className="input"
                        >
                          {oneAmounts.dues.map((d) => (
                            <option key={d.name} value={d.name}>
                              {d.name} ({formatMoney(d.amount)})
                            </option>
                          ))}
                        </select>
                      </Field>
                    )}
                  </div>
                  {(() => {
                    const plan = openingPlan(selectedStatement);
                    const now = selectedStatement.openingParts || [];
                    return (
                      <div className="space-y-1 text-sm text-slate-700">
                        {now.length > 0 && <p>Saved now: {partsText(now)}.</p>}
                        {plan.parts.length > 0 && plan.opening !== selectedStatement.openingDue && <p>It becomes: {partsText(plan.parts)}.</p>}
                        {plan.shown.map((m) => (
                          <p key={m.one.name}>{oneAmountText(m)}</p>
                        ))}
                      </div>
                    );
                  })()}
                  <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                    <button
                      type="button"
                      onClick={() => setEditingDues(false)}
                      className="btn btn-secondary btn-sm"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveDues}
                      disabled={saving}
                      className="btn btn-primary btn-sm"
                    >
                      {saving ? "Saving…" : "Save"}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-700">
                      Opening balance for {selectedMember.name}
                    </p>
                    <p
                      className={`tabular mt-0.5 text-lg font-bold ${balanceClass(selectedStatement.openingDue)}`}
                    >
                      {formatDueBalance(selectedStatement.openingDue)}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {balanceStatus(selectedStatement.openingDue) === "due"
                        ? "Arrears: member owes from last year"
                        : balanceStatus(selectedStatement.openingDue) ===
                            "advance"
                          ? "Advance: member paid extra last year"
                          : "No opening balance"}
                      {selectedStatement.openingIsLegacy
                        ? " (from the old opening balance; save to confirm)"
                        : ""}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {selectedStatement.charges.some((c) => c.amount > 0)
                        ? `Charged: ${selectedStatement.charges
                            .filter((c) => c.amount > 0)
                            .map(describeCharge)
                            .join(" · ")}`
                        : "No charge set for this member"}
                      {" · "}
                      <Link href={demandsPath} className="link">
                        {canEdit ? "Change the charges" : "See the charges"}
                      </Link>
                    </p>
                  </div>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={startEditDues}
                      className="btn btn-secondary btn-sm self-start"
                    >
                      <Icon name="edit" />
                      Edit
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Someone who isn't a member: an amount typed here before is only shown. */}
          {selectedOtherName && (
            <div className="card-muted mt-4 space-y-1 p-4 text-sm text-slate-700">
              {otherOpeningBalance(selectedOtherName) !== 0 && (
                <p>
                  Opening balance typed here before:{" "}
                  <span className="tabular font-semibold text-slate-900">{formatMoney(otherOpeningBalance(selectedOtherName))}</span>. It is not part of
                  the accounts.
                </p>
              )}
              <p>
                Did the society still owe {selectedOtherName} something at the start of the year? Enter it in{" "}
                <Link href={`/society/${societyId}/year/${yearId}/last-year`} className="link">
                  Last year&apos;s figures
                </Link>
                , as an unpaid expense. Then it is in the accounts.
              </p>
            </div>
          )}

          {selectedFlat && (
            <p className="card-muted mt-4 p-4 text-sm text-slate-600">
              Opening balances are kept per member. To change one, open the
              owner&apos;s ledger from the Owners table or switch to
              Member-wise.
            </p>
          )}
        </Section>

        {/* 2. Results */}
        <div
          ref={resultsRef}
          className="scroll-mt-40 space-y-6 empty:hidden sm:scroll-mt-32"
        >
          {fetched &&
            (!hasResults ? (
              <div className="card">
                <EmptyState
                  icon="search"
                  title="Nothing to show"
                  description={`No transactions found for ${
                    simpleLedger?.title ||
                    `this selection in FY ${yearLabel}`
                  }.`}
                />
              </div>
            ) : selectedFlat ? (
              renderFlatLedger(selectedFlat)
            ) : selectedStatement ? (
              renderMemberLedger(selectedStatement)
            ) : (
              simpleLedger && renderSimpleLedger(simpleLedger)
            ))}
        </div>

        {/* 3. Demand vs collection for everyone */}
        {view === "flat" ? (
          <Section
            flush
            className={ledgerOpen ? "no-print" : "print-wide"}
            title="All flats: charged and paid"
            description={`FY ${yearLabel}. One line per flat; when a flat changed hands, all its owners of the year are added together. Click a flat to open its ledger.`}
          >
            {flatStatements.length === 0 ? (
              <EmptyState
                icon="building"
                title="No flats yet"
                description="Add members in the Members tab to see their flats here."
              />
            ) : (
              <div className="overflow-x-auto">
                <SlideHint />
                <table className={ledgerTable}>
                  <thead>
                    <tr>
                      <th>Flat</th>
                      <th>Owner(s)</th>
                      <th className="num">Opening</th>
                      <th className="num">Charged</th>
                      <th className="num">Paid</th>
                      {lastDay !== null && <th className="num">Due today</th>}
                      <th className="num print:whitespace-normal!">{closingHeading}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {flatStatements.map((f) => {
                      const multi = f.owners.length > 1;
                      return (
                        <tr
                          key={f.key}
                          onClick={() => openFlatLedger(f.key)}
                          className={`row-link ${
                            selectedFlat?.key === f.key ? "bg-blue-50/60" : ""
                          }`}
                        >
                          <td className="whitespace-nowrap">
                            {/* No own handler: the click reaches the row. */}
                            <button
                              type="button"
                              className="font-medium text-slate-900 hover:text-blue-700"
                            >
                              {f.location}
                            </button>
                            {f.doubleCharged && (
                              <span
                                className="ml-2 align-middle"
                                title="More than one member is charged for the same months"
                              >
                                <Badge tone="amber">Check</Badge>
                              </span>
                            )}
                          </td>
                          <td>
                            {f.owners.map((o) => {
                              const period = membershipLabel(o.member);
                              return (
                                <span key={o.member.id} className="block">
                                  <span className="font-medium text-slate-900">
                                    {o.member.name}
                                  </span>
                                  {period && (
                                    <span className="text-xs text-slate-500">
                                      {" "}
                                      · {period}
                                    </span>
                                  )}
                                </span>
                              );
                            })}
                          </td>
                          <td className={`num ${balanceClass(f.openingDue)}`}>
                            {formatDueBalance(f.openingDue)}
                          </td>
                          <td
                            className="num text-slate-900"
                            title={f.charges
                              .filter((c) => c.demand > 0)
                              .map((c) => `${c.name}: ${formatMoney(c.demand)}`)
                              .join("\n")}
                          >
                            {formatMoney(f.demandTotal)}
                          </td>
                          <td className="num text-in">
                            {formatMoney(f.netPaid)}
                          </td>
                          {lastDay !== null && (
                            <td className={`num font-semibold ${balanceClass(f.dueAsOfToday, f.todayPaidUpTo)}`}>
                              <Balance amount={f.dueAsOfToday} paidUpTo={f.todayPaidUpTo} />
                            </td>
                          )}
                          <td
                            className={`num ${lastDay === null ? `font-semibold ${balanceClass(f.closingDue, f.closingPaidUpTo)}` : "text-slate-600"}`}
                          >
                            <Balance amount={f.closingDue} paidUpTo={f.closingPaidUpTo} />
                            {writtenOffNote(f.writtenOff, [f])}
                            {multi &&
                              f.owners
                                .filter(
                                  (o) => balanceStatus(o.closingDue) !== "nil",
                                )
                                .map((o) => (
                                  <span
                                    key={o.member.id}
                                    className="block text-xs font-normal text-slate-500"
                                  >
                                    {o.member.name}:{" "}
                                    {formatDueBalance(o.closingDue, o.closingPaidUpTo)}
                                  </span>
                                ))}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={3}>Total ({flatStatements.length} flats)</td>
                      <td className="num text-slate-900">
                        {formatMoney(summaryTotals.demand)}
                      </td>
                      <td className="num text-in">
                        {formatMoney(summaryTotals.paid)}
                      </td>
                      {lastDay !== null && (
                        <td className="num">
                          <span className="block text-out">{formatMoney(flatTotals.dueToday)} Due</span>
                          <span className="block text-in">{formatMoney(flatTotals.advanceToday)} Advance</span>
                        </td>
                      )}
                      <td className={lastDay === null ? "num" : "num font-normal"}>
                        <span className={lastDay === null ? "block text-out" : "block"}>
                          {formatMoney(flatTotals.due)} Due
                        </span>
                        <span className={lastDay === null ? "block text-in" : "block"}>
                          {formatMoney(flatTotals.advance)} Advance
                        </span>
                        {writtenOffNote(summaryTotals.writtenOff, summaryStatements)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </Section>
        ) : (
          <Section
            flush
            className={ledgerOpen ? "no-print" : "print-wide"}
            title="All members: charged and paid"
            description={`FY ${yearLabel}. Click a member to open their ledger. When a flat changed hands, each owner is listed for their own months.`}
          >
            {summaryStatements.length === 0 ? (
              <EmptyState
                icon="users"
                title="No members yet"
                description="Add members in the Members tab to see their dues here."
              />
            ) : (
              <div className="overflow-x-auto">
                <SlideHint />
                <table className={ledgerTable}>
                  <thead>
                    <tr>
                      <th>Flat</th>
                      <th>Member</th>
                      <th className="num">Opening</th>
                      <th className="num">Charged</th>
                      <th className="num">Paid</th>
                      {lastDay !== null && <th className="num">Due today</th>}
                      <th className="num print:whitespace-normal!">{closingHeading}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summaryStatements.map((s) => {
                      const period = membershipLabel(s.member);
                      const isSelected = selectedMember?.id === s.member.id;
                      return (
                        <tr
                          key={s.member.id}
                          onClick={() => openMemberLedger(s.member.id)}
                          className={`row-link ${isSelected ? "bg-blue-50/60" : ""}`}
                        >
                          <td className="whitespace-nowrap text-slate-600">
                            {formatMemberLocation(s.member) || "—"}
                          </td>
                          <td>
                            {/* No own handler: the click reaches the row. */}
                            <button
                              type="button"
                              className="text-left font-medium text-slate-900 hover:text-blue-700"
                            >
                              {s.member.name}
                            </button>
                            {isFormerMember(s.member) && (
                              <span className="ml-2 align-middle">
                                <Badge tone="slate">Former</Badge>
                              </span>
                            )}
                            {period && (
                              <span className="block text-xs text-slate-500">
                                {period}
                              </span>
                            )}
                          </td>
                          <td className={`num ${balanceClass(s.openingDue)}`}>
                            {formatDueBalance(s.openingDue)}
                          </td>
                          <td
                            className="num text-slate-900"
                            title={s.charges
                              .filter((c) => c.demand > 0)
                              .map((c) => `${c.name}: ${formatMoney(c.demand)}`)
                              .join("\n")}
                          >
                            {formatMoney(s.demandTotal)}
                          </td>
                          <td className="num text-in">
                            {formatMoney(s.netPaid)}
                          </td>
                          {lastDay !== null && (
                            <td className={`num font-semibold ${balanceClass(s.dueAsOfToday, s.todayPaidUpTo)}`}>
                              <Balance amount={s.dueAsOfToday} paidUpTo={s.todayPaidUpTo} />
                            </td>
                          )}
                          <td
                            className={`num ${lastDay === null ? `font-semibold ${balanceClass(s.closingDue, s.closingPaidUpTo)}` : "text-slate-600"}`}
                          >
                            <Balance amount={s.closingDue} paidUpTo={s.closingPaidUpTo} />
                            {writtenOffNote(s.writtenOff, [s])}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={3}>Total</td>
                      <td className="num text-slate-900">
                        {formatMoney(summaryTotals.demand)}
                      </td>
                      <td className="num text-in">
                        {formatMoney(summaryTotals.paid)}
                      </td>
                      {lastDay !== null && (
                        <td className="num">
                          <span className="block text-out">{formatMoney(summaryTotals.dueToday)} Due</span>
                          <span className="block text-in">{formatMoney(summaryTotals.advanceToday)} Advance</span>
                        </td>
                      )}
                      <td className={lastDay === null ? "num" : "num font-normal"}>
                        <span className={lastDay === null ? "block text-out" : "block"}>
                          {formatMoney(summaryTotals.due)} Due
                        </span>
                        <span className={lastDay === null ? "block text-in" : "block"}>
                          {formatMoney(summaryTotals.advance)} Advance
                        </span>
                        {writtenOffNote(summaryTotals.writtenOff, summaryStatements)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </Section>
        )}

        {/* 4. Demands of the year (setup) */}
        <Section
          flush
          className="no-print"
          title="Charges"
          description={`What members are charged in FY ${yearLabel}. Dues and advances are worked out against the total of all charges.`}
          actions={
            <Link href={demandsPath} className="btn btn-secondary btn-sm">
              <Icon name="receipt" />
              {!canEdit ? "See the charges" : demands.length ? "Change the charges" : "Add charges"}
            </Link>
          }
        >
          {notSavedYet && (
            <div className="px-4 pt-4 sm:px-5">
              <Alert tone="info">
                Your maintenance setting is now the charge
                &quot;Maintenance&quot;. Add more (sinking fund, parking,
                one-time contributions, …) in Bills → Charges &amp; interest.
              </Alert>
            </div>
          )}

          {anyDemand ? (
            <div className={`overflow-x-auto ${notSavedYet ? "mt-4" : ""}`}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Purpose</th>
                    <th>Charged</th>
                    <th className="num">Total for year</th>
                  </tr>
                </thead>
                <tbody>
                  {demands.map((d) => {
                    const totals = demandHeadTotals.get(d.id);
                    const differs = Object.keys(d.memberAmounts).length;
                    return (
                      <tr key={d.id}>
                        <td className="font-medium text-slate-900">
                          {d.name}
                        </td>
                        <td className="text-slate-600">
                          {d.mode === "same"
                            ? `${formatMoney(d.amount)} ${frequencyPer(d.frequency)} per flat${
                                d.frequency !== "one-time" && !when(d)
                                  ? ` (${formatMoney(annualAmount(d.amount, d.frequency))} a year)`
                                  : ""
                              }${differs ? ` · ${differs} flat${differs === 1 ? "" : "s"} different` : ""}${when(d)}`
                            : `${frequencyLabel(d.frequency)} · own amount per flat${whenCharged(0, { ...d, earlier: undefined })}`}
                        </td>
                        <td className="num font-semibold text-slate-900">
                          {formatMoney(totals?.total || 0)}
                          <span className="block text-xs font-normal text-slate-500">
                            {totals?.flats || 0} flat
                            {totals?.flats === 1 ? "" : "s"}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={2}>Total charged</td>
                    <td className="num">{formatMoney(yearDemandTotal)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : (
            <div className="px-4 pt-4 sm:px-5">
              <Alert tone="warning">
                No charges yet. Until they are added, member ledgers only show
                what was paid, not what is due or paid in advance.
              </Alert>
            </div>
          )}

          <div
            className={`space-y-4 px-4 py-4 sm:px-5 ${
              anyDemand ? "border-t border-slate-200" : ""
            }`}
          >
            <p className="text-xs text-slate-500">
              Counted as paid towards dues:{" "}
              {countedIncomeHeads(demands).join(", ")}, and {PREVIOUS_DUES_HEAD}{" "}
              for a member who owed something on the first day. An &quot;
              {ADVANCE_REFUND_EXPENSE_TYPE}&quot; expense for a member gives
              back what they had paid ahead (older entries name the member in
              the notes).
            </p>

            {previousYear && canEdit && (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-slate-600">
                  Start this year with what each member owed or had paid ahead
                  at the end of FY {previousYear.year}. Press it again when that
                  year was corrected.
                </p>
                <button
                  type="button"
                  onClick={handleCarryForward}
                  disabled={saving}
                  className="btn btn-secondary btn-sm shrink-0"
                >
                  <Icon name="arrowRight" />
                  Bring forward from last year
                </button>
              </div>
            )}
          </div>
        </Section>
      </div>

      {interestOff && statements.get(interestOff) && (
        <InterestOffDialog
          societyId={societyId}
          yearId={yearId}
          yearLabel={yearLabel}
          statement={statements.get(interestOff) as MemberStatement}
          demands={demands}
          chart={chartOfYear(year, society?.accounts)}
          onClose={() => setInterestOff("")}
          onSaved={(id, record) => {
            keepWriteOff(interestOff, id, record);
            setInterestOff("");
          }}
        />
      )}
      {writingOff && (
        <WriteOffDialog
          societyId={societyId}
          yearId={yearId}
          memberId={writingOff}
          onClose={() => setWritingOff("")}
          onSaved={(id, record) => {
            keepWriteOff(writingOff, id, record);
            setWritingOff("");
          }}
        />
      )}
    </div>
  );
}
