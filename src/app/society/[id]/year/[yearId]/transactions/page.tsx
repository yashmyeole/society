"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ref, get } from "firebase/database";
import { db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { useYearAccess } from "@/context/SocietyAccess";
import { loadSocietyRecords, loadYearTransactions } from "@/lib/access";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { activeEntries, describeEntry } from "@/lib/entries";
import {
  type AccountsResult,
  type ChartConfig,
  type FixedDeposit,
  type Journal,
  type OpeningBalanceItem,
  FD_HEADS,
  chartOfYear,
  fixedDeposits,
  unpaidOfLastYear,
} from "@/lib/accounts";
import { type BankAccount, MAIN_BANK, bankAccounts, bankAccountsOf, bankIdOf } from "@/lib/banks";
import { isBankMethod } from "@/lib/cash";
import { accountsOfRecords, ownExpenseNames, unpaidElsewhere } from "@/lib/expenseNames";
import { type LastYearFigures, lastYearExpenditure } from "@/lib/finalStatements";
import { findPreviousYear, getFinancialYearRange } from "@/lib/memberDues";
import { Modal } from "@/components/Modal";
import { DatePicker } from "@/components/DatePicker";
import { BLANK_DEPOSIT, DepositFields } from "@/components/DepositFields";
import { FdRenewalForm } from "@/components/FdRenewalForm";
import { SearchableSelect } from "@/components/SearchableSelect";
import { TdsFields, type TdsValue } from "@/components/TdsFields";
import { type Vendor, adviseTdsSeries, tdsRule, PAN_PATTERN } from "@/lib/tds";
import { Icon } from "@/components/Icon";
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
import { formatMoney } from "@/lib/format";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import {
  FD_INTEREST_HEAD,
  FD_RENEWAL_HEAD,
  PREVIOUS_DUES_HEAD,
  expenseTypeOptions,
  incomeTypeOptions,
} from "@/lib/transactionHeads";
import { duesInOneAmount } from "@/lib/membersContribution";
import { type NewDeposit, newDepositProblem, newDepositRecord } from "@/lib/newDeposit";
import { previousDuesHint } from "@/lib/previousDues";
import { accountsOfYear, statementsOfYear } from "@/lib/yearBooks";
import { isReceiptNumberUsed, isVoucherNumberUsed, lastReceiptNumber, yearMonths } from "@/lib/reports";
import {
  type EntryEdit,
  type EntryRow,
  alreadyEntered,
  monthKey,
  monthName,
  monthsFrom,
  notesForMonth,
  planEntries,
  rowAmount,
  rowProblems,
} from "@/lib/bulkEntries";
import {
  type DuesMember,
  entryLocation,
  formatMemberLocation,
  formatMemberOptionLabel,
  isChargeableMonth,
  orderMembersByFlat,
} from "@/lib/memberDues";
import { isEmail, mailtoLink } from "@/lib/send";
import { type YearData, loadLegacyOpening, loadYearRecords } from "@/lib/useYearData";
import { PAYMENT_METHOD_LABELS, receiptMessage, receiptSubject } from "@/lib/receiptMessage";

interface Member {
  id: string;
  name: string;
  wing: string;
  flatNumber: string;
  email?: string;
  joinDate?: number | null;
  exitDate?: number | null;
  previousMemberId?: string | null;
  nextMemberId?: string | null;
  transferBalance?: DuesMember["transferBalance"];
}

interface Transaction {
  id: string;
  date: number;
  receiptNumber: string;
  memberName: string;
  memberId: string;
  type: "debit" | "credit";
  paymentMethod: "cash" | "cheque" | "upi";
  /** Bank account of a cheque, UPI or transfer; none: the main one (see banks.ts). */
  bankId?: string | null;
  amount: number;
  description?: string;
  reason?: string;
  transactionType: "income" | "expense";
  incomeType?: string;
  expenseType?: string;
  chequeNumber?: string;
  createdAt: number;
  /** Cancelled receipts keep their number but count for nothing. */
  cancelled?: { at: number; reason?: string; by?: string; byEmail?: string } | null;
  /** Set on a cheque receipt that came back unpaid. */
  bounced?: { on: number; reversalId: string; chargesId?: string | null } | null;
  /** Set on the reversal that a bounced cheque created. */
  bounceOf?: string | null;
  vendorId?: string | null;
  /** Last year's dues received: which of them (see previousDues.ts). */
  duesOf?: string | null;
  /** Money put into a fixed deposit: the deposit in the F.D. register that was added with it. */
  fdId?: string | null;
  /** TDS held back from the bill (the amount is what was paid). */
  tdsAmount?: number | null;
  tdsSection?: string | null;
}

interface FinancialYear {
  year: string;
  lock?: unknown;
  chartSnapshot?: ChartConfig | null;
  openingBalances?: Record<string, OpeningBalanceItem>;
  journals?: Record<string, Omit<Journal, "id">>;
  lastYearFigures?: LastYearFigures | null;
}

interface Society {
  name: string;
  signatory?: string;
  accounts?: ChartConfig;
  fds?: Record<string, Omit<FixedDeposit, "id">>;
}

const paymentMethodOptions = [
  { value: "cash", label: "Cash" },
  { value: "cheque", label: "Cheque" },
  { value: "upi", label: "UPI" },
  { value: "bank", label: "Bank transfer (NEFT/IMPS/auto-debit)" },
];

const typeOptions = [
  { value: "credit", label: "Credit – money received" },
  { value: "debit", label: "Debit – reverses a receipt" },
];

const formatMemberLabel = (member: Member) => formatMemberOptionLabel(member);

type View = "all" | "income" | "expense";

const viewOptions: Array<{ value: View; label: string }> = [
  { value: "all", label: "All" },
  { value: "income", label: "Income" },
  { value: "expense", label: "Expenses" },
];

const CONTRA_HINT = "Contra = moving money between cash and bank.";
const CONTRA_HINT_BANKS =
  "Contra = moving money between cash and bank, or between two bank accounts. Enter it twice: as an expense from where it went out, and as income where it came in.";

/** Heads for which the form asks for a member (see handleAddIncome). */
const headNeedsMember = (incomeType: string) =>
  ["Member Contribution A/C", "Transfer Fee", "Shares Fee"].includes(incomeType);

const SHORT_METHOD: Record<string, string> = {
  cash: "Cash",
  cheque: "Cheque",
  upi: "UPI",
  bank: "Bank transfer",
};

const methodLabel = (method: string) =>
  SHORT_METHOD[method] || (method ? method.charAt(0).toUpperCase() + method.slice(1) : "—");

const isReversal = (t: Transaction) =>
  t.transactionType === "income" && t.type === "debit";

/** Main line for an entry: who paid (income) or what it was for (expense). */
const entryTitle = (t: Transaction) =>
  t.transactionType === "income"
    ? t.memberName || t.incomeType || "Income"
    : t.reason || t.expenseType || "Expense";

const entryHead = (t: Transaction) =>
  (t.transactionType === "income" ? t.incomeType : t.expenseType) || "";

const footerClass = "flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end";

/** The stored record (no id, nothing undefined). */
function recordOf(t: Transaction): Omit<Transaction, "id"> {
  const { id: _id, ...rest } = t;
  void _id;
  return rest;
}

function EntryIcon({ income, size = "md" }: { income: boolean; size?: "sm" | "md" }) {
  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-full ${
        size === "sm" ? "mt-0.5 h-6 w-6" : "h-9 w-9"
      } ${income ? "bg-emerald-50 text-emerald-600" : "bg-red-50 text-red-600"}`}
    >
      <Icon
        name={income ? "arrowDownIn" : "arrowUpOut"}
        className={size === "sm" ? "h-3.5 w-3.5" : "h-4 w-4"}
      />
      <span className="sr-only">{income ? "Income" : "Expense"}</span>
    </span>
  );
}

/** Under a number box: the year's last number, and a button for the next one. */
function LastNumberHint({
  info,
  value,
  onUse,
}: {
  info: { last: string; next: string };
  value: string;
  onUse: (next: string) => void;
}) {
  return (
    <span>
      Last no. this year: <span className="font-medium text-slate-700">{info.last}</span>
      {info.next && value.trim() !== info.next && (
        <>
          {" · "}
          <button type="button" className="link" onClick={() => onUse(info.next)}>
            Use {info.next}
          </button>
        </>
      )}
    </span>
  );
}

/** Which bank account a cheque, UPI or bank transfer went through. */
function BankField({
  label,
  banks,
  value,
  onChange,
}: {
  label: string;
  banks: BankAccount[];
  value: string;
  onChange: (bankId: string) => void;
}) {
  return (
    // min-w-0: a long bank name is cut short instead of widening the form on a phone.
    <div className="min-w-0">
      <Field label={label} required>
        <SearchableSelect
          value={value}
          onChange={onChange}
          options={banks.map((b) => ({ value: b.id, label: b.name }))}
          placeholder="Choose the bank"
          searchPlaceholder="Search bank accounts..."
          emptyText="No bank account found"
        />
      </Field>
    </div>
  );
}

const bankFieldLabel = (t: { transactionType: string; type: string }) =>
  t.transactionType === "expense"
    ? "Paid from bank account"
    : t.type === "debit"
      ? "Bank account"
      : "Received in bank account";

function EntryAmount({ t }: { t: Transaction }) {
  // Reversals reduce income, so they read as money going out.
  const positive = t.transactionType === "income" && !isReversal(t);
  if (t.cancelled) {
    return <span className="tabular font-semibold text-slate-400 line-through">{formatMoney(t.amount)}</span>;
  }
  return (
    <span
      className={`tabular font-semibold ${positive ? "text-in" : "text-out"}`}
    >
      {positive ? "+" : "−"}
      {formatMoney(t.amount)}
    </span>
  );
}

export default function TransactionsPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const [society, setSociety] = useState<Society | null>(null);
  // "E-mail the receipt" stays as the treasurer last left it, on this device.
  const [emailReceipt, setEmailReceipt] = useState(
    () => typeof window === "undefined" || window.localStorage.getItem("receiptEmail") !== "off",
  );
  const [receiptMail, setReceiptMail] = useState<{ href: string; email: string; receiptNumber: string } | null>(
    null,
  );
  const [year, setYear] = useState<FinancialYear | null>(null);
  /** The books of the year before, when its figures weren't typed in. */
  const [previous, setPrevious] = useState<{ label: string; accounts: AccountsResult } | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [isIncomeModalOpen, setIsIncomeModalOpen] = useState(false);
  const [isExpenseModalOpen, setIsExpenseModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [incomeForm, setIncomeForm] = useState({
    date: "",
    receiptNumber: "",
    incomeType: "Member Contribution A/C",
    memberId: "",
    type: "credit",
    paymentMethod: "cash",
    bankId: "",
    chequeNumber: "",
    amount: "",
  });
  // Add income in bulk: several months and/or several members, one entry each.
  const blankBulk = {
    months: false,
    from: "",
    to: "",
    members: false,
    memberIds: [] as string[],
    sameAmount: true,
    edits: {} as Record<string, EntryEdit>,
  };
  const [bulk, setBulk] = useState(blankBulk);
  const [bulkSearch, setBulkSearch] = useState("");
  const [confirmingBulk, setConfirmingBulk] = useState(false);
  // Add expense → "Several months at once": one payee and head, one entry a month.
  const blankExpenseBulk = {
    months: false,
    from: "",
    to: "",
    /** Paid together on the date above, rather than on the same day each month. */
    oneDate: false,
    sameAmount: true,
    edits: {} as Record<string, EntryEdit>,
  };
  const [expenseBulk, setExpenseBulk] = useState(blankExpenseBulk);
  const [confirmingExpense, setConfirmingExpense] = useState(false);
  const [expenseForm, setExpenseForm] = useState({
    date: "",
    receiptNumber: "",
    expenseType: "Repair & Maintenance",
    reason: "",
    amount: "",
    paymentMethod: "cash",
    bankId: "",
    chequeNumber: "",
  });
  /** Previous Year Member Dues: which of last year's dues, in the add and in the edit form. */
  const [duesOf, setDuesOf] = useState("");
  const [editDuesOf, setEditDuesOf] = useState("");
  /** Fixed Deposit: the receipt. */
  const [deposit, setDeposit] = useState(BLANK_DEPOSIT);
  const { user } = useAuth();
  const { ownerId, canEdit, canEditSociety } = useYearAccess();
  /** What was just saved without a line in this list: a renewed deposit. */
  const [renewed, setRenewed] = useState<number | null>(null);
  /** Opening balances kept by name (older years). */
  const [legacyOpening, setLegacyOpening] = useState<Record<string, number>>({});
  const [cancelling, setCancelling] = useState<Transaction | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [bouncing, setBouncing] = useState<Transaction | null>(null);
  const [bounceForm, setBounceForm] = useState({ date: "", charges: "" });
  const [actionError, setActionError] = useState("");
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const blankTds: TdsValue = { vendorId: "", billAmount: "", tdsAmount: "" };
  const [expenseTds, setExpenseTds] = useState<TdsValue>(blankTds);
  const [editTds, setEditTds] = useState<TdsValue>(blankTds);

  // Monthly view state
  const [selectedMonth, setSelectedMonth] = useState<string | "all">("all");
  const [availableMonths, setAvailableMonths] = useState<string[]>([]);
  const [monthInitialized, setMonthInitialized] = useState(false);
  // Which entries the list shows (display only)
  const [view, setView] = useState<View>("all");
  const deepLinkHandled = useRef(false);

  // Edit/Delete Transaction State
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] =
    useState<Transaction | null>(null);
  const [deletingTransactionId, setDeletingTransactionId] = useState<
    string | null
  >(null);
  const [editForm, setEditForm] = useState({
    date: "",
    receiptNumber: "",
    memberId: "",
    memberName: "",
    incomeType: "",
    expenseType: "",
    reason: "",
    amount: "",
    paymentMethod: "cash",
    bankId: "",
    chequeNumber: "",
    type: "credit",
    transactionType: "income",
  });

  useEffect(() => {
    fetchData();
  }, [ownerId, societyId, yearId]);

  // Recompute available months when transactions change
  useEffect(() => {
    const monthsSet = new Set<string>();
    transactions.forEach((t) => {
      const d = new Date(t.date);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(
        2,
        "0",
      )}`;
      monthsSet.add(key);
    });
    const months = Array.from(monthsSet).sort((a, b) => b.localeCompare(a));
    setAvailableMonths(months);
    if (!monthInitialized && months.length > 0) {
      setSelectedMonth(months[0]);
      setMonthInitialized(true);
    }
  }, [transactions, monthInitialized]);

  // Other pages link here with ?add=income or ?add=expense to open the
  // matching form straight away. Handle it once, after the data has loaded.
  useEffect(() => {
    if (loading || deepLinkHandled.current || !canEdit) return;
    deepLinkHandled.current = true;
    const asked = new URLSearchParams(window.location.search);
    const add = asked.get("add");
    if (add !== "income" && add !== "expense") return;
    // … and &head= with what it is for.
    const head = asked.get("head");
    if (add === "expense" && head) setExpenseForm((form) => ({ ...form, expenseType: head }));
    if (add === "income" && incomeTypeOptions.some((o) => o.value === head)) {
      setIncomeForm((form) => ({ ...form, incomeType: head as string }));
    }
    window.history.replaceState(null, "", window.location.pathname);
    if (add === "income") setIsIncomeModalOpen(true);
    else setIsExpenseModalOpen(true);
  }, [loading, canEdit]);

  // Last year's expense names, for "Add expense". Read after the page itself.
  const needsPrevious = !!year && canEdit && !Object.keys(year.lastYearFigures || {}).length;
  useEffect(() => {
    if (!needsPrevious || !ownerId) return;
    let cancelled = false;
    (async () => {
      try {
        const years = (await loadSocietyRecords<{ year?: string; createdAt?: number }>("financialYears", societyId, ownerId)).map(
          (y) => ({ ...y, year: y.year || "" }),
        );
        const current = years.find((y) => y.id === yearId);
        const before = current && findPreviousYear(years, current);
        const accounts = before ? accountsOfRecords(await loadYearRecords(societyId, before.id, ownerId)) : null;
        if (!cancelled) setPrevious(before && accounts ? { label: before.year, accounts } : null);
      } catch (error) {
        // The usual heads are there without it.
        console.error("Error reading last year's expense names:", error);
      }
    })();
    return () => {
      cancelled = true;
      setPrevious(null);
    };
  }, [needsPrevious, ownerId, societyId, yearId]);

  const monthLabel = (m: string) => {
    if (m === "all") return "All months";
    const [y, mm] = m.split("-");
    const d = new Date(Number(y), Number(mm) - 1, 1);
    return d.toLocaleString(undefined, { month: "short", year: "numeric" });
  };

  const filterByMonth = (arr: Transaction[]) => {
    if (selectedMonth === "all") return arr;
    return arr.filter((t) => {
      const d = new Date(t.date);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      return key === selectedMonth;
    });
  };

  const fetchData = async () => {
    if (!ownerId || !societyId || !yearId) return;

    try {
      setLoading(true);

      // Fetch society
      const societyRef = ref(db, `societies/${societyId}`);
      const societySnapshot = await get(societyRef);
      if (societySnapshot.exists()) {
        const raw = societySnapshot.val() as Society & { vendors?: Record<string, Omit<Vendor, "id">> };
        setSociety(raw);
        setVendors(
          Object.entries(raw.vendors || {})
            .map(([id, v]) => ({
              ...v,
              id,
              name: v.name || "",
              kind: v.kind === "individual" ? ("individual" as const) : ("other" as const),
              nature: v.nature || "none",
            }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        );
      }

      // Fetch financial year
      const yearRef = ref(db, `financialYears/${yearId}`);
      const yearSnapshot = await get(yearRef);
      if (yearSnapshot.exists()) {
        setYear(yearSnapshot.val() as FinancialYear);
      }

      // Fetch members
      const memberRecords = await loadSocietyRecords<Partial<Member>>("members", societyId, ownerId);
      const membersData: Member[] = memberRecords.map((value) => ({
        id: value.id,
        name: value.name || "",
        wing: value.wing || "",
        flatNumber: value.flatNumber || "",
        email: value.email || "",
        joinDate: value.joinDate ?? null,
        exitDate: value.exitDate ?? null,
        previousMemberId: value.previousMemberId ?? null,
        nextMemberId: value.nextMemberId ?? null,
        transferBalance: value.transferBalance ?? null,
      }));
      setMembers(orderMembersByFlat(membersData));
      setLegacyOpening(await loadLegacyOpening(societyId, yearId));

      // Fetch transactions
      const records = await loadYearTransactions<Omit<Transaction, "id">>([yearId], ownerId);
      const transData: Transaction[] = records.map((value) => ({
        ...value,
        date: value.date || Date.now(),
        createdAt: value.createdAt || Date.now(),
      }));
      // Sort by date descending
      transData.sort((a, b) => b.date - a.date);
      setTransactions(transData);
    } catch (error) {
      console.error("Error fetching data:", error);
    } finally {
      setLoading(false);
    }
  };

  // With more than one bank account, every bank entry says which it is.
  const banks = bankAccounts(society?.accounts);
  const asksBank = (method: string) => banks.length > 1 && isBankMethod(method);
  const bankMissing = (form: { paymentMethod: string; bankId: string }) =>
    asksBank(form.paymentMethod) && !banks.some((b) => b.id === form.bankId);
  /** What the entry keeps: nothing for cash and for the main account. */
  const bankIdToSave = (form: { paymentMethod: string; bankId: string }) =>
    asksBank(form.paymentMethod) && form.bankId !== MAIN_BANK ? form.bankId : null;
  const contraHint = banks.length > 1 ? CONTRA_HINT_BANKS : CONTRA_HINT;

  const yearBanks = bankAccountsOf(chartOfYear(year, society?.accounts), transactions);
  /** Name of an entry's bank account; "" for cash, or when there is only one account. */
  const bankNameOf = (t: { paymentMethod?: string; bankId?: string | null }) =>
    (yearBanks.length > 1 && yearBanks.find((b) => b.id === bankIdOf(t))?.name) || "";
  /** The entry in one line, with its bank account. */
  const describe = (t: Partial<Transaction>) => [describeEntry(t), bankNameOf(t)].filter(Boolean).join(" – ");

  // Last year's unpaid bills and provisions: a payment under their head clears them first.
  const unpaid = useMemo(
    () =>
      unpaidOfLastYear({
        chart: chartOfYear(year, society?.accounts),
        opening: year?.openingBalances,
        journals: year?.journals,
        transactions: activeEntries(transactions),
      }).items,
    [year, society, transactions],
  );
  const ownNames = useMemo(
    () =>
      year
        ? ownExpenseNames({
            chart: chartOfYear(year, society?.accounts),
            lastYear: lastYearExpenditure({ year, previous }),
            used: transactions.filter((t) => t.transactionType === "expense").map((t) => t.expenseType || ""),
          })
        : [],
    [year, society, previous, transactions],
  );
  /**
   * First what is there only to pay an amount of last year under its own
   * name, then the names last year's account has of its own, then the usual heads.
   */
  const expenseHeadOptions = (every = false) => {
    const owed = unpaid.filter((u) => u.own && (every || u.left > 0.004));
    return [
      ...owed.map((u) => ({
        value: u.head,
        label: u.left > 0.004 ? `${u.head} – last year's unpaid ${formatMoney(u.left)}` : `${u.head} (last year's)`,
      })),
      ...ownNames
        .filter((name) => !owed.some((u) => u.head.trim().toLowerCase() === name.trim().toLowerCase()))
        .map((name) => ({ value: name, label: name })),
      ...expenseTypeOptions,
    ];
  };
  const unpaidUnder = (head: string) => unpaid.reduce((sum, u) => (u.head === head && u.left > 0 ? sum + u.left : sum), 0);
  const unpaidHint = (head: string) => {
    if (unpaidUnder(head) > 0.004) {
      return `${formatMoney(unpaidUnder(head))} was left unpaid last year. This payment clears it first; only what is paid above it counts as this year's expense.`;
    }
    const other = unpaidElsewhere(head, unpaid, chartOfYear(year, society?.accounts));
    return other
      ? `${formatMoney(other.left)} was left unpaid last year under “${other.head}”. If this payment is for that, choose “${other.head}” instead.`
      : undefined;
  };

  /** Add income → several members. */
  const membersOn = bulk.members && incomeForm.type === "credit";

  // Last year's dues: what is still to come, and what the money goes against.
  const asksPreviousDues =
    (isIncomeModalOpen && incomeForm.incomeType === PREVIOUS_DUES_HEAD) ||
    (isEditModalOpen && editForm.transactionType === "income" && editForm.incomeType === PREVIOUS_DUES_HEAD);
  const earlier = useMemo(() => {
    if (!asksPreviousDues || !year) return null;
    const entries = activeEntries(transactions);
    const thisYear = { ...(year as unknown as YearData), id: yearId };
    const books = statementsOfYear(thisYear, members, entries, legacyOpening);
    const accounts = accountsOfYear(thisYear, entries, books, chartOfYear(year, society?.accounts), Date.now());
    const lump = accounts ? duesInOneAmount(accounts) : null;
    return {
      statements: books.statements,
      byMember: Array.from(books.statements.values()).some((st) => st.openingDue > 0),
      /** Dues the balance sheet has as one amount each. */
      items: (lump?.items || []).filter((i) => i.opening > 0),
    };
  }, [asksPreviousDues, year, yearId, members, transactions, legacyOpening, society]);
  /** Under the income head: what the money does. */
  const incomeHeadHint = () => {
    if (incomeForm.incomeType === "Contra") return contraHint;
    if (incomeForm.incomeType === FD_INTEREST_HEAD) {
      return `Interest the bank paid into the bank account or in cash. If it stayed in the F.D. when that was renewed, choose “${FD_RENEWAL_HEAD}”.`;
    }
    if (!earlier) return undefined;
    if (membersOn && earlier.byMember) return "The money clears what each member owed from last year.";
    const own = !membersOn && incomeForm.memberId ? earlier.statements.get(incomeForm.memberId) : undefined;
    const { items, byMember } = earlier;
    const item = items.length > 1 ? items.find((i) => i.account === duesOf) : items[0];
    return previousDuesHint(
      { byMember, oneAmount: item || null, choose: items.length > 1 && !item, memberOwed: own ? own.openingDue : null },
      formatMoney,
    );
  };
  /** Several kinds of last year's dues, and the money isn't for a member's own ledger: which of them is it for? */
  const asksDuesOf = (memberId: string, several = false) =>
    !!earlier && earlier.items.length > 1 && !(memberId && (earlier.statements.get(memberId)?.openingDue || 0) > 0) && !(several && earlier.byMember);
  const incomeAsksDuesOf = incomeForm.incomeType === PREVIOUS_DUES_HEAD && asksDuesOf(membersOn ? "" : incomeForm.memberId, membersOn);
  const editAsksDuesOf = editForm.incomeType === PREVIOUS_DUES_HEAD && asksDuesOf(editForm.memberId);
  const duesOfField = (value: string, onChange: (account: string) => void) => (
    <Field label="Which dues of last year?" required>
      <SearchableSelect
        value={value}
        onChange={onChange}
        options={(earlier?.items || []).map((i) => ({
          value: i.account,
          label: `${i.name} – ${i.left > 0.004 ? `${formatMoney(i.left)} to come` : "all received"}`,
        }))}
        placeholder="Choose the dues"
        searchPlaceholder="Search dues..."
        emptyText="No dues found"
      />
    </Field>
  );
  /** Money put into a fixed deposit: its receipt can be entered with it. */
  const asksDeposit = canEditSociety && expenseForm.expenseType === FD_HEADS.placed && !expenseBulk.months;
  const typedDeposit: NewDeposit | null =
    asksDeposit && (deposit.number.trim() || deposit.bank.trim() || deposit.maturity)
      ? { ...deposit, start: deposit.start || expenseForm.date, amount: Number(expenseForm.amount) || 0, rate: Number(deposit.rate) || 0 }
      : null;

  /** vendorId / tdsAmount / tdsSection of an expense (none for TDS payments and contra). */
  const tdsRecord = (value: TdsValue, head: string) => {
    if (head === "TDS Paid" || head === "Contra") return { vendorId: null, tdsAmount: null, tdsSection: null };
    const vendor = vendors.find((v) => v.id === value.vendorId);
    const tds = Math.round((Number(value.tdsAmount) || 0) * 100) / 100;
    const range = getFinancialYearRange(year?.year);
    const rule =
      vendor && range
        ? tdsRule(vendor.nature, vendor.kind, PAN_PATTERN.test((vendor.pan || "").toUpperCase()), range.start)
        : null;
    return {
      vendorId: vendor ? vendor.id : null,
      tdsAmount: tds > 0 ? tds : null,
      tdsSection: tds > 0 ? rule?.section || null : null,
    };
  };

  const validateIncomeForm = () => {
    const missingFields: string[] = [];

    if (!incomeForm.date) missingFields.push("Date");
    if (!incomeForm.receiptNumber) missingFields.push("Receipt no.");
    if (!incomeForm.incomeType) missingFields.push("Income head");
    if (incomeAsksDuesOf && !duesOf) missingFields.push("Which dues of last year");
    if (!incomeForm.paymentMethod) missingFields.push("Payment method");
    if (bankMissing(incomeForm)) missingFields.push("Bank account");
    if (!incomeForm.amount) missingFields.push("Amount");
    if (incomeForm.paymentMethod === "cheque" && !incomeForm.chequeNumber && !membersOn) {
      missingFields.push("Cheque no.");
    }

    if (missingFields.length > 0) {
      alert(
        `Please fill in the following required field${
          missingFields.length > 1 ? "s" : ""
        }: ${missingFields.join(", ")}`,
      );
      return false;
    }

    return true;
  };

  const handleAddIncome = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !societyId || !yearId) return;
    if (!validateIncomeForm()) return;

    if (!membersOn && headNeedsMember(incomeForm.incomeType)) {
      const selectedMember = members.find((m) => m.id === incomeForm.memberId);
      if (!selectedMember) {
        alert(`Please select a member for ${incomeForm.incomeType}`);
        return;
      }
    }

    // In bulk: check every entry, then show them all to confirm.
    if (bulkOn) {
      if (membersOn && !pickedIds.length) {
        alert("Please tick the members who paid.");
        return;
      }
      if (!bulkRows.length) {
        alert(monthsOn ? "Please choose the months: “To” can't be before “From”." : "Please enter the date.");
        return;
      }
      const issue = bulkRows.find((r) => bulkIssues[r.key]);
      if (issue) {
        alert(`${entryLabel(issue)}: ${bulkIssues[issue.key]}`);
        return;
      }
      setConfirmingBulk(true);
      return;
    }

    setSubmitting(true);
    try {
      const id = newKey("transactions");

      // Parse date from dd/mm/yyyy format to timestamp
      const dateParts = incomeForm.date.split("/");
      const parsedDate = new Date(
        parseInt(dateParts[2]),
        parseInt(dateParts[1]) - 1,
        parseInt(dateParts[0]),
      );

      // Determine memberName and memberId based on selected member or income type
      let memberName = "";
      let memberId = "";

      if (incomeForm.memberId) {
        const selectedMember = members.find(
          (m) => m.id === incomeForm.memberId,
        );
        memberName = selectedMember?.name || incomeForm.incomeType;
        memberId = incomeForm.memberId;
      } else {
        // If member not selected, use income type as name
        memberName = incomeForm.incomeType;
        memberId = "";
      }

      const record = {
        date: parsedDate.getTime(),
        receiptNumber: incomeForm.receiptNumber,
        memberName: memberName,
        memberId: memberId,
        incomeType: incomeForm.incomeType,
        ...(incomeAsksDuesOf ? { duesOf } : {}),
        type: incomeForm.type,
        paymentMethod: incomeForm.paymentMethod,
        bankId: bankIdToSave(incomeForm),
        chequeNumber:
          incomeForm.paymentMethod === "cheque" ? incomeForm.chequeNumber : "",
        amount: parseFloat(incomeForm.amount),
        transactionType: "income",
        societyId,
        yearId,
        userId: ownerId || user.uid,
        createdAt: Date.now(),
      };
      // The receipt by e-mail: the treasurer's e-mail app opens with it filled in.
      const payer = members.find((m) => m.id === memberId);
      const mail =
        emailReceipt && record.type === "credit" && payer && isEmail(payer.email)
          ? {
              email: (payer.email || "").trim(),
              href: mailtoLink(
                (payer.email || "").trim(),
                receiptSubject(society?.name, record.receiptNumber),
                receiptMessage({
                  societyName: society?.name,
                  signatory: society?.signatory,
                  receiptNumber: record.receiptNumber,
                  from: payer.name,
                  location: formatMemberLocation(payer),
                  amount: record.amount,
                  date: record.date,
                  paymentMethod: record.paymentMethod,
                  chequeNumber: record.chequeNumber,
                  towards: record.incomeType,
                }),
              ),
            }
          : null;
      if (mail) {
        Object.assign(record, { receiptSent: { at: Date.now(), via: "email", byEmail: user.email || null } });
      }
      await saveChanges(
        { [`transactions/${id}`]: record },
        {
          societyId,
          yearId,
          action: "create",
          entity: "transaction",
          entityId: id,
          summary: describe(record as Partial<Transaction>),
          after: record,
        },
      );

      setIncomeForm({
        date: "",
        receiptNumber: "",
        incomeType: "Member Contribution A/C",
        memberId: "",
        type: "credit",
        paymentMethod: "cash",
        bankId: "",
        chequeNumber: "",
        amount: "",
      });
      setIsIncomeModalOpen(false);
      if (mail) {
        setReceiptMail({ ...mail, receiptNumber: record.receiptNumber });
        // Still within the click on "Add income", so the browser lets it open.
        window.location.href = mail.href;
      }
      fetchData();
    } catch (error) {
      console.error("Error adding income:", error);
      alert(saveErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  const validateExpenseForm = () => {
    const missingFields: string[] = [];

    if (!expenseForm.date) missingFields.push("Date");
    if (!expenseForm.expenseType) missingFields.push("Expense head");
    if (!expenseForm.paymentMethod) missingFields.push("Payment method");
    if (bankMissing(expenseForm)) missingFields.push("Bank account");
    if (!expenseForm.amount) missingFields.push("Amount");
    if (expenseForm.paymentMethod === "cheque" && !expenseForm.chequeNumber && !expenseBulk.months) {
      missingFields.push("Cheque no.");
    }

    if (missingFields.length > 0) {
      alert(
        `Please fill in the following required field${
          missingFields.length > 1 ? "s" : ""
        }: ${missingFields.join(", ")}`,
      );
      return false;
    }

    return true;
  };

  /** Income in bulk, confirmed: one entry per month and member, all saved together. */
  const handleAddBulk = async () => {
    if (!user || !societyId || !yearId || !bulkRows.length) return;
    setSubmitting(true);
    try {
      const now = Date.now();
      const records = bulkRows.map((r, i) => {
        const member = memberById(r.memberId || incomeForm.memberId);
        return {
          date: parseDDMMYYYY(r.date) as number,
          receiptNumber: r.receiptNumber.trim(),
          memberName: member?.name || incomeForm.incomeType,
          memberId: member ? member.id : "",
          incomeType: incomeForm.incomeType,
          ...(incomeAsksDuesOf ? { duesOf } : {}),
          type: "credit",
          paymentMethod: incomeForm.paymentMethod,
          bankId: bankIdToSave(incomeForm),
          chequeNumber: incomeForm.paymentMethod === "cheque" ? r.chequeNumber.trim() : "",
          amount: rowAmount(r),
          transactionType: "income",
          societyId,
          yearId,
          userId: ownerId || user.uid,
          createdAt: now + i,
        };
      });
      const first = records[0];
      const last = records[records.length - 1];
      const numbers = records.length > 1 ? `${first.receiptNumber}–${last.receiptNumber}` : first.receiptNumber;
      const total = records.reduce((sum, r) => sum + r.amount, 0);
      const payers = new Set(records.map((r) => r.memberId)).size;
      // One member: one e-mail with every month's receipt in it.
      const payer = membersOn ? undefined : memberById(incomeForm.memberId);
      const mail =
        emailReceipt && payer && isEmail(payer.email)
          ? {
              email: (payer.email || "").trim(),
              href: mailtoLink(
                (payer.email || "").trim(),
                receiptSubject(society?.name, numbers),
                records
                  .map((r) =>
                    receiptMessage({
                      societyName: society?.name,
                      signatory: society?.signatory,
                      receiptNumber: r.receiptNumber,
                      from: payer.name,
                      location: formatMemberLocation(payer),
                      amount: r.amount,
                      date: r.date,
                      paymentMethod: r.paymentMethod,
                      chequeNumber: r.chequeNumber,
                      towards: `${r.incomeType} – ${monthName(monthKey(r.date))}`,
                    }),
                  )
                  .join("\n\n"),
              ),
            }
          : null;
      if (mail) {
        records.forEach((r) =>
          Object.assign(r, { receiptSent: { at: now, via: "email", byEmail: user.email || null } }),
        );
      }
      const updates: Record<string, unknown> = {};
      const ids = records.map(() => newKey("transactions"));
      ids.forEach((id, i) => (updates[`transactions/${id}`] = records[i]));
      const firstMonth = monthName(monthKey(first.date));
      const lastMonth = monthName(monthKey(last.date));
      await saveChanges(updates, {
        societyId,
        yearId,
        action: "create",
        entity: "transaction",
        entityId: ids[0],
        summary: `Added ${records.length} receipts (${numbers}) from ${
          payers > 1 ? `${payers} members` : first.memberName
        }, ${firstMonth === lastMonth ? firstMonth : `${firstMonth} to ${lastMonth}`}: ${formatMoney(total)}${
          bankNameOf(incomeForm) ? ` – ${bankNameOf(incomeForm)}` : ""
        }`,
        after: {
          receipts: records.map((r) => ({
            receiptNumber: r.receiptNumber,
            member: r.memberName,
            date: formatDate(r.date),
            amount: r.amount,
          })),
        },
      });
      setIncomeForm({
        date: "",
        receiptNumber: "",
        incomeType: "Member Contribution A/C",
        memberId: "",
        type: "credit",
        paymentMethod: "cash",
        bankId: "",
        chequeNumber: "",
        amount: "",
      });
      closeIncome();
      if (mail) {
        setReceiptMail({ ...mail, receiptNumber: numbers });
        window.location.href = mail.href;
      }
      fetchData();
    } catch (error) {
      console.error("Error adding income in bulk:", error);
      alert(saveErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !societyId || !yearId) return;
    if (!validateExpenseForm()) return;

    // Several months: check every month, then show them all to confirm.
    if (expenseBulk.months) {
      if (!expenseRows.length) {
        alert("Please choose the months: “To” can't be before “From”.");
        return;
      }
      if (!expenseKept.length) {
        alert("Every month is left out: tick at least one month to add.");
        return;
      }
      const issue = expenseRows.find((r) => expenseIssues[r.key]);
      if (issue) {
        alert(`${monthName(issue.month)}: ${expenseIssues[issue.key]}`);
        return;
      }
      setConfirmingExpense(true);
      return;
    }

    const problem = typedDeposit && newDepositProblem(typedDeposit, Object.values(society?.fds || {}).map((f) => f.number));
    if (problem) {
      alert(problem);
      return;
    }

    setSubmitting(true);
    try {
      const id = newKey("transactions");
      const fdId = typedDeposit ? newKey(`societies/${societyId}/fds`) : "";

      // Parse date from dd/mm/yyyy format to timestamp
      const dateParts = expenseForm.date.split("/");
      const parsedDate = new Date(
        parseInt(dateParts[2]),
        parseInt(dateParts[1]) - 1,
        parseInt(dateParts[0]),
      );

      const record = {
        date: parsedDate.getTime(),
        // Payment voucher number (optional; its own series).
        receiptNumber: expenseForm.receiptNumber.trim(),
        expenseType: expenseForm.expenseType,
        reason: expenseForm.reason,
        amount: parseFloat(expenseForm.amount),
        paymentMethod: expenseForm.paymentMethod,
        bankId: bankIdToSave(expenseForm),
        chequeNumber:
          expenseForm.paymentMethod === "cheque"
            ? expenseForm.chequeNumber
            : "",
        transactionType: "expense",
        type: "debit",
        memberName: expenseForm.expenseType,
        memberId: "",
        ...tdsRecord(expenseTds, expenseForm.expenseType),
        ...(fdId ? { fdId } : {}),
        societyId,
        yearId,
        userId: ownerId || user.uid,
        createdAt: Date.now(),
      };
      await saveChanges(
        {
          [`transactions/${id}`]: record,
          ...(typedDeposit ? { [`societies/${societyId}/fds/${fdId}`]: newDepositRecord(typedDeposit) } : {}),
        },
        {
          societyId,
          yearId,
          action: "create",
          entity: "transaction",
          entityId: id,
          summary: `${describe(record as Partial<Transaction>)}${typedDeposit ? ` – F.D. receipt ${deposit.number.trim() || deposit.bank.trim()}` : ""}`,
          after: record,
        },
      );

      setExpenseForm({
        date: "",
        receiptNumber: "",
        expenseType: "Repair & Maintenance",
        reason: "",
        amount: "",
        paymentMethod: "cash",
        bankId: "",
        chequeNumber: "",
      });
      setDeposit(BLANK_DEPOSIT);
      setExpenseTds(blankTds);
      setIsExpenseModalOpen(false);
      fetchData();
    } catch (error) {
      console.error("Error adding expense:", error);
      alert(saveErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  /** Several months of an expense, confirmed: one entry a month, all saved together. */
  const handleAddExpenseBulk = async () => {
    if (!user || !societyId || !yearId || !expenseKept.length) return;
    setSubmitting(true);
    try {
      const now = Date.now();
      const head = expenseForm.expenseType;
      const records = expenseKept.map((r, i) => {
        const line = expenseLine(r);
        return {
          date: parseDDMMYYYY(r.date) as number,
          receiptNumber: r.receiptNumber.trim(),
          expenseType: head,
          reason: notesForMonth(expenseForm.reason, r.month),
          amount: line.paid,
          paymentMethod: expenseForm.paymentMethod,
          bankId: bankIdToSave(expenseForm),
          chequeNumber: expenseForm.paymentMethod === "cheque" ? r.chequeNumber.trim() : "",
          transactionType: "expense",
          type: "debit",
          memberName: head,
          memberId: "",
          ...tdsRecord({ vendorId: expenseTds.vendorId, billAmount: "", tdsAmount: String(line.tds) }, head),
          societyId,
          yearId,
          userId: ownerId || user.uid,
          createdAt: now + i,
        };
      });
      const updates: Record<string, unknown> = {};
      const ids = records.map(() => newKey("transactions"));
      ids.forEach((id, i) => (updates[`transactions/${id}`] = records[i]));
      const total = records.reduce((sum, r) => sum + r.amount, 0);
      const first = monthName(expenseKept[0].month);
      const last = monthName(expenseKept[expenseKept.length - 1].month);
      await saveChanges(updates, {
        societyId,
        yearId,
        action: "create",
        entity: "transaction",
        entityId: ids[0],
        summary: `Added ${records.length} expenses – ${head}${expenseVendor ? ` to ${expenseVendor.name}` : ""}${
          expenseForm.reason.trim() ? ` (${expenseForm.reason.trim()})` : ""
        }, ${first === last ? first : `${first} to ${last}`}: ${formatMoney(total)}${
          bankNameOf(expenseForm) ? ` – ${bankNameOf(expenseForm)}` : ""
        }`,
        after: {
          expenses: records.map((r) => ({
            date: formatDate(r.date),
            voucher: r.receiptNumber || null,
            amount: r.amount,
            tds: r.tdsAmount,
          })),
        },
      });
      setExpenseForm({
        date: "",
        receiptNumber: "",
        expenseType: "Repair & Maintenance",
        reason: "",
        amount: "",
        paymentMethod: "cash",
        bankId: "",
        chequeNumber: "",
      });
      setExpenseTds(blankTds);
      closeExpense();
      fetchData();
    } catch (error) {
      console.error("Error adding expenses in bulk:", error);
      alert(saveErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  // Warn when a receipt is dated outside the chosen member's ownership of the
  // flat (e.g. recorded against the seller after the flat was transferred).
  const memberDateHint = (memberId: string, ddmmyyyy: string) => {
    const member = members.find((m) => m.id === memberId);
    const date = parseDDMMYYYY(ddmmyyyy);
    if (!member || date === null) return "";
    const monthStart = new Date(
      new Date(date).getFullYear(),
      new Date(date).getMonth(),
      1,
    ).getTime();
    if (isChargeableMonth(member, monthStart)) return "";
    if (member.exitDate && date >= member.exitDate) {
      const buyer = members.find((m) => m.id === member.nextMemberId);
      return `${member.name} transferred this flat on ${formatDate(member.exitDate)}. Dues for later months belong to ${buyer ? buyer.name : "the new owner"}; keep ${member.name} only if they are paying their own dues.`;
    }
    if (member.joinDate && date < member.joinDate) {
      const seller = members.find((m) => m.id === member.previousMemberId);
      return `${member.name} became a member on ${formatDate(member.joinDate)}. Dues before that belong to ${seller ? seller.name : "the previous owner"}.`;
    }
    return "";
  };

  // Cancelled receipts stay in the list but count for nothing.
  const countedEntries = activeEntries(transactions);
  const incomeTransactions = countedEntries.filter(
    (t) => t.transactionType === "income",
  );
  const expenseTransactions = countedEntries.filter(
    (t) => t.transactionType === "expense",
  );

  const totalIncome = incomeTransactions.reduce(
    (sum, t) => sum + (t.type === "credit" ? t.amount : -t.amount),
    0,
  );
  const totalExpense = expenseTransactions.reduce(
    (sum, t) => sum + t.amount,
    0,
  );

  const receiptBase = `/society/${societyId}/year/${yearId}/transactions/receipt`;
  // The year's last receipt (income) and voucher (expense) numbers.
  const incomeNumbers = useMemo(() => lastReceiptNumber(transactions, "income"), [transactions]);
  const expenseNumbers = useMemo(() => lastReceiptNumber(transactions, "expense"), [transactions]);
  const nextReceiptNumber = incomeNumbers.next;

  // Several months of income: the year's months, one row each, what's wrong.
  const fyMonths = useMemo(() => yearMonths(year?.year).map(monthKey), [year?.year]);
  const monthsOn = bulk.months && incomeForm.type === "credit";
  const bulkOn = monthsOn || membersOn;
  // Several members by cheque: each brings their own cheque.
  const bulkCheque = membersOn && incomeForm.paymentMethod === "cheque";
  const memberById = (id: string) => (id ? members.find((m) => m.id === id) : undefined);
  const pickedIds = useMemo(
    () => members.filter((m) => bulk.memberIds.includes(m.id)).map((m) => m.id),
    [members, bulk.memberIds],
  );
  const bulkRows: EntryRow[] = useMemo(() => {
    if (!bulkOn) return [];
    const date = parseDDMMYYYY(incomeForm.date);
    const entryMonths = monthsOn
      ? monthsFrom(bulk.from, bulk.to, fyMonths)
      : date !== null
        ? [monthKey(date)]
        : [];
    return planEntries({
      months: entryMonths,
      memberIds: membersOn ? pickedIds : [""],
      date: incomeForm.date,
      receiptNumber: incomeForm.receiptNumber,
      amount: incomeForm.amount,
      sameAmount: bulk.sameAmount,
      chequeNumber: membersOn ? "" : incomeForm.chequeNumber,
      edits: bulk.edits,
    });
  }, [bulkOn, monthsOn, membersOn, bulk, pickedIds, fyMonths, incomeForm.date, incomeForm.receiptNumber, incomeForm.amount, incomeForm.chequeNumber]);
  const bulkIssues = useMemo(
    () => rowProblems(bulkRows, (n) => isReceiptNumberUsed(transactions, n), { needCheque: bulkCheque }),
    [bulkRows, transactions, bulkCheque],
  );
  const bulkTotal = bulkRows.reduce((sum, r) => sum + (rowAmount(r) > 0 ? rowAmount(r) : 0), 0);
  const entryLabel = (r: EntryRow) =>
    [monthsOn ? monthName(r.month) : "", memberById(r.memberId)?.name || ""].filter(Boolean).join(", ") || "This entry";
  const startMonths = () => {
    const d = parseDDMMYYYY(incomeForm.date);
    const from = d !== null && fyMonths.includes(monthKey(d)) ? monthKey(d) : fyMonths[0] || "";
    const i = Math.max(fyMonths.indexOf(from), 0);
    setBulk((prev) => ({ ...prev, months: true, edits: {}, from, to: fyMonths[Math.min(i + 2, fyMonths.length - 1)] || from }));
  };
  const startMembers = () =>
    setBulk((prev) => ({
      ...prev,
      members: true,
      edits: {},
      memberIds: prev.memberIds.length ? prev.memberIds : incomeForm.memberId ? [incomeForm.memberId] : [],
    }));
  const toggleMember = (id: string) =>
    setBulk((prev) => ({
      ...prev,
      memberIds: prev.memberIds.includes(id) ? prev.memberIds.filter((x) => x !== id) : [...prev.memberIds, id],
    }));
  const editEntry = (key: string, change: EntryEdit) =>
    setBulk((prev) => ({ ...prev, edits: { ...prev.edits, [key]: { ...prev.edits[key], ...change } } }));
  const closeIncome = () => {
    setIsIncomeModalOpen(false);
    setConfirmingBulk(false);
    setBulk(blankBulk);
    setBulkSearch("");
    setDuesOf("");
  };

  // Add expense → several months.
  const expenseVendor = vendors.find((v) => v.id === expenseTds.vendorId);
  const expenseHeadHasTds = expenseForm.expenseType !== "TDS Paid" && expenseForm.expenseType !== "Contra";
  /** Several months to a vendor whose payments carry TDS: bill, TDS and paid for each month. */
  const expenseWithTds =
    expenseBulk.months && expenseHeadHasTds && !!expenseVendor && expenseVendor.nature !== "none";
  const expenseCheque = expenseBulk.months && expenseForm.paymentMethod === "cheque";
  const expenseRows: EntryRow[] = useMemo(
    () =>
      expenseBulk.months
        ? planEntries({
            months: monthsFrom(expenseBulk.from, expenseBulk.to, fyMonths),
            memberIds: [""],
            date: expenseForm.date,
            oneDate: expenseBulk.oneDate,
            receiptNumber: expenseForm.receiptNumber,
            amount: expenseForm.amount,
            sameAmount: expenseBulk.sameAmount,
            chequeNumber: expenseForm.paymentMethod === "cheque" ? expenseForm.chequeNumber : "",
            edits: expenseBulk.edits,
          })
        : [],
    [expenseBulk, fyMonths, expenseForm.date, expenseForm.receiptNumber, expenseForm.amount, expenseForm.paymentMethod, expenseForm.chequeNumber],
  );
  /** The months to add (not left out). */
  const expenseKept = useMemo(() => expenseRows.filter((r) => !r.skipped), [expenseRows]);
  const expenseTdsPlan = useMemo(() => {
    if (!expenseWithTds || !expenseVendor) return {};
    return adviseTdsSeries(
      expenseVendor,
      expenseKept.map((r) => {
        const typed = expenseBulk.edits[r.key]?.tds;
        return {
          key: r.key,
          date: parseDDMMYYYY(r.date) ?? 0,
          bill: rowAmount(r) > 0 ? rowAmount(r) : 0,
          tds: typed === undefined ? undefined : Number(typed) || 0,
        };
      }),
      transactions,
      getFinancialYearRange(year?.year)?.start ?? 0,
    );
  }, [expenseWithTds, expenseVendor, expenseKept, expenseBulk.edits, transactions, year?.year]);
  /** Bill (before TDS), TDS and the amount paid for a month. */
  const expenseLine = (r: EntryRow) => {
    const bill = rowAmount(r);
    const tds = expenseWithTds ? expenseTdsPlan[r.key]?.tds || 0 : 0;
    return { bill, tds, paid: Math.round(((Number.isFinite(bill) ? bill : 0) - tds) * 100) / 100 };
  };
  const expenseIssues = useMemo(() => {
    const problems = rowProblems(expenseRows, (n) => isVoucherNumberUsed(transactions, n), {
      needCheque: expenseCheque,
      needNumber: false,
      numberLabel: "Voucher no.",
    });
    if (expenseWithTds) {
      expenseKept.forEach((r) => {
        const tds = expenseTdsPlan[r.key]?.tds || 0;
        if (!problems[r.key] && (tds < 0 || tds >= rowAmount(r))) {
          problems[r.key] = "TDS must be less than the bill.";
        }
      });
    }
    return problems;
  }, [expenseRows, expenseKept, transactions, expenseCheque, expenseWithTds, expenseTdsPlan]);
  /** The same head (to the same payee) already entered in a month: likely the same payment. */
  const expenseRepeats = useMemo(() => {
    const found: Record<string, string> = {};
    // Every month, left out or not: the note says why it was left out.
    expenseRows.forEach((r) => {
      const same = alreadyEntered(
        transactions,
        r.month,
        expenseForm.expenseType,
        expenseVendor ? expenseVendor.id : null,
      );
      if (same.length) {
        found[r.key] = `Already entered for ${monthName(r.month)}: ${same
          .map((t) => `${formatMoney(t.amount)} on ${formatDate(t.date)}`)
          .join(", ")}`;
      }
    });
    return found;
  }, [expenseRows, transactions, expenseForm.expenseType, expenseVendor]);
  const expenseTotals = expenseKept.reduce(
    (sum, r) => {
      const line = expenseLine(r);
      return {
        bill: sum.bill + (line.bill > 0 ? line.bill : 0),
        tds: sum.tds + line.tds,
        paid: sum.paid + (line.bill > 0 ? line.paid : 0),
      };
    },
    { bill: 0, tds: 0, paid: 0 },
  );
  const startExpenseMonths = () => {
    const d = parseDDMMYYYY(expenseForm.date);
    const from = d !== null && fyMonths.includes(monthKey(d)) ? monthKey(d) : fyMonths[0] || "";
    const i = Math.max(fyMonths.indexOf(from), 0);
    setExpenseBulk({ ...blankExpenseBulk, months: true, from, to: fyMonths[Math.min(i + 2, fyMonths.length - 1)] || from });
  };
  const editExpenseMonth = (key: string, change: EntryEdit) =>
    setExpenseBulk((prev) => ({ ...prev, edits: { ...prev.edits, [key]: { ...prev.edits[key], ...change } } }));
  const closeExpense = () => {
    setIsExpenseModalOpen(false);
    setConfirmingExpense(false);
    setExpenseBulk(blankExpenseBulk);
    setDeposit(BLANK_DEPOSIT);
  };
  const incomeReceiptTaken =
    incomeForm.type !== "debit" &&
    isReceiptNumberUsed(transactions, incomeForm.receiptNumber);
  const editReceiptTaken =
    !!editingTransaction &&
    editingTransaction.transactionType === "income" &&
    editForm.type !== "debit" &&
    isReceiptNumberUsed(transactions, editForm.receiptNumber, editingTransaction.id);

  const handleEditTransaction = (transaction: Transaction) => {
    setEditingTransaction(transaction);
    setEditForm({
      date: formatDate(transaction.date),
      receiptNumber: transaction.receiptNumber || "",
      memberId: transaction.memberId || "",
      memberName: transaction.memberName || "",
      incomeType: transaction.incomeType || "",
      expenseType: transaction.expenseType || "",
      reason: transaction.reason || "",
      amount: transaction.amount.toString(),
      paymentMethod: transaction.paymentMethod || "cash",
      bankId: bankIdOf(transaction) || "",
      chequeNumber: transaction.chequeNumber || "",
      type: transaction.type || "credit",
      transactionType: transaction.transactionType,
    });
    setEditDuesOf(transaction.duesOf || "");
    const tds = Number(transaction.tdsAmount) || 0;
    setEditTds({
      vendorId: transaction.vendorId || "",
      billAmount: tds ? String(Math.round((Number(transaction.amount) + tds) * 100) / 100) : "",
      tdsAmount: tds ? String(tds) : "",
    });
    setIsEditModalOpen(true);
  };

  const handleUpdateTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTransaction || !user) return;
    if (bankMissing(editForm)) {
      alert("Please choose the bank account.");
      return;
    }
    if (editAsksDuesOf && !editDuesOf) {
      alert("Please choose which dues of last year the money is for.");
      return;
    }
    setSubmitting(true);
    try {
      // Parse date from dd/mm/yyyy format to timestamp
      const dateParts = editForm.date.split("/");
      const parsedDate = new Date(
        parseInt(dateParts[2]),
        parseInt(dateParts[1]) - 1,
        parseInt(dateParts[0]),
      );

      const before = recordOf(editingTransaction);
      const after = {
        ...before,
        date: parsedDate.getTime(),
        receiptNumber: editForm.receiptNumber,
        memberId: editForm.memberId,
        memberName: editForm.memberName,
        incomeType: editForm.incomeType,
        expenseType: editForm.expenseType,
        reason: editForm.reason,
        amount: parseFloat(editForm.amount),
        paymentMethod: editForm.paymentMethod,
        bankId: bankIdToSave(editForm),
        chequeNumber:
          editForm.paymentMethod === "cheque" ? editForm.chequeNumber : "",
        type: editForm.type,
        transactionType: editForm.transactionType,
        ...(before.duesOf || editAsksDuesOf ? { duesOf: editAsksDuesOf ? editDuesOf : null } : {}),
        ...(editForm.transactionType === "expense" ? tdsRecord(editTds, editForm.expenseType) : {}),
      } as Omit<Transaction, "id">;
      // The deposit that was added with the entry has its amount.
      const fd = before.fdId ? society?.fds?.[before.fdId] : undefined;
      const sameDeposit = fd && canEditSociety && Number(fd.principal) === before.amount && after.amount !== before.amount;
      const bankWas = bankNameOf(before);
      const moved = !!bankWas && !!bankNameOf(after) && bankNameOf(after) !== bankWas;
      await saveChanges(
        {
          [`transactions/${editingTransaction.id}`]: after,
          ...(sameDeposit ? { [`societies/${societyId}/fds/${before.fdId}/principal`]: after.amount } : {}),
        },
        {
          societyId,
          yearId,
          action: "update",
          entity: "transaction",
          entityId: editingTransaction.id,
          summary: `${describe(after)}${moved ? ` (was in ${bankWas})` : ""}`,
          before,
          after,
        },
      );
      setIsEditModalOpen(false);
      setEditingTransaction(null);
      fetchData();
    } catch (error) {
      console.error("Error updating transaction:", error);
      alert(saveErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  const deletingFdId = transactions.find((t) => t.id === deletingTransactionId)?.fdId;
  const deletingFd = deletingFdId && canEditSociety ? society?.fds?.[deletingFdId] : undefined;
  /** The deposit that was added with the entry being deleted; one that was closed or renewed since stays. */
  const deletingDeposit = deletingFd && deletingFd.status !== "closed" ? { ...deletingFd, id: deletingFdId as string } : null;

  const handleDeleteTransaction = (transactionId: string) => {
    setDeletingTransactionId(transactionId);
    setIsDeleteConfirmOpen(true);
  };

  const confirmDeleteTransaction = async () => {
    if (!deletingTransactionId || !user) return;
    setSubmitting(true);
    try {
      const deleting = transactions.find((t) => t.id === deletingTransactionId);
      const paths: Record<string, unknown> = { [`transactions/${deletingTransactionId}`]: null };
      // Deleting the reversal of a bounced cheque makes the receipt count again.
      const original = deleting?.bounceOf
        ? transactions.find((t) => t.id === deleting.bounceOf)
        : undefined;
      if (original) paths[`transactions/${original.id}/bounced`] = null;
      if (deletingDeposit) paths[`societies/${societyId}/fds/${deletingDeposit.id}`] = null;
      await saveChanges(
        paths,
        {
          societyId,
          yearId,
          action: "delete",
          entity: "transaction",
          entityId: deletingTransactionId,
          summary: deleting ? describe(deleting) : "Deleted an entry",
          before: deleting ? recordOf(deleting) : null,
        },
      );
      setIsDeleteConfirmOpen(false);
      setDeletingTransactionId(null);
      fetchData();
    } catch (error) {
      console.error("Error deleting transaction:", error);
      alert(saveErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  const yearRange = getFinancialYearRange(year?.year);

  const openCancel = (t: Transaction) => {
    setCancelReason("");
    setActionError("");
    setCancelling(t);
  };

  const confirmCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelling || !user) return;
    if (!cancelReason.trim()) {
      setActionError("Please give the reason, e.g. written by mistake, wrong amount.");
      return;
    }
    setSubmitting(true);
    setActionError("");
    try {
      const value = {
        at: Date.now(),
        reason: cancelReason.trim(),
        by: user.uid,
        byEmail: user.email || "",
      };
      await saveChanges(
        { [`transactions/${cancelling.id}/cancelled`]: value },
        {
          societyId,
          yearId,
          action: "cancel",
          entity: "transaction",
          entityId: cancelling.id,
          summary: `${describe(cancelling)} – ${value.reason}`,
          before: recordOf(cancelling),
          after: { ...recordOf(cancelling), cancelled: value },
        },
      );
      setCancelling(null);
      fetchData();
    } catch (error) {
      setActionError(saveErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  const restoreReceipt = async (t: Transaction) => {
    if (!window.confirm(`Restore receipt ${t.receiptNumber}? It will count again in balances and the member's dues.`)) {
      return;
    }
    try {
      await saveChanges(
        { [`transactions/${t.id}/cancelled`]: null },
        {
          societyId,
          yearId,
          action: "restore",
          entity: "transaction",
          entityId: t.id,
          summary: describe(t),
          before: recordOf(t),
          after: { ...recordOf(t), cancelled: null },
        },
      );
      fetchData();
    } catch (error) {
      alert(saveErrorMessage(error));
    }
  };

  const openBounce = (t: Transaction) => {
    setBounceForm({ date: formatDate(Date.now() < (yearRange?.end || 0) ? Date.now() : t.date), charges: "" });
    setActionError("");
    setBouncing(t);
  };

  const confirmBounce = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bouncing || !user) return;
    const date = parseDDMMYYYY(bounceForm.date);
    if (date === null) {
      setActionError("Please enter the date the bank returned the cheque (dd/mm/yyyy).");
      return;
    }
    if (date < bouncing.date) {
      setActionError("The cheque can't come back before the day it was received.");
      return;
    }
    if (yearRange && (date < yearRange.start || date >= yearRange.end)) {
      setActionError(`The date must be in FY ${year?.year}. For a later year, record the reversal there.`);
      return;
    }
    const charges = bounceForm.charges ? parseFloat(bounceForm.charges) : 0;
    if (isNaN(charges) || charges < 0) {
      setActionError("Bank charges must be a positive amount (or empty).");
      return;
    }
    setSubmitting(true);
    setActionError("");
    try {
      const reversalId = newKey("transactions");
      const chargesId = charges > 0 ? newKey("transactions") : null;
      const note = `Cheque${bouncing.chequeNumber ? ` ${bouncing.chequeNumber}` : ""} returned unpaid`;
      const reversal = {
        date,
        receiptNumber: bouncing.receiptNumber,
        memberName: bouncing.memberName,
        memberId: bouncing.memberId || "",
        incomeType: bouncing.incomeType || "",
        type: "debit",
        paymentMethod: bouncing.paymentMethod,
        bankId: bouncing.bankId || null,
        chequeNumber: bouncing.chequeNumber || "",
        amount: bouncing.amount,
        transactionType: "income",
        reason: note,
        bounceOf: bouncing.id,
        societyId,
        yearId,
        userId: ownerId || user.uid,
        createdAt: Date.now(),
      };
      const paths: Record<string, unknown> = {
        [`transactions/${reversalId}`]: reversal,
        [`transactions/${bouncing.id}/bounced`]: { on: date, reversalId, chargesId },
      };
      if (chargesId) {
        paths[`transactions/${chargesId}`] = {
          date,
          expenseType: "Bank Charges",
          reason: `${note} – ${bouncing.memberName}`,
          amount: charges,
          paymentMethod: "bank",
          bankId: bouncing.bankId || null,
          chequeNumber: "",
          transactionType: "expense",
          type: "debit",
          memberName: "Bank Charges",
          memberId: "",
          societyId,
          yearId,
          userId: ownerId || user.uid,
          createdAt: Date.now(),
        };
      }
      await saveChanges(paths, {
        societyId,
        yearId,
        action: "bounce",
        entity: "transaction",
        entityId: bouncing.id,
        summary: `${describe(bouncing)} – ${note} on ${formatDate(date)}${
          charges > 0 ? `, bank charges ${formatMoney(charges)}` : ""
        }`,
        before: recordOf(bouncing),
        after: reversal,
      });
      setBouncing(null);
      fetchData();
    } catch (error) {
      setActionError(saveErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  /** A numbered receipt is cancelled (not deleted) so the series stays whole. */
  const isNumberedReceipt = (t: Transaction) =>
    t.transactionType === "income" && !isReversal(t) && !!t.receiptNumber?.trim();

  const entryBadges = (t: Transaction) => (
    <>
      {isReversal(t) && <Badge tone="amber">{t.bounceOf ? "Cheque returned" : "Reversal"}</Badge>}
      {t.cancelled && <Badge tone="slate">Cancelled</Badge>}
      {t.bounced && <Badge tone="red">Cheque bounced {formatDate(t.bounced.on)}</Badge>}
    </>
  );

  /** Buttons for one entry: phones get text buttons, the table icons. */
  const entryActions = (t: Transaction, compact: boolean) => {
    const label = `${entryTitle(t)}, ${formatDate(t.date)}`;
    const cls = (danger = false) =>
      `btn ${danger ? "btn-danger-ghost" : "btn-ghost"} btn-sm${compact ? " btn-icon" : ""}`;
    const items: React.ReactNode[] = [];
    if (t.transactionType === "income" && !isReversal(t)) {
      items.push(
        <Link
          key="receipt"
          href={`${receiptBase}/${t.id}`}
          className={cls()}
          aria-label={`Receipt for: ${label}`}
          title="Print receipt"
        >
          <Icon name="printer" />
          {!compact && " Receipt"}
        </Link>,
      );
    }
    if (canEdit && t.cancelled) {
      items.push(
        <button key="restore" type="button" className={cls()} onClick={() => restoreReceipt(t)} title="Restore receipt">
          <Icon name="swap" />
          {!compact && " Restore"}
          {compact && <span className="sr-only">Restore receipt {label}</span>}
        </button>,
      );
    }
    if (canEdit && !t.cancelled) {
      if (!t.bounced && !t.bounceOf) {
        items.push(
          <button
            key="edit"
            type="button"
            onClick={() => handleEditTransaction(t)}
            className={cls()}
            aria-label={`Edit entry: ${label}`}
            title="Edit"
          >
            <Icon name="edit" />
            {!compact && " Edit"}
          </button>,
        );
      }
      if (isNumberedReceipt(t) && t.paymentMethod === "cheque" && !t.bounced) {
        items.push(
          <button
            key="bounce"
            type="button"
            onClick={() => openBounce(t)}
            className={cls()}
            aria-label={`Cheque bounced: ${label}`}
            title="Cheque bounced"
          >
            <Icon name="alert" />
            {!compact && " Bounced"}
          </button>,
        );
      }
      if (isNumberedReceipt(t) && !t.bounced) {
        items.push(
          <button
            key="cancel"
            type="button"
            onClick={() => openCancel(t)}
            className={cls(true)}
            aria-label={`Cancel receipt: ${label}`}
            title="Cancel receipt"
          >
            <Icon name="x" />
            {!compact && " Cancel"}
          </button>,
        );
      } else if (!isNumberedReceipt(t)) {
        items.push(
          <button
            key="delete"
            type="button"
            onClick={() => handleDeleteTransaction(t.id)}
            className={cls(true)}
            aria-label={`Delete entry: ${label}`}
            title="Delete"
          >
            <Icon name="trash" />
            {!compact && " Delete"}
          </button>,
        );
      }
    }
    return items;
  };

  if (loading) {
    return (
      <div className="page">
        <PageLoader />
      </div>
    );
  }

  const periodLabel =
    selectedMonth === "all" ? "All months" : monthLabel(selectedMonth);
  const periodPhrase =
    selectedMonth === "all" ? "this year" : `in ${monthLabel(selectedMonth)}`;

  // Totals for the chosen month (same formulas as the year totals above).
  const monthIncome = filterByMonth(incomeTransactions).reduce(
    (s, t) => s + (t.type === "credit" ? t.amount : -t.amount),
    0,
  );
  const monthExpense = filterByMonth(expenseTransactions).reduce(
    (s, t) => s + t.amount,
    0,
  );

  const monthEntries = filterByMonth(transactions);
  const visibleEntries =
    view === "all"
      ? monthEntries
      : monthEntries.filter((t) => t.transactionType === view);
  const entryCount = `${visibleEntries.length} ${
    visibleEntries.length === 1 ? "entry" : "entries"
  }`;

  const deletingTransaction =
    transactions.find((t) => t.id === deletingTransactionId) || null;
  const deleteKind =
    deletingTransaction?.transactionType === "expense" ? "expense" : "income";

  const renewingFd = incomeForm.incomeType === FD_RENEWAL_HEAD;
  const incomeHeadField = (
    <Field label="Income head" required hint={incomeHeadHint()}>
      <SearchableSelect
        value={incomeForm.incomeType}
        onChange={(value) =>
          setIncomeForm({
            ...incomeForm,
            incomeType: value,
            memberId: "", // Reset member when income type changes
          })
        }
        options={incomeTypeOptions}
        placeholder="Select income head"
        searchPlaceholder="Search income heads..."
        emptyText="No income heads found"
      />
    </Field>
  );
  const incomeMemberRequired = headNeedsMember(incomeForm.incomeType);
  const editMemberRequired = headNeedsMember(editForm.incomeType);
  const incomeMemberHint = memberDateHint(incomeForm.memberId, incomeForm.date);
  const incomePayer = incomeForm.memberId ? members.find((m) => m.id === incomeForm.memberId) : undefined;
  const editMemberHint = memberDateHint(editForm.memberId, editForm.date);

  const memberOptions = members.map((member) => ({
    value: member.id,
    label: formatMemberLabel(member),
  }));

  const closeEdit = () => {
    setIsEditModalOpen(false);
    setEditingTransaction(null);
  };
  const closeDelete = () => {
    setIsDeleteConfirmOpen(false);
    setDeletingTransactionId(null);
  };

  const addButton =
    view === "expense" ? (
      <button
        type="button"
        onClick={() => setIsExpenseModalOpen(true)}
        className="btn btn-primary btn-sm"
      >
        <Icon name="minus" /> Add expense
      </button>
    ) : (
      <button
        type="button"
        onClick={() => setIsIncomeModalOpen(true)}
        className="btn btn-primary btn-sm"
      >
        <Icon name="plus" /> Add income
      </button>
    );

  return (
    <div className="page">
      <PageHeader
        title="Transactions"
        description={`Money received (income) and paid out (expenses) in ${
          year?.year ? `FY ${year.year}` : "this financial year"
        }.`}
        actions={
          canEdit ? (
            <>
              <button
                type="button"
                onClick={() => setIsIncomeModalOpen(true)}
                className="btn btn-primary"
              >
                <Icon name="plus" /> Add income
              </button>
              <button
                type="button"
                onClick={() => setIsExpenseModalOpen(true)}
                className="btn btn-secondary"
              >
                <Icon name="minus" /> Add expense
              </button>
            </>
          ) : undefined
        }
      />

      <div className="space-y-6">
        {renewed !== null && (
          <Alert
            tone="success"
            action={
              <span className="flex gap-2">
                <Link className="btn btn-secondary btn-sm" href={`/society/${societyId}/year/${yearId}/adjustments`}>
                  See Adjustments
                </Link>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRenewed(null)}>
                  Close
                </button>
              </span>
            }
          >
            {renewed > 0
              ? `The renewal is saved, and its interest of ${formatMoney(renewed)} is in the year's accounts. No money came in, so it isn't in this list: you find it in Adjustments.`
              : "The renewal is saved in the F.D. register."}
          </Alert>
        )}
        {receiptMail && (
          <Alert
            tone="success"
            action={
              <span className="flex gap-2">
                <a className="btn btn-secondary btn-sm" href={receiptMail.href}>
                  <Icon name="mail" /> Open e-mail
                </a>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setReceiptMail(null)}>
                  Close
                </button>
              </span>
            }
          >
            Receipt {receiptMail.receiptNumber} saved. Your e-mail app should have opened with it for{" "}
            {receiptMail.email}: press Send there. Didn&apos;t open? Use Open e-mail.
          </Alert>
        )}
        {/* Filters */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="w-full sm:w-60">
            <Field label="Month">
              <SearchableSelect
                value={selectedMonth}
                onChange={(value) => setSelectedMonth(value as string | "all")}
                options={[
                  { value: "all", label: "All months" },
                  ...availableMonths.map((m) => ({
                    value: m,
                    label: monthLabel(m),
                  })),
                ]}
                placeholder="All months"
                searchPlaceholder="Search months..."
                emptyText="No months found"
              />
            </Field>
          </div>
          <div
            className="segmented w-full sm:w-auto"
            role="group"
            aria-label="Show entries"
          >
            {viewOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                className="flex-1 sm:flex-none"
                aria-pressed={view === option.value}
                onClick={() => setView(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        {/* Totals for the chosen month: one compact card on phones */}
        <div className="card divide-y divide-slate-100 md:hidden">
          {[
            { label: "Income", value: monthIncome, cls: "text-in" },
            { label: "Expenses", value: monthExpense, cls: "text-out" },
            {
              label: "Net",
              value: monthIncome - monthExpense,
              cls:
                monthIncome - monthExpense >= 0 ? "text-blue-600" : "text-out",
            },
          ].map((row) => (
            <div
              key={row.label}
              className="flex items-center justify-between gap-3 px-4 py-3"
            >
              <span className="text-sm font-medium text-slate-500">
                {row.label}
              </span>
              <span className={`tabular text-base font-bold ${row.cls}`}>
                {formatMoney(row.value)}
              </span>
            </div>
          ))}
          <p className="px-4 py-2 text-xs text-slate-500">
            {selectedMonth === "all" ? "Whole year" : periodLabel}
          </p>
        </div>
        <div className="hidden gap-4 md:grid md:grid-cols-3">
          <StatCard
            label="Income"
            value={formatMoney(monthIncome)}
            tone="green"
            icon="arrowDownIn"
            hint={
              selectedMonth === "all"
                ? "Whole year"
                : `${periodLabel} · whole year ${formatMoney(totalIncome)}`
            }
          />
          <StatCard
            label="Expenses"
            value={formatMoney(monthExpense)}
            tone="red"
            icon="arrowUpOut"
            hint={
              selectedMonth === "all"
                ? "Whole year"
                : `${periodLabel} · whole year ${formatMoney(totalExpense)}`
            }
          />
          <StatCard
            label="Net"
            value={formatMoney(monthIncome - monthExpense)}
            tone={monthIncome - monthExpense >= 0 ? "blue" : "red"}
            icon="wallet"
            hint="Income minus expenses"
          />
        </div>

        {/* Entries */}
        <Section
          title={
            view === "income"
              ? "Income"
              : view === "expense"
                ? "Expenses"
                : "All entries"
          }
          description={`${periodLabel} · ${entryCount} · newest first`}
          flush
        >
          {visibleEntries.length === 0 ? (
            <EmptyState
              icon="transactions"
              title={
                transactions.length === 0
                  ? "No entries yet"
                  : `No ${
                      view === "income"
                        ? "income"
                        : view === "expense"
                          ? "expenses"
                          : "entries"
                    } ${periodPhrase}`
              }
              description={
                transactions.length === 0
                  ? "Record money received from members and money the society pays out. Entries show up here."
                  : "Choose another month, or add a new entry."
              }
              action={canEdit ? addButton : undefined}
            />
          ) : (
            <>
              {/* Phones: stacked cards */}
              <ul className="divide-y divide-slate-100 md:hidden">
                {visibleEntries.map((t) => {
                  const income = t.transactionType === "income";
                  const head = entryHead(t);
                  const room = entryLocation(t, members);
                  return (
                    <li key={t.id} className="flex gap-3 px-4 py-3.5">
                      <EntryIcon income={income} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-3">
                          <p className="min-w-0 break-words font-semibold text-slate-900">
                            {entryTitle(t)}
                          </p>
                          <span className="shrink-0 text-sm">
                            <EntryAmount t={t} />
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500">
                          {formatDate(t.date)} · {room ? `Room ${room} · ` : ""}
                          {head || (income ? "Income" : "Expense")}
                        </p>
                        <p className="text-xs text-slate-500">
                          {methodLabel(t.paymentMethod)}
                          {bankNameOf(t) ? ` · ${bankNameOf(t)}` : ""}
                          {t.receiptNumber ? ` · Receipt ${t.receiptNumber}` : ""}
                          {t.chequeNumber ? ` · Cheque ${t.chequeNumber}` : ""}
                          {t.vendorId ? ` · ${vendors.find((v) => v.id === t.vendorId)?.name || "vendor"}` : ""}
                          {t.tdsAmount ? ` · TDS ${formatMoney(Number(t.tdsAmount))}` : ""}
                        </p>
                        {(isReversal(t) || t.cancelled || t.bounced) && (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">{entryBadges(t)}</div>
                        )}
                        {t.cancelled?.reason && (
                          <p className="mt-1 text-xs text-slate-500">Cancelled: {t.cancelled.reason}</p>
                        )}
                        <div className="-ml-3 mt-1.5 flex flex-wrap gap-1">{entryActions(t, false)}</div>
                      </div>
                    </li>
                  );
                })}
              </ul>

              {/* Tablets and up: table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="table [&_td]:px-2.5 [&_th]:px-2.5">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Room no.</th>
                      <th>Details</th>
                      <th>Head</th>
                      <th className="whitespace-normal">Receipt / Cheque no.</th>
                      <th>Method</th>
                      <th className="num">Amount</th>
                      <th>
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleEntries.map((t) => {
                      const income = t.transactionType === "income";
                      const details = income ? t.memberName : t.reason;
                      const head = entryHead(t);
                      return (
                        <tr key={t.id}>
                          <td className="whitespace-nowrap text-slate-600">
                            {formatDate(t.date)}
                          </td>
                          <td className="whitespace-nowrap text-slate-600">
                            {entryLocation(t, members) || <span className="text-slate-400">—</span>}
                          </td>
                          <td>
                            <div className="flex items-start gap-2.5">
                              <EntryIcon income={income} size="sm" />
                              <span className="min-w-0 font-medium text-slate-900">
                                {details || (
                                  <span className="text-slate-400">—</span>
                                )}
                              </span>
                            </div>
                          </td>
                          <td>
                            <div className="flex flex-wrap items-center gap-1.5 text-slate-600">
                              <span>{head || "—"}</span>
                              {entryBadges(t)}
                            </div>
                          </td>
                          <td className="text-slate-600">
                            {t.receiptNumber || t.chequeNumber ? (
                              <div className="space-y-0.5">
                                {t.receiptNumber && <div>{t.receiptNumber}</div>}
                                {t.chequeNumber && (
                                  <div className="text-xs text-slate-500">
                                    Cheque {t.chequeNumber}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="text-slate-600">
                            {methodLabel(t.paymentMethod)}
                            {bankNameOf(t) && <div className="text-xs text-slate-500">{bankNameOf(t)}</div>}
                            {t.tdsAmount ? (
                              <div className="text-xs text-slate-500">TDS {formatMoney(Number(t.tdsAmount))}</div>
                            ) : null}
                          </td>
                          <td className="num">
                            <EntryAmount t={t} />
                          </td>
                          <td className="w-px">
                            <div className="flex justify-end gap-1">{entryActions(t, true)}</div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Section>
      </div>

      {/* Add income */}
      <Modal
        isOpen={isIncomeModalOpen}
        onClose={closeIncome}
        size={bulkOn ? "lg" : "md"}
        title={confirmingBulk ? "Check before adding" : "Add income"}
        description={
          confirmingBulk
            ? "Each line is one entry. Nothing is saved until you confirm."
            : renewingFd
              ? "Interest that stayed in the F.D. when the bank renewed it."
              : "Money received, for example maintenance paid by a member."
        }
      >
        {confirmingBulk ? (
          <div className="space-y-4">
            <p className="text-sm text-slate-700">
              {bulkRows.length} entries of <span className="font-medium">{incomeForm.incomeType}</span>
              {membersOn ? (
                <> from {new Set(bulkRows.map((r) => r.memberId)).size} members</>
              ) : (
                <>
                  {" "}
                  from <span className="font-medium">{memberById(incomeForm.memberId)?.name || incomeForm.incomeType}</span>
                </>
              )}
              , paid by {PAYMENT_METHOD_LABELS[incomeForm.paymentMethod] || incomeForm.paymentMethod}
              {!membersOn && incomeForm.paymentMethod === "cheque" && incomeForm.chequeNumber
                ? ` no. ${incomeForm.chequeNumber}`
                : ""}
              {bankNameOf(incomeForm) ? ` into ${bankNameOf(incomeForm)}` : ""}:
            </p>
            <div className="max-h-[50vh] overflow-auto rounded-lg border border-slate-200">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-slate-50 text-left text-xs text-slate-500">
                  <tr>
                    {membersOn && <th className="px-3 py-2 font-medium">Member</th>}
                    <th className="px-3 py-2 font-medium">Date</th>
                    <th className="px-3 py-2 font-medium">Receipt no.</th>
                    {bulkCheque && <th className="px-3 py-2 font-medium">Cheque no.</th>}
                    <th className="px-3 py-2 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {bulkRows.map((r) => (
                    <tr key={r.key}>
                      {membersOn && (
                        <td className="px-3 py-2">
                          {(() => {
                            const m = memberById(r.memberId);
                            return m ? formatMemberLabel(m) : "";
                          })()}
                        </td>
                      )}
                      <td className="px-3 py-2 tabular">{r.date}</td>
                      <td className="px-3 py-2">{r.receiptNumber.trim()}</td>
                      {bulkCheque && <td className="px-3 py-2">{r.chequeNumber.trim()}</td>}
                      <td className="tabular px-3 py-2 text-right">{formatMoney(rowAmount(r))}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-slate-200 font-semibold">
                    <td className="px-3 py-2" colSpan={2 + (membersOn ? 1 : 0) + (bulkCheque ? 1 : 0)}>
                      Total of {bulkRows.length} entries
                    </td>
                    <td className="tabular px-3 py-2 text-right">{formatMoney(bulkTotal)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            {!membersOn && emailReceipt && incomePayer && isEmail(incomePayer.email) && (
              <p className="text-xs text-slate-500">
                Your e-mail app then opens with every month&apos;s receipt for {incomePayer.email}; press Send there.
              </p>
            )}
            <div className={footerClass}>
              <button type="button" onClick={() => setConfirmingBulk(false)} className="btn btn-secondary">
                Back
              </button>
              <button type="button" onClick={handleAddBulk} disabled={submitting} className="btn btn-primary">
                {submitting ? "Saving…" : `Add ${bulkRows.length} entries`}
              </button>
            </div>
          </div>
        ) : renewingFd && yearRange ? (
          <div className="space-y-4">
            {incomeHeadField}
            <FdRenewalForm
              societyId={societyId}
              yearId={yearId}
              yearLabel={year?.year || ""}
              range={yearRange}
              chart={chartOfYear(year, society?.accounts)}
              fds={canEditSociety ? fixedDeposits(society?.fds).filter((f) => f.status === "active") : []}
              journals={year?.journals}
              byEmail={user?.email || ""}
              onBack={() => setIncomeForm({ ...incomeForm, incomeType: "" })}
              onSaved={(interest) => {
                setRenewed(interest);
                setIncomeForm({ ...incomeForm, incomeType: "Member Contribution A/C" });
                closeIncome();
                fetchData();
              }}
            />
          </div>
        ) : (
        <form onSubmit={handleAddIncome} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Date" required>
              <DatePicker
                required
                value={incomeForm.date}
                onChange={(ddmmyyyy) =>
                  setIncomeForm({ ...incomeForm, date: ddmmyyyy })
                }
              />
            </Field>
            <Field
              label={bulkOn ? "First receipt no." : "Receipt no."}
              htmlFor="income-receipt"
              required
              error={
                incomeReceiptTaken
                  ? `Receipt no. ${incomeForm.receiptNumber.trim()} is already used this year.`
                  : undefined
              }
              hint={
                incomeForm.type === "debit" ? (
                  "Use the number of the receipt you are reversing."
                ) : incomeNumbers.last ? (
                  <LastNumberHint
                    info={incomeNumbers}
                    value={incomeForm.receiptNumber}
                    onUse={(next) => setIncomeForm({ ...incomeForm, receiptNumber: next })}
                  />
                ) : undefined
              }
            >
              <input
                id="income-receipt"
                type="text"
                required
                value={incomeForm.receiptNumber}
                onChange={(e) =>
                  setIncomeForm({
                    ...incomeForm,
                    receiptNumber: e.target.value,
                  })
                }
                className="input"
                placeholder={nextReceiptNumber ? `e.g. ${nextReceiptNumber}` : "e.g. 001"}
              />
            </Field>
          </div>

          {incomeHeadField}
          {incomeAsksDuesOf && duesOfField(duesOf, setDuesOf)}

          <Field
            label={membersOn ? "Paid by (members)" : "Paid by (member)"}
            required={incomeMemberRequired || membersOn}
            hint={
              membersOn
                ? "Everyone ticked gets an entry with the same details and their own receipt no."
                : incomeMemberRequired
                  ? undefined
                  : "Optional for this head."
            }
          >
            {incomeForm.type === "credit" && members.length > 1 && (
              <div className="mb-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="radio"
                    name="income-members"
                    checked={!bulk.members}
                    onChange={() => setBulk((prev) => ({ ...prev, members: false, edits: {} }))}
                  />
                  One member
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input type="radio" name="income-members" checked={bulk.members} onChange={startMembers} />
                  Several members at once
                </label>
              </div>
            )}
            {membersOn ? (
              <div className="rounded-lg border border-slate-200">
                <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-2">
                  <input
                    type="search"
                    className="input h-9 min-w-0 flex-1"
                    placeholder="Search by name, wing or flat no."
                    aria-label="Search members"
                    value={bulkSearch}
                    onChange={(e) => setBulkSearch(e.target.value)}
                  />
                  <button
                    type="button"
                    className="link text-sm"
                    onClick={() =>
                      setBulk((prev) => ({ ...prev, memberIds: members.filter((m) => !m.exitDate).map((m) => m.id) }))
                    }
                  >
                    Select all
                  </button>
                  {pickedIds.length > 0 && (
                    <button type="button" className="link text-sm" onClick={() => setBulk((prev) => ({ ...prev, memberIds: [] }))}>
                      Clear
                    </button>
                  )}
                </div>
                <div className="max-h-56 overflow-y-auto p-1">
                  {members
                    .filter((m) => formatMemberLabel(m).toLowerCase().includes(bulkSearch.trim().toLowerCase()))
                    .map((m) => (
                      <label
                        key={m.id}
                        className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-slate-50"
                      >
                        <input type="checkbox" checked={bulk.memberIds.includes(m.id)} onChange={() => toggleMember(m.id)} />
                        <span className="text-slate-900">{formatMemberLabel(m)}</span>
                        {m.exitDate ? (
                          <span className="text-xs text-slate-400">left {formatDate(m.exitDate)}</span>
                        ) : null}
                      </label>
                    ))}
                </div>
                <div className="border-t border-slate-100 px-3 py-2 text-xs text-slate-600">
                  {pickedIds.length} member{pickedIds.length === 1 ? "" : "s"} ticked
                </div>
              </div>
            ) : (
              <SearchableSelect
                value={incomeForm.memberId}
                onChange={(value) =>
                  setIncomeForm({ ...incomeForm, memberId: value })
                }
                options={memberOptions}
                placeholder="Select a member"
                searchPlaceholder="Search members..."
                emptyText="No members found"
              />
            )}
          </Field>
          {!membersOn && incomeMemberHint && <Alert tone="warning">{incomeMemberHint}</Alert>}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Payment method" required>
              <SearchableSelect
                value={incomeForm.paymentMethod}
                onChange={(value) =>
                  setIncomeForm({
                    ...incomeForm,
                    paymentMethod: value as "cash" | "cheque" | "upi",
                  })
                }
                options={paymentMethodOptions}
                placeholder="Select payment method"
                searchPlaceholder="Search payment methods..."
                emptyText="No payment methods found"
              />
            </Field>
            {asksBank(incomeForm.paymentMethod) && (
              <BankField
                label={bankFieldLabel({ transactionType: "income", type: incomeForm.type })}
                banks={banks}
                value={incomeForm.bankId}
                onChange={(bankId) => setIncomeForm({ ...incomeForm, bankId })}
              />
            )}
            {incomeForm.paymentMethod === "cheque" && !membersOn && (
              <Field label="Cheque no." htmlFor="income-cheque" required>
                <input
                  id="income-cheque"
                  type="text"
                  required
                  value={incomeForm.chequeNumber}
                  onChange={(e) =>
                    setIncomeForm({
                      ...incomeForm,
                      chequeNumber: e.target.value,
                    })
                  }
                  className="input"
                />
              </Field>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={
                membersOn && monthsOn
                  ? "Amount per member, each month (₹)"
                  : membersOn
                    ? "Amount for each member (₹)"
                    : monthsOn
                      ? "Amount for each month (₹)"
                      : "Amount (₹)"
              }
              htmlFor="income-amount"
              required
            >
              <input
                id="income-amount"
                type="number"
                inputMode="decimal"
                required
                step="0.01"
                value={incomeForm.amount}
                onChange={(e) =>
                  setIncomeForm({ ...incomeForm, amount: e.target.value })
                }
                className="input"
                placeholder="0.00"
              />
            </Field>
            <Field
              label="Entry type"
              required
              hint="Use Debit only to reverse an earlier receipt."
            >
              <SearchableSelect
                value={incomeForm.type}
                onChange={(value) =>
                  setIncomeForm({
                    ...incomeForm,
                    type: value as "debit" | "credit",
                  })
                }
                options={typeOptions}
                placeholder="Select entry type"
                searchPlaceholder="Search..."
                emptyText="No types found"
              />
            </Field>
          </div>

          {incomeForm.type === "credit" && fyMonths.length > 0 && (
            <fieldset className="rounded-lg border border-slate-200 p-3">
              <legend className="px-1 text-sm font-medium text-slate-900">Months</legend>
              <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="radio"
                    name="income-months"
                    checked={!bulk.months}
                    onChange={() => setBulk((prev) => ({ ...prev, months: false, edits: {} }))}
                  />
                  One month (the date above)
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input type="radio" name="income-months" checked={bulk.months} onChange={startMonths} />
                  Several months at once
                </label>
              </div>
              {bulk.months && (
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <Field label="From" htmlFor="months-from">
                    <select
                      id="months-from"
                      className="input"
                      value={bulk.from}
                      onChange={(e) => {
                        const from = e.target.value;
                        setBulk((prev) => ({
                          ...prev,
                          from,
                          to: fyMonths.indexOf(prev.to) < fyMonths.indexOf(from) ? from : prev.to,
                        }));
                      }}
                    >
                      {fyMonths.map((m) => (
                        <option key={m} value={m}>
                          {monthName(m)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="To" htmlFor="months-to">
                    <select
                      id="months-to"
                      className="input"
                      value={bulk.to}
                      onChange={(e) => setBulk((prev) => ({ ...prev, to: e.target.value }))}
                    >
                      {fyMonths
                        .filter((m) => fyMonths.indexOf(m) >= fyMonths.indexOf(bulk.from))
                        .map((m) => (
                          <option key={m} value={m}>
                            {monthName(m)}
                          </option>
                        ))}
                    </select>
                  </Field>
                </div>
              )}
            </fieldset>
          )}

          {bulkOn && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="radio"
                    name="income-amounts"
                    checked={bulk.sameAmount}
                    onChange={() => setBulk((prev) => ({ ...prev, sameAmount: true }))}
                  />
                  Same amount for every entry
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="radio"
                    name="income-amounts"
                    checked={!bulk.sameAmount}
                    onChange={() => setBulk((prev) => ({ ...prev, sameAmount: false }))}
                  />
                  {membersOn ? "Different amounts" : "Different amount each month"}
                </label>
              </div>
              {bulkRows.length > 0 ? (
                <div className="max-h-80 overflow-auto rounded-lg border border-slate-200">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 z-10 bg-slate-50 text-left text-xs text-slate-500">
                      <tr>
                        <th className="px-3 py-2 font-medium">{membersOn ? "Member" : "Month"}</th>
                        <th className="px-3 py-2 font-medium">Receipt no.</th>
                        {bulkCheque && <th className="px-3 py-2 font-medium">Cheque no.</th>}
                        <th className="px-3 py-2 text-right font-medium">Amount (₹)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {bulkRows.map((r) => (
                        <tr key={r.key} className="align-top">
                          <td className="px-3 py-2">
                            <div className="font-medium text-slate-900">
                              {membersOn
                                ? (() => {
                                    const m = memberById(r.memberId);
                                    return m ? formatMemberLabel(m) : "";
                                  })()
                                : monthName(r.month)}
                            </div>
                            <div className="tabular text-xs text-slate-500">
                              {membersOn && monthsOn ? `${monthName(r.month)} · ` : ""}
                              {r.date}
                            </div>
                            {bulkIssues[r.key] && <div className="mt-1 text-xs text-red-700">{bulkIssues[r.key]}</div>}
                          </td>
                          <td className="px-3 py-2">
                            <input
                              type="text"
                              className="input w-28"
                              aria-label={`Receipt no. for ${entryLabel(r)}`}
                              value={r.receiptNumber}
                              onChange={(e) => editEntry(r.key, { receiptNumber: e.target.value })}
                            />
                          </td>
                          {bulkCheque && (
                            <td className="px-3 py-2">
                              <input
                                type="text"
                                className="input w-28"
                                aria-label={`Cheque no. for ${entryLabel(r)}`}
                                value={r.chequeNumber}
                                onChange={(e) => editEntry(r.key, { chequeNumber: e.target.value })}
                              />
                            </td>
                          )}
                          <td className="px-3 py-2 text-right">
                            {bulk.sameAmount ? (
                              <span className="tabular">{rowAmount(r) > 0 ? formatMoney(rowAmount(r)) : "–"}</span>
                            ) : (
                              <input
                                type="number"
                                inputMode="decimal"
                                step="0.01"
                                className="input w-32 text-right"
                                aria-label={`Amount for ${entryLabel(r)}`}
                                value={r.amount}
                                onChange={(e) => editEntry(r.key, { amount: e.target.value })}
                              />
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-slate-200 font-semibold">
                        <td className="px-3 py-2" colSpan={bulkCheque ? 3 : 2}>
                          Total of {bulkRows.length} entr{bulkRows.length === 1 ? "y" : "ies"}
                        </td>
                        <td className="tabular px-3 py-2 text-right">{formatMoney(bulkTotal)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              ) : (
                <p className="rounded-lg border border-dashed border-slate-300 p-3 text-sm text-slate-500">
                  {membersOn && !pickedIds.length
                    ? "Tick the members who paid to see their entries."
                    : "Enter the date above to see the entries."}
                </p>
              )}
              <p className="text-xs text-slate-500">
                {monthsOn
                  ? "Each month gets its own entry, dated the same day of that month as the date above. "
                  : ""}
                Receipt numbers follow on from the first; change any of them in the table.
                {bulkCheque ? " Enter each member's cheque no." : ""}
              </p>
            </div>
          )}

          {membersOn && (
            <p className="text-xs text-slate-500">
              Receipts for several members aren&apos;t e-mailed from here; send any of them from its receipt in the list.
            </p>
          )}
          {incomeForm.type === "credit" &&
            !membersOn &&
            incomePayer &&
            (isEmail(incomePayer.email) ? (
              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-3">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={emailReceipt}
                  onChange={(e) => {
                    setEmailReceipt(e.target.checked);
                    window.localStorage.setItem("receiptEmail", e.target.checked ? "on" : "off");
                  }}
                />
                <span>
                  <span className="block text-sm font-medium text-slate-900">
                    E-mail the receipt to {incomePayer.email}
                  </span>
                  <span className="block text-xs text-slate-600">
                    Your e-mail app opens with the receipt filled in once it is saved; press Send there.
                  </span>
                </span>
              </label>
            ) : (
              <p className="text-xs text-slate-500">
                No e-mail saved for {incomePayer.name}. Add one in Members to e-mail receipts.
              </p>
            ))}

          <div className={footerClass}>
            <button
              type="button"
              onClick={closeIncome}
              className="btn btn-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="btn btn-primary"
            >
              {submitting
                ? "Saving…"
                : bulkOn
                  ? `Next: check ${bulkRows.length} entr${bulkRows.length === 1 ? "y" : "ies"}`
                  : "Add income"}
            </button>
          </div>
        </form>
        )}
      </Modal>

      {/* Add expense */}
      <Modal
        isOpen={isExpenseModalOpen}
        onClose={closeExpense}
        size={expenseBulk.months ? "xl" : "md"}
        title={confirmingExpense ? "Check before adding" : "Add expense"}
        description={
          confirmingExpense
            ? "One entry for each month. Nothing is saved until you confirm."
            : "Money the society paid out, for example a salary or a bill."
        }
      >
        {confirmingExpense ? (
          <div className="space-y-4">
            <p className="text-sm text-slate-700">
              {expenseKept.length} entries of <span className="font-medium">{expenseForm.expenseType}</span>
              {expenseVendor ? (
                <>
                  {" "}
                  to <span className="font-medium">{expenseVendor.name}</span>
                </>
              ) : null}
              , paid by {PAYMENT_METHOD_LABELS[expenseForm.paymentMethod] || expenseForm.paymentMethod}
              {bankNameOf(expenseForm) ? ` from ${bankNameOf(expenseForm)}` : ""}:
            </p>
            <div className="max-h-[50vh] overflow-auto rounded-lg border border-slate-200">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-slate-50 text-left text-xs text-slate-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">Date</th>
                    <th className="px-3 py-2 font-medium">Notes</th>
                    <th className="px-3 py-2 font-medium">Voucher no.</th>
                    {expenseCheque && <th className="px-3 py-2 font-medium">Cheque no.</th>}
                    {expenseWithTds && <th className="px-3 py-2 text-right font-medium">Bill</th>}
                    {expenseWithTds && <th className="px-3 py-2 text-right font-medium">TDS</th>}
                    <th className="px-3 py-2 text-right font-medium">{expenseWithTds ? "Paid" : "Amount"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {expenseKept.map((r) => {
                    const line = expenseLine(r);
                    return (
                      <tr key={r.key}>
                        <td className="tabular px-3 py-2">{r.date}</td>
                        <td className="px-3 py-2">{notesForMonth(expenseForm.reason, r.month)}</td>
                        <td className="px-3 py-2">{r.receiptNumber.trim() || "–"}</td>
                        {expenseCheque && <td className="px-3 py-2">{r.chequeNumber.trim()}</td>}
                        {expenseWithTds && <td className="tabular px-3 py-2 text-right">{formatMoney(line.bill)}</td>}
                        {expenseWithTds && (
                          <td className="tabular px-3 py-2 text-right">{line.tds ? formatMoney(line.tds) : "–"}</td>
                        )}
                        <td className="tabular px-3 py-2 text-right">{formatMoney(line.paid)}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t border-slate-200 font-semibold">
                    <td className="px-3 py-2" colSpan={3 + (expenseCheque ? 1 : 0)}>
                      Total of {expenseKept.length} entries
                    </td>
                    {expenseWithTds && <td className="tabular px-3 py-2 text-right">{formatMoney(expenseTotals.bill)}</td>}
                    {expenseWithTds && <td className="tabular px-3 py-2 text-right">{formatMoney(expenseTotals.tds)}</td>}
                    <td className="tabular px-3 py-2 text-right">{formatMoney(expenseTotals.paid)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            {expenseKept.some((r) => expenseRepeats[r.key]) && (
              <Alert tone="warning">
                {expenseKept.filter((r) => expenseRepeats[r.key]).length === 1
                  ? "One of these months already has"
                  : `${expenseKept.filter((r) => expenseRepeats[r.key]).length} of these months already have`}{" "}
                {expenseForm.expenseType} entered{expenseVendor ? ` to ${expenseVendor.name}` : ""}. Go back and check
                it isn&apos;t the same payment, or tick “Leave out” for that month.
              </Alert>
            )}
            <div className={footerClass}>
              <button type="button" onClick={() => setConfirmingExpense(false)} className="btn btn-secondary">
                Back
              </button>
              <button type="button" onClick={handleAddExpenseBulk} disabled={submitting} className="btn btn-primary">
                {submitting ? "Saving…" : `Add ${expenseKept.length} entries`}
              </button>
            </div>
          </div>
        ) : (
        <form onSubmit={handleAddExpense} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Date" required>
              <DatePicker
                required
                value={expenseForm.date}
                onChange={(ddmmyyyy) =>
                  setExpenseForm({ ...expenseForm, date: ddmmyyyy })
                }
              />
            </Field>
            <Field
              label={expenseBulk.months ? "First voucher no. (optional)" : "Receipt / voucher no. (optional)"}
              htmlFor="expense-receipt"
              hint={
                expenseNumbers.last ? (
                  <LastNumberHint
                    info={expenseNumbers}
                    value={expenseForm.receiptNumber}
                    onUse={(next) => setExpenseForm({ ...expenseForm, receiptNumber: next })}
                  />
                ) : (
                  "The number on the payment voucher, if the society numbers them."
                )
              }
            >
              <input
                id="expense-receipt"
                type="text"
                value={expenseForm.receiptNumber}
                onChange={(e) => setExpenseForm({ ...expenseForm, receiptNumber: e.target.value })}
                className="input"
                placeholder={expenseNumbers.next ? `e.g. ${expenseNumbers.next}` : "e.g. 001"}
              />
            </Field>
            <Field
              label={
                expenseWithTds
                  ? "Bill for each month, before TDS (₹)"
                  : expenseBulk.months
                    ? "Amount for each month (₹)"
                    : "Amount (₹)"
              }
              htmlFor="expense-amount"
              required
            >
              <input
                id="expense-amount"
                type="number"
                inputMode="decimal"
                required
                step="0.01"
                value={expenseForm.amount}
                onChange={(e) =>
                  setExpenseForm({ ...expenseForm, amount: e.target.value })
                }
                className="input"
                placeholder="0.00"
              />
            </Field>
          </div>

          <Field
            label="Expense head"
            required
            hint={expenseForm.expenseType === "Contra" ? contraHint : unpaidHint(expenseForm.expenseType)}
          >
            <SearchableSelect
              value={expenseForm.expenseType}
              onChange={(value) =>
                setExpenseForm({
                  ...expenseForm,
                  expenseType: value,
                })
              }
              options={expenseHeadOptions()}
              placeholder="Select expense head"
              searchPlaceholder="Search expense heads..."
              emptyText="Not in the list. Bad debts and other provisions are entered in Adjustments."
            />
          </Field>
          {asksDeposit && <DepositFields value={deposit} date={expenseForm.date} onChange={setDeposit} />}

          {expenseForm.expenseType !== "TDS Paid" && expenseForm.expenseType !== "Contra" && (
            <TdsFields
              idPrefix="expense"
              vendors={vendors}
              value={expenseTds}
              onChange={setExpenseTds}
              onAmount={(amount) => setExpenseForm({ ...expenseForm, amount })}
              date={parseDDMMYYYY(expenseForm.date)}
              entries={transactions}
              yearStart={getFinancialYearRange(year?.year)?.start ?? 0}
              vendorsHref={`/society/${societyId}/year/${yearId}/vendors`}
              payeeOnly={expenseBulk.months}
            />
          )}
          {expenseForm.expenseType === "TDS Paid" && (
            <Alert tone="info">
              TDS paid to the government. Write the challan no. and the month it is for in Notes, e.g. “Challan
              00123, BSR 0510308, TDS for May 2026”.
            </Alert>
          )}

          <Field
            label="Notes"
            htmlFor="expense-notes"
            hint={
              expenseBulk.months
                ? "Who was paid and what for. Each entry adds its month, e.g. “Watchman salary – May 2025”."
                : "What it was for or who was paid. Shown in the cashbook."
            }
          >
            <input
              id="expense-notes"
              type="text"
              value={expenseForm.reason}
              onChange={(e) =>
                setExpenseForm({ ...expenseForm, reason: e.target.value })
              }
              className="input"
              placeholder={expenseBulk.months ? "e.g. Watchman salary" : "e.g. Sweeper salary for April"}
            />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Payment method" required>
              <SearchableSelect
                value={expenseForm.paymentMethod}
                onChange={(value) =>
                  setExpenseForm({
                    ...expenseForm,
                    paymentMethod: value as "cash" | "cheque" | "upi",
                  })
                }
                options={paymentMethodOptions}
                placeholder="Select payment method"
                searchPlaceholder="Search payment methods..."
                emptyText="No payment methods found"
              />
            </Field>
            {asksBank(expenseForm.paymentMethod) && (
              <BankField
                label={bankFieldLabel({ transactionType: "expense", type: "debit" })}
                banks={banks}
                value={expenseForm.bankId}
                onChange={(bankId) => setExpenseForm({ ...expenseForm, bankId })}
              />
            )}
            {expenseForm.paymentMethod === "cheque" && (
              <Field
                label="Cheque no."
                htmlFor="expense-cheque"
                required={!expenseBulk.months}
                hint={expenseBulk.months ? "Filled in for every month; change it in the table where each month had its own cheque." : undefined}
              >
                <input
                  id="expense-cheque"
                  type="text"
                  required={!expenseBulk.months}
                  value={expenseForm.chequeNumber}
                  onChange={(e) =>
                    setExpenseForm({
                      ...expenseForm,
                      chequeNumber: e.target.value,
                    })
                  }
                  className="input"
                />
              </Field>
            )}
          </div>

          {fyMonths.length > 0 && (
            <fieldset className="rounded-lg border border-slate-200 p-3">
              <legend className="px-1 text-sm font-medium text-slate-900">Months</legend>
              <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="radio"
                    name="expense-months"
                    checked={!expenseBulk.months}
                    onChange={() => setExpenseBulk(blankExpenseBulk)}
                  />
                  One month (the date above)
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input type="radio" name="expense-months" checked={expenseBulk.months} onChange={startExpenseMonths} />
                  Several months at once
                </label>
              </div>
              {expenseBulk.months && (
                <div className="mt-3 space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="From" htmlFor="expense-months-from">
                      <select
                        id="expense-months-from"
                        className="input"
                        value={expenseBulk.from}
                        onChange={(e) => {
                          const from = e.target.value;
                          setExpenseBulk((prev) => ({
                            ...prev,
                            from,
                            to: fyMonths.indexOf(prev.to) < fyMonths.indexOf(from) ? from : prev.to,
                          }));
                        }}
                      >
                        {fyMonths.map((m) => (
                          <option key={m} value={m}>
                            {monthName(m)}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="To" htmlFor="expense-months-to">
                      <select
                        id="expense-months-to"
                        className="input"
                        value={expenseBulk.to}
                        onChange={(e) => setExpenseBulk((prev) => ({ ...prev, to: e.target.value }))}
                      >
                        {fyMonths
                          .filter((m) => fyMonths.indexOf(m) >= fyMonths.indexOf(expenseBulk.from))
                          .map((m) => (
                            <option key={m} value={m}>
                              {monthName(m)}
                            </option>
                          ))}
                      </select>
                    </Field>
                  </div>
                  {expenseRows.length > 0 && (
                    <p className="text-sm text-slate-700">
                      {monthName(expenseRows[0].month)}
                      {expenseRows.length > 1 ? ` to ${monthName(expenseRows[expenseRows.length - 1].month)}` : ""}:{" "}
                      <span className="font-medium">
                        {expenseKept.length} entr{expenseKept.length === 1 ? "y" : "ies"}
                      </span>
                      {expenseKept.length < expenseRows.length
                        ? ` (${expenseRows.length - expenseKept.length} left out)`
                        : ""}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="radio"
                        name="expense-dates"
                        checked={!expenseBulk.oneDate}
                        onChange={() => setExpenseBulk((prev) => ({ ...prev, oneDate: false }))}
                      />
                      Paid every month (same day each month)
                    </label>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="radio"
                        name="expense-dates"
                        checked={expenseBulk.oneDate}
                        onChange={() => setExpenseBulk((prev) => ({ ...prev, oneDate: true }))}
                      />
                      Paid together on the date above
                    </label>
                  </div>
                  <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="radio"
                        name="expense-amounts"
                        checked={expenseBulk.sameAmount}
                        onChange={() => setExpenseBulk((prev) => ({ ...prev, sameAmount: true }))}
                      />
                      Same amount every month
                    </label>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="radio"
                        name="expense-amounts"
                        checked={!expenseBulk.sameAmount}
                        onChange={() => setExpenseBulk((prev) => ({ ...prev, sameAmount: false }))}
                      />
                      Different amount each month
                    </label>
                  </div>
                  {expenseRows.length > 0 && (
                    <div className="max-h-80 overflow-auto rounded-lg border border-slate-200">
                      <table className="w-full text-sm">
                        <thead className="sticky top-0 z-10 bg-slate-50 text-left text-xs text-slate-500">
                          <tr>
                            <th className="px-3 py-2 font-medium">Month</th>
                            <th className="px-3 py-2 font-medium">Voucher no.</th>
                            {expenseCheque && <th className="px-3 py-2 font-medium">Cheque no.</th>}
                            <th className="px-3 py-2 text-right font-medium">{expenseWithTds ? "Bill (₹)" : "Amount (₹)"}</th>
                            {expenseWithTds && <th className="px-3 py-2 text-right font-medium">TDS (₹)</th>}
                            {expenseWithTds && <th className="px-3 py-2 text-right font-medium">Paid</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {expenseRows.map((r) => {
                            const line = expenseLine(r);
                            const advice = expenseTdsPlan[r.key]?.advice;
                            return (
                              <tr key={r.key} className={`align-top ${r.skipped ? "bg-slate-50 text-slate-400" : ""}`}>
                                <td className="px-3 py-2">
                                  <div className={`font-medium ${r.skipped ? "text-slate-500 line-through" : "text-slate-900"}`}>
                                    {monthName(r.month)}
                                  </div>
                                  <div className="tabular text-xs text-slate-500">{r.date}</div>
                                  {expenseIssues[r.key] && (
                                    <div className="mt-1 text-xs text-red-700">{expenseIssues[r.key]}</div>
                                  )}
                                  {expenseRepeats[r.key] && (
                                    <div className="mt-1 text-xs text-amber-700">{expenseRepeats[r.key]}</div>
                                  )}
                                  {(expenseRepeats[r.key] || r.skipped) && (
                                    <label className="mt-1 flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                                      <input
                                        type="checkbox"
                                        checked={r.skipped}
                                        onChange={(e) => editExpenseMonth(r.key, { skip: e.target.checked })}
                                      />
                                      Leave out
                                    </label>
                                  )}
                                </td>
                                <td className="px-3 py-2">
                                  <input
                                    type="text"
                                    className="input w-28"
                                    aria-label={`Voucher no. for ${monthName(r.month)}`}
                                    disabled={r.skipped}
                                    value={r.receiptNumber}
                                    onChange={(e) => editExpenseMonth(r.key, { receiptNumber: e.target.value })}
                                  />
                                </td>
                                {expenseCheque && (
                                  <td className="px-3 py-2">
                                    <input
                                      type="text"
                                      className="input w-28"
                                      aria-label={`Cheque no. for ${monthName(r.month)}`}
                                      disabled={r.skipped}
                                      value={r.chequeNumber}
                                      onChange={(e) => editExpenseMonth(r.key, { chequeNumber: e.target.value })}
                                    />
                                  </td>
                                )}
                                <td className="px-3 py-2 text-right">
                                  {expenseBulk.sameAmount || r.skipped ? (
                                    <span className="tabular">{line.bill > 0 && !r.skipped ? formatMoney(line.bill) : "–"}</span>
                                  ) : (
                                    <input
                                      type="number"
                                      inputMode="decimal"
                                      step="0.01"
                                      className="input w-32 text-right"
                                      aria-label={`${expenseWithTds ? "Bill" : "Amount"} for ${monthName(r.month)}`}
                                      disabled={r.skipped}
                                      value={r.amount}
                                      onChange={(e) => editExpenseMonth(r.key, { amount: e.target.value })}
                                    />
                                  )}
                                </td>
                                {expenseWithTds && (
                                  <td className="px-3 py-2 text-right">
                                    {r.skipped ? (
                                      "–"
                                    ) : (
                                      <input
                                        type="number"
                                        inputMode="decimal"
                                        min="0"
                                        step="1"
                                        className="input w-24 text-right"
                                        aria-label={`TDS for ${monthName(r.month)}`}
                                        title={advice?.reason}
                                        value={expenseBulk.edits[r.key]?.tds ?? String(line.tds)}
                                        onChange={(e) => editExpenseMonth(r.key, { tds: e.target.value })}
                                      />
                                    )}
                                  </td>
                                )}
                                {expenseWithTds && (
                                  <td className="tabular px-3 py-2 text-right">
                                    {line.bill > 0 && !r.skipped ? formatMoney(line.paid) : "–"}
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot>
                          <tr className="border-t border-slate-200 font-semibold">
                            <td className="px-3 py-2" colSpan={expenseCheque ? 3 : 2}>
                              Total of {expenseKept.length} month{expenseKept.length === 1 ? "" : "s"}
                            </td>
                            <td className="tabular px-3 py-2 text-right">{formatMoney(expenseTotals.bill)}</td>
                            {expenseWithTds && (
                              <td className="tabular px-3 py-2 text-right">{formatMoney(expenseTotals.tds)}</td>
                            )}
                            {expenseWithTds && (
                              <td className="tabular px-3 py-2 text-right">{formatMoney(expenseTotals.paid)}</td>
                            )}
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  )}
                  <p className="text-xs text-slate-500">
                    Each month gets its own entry,{" "}
                    {expenseBulk.oneDate
                      ? "all dated the date above, with the month each is for in its notes"
                      : "dated the same day of that month as the date above"}
                    {expenseForm.receiptNumber.trim() ? ", and voucher numbers following on from the first" : ""}.
                    Change any of them in the table.
                    {expenseWithTds
                      ? " TDS starts in the month the year's payments to this payee cross the limit, and covers the earlier months then."
                      : ""}
                  </p>
                </div>
              )}
            </fieldset>
          )}

          <div className={footerClass}>
            <button type="button" onClick={closeExpense} className="btn btn-secondary">
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="btn btn-primary"
            >
              {submitting
                ? "Saving…"
                : expenseBulk.months
                  ? `Next: check ${expenseKept.length} month${expenseKept.length === 1 ? "" : "s"}`
                  : "Add expense"}
            </button>
          </div>
        </form>
        )}
      </Modal>

      {/* Edit entry */}
      <Modal
        isOpen={isEditModalOpen}
        onClose={closeEdit}
        title={
          editForm.transactionType === "income" ? "Edit income" : "Edit expense"
        }
      >
        <form onSubmit={handleUpdateTransaction} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Date" required>
              <DatePicker
                required
                value={editForm.date}
                onChange={(ddmmyyyy) =>
                  setEditForm({ ...editForm, date: ddmmyyyy })
                }
              />
            </Field>
            <Field
              label="Receipt no."
              htmlFor="edit-receipt"
              error={
                editReceiptTaken
                  ? `Receipt no. ${editForm.receiptNumber.trim()} is already used this year.`
                  : undefined
              }
            >
              <input
                id="edit-receipt"
                type="text"
                value={editForm.receiptNumber}
                onChange={(e) =>
                  setEditForm({ ...editForm, receiptNumber: e.target.value })
                }
                className="input"
              />
            </Field>
          </div>

          {editForm.transactionType === "income" && (
            <Field
              label="Income head"
              required
              hint={editForm.incomeType === "Contra" ? contraHint : undefined}
            >
              <SearchableSelect
                value={editForm.incomeType}
                onChange={(value) =>
                  setEditForm({
                    ...editForm,
                    incomeType: value,
                  })
                }
                options={incomeTypeOptions.filter((o) => o.value !== FD_RENEWAL_HEAD || editForm.incomeType === FD_RENEWAL_HEAD)}
                placeholder="Select income head"
                searchPlaceholder="Search income heads..."
                emptyText="No income heads found"
              />
            </Field>
          )}
          {editForm.transactionType === "income" && editAsksDuesOf && duesOfField(editDuesOf, setEditDuesOf)}

          {editForm.transactionType === "expense" && (
            <Field
              label="Expense head"
              required
              hint={editForm.expenseType === "Contra" ? contraHint : undefined}
            >
              <SearchableSelect
                value={editForm.expenseType}
                onChange={(value) =>
                  setEditForm({ ...editForm, expenseType: value })
                }
                options={expenseHeadOptions(true)}
                placeholder="Select expense head"
                searchPlaceholder="Search expense heads..."
                emptyText="Not in the list. Bad debts and other provisions are entered in Adjustments."
              />
            </Field>
          )}

          {editForm.transactionType === "expense" &&
            editForm.expenseType !== "TDS Paid" &&
            editForm.expenseType !== "Contra" && (
              <TdsFields
                idPrefix="edit"
                vendors={vendors}
                value={editTds}
                onChange={setEditTds}
                onAmount={(amount) => setEditForm({ ...editForm, amount })}
                date={parseDDMMYYYY(editForm.date)}
                entries={transactions}
                yearStart={getFinancialYearRange(year?.year)?.start ?? 0}
                excludeId={editingTransaction?.id}
                vendorsHref={`/society/${societyId}/year/${yearId}/vendors`}
              />
            )}

          {editForm.transactionType === "income" && (
            <>
              <Field
                label="Paid by (member)"
                required={editMemberRequired}
                hint={
                  editMemberRequired ? undefined : "Optional for this head."
                }
              >
                <SearchableSelect
                  value={editForm.memberId}
                  onChange={(value) => {
                    const selectedMember = members.find(
                      (member) => member.id === value,
                    );
                    setEditForm({
                      ...editForm,
                      memberId: value,
                      memberName: selectedMember?.name || editForm.memberName,
                    });
                  }}
                  options={memberOptions}
                  placeholder="Select a member"
                  searchPlaceholder="Search members..."
                  emptyText="No members found"
                />
              </Field>
              {editMemberHint && <Alert tone="warning">{editMemberHint}</Alert>}
            </>
          )}

          {editForm.transactionType === "income" ? (
            <Field
              label="Name shown on the entry"
              htmlFor="edit-name"
              hint="Filled in from the member you pick. Change it only if needed."
            >
              <input
                id="edit-name"
                type="text"
                value={editForm.memberName}
                onChange={(e) =>
                  setEditForm({ ...editForm, memberName: e.target.value })
                }
                className="input"
              />
            </Field>
          ) : (
            <Field label="Notes" htmlFor="edit-notes">
              <input
                id="edit-notes"
                type="text"
                value={editForm.reason}
                onChange={(e) =>
                  setEditForm({ ...editForm, reason: e.target.value })
                }
                className="input"
              />
            </Field>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Payment method" required>
              <SearchableSelect
                value={editForm.paymentMethod}
                onChange={(value) =>
                  setEditForm({ ...editForm, paymentMethod: value })
                }
                options={paymentMethodOptions}
                placeholder="Select payment method"
                searchPlaceholder="Search payment methods..."
                emptyText="No payment methods found"
              />
            </Field>
            {asksBank(editForm.paymentMethod) && (
              <BankField
                label={bankFieldLabel(editForm)}
                banks={banks}
                value={editForm.bankId}
                onChange={(bankId) => setEditForm({ ...editForm, bankId })}
              />
            )}
            {editForm.paymentMethod === "cheque" && (
              <Field label="Cheque no." htmlFor="edit-cheque" required>
                <input
                  id="edit-cheque"
                  type="text"
                  required
                  value={editForm.chequeNumber}
                  onChange={(e) =>
                    setEditForm({
                      ...editForm,
                      chequeNumber: e.target.value,
                    })
                  }
                  className="input"
                />
              </Field>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Amount (₹)" htmlFor="edit-amount" required>
              <input
                id="edit-amount"
                type="number"
                inputMode="decimal"
                required
                step="0.01"
                value={editForm.amount}
                onChange={(e) =>
                  setEditForm({ ...editForm, amount: e.target.value })
                }
                className="input"
              />
            </Field>
          </div>

          <div className={footerClass}>
            <button
              type="button"
              onClick={closeEdit}
              disabled={submitting}
              className="btn btn-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="btn btn-primary"
            >
              {submitting ? "Saving…" : "Save changes"}
            </button>
          </div>
        </form>
      </Modal>

      {/* Cancel receipt */}
      <Modal
        isOpen={cancelling !== null}
        onClose={() => setCancelling(null)}
        title={`Cancel receipt ${cancelling?.receiptNumber || ""}?`}
        description="The receipt keeps its number (so the series has no gap) but no longer counts in cash, the member's dues or reports. It shows as cancelled everywhere and can be restored."
      >
        <form onSubmit={confirmCancel} className="space-y-4">
          {cancelling && (
            <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
              {describeEntry(cancelling)} · {formatDate(cancelling.date)}
            </p>
          )}
          <Field label="Reason" htmlFor="cancel-reason" required error={actionError || undefined}>
            <input
              id="cancel-reason"
              className="input"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="e.g. Wrong amount written, re-issued as receipt 125"
              maxLength={200}
            />
          </Field>
          <p className="text-xs text-slate-500">
            Entered by mistake (e.g. the same receipt entered twice)?{" "}
            <button
              type="button"
              className="link"
              onClick={() => {
                const id = cancelling?.id;
                setCancelling(null);
                if (id) handleDeleteTransaction(id);
              }}
            >
              Delete the entry instead
            </button>
            .
          </p>
          <div className={footerClass}>
            <button type="button" className="btn btn-secondary" onClick={() => setCancelling(null)}>
              Keep receipt
            </button>
            <button type="submit" className="btn btn-danger" disabled={submitting}>
              {submitting ? "Cancelling…" : "Cancel receipt"}
            </button>
          </div>
        </form>
      </Modal>

      {/* Cheque bounced */}
      <Modal
        isOpen={bouncing !== null}
        onClose={() => setBouncing(null)}
        title="Cheque returned unpaid"
        description="Adds a reversal on the date the bank returned the cheque, so the amount is due again from the member (and interest, if set, runs as if it was never paid). The receipt stays, marked bounced."
      >
        <form onSubmit={confirmBounce} className="space-y-4">
          {bouncing && (
            <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
              {describe(bouncing)}
              {bouncing.chequeNumber ? ` · Cheque ${bouncing.chequeNumber}` : ""} · received{" "}
              {formatDate(bouncing.date)}
            </p>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Returned on" required>
              <DatePicker
                required
                value={bounceForm.date}
                onChange={(v) => setBounceForm({ ...bounceForm, date: v })}
              />
            </Field>
            <Field
              label="Bank charges (₹)"
              htmlFor="bounce-charges"
              hint={`Optional. Recorded as a Bank Charges expense paid from ${
                (bouncing && bankNameOf(bouncing)) || "the bank"
              }.`}
            >
              <input
                id="bounce-charges"
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                className="input"
                value={bounceForm.charges}
                onChange={(e) => setBounceForm({ ...bounceForm, charges: e.target.value })}
              />
            </Field>
          </div>
          {actionError && <Alert tone="danger">{actionError}</Alert>}
          <div className={footerClass}>
            <button type="button" className="btn btn-secondary" onClick={() => setBouncing(null)}>
              Back
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? "Saving…" : "Record bounced cheque"}
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete entry */}
      <Modal
        isOpen={isDeleteConfirmOpen}
        onClose={closeDelete}
        title="Delete this entry?"
      >
        <div className="space-y-4">
          {deletingTransaction && (
            <div className="card-muted px-4 py-3 text-sm">
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
                <dt className="text-slate-500">Date</dt>
                <dd className="font-medium text-slate-900">
                  {formatDate(deletingTransaction.date)}
                </dd>
                <dt className="text-slate-500">
                  {deletingTransaction.transactionType === "income"
                    ? "Paid by"
                    : "Details"}
                </dt>
                <dd className="font-medium text-slate-900">
                  {entryTitle(deletingTransaction)}
                </dd>
                <dt className="text-slate-500">Amount</dt>
                <dd>
                  <EntryAmount t={deletingTransaction} />
                </dd>
              </dl>
            </div>
          )}
          <p className="text-sm text-slate-600">
            This {deleteKind} entry will be removed and will no longer count
            in the cashbook or ledger. This can&apos;t be undone.
          </p>
          {deletingDeposit && (
            <Alert tone="info">
              The fixed deposit entered with it
              {deletingDeposit.number ? `, receipt no. ${deletingDeposit.number},` : ""} is taken out of the F.D. register too.
            </Alert>
          )}
          <div className={footerClass}>
            <button
              type="button"
              onClick={closeDelete}
              disabled={submitting}
              className="btn btn-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={confirmDeleteTransaction}
              disabled={submitting}
              className="btn btn-danger"
            >
              <Icon name="trash" />
              {submitting ? "Deleting…" : "Delete entry"}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
