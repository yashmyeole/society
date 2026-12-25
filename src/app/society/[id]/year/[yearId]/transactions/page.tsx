"use client";

import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ref, get } from "firebase/database";
import { db } from "@/lib/firebase";
import { membersOfYear } from "@/lib/lockedMembers";
import { useAuth } from "@/context/AuthContext";
import { useYearAccess } from "@/context/SocietyAccess";
import { loadSocietyRecords, loadYearTransactions } from "@/lib/access";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { type StoredEntry, activeEntries, describeEntry, enteredBefore, isNumberedReceipt, isNumberedVoucher, linkedSide, moneyInAndOut, onSameCheque, otherSideOf, paidFor, returnedTogether } from "@/lib/entries";
import { type TypedDetails, NO_DETAILS, cashPaymentHint, detailsOf, drawnOnToSave, entryProblem, expenseDetails, hasPayer, hasReference, referenceToSave, tdsProblem } from "@/lib/entryDetails";
import {
  type AccountsResult,
  type ChartConfig,
  type FixedDeposit,
  type Journal,
  type OpeningBalanceItem,
  FD_HEADS,
  chartOfYear,
  fdsHeldOn,
  fixedDeposits,
  unpaidOfLastYear,
} from "@/lib/accounts";
import { returnedLater, yearsWithReturns } from "@/lib/brs";
import { type BankAccount, MAIN_BANK, bankAccounts, bankAccountsOf, bankIdOf } from "@/lib/banks";
import { isBankMethod } from "@/lib/cash";
import { accountsOfRecords, ownExpenseNames, unpaidElsewhere } from "@/lib/expenseNames";
import { type LastYearFigures, lastYearExpenditure, lastYearIncome } from "@/lib/finalStatements";
import { type EntryKind, type HeadPlace, OF_THE_YEAR, givesReceipt, newHeadRecords, ownIncomeNames, sameHead, usualHead } from "@/lib/ownHeads";
import { ADVANCE_REFUND_EXPENSE_TYPE, type MemberDuesRecord, findPreviousYear, getFinancialYearRange, normaliseDemands } from "@/lib/memberDues";
import { duesName, headsOfOpeningDues } from "@/lib/duesKinds";
import { Modal } from "@/components/Modal";
import { DatePicker } from "@/components/DatePicker";
import { SavedNote } from "@/components/SavedNote";
import { BLANK_DEPOSIT, DepositFields } from "@/components/DepositFields";
import { FdRenewalForm } from "@/components/FdRenewalForm";
import { HeadField } from "@/components/HeadField";
import { SearchableSelect } from "@/components/SearchableSelect";
import { TdsFields, type TdsValue, paidFromBill } from "@/components/TdsFields";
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
  FD_INTEREST_OLD_HEAD,
  FD_RENEWAL_HEAD,
  PREVIOUS_DUES_HEAD,
  expenseTypeOptions,
  incomeTypeOptions,
} from "@/lib/transactionHeads";
import { changedPaths } from "@/lib/updatePaths";
import { duesInOneAmount } from "@/lib/membersContribution";
import { countedInterest, depositName, depositsOfYear } from "@/lib/fdInterest";
import { type NewDeposit, newDepositProblem, newDepositRecord } from "@/lib/newDeposit";
import { previousDuesHint } from "@/lib/previousDues";
import { accountsOfYear, statementsOfYear } from "@/lib/yearBooks";
import { type YearBeside, isReceiptNumberUsed, isVoucherNumberUsed, lastNumberGiven, yearMonths, yearsOfSameBooks } from "@/lib/reports";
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
  /** See entryDetails.ts. */
  paymentRef?: string | null;
  drawnOn?: string | null;
  payee?: string | null;
  billNo?: string | null;
  billDate?: number | null;
  bounceGroup?: string | null;
  createdAt: number;
  /** Cancelled receipts keep their number but count for nothing. */
  cancelled?: { at: number; reason?: string; by?: string; byEmail?: string } | null;
  /** Set on a cheque receipt that came back unpaid. */
  bounced?: { on: number; reversalId: string; chargesId?: string | null } | null;
  /** Set on the reversal that a bounced cheque created. */
  bounceOf?: string | null;
  /** On the return of an earlier year's cheque: the bank's charges entered with it. */
  returnChargesId?: string | null;
  vendorId?: string | null;
  /** Last year's dues received: which of them (see previousDues.ts). */
  duesOf?: string | null;
  /** Interest the bank paid out: of which fixed deposit, when it was said. */
  interestOfFdId?: string | null;
  /** Entered when a fixed deposit ended (fdClosing.ts): which. */
  endedFdId?: string | null;
  /** Contra: the entry of the other side, when both were saved together. */
  contraWith?: string | null;
  /** Money put into a fixed deposit: the deposit in the F.D. register that was added with it. */
  fdId?: string | null;
  /** TDS held back from the bill (the amount is what was paid). */
  tdsAmount?: number | null;
  tdsSection?: string | null;
  /** GST the bill shows separately: no TDS on it. */
  gstAmount?: number | null;
}

interface FinancialYear {
  year: string;
  lock?: unknown;
  chartSnapshot?: ChartConfig | null;
  openingBalances?: Record<string, OpeningBalanceItem>;
  journals?: Record<string, Omit<Journal, "id">>;
  lastYearFigures?: LastYearFigures | null;
  memberDues?: Record<string, MemberDuesRecord> | null;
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

const formatMemberLabel = (member: Member) => formatMemberOptionLabel(member);

type View = "all" | "income" | "expense";

const viewOptions: Array<{ value: View; label: string }> = [
  { value: "all", label: "All" },
  { value: "income", label: "Income" },
  { value: "expense", label: "Expenses" },
];

/** Contra: money that only moves. An expense entry writes both sides at once, except for several months. */
const CONTRA_HINTS = {
  out: "Money moved between cash and bank, or between two bank accounts. It is neither an expense nor income: below, say where it came from and where it went.",
  in: "Money moved between cash and bank has two sides. “Contra” in Add expense enters both at once. Here you enter only the side where it came in.",
  months: "Money moved between cash and bank. For several months only the side where it went out is entered here; enter the other side in Add income, also under “Contra”.",
};

/** Heads for which the form asks for a member (see handleAddIncome). */
const MEMBER_HEADS = ["Member Contribution A/C", "Transfer Fee", "Shares Fee", "Advance A/C"];
/** Whether something was typed in a form; what was only chosen from a list is quickly chosen again. */
const typedIn = (form: Record<string, unknown>, fields: string[]) => fields.some((f) => !!String(form[f] ?? "").trim());

/** Payments without a bill of a supplier. */
/** Paid to a vendor or a person: TDS may be held back from it. */
const takesTds = (head: string) => head !== "TDS Paid" && head !== "Contra" && head !== ADVANCE_REFUND_EXPENSE_TYPE;
const NO_BILL = ["Contra", "TDS Paid", FD_HEADS.placed, ADVANCE_REFUND_EXPENSE_TYPE];

const BLANK_INCOME = {
  date: "",
  receiptNumber: "",
  incomeType: "Member Contribution A/C",
  memberId: "",
  /** Who paid, when it isn't a member. */
  payer: "",
  type: "credit",
  paymentMethod: "cash",
  bankId: "",
  chequeNumber: "",
  drawnOn: "",
  paymentRef: "",
  amount: "",
  notes: "",
};
/** Nothing chosen beforehand: a box that is overlooked would book the wrong head, or cash for a cheque. */
const BLANK_EXPENSE = {
  date: "",
  receiptNumber: "",
  expenseType: "",
  /** Advance Return: the member it is paid back to. */
  memberId: "",
  reason: "",
  amount: "",
  paymentMethod: "",
  bankId: "",
  chequeNumber: "",
};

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
    : paidFor(t) || t.expenseType || "Expense";

/** "Voucher 12" for a payment, "Receipt 12" for money received. */
const numberLabel = (t: Transaction) => `${t.transactionType === "expense" ? "Voucher" : "Receipt"} ${t.receiptNumber}`;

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

/** Money received by cheque, which the bank can return later, also in the next year. */
const isChequeReceipt = (t: Transaction) => t.transactionType === "income" && t.type !== "debit" && t.paymentMethod === "cheque";

/** Under a number box: the last number, and a button for the next one. */
function LastNumberHint({
  info,
  value,
  onUse,
}: {
  /** `year`: the number is one of that other year. */
  info: { last: string; next: string; year?: string };
  value: string;
  onUse: (next: string) => void;
}) {
  return (
    <span>
      Last no. {info.year ? `in ${info.year}` : "this year"}: <span className="font-medium text-slate-700">{info.last}</span>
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
  const [previous, setPrevious] = useState<{ label: string; accounts: AccountsResult; years?: Array<Pick<YearData, "year" | "journals" | "openingBalances">> } | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [isIncomeModalOpen, setIsIncomeModalOpen] = useState(false);
  const [isExpenseModalOpen, setIsExpenseModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [incomeForm, setIncomeForm] = useState(BLANK_INCOME);
  // Add income in bulk: several months and/or several members, one entry each.
  const blankBulk = {
    months: false,
    from: "",
    to: "",
    members: false,
    memberIds: [] as string[],
    /** One payment for all the months, on the date above. */
    oneDate: false,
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
  const [expenseForm, setExpenseForm] = useState(BLANK_EXPENSE);
  /** Who was paid, the bill and the reference number: of the expense being added, and of the entry being edited. */
  const [details, setDetails] = useState<TypedDetails>(NO_DETAILS);
  const [editDetails, setEditDetails] = useState<TypedDetails>(NO_DETAILS);
  /** Where a new head goes (ownHeads.ts), in each of the forms. */
  const [incomePlace, setIncomePlace] = useState<HeadPlace>(OF_THE_YEAR);
  const [expensePlace, setExpensePlace] = useState<HeadPlace>(OF_THE_YEAR);
  const [editPlace, setEditPlace] = useState<HeadPlace>(OF_THE_YEAR);
  /** The Edit form as it was opened, to see whether anything was changed. */
  const [editStart, setEditStart] = useState("");
  /** A transfer that turns out to be something else: its other side goes too. */
  const [dropOther, setDropOther] = useState(true);
  /** What was saved last, and how to go on with one more like it. */
  const [saved, setSaved] = useState<{ text: string; again?: () => void } | null>(null);
  /** Previous Year Member Dues: which of last year's dues, in the add and in the edit form. */
  const [duesOf, setDuesOf] = useState("");
  const [editDuesOf, setEditDuesOf] = useState("");
  /** F.D. interest: of which deposit, in the add and in the edit form. */
  const [interestOf, setInterestOf] = useState("");
  const [editInterestOf, setEditInterestOf] = useState("");
  /** Fixed Deposit: the receipt. */
  const [deposit, setDeposit] = useState(BLANK_DEPOSIT);
  /** Contra: where the money went, "cash" or a bank account. */
  const [movedInto, setMovedInto] = useState("");
  const { user } = useAuth();
  const { ownerId, canEdit, canEditSociety } = useYearAccess();
  /** What was just saved without a line in this list: a renewed deposit. */
  const [renewed, setRenewed] = useState<number | null>(null);
  /** Opening balances kept by name (older years). */
  const [legacyOpening, setLegacyOpening] = useState<Record<string, number>>({});
  const [cancelling, setCancelling] = useState<Transaction | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [bouncing, setBouncing] = useState<Transaction | null>(null);
  const [bounceForm, setBounceForm] = useState({ date: "", charges: "", others: true });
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
  const [search, setSearch] = useState("");
  const deepLinkHandled = useRef(false);

  // Edit/Delete Transaction State
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  /** Undoing a returned cheque: its bank charges go too. */
  const [deleteCharges, setDeleteCharges] = useState(true);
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

  // A cheque of a year that is over can have come back in a later one: its return is entered there.
  const [laterEntries, setLaterEntries] = useState<Transaction[]>([]);
  const yearOver = !!year && Date.now() >= (getFinancialYearRange(year.year)?.end ?? Infinity);
  const loadLater = async (): Promise<Transaction[]> => {
    if (!yearOver || !ownerId) return [];
    const years = (await loadSocietyRecords<{ year?: string }>("financialYears", societyId, ownerId)).map((y) => ({ ...y, year: y.year || "" }));
    const later = yearsWithReturns(transactions, years, year?.year);
    return later.length ? loadYearTransactions<Omit<Transaction, "id">>(later.map((y) => y.id), ownerId) : [];
  };
  const returnedElsewhere = useMemo(() => returnedLater(transactions, laterEntries), [transactions, laterEntries]);
  // Read after the page itself, once.
  const asksLater = yearOver && transactions.some((t) => t.paymentMethod === "cheque");
  useEffect(() => {
    if (!asksLater) return;
    let dropped = false;
    loadLater()
      .then((entries) => !dropped && setLaterEntries(entries))
      // Asked again before a return or a cancellation is saved.
      .catch((error) => console.error("Error reading the cheques returned later:", error));
    return () => {
      dropped = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asksLater, ownerId, societyId, yearId]);
  /** Why these can't be taken back or cancelled here: read anew, as it may have been entered since the page was opened. */
  const returnedSince = async (list: Transaction[]): Promise<string> => {
    const later = await loadLater();
    setLaterEntries(later);
    const returns = returnedLater(transactions, later);
    const found = list.find((t) => returns.has(t.id));
    const back = found && returns.get(found.id);
    return back
      ? `The bank returned the cheque of ${numberLabel(found)} on ${formatDate(back.on)}: that is entered in FY ${back.label}, and the amount is taken back there. If it is wrong, delete the return in that year first.`
      : "";
  };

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
    if (add === "income" && head) setIncomeForm((form) => ({ ...form, incomeType: head }));
    window.history.replaceState(null, "", window.location.pathname);
    if (add === "income") setIsIncomeModalOpen(true);
    else setIsExpenseModalOpen(true);
  }, [loading, canEdit]);

  // Last year's income and expense names, for the forms. Read after the page itself.
  const needsPrevious = !!year && canEdit && !Object.keys(year.lastYearFigures || {}).length;
  useEffect(() => {
    if (!needsPrevious || !ownerId) return;
    let cancelled = false;
    (async () => {
      try {
        const years = (await loadSocietyRecords<Partial<YearData>>("financialYears", societyId, ownerId)).map(
          (y) => ({ ...y, year: y.year || "" }),
        );
        const current = years.find((y) => y.id === yearId);
        const before = current && findPreviousYear(years, current);
        const records = before ? await loadYearRecords(societyId, before.id, ownerId) : null;
        const accounts = records && accountsOfRecords(records);
        if (!cancelled) setPrevious(before && accounts ? { label: before.year, accounts, years } : null);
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
      const membersData: Member[] = membersOfYear(yearSnapshot.val() as FinancialYear | null, memberRecords).map((value) => ({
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

  const yearBanks = bankAccountsOf(chartOfYear(year, society?.accounts), transactions);
  /** Name of an entry's bank account; "" for cash, or when there is only one account. */
  const bankNameOf = (t: { paymentMethod?: string; bankId?: string | null }) =>
    (yearBanks.length > 1 && yearBanks.find((b) => b.id === bankIdOf(t))?.name) || "";
  /** One side of a transfer: "₹500.00 into cash". */
  const whereMoved = (t: Transaction) =>
    `${formatMoney(t.amount)} ${t.transactionType === "income" ? "into" : "out of"} ${t.paymentMethod === "cash" ? "cash" : bankNameOf(t) || "the bank"}`;
  /** The entry in one line, with its bank account. */
  const describe = (t: Partial<Transaction>) => [describeEntry(t), bankNameOf(t)].filter(Boolean).join(" – ");
  /** Says that it was saved, and shows the month it is in: the list has one month at a time. */
  const noteSaved = (records: Array<Partial<Transaction>>, again?: () => void, text = "") => {
    const [first] = records;
    const total = records.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
    setSaved({
      text: text
        ? `Saved: ${text}, ${formatDate(first.date as number)}`
        : records.length === 1
          ? `Saved: ${describe(first)}, ${formatDate(first.date as number)}`
          : `Saved: ${records.length} entries, ${formatMoney(total)} in all`,
      again,
    });
    setSearch("");
    setView((now) => (now === "all" || now === first.transactionType ? now : "all"));
    setSelectedMonth((now) => (now === "all" || records.some((r) => monthKey(r.date as number) === now) ? now : monthKey(first.date as number)));
  };
  /** Asks when an entry looks like one that is in the books already. */
  const isMeant = (record: Partial<Transaction>) => {
    if ((record.date as number) > Date.now() && !window.confirm(`${formatDate(record.date as number)} is still to come. Enter money on the day it is received or paid.\n\nOK saves it all the same.`)) {
      return false;
    }
    const twin = enteredBefore(record as Omit<StoredEntry, "id">, transactions);
    if (twin) {
      return window.confirm(`This is already entered: ${describe(twin)}, ${formatDate(twin.date)}.\n\nIs it another one of the same amount? OK saves it.`);
    }
    const number = (record.receiptNumber || "").trim();
    const income = record.transactionType === "income";
    if (!number || (income && record.type === "debit")) return true;
    const used = usedIn(income ? "income" : "expense", number);
    if (!used) return true;
    return window.confirm(
      `${income ? "Receipt" : "Voucher"} no. ${number} is already used ${used}.\n\nOne ${income ? "receipt" : "voucher"} can cover two heads. If this belongs to it, OK saves it; otherwise press Cancel and correct the number.`,
    );
  };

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
  /** What members are billed for, and the head it is received under. */
  const charges = useMemo(() => normaliseDemands(year as unknown as YearData).map((h) => ({ name: h.name, incomeHead: h.incomeHead })), [year]);
  const ownIncome = useMemo(
    () =>
      year
        ? ownIncomeNames({
            chart: chartOfYear(year, society?.accounts),
            lastYear: lastYearIncome({ year, previous }),
            used: transactions.filter((t) => t.transactionType === "income").map((t) => t.incomeType || ""),
            charges,
          })
        : [],
    [year, society, previous, transactions, charges],
  );
  /** The head F.D. interest had before there were two for it: only where the books have it already. */
  const oldFdHead = useMemo(
    () =>
      transactions.some((t) => t.incomeType === FD_INTEREST_OLD_HEAD) ||
      (!!year && lastYearIncome({ year, previous }).some((l) => sameHead(l.label, FD_INTEREST_OLD_HEAD))),
    [transactions, year, previous],
  );
  /** Members' money first, then the society's own names, then the other usual heads. */
  const incomeHeadOptions = [
    ...incomeTypeOptions.slice(0, 2),
    ...ownIncome.map((name) => ({ value: name, label: name })),
    ...incomeTypeOptions.slice(2).filter((o) => o.value !== FD_INTEREST_OLD_HEAD || oldFdHead),
  ];
  /** Money under these heads goes to a member's account. */
  const headNeedsMember = (incomeType: string) =>
    MEMBER_HEADS.includes(incomeType) || (!usualHead("income", incomeType) && charges.some((c) => c.incomeHead === incomeType));
  /** Whether last year's dues are paid under the chosen head too, also the first time: without the member the money would count as this year's income. */
  const openingHeads = useMemo(
    () => headsOfOpeningDues(Object.values(year?.memberDues || {}), charges, [incomeForm.incomeType, editForm.incomeType]),
    [year, charges, incomeForm.incomeType, editForm.incomeType],
  );
  const lastYearsDuesUnder = (head: string) => {
    const found = headNeedsMember(head) ? undefined : openingHeads.get(head);
    return found ? `${found.members === 1 ? "One member" : `${found.members} members`} started the year owing “${duesName(found.name)}”, which ${found.members === 1 ? "is" : "are"} paid under this head too` : "";
  };
  /** Asks when no member is chosen under such a head. */
  const isNotForDues = (head: string) => {
    const dues = lastYearsDuesUnder(head);
    return !dues || window.confirm(`No member is chosen, so the money counts as income of this year. ${dues}: if it is for them, press Cancel and choose the member.\n\nOK saves it without a member.`);
  };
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
  /** What a head that isn't in the list yet needs saved with its first entry. */
  const newHead = (kind: EntryKind, name: string, place: HeadPlace) => {
    const known = kind === "income" ? incomeHeadOptions : expenseHeadOptions(true);
    if (!name || known.some((o) => sameHead(o.value, name))) return { updates: {}, note: "" };
    const { updates, note } = newHeadRecords(
      kind,
      name,
      canEditSociety ? place : OF_THE_YEAR,
      society?.accounts || {},
      newKey(`societies/${societyId}/accounts/custom`),
    );
    return {
      updates: Object.fromEntries(Object.entries(updates).map(([path, value]) => [`societies/${societyId}/accounts/${path}`, value])),
      note: note && ` – ${note}`,
    };
  };
  const chartNow = chartOfYear(year, society?.accounts);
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
  const membersOn = bulk.members && incomeForm.type === "credit" && hasPayer(incomeForm.incomeType);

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
  /** Renewing a fixed deposit: what the books have as deposits now, so that no interest counts twice. */
  const renews = isIncomeModalOpen && incomeForm.incomeType === FD_RENEWAL_HEAD;
  const inDeposits = useMemo(() => {
    if (!renews || !year) return undefined;
    const entries = activeEntries(transactions);
    const thisYear = { ...(year as unknown as YearData), id: yearId };
    const accounts = accountsOfYear(thisYear, entries, statementsOfYear(thisYear, members, entries, legacyOpening), chartOfYear(year, society?.accounts), Date.now());
    return accounts?.balances.get("investments")?.closing ?? 0;
  }, [renews, year, yearId, members, transactions, legacyOpening, society]);
  /** … and what of it is each deposit's interest, earlier years' entries included. */
  const interestCounted = (range: { start: number; end: number }) =>
    year && inDeposits !== undefined
      ? countedInterest(fixedDeposits(society?.fds), {
          date: Math.min(Date.now(), range.end - 1),
          inBooks: inDeposits,
          year: year as unknown as YearData,
          years: previous?.years,
          chart: chartNow,
        })
      : undefined;
  /** Under the income head: what the money does. */
  const incomeHeadHint = () => {
    if (incomeForm.incomeType === "Contra") return CONTRA_HINTS.in;
    if (incomeForm.incomeType === FD_INTEREST_HEAD) {
      return `Interest the bank paid into the bank account or in cash. If it stayed in the F.D. when that was renewed, choose “${FD_RENEWAL_HEAD}”.`;
    }
    if (incomeForm.incomeType === FD_HEADS.closed) {
      return canEditSociety && fixedDeposits(society?.fds).some((f) => f.status === "active") ? (
        <>
          Is the deposit on{" "}
          <Link className="link" href={`/society/${societyId}/year/${yearId}/funds`}>
            Funds &amp; FDs
          </Link>
          ? Press “Closed” beside it there: the deposit and its interest are then entered together. Here you enter only the money that was put in; its interest goes under “{FD_INTEREST_HEAD}”.
        </>
      ) : (
        `Only the money that was put in. Its interest goes under “${FD_INTEREST_HEAD}”.`
      );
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
  const editingOther = linkedSide(editingTransaction ?? undefined, transactions);
  const editContraHint = editingOther
    ? "Money that only moved. A new date or amount is also saved on its other side."
    : "Money that only moved between cash and bank. Its other side is an entry of its own: change that too.";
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
  /** Interest the bank paid out can name its deposit, for the register of investments. */
  const range = getFinancialYearRange(year?.year);
  const depositChoices = range ? depositsOfYear(fixedDeposits(chartNow?.audited?.fds || society?.fds), range) : [];
  const interestNamesDeposit = (head: string) => depositChoices.length > 0 && [FD_INTEREST_HEAD, FD_INTEREST_OLD_HEAD].includes(head);
  const interestOfField = (value: string, onChange: (id: string) => void) => (
    <Field label="Interest of which F.D.? (optional)" hint="The register of investments then shows it beside that F.D.">
      <SearchableSelect
        value={value}
        onChange={onChange}
        options={[
          { value: "", label: "Not chosen" },
          ...depositChoices.map((f) => ({ value: f.id, label: `${depositName(f) || "F.D. without a number"} – ${formatMoney(f.principal)}` })),
        ]}
        placeholder="Choose the F.D."
        searchPlaceholder="Search F.D.s..."
        emptyText="No F.D. found"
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
    if (!takesTds(head)) return { vendorId: null, tdsAmount: null, tdsSection: null, gstAmount: null };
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
      gstAmount: rule && Number(value.gst) > 0 ? Math.round(Number(value.gst) * 100) / 100 : null,
    };
  };

  const validateIncomeForm = () => {
    const missingFields: string[] = [];

    if (!incomeForm.date) missingFields.push("Date");
    if (needsNumber && !incomeForm.receiptNumber.trim()) missingFields.push("Receipt no.");
    if (!incomeForm.incomeType) missingFields.push("Income head");
    if (incomeAsksDuesOf && !duesOf) missingFields.push("Which dues of last year");
    if (!incomeForm.paymentMethod) missingFields.push("Payment method");
    if (bankMissing(incomeForm)) missingFields.push(bankFieldLabel({ transactionType: "income", type: incomeForm.type }));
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
    // In bulk every line has its own amount, checked with the line.
    const problem = entryProblem({ date: incomeForm.date, amount: bulkOn ? "1" : incomeForm.amount, yearLabel: year?.year });
    if (problem) alert(problem);
    return !problem;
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
    if (!membersOn && incomeForm.type === "credit" && hasPayer(incomeForm.incomeType) && !members.some((m) => m.id === incomeForm.memberId) && !isNotForDues(incomeForm.incomeType)) return;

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
      const ahead = bulkRows.filter((r) => (parseDDMMYYYY(r.date) ?? 0) > Date.now());
      if (
        ahead.length &&
        !window.confirm(
          `${ahead.length === 1 ? "One entry is" : `${ahead.length} entries are`} dated after today (${ahead[0].date}), when the money hasn't come in yet.\n\nIf it was paid in one go, press Cancel and choose “Received together on the date above”. OK goes on.`,
        )
      ) {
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
        // Not from a member: who paid, else what it is for.
        memberName = incomePayerName || incomeForm.incomeType;
        memberId = "";
      }

      const record = {
        date: parsedDate.getTime(),
        receiptNumber: incomeForm.receiptNumber,
        memberName: memberName,
        memberId: memberId,
        incomeType: incomeForm.incomeType,
        ...(incomeAsksDuesOf ? { duesOf } : {}),
        ...(interestOf && interestNamesDeposit(incomeForm.incomeType) ? { interestOfFdId: interestOf } : {}),
        type: incomeForm.type,
        paymentMethod: incomeForm.paymentMethod,
        bankId: bankIdToSave(incomeForm),
        chequeNumber:
          incomeForm.paymentMethod === "cheque" ? incomeForm.chequeNumber : "",
        paymentRef: referenceToSave(incomeForm.paymentRef, incomeForm.paymentMethod),
        drawnOn: drawnOnToSave(incomeForm.drawnOn, incomeForm.paymentMethod),
        amount: parseFloat(incomeForm.amount),
        reason: incomeForm.notes.trim(),
        transactionType: "income",
        societyId,
        yearId,
        userId: ownerId || user.uid,
        createdAt: Date.now(),
      };
      if (!isMeant(record as Partial<Transaction>)) return;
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
                  paymentRef: record.paymentRef,
                  drawnOn: record.drawnOn,
                  towards: record.incomeType,
                }),
              ),
            }
          : null;
      if (mail) {
        Object.assign(record, { receiptSent: { at: Date.now(), via: "email", byEmail: user.email || null } });
      }
      const head = newHead("income", incomeForm.incomeType, incomePlace);
      await saveChanges(
        { [`transactions/${id}`]: record, ...head.updates },
        {
          societyId,
          yearId,
          action: "create",
          entity: "transaction",
          entityId: id,
          summary: `${describe(record as Partial<Transaction>)}${head.note}`,
          after: record,
        },
      );

      closeIncome();
      noteSaved([record as Partial<Transaction>], () => {
        const { date, incomeType, paymentMethod, bankId } = incomeForm;
        setIncomeForm({ ...BLANK_INCOME, date, incomeType, paymentMethod, bankId });
        setIsIncomeModalOpen(true);
      });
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

  /** Contra: both sides are saved together. */
  const movesMoney = expenseForm.expenseType === "Contra" && !expenseBulk.months;
  const intoOptions =
    expenseForm.paymentMethod === "cash"
      ? banks.map((b) => ({ value: b.id, label: b.name }))
      : [
          { value: "cash", label: "Cash in hand" },
          ...banks.filter((b) => b.id !== (bankIdToSave(expenseForm) || (bankMissing(expenseForm) ? "" : MAIN_BANK))).map((b) => ({ value: b.id, label: b.name })),
        ].slice(0, banks.length > 1 ? undefined : 1);
  const into = intoOptions.length === 1 ? intoOptions[0].value : intoOptions.some((o) => o.value === movedInto) ? movedInto : "";

  const validateExpenseForm = () => {
    const missingFields: string[] = [];

    if (!expenseForm.date) missingFields.push("Date");
    if (!expenseForm.expenseType) missingFields.push("Expense head");
    if (!expenseForm.paymentMethod) missingFields.push("Payment method");
    if (bankMissing(expenseForm)) missingFields.push(bankFieldLabel({ transactionType: "expense", type: "debit" }));
    if (!expenseForm.amount) missingFields.push("Amount");
    if (expenseForm.paymentMethod === "cheque" && !expenseForm.chequeNumber && !expenseBulk.months) {
      missingFields.push("Cheque no.");
    }
    if (movesMoney && !into) missingFields.push("Where the money went");

    if (missingFields.length > 0) {
      alert(
        `Please fill in the following required field${
          missingFields.length > 1 ? "s" : ""
        }: ${missingFields.join(", ")}`,
      );
      return false;
    }
    const tdsWrong = expenseBulk.months ? "" : tdsProblem(expenseTds);
    if (tdsWrong) {
      alert(tdsWrong);
      return false;
    }
    if (refunding && !refundMember) {
      alert("Please choose the member the advance is paid back to: it then comes off their account.");
      return false;
    }
    const problem = entryProblem({ date: expenseForm.date, amount: expenseBulk.months ? "1" : expenseForm.amount, yearLabel: year?.year });
    if (problem) alert(problem);
    return !problem;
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
          memberName: member?.name || incomePayerName || incomeForm.incomeType,
          memberId: member ? member.id : "",
          incomeType: incomeForm.incomeType,
          ...(incomeAsksDuesOf ? { duesOf } : {}),
          ...(interestOf && interestNamesDeposit(incomeForm.incomeType) ? { interestOfFdId: interestOf } : {}),
          type: "credit",
          paymentMethod: incomeForm.paymentMethod,
          bankId: bankIdToSave(incomeForm),
          chequeNumber: incomeForm.paymentMethod === "cheque" ? r.chequeNumber.trim() : "",
          // One payment for several months of one payer; several members each paid their own.
          paymentRef: membersOn ? null : referenceToSave(incomeForm.paymentRef, incomeForm.paymentMethod),
          drawnOn: membersOn ? null : drawnOnToSave(incomeForm.drawnOn, incomeForm.paymentMethod),
          amount: rowAmount(r),
          // All on one day: the notes say which month each is for.
          reason: [incomeForm.notes.trim(), monthsOn && bulk.oneDate ? monthName(r.month) : ""].filter(Boolean).join(" – "),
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
                      paymentRef: r.paymentRef,
                      drawnOn: r.drawnOn,
                      towards: `${r.incomeType} – ${monthsOn && bulk.oneDate ? r.reason : monthName(monthKey(r.date))}`,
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
      const newOne = newHead("income", incomeForm.incomeType, incomePlace);
      Object.assign(updates, newOne.updates);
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
        }${newOne.note}`,
        after: {
          receipts: records.map((r) => ({
            receiptNumber: r.receiptNumber,
            member: r.memberName,
            date: formatDate(r.date),
            amount: r.amount,
          })),
        },
      });
      closeIncome();
      noteSaved(records as Array<Partial<Transaction>>);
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
        memberId: refundMember?.id || "",
        ...tdsRecord(expenseTds, expenseForm.expenseType),
        ...expenseRecordDetails(details, expenseForm, expenseTds.vendorId),
        ...(fdId ? { fdId } : {}),
        societyId,
        yearId,
        userId: ownerId || user.uid,
        createdAt: Date.now(),
      };
      if (!isMeant(record as Partial<Transaction>)) return;
      const head = newHead("expense", expenseForm.expenseType, expensePlace);
      // Money that only moved: where it came in is entered with it.
      const otherId = movesMoney ? newKey("transactions") : "";
      const other = movesMoney
        ? { ...otherSideOf(record, into), contraWith: id, societyId, yearId, userId: record.userId, createdAt: record.createdAt }
        : null;
      const transfer = other
        ? `Moved ${formatMoney(record.amount)} from ${record.paymentMethod === "cash" ? "cash" : bankNameOf(record as Partial<Transaction>) || "the bank"} to ${
            into === "cash" ? "cash" : banks.length > 1 ? intoOptions.find((o) => o.value === into)?.label : "the bank"
          }`
        : "";
      await saveChanges(
        {
          [`transactions/${id}`]: other ? { ...record, contraWith: otherId } : record,
          ...(other ? { [`transactions/${otherId}`]: other } : {}),
          ...(typedDeposit ? { [`societies/${societyId}/fds/${fdId}`]: newDepositRecord(typedDeposit) } : {}),
          ...head.updates,
        },
        {
          societyId,
          yearId,
          action: "create",
          entity: "transaction",
          entityId: id,
          summary: transfer
            ? transfer
            : `${describe(record as Partial<Transaction>)}${typedDeposit ? ` – F.D. receipt ${deposit.number.trim() || deposit.bank.trim()}` : ""}${head.note}`,
          after: other ? { entries: [record, other] } : record,
        },
      );

      closeExpense();
      noteSaved([record as Partial<Transaction>, ...(other ? [other as Partial<Transaction>] : [])], () => {
        const { date, expenseType, paymentMethod, bankId } = expenseForm;
        setExpenseForm({ ...BLANK_EXPENSE, date, expenseType, paymentMethod, bankId });
        setIsExpenseModalOpen(true);
      }, transfer);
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
          memberId: refundMember?.id || "",
          ...tdsRecord({ vendorId: expenseTds.vendorId, billAmount: "", tdsAmount: String(line.tds), gst: String(expenseGst) }, head),
          // Each month has a bill of its own.
          ...expenseRecordDetails({ ...details, billNo: "", billDate: "" }, expenseForm, expenseTds.vendorId),
          societyId,
          yearId,
          userId: ownerId || user.uid,
          createdAt: now + i,
        };
      });
      const updates: Record<string, unknown> = {};
      const ids = records.map(() => newKey("transactions"));
      ids.forEach((id, i) => (updates[`transactions/${id}`] = records[i]));
      const newOne = newHead("expense", head, expensePlace);
      Object.assign(updates, newOne.updates);
      const total = records.reduce((sum, r) => sum + r.amount, 0);
      const first = monthName(expenseKept[0].month);
      const last = monthName(expenseKept[expenseKept.length - 1].month);
      await saveChanges(updates, {
        societyId,
        yearId,
        action: "create",
        entity: "transaction",
        entityId: ids[0],
        summary: `Added ${records.length} expenses – ${head}${expensePayee ? ` to ${expensePayee}` : ""}${
          expenseForm.reason.trim() ? ` (${expenseForm.reason.trim()})` : ""
        }, ${first === last ? first : `${first} to ${last}`}: ${formatMoney(total)}${
          bankNameOf(expenseForm) ? ` – ${bankNameOf(expenseForm)}` : ""
        }${newOne.note}`,
        after: {
          expenses: records.map((r) => ({
            date: formatDate(r.date),
            voucher: r.receiptNumber || null,
            amount: r.amount,
            tds: r.tdsAmount,
          })),
        },
      });
      closeExpense();
      noteSaved(records as Array<Partial<Transaction>>);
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

  const wholeYear = moneyInAndOut(transactions);

  const receiptBase = `/society/${societyId}/year/${yearId}/transactions/receipt`;
  const voucherBase = `/society/${societyId}/year/${yearId}/transactions/voucher`;
  // The years beside this one can use the same receipt book: a new year goes on with last year's, and a forgotten entry of a year that is over comes after the next one's.
  const [beside, setBeside] = useState<{ before: YearBeside | null; after: YearBeside | null } | null>(null);
  const asksBeside = !beside && (isIncomeModalOpen || isExpenseModalOpen || !!editingTransaction);
  useEffect(() => {
    if (!asksBeside || !ownerId) return;
    let dropped = false;
    (async () => {
      try {
        const years = (await loadSocietyRecords<{ year?: string; createdAt?: number }>("financialYears", societyId, ownerId)).map(
          (y) => ({ ...y, year: y.year || "" }),
        );
        const current = years.find((y) => y.id === yearId);
        const withEntries = async (y: { id: string; year: string } | null | undefined): Promise<YearBeside | null> =>
          y ? { year: y.year, entries: await loadYearTransactions<Omit<Transaction, "id">>([y.id], ownerId) } : null;
        const [before, after] = await Promise.all([
          withEntries(current && findPreviousYear(years, current)),
          withEntries(yearOver ? years.find((y) => findPreviousYear(years, y)?.id === yearId) : null),
        ]);
        if (!dropped) setBeside({ before, after });
      } catch (error) {
        // Only a help: the number can be typed.
        console.error("Error reading the receipt numbers of the years beside this one:", error);
      }
    })();
    return () => {
      dropped = true;
    };
  }, [asksBeside, ownerId, societyId, yearId, yearOver]);
  /** Their entries whose numbers and this year's are of one book. */
  const sameBook = useMemo(
    () => ({ income: yearsOfSameBooks(transactions, beside || {}, "income"), expense: yearsOfSameBooks(transactions, beside || {}, "expense") }),
    [beside, transactions],
  );
  /** The last receipt and voucher number given, with its year when that isn't this one. */
  const [receiptHint, voucherHint] = useMemo(
    () => [lastNumberGiven(transactions, beside || {}, "income"), lastNumberGiven(transactions, beside || {}, "expense")],
    [transactions, beside],
  );
  const nextReceiptNumber = receiptHint?.next;
  /** Where a receipt or voucher number is used already, in words; "" when it is free. */
  const usedIn = useCallback(
    (kind: "income" | "expense", number: string, exceptId?: string): string => {
      const isUsed = kind === "income" ? isReceiptNumberUsed : isVoucherNumberUsed;
      if (isUsed(transactions, number, exceptId)) return "this year";
      const { before, after } = sameBook[kind];
      const other = [before, after].find((y) => !!y && isUsed(y.entries, number));
      return other ? `in FY ${other.year}` : "";
    },
    [transactions, sameBook],
  );

  // Several months of income: the year's months, one row each, what's wrong.
  const fyMonths = useMemo(() => yearMonths(year?.year).map(monthKey), [year?.year]);
  const monthsOn = bulk.months && incomeForm.type === "credit";
  const bulkOn = monthsOn || membersOn;
  // Several members by cheque: each brings their own cheque.
  const bulkCheque = membersOn && incomeForm.paymentMethod === "cheque";
  /** Who paid, when it isn't a member. */
  const asksPayer = !membersOn && !incomeForm.memberId && !headNeedsMember(incomeForm.incomeType) && hasPayer(incomeForm.incomeType);
  const incomePayerName = asksPayer ? incomeForm.payer.trim() : "";
  const isReceipted = (head: string, place: HeadPlace) => givesReceipt(head, chartNow, canEditSociety ? place : OF_THE_YEAR);
  /** Interest, a deposit that ended, contra: no receipt is given, unless it is a reversal of one. */
  const needsNumber = isReceipted(incomeForm.incomeType, incomePlace) || incomeForm.type === "debit";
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
      oneDate: bulk.oneDate && monthsOn,
      chequeNumber: membersOn ? "" : incomeForm.chequeNumber,
      edits: bulk.edits,
    });
  }, [bulkOn, monthsOn, membersOn, bulk, pickedIds, fyMonths, incomeForm.date, incomeForm.receiptNumber, incomeForm.amount, incomeForm.chequeNumber]);
  const bulkIssues = useMemo(
    () => rowProblems(bulkRows, (n) => usedIn("income", n), { needCheque: bulkCheque, needNumber: needsNumber }),
    [bulkRows, usedIn, bulkCheque, needsNumber],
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
    setInterestOf("");
    setIncomePlace(OF_THE_YEAR);
    setIncomeForm(BLANK_INCOME);
  };

  // Add expense → several months.
  const expenseVendor = vendors.find((v) => v.id === expenseTds.vendorId);
  /** An advance paid back comes off the member's account. */
  const refunding = expenseForm.expenseType === ADVANCE_REFUND_EXPENSE_TYPE;
  const refundMember = refunding ? memberById(expenseForm.memberId) : undefined;
  /** Payee, bill and reference as saved; nobody is paid for moving money between cash and bank. */
  const expenseRecordDetails = (typed: TypedDetails, form: { expenseType: string; paymentMethod: string; memberId: string }, vendorId: string) => {
    const saved = expenseDetails(typed, form.paymentMethod);
    const head = form.expenseType;
    const vendor = head === "TDS Paid" ? undefined : vendors.find((v) => v.id === vendorId);
    const payee = head === "Contra" || head === "TDS Paid" ? null : head === ADVANCE_REFUND_EXPENSE_TYPE ? memberById(form.memberId)?.name || saved.payee : vendor?.name || saved.payee;
    return { ...saved, payee, ...(NO_BILL.includes(head) ? { billNo: null, billDate: null } : {}) };
  };
  const expensePayee = expenseRecordDetails(details, expenseForm, expenseTds.vendorId).payee;
  /** Names typed under "Paid to" this year, to choose again. */
  const payees = useMemo(
    () => Array.from(new Set(transactions.filter((t) => t.transactionType === "expense" && !t.vendorId && !t.memberId).map((t) => (t.payee || "").trim()).filter(Boolean))).sort(),
    [transactions],
  );
  const expenseHeadHasTds = expenseForm.expenseType !== "TDS Paid" && expenseForm.expenseType !== "Contra";
  /** Several months to a vendor whose payments carry TDS: bill, TDS and paid for each month. */
  const expenseWithTds =
    expenseBulk.months && expenseHeadHasTds && !!expenseVendor && expenseVendor.nature !== "none";
  /** The GST in each month's bill, when all months have the same one. */
  const expenseGst = expenseWithTds && expenseBulk.sameAmount ? Number(expenseTds.gst) || 0 : 0;
  /** The amount follows from the bill (TdsFields). */
  const expenseFromBill = !expenseBulk.months && takesTds(expenseForm.expenseType) && paidFromBill(expenseTds, vendors);
  const editFromBill = editForm.transactionType === "expense" && takesTds(editForm.expenseType) && paidFromBill(editTds, vendors);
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
          gst: expenseGst,
          tds: typed === undefined ? undefined : Number(typed) || 0,
        };
      }),
      transactions,
      getFinancialYearRange(year?.year)?.start ?? 0,
    );
  }, [expenseWithTds, expenseVendor, expenseKept, expenseBulk.edits, expenseGst, transactions, year?.year]);
  /** Bill (before TDS), TDS and the amount paid for a month. */
  const expenseLine = (r: EntryRow) => {
    const bill = rowAmount(r);
    const tds = expenseWithTds ? expenseTdsPlan[r.key]?.tds || 0 : 0;
    return { bill, tds, paid: Math.round(((Number.isFinite(bill) ? bill : 0) - tds) * 100) / 100 };
  };
  const expenseIssues = useMemo(() => {
    const problems = rowProblems(expenseRows, (n) => usedIn("expense", n), {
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
  }, [expenseRows, expenseKept, usedIn, expenseCheque, expenseWithTds, expenseTdsPlan]);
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
    // Each month's amount is its bill, before TDS.
    if (Number(expenseTds.billAmount) > 0) setExpenseForm({ ...expenseForm, amount: expenseTds.billAmount });
    setExpenseTds({ ...expenseTds, billAmount: "", tdsAmount: "", byHand: false, said: "" });
  };
  const editExpenseMonth = (key: string, change: EntryEdit) =>
    setExpenseBulk((prev) => ({ ...prev, edits: { ...prev.edits, [key]: { ...prev.edits[key], ...change } } }));
  const closeExpense = () => {
    setIsExpenseModalOpen(false);
    setConfirmingExpense(false);
    setExpenseBulk(blankExpenseBulk);
    setDeposit(BLANK_DEPOSIT);
    setMovedInto("");
    setExpensePlace(OF_THE_YEAR);
    setExpenseForm(BLANK_EXPENSE);
    setDetails(NO_DETAILS);
    setExpenseTds(blankTds);
  };
  const incomeReceiptTaken = incomeForm.type !== "debit" ? usedIn("income", incomeForm.receiptNumber) : "";
  const editNumberTaken =
    editingTransaction && (editingTransaction.transactionType === "expense" || editForm.type !== "debit")
      ? usedIn(editingTransaction.transactionType, editForm.receiptNumber, editingTransaction.id)
      : "";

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
    setEditDetails(detailsOf(transaction));
    setEditPlace(OF_THE_YEAR);
    setDropOther(true);
    setEditDuesOf(transaction.duesOf || "");
    setEditInterestOf(transaction.interestOfFdId || "");
    const tds = Number(transaction.tdsAmount) || 0;
    setEditTds({
      vendorId: transaction.vendorId || "",
      billAmount:
        tds || vendors.some((v) => v.id === transaction.vendorId && v.nature !== "none")
          ? String(Math.round((Number(transaction.amount) + tds) * 100) / 100)
          : "",
      tdsAmount: tds ? String(tds) : "",
      gst: transaction.gstAmount ? String(transaction.gstAmount) : "",
      byHand: true,
    });
    setEditStart("");
    setIsEditModalOpen(true);
  };
  const editNow = JSON.stringify([editForm, editDetails, editTds, editDuesOf, editInterestOf]);
  if (isEditModalOpen && !editStart) setEditStart(editNow);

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
    const problem = entryProblem({ date: editForm.date, amount: editForm.amount, yearLabel: year?.year });
    if (problem) {
      alert(problem);
      return;
    }
    const tdsWrong = editForm.transactionType === "expense" ? tdsProblem(editTds) : "";
    if (tdsWrong) {
      alert(tdsWrong);
      return;
    }
    if (editForm.transactionType === "expense" && editForm.expenseType === ADVANCE_REFUND_EXPENSE_TYPE && !memberById(editForm.memberId)) {
      alert("Please choose the member the advance is paid back to: it then comes off their account.");
      return;
    }
    if (
      editForm.transactionType === "income" &&
      headNeedsMember(editForm.incomeType) &&
      !memberById(editForm.memberId) &&
      !window.confirm(`No member is chosen, so the money isn't in anybody's account. ${editForm.incomeType} needs a member.\n\nOK saves it all the same.`)
    ) {
      return;
    }
    if (editForm.transactionType === "income" && editForm.type === "credit" && hasPayer(editForm.incomeType) && !memberById(editForm.memberId) && !isNotForDues(editForm.incomeType)) return;
    if (!(editForm.transactionType === "income" ? editForm.incomeType : editForm.expenseType)) {
      alert(`Please choose the ${editForm.transactionType} head.`);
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
        memberId: editForm.transactionType === "income" || editForm.expenseType === ADVANCE_REFUND_EXPENSE_TYPE ? editForm.memberId : "",
        memberName: (editForm.transactionType === "income" && editForm.memberName.trim()) || (editForm.transactionType === "income" ? editForm.incomeType : editForm.expenseType),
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
        ...(before.interestOfFdId || editInterestOf ? { interestOfFdId: (interestNamesDeposit(editForm.incomeType) && editInterestOf) || null } : {}),
        ...(editForm.transactionType === "expense"
          ? {
              ...tdsRecord(editTds, editForm.expenseType),
              ...expenseRecordDetails(editDetails, editForm, editTds.vendorId),
            }
          : {
              paymentRef: referenceToSave(editDetails.paymentRef, editForm.paymentMethod),
              drawnOn: drawnOnToSave(editDetails.drawnOn, editForm.paymentMethod),
            }),
      } as Omit<Transaction, "id">;
      const head =
        editForm.transactionType === "income"
          ? newHead("income", editForm.incomeType, editPlace)
          : newHead("expense", editForm.expenseType, editPlace);
      // The deposit that was added with the entry has its amount.
      const fd = before.fdId ? society?.fds?.[before.fdId] : undefined;
      const sameDeposit = fd && canEditSociety && Number(fd.principal) === before.amount && after.amount !== before.amount;
      // Money that only moved: the other side has the same date and amount.
      const stillMoves = entryHead(after as Transaction) === "Contra";
      const follows = editingOther && stillMoves && (editingOther.date !== after.date || editingOther.amount !== after.amount);
      // It was no transfer: the other side goes, or stays as an entry of its own.
      const left = stillMoves ? undefined : editingOther;
      const saving = before.contraWith && !stillMoves ? { ...after, contraWith: null } : after;
      const bankWas = bankNameOf(before);
      const moved = !!bankWas && !!bankNameOf(after) && bankNameOf(after) !== bankWas;
      const updates = {
        // Only what was changed: the day the bank cleared the cheque may have been entered since this page was opened.
        ...changedPaths(`transactions/${editingTransaction.id}`, before, saving),
        ...(follows ? { [`transactions/${editingOther.id}/date`]: after.date, [`transactions/${editingOther.id}/amount`]: after.amount } : {}),
        ...(left ? (dropOther ? { [`transactions/${left.id}`]: null } : { [`transactions/${left.id}/contraWith`]: null }) : {}),
        ...(sameDeposit ? { [`societies/${societyId}/fds/${before.fdId}/principal`]: after.amount } : {}),
        ...head.updates,
      };
      if (!Object.keys(updates).length) {
        closeEdit();
        return;
      }
      const returned = isChequeReceipt(editingTransaction) ? await returnedSince([editingTransaction]) : "";
      if (returned) {
        alert(returned);
        return;
      }
      await saveChanges(
        updates,
        {
          societyId,
          yearId,
          action: "update",
          entity: "transaction",
          entityId: editingTransaction.id,
          summary: `${describe(after)}${moved ? ` (was in ${bankWas})` : ""}${follows ? ", and its other side" : ""}${left && dropOther ? `, and its other side deleted (${whereMoved(left)})` : ""}${head.note}`,
          before: left && dropOther ? { ...before, otherSide: { id: left.id, ...recordOf(left) } } : before,
          after: saving,
        },
      );
      closeEdit();
      noteSaved([after as Partial<Transaction>]);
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

  /** The reversal of a returned cheque: all that were made with it, and the bank's charges. */
  const deletingEntry = transactions.find((t) => t.id === deletingTransactionId);
  const undoing = deletingEntry?.bounceOf ? [deletingEntry, ...returnedTogether(deletingEntry, transactions)] : [];
  const undoneChargesId = undoing.length ? (deletingEntry?.returnChargesId ?? transactions.find((t) => t.id === deletingEntry?.bounceOf)?.bounced?.chargesId) : null;
  const undoneCharges = undoneChargesId ? transactions.find((t) => t.id === undoneChargesId) : undefined;
  /** Money that only moved: the other side goes with it. */
  const deletingOther = linkedSide(deletingEntry, transactions);

  const handleDeleteTransaction = (transactionId: string) => {
    setDeleteCharges(true);
    setDeletingTransactionId(transactionId);
    setIsDeleteConfirmOpen(true);
  };

  const confirmDeleteTransaction = async () => {
    if (!deletingTransactionId || !user) return;
    setSubmitting(true);
    try {
      const deleting = transactions.find((t) => t.id === deletingTransactionId);
      const returned = deleting && isChequeReceipt(deleting) ? await returnedSince([deleting]) : "";
      if (returned) {
        alert(returned);
        return;
      }
      const paths: Record<string, unknown> = { [`transactions/${deletingTransactionId}`]: null };
      // Deleting the reversal of a bounced cheque makes the receipt count
      // again, and with it the others the cheque had paid for.
      undoing.forEach((t) => {
        paths[`transactions/${t.id}`] = null;
        if (t.bounceOf && transactions.some((x) => x.id === t.bounceOf)) paths[`transactions/${t.bounceOf}/bounced`] = null;
      });
      if (undoneCharges && deleteCharges) paths[`transactions/${undoneCharges.id}`] = null;
      if (deletingDeposit) paths[`societies/${societyId}/fds/${deletingDeposit.id}`] = null;
      if (deletingOther) paths[`transactions/${deletingOther.id}`] = null;
      await saveChanges(
        paths,
        {
          societyId,
          yearId,
          action: "delete",
          entity: "transaction",
          entityId: deletingTransactionId,
          summary: `${deleting ? describe(deleting) : "Deleted an entry"}${
            undoing.length > 1 ? `, with ${undoing.length - 1} more of the same cheque` : ""
          }${undoneCharges && deleteCharges ? `, and its bank charges ${formatMoney(undoneCharges.amount)}` : ""}${deletingOther ? ", with its other side" : ""}`,
          before: deleting
            ? deletingOther
              ? { entries: [deleting, deletingOther].map((t) => ({ id: t.id, ...recordOf(t) })) }
              : undoing.length > 1 || (undoneCharges && deleteCharges)
              ? { entries: [...undoing, ...(undoneCharges && deleteCharges ? [undoneCharges] : [])].map((t) => ({ id: t.id, ...recordOf(t) })) }
              : recordOf(deleting)
            : null,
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
      const returned = isChequeReceipt(cancelling) ? await returnedSince([cancelling]) : "";
      if (returned) {
        setActionError(returned);
        return;
      }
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
    if (!window.confirm(`Restore ${paperOf(t)} ${t.receiptNumber}? It will count again in balances${t.transactionType === "income" ? " and the member's dues" : ""}.`)) {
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

  /** Other receipts the returned cheque had paid for. */
  const bouncedToo = bouncing ? onSameCheque(bouncing, transactions).filter((t) => !returnedElsewhere.has(t.id)) : [];
  const openBounce = (t: Transaction) => {
    setBounceForm({ date: formatDate(Date.now() < (yearRange?.end || 0) ? Date.now() : t.date), charges: "", others: true });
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
    const returned = [bouncing, ...(bounceForm.others ? bouncedToo : [])];
    if (date < Math.min(...returned.map((t) => t.date))) {
      setActionError("The cheque can't come back before the day it was received.");
      return;
    }
    if (yearRange && (date < yearRange.start || date >= yearRange.end)) {
      setActionError(
        date < yearRange.start
          ? `The date must be in FY ${year?.year}.`
          : `The date must be in FY ${year?.year}. If the bank returned the cheque after 31 March, open the next year: Cash & bank → Bank check, and press “Returned by the bank” beside the cheque, or “Enter the return” if it isn't in the list.`,
      );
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
      const since = await returnedSince(returned);
      if (since) {
        setActionError(since);
        return;
      }
      const chargesId = charges > 0 ? newKey("transactions") : null;
      const note = `Cheque${bouncing.chequeNumber ? ` ${bouncing.chequeNumber}` : ""} returned unpaid`;
      const group = returned.length > 1 ? newKey("transactions") : null;
      const paths: Record<string, unknown> = {};
      const reversals = returned.map((t) => {
        const reversalId = newKey("transactions");
        const reversal = {
          // A receipt dated later than the return is taken back on its own day.
          date: Math.max(date, t.date),
          receiptNumber: t.receiptNumber,
          memberName: t.memberName,
          memberId: t.memberId || "",
          incomeType: t.incomeType || "",
          ...(t.duesOf ? { duesOf: t.duesOf } : {}),
          ...(t.interestOfFdId ? { interestOfFdId: t.interestOfFdId } : {}),
          type: "debit",
          paymentMethod: t.paymentMethod,
          bankId: t.bankId || null,
          chequeNumber: t.chequeNumber || "",
          amount: t.amount,
          transactionType: "income",
          reason: note,
          bounceOf: t.id,
          ...(group ? { bounceGroup: group } : {}),
          societyId,
          yearId,
          userId: ownerId || user.uid,
          createdAt: Date.now(),
        };
        paths[`transactions/${reversalId}`] = reversal;
        paths[`transactions/${t.id}/bounced`] = { on: date, reversalId, chargesId };
        return reversal;
      });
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
        summary: `${describe(bouncing)}${
          returned.length > 1 ? `, with receipts ${returned.slice(1).map((t) => t.receiptNumber).join(", ")}` : ""
        } – ${note} on ${formatDate(date)}${
          charges > 0 ? `, bank charges ${formatMoney(charges)}` : ""
        }`,
        before: recordOf(bouncing),
        after: reversals.length > 1 ? { reversals } : reversals[0],
      });
      setBouncing(null);
      fetchData();
    } catch (error) {
      setActionError(saveErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  const paperOf = (t: Transaction) => (t.transactionType === "expense" ? "voucher" : "receipt");
  const cancelledPaper = cancelling ? paperOf(cancelling) : "receipt";

  const entryBadges = (t: Transaction) => {
    const later = returnedElsewhere.get(t.id);
    return (
      <>
        {isReversal(t) && <Badge tone="amber">{t.bounceOf ? "Cheque returned" : "Reversal"}</Badge>}
        {t.cancelled && <Badge tone="slate">Cancelled</Badge>}
        {t.bounced && <Badge tone="red">Cheque bounced {formatDate(t.bounced.on)}</Badge>}
        {later && <Badge tone="red">Cheque returned on {formatDate(later.on)}, FY {later.label}</Badge>}
      </>
    );
  };

  /** Buttons for one entry: phones get text buttons, the table icons. */
  const entryActions = (t: Transaction, compact: boolean) => {
    const label = `${entryTitle(t)}, ${formatDate(t.date)}`;
    const returned = !!t.bounced || returnedElsewhere.has(t.id);
    const cls = (danger = false) =>
      `btn ${danger ? "btn-danger-ghost" : "btn-ghost"} btn-sm${compact ? " btn-icon" : ""}`;
    const items: React.ReactNode[] = [];
    if (t.transactionType === "income" && !isReversal(t) && (t.receiptNumber || givesReceipt(t.incomeType || "", chartNow))) {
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
    if (t.transactionType === "expense") {
      items.push(
        <Link key="voucher" href={`${voucherBase}/${t.id}`} className={cls()} aria-label={`Payment voucher for: ${label}`} title="Print payment voucher">
          <Icon name="printer" />
          {!compact && " Voucher"}
        </Link>,
      );
    }
    if (canEdit && t.cancelled) {
      items.push(
        <button key="restore" type="button" className={cls()} onClick={() => restoreReceipt(t)} title={`Restore ${paperOf(t)}`}>
          <Icon name="swap" />
          {!compact && " Restore"}
          {compact && <span className="sr-only">Restore {paperOf(t)} {label}</span>}
        </button>,
      );
    }
    if (canEdit && !t.cancelled) {
      if (!returned && !t.bounceOf) {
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
      if (isNumberedReceipt(t) && t.paymentMethod === "cheque" && !returned) {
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
      if ((isNumberedReceipt(t) && !returned) || isNumberedVoucher(t)) {
        items.push(
          <button
            key="cancel"
            type="button"
            onClick={() => openCancel(t)}
            className={cls(true)}
            aria-label={`Cancel ${paperOf(t)}: ${label}`}
            title={`Cancel ${paperOf(t)}`}
          >
            <Icon name="x" />
            {!compact && " Cancel"}
          </button>,
        );
      } else if (!isNumberedReceipt(t) && !returnedElsewhere.has(t.id)) {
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

  /** Entries from before the payee was kept have only the vendor. */
  const payeeOf = (t: Transaction) => (t.payee || vendors.find((v) => v.id === t.vendorId)?.name || "").trim();
  const periodLabel =
    selectedMonth === "all" ? "All months" : monthLabel(selectedMonth);
  const periodPhrase =
    selectedMonth === "all" ? "this year" : `in ${monthLabel(selectedMonth)}`;

  const inMonth = filterByMonth(transactions);
  const month = moneyInAndOut(inMonth);
  const movedOnly = activeEntries(inMonth).some((t) => entryHead(t) === "Contra");

  const searchWords = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const searching = searchWords.length > 0;
  /** What an entry can be found by; an amount as written and with commas. */
  const searchText = (t: Transaction) =>
    [
      entryTitle(t),
      t.memberName,
      entryHead(t),
      t.reason,
      payeeOf(t),
      entryLocation(t, members),
      t.receiptNumber,
      t.chequeNumber,
      t.drawnOn,
      t.paymentRef,
      t.billNo,
      formatDate(t.date),
      String(t.amount),
      formatMoney(t.amount),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
  // Searching looks through the whole year, whatever month is chosen.
  const monthEntries = searching
    ? transactions.filter((t) => {
        const text = searchText(t);
        return searchWords.every((word) => text.includes(word));
      })
    : filterByMonth(transactions);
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

  const memberOptions = members.map((member) => ({
    value: member.id,
    label: formatMemberLabel(member),
  }));
  const renewingFd = incomeForm.incomeType === FD_RENEWAL_HEAD;
  const incomeHeadField = (
    <HeadField
      kind="income"
      label="Income head"
      hint={incomeHeadHint()}
      value={incomeForm.incomeType}
      options={incomeHeadOptions}
      chart={chartNow}
      charges={charges}
      place={incomePlace}
      canPlace={canEditSociety}
      onChange={(value, place) => {
        setIncomePlace(place);
        // Another head: who paid is asked again. Interest and a deposit that
        // ended come into the bank by themselves.
        const byBank = !isReceipted(value, place) && value !== "Contra" && incomeForm.paymentMethod === "cash";
        const memberId = value === incomeForm.incomeType ? incomeForm.memberId : "";
        setIncomeForm({ ...incomeForm, incomeType: value, memberId, ...(byBank ? { paymentMethod: "bank" } : {}) });
      }}
    />
  );
  /** "Reference no." of a UPI payment or transfer, beside the payment method. */
  const referenceField = (id: string, method: string, value: string, onChange: (value: string) => void) =>
    hasReference(method) && (
      <Field label="Reference no. (optional)" htmlFor={id} hint="The UPI or UTR number in the bank message.">
        <input id={id} type="text" className="input" value={value} maxLength={40} onChange={(e) => onChange(e.target.value)} />
      </Field>
    );
  /** What a receipt for a cheque says besides its number. */
  const drawnOnField = (id: string, value: string, onChange: (value: string) => void) => (
    <Field label="Bank and date on the cheque (optional)" htmlFor={id} hint="Printed on the receipt.">
      <input id={id} type="text" className="input" value={value} maxLength={80} placeholder="e.g. State Bank, 05/04/2026" onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
  /** Number and date of the bill that is paid. */
  const billFields = (prefix: string, value: TypedDetails, onChange: (value: TypedDetails) => void) => (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Bill no. (optional)" htmlFor={`${prefix}-bill-no`}>
        <input id={`${prefix}-bill-no`} type="text" className="input" value={value.billNo} maxLength={40} onChange={(e) => onChange({ ...value, billNo: e.target.value })} />
      </Field>
      <Field label="Bill date (optional)">
        <DatePicker value={value.billDate} onChange={(billDate) => onChange({ ...value, billDate })} />
      </Field>
    </div>
  );
  /** The member an advance is paid back to. */
  const refundField = (value: string, onChange: (memberId: string) => void) => (
    <Field label="Paid back to (member)" required hint="It comes off the advance in the member's account.">
      <SearchableSelect
        value={value}
        onChange={onChange}
        options={memberOptions}
        placeholder="Select a member"
        searchPlaceholder="Search members..."
        emptyText="No members found"
      />
    </Field>
  );
  const incomeMemberRequired = headNeedsMember(incomeForm.incomeType);
  const editMemberRequired = headNeedsMember(editForm.incomeType);
  const incomeMemberHint = memberDateHint(incomeForm.memberId, incomeForm.date);
  const incomePayer = incomeForm.memberId ? members.find((m) => m.id === incomeForm.memberId) : undefined;
  const editMemberHint = memberDateHint(editForm.memberId, editForm.date);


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
        title="Money in & out"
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
        {saved && (
          <SavedNote
            text={saved.text}
            onClose={() => setSaved(null)}
            action={
              saved.again && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    saved.again?.();
                    setSaved(null);
                  }}
                >
                  <Icon name="plus" /> Add another like it
                </button>
              )
            }
          />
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
          <div className="w-full sm:w-72">
            <Field label="Find an entry" htmlFor="entry-search">
              <input
                id="entry-search"
                type="search"
                className="input"
                placeholder="Name, head, number or amount"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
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
            { label: "Received", value: month.received, cls: "text-in" },
            { label: "Paid out", value: month.paid, cls: "text-out" },
            {
              label: "Net",
              value: month.received - month.paid,
              cls: month.received - month.paid >= 0 ? "text-blue-600" : "text-out",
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
            {movedOnly ? ". Money moved between cash and bank isn't counted." : ""}
          </p>
        </div>
        <div className="hidden gap-4 md:grid md:grid-cols-3">
          <StatCard
            label="Received"
            value={formatMoney(month.received)}
            tone="green"
            icon="arrowDownIn"
            hint={selectedMonth === "all" ? "Whole year" : `${periodLabel} · whole year ${formatMoney(wholeYear.received)}`}
          />
          <StatCard
            label="Paid out"
            value={formatMoney(month.paid)}
            tone="red"
            icon="arrowUpOut"
            hint={selectedMonth === "all" ? "Whole year" : `${periodLabel} · whole year ${formatMoney(wholeYear.paid)}`}
          />
          <StatCard
            label="Net"
            value={formatMoney(month.received - month.paid)}
            tone={month.received - month.paid >= 0 ? "blue" : "red"}
            icon="wallet"
            hint={movedOnly ? "Money moved between cash and bank isn't counted" : "Received minus paid out"}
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
          description={searching ? `Found in the whole year: ${entryCount}` : `${periodLabel} · ${entryCount} · newest first`}
          flush
        >
          {visibleEntries.length === 0 ? (
            <EmptyState
              icon="transactions"
              title={
                transactions.length === 0
                  ? "No entries yet"
                  : searching
                    ? `Nothing found for “${search.trim()}”`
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
                  : searching
                    ? "Try a shorter word, or a receipt, voucher or cheque number."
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
                          {t.receiptNumber ? ` · ${numberLabel(t)}` : ""}
                          {t.chequeNumber ? ` · Cheque ${t.chequeNumber}${t.drawnOn ? `, ${t.drawnOn}` : ""}` : ""}
                          {t.paymentRef ? ` · Ref. ${t.paymentRef}` : ""}
                          {payeeOf(t) && !entryTitle(t).includes(payeeOf(t)) ? ` · ${payeeOf(t)}` : ""}
                          {t.tdsAmount ? ` · TDS ${formatMoney(Number(t.tdsAmount))}` : ""}
                        </p>
                        {(isReversal(t) || t.cancelled || t.bounced || returnedElsewhere.has(t.id)) && (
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
                      <th className="whitespace-normal">Receipt / Voucher / Cheque no.</th>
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
                      const shown = income ? t.memberName : paidFor({ payee: payeeOf(t), reason: t.reason });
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
                                {shown || (
                                  <span className="text-slate-400">—</span>
                                )}
                                {income && t.reason && !isReversal(t) && (
                                  <span className="block text-xs font-normal text-slate-500">{t.reason}</span>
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
                            {t.receiptNumber || t.chequeNumber || t.paymentRef ? (
                              <div className="space-y-0.5">
                                {t.receiptNumber && <div>{t.receiptNumber}</div>}
                                {t.chequeNumber && (
                                  <div className="text-xs text-slate-500">
                                    Cheque {t.chequeNumber}
                                    {t.drawnOn ? `, ${t.drawnOn}` : ""}
                                  </div>
                                )}
                                {t.paymentRef && <div className="text-xs text-slate-500">Ref. {t.paymentRef}</div>}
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
        unsaved={bulk.months || membersOn || typedIn(incomeForm, ["receiptNumber", "memberId", "payer", "chequeNumber", "paymentRef", "amount", "notes"])}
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
                      <td className="px-3 py-2 tabular">
                        {r.date}
                        {monthsOn && bulk.oneDate && <div className="text-xs text-slate-500">for {monthName(r.month)}</div>}
                      </td>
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
              fds={canEditSociety ? fdsHeldOn(fixedDeposits(society?.fds), Math.min(Date.now(), yearRange.end - 1)) : []}
              journals={year?.journals}
              counted={interestCounted(yearRange)}
              opening={year?.openingBalances}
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
              label={`${bulkOn ? "First receipt no." : "Receipt no."}${needsNumber ? "" : " (optional)"}`}
              htmlFor="income-receipt"
              required={needsNumber}
              error={
                incomeReceiptTaken
                  ? `Receipt no. ${incomeForm.receiptNumber.trim()} is already used ${incomeReceiptTaken}.`
                  : undefined
              }
              hint={
                incomeForm.type === "debit" ? (
                  "Use the number of the receipt you are reversing."
                ) : receiptHint?.last ? (
                  <LastNumberHint
                    info={receiptHint}
                    value={incomeForm.receiptNumber}
                    onUse={(next) => setIncomeForm({ ...incomeForm, receiptNumber: next })}
                  />
                ) : undefined
              }
            >
              <input
                id="income-receipt"
                type="text"
                required={needsNumber}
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
          {interestNamesDeposit(incomeForm.incomeType) && interestOfField(interestOf, setInterestOf)}

          {hasPayer(incomeForm.incomeType) && (
            <Field
              label={membersOn ? "Paid by (members)" : "Paid by (member)"}
              required={incomeMemberRequired || membersOn}
              hint={
                membersOn
                  ? "Everyone ticked gets an entry with the same details and their own receipt no."
                  : incomeMemberRequired
                    ? undefined
                    : lastYearsDuesUnder(incomeForm.incomeType)
                      ? `${lastYearsDuesUnder(incomeForm.incomeType)}: choose the member if it is for them.`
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
          )}
          {!membersOn && incomeMemberHint && <Alert tone="warning">{incomeMemberHint}</Alert>}
          {asksPayer && (
            <Field label="Received from, if not a member (optional)" htmlFor="income-payer" hint="The person or company the receipt is for.">
              <input
                id="income-payer"
                type="text"
                className="input"
                maxLength={80}
                value={incomeForm.payer}
                onChange={(e) => setIncomeForm({ ...incomeForm, payer: e.target.value })}
              />
            </Field>
          )}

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
            {!membersOn &&
              referenceField("income-reference", incomeForm.paymentMethod, incomeForm.paymentRef, (paymentRef) => setIncomeForm({ ...incomeForm, paymentRef }))}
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
            {incomeForm.paymentMethod === "cheque" && !membersOn && hasPayer(incomeForm.incomeType) &&
              drawnOnField("income-drawn-on", incomeForm.drawnOn, (drawnOn) => setIncomeForm({ ...incomeForm, drawnOn }))}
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
          </div>
          {incomeForm.type === "debit" && (
            <Alert
              tone="warning"
              title="This takes an earlier receipt back"
              action={
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setIncomeForm({ ...incomeForm, type: "credit" })}>
                  It is money received
                </button>
              }
            >
              The amount comes off the money received{headNeedsMember(incomeForm.incomeType) ? ", and the member owes it again" : ""}. For a cheque the bank
              returned, close this form and press “Cheque bounced” beside its receipt.
            </Alert>
          )}

          <Field label="Notes (optional)" htmlFor="income-notes" hint="Anything to remember about it. Shown in the cash book.">
            <input
              id="income-notes"
              type="text"
              className="input"
              value={incomeForm.notes}
              onChange={(e) => setIncomeForm({ ...incomeForm, notes: e.target.value })}
            />
          </Field>
          {incomeForm.type === "credit" && !bulkOn && (
            <p className="text-xs text-slate-500">
              Money given back, or a receipt to be taken back?{" "}
              <button type="button" className="link" onClick={() => setIncomeForm({ ...incomeForm, type: "debit" })}>
                Take an earlier receipt back
              </button>
            </p>
          )}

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
                  <div className="col-span-2 flex flex-wrap gap-x-6 gap-y-2 text-sm">
                    <label className="flex cursor-pointer items-center gap-2">
                      <input type="radio" name="income-dates" checked={!bulk.oneDate} onChange={() => setBulk((prev) => ({ ...prev, oneDate: false }))} />
                      Received every month (same day each month)
                    </label>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input type="radio" name="income-dates" checked={bulk.oneDate} onChange={() => setBulk((prev) => ({ ...prev, oneDate: true }))} />
                      Received together on the date above
                    </label>
                  </div>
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
                  ? bulk.oneDate
                    ? "Each month gets its own entry, all dated the date above, with the month each is for in its notes. "
                    : "Each month gets its own entry, dated the same day of that month as the date above. "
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
        unsaved={
          expenseBulk.months ||
          typedIn(expenseForm, ["receiptNumber", "memberId", "reason", "amount", "chequeNumber"]) ||
          typedIn({ ...details }, ["payee", "billNo", "billDate", "paymentRef"]) ||
          typedIn({ ...deposit }, ["number", "bank"])
        }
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
              label={expenseBulk.months ? "First voucher no. (optional)" : "Voucher no. (optional)"}
              htmlFor="expense-receipt"
              error={
                usedIn("expense", expenseForm.receiptNumber)
                  ? `Voucher no. ${expenseForm.receiptNumber.trim()} is already used ${usedIn("expense", expenseForm.receiptNumber)}.`
                  : undefined
              }
              hint={
                voucherHint?.last ? (
                  <LastNumberHint
                    info={voucherHint}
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
                placeholder={voucherHint?.next ? `e.g. ${voucherHint.next}` : "e.g. 001"}
              />
            </Field>
            <Field
              label={
                expenseWithTds
                  ? "Bill for each month, before TDS (₹)"
                  : expenseBulk.months
                    ? "Amount for each month (₹)"
                    : Number(expenseTds.tdsAmount) > 0
                      ? "Amount paid, after TDS (₹)"
                      : "Amount paid (₹)"
              }
              htmlFor="expense-amount"
              hint={expenseFromBill ? "Worked out from the bill: change “Bill amount” below." : undefined}
              required
            >
              <input
                id="expense-amount"
                type="number"
                inputMode="decimal"
                required
                step="0.01"
                readOnly={expenseFromBill}
                value={expenseForm.amount}
                onChange={(e) =>
                  setExpenseForm({ ...expenseForm, amount: e.target.value })
                }
                className={`input ${expenseFromBill ? "!bg-slate-100" : ""}`}
                placeholder="0.00"
              />
            </Field>
          </div>

          <HeadField
            kind="expense"
            label="Expense head"
            hint={expenseForm.expenseType === "Contra" ? CONTRA_HINTS[expenseBulk.months ? "months" : "out"] : unpaidHint(expenseForm.expenseType)}
            value={expenseForm.expenseType}
            options={expenseHeadOptions()}
            chart={chartNow}
            place={expensePlace}
            canPlace={canEditSociety}
            onChange={(value, place) => {
              setExpensePlace(place);
              setExpenseForm({ ...expenseForm, expenseType: value });
            }}
          />
          {refunding && refundField(expenseForm.memberId, (memberId) => setExpenseForm({ ...expenseForm, memberId }))}
          {asksDeposit && <DepositFields value={deposit} date={expenseForm.date} funds={society?.accounts?.funds} onChange={setDeposit} />}

          {expenseForm.expenseType !== "TDS Paid" && expenseForm.expenseType !== "Contra" && !refunding && (
            <TdsFields
              idPrefix="expense"
              vendors={vendors}
              payees={payees}
              payee={details.payee}
              onPayee={(payee) => setDetails({ ...details, payee })}
              value={expenseTds}
              onChange={setExpenseTds}
              amount={expenseForm.amount}
              onAmount={(amount) => setExpenseForm({ ...expenseForm, amount })}
              date={parseDDMMYYYY(expenseForm.date)}
              entries={transactions}
              yearStart={getFinancialYearRange(year?.year)?.start ?? 0}
              vendorsHref={`/society/${societyId}/year/${yearId}/vendors`}
              payeeOnly={expenseBulk.months}
              gstOfEach={expenseBulk.sameAmount}
            />
          )}
          {!expenseBulk.months && !NO_BILL.includes(expenseForm.expenseType) && billFields("expense", details, setDetails)}
          {expenseForm.expenseType === "TDS Paid" && (
            <Alert tone="info">
              TDS paid to the government. Enter only the tax here. If the challan also has interest or a late fee, add
              that part as a separate expense: type “Interest on TDS” as the expense head and choose Add. Write the
              challan no., the bank&apos;s BSR code
              and the month it is for in Notes, e.g. “Challan 00123, BSR 0510308, TDS for May 2026”.
            </Alert>
          )}

          <Field
            label="Notes"
            htmlFor="expense-notes"
            hint={
              expenseBulk.months
                ? "What it was for. Each entry adds its month, e.g. “Watchman salary – May 2025”."
                : "What it was for. Shown in the cash book and on the voucher."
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
            <Field label="Payment method" required hint={(!movesMoney && cashPaymentHint(expenseForm.paymentMethod, expenseForm.amount)) || undefined}>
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
            {movesMoney && (
              <Field label="Put into" required hint="Both sides are saved together: out of the one, into the other.">
                <SearchableSelect
                  value={into}
                  onChange={setMovedInto}
                  options={intoOptions}
                  placeholder="Where did it go?"
                  searchPlaceholder="Search accounts..."
                  emptyText="No other account"
                />
              </Field>
            )}
            {referenceField("expense-reference", expenseForm.paymentMethod, details.paymentRef, (paymentRef) => setDetails({ ...details, paymentRef }))}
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
        unsaved={!!editStart && editNow !== editStart}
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
              label={editForm.transactionType === "income" ? "Receipt no." : "Voucher no. (optional)"}
              htmlFor="edit-receipt"
              error={
                editNumberTaken
                  ? `${editForm.transactionType === "income" ? "Receipt" : "Voucher"} no. ${editForm.receiptNumber.trim()} is already used ${editNumberTaken}.`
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
            <HeadField
              kind="income"
              label="Income head"
              hint={editForm.incomeType === "Contra" ? editContraHint : undefined}
              value={editForm.incomeType}
              options={incomeHeadOptions.filter((o) => o.value !== FD_RENEWAL_HEAD || editForm.incomeType === FD_RENEWAL_HEAD)}
              chart={chartNow}
              charges={charges}
              place={editPlace}
              canPlace={canEditSociety}
              onChange={(value, place) => {
                setEditPlace(place);
                setEditForm({ ...editForm, incomeType: value });
              }}
            />
          )}
          {editingOther && (editForm.transactionType === "income" ? editForm.incomeType : editForm.expenseType) !== "Contra" && (
            <label className="flex cursor-pointer items-start gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={dropOther} onChange={(e) => setDropOther(e.target.checked)} />
              <span>
                Delete its other side too: {whereMoved(editingOther)} on {formatDate(editingOther.date)}. The money didn&apos;t move between cash and bank then.
              </span>
            </label>
          )}
          {editForm.transactionType === "income" && editAsksDuesOf && duesOfField(editDuesOf, setEditDuesOf)}
          {editForm.transactionType === "income" && !editingTransaction?.endedFdId && interestNamesDeposit(editForm.incomeType) && interestOfField(editInterestOf, setEditInterestOf)}

          {editForm.transactionType === "expense" && (
            <HeadField
              kind="expense"
              label="Expense head"
              hint={editForm.expenseType === "Contra" ? editContraHint : undefined}
              value={editForm.expenseType}
              options={expenseHeadOptions(true)}
              chart={chartNow}
              place={editPlace}
              canPlace={canEditSociety}
              onChange={(value, place) => {
                setEditPlace(place);
                setEditForm({ ...editForm, expenseType: value });
              }}
            />
          )}

          {editForm.transactionType === "expense" &&
            editForm.expenseType === ADVANCE_REFUND_EXPENSE_TYPE &&
            refundField(editForm.memberId, (memberId) => setEditForm({ ...editForm, memberId }))}
          {editForm.transactionType === "expense" &&
            editForm.expenseType !== "TDS Paid" &&
            editForm.expenseType !== ADVANCE_REFUND_EXPENSE_TYPE &&
            editForm.expenseType !== "Contra" && (
              <TdsFields
                idPrefix="edit"
                vendors={vendors}
                payees={payees}
                payee={editDetails.payee}
                onPayee={(payee) => setEditDetails({ ...editDetails, payee })}
                value={editTds}
                onChange={setEditTds}
                amount={editForm.amount}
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
                  editMemberRequired
                    ? undefined
                    : lastYearsDuesUnder(editForm.incomeType)
                      ? `${lastYearsDuesUnder(editForm.incomeType)}: choose the member if it is for them.`
                      : "Optional for this head."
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
                      // Not from a member any more: their name goes too.
                      memberName: selectedMember?.name || (memberById(editForm.memberId)?.name === editForm.memberName ? "" : editForm.memberName),
                    });
                  }}
                  options={[...(editForm.memberId ? [{ value: "", label: "Not from a member" }] : []), ...memberOptions]}
                  placeholder="Select a member"
                  searchPlaceholder="Search members..."
                  emptyText="No members found"
                />
              </Field>
              {editMemberHint && <Alert tone="warning">{editMemberHint}</Alert>}
            </>
          )}

          {editForm.transactionType === "expense" && !NO_BILL.includes(editForm.expenseType) && billFields("edit", editDetails, setEditDetails)}

          {editForm.transactionType === "income" && (
            <Field
              label="Name shown on the entry"
              htmlFor="edit-name"
              hint={editForm.memberId ? "Filled in from the member you pick. Change it only if needed." : "Who paid. The receipt has this name."}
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
          )}
          <Field label={editForm.transactionType === "income" ? "Notes (optional)" : "Notes"} htmlFor="edit-notes">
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
            {referenceField("edit-reference", editForm.paymentMethod, editDetails.paymentRef, (paymentRef) => setEditDetails({ ...editDetails, paymentRef }))}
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
            {editForm.paymentMethod === "cheque" && editForm.transactionType === "income" && editForm.type !== "debit" && hasPayer(editForm.incomeType) &&
              drawnOnField("edit-drawn-on", editDetails.drawnOn, (drawnOn) => setEditDetails({ ...editDetails, drawnOn }))}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={editForm.transactionType === "expense" ? (Number(editTds.tdsAmount) > 0 ? "Amount paid, after TDS (₹)" : "Amount paid (₹)") : "Amount (₹)"}
              htmlFor="edit-amount"
              hint={editFromBill ? "Worked out from the bill: change “Bill amount” above." : undefined}
              required
            >
              <input
                id="edit-amount"
                type="number"
                inputMode="decimal"
                required
                step="0.01"
                readOnly={editFromBill}
                value={editForm.amount}
                onChange={(e) =>
                  setEditForm({ ...editForm, amount: e.target.value })
                }
                className={`input ${editFromBill ? "!bg-slate-100" : ""}`}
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
        title={`Cancel ${cancelledPaper} ${cancelling?.receiptNumber || ""}?`}
        description={`The ${cancelledPaper} keeps its number (so the series has no gap) but no longer counts in ${
          cancelledPaper === "voucher" ? "cash, the bank or the accounts" : "cash, the member's dues or reports"
        }. It shows as cancelled everywhere and can be restored.`}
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
              placeholder={cancelledPaper === "voucher" ? "e.g. Cheque torn up, paid again with voucher 126" : "e.g. Wrong amount written, re-issued as receipt 125"}
              maxLength={200}
            />
          </Field>
          <p className="text-xs text-slate-500">
            Entered by mistake (e.g. the same {cancelledPaper} entered twice)?{" "}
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
              Keep {cancelledPaper}
            </button>
            <button type="submit" className="btn btn-danger" disabled={submitting}>
              {submitting ? "Cancelling…" : `Cancel ${cancelledPaper}`}
            </button>
          </div>
        </form>
      </Modal>

      {/* Cheque bounced */}
      <Modal
        isOpen={bouncing !== null}
        onClose={() => setBouncing(null)}
        title="Cheque returned unpaid"
        description={`Adds a reversal on the date the bank returned the cheque${
          bouncing && !(bouncing.memberId && headNeedsMember(bouncing.incomeType || ""))
            ? ": the money counts as not received."
            : ", so the amount is due again from the member (and interest, if set, runs as if it was never paid)."
        } The receipt stays, marked bounced.`}
      >
        <form onSubmit={confirmBounce} className="space-y-4">
          {bouncing && (
            <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
              {describe(bouncing)}
              {bouncing.chequeNumber ? ` · Cheque ${bouncing.chequeNumber}` : ""} · received{" "}
              {formatDate(bouncing.date)}
            </p>
          )}
          {bouncedToo.length > 0 && (
            <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              <input
                type="checkbox"
                className="mt-1"
                checked={bounceForm.others}
                onChange={(e) => setBounceForm({ ...bounceForm, others: e.target.checked })}
              />
              <span>
                The same cheque also paid {bouncedToo.length === 1 ? "receipt" : "receipts"} {bouncedToo.map((t) => t.receiptNumber || formatDate(t.date)).join(", ")} (
                {formatMoney(bouncedToo.reduce((sum, t) => sum + t.amount, 0))}). Take {bouncedToo.length === 1 ? "it" : "them"} back too.
              </span>
            </label>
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
          {undoing.length > 0 && (
            <Alert tone="info">
              The cheque counts as paid again
              {undoing.length > 1 ? `, for all ${undoing.length} receipts it was for: ${undoing.map((t) => t.receiptNumber || formatDate(t.date)).join(", ")}` : ""}.
            </Alert>
          )}
          {deletingOther && (
            <Alert tone="info">
              Its other side goes with it: {whereMoved(deletingOther)}.
            </Alert>
          )}
          {undoneCharges && (
            <label className="flex cursor-pointer items-start gap-2 text-sm text-slate-700">
              <input type="checkbox" className="mt-1" checked={deleteCharges} onChange={(e) => setDeleteCharges(e.target.checked)} />
              <span>Also delete the bank charges of {formatMoney(undoneCharges.amount)} entered with it</span>
            </label>
          )}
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
