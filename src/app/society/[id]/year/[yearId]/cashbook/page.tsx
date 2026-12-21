"use client";

import { useState, useEffect, useMemo, type ReactNode } from "react";
import { useParams } from "next/navigation";
import { ref, get } from "firebase/database";
import { db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { useYearAccess } from "@/context/SocietyAccess";
import { loadSocietyRecords, loadYearTransactions } from "@/lib/access";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { activeEntries } from "@/lib/entries";
import { SearchableSelect } from "@/components/SearchableSelect";
import { Icon, type IconName } from "@/components/Icon";
import { Alert, Field, PageHeader, PageLoader, StatCard } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import jsPDF from "jspdf";
import html2canvas from "html2canvas";
import ExcelJS, { Alignment, Style, Borders } from "exceljs";
import { saveAs } from "file-saver";
import { formatDate } from "@/lib/dateFormat";
import { downloadWord } from "@/lib/docx";
import type { ExcelCell, ExcelTable } from "@/lib/tableExcel";
import { AutoDownload } from "@/components/AutoDownload";
import { cashBalances, cashEffect } from "@/lib/cash";
import { findPreviousYear } from "@/lib/memberDues";

/** Money going out: an expense, or a reversed receipt (e.g. a bounced cheque). */
const isMoneyOut = (t: { transactionType: string; type?: string }) =>
  t.transactionType === "expense" || t.type === "debit";

interface Transaction {
  id: string;
  date: number;
  receiptNumber?: string;
  memberName: string;
  type: "debit" | "credit";
  paymentMethod: string;
  amount: number;
  reason?: string;
  expenseType?: string;
  transactionType: "income" | "expense";
  chequeNumber?: string;
}

interface FinancialYear {
  year: string;
  createdAt?: number;
  societyId?: string;
  userId?: string;
  bankOpeningBalance?: number;
  cashOpeningBalance?: number;
  bankClosingBalance?: number;
  cashClosingBalance?: number;
}

interface Society {
  name: string;
  address: string;
}

/*
 * The bank and cash books are captured by html2canvas for the PDF export.
 * html2canvas cannot read Tailwind's oklch colours (it throws), so
 * everything inside #cashbook-content uses the design-system classes
 * (.card, .table, .text-in, .text-out), which are plain hex, or hex values.
 */

function Dash() {
  return <span className="text-[#94a3b8]">—</span>;
}

function BookSection({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section className="card overflow-hidden">
      <div className="border-b border-[#e2e8f0] px-4 py-4 sm:px-5">
        <h2 className="text-base font-semibold text-[#0f172a]">{title}</h2>
        <p className="mt-0.5 text-sm text-[#64748b]">{description}</p>
      </div>
      {children}
    </section>
  );
}

function BookTable({
  entries,
  opening,
  totals,
  closing,
  balanceAt,
  emptyText,
}: {
  entries: Transaction[];
  opening: number;
  totals: { income: number; expense: number };
  closing: number;
  balanceAt: (index: number) => number;
  emptyText: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="table min-w-[46rem]">
        <thead>
          <tr>
            <th>Date</th>
            <th>Receipt no.</th>
            <th>Cheque no.</th>
            <th>Details</th>
            <th className="num">Debit</th>
            <th className="num">Credit</th>
            <th className="num">Balance</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td colSpan={6} className="font-semibold">
              Opening balance
            </td>
            <td className="num font-bold">{formatMoney(opening)}</td>
          </tr>
          {entries.length === 0 ? (
            <tr>
              <td colSpan={7} className="py-6 text-center text-[#64748b]">
                {emptyText}
              </td>
            </tr>
          ) : (
            entries.map((trans, index) => {
              const balance = balanceAt(index);
              const details =
                trans.transactionType === "income"
                  ? `${trans.memberName || ""}${trans.type === "debit" ? " (receipt reversed)" : ""}`
                  : trans.reason || trans.expenseType;
              return (
                <tr key={trans.id}>
                  <td className="whitespace-nowrap">
                    {formatDate(trans.date)}
                  </td>
                  <td>{trans.receiptNumber || <Dash />}</td>
                  <td>{trans.chequeNumber || <Dash />}</td>
                  <td>{details || <Dash />}</td>
                  <td className="num">
                    {isMoneyOut(trans) ? (
                      <span className="text-out">
                        {formatMoney(trans.amount)}
                      </span>
                    ) : (
                      <Dash />
                    )}
                  </td>
                  <td className="num">
                    {!isMoneyOut(trans) ? (
                      <span className="text-in">
                        {formatMoney(trans.amount)}
                      </span>
                    ) : (
                      <Dash />
                    )}
                  </td>
                  <td
                    className={`num font-bold ${balance < 0 ? "text-out" : ""}`}
                  >
                    {formatMoney(balance)}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
        <tfoot>
          {entries.length > 0 && (
            <tr>
              <td colSpan={4}>Total</td>
              <td className="num text-out">{formatMoney(totals.expense)}</td>
              <td className="num text-in">{formatMoney(totals.income)}</td>
              <td className="num">{formatMoney(closing)}</td>
            </tr>
          )}
          <tr>
            <td colSpan={6}>Closing balance</td>
            <td className={`num ${closing < 0 ? "text-out" : ""}`}>
              {formatMoney(closing)}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function OpeningBalanceCard({
  label,
  icon,
  amount,
  hint,
  editing,
  value,
  inputId,
  saving,
  onEdit,
  onChange,
  onSave,
  onCancel,
}: {
  label: string;
  icon: IconName;
  amount: number;
  hint: string;
  editing: boolean;
  value: number;
  inputId: string;
  saving: boolean;
  onEdit?: () => void;
  onChange: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="card p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
            <Icon name={icon} className="h-4 w-4" />
          </span>
          <p className="text-sm font-medium text-slate-500">{label}</p>
        </div>
        {!editing && onEdit && (
          <button
            type="button"
            onClick={onEdit}
            className="btn btn-secondary btn-sm"
            aria-label={`Edit ${label.toLowerCase()}`}
          >
            <Icon name="edit" /> Edit
          </button>
        )}
      </div>
      {editing ? (
        <div className="mt-3 space-y-3">
          <Field
            label="Opening balance of the year (₹)"
            htmlFor={inputId}
            hint="The balance on the first day of this financial year."
          >
            <input
              id={inputId}
              type="number"
              inputMode="decimal"
              value={value}
              onChange={(e) => onChange(e.target.value)}
              className="input"
              autoFocus
            />
          </Field>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onCancel}
              className="btn btn-secondary btn-sm"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onSave}
              disabled={saving}
              className="btn btn-primary btn-sm"
            >
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      ) : (
        <>
          <p
            className={`tabular mt-2 text-2xl font-bold ${
              amount < 0 ? "text-red-600" : "text-slate-900"
            }`}
          >
            {formatMoney(amount)}
          </p>
          <p className="mt-1 text-xs text-slate-500">{hint}</p>
        </>
      )}
    </div>
  );
}

function SummaryLines({
  opening,
  income,
  expense,
}: {
  opening: number;
  income: number;
  expense: number;
}) {
  return (
    <dl className="mt-3 space-y-1 border-t border-slate-100 pt-3 text-xs">
      <div className="flex justify-between gap-3">
        <dt className="text-slate-500">Opening</dt>
        <dd className="tabular font-medium text-slate-700">
          {formatMoney(opening)}
        </dd>
      </div>
      <div className="flex justify-between gap-3">
        <dt className="text-slate-500">Received</dt>
        <dd className="tabular font-medium text-in">+{formatMoney(income)}</dd>
      </div>
      <div className="flex justify-between gap-3">
        <dt className="text-slate-500">Paid out</dt>
        <dd className="tabular font-medium text-out">
          −{formatMoney(expense)}
        </dd>
      </div>
    </dl>
  );
}

export default function CashbookPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const [society, setSociety] = useState<Society | null>(null);
  const [year, setYear] = useState<FinancialYear | null>(null);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [bankOpeningBalance, setBankOpeningBalance] = useState<number>(0);
  const [cashOpeningBalance, setCashOpeningBalance] = useState<number>(0);
  const [bankClosingBalance, setBankClosingBalance] = useState<number>(0);
  const [cashClosingBalance, setCashClosingBalance] = useState<number>(0);
  const [editingBankOpening, setEditingBankOpening] = useState(false);
  const [editingCashOpening, setEditingCashOpening] = useState(false);
  const [savingBalance, setSavingBalance] = useState(false);
  const [selectedMonth, setSelectedMonth] = useState<string>("all");
  /** Closing balances of the year before, to check this year's openings. */
  const [previousClosing, setPreviousClosing] = useState<{
    label: string;
    bank: number;
    cash: number;
  } | null>(null);
  const { user } = useAuth();
  const { ownerId, canEdit } = useYearAccess();

  const monthKeyFromDate = (date: number) => {
    const d = new Date(date);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  };

  const monthLabel = (monthKey: string) => {
    if (monthKey === "all") return "All months";
    const [yearPart, monthPart] = monthKey.split("-");
    const date = new Date(Number(yearPart), Number(monthPart) - 1, 1);
    return date.toLocaleString(undefined, { month: "short", year: "numeric" });
  };

  const availableMonths = useMemo(() => {
    const months = new Set<string>();
    transactions.forEach((transaction) => {
      months.add(monthKeyFromDate(transaction.date));
    });
    return Array.from(months).sort((a, b) => b.localeCompare(a));
  }, [transactions]);

  useEffect(() => {
    if (selectedMonth !== "all" && !availableMonths.includes(selectedMonth)) {
      setSelectedMonth(availableMonths[0] || "all");
    }
  }, [availableMonths, selectedMonth]);

  const selectedTransactions = useMemo(() => {
    if (selectedMonth === "all") return transactions;
    return transactions.filter((transaction) => {
      return monthKeyFromDate(transaction.date) === selectedMonth;
    });
  }, [transactions, selectedMonth]);

  const getOpeningBalancesForMonth = useMemo(() => {
    const bankOpen = year?.bankOpeningBalance || 0;
    const cashOpen = year?.cashOpeningBalance || 0;

    if (selectedMonth === "all") {
      return { bank: bankOpen, cash: cashOpen };
    }

    const priorTransactions = transactions.filter(
      (transaction) => monthKeyFromDate(transaction.date) < selectedMonth,
    );

    let bankBalance = bankOpen;
    let cashBalance = cashOpen;

    priorTransactions.forEach((transaction) => {
      const isBank =
        transaction.paymentMethod === "bank" ||
        transaction.paymentMethod === "cheque" ||
        transaction.paymentMethod === "upi";
      const targetBalance = isBank ? "bank" : "cash";

      if (targetBalance === "bank") bankBalance += cashEffect(transaction);
      else cashBalance += cashEffect(transaction);
    });

    return { bank: bankBalance, cash: cashBalance };
  }, [transactions, selectedMonth, year]);

  useEffect(() => {
    fetchData();
  }, [ownerId, societyId, yearId]);

  // Recalculate closing balances when opening balances or transactions change
  useEffect(() => {
    const bankTrans = selectedTransactions.filter(
      (t) =>
        t.paymentMethod === "bank" ||
        t.paymentMethod === "cheque" ||
        t.paymentMethod === "upi",
    );
    const cashTrans = selectedTransactions.filter(
      (t) => t.paymentMethod === "cash",
    );

    let bankBalance = getOpeningBalancesForMonth.bank;
    let cashBalance = getOpeningBalancesForMonth.cash;

    bankTrans.forEach((trans) => {
      bankBalance += cashEffect(trans);
    });

    cashTrans.forEach((trans) => {
      cashBalance += cashEffect(trans);
    });

    setBankClosingBalance(bankBalance);
    setCashClosingBalance(cashBalance);
  }, [getOpeningBalancesForMonth, selectedTransactions]);

  const fetchData = async () => {
    if (!ownerId || !societyId || !yearId) return;

    try {
      setLoading(true);

      // Fetch society
      const societyRef = ref(db, `societies/${societyId}`);
      const societySnapshot = await get(societyRef);
      if (societySnapshot.exists()) {
        setSociety(societySnapshot.val() as Society);
      }

      // Fetch financial year
      const yearRef = ref(db, `financialYears/${yearId}`);
      const yearSnapshot = await get(yearRef);
      let yearData: any = null;
      if (yearSnapshot.exists()) {
        yearData = yearSnapshot.val() as FinancialYear;
        setYear(yearData);
        setBankOpeningBalance(yearData.bankOpeningBalance || 0);
        setCashOpeningBalance(yearData.cashOpeningBalance || 0);
        setBankClosingBalance(yearData.bankClosingBalance || 0);
        setCashClosingBalance(yearData.cashClosingBalance || 0);
      }

      // The previous financial year (its closing should be this year's opening)
      let prev: (FinancialYear & { id: string }) | undefined;
      try {
        const years = await loadSocietyRecords<FinancialYear>("financialYears", societyId, ownerId);
        prev = yearData
          ? findPreviousYear(years, { id: yearId, year: yearData.year, createdAt: yearData.createdAt })
          : undefined;
      } catch {
        prev = undefined;
      }

      // Fetch transactions (this year and the previous one; cancelled receipts don't count)
      const records = activeEntries(
        await loadYearTransactions<Omit<Transaction, "id"> & { yearId?: string }>([yearId, prev?.id], ownerId),
      );
      const transData: Transaction[] = records
        .filter((t) => t.yearId === yearId)
        .map((value) => ({ ...value, date: value.date || Date.now() }));
      // Sort by date ascending
      transData.sort((a, b) => a.date - b.date);
      setTransactions(transData);

      if (prev) {
        const prevId = prev.id;
        const prevEntries = records
          .filter((t) => t.yearId === prevId)
          .map((t) => ({ ...t, amount: Number(t.amount) || 0 }));
        const closing = cashBalances(prevEntries, {
          bank: prev.bankOpeningBalance,
          cash: prev.cashOpeningBalance,
        });
        setPreviousClosing({ label: prev.year, ...closing });
      } else {
        setPreviousClosing(null);
      }

      // Calculate closing balances
      calculateAndSaveClosingBalances(transData, yearData);
    } catch (error) {
      console.error("Error fetching data:", error);
    } finally {
      setLoading(false);
    }
  };

  const calculateAndSaveClosingBalances = async (
    transData: Transaction[],
    yearData: any,
  ) => {
    const bankTrans = transData.filter(
      (t) =>
        t.paymentMethod === "bank" ||
        t.paymentMethod === "cheque" ||
        t.paymentMethod === "upi",
    );
    const cashTrans = transData.filter((t) => t.paymentMethod === "cash");

    const bankOpen = yearData?.bankOpeningBalance || 0;
    const cashOpen = yearData?.cashOpeningBalance || 0;

    let bankBalance = bankOpen;
    let cashBalance = cashOpen;

    bankTrans.forEach((trans) => {
      bankBalance += cashEffect(trans);
    });

    cashTrans.forEach((trans) => {
      cashBalance += cashEffect(trans);
    });

    setBankClosingBalance(bankBalance);
    setCashClosingBalance(cashBalance);
  };

  const handleSaveBalance = async (type: "bankOpening" | "cashOpening") => {
    if (!user || !yearId) return;

    setSavingBalance(true);
    try {
      const fieldName =
        type === "bankOpening" ? "bankOpeningBalance" : "cashOpeningBalance";
      const fieldValue =
        type === "bankOpening" ? bankOpeningBalance : cashOpeningBalance;
      const was = Number(year?.[fieldName]) || 0;

      await saveChanges(
        { [`financialYears/${yearId}/${fieldName}`]: fieldValue },
        {
          societyId,
          yearId,
          action: "update",
          entity: "opening",
          summary: `${type === "bankOpening" ? "Bank" : "Cash"} opening balance ${formatMoney(fieldValue)} (was ${formatMoney(was)})`,
          before: { [fieldName]: was },
          after: { [fieldName]: fieldValue },
        },
      );
      setYear((prev) => (prev ? { ...prev, [fieldName]: fieldValue } : prev));
      alert(
        `${type === "bankOpening" ? "Bank" : "Cash"} Opening Balance saved!`,
      );

      if (type === "bankOpening") {
        setEditingBankOpening(false);
      } else {
        setEditingCashOpening(false);
      }
    } catch (error) {
      console.error("Error saving balance:", error);
      alert(saveErrorMessage(error));
    } finally {
      setSavingBalance(false);
    }
  };

  const openingMismatch =
    previousClosing &&
    (Math.abs(previousClosing.bank - (Number(year?.bankOpeningBalance) || 0)) > 0.004 ||
      Math.abs(previousClosing.cash - (Number(year?.cashOpeningBalance) || 0)) > 0.004);

  const handleUsePreviousClosing = async () => {
    if (!previousClosing || !yearId) return;
    const ok = window.confirm(
      `Set this year's opening balances to FY ${previousClosing.label}'s closing?\n\n` +
        `Bank: ${formatMoney(previousClosing.bank)}\nCash: ${formatMoney(previousClosing.cash)}`,
    );
    if (!ok) return;
    setSavingBalance(true);
    try {
      await saveChanges(
        {
          [`financialYears/${yearId}/bankOpeningBalance`]: previousClosing.bank,
          [`financialYears/${yearId}/cashOpeningBalance`]: previousClosing.cash,
        },
        {
          societyId,
          yearId,
          action: "update",
          entity: "opening",
          summary: `Opening balances set to FY ${previousClosing.label}'s closing: bank ${formatMoney(previousClosing.bank)}, cash ${formatMoney(previousClosing.cash)}`,
          before: {
            bankOpeningBalance: Number(year?.bankOpeningBalance) || 0,
            cashOpeningBalance: Number(year?.cashOpeningBalance) || 0,
          },
          after: { bankOpeningBalance: previousClosing.bank, cashOpeningBalance: previousClosing.cash },
        },
      );
      setBankOpeningBalance(previousClosing.bank);
      setCashOpeningBalance(previousClosing.cash);
      setYear((prev) =>
        prev
          ? { ...prev, bankOpeningBalance: previousClosing.bank, cashOpeningBalance: previousClosing.cash }
          : prev,
      );
    } catch (error) {
      console.error("Error saving opening balances:", error);
      alert(saveErrorMessage(error));
    } finally {
      setSavingBalance(false);
    }
  };

  const getBankTransactions = () =>
    selectedTransactions.filter(
      (t) =>
        t.paymentMethod === "bank" ||
        t.paymentMethod === "cheque" ||
        t.paymentMethod === "upi",
    );

  const getCashTransactions = () =>
    selectedTransactions.filter((t) => t.paymentMethod === "cash");

  const calculateBankBalance = (index: number): number => {
    const bankTrans = getBankTransactions();
    let balance = getOpeningBalancesForMonth.bank;
    for (let i = 0; i <= index; i++) {
      const trans = bankTrans[i];
      balance += cashEffect(trans);
    }
    return balance;
  };

  const calculateCashBalance = (index: number): number => {
    const cashTrans = getCashTransactions();
    let balance = getOpeningBalancesForMonth.cash;
    for (let i = 0; i <= index; i++) {
      const trans = cashTrans[i];
      balance += cashEffect(trans);
    }
    return balance;
  };

  const getBankTotals = () => {
    const bankTrans = getBankTransactions();
    const income = bankTrans
      .filter((t) => !isMoneyOut(t))
      .reduce((sum, t) => sum + t.amount, 0);
    const expense = bankTrans
      .filter(isMoneyOut)
      .reduce((sum, t) => sum + t.amount, 0);
    return { income, expense };
  };

  const getCashTotals = () => {
    const cashTrans = getCashTransactions();
    const income = cashTrans
      .filter((t) => !isMoneyOut(t))
      .reduce((sum, t) => sum + t.amount, 0);
    const expense = cashTrans
      .filter(isMoneyOut)
      .reduce((sum, t) => sum + t.amount, 0);
    return { income, expense };
  };

  /** The bank book, the cash book and a summary for the chosen month, as a Word file. */
  const handleDownloadWord = () => {
    const period = selectedMonth === "all" ? "All months" : monthLabel(selectedMonth);
    const fy = year?.year || "";
    const societyName = society?.name || "Society";
    const totals = { bank: { open: 0, in: 0, out: 0, close: 0 }, cash: { open: 0, in: 0, out: 0, close: 0 } };
    const book = (key: "bank" | "cash", name: string, opening: number, list: ReturnType<typeof getBankTransactions>): ExcelTable => {
      let balance = opening;
      let received = 0;
      let paid = 0;
      const rows: ExcelCell[][] = [["", "", "", "Opening balance", null, null, opening]];
      list.forEach((t) => {
        balance += cashEffect(t);
        const out = isMoneyOut(t);
        if (out) paid += t.amount;
        else received += t.amount;
        const details =
          t.transactionType === "income"
            ? `${t.memberName || ""}${t.type === "debit" ? " (receipt reversed)" : ""}`
            : t.reason || "";
        rows.push([formatDate(t.date), t.receiptNumber || "", t.chequeNumber || "", details, out ? null : t.amount, out ? t.amount : null, balance]);
      });
      totals[key] = { open: opening, in: received, out: paid, close: balance };
      return {
        sheet: name,
        title: [societyName, `${name} – ${period}`, `Financial year ${fy}`],
        columns: [
          { header: "Date", width: 11 },
          { header: "Receipt no.", width: 10 },
          { header: "Cheque no.", width: 10 },
          { header: "Details", width: 34 },
          { header: "Received (₹)", money: true, width: 13 },
          { header: "Paid (₹)", money: true, width: 13 },
          { header: "Balance (₹)", money: true, width: 14 },
        ],
        rows,
        footer: [
          ["", "", "", "Total", received, paid, null],
          ["", "", "", "Closing balance", null, null, balance],
        ],
      };
    };
    const tables = [
      book("bank", "Bank book", getOpeningBalancesForMonth.bank, getBankTransactions()),
      book("cash", "Cash book", getOpeningBalancesForMonth.cash, getCashTransactions()),
    ];
    const line = (label: string, t: { open: number; in: number; out: number; close: number }): ExcelCell[] => [label, t.open, t.in, t.out, t.close];
    tables.unshift({
      sheet: "Summary",
      title: [societyName, `Cash and bank summary – ${period}`, `Financial year ${fy}`],
      columns: [
        { header: "", width: 18 },
        { header: "Opening (₹)", money: true },
        { header: "Received (₹)", money: true },
        { header: "Paid (₹)", money: true },
        { header: "Closing (₹)", money: true },
      ],
      rows: [line("Bank", totals.bank), line("Cash", totals.cash)],
      footer: [
        line("Total", {
          open: totals.bank.open + totals.cash.open,
          in: totals.bank.in + totals.cash.in,
          out: totals.bank.out + totals.cash.out,
          close: totals.bank.close + totals.cash.close,
        }),
      ],
    });
    downloadWord(tables, `${societyName} - Cash book - ${fy} - ${period}`.replace(/[\\/:*?"<>|]/g, "-"));
  };

  const handleDownloadXLSX = async () => {
    try {
      const bankTrans = getBankTransactions();
      const cashTrans = getCashTransactions();
      const bankTotals = getBankTotals();
      const cashTotals = getCashTotals();

      const workbook = new ExcelJS.Workbook();

      const center: Partial<Alignment> = {
        horizontal: "center",
        vertical: "middle",
      };

      const titleStyle: Partial<Style> = {
        font: { bold: true, size: 16 },
        alignment: center,
      };

      const subtitleStyle: Partial<Style> = {
        font: { bold: true, size: 12 },
        alignment: center,
      };

      /*
    BORDER STYLES
    */

      const headerBorder: Partial<Borders> = {
        top: { style: "thin" },
        bottom: { style: "thin" },
        left: { style: "thin" },
        right: { style: "thin" },
      };

      const verticalBorder: Partial<Borders> = {
        left: { style: "thin" },
        right: { style: "thin" },
      };

      const totalBorder: Partial<Borders> = {
        top: { style: "thin" },
        left: { style: "thin" },
        right: { style: "thin" },
      };

      const closingBorder: Partial<Borders> = {
        bottom: { style: "thin" },
        left: { style: "thin" },
        right: { style: "thin" },
      };

      /*
    HELPER → EMPTY ROW WITH VERTICAL BORDERS
    */

      const addEmptyBorderRow = (sheet: ExcelJS.Worksheet) => {
        const row = sheet.addRow(["", "", "", "", "", "", ""]);
        row.eachCell((cell) => {
          cell.border = verticalBorder;
        });
      };

      /*
    BUILD BANK / CASH SHEET
    */

      const buildSheet = (
        name: string,
        openingBalance: number,
        transactions: any[],
        totals: any,
        closingBalance: number,
      ) => {
        const sheet = workbook.addWorksheet(name);

        sheet.columns = [
          { width: 12 },
          { width: 14 },
          { width: 30 },
          { width: 14 },
          { width: 14 },
          { width: 16 },
        ];

        let r = 1;

        sheet.mergeCells(`A${r}:F${r}`);
        sheet.getCell(`A${r}`).value = society?.name;
        sheet.getCell(`A${r}`).style = titleStyle;
        r++;

        sheet.mergeCells(`A${r}:F${r}`);
        sheet.getCell(`A${r}`).value = name.toUpperCase();
        sheet.getCell(`A${r}`).style = subtitleStyle;
        r++;

        sheet.mergeCells(`A${r}:F${r}`);
        sheet.getCell(`A${r}`).value = `FINANCIAL YEAR: ${year?.year}`;
        sheet.getCell(`A${r}`).style = subtitleStyle;

        sheet.addRow([]);

        /*
      HEADER
      */

        const headerRow = sheet.addRow([
          "Date",
          "Receipt No",
          "Cheque No",
          "Details",
          "Debit (₹)",
          "Credit (₹)",
          "Balance (₹)",
        ]);

        headerRow.eachCell((c) => {
          c.border = headerBorder;
          c.font = { bold: true };
          c.alignment = center;
        });

        let balance = openingBalance;

        /*
      OPENING
      */

        const openRow = sheet.addRow([
          "",
          "",
          "",
          `${name.includes("Bank") ? "Bank" : "Cash"} Opening Balance`,
          "",
          "",
          openingBalance,
        ]);

        openRow.getCell(4).font = { bold: true };
        openRow.getCell(7).numFmt = "0.00";
        openRow.eachCell((c) => (c.border = verticalBorder));

        addEmptyBorderRow(sheet);

        /*
      TRANSACTIONS
      */

        transactions.forEach((t) => {
          balance += cashEffect(t);

          let details =
            t.transactionType === "income"
              ? `${t.memberName || ""}${t.type === "debit" ? " (receipt reversed)" : ""}`
              : t.reason || "";
          if (t.paymentMethod === "cheque" && t.chequeNumber) {
            details += ` (Cheque: ${t.chequeNumber})`;
          }

          const row = sheet.addRow([
            formatDate(t.date),
            t.receiptNumber || "",
            t.chequeNumber || "",
            details,
            isMoneyOut(t) ? t.amount : "",
            !isMoneyOut(t) ? t.amount : "",
            balance,
          ]);

          row.getCell(5).numFmt = "0.00";
          row.getCell(6).numFmt = "0.00";
          row.getCell(7).numFmt = "0.00";

          row.eachCell((c) => (c.border = verticalBorder));
        });

        addEmptyBorderRow(sheet);

        /*
      TOTAL
      */

        const totalRow = sheet.addRow([
          "",
          "",
          "",
          "Total",
          totals.expense,
          totals.income,
          "",
        ]);

        totalRow.getCell(4).font = { bold: true };
        totalRow.getCell(5).numFmt = "0.00";
        totalRow.getCell(6).numFmt = "0.00";

        totalRow.eachCell((c) => (c.border = totalBorder));

        /*
      CLOSING
      */

        const closingRow = sheet.addRow([
          "",
          "",
          "",
          `${name.includes("Bank") ? "Bank" : "Cash"} Closing Balance`,
          "",
          "",
          closingBalance,
        ]);

        closingRow.getCell(4).font = { bold: true };
        closingRow.getCell(7).numFmt = "0.00";

        closingRow.eachCell((c) => (c.border = closingBorder));
      };

      /*
    BANK
    */

      const reportSuffix =
        selectedMonth === "all" ? "All Months" : monthLabel(selectedMonth);

      buildSheet(
        `Bank Transactions (${reportSuffix})`,
        getOpeningBalancesForMonth.bank,
        bankTrans,
        bankTotals,
        bankClosingBalance,
      );

      /*
    CASH
    */

      buildSheet(
        `Cash Transactions (${reportSuffix})`,
        getOpeningBalancesForMonth.cash,
        cashTrans,
        cashTotals,
        cashClosingBalance,
      );

      /*
    SUMMARY SHEET
    */

      const summary = workbook.addWorksheet("Summary");

      summary.columns = [{ width: 30 }, { width: 18 }];

      summary.mergeCells("A1:B1");
      summary.getCell("A1").value = society?.name;
      summary.getCell("A1").style = titleStyle;

      summary.mergeCells("A2:B2");
      summary.getCell("A2").value = `SUMMARY (${reportSuffix})`;
      summary.getCell("A2").style = subtitleStyle;

      summary.mergeCells("A3:B3");
      summary.getCell("A3").value = `FINANCIAL YEAR: ${year?.year}`;
      summary.getCell("A3").style = subtitleStyle;

      summary.addRow([]);

      const summaryBorder: Partial<Borders> = {
        left: { style: "thin" },
        right: { style: "thin" },
        top: { style: "thin" },
        bottom: { style: "thin" },
      };

      const addSummary = (title: string, data: any) => {
        const titleRow = summary.addRow([title, ""]);
        titleRow.getCell(1).font = { bold: true };

        const rows = [
          ["Opening Balance", data.open],
          ["Income", data.income],
          ["Expense", data.expense],
          ["Closing Balance", data.close],
        ];

        rows.forEach((r) => {
          const row = summary.addRow(r);
          row.getCell(2).numFmt = "0.00";
          row.eachCell((c) => (c.border = summaryBorder));
        });

        summary.addRow([]);
      };

      addSummary("Bank Summary", {
        open: bankOpeningBalance,
        income: bankTotals.income,
        expense: bankTotals.expense,
        close: bankClosingBalance,
      });

      addSummary("Cash Summary", {
        open: cashOpeningBalance,
        income: cashTotals.income,
        expense: cashTotals.expense,
        close: cashClosingBalance,
      });

      addSummary("Total Summary", {
        open: bankOpeningBalance + cashOpeningBalance,
        income: bankTotals.income + cashTotals.income,
        expense: bankTotals.expense + cashTotals.expense,
        close: bankClosingBalance + cashClosingBalance,
      });

      const buffer = await workbook.xlsx.writeBuffer();

      saveAs(
        new Blob([buffer]),
        `${society?.name}-Cashbook-${year?.year}-${selectedMonth === "all" ? "All-Months" : selectedMonth}.xlsx`,
      );
    } catch (error) {
      console.error(error);
    }
  };

  const handleDownloadPDF = async () => {
    const element = document.getElementById("cashbook-content");
    if (!element) {
      alert("Cashbook content not found.");
      return;
    }

    try {
      const canvas = await html2canvas(element, {
        allowTaint: true,
        useCORS: true,
        logging: false,
        backgroundColor: "#ffffff",
      });

      const imgData = canvas.toDataURL("image/png");
      const pdf = new jsPDF({
        orientation: "landscape",
        unit: "mm",
        format: "a4",
      });

      const pdfWidth = pdf.internal.pageSize.getWidth();
      const pdfHeight = pdf.internal.pageSize.getHeight();
      const imgWidth = pdfWidth - 20;
      const imgHeight = (canvas.height * imgWidth) / canvas.width;
      let heightLeft = imgHeight;
      let position = 10;

      pdf.addImage(imgData, "PNG", 10, position, imgWidth, imgHeight);
      heightLeft -= pdfHeight - 20;

      while (heightLeft > 0) {
        position = heightLeft - imgHeight + 10;
        pdf.addPage();
        pdf.addImage(imgData, "PNG", 10, position, imgWidth, imgHeight);
        heightLeft -= pdfHeight - 20;
      }

      const filename = `${society?.name || "Cashbook"}-${year?.year || "Report"}-${selectedMonth === "all" ? "All-Months" : selectedMonth}.pdf`;
      pdf.save(filename);
    } catch (error) {
      console.error("PDF Error:", error);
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

  const bankTrans = getBankTransactions();
  const cashTrans = getCashTransactions();
  const bankTotals = getBankTotals();
  const cashTotals = getCashTotals();

  const periodLabel = monthLabel(selectedMonth);
  const openingHint = (yearOpening: number) =>
    selectedMonth === "all"
      ? "Opening of the year"
      : `Balance at the start of ${periodLabel} · year opening ${formatMoney(yearOpening)}`;
  const totalClosing = bankClosingBalance + cashClosingBalance;

  return (
    <div className="page">
      <PageHeader
        title="Cashbook"
        description="Bank and cash book with running balances. Choose a month to see or export just that month."
        actions={
          <>
            <button
              type="button"
              onClick={handleDownloadWord}
              className="btn btn-secondary"
              title={`Download a Word file for ${periodLabel}`}
            >
              <Icon name="file" />
              <span>
                <span className="sr-only">Download </span>Word ({periodLabel})
              </span>
            </button>
            <AutoDownload run={handleDownloadWord} />
            <button
              type="button"
              onClick={handleDownloadXLSX}
              className="btn btn-secondary"
              title={`Download Excel for ${periodLabel}`}
            >
              <Icon name="download" />
              <span>
                <span className="sr-only">Download </span>Excel ({periodLabel})
              </span>
            </button>
            <button
              type="button"
              onClick={handleDownloadPDF}
              className="btn btn-secondary"
              title={`Download PDF for ${periodLabel}`}
            >
              <Icon name="download" />
              <span>
                <span className="sr-only">Download </span>PDF ({periodLabel})
              </span>
            </button>
          </>
        }
      />

      <div className="space-y-6">
        {/* Month */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:gap-6">
          <div className="w-full sm:w-60 sm:shrink-0">
            <Field label="Month">
              <SearchableSelect
                value={selectedMonth}
                onChange={setSelectedMonth}
                options={[
                  { value: "all", label: "All months" },
                  ...availableMonths.map((monthKey) => ({
                    value: monthKey,
                    label: monthLabel(monthKey),
                  })),
                ]}
                placeholder="All months"
                searchPlaceholder="Search months..."
                emptyText="No months found"
              />
            </Field>
          </div>
          <p className="text-sm text-slate-500 sm:pb-2.5">
            Cheque and UPI entries go to the bank book, cash entries to the
            cash book. Debit = money paid out, credit = money received.
          </p>
        </div>

        {openingMismatch && previousClosing && (
          <Alert
            tone="warning"
            title={`Opening balances don't match FY ${previousClosing.label}'s closing`}
            action={
              canEdit ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={savingBalance}
                  onClick={handleUsePreviousClosing}
                >
                  Use last year&apos;s closing
                </button>
              ) : undefined
            }
          >
            Last year closed with bank {formatMoney(previousClosing.bank)} and cash{" "}
            {formatMoney(previousClosing.cash)}. This year opens with bank{" "}
            {formatMoney(Number(year?.bankOpeningBalance) || 0)} and cash{" "}
            {formatMoney(Number(year?.cashOpeningBalance) || 0)}.
          </Alert>
        )}

        {/* Opening balances */}
        <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
          <OpeningBalanceCard
            label="Bank opening balance"
            icon="bank"
            amount={getOpeningBalancesForMonth.bank}
            hint={openingHint(year?.bankOpeningBalance || 0)}
            editing={editingBankOpening}
            value={bankOpeningBalance}
            inputId="bank-opening-balance"
            saving={savingBalance}
            onEdit={canEdit ? () => setEditingBankOpening(true) : undefined}
            onChange={(value) => setBankOpeningBalance(parseFloat(value) || 0)}
            onSave={() => handleSaveBalance("bankOpening")}
            onCancel={() => setEditingBankOpening(false)}
          />
          <OpeningBalanceCard
            label="Cash opening balance"
            icon="cash"
            amount={getOpeningBalancesForMonth.cash}
            hint={openingHint(year?.cashOpeningBalance || 0)}
            editing={editingCashOpening}
            value={cashOpeningBalance}
            inputId="cash-opening-balance"
            saving={savingBalance}
            onEdit={canEdit ? () => setEditingCashOpening(true) : undefined}
            onChange={(value) => setCashOpeningBalance(parseFloat(value) || 0)}
            onSave={() => handleSaveBalance("cashOpening")}
            onCancel={() => setEditingCashOpening(false)}
          />
        </div>

        {/* Bank and cash books – this block is what the PDF captures */}
        <div id="cashbook-content" className="space-y-6">
          <BookSection
            title="Bank book"
            description={`${periodLabel} · cheque and UPI entries`}
          >
            <BookTable
              entries={bankTrans}
              opening={getOpeningBalancesForMonth.bank}
              totals={bankTotals}
              closing={bankClosingBalance}
              balanceAt={calculateBankBalance}
              emptyText="No bank entries for this period"
            />
          </BookSection>

          <BookSection
            title="Cash book"
            description={`${periodLabel} · cash entries`}
          >
            <BookTable
              entries={cashTrans}
              opening={getOpeningBalancesForMonth.cash}
              totals={cashTotals}
              closing={cashClosingBalance}
              balanceAt={calculateCashBalance}
              emptyText="No cash entries for this period"
            />
          </BookSection>
        </div>

        {/* Summary */}
        <div>
          <h2 className="mb-3 text-base font-semibold text-slate-900">
            Closing balances · {periodLabel}
          </h2>
          <div className="grid gap-3 sm:gap-4 md:grid-cols-3">
            <StatCard
              label="Bank"
              value={formatMoney(bankClosingBalance)}
              tone={bankClosingBalance < 0 ? "red" : "default"}
              icon="bank"
            >
              <SummaryLines
                opening={getOpeningBalancesForMonth.bank}
                income={bankTotals.income}
                expense={bankTotals.expense}
              />
            </StatCard>
            <StatCard
              label="Cash"
              value={formatMoney(cashClosingBalance)}
              tone={cashClosingBalance < 0 ? "red" : "default"}
              icon="cash"
            >
              <SummaryLines
                opening={getOpeningBalancesForMonth.cash}
                income={cashTotals.income}
                expense={cashTotals.expense}
              />
            </StatCard>
            <StatCard
              label="Total (bank + cash)"
              value={formatMoney(totalClosing)}
              tone={totalClosing < 0 ? "red" : "blue"}
              icon="wallet"
            >
              <SummaryLines
                opening={
                  getOpeningBalancesForMonth.bank +
                  getOpeningBalancesForMonth.cash
                }
                income={bankTotals.income + cashTotals.income}
                expense={bankTotals.expense + cashTotals.expense}
              />
            </StatCard>
          </div>
        </div>
      </div>
    </div>
  );
}
