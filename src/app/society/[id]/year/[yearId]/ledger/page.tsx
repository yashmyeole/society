"use client";

import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useRouter, useParams } from "next/navigation";
import { signOut } from "firebase/auth";
import { ref, get, set, update } from "firebase/database";
import ExcelJS from "exceljs";
import { auth, db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { HeaderActions } from "@/components/HeaderActions";
import { SearchableSelect } from "@/components/SearchableSelect";
import { formatDate } from "@/lib/dateFormat";
import {
  type BillingCycle,
  type DuesMember,
  type DuesTransaction,
  type MaintenanceSettings,
  type MemberDuesRecord,
  type MemberStatement,
  ADVANCE_REFUND_EXPENSE_TYPE,
  BILLING_CYCLE_OPTIONS,
  MAINTENANCE_INCOME_TYPES,
  balanceStatus,
  buildYearStatements,
  cycleMonths,
  decodeDbKey,
  encodeDbKey,
  formatDueBalance,
  formatMemberLocation,
  formatMemberOptionLabel,
  getFinancialYearStart,
  isFormerMember,
  isMemberActiveInYear,
  isStatementRelevant,
  membershipLabel,
  normaliseSettings,
  orderMembersByFlat,
} from "@/lib/memberDues";
import {
  addDuesSummarySheet,
  addMemberStatementSheet,
  addSimpleLedgerSheet,
  downloadWorkbook,
  uniqueSheetName,
} from "@/lib/ledgerExcel";

interface LedgerTransaction extends DuesTransaction {
  memberName: string;
  userId?: string;
}

interface FinancialYearRecord {
  year: string;
  societyId?: string;
  userId?: string;
  createdAt?: number;
  maintenance?: Partial<MaintenanceSettings>;
  memberDues?: Record<string, MemberDuesRecord>;
  /** Opening balances for non-member ledgers, keyed by encoded name. */
  personOpeningBalances?: Record<string, number>;
}

interface FinancialYearEntry extends FinancialYearRecord {
  id: string;
}

interface Society {
  name: string;
  address: string;
}

interface MemberRecord {
  name?: string;
  wing?: string;
  flatNumber?: string;
  societyId?: string;
  userId?: string;
  joinDate?: number | null;
  exitDate?: number | null;
  previousMemberId?: string | null;
  nextMemberId?: string | null;
  transferBalance?: DuesMember["transferBalance"];
}

type LegacyBalances = Record<string, Record<string, number>>;

const MEMBER_PREFIX = "m:";
const PERSON_PREFIX = "p:";

const money = (n: number) => `₹${n.toFixed(2)}`;

const balanceClass = (balance: number) => {
  const status = balanceStatus(balance);
  if (status === "due") return "text-red-600";
  if (status === "advance") return "text-emerald-600";
  return "text-gray-600";
};

const normaliseName = (name?: string) =>
  (name || "").trim().replace(/\s+/g, " ").toLowerCase();

/** Income adds (a debit-type income is a reversal), expense subtracts. */
const signedAmount = (t: DuesTransaction) =>
  t.transactionType === "income"
    ? t.type === "debit"
      ? -t.amount
      : t.amount
    : -t.amount;

const transactionHeadOptions = (
  heads: Array<{ head: string; type: "income" | "expense" }>,
) =>
  heads.map((headData) => ({
    value: headData.head,
    label: `${headData.head} (${headData.type === "income" ? "Income" : "Expense"})`,
  }));

export default function LedgerPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const [society, setSociety] = useState<Society | null>(null);
  const [year, setYear] = useState<FinancialYearRecord | null>(null);
  const [societyYears, setSocietyYears] = useState<FinancialYearEntry[]>([]);
  const [members, setMembers] = useState<DuesMember[]>([]);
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

  // Maintenance settings editor
  const [editingSettings, setEditingSettings] = useState(false);
  const [settingsForm, setSettingsForm] = useState({
    monthlyCharge: "",
    billingCycle: "monthly" as BillingCycle,
  });

  // Member opening balance / charge editor
  const [editingDues, setEditingDues] = useState(false);
  const [duesForm, setDuesForm] = useState({
    openingAmount: "",
    openingType: "arrears" as "arrears" | "advance",
    monthlyCharge: "",
  });

  // Non-member opening balance editor
  const [editingOpeningBalance, setEditingOpeningBalance] = useState(false);
  const [tempOpeningBalance, setTempOpeningBalance] = useState<string>("");

  const resultsRef = useRef<HTMLDivElement>(null);
  const { user } = useAuth();
  const router = useRouter();

  useEffect(() => {
    fetchData();
  }, [user, societyId, yearId]);

  const fetchData = async () => {
    if (!user || !societyId || !yearId) return;

    try {
      setLoading(true);

      const societySnapshot = await get(ref(db, `societies/${societyId}`));
      if (societySnapshot.exists()) {
        setSociety(societySnapshot.val() as Society);
      }

      const yearSnapshot = await get(ref(db, `financialYears/${yearId}`));
      if (yearSnapshot.exists()) {
        setYear(yearSnapshot.val() as FinancialYearRecord);
      }

      // Members (including former members of transferred flats)
      const membersSnapshot = await get(ref(db, "members"));
      const membersData: DuesMember[] = [];
      if (membersSnapshot.exists()) {
        const allMembers = membersSnapshot.val() as Record<
          string,
          MemberRecord
        >;
        Object.entries(allMembers).forEach(([key, value]) => {
          if (value.societyId === societyId && value.userId === user.uid) {
            membersData.push({
              id: key,
              name: value.name || "",
              wing: value.wing || "",
              flatNumber: value.flatNumber || "",
              joinDate: value.joinDate ?? null,
              exitDate: value.exitDate ?? null,
              previousMemberId: value.previousMemberId ?? null,
              nextMemberId: value.nextMemberId ?? null,
              transferBalance: value.transferBalance ?? null,
            });
          }
        });
      }
      setMembers(orderMembersByFlat(membersData));

      // Transactions of this society (all years; previous year is needed to
      // carry closing balances forward)
      const transSnapshot = await get(ref(db, "transactions"));
      const transData: LedgerTransaction[] = [];
      if (transSnapshot.exists()) {
        const allTransactions = transSnapshot.val() as Record<
          string,
          Omit<LedgerTransaction, "id">
        >;
        Object.entries(allTransactions).forEach(([key, value]) => {
          if (
            value.userId === user.uid &&
            (value.societyId === societyId || value.yearId === yearId)
          ) {
            transData.push({
              ...value,
              id: key,
              memberName: value.memberName || "",
              amount: Number(value.amount) || 0,
              date: value.date || Date.now(),
            });
          }
        });
      }
      transData.sort((a, b) => a.date - b.date);
      setSocietyTransactions(transData);

      // Other financial years of this society (for carry forward)
      try {
        const yearsSnapshot = await get(ref(db, "financialYears"));
        const years: FinancialYearEntry[] = [];
        if (yearsSnapshot.exists()) {
          const allYears = yearsSnapshot.val() as Record<
            string,
            FinancialYearRecord
          >;
          Object.entries(allYears).forEach(([key, value]) => {
            if (value.societyId === societyId && value.userId === user.uid) {
              years.push({ ...value, id: key });
            }
          });
        }
        setSocietyYears(years);
      } catch (error) {
        console.error("Error fetching financial years:", error);
        setSocietyYears([]);
      }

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
  const settings = useMemo(
    () => normaliseSettings(year?.maintenance),
    [year],
  );
  const memberDues = useMemo(() => year?.memberDues || {}, [year]);

  const yearTransactions = useMemo(
    () => societyTransactions.filter((t) => t.yearId === yearId),
    [societyTransactions, yearId],
  );

  const statements = useMemo(
    () =>
      buildYearStatements({
        members,
        yearLabel,
        settings,
        memberDues,
        legacyOpeningByName: legacyBalances[yearId],
        transactions: yearTransactions,
      }),
    [members, yearLabel, settings, memberDues, legacyBalances, yearId, yearTransactions],
  );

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
    let due = 0;
    let advance = 0;
    summaryStatements.forEach((s) => {
      demand += s.demandTotal;
      paid += s.netPaid;
      if (s.closingDue > 0) due += s.closingDue;
      else advance += -s.closingDue;
    });
    return { demand, paid, due, advance };
  }, [summaryStatements]);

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
      return {
        title: selectedTransactionHead,
        opening: 0,
        transactions: yearTransactions.filter((t) =>
          t.transactionType === "income"
            ? t.incomeType === selectedTransactionHead
            : t.expenseType === selectedTransactionHead,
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
  }, [selectedTransactionHead, selectedOtherName, yearTransactions, otherOpeningBalance]);

  const previousYear = useMemo(() => {
    const currentStart = getFinancialYearStart(yearLabel);
    const others = societyYears.filter((y) => y.id !== yearId);
    if (currentStart) {
      const match = others.find(
        (y) =>
          getFinancialYearStart(y.year)?.getFullYear() ===
          currentStart.getFullYear() - 1,
      );
      if (match) return match;
    }
    const currentCreated = year?.createdAt ?? Number.POSITIVE_INFINITY;
    return others
      .filter((y) => (y.createdAt ?? 0) < currentCreated)
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0];
  }, [societyYears, yearId, yearLabel, year]);

  // ---------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------

  const selectPerson = (value: string) => {
    setSelectedPerson(value);
    setSelectedTransactionHead("");
    setFetched(false);
    setEditingDues(false);
    setEditingOpeningBalance(false);
  };

  const selectHead = (value: string) => {
    setSelectedTransactionHead(value);
    setSelectedPerson("");
    setFetched(false);
    setEditingDues(false);
    setEditingOpeningBalance(false);
  };

  const handleFetchLedger = () => {
    if (!selectedPerson && !selectedTransactionHead) {
      alert("Please select either a person or a transaction head");
      return;
    }
    setFetched(true);
  };

  const openMemberLedger = (memberId: string) => {
    selectPerson(`${MEMBER_PREFIX}${memberId}`);
    setFetched(true);
    setTimeout(
      () => resultsRef.current?.scrollIntoView({ behavior: "smooth" }),
      50,
    );
  };

  const startEditSettings = () => {
    setSettingsForm({
      monthlyCharge: settings.monthlyCharge ? String(settings.monthlyCharge) : "",
      billingCycle: settings.billingCycle,
    });
    setEditingSettings(true);
  };

  const handleSaveSettings = async () => {
    const monthlyCharge = settingsForm.monthlyCharge
      ? parseFloat(settingsForm.monthlyCharge)
      : 0;
    if (isNaN(monthlyCharge) || monthlyCharge < 0) {
      alert("Please enter a valid monthly maintenance amount");
      return;
    }
    const next: MaintenanceSettings = {
      monthlyCharge,
      billingCycle: settingsForm.billingCycle,
    };
    setSaving(true);
    try {
      await set(ref(db, `financialYears/${yearId}/maintenance`), next);
      setYear((prev) => (prev ? { ...prev, maintenance: next } : prev));
      setEditingSettings(false);
    } catch (error) {
      console.error("Error saving maintenance settings:", error);
      alert("Error saving maintenance settings");
    } finally {
      setSaving(false);
    }
  };

  const startEditDues = () => {
    if (!selectedMember || !selectedStatement) return;
    const opening = selectedStatement.openingDue;
    const override = memberDues[selectedMember.id]?.monthlyCharge;
    setDuesForm({
      openingAmount: opening ? String(Math.abs(opening)) : "",
      openingType: opening < 0 ? "advance" : "arrears",
      monthlyCharge: typeof override === "number" ? String(override) : "",
    });
    setEditingDues(true);
  };

  const handleSaveDues = async () => {
    if (!selectedMember) return;
    const amount = duesForm.openingAmount
      ? parseFloat(duesForm.openingAmount)
      : 0;
    if (isNaN(amount) || amount < 0) {
      alert("Please enter the opening balance as a positive amount");
      return;
    }
    const charge =
      duesForm.monthlyCharge.trim() === ""
        ? null
        : parseFloat(duesForm.monthlyCharge);
    if (charge !== null && (isNaN(charge) || charge < 0)) {
      alert("Please enter a valid monthly charge, or leave it empty");
      return;
    }
    const record: MemberDuesRecord = {
      openingDue: duesForm.openingType === "advance" ? -amount : amount,
      monthlyCharge: charge,
    };
    setSaving(true);
    try {
      await set(
        ref(db, `financialYears/${yearId}/memberDues/${selectedMember.id}`),
        record,
      );
      setYear((prev) =>
        prev
          ? {
              ...prev,
              memberDues: { ...(prev.memberDues || {}), [selectedMember.id]: record },
            }
          : prev,
      );
      setEditingDues(false);
    } catch (error) {
      console.error("Error saving member dues:", error);
      alert("Error saving opening balance");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveOtherOpening = async () => {
    if (!selectedOtherName) return;
    const value = parseFloat(tempOpeningBalance);
    if (isNaN(value)) {
      alert("Please enter a valid number");
      return;
    }
    const key = encodeDbKey(selectedOtherName);
    setSaving(true);
    try {
      await set(
        ref(db, `financialYears/${yearId}/personOpeningBalances/${key}`),
        value,
      );
      setYear((prev) =>
        prev
          ? {
              ...prev,
              personOpeningBalances: {
                ...(prev.personOpeningBalances || {}),
                [key]: value,
              },
            }
          : prev,
      );
      setEditingOpeningBalance(false);
    } catch (error) {
      console.error("Error saving opening balance:", error);
      alert("Error saving opening balance");
    } finally {
      setSaving(false);
    }
  };

  const handleCarryForward = async () => {
    if (!previousYear) return;
    const prevSettings = normaliseSettings(previousYear.maintenance);
    const prevDues = previousYear.memberDues || {};
    const hasOverride = Object.values(prevDues).some(
      (d) => typeof d?.monthlyCharge === "number",
    );
    if (!prevSettings.monthlyCharge && !hasOverride) {
      alert(
        `Maintenance demand is not set for FY ${previousYear.year}. Open that year's ledger and set it first, otherwise every payment would look like an advance.`,
      );
      return;
    }

    const prevStatements = buildYearStatements({
      members,
      yearLabel: previousYear.year,
      settings: prevSettings,
      memberDues: prevDues,
      legacyOpeningByName: legacyBalances[previousYear.id],
      transactions: societyTransactions.filter(
        (t) => t.yearId === previousYear.id,
      ),
    });

    const updates: Record<string, number> = {};
    let count = 0;
    let arrears = 0;
    let advance = 0;
    members.forEach((m) => {
      const closing = prevStatements.get(m.id)?.closingDue ?? 0;
      if (!isMemberActiveInYear(m, yearLabel) && closing === 0) return;
      updates[`${m.id}/openingDue`] = closing;
      count++;
      if (closing > 0) arrears += closing;
      else advance += -closing;
    });

    if (count === 0) {
      alert("No members to update.");
      return;
    }
    const ok = window.confirm(
      `Set opening balances of FY ${yearLabel} from the closing balances of FY ${previousYear.year}?\n\n` +
        `${count} members\nArrears brought forward: ${money(arrears)}\nAdvance brought forward: ${money(advance)}\n\n` +
        "This replaces opening balances already entered for these members.",
    );
    if (!ok) return;

    setSaving(true);
    try {
      await update(ref(db, `financialYears/${yearId}/memberDues`), updates);
      setYear((prev) => {
        if (!prev) return prev;
        const nextDues = { ...(prev.memberDues || {}) };
        Object.entries(updates).forEach(([path, value]) => {
          const memberId = path.split("/")[0];
          nextDues[memberId] = { ...(nextDues[memberId] || {}), openingDue: value };
        });
        return { ...prev, memberDues: nextDues };
      });
      alert("Opening balances brought forward.");
    } catch (error) {
      console.error("Error carrying balances forward:", error);
      alert("Error carrying balances forward");
    } finally {
      setSaving(false);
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
        societyName: society?.name || "",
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
          societyName: society?.name || "",
          yearLabel,
          statement,
        });
      });
      await downloadWorkbook(
        workbook,
        `${society?.name}-All-Members-Ledger-${yearLabel}.xlsx`,
      );
    } catch (error) {
      console.error("Download Error:", error);
      alert(`Error: ${(error as Error).message}`);
    }
  };

  const downloadExcel = async () => {
    try {
      const workbook = new ExcelJS.Workbook();
      if (selectedStatement) {
        addMemberStatementSheet(workbook, {
          sheetName: "Ledger",
          societyName: society?.name || "",
          yearLabel,
          statement: selectedStatement,
        });
        await downloadWorkbook(
          workbook,
          `${society?.name}-${selectedStatement.member.name}-Ledger-${yearLabel}.xlsx`,
        );
        return;
      }
      if (!simpleLedger || simpleLedger.transactions.length === 0) {
        alert("No transactions to download");
        return;
      }
      addSimpleLedgerSheet(workbook, {
        sheetName: "Ledger",
        societyName: society?.name || "",
        yearLabel,
        title: simpleLedger.title,
        openingBalance: simpleLedger.opening,
        transactions: simpleLedger.transactions,
      });
      await downloadWorkbook(
        workbook,
        `${society?.name}-${simpleLedger.title}-Ledger-${yearLabel}.xlsx`,
      );
    } catch (error) {
      console.error("Download Error:", error);
      alert(`Error: ${(error as Error).message}`);
    }
  };

  if (loading) {
    return (
      <ProtectedRoute>
        <div className="min-h-screen bg-gray-100 flex items-center justify-center">
          <p className="text-lg font-semibold text-gray-700">Loading...</p>
        </div>
      </ProtectedRoute>
    );
  }

  const personOptions = [
    ...members.map((m) => ({
      value: `${MEMBER_PREFIX}${m.id}`,
      label: `${formatMemberOptionLabel(m)}${isFormerMember(m) ? " – former" : ""}`,
    })),
    ...expensePersons.map((name) => ({
      value: `${PERSON_PREFIX}${name}`,
      label: `${name} (expense)`,
    })),
  ];

  const annualDemand = settings.monthlyCharge * 12;
  const cycleLabel =
    BILLING_CYCLE_OPTIONS.find((c) => c.value === settings.billingCycle)
      ?.label || "Monthly";

  // ---------------------------------------------------------------------
  // Render helpers
  // ---------------------------------------------------------------------

  const renderMemberLedger = (statement: MemberStatement) => {
    const { member } = statement;
    const seller = members.find((m) => m.id === member.previousMemberId);
    const buyer = members.find((m) => m.id === member.nextMemberId);
    const period = membershipLabel(member);
    const closingStatus = balanceStatus(statement.closingDue);

    return (
      <>
        {(period || statement.transferredIn || statement.transferredOut) && (
          <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 mb-4 text-sm text-blue-900 space-y-1">
            {period && (
              <p>
                <span className="font-semibold">{member.name}</span> is
                charged maintenance {period}.
              </p>
            )}
            {seller && member.joinDate && (
              <p>
                Bought the flat from{" "}
                <button
                  className="font-semibold underline"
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
                      className="font-semibold underline"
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
          </div>
        )}

        {statement.monthlyCharge === 0 && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 mb-4 text-sm text-amber-800">
            No maintenance demand is set for this member, so the ledger only
            shows payments. Set the monthly maintenance in &quot;Maintenance
            Demand&quot; above to see dues and advances.
          </div>
        )}

        {/* Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
          <div className="kpi-card p-6">
            <h3 className="text-sm font-semibold text-gray-600 mb-2">
              Opening Balance
            </h3>
            <p className={`text-2xl font-bold ${balanceClass(statement.openingDue)}`}>
              {formatDueBalance(statement.openingDue)}
            </p>
            <p className="text-xs text-gray-500 mt-1">
              {balanceStatus(statement.openingDue) === "due"
                ? "Arrears from previous year"
                : balanceStatus(statement.openingDue) === "advance"
                  ? "Advance from previous year"
                  : "Nothing brought forward"}
            </p>
          </div>
          <div className="kpi-card p-6">
            <h3 className="text-sm font-semibold text-gray-600 mb-2">
              Demand (This Year)
            </h3>
            <p className="text-2xl font-bold text-slate-800">
              {money(statement.demandTotal)}
            </p>
            <p className="text-xs text-gray-500 mt-1">
              {money(statement.monthlyCharge)} / month
              {statement.chargeIsOverride ? " (member rate)" : ""}
            </p>
          </div>
          <div className="kpi-card p-6">
            <h3 className="text-sm font-semibold text-gray-600 mb-2">
              Paid (Actual)
            </h3>
            <p className="text-2xl font-bold text-blue-600">
              {money(statement.netPaid)}
            </p>
            <p className="text-xs text-gray-500 mt-1">
              {statement.reversalTotal > 0
                ? `After ${money(statement.reversalTotal)} reversed/refunded`
                : "Maintenance receipts"}
            </p>
          </div>
          <div
            className={`kpi-card p-6 ${
              closingStatus === "due"
                ? "ring-2 ring-red-200"
                : closingStatus === "advance"
                  ? "ring-2 ring-emerald-200"
                  : ""
            }`}
          >
            <h3 className="text-sm font-semibold text-gray-600 mb-2">
              Closing Balance
            </h3>
            <p className={`text-2xl font-bold ${balanceClass(statement.closingDue)}`}>
              {formatDueBalance(statement.closingDue)}
            </p>
            <p className="text-xs text-gray-500 mt-1">
              {closingStatus === "due"
                ? "Member owes the society"
                : closingStatus === "advance"
                  ? "Paid more than demand – adjusted next year"
                  : "Fully settled"}
            </p>
            {statement.hasUpcomingDemand && (
              <p className="text-xs text-gray-600 mt-1">
                As of today:{" "}
                <span className={`font-semibold ${balanceClass(statement.dueAsOfToday)}`}>
                  {formatDueBalance(statement.dueAsOfToday)}
                </span>
              </p>
            )}
            {statement.transferNet !== 0 && (
              <p className="text-xs text-gray-600 mt-1">
                Includes {money(Math.abs(statement.transferNet))}{" "}
                {statement.transferNet > 0 ? "taken over" : "handed over"} on
                transfer
              </p>
            )}
          </div>
        </div>

        {/* Statement Table */}
        <div
          id="ledger-content"
          className="bg-white rounded-lg shadow-md overflow-hidden mb-6"
        >
          <div className="bg-gray-50 border-b border-gray-200 p-4">
            <h3 className="text-xl font-bold text-gray-900">
              Maintenance Ledger – {member.name}
            </h3>
            <p className="text-sm text-gray-600">
              {[formatMemberLocation(member), `FY ${yearLabel}`]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-175">
              <thead className="bg-gray-100 border-b border-gray-200">
                <tr>
                  <th className="px-4 py-3 text-left text-sm font-semibold text-gray-900">
                    Date
                  </th>
                  <th className="px-4 py-3 text-left text-sm font-semibold text-gray-900">
                    Particulars
                  </th>
                  <th className="px-4 py-3 text-left text-sm font-semibold text-gray-900">
                    Receipt
                  </th>
                  <th className="px-4 py-3 text-right text-sm font-semibold text-gray-900">
                    Demand (₹)
                  </th>
                  <th className="px-4 py-3 text-right text-sm font-semibold text-gray-900">
                    Paid (₹)
                  </th>
                  <th className="px-4 py-3 text-right text-sm font-semibold text-gray-900">
                    Balance
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-gray-200 bg-slate-50">
                  <td className="px-4 py-3 text-sm text-gray-500">—</td>
                  <td className="px-4 py-3 text-sm font-medium text-gray-900">
                    Opening balance brought forward
                  </td>
                  <td className="px-4 py-3 text-sm text-gray-500">—</td>
                  <td className="px-4 py-3 text-sm text-right text-gray-500">—</td>
                  <td className="px-4 py-3 text-sm text-right text-gray-500">—</td>
                  <td
                    className={`px-4 py-3 text-sm text-right font-bold ${balanceClass(statement.openingDue)}`}
                  >
                    {formatDueBalance(statement.openingDue)}
                  </td>
                </tr>
                {statement.rows.map((row) => (
                  <tr
                    key={row.key}
                    className={`border-b border-gray-200 hover:bg-gray-50 ${
                      row.upcoming ? "text-gray-400" : ""
                    } ${
                      row.kind === "transfer-in" || row.kind === "transfer-out"
                        ? "bg-violet-50"
                        : ""
                    }`}
                  >
                    <td className="px-4 py-3 text-sm">
                      {row.date === null ? "—" : formatDate(row.date)}
                    </td>
                    <td className="px-4 py-3 text-sm">
                      {row.particulars}
                      {row.upcoming && (
                        <span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-500">
                          upcoming
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-sm">
                      {row.receiptNumber || "—"}
                    </td>
                    <td className="px-4 py-3 text-sm text-right font-medium">
                      {row.debit ? (
                        <span className={row.upcoming ? "" : "text-slate-800"}>
                          {money(row.debit)}
                        </span>
                      ) : (
                        <span className="text-gray-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-sm text-right font-medium">
                      {row.credit ? (
                        <span className="text-green-600">{money(row.credit)}</span>
                      ) : (
                        <span className="text-gray-400">—</span>
                      )}
                    </td>
                    <td
                      className={`px-4 py-3 text-sm text-right font-bold ${
                        row.upcoming ? "" : balanceClass(row.balance)
                      }`}
                    >
                      {formatDueBalance(row.balance)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-gray-50 border-t-2 border-gray-200 font-bold">
                <tr>
                  <td colSpan={3} className="px-4 py-3 text-sm">
                    TOTAL / CLOSING BALANCE
                  </td>
                  <td className="px-4 py-3 text-sm text-right text-slate-800">
                    {money(statement.debitTotal)}
                  </td>
                  <td className="px-4 py-3 text-sm text-right text-green-600">
                    {money(statement.creditTotal)}
                  </td>
                  <td
                    className={`px-4 py-3 text-sm text-right ${balanceClass(statement.closingDue)}`}
                  >
                    {formatDueBalance(statement.closingDue)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        {statement.otherEntries.length > 0 && (
          <div className="surface-card p-4 sm:p-6 mb-6">
            <h3 className="text-lg font-bold text-gray-900 mb-1">
              Other entries for {member.name}
            </h3>
            <p className="text-sm text-gray-600 mb-3">
              Not adjusted against maintenance (e.g. transfer fee, donation).
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <tbody>
                  {statement.otherEntries.map((t) => (
                    <tr key={t.id} className="border-b border-gray-100">
                      <td className="py-2 pr-4">{formatDate(t.date)}</td>
                      <td className="py-2 pr-4">
                        {t.transactionType === "income"
                          ? `Received – ${t.incomeType || "Income"}`
                          : `Paid – ${t.expenseType || "Expense"}`}
                      </td>
                      <td className="py-2 pr-4">{t.receiptNumber || "—"}</td>
                      <td
                        className={`py-2 text-right font-medium ${
                          t.transactionType === "income"
                            ? "text-green-600"
                            : "text-red-600"
                        }`}
                      >
                        {money(t.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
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
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
          <div className="kpi-card p-6">
            <h3 className="text-sm font-semibold text-gray-600 mb-2">
              Opening Balance
            </h3>
            <p className="text-3xl font-bold text-gray-600">
              {money(ledger.opening)}
            </p>
          </div>
          <div className="kpi-card p-6">
            <h3 className="text-sm font-semibold text-gray-600 mb-2">
              Total Income
            </h3>
            <p className="text-3xl font-bold text-green-600">
              {money(totalIncome)}
            </p>
          </div>
          <div className="kpi-card p-6">
            <h3 className="text-sm font-semibold text-gray-600 mb-2">
              Total Expense
            </h3>
            <p className="text-3xl font-bold text-red-600">
              {money(totalExpense)}
            </p>
          </div>
          <div className="kpi-card p-6">
            <h3 className="text-sm font-semibold text-gray-600 mb-2">
              Net Balance
            </h3>
            <p
              className={`text-3xl font-bold ${
                netBalance >= 0 ? "text-blue-600" : "text-red-600"
              }`}
            >
              {money(netBalance)}
            </p>
          </div>
        </div>

        <div
          id="ledger-content"
          className="bg-white rounded-lg shadow-md overflow-hidden mb-6"
        >
          <div className="bg-gray-50 border-b border-gray-200 p-4">
            <h3 className="text-xl font-bold text-gray-900">
              Ledger - {ledger.title}
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-175">
              <thead className="bg-gray-100 border-b border-gray-200">
                <tr>
                  <th className="px-6 py-3 text-left text-sm font-semibold text-gray-900">
                    Date
                  </th>
                  <th className="px-6 py-3 text-left text-sm font-semibold text-gray-900">
                    Details
                  </th>
                  <th className="px-6 py-3 text-right text-sm font-semibold text-gray-900">
                    Income (₹)
                  </th>
                  <th className="px-6 py-3 text-right text-sm font-semibold text-gray-900">
                    Expense (₹)
                  </th>
                  <th className="px-6 py-3 text-right text-sm font-semibold text-gray-900">
                    Balance (₹)
                  </th>
                </tr>
              </thead>
              <tbody>
                {ledger.opening !== 0 && (
                  <tr className="border-b border-gray-200 bg-slate-50">
                    <td className="px-6 py-3 text-sm text-gray-500">—</td>
                    <td className="px-6 py-3 text-sm font-medium text-gray-900">
                      Opening balance
                    </td>
                    <td className="px-6 py-3 text-sm text-right text-gray-500">—</td>
                    <td className="px-6 py-3 text-sm text-right text-gray-500">—</td>
                    <td className="px-6 py-3 text-sm text-right font-bold text-blue-600">
                      {money(ledger.opening)}
                    </td>
                  </tr>
                )}
                {ledger.transactions.map((transaction) => {
                  running += signedAmount(transaction);
                  return (
                    <tr
                      key={transaction.id}
                      className="border-b border-gray-200 hover:bg-gray-50"
                    >
                      <td className="px-6 py-3 text-sm text-gray-900">
                        {formatDate(transaction.date)}
                      </td>
                      <td className="px-6 py-3 text-sm text-gray-900">
                        {transaction.transactionType === "income"
                          ? `Income from ${transaction.memberName}`
                          : `Expense: ${transaction.reason || transaction.expenseType || ""}`}
                      </td>
                      <td className="px-6 py-3 text-sm text-right font-medium">
                        {transaction.transactionType === "income" ? (
                          <span className="text-green-600">
                            {money(signedAmount(transaction))}
                          </span>
                        ) : (
                          <span className="text-gray-500">-</span>
                        )}
                      </td>
                      <td className="px-6 py-3 text-sm text-right font-medium">
                        {transaction.transactionType === "expense" ? (
                          <span className="text-red-600">
                            {money(transaction.amount)}
                          </span>
                        ) : (
                          <span className="text-gray-500">-</span>
                        )}
                      </td>
                      <td className="px-6 py-3 text-sm text-right font-bold text-blue-600">
                        {money(running)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="bg-gray-50 border-t-2 border-gray-200 font-bold">
                <tr>
                  <td colSpan={2} className="px-6 py-3 text-sm">
                    TOTAL
                  </td>
                  <td className="px-6 py-3 text-sm text-right text-green-600">
                    {money(totalIncome)}
                  </td>
                  <td className="px-6 py-3 text-sm text-right text-red-600">
                    {money(totalExpense)}
                  </td>
                  <td className="px-6 py-3 text-sm text-right text-blue-600">
                    {money(netBalance)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </>
    );
  };

  const hasResults = selectedStatement
    ? true
    : !!simpleLedger && simpleLedger.transactions.length > 0;

  return (
    <ProtectedRoute>
      <div className="app-shell">
        <nav className="app-header sticky top-0 z-30 p-4">
          <div className="container mx-auto flex justify-between items-center gap-3 flex-wrap">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
              Ledger Report
            </h1>
            <HeaderActions
              onLogout={async () => {
                await signOut(auth);
                router.push("/");
              }}
              actions={[
                {
                  id: "back",
                  label: "Back",
                  onClick: () => router.back(),
                  variant: "primary",
                },
              ]}
            />
          </div>
        </nav>

        <main className="container mx-auto p-6 max-w-5xl">
          {/* Header Info */}
          <div className="surface-card p-4 sm:p-6 mb-6">
            <h2 className="text-2xl font-bold text-gray-900 mb-2">
              {society?.name}
            </h2>
            <p className="text-gray-600 mb-1 wrap-break-word">
              Address: {society?.address}
            </p>
            <p className="text-gray-600">Financial Year: {yearLabel}</p>
          </div>

          {/* Maintenance Demand Settings */}
          <div className="surface-card p-4 sm:p-6 mb-6">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
              <div>
                <h3 className="text-xl font-bold text-gray-900">
                  Maintenance Demand
                </h3>
                <p className="text-sm text-gray-600">
                  What each flat is charged in FY {yearLabel}. Dues and
                  advances are worked out against this.
                </p>
              </div>
              {!editingSettings && (
                <button
                  onClick={startEditSettings}
                  className="px-3 py-1.5 btn-primary text-white rounded-md font-medium text-sm"
                >
                  {settings.monthlyCharge ? "Edit" : "Set Demand"}
                </button>
              )}
            </div>

            {editingSettings ? (
              <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
                <div className="flex-1">
                  <label className="block text-sm font-semibold text-gray-700 mb-1">
                    Maintenance per flat per month (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={settingsForm.monthlyCharge}
                    onChange={(e) =>
                      setSettingsForm({
                        ...settingsForm,
                        monthlyCharge: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="e.g. 1000"
                    autoFocus
                  />
                </div>
                <div className="sm:w-48">
                  <label className="block text-sm font-semibold text-gray-700 mb-1">
                    Billed
                  </label>
                  <select
                    value={settingsForm.billingCycle}
                    onChange={(e) =>
                      setSettingsForm({
                        ...settingsForm,
                        billingCycle: e.target.value as BillingCycle,
                      })
                    }
                    className="w-full px-3 py-2 border border-gray-300 rounded-md"
                  >
                    {BILLING_CYCLE_OPTIONS.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={handleSaveSettings}
                    disabled={saving}
                    className="px-4 py-2 btn-success text-white rounded-md font-medium text-sm disabled:opacity-50"
                  >
                    Save
                  </button>
                  <button
                    onClick={() => setEditingSettings(false)}
                    className="px-4 py-2 btn-neutral rounded-md font-medium text-sm"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : settings.monthlyCharge ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="surface-card-soft p-3">
                  <p className="text-xs text-gray-500">Per flat per month</p>
                  <p className="text-lg font-bold text-gray-900">
                    {money(settings.monthlyCharge)}
                  </p>
                </div>
                <div className="surface-card-soft p-3">
                  <p className="text-xs text-gray-500">Bill raised</p>
                  <p className="text-lg font-bold text-gray-900">
                    {cycleLabel} ·{" "}
                    {money(
                      settings.monthlyCharge * cycleMonths(settings.billingCycle),
                    )}
                  </p>
                </div>
                <div className="surface-card-soft p-3">
                  <p className="text-xs text-gray-500">Per flat per year</p>
                  <p className="text-lg font-bold text-gray-900">
                    {money(annualDemand)}
                  </p>
                </div>
              </div>
            ) : (
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                Not set yet. Until it is set, member ledgers only show what
                was paid, not what is due or paid in advance.
              </p>
            )}

            <p className="text-xs text-gray-500 mt-3">
              Counted as maintenance paid: {MAINTENANCE_INCOME_TYPES.join(", ")}.
              An &quot;{ADVANCE_REFUND_EXPENSE_TYPE}&quot; expense with the
              member&apos;s name in its notes is treated as a refund of their
              advance. Flats with a different rate can be set per member
              below.
            </p>

            {previousYear && (
              <div className="mt-4 flex flex-col sm:flex-row sm:items-center gap-2 border-t border-gray-200 pt-4">
                <p className="text-sm text-gray-700 flex-1">
                  Bring each member&apos;s closing balance of FY{" "}
                  {previousYear.year} in as this year&apos;s opening balance
                  (arrears or advance).
                </p>
                <button
                  onClick={handleCarryForward}
                  disabled={saving}
                  className="px-4 py-2 btn-primary text-white rounded-md font-medium text-sm disabled:opacity-50"
                >
                  Carry Forward from FY {previousYear.year}
                </button>
              </div>
            )}
          </div>

          {/* Filter and Fetch Section */}
          <div className="surface-card p-4 sm:p-6 mb-6">
            <h3 className="text-xl font-bold text-gray-900 mb-4">Filter By</h3>
            <div className="flex flex-col gap-4">
              {/* Transaction Head Filter */}
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">
                  Transaction Head (Income/Expense Type)
                </label>
                <SearchableSelect
                  value={selectedTransactionHead}
                  onChange={selectHead}
                  options={transactionHeadOptions(transactionHeads)}
                  placeholder="-- Select transaction head --"
                  searchPlaceholder="Search transaction heads..."
                  emptyText="No transaction heads found"
                />
              </div>

              {transactionHeads.length > 0 && (
                <div className="flex items-center gap-4">
                  <div className="flex-1 border-t border-gray-300"></div>
                  <span className="text-sm text-gray-500">OR</span>
                  <div className="flex-1 border-t border-gray-300"></div>
                </div>
              )}

              {/* Person Filter */}
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">
                  Member / Person
                </label>
                <SearchableSelect
                  value={selectedPerson}
                  onChange={selectPerson}
                  options={personOptions}
                  placeholder="-- Select a member or person --"
                  searchPlaceholder="Search by name or flat..."
                  emptyText="No people found"
                />
              </div>

              <button
                onClick={handleFetchLedger}
                className="w-full px-4 py-2 btn-primary text-white rounded-md font-medium transition-colors"
              >
                Fetch Ledger
              </button>

              {/* Member opening balance + rate */}
              {selectedMember && selectedStatement && (
                <div className="surface-card-soft p-4">
                  <p className="text-sm font-semibold text-gray-700 mb-2">
                    Opening balance &amp; rate for {selectedMember.name}
                  </p>
                  {editingDues ? (
                    <div className="flex flex-col gap-3">
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={duesForm.openingAmount}
                          onChange={(e) =>
                            setDuesForm({
                              ...duesForm,
                              openingAmount: e.target.value,
                            })
                          }
                          className="flex-1 px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                          placeholder="Opening amount (0 if none)"
                          autoFocus
                        />
                        <select
                          value={duesForm.openingType}
                          onChange={(e) =>
                            setDuesForm({
                              ...duesForm,
                              openingType: e.target.value as
                                | "arrears"
                                | "advance",
                            })
                          }
                          className="sm:w-72 px-3 py-2 border border-gray-300 rounded-md"
                        >
                          <option value="arrears">
                            Arrears – member owes the society
                          </option>
                          <option value="advance">
                            Advance – member paid extra
                          </option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-gray-600 mb-1">
                          Monthly maintenance for this member (leave empty to
                          use {money(settings.monthlyCharge)})
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={duesForm.monthlyCharge}
                          onChange={(e) =>
                            setDuesForm({
                              ...duesForm,
                              monthlyCharge: e.target.value,
                            })
                          }
                          className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                          placeholder={`Default ${money(settings.monthlyCharge)}`}
                        />
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={handleSaveDues}
                          disabled={saving}
                          className="px-4 py-2 btn-success text-white rounded-md font-medium text-sm disabled:opacity-50"
                        >
                          Save
                        </button>
                        <button
                          onClick={() => setEditingDues(false)}
                          className="px-4 py-2 btn-neutral rounded-md font-medium text-sm"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <p
                          className={`text-2xl font-bold ${balanceClass(selectedStatement.openingDue)}`}
                        >
                          {formatDueBalance(selectedStatement.openingDue)}
                        </p>
                        <p className="text-xs text-gray-600 mt-1">
                          {balanceStatus(selectedStatement.openingDue) === "due"
                            ? "Arrears: member owes from last year"
                            : balanceStatus(selectedStatement.openingDue) ===
                                "advance"
                              ? "Advance: member paid extra last year"
                              : "No opening balance"}
                          {selectedStatement.openingIsLegacy
                            ? " (from the old opening balance; save to confirm)"
                            : ""}
                          {" · "}
                          {money(selectedStatement.monthlyCharge)} / month
                          {selectedStatement.chargeIsOverride
                            ? " (member rate)"
                            : ""}
                        </p>
                      </div>
                      <button
                        onClick={startEditDues}
                        className="px-3 py-1 btn-primary text-white rounded-md font-medium text-sm transition-colors"
                      >
                        Edit
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Non-member opening balance */}
              {selectedOtherName && (
                <div className="surface-card-soft p-4">
                  <p className="text-sm font-semibold text-gray-700 mb-2">
                    Opening Balance for {selectedOtherName}
                  </p>
                  {editingOpeningBalance ? (
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="number"
                        step="0.01"
                        value={tempOpeningBalance}
                        onChange={(e) => setTempOpeningBalance(e.target.value)}
                        className="flex-1 px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                        placeholder="Enter amount"
                        autoFocus
                      />
                      <button
                        onClick={handleSaveOtherOpening}
                        disabled={saving}
                        className="px-4 py-2 btn-success text-white rounded-md font-medium text-sm transition-colors disabled:opacity-50"
                      >
                        Save
                      </button>
                      <button
                        onClick={() => setEditingOpeningBalance(false)}
                        className="px-4 py-2 btn-neutral rounded-md font-medium text-sm transition-colors"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <p className="text-2xl font-bold text-blue-600">
                        {money(otherOpeningBalance(selectedOtherName))}
                      </p>
                      <button
                        onClick={() => {
                          setTempOpeningBalance(
                            String(otherOpeningBalance(selectedOtherName)),
                          );
                          setEditingOpeningBalance(true);
                        }}
                        className="px-3 py-1 btn-primary text-white rounded-md font-medium text-sm transition-colors"
                      >
                        Edit
                      </button>
                    </div>
                  )}
                </div>
              )}

              <button
                onClick={downloadAllMembersExcel}
                className="w-full px-4 py-2 bg-violet-600 text-white rounded-md hover:bg-violet-700 font-medium transition-colors"
              >
                📋 Download All Members Ledger
              </button>
            </div>
          </div>

          {/* Ledger Results */}
          <div ref={resultsRef}>
            {fetched && (
              <>
                {!hasResults ? (
                  <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-6 mb-6">
                    <p className="text-yellow-800 text-center">
                      No transactions found for{" "}
                      {selectedTransactionHead || selectedOtherName}
                    </p>
                  </div>
                ) : (
                  <>
                    {selectedStatement
                      ? renderMemberLedger(selectedStatement)
                      : simpleLedger && renderSimpleLedger(simpleLedger)}

                    <div className="flex justify-center gap-4 mb-8">
                      <button
                        onClick={downloadExcel}
                        className="px-6 py-2.5 btn-success text-white rounded-md font-semibold transition-colors flex items-center justify-center gap-2 text-sm"
                      >
                        📊 Download Excel
                      </button>
                    </div>
                  </>
                )}
              </>
            )}
          </div>

          {/* Member-wise Demand vs Collection */}
          <div className="surface-card overflow-hidden mb-6">
            <div className="p-4 sm:p-6 border-b border-gray-200">
              <h3 className="text-xl font-bold text-gray-900">
                Member-wise Demand vs Collection
              </h3>
              <p className="text-sm text-gray-600">
                FY {yearLabel}. Click a member to open their ledger. When a
                flat changed hands, each owner is listed for their own months.
              </p>
            </div>
            {summaryStatements.length === 0 ? (
              <p className="p-6 text-sm text-gray-500">No members yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-175 text-sm">
                  <thead className="bg-gray-100 border-b border-gray-200">
                    <tr>
                      <th className="px-4 py-3 text-left font-semibold text-gray-900">
                        Flat
                      </th>
                      <th className="px-4 py-3 text-left font-semibold text-gray-900">
                        Member
                      </th>
                      <th className="px-4 py-3 text-right font-semibold text-gray-900">
                        Opening
                      </th>
                      <th className="px-4 py-3 text-right font-semibold text-gray-900">
                        Demand
                      </th>
                      <th className="px-4 py-3 text-right font-semibold text-gray-900">
                        Paid
                      </th>
                      <th className="px-4 py-3 text-right font-semibold text-gray-900">
                        Closing
                      </th>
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
                          className={`border-b border-gray-200 cursor-pointer hover:bg-blue-50 ${
                            isSelected ? "bg-blue-50" : ""
                          }`}
                        >
                          <td className="px-4 py-3 text-gray-700 whitespace-nowrap">
                            {formatMemberLocation(s.member) || "—"}
                          </td>
                          <td className="px-4 py-3">
                            <span className="font-medium text-gray-900">
                              {s.member.name}
                            </span>
                            {period && (
                              <span className="block text-xs text-gray-500">
                                {period}
                                {isFormerMember(s.member) ? " · former" : ""}
                              </span>
                            )}
                          </td>
                          <td
                            className={`px-4 py-3 text-right whitespace-nowrap ${balanceClass(s.openingDue)}`}
                          >
                            {formatDueBalance(s.openingDue)}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap text-slate-800">
                            {money(s.demandTotal)}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap text-blue-600">
                            {money(s.netPaid)}
                          </td>
                          <td
                            className={`px-4 py-3 text-right whitespace-nowrap font-semibold ${balanceClass(s.closingDue)}`}
                          >
                            {formatDueBalance(s.closingDue)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="bg-gray-50 border-t-2 border-gray-200 font-bold">
                    <tr>
                      <td className="px-4 py-3" colSpan={3}>
                        TOTAL
                      </td>
                      <td className="px-4 py-3 text-right text-slate-800 whitespace-nowrap">
                        {money(summaryTotals.demand)}
                      </td>
                      <td className="px-4 py-3 text-right text-blue-600 whitespace-nowrap">
                        {money(summaryTotals.paid)}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <span className="block text-red-600">
                          {money(summaryTotals.due)} Due
                        </span>
                        <span className="block text-emerald-600">
                          {money(summaryTotals.advance)} Advance
                        </span>
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </main>
      </div>
    </ProtectedRoute>
  );
}
