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
import { BankAccountDialog } from "@/components/BankAccountDialog";
import { BookTable } from "@/components/BookTable";
import { BooksPrint } from "@/components/BooksPrint";
import { CashCount } from "@/components/CashCount";
import { Icon, type IconName } from "@/components/Icon";
import { Alert, Field, PageHeader, PageLoader, StatCard } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import ExcelJS, { Alignment, Style, Borders } from "exceljs";
import { saveAs } from "file-saver";
import { formatDate } from "@/lib/dateFormat";
import { downloadWord } from "@/lib/docx";
import { type ExcelCell, type ExcelTable, sheetName } from "@/lib/tableExcel";
import { AutoDownload } from "@/components/AutoDownload";
import { type ChartConfig, chartOfYear } from "@/lib/accounts";
import {
  type BankAccount,
  type BankYear,
  MAIN_BANK,
  bankAccounts,
  bankAccountsOf,
  bankBalances,
  bankIdOf,
  bankOpeningPath,
  bankOpenings,
  openingsFromLastYear,
} from "@/lib/banks";
import { type Book, bookOf, entryDetails, entryNumber, isMoneyOut, monthKey, monthlyBooks } from "@/lib/books";
import { cashBalances } from "@/lib/cash";
import { findPreviousYear, getFinancialYearRange } from "@/lib/memberDues";
import { normaliseSociety } from "@/lib/society";
import { societyOfBooks } from "@/lib/lockedYear";

interface Transaction {
  id: string;
  date: number;
  receiptNumber?: string;
  memberName: string;
  type: "debit" | "credit";
  paymentMethod: string;
  bankId?: string | null;
  amount: number;
  reason?: string;
  incomeType?: string;
  expenseType?: string;
  transactionType: "income" | "expense";
  chequeNumber?: string;
}

interface FinancialYear extends BankYear {
  year: string;
  createdAt?: number;
  societyId?: string;
  userId?: string;
  cashOpeningBalance?: number;
  lock?: unknown;
  chartSnapshot?: ChartConfig | null;
}

interface Society {
  name: string;
  address: string;
  bankName?: string;
  bankAccountNumber?: string;
  accounts?: ChartConfig;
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

function OpeningBalanceCard({
  label,
  icon,
  amount,
  hint,
  help,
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
  /** Where the figure is copied from. */
  help: string;
  editing: boolean;
  /** As typed: a number only once it is saved. */
  value: string;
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
            hint={help}
          >
            <input
              id={inputId}
              type="number"
              step="0.01"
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
  const [bankOpeningBalance, setBankOpeningBalance] = useState("");
  const [cashOpeningBalance, setCashOpeningBalance] = useState("");
  const [editingBankOpening, setEditingBankOpening] = useState(false);
  const [editingCashOpening, setEditingCashOpening] = useState(false);
  const [savingBalance, setSavingBalance] = useState(false);
  const [selectedMonth, setSelectedMonth] = useState<string>("all");
  /** Closing balances of the year before, to check this year's openings. */
  const [previousClosing, setPreviousClosing] = useState<{
    label: string;
    /** Bank account id → amount. */
    banks: Record<string, number>;
    cash: number;
  } | null>(null);
  /** The bank account being changed; `account: null` adds one. */
  const [bankDialog, setBankDialog] = useState<{ account: BankAccount | null } | null>(null);
  const [counting, setCounting] = useState(false);
  const { user } = useAuth();
  const { ownerId, canEdit, reload } = useYearAccess();

  const monthLabel = (monthKey: string) => {
    if (monthKey === "all") return "All months";
    const [yearPart, monthPart] = monthKey.split("-");
    const date = new Date(Number(yearPart), Number(monthPart) - 1, 1);
    return date.toLocaleString(undefined, { month: "short", year: "numeric" });
  };

  const availableMonths = useMemo(() => {
    const months = new Set<string>();
    transactions.forEach((transaction) => {
      months.add(monthKey(transaction.date));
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
      return monthKey(transaction.date) === selectedMonth;
    });
  }, [transactions, selectedMonth]);

  const openings = useMemo(() => bankOpenings(year), [year]);

  /** Every bank account with its book, and the cash book, for the chosen period. */
  const { banks, cashBook } = useMemo(() => {
    const prior =
      selectedMonth === "all"
        ? []
        : transactions.filter((t) => monthKey(t.date) < selectedMonth);
    const bankOpen = bankBalances(prior, openings);
    return {
      banks: bankAccountsOf(chartOfYear(year, society?.accounts), transactions, openings, previousClosing?.banks).map(
        (bank) => ({
          ...bank,
          book: bookOf(
            selectedTransactions.filter((t) => bankIdOf(t) === bank.id),
            bankOpen[bank.id] || 0,
          ),
        }),
      ),
      cashBook: bookOf(
        selectedTransactions.filter((t) => t.paymentMethod === "cash"),
        cashBalances(prior, { cash: year?.cashOpeningBalance }).cash,
      ),
    };
  }, [transactions, selectedTransactions, selectedMonth, year, society, openings, previousClosing]);
  const severalBanks = banks.length > 1;
  const bankBookTitle = (bank: BankAccount) => (severalBanks ? `Bank book – ${bank.name}` : "Bank book");

  /** All bank accounts and the cash together. */
  const total = [...banks.map((b) => b.book), cashBook].reduce(
    (sum, b) => ({
      opening: sum.opening + b.opening,
      income: sum.income + b.income,
      expense: sum.expense + b.expense,
      closing: sum.closing + b.closing,
    }),
    { opening: 0, income: 0, expense: 0, closing: 0 },
  );

  useEffect(() => {
    fetchData();
  }, [ownerId, societyId, yearId]);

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
      let yearData: FinancialYear | null = null;
      if (yearSnapshot.exists()) {
        yearData = yearSnapshot.val() as FinancialYear;
        setYear(yearData);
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
        setPreviousClosing({
          label: prev.year,
          banks: bankBalances(prevEntries, bankOpenings(prev)),
          cash: cashBalances(prevEntries, { cash: prev.cashOpeningBalance }).cash,
        });
      } else {
        setPreviousClosing(null);
      }
    } catch (error) {
      console.error("Error fetching data:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleSaveBalance = async (type: "bankOpening" | "cashOpening") => {
    if (!user || !yearId) return;

    setSavingBalance(true);
    try {
      const fieldName =
        type === "bankOpening" ? "bankOpeningBalance" : "cashOpeningBalance";
      const typed = Number(type === "bankOpening" ? bankOpeningBalance : cashOpeningBalance);
      const fieldValue = Math.round((typed || 0) * 100) / 100;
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

  /** Last year's closing next to this year's opening, for each account and the cash. */
  const carried = previousClosing ? openingsFromLastYear(openings, previousClosing.banks) : {};
  const openingCheck = previousClosing
    ? [
        ...banks
          .filter((b) => b.id in carried)
          .map((b) => ({
            name: severalBanks ? b.name : "bank",
            path: bankOpeningPath(yearId, b.id),
            last: carried[b.id],
            now: openings[b.id] || 0,
          })),
        {
          name: "cash",
          path: `financialYears/${yearId}/cashOpeningBalance`,
          last: previousClosing.cash,
          now: Number(year?.cashOpeningBalance) || 0,
        },
      ]
    : [];
  const openingMismatch = openingCheck.some((c) => Math.abs(c.last - c.now) > 0.004);
  /** "bank ₹10.00 and cash ₹5.00" */
  const openingWords = (key: "last" | "now") => {
    const parts = openingCheck.map((c) => `${c.name} ${formatMoney(c[key])}`);
    return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts.join("");
  };

  const handleUsePreviousClosing = async () => {
    if (!previousClosing || !yearId) return;
    const ok = window.confirm(
      `Set this year's opening balances to FY ${previousClosing.label}'s closing?\n\n` +
        openingCheck
          .map((c) => `${c.name.charAt(0).toUpperCase()}${c.name.slice(1)}: ${formatMoney(c.last)}`)
          .join("\n"),
    );
    if (!ok) return;
    const fields = (key: "last" | "now") =>
      Object.fromEntries(openingCheck.map((c) => [severalBanks ? c.name : `${c.name}OpeningBalance`, c[key]]));
    setSavingBalance(true);
    try {
      await saveChanges(Object.fromEntries(openingCheck.map((c) => [c.path, c.last])), {
        societyId,
        yearId,
        action: "update",
        entity: "opening",
        summary: `Opening balances set to FY ${previousClosing.label}'s closing: ${openingCheck
          .map((c) => `${c.name} ${formatMoney(c.last)}`)
          .join(", ")}`,
        before: fields("now"),
        after: fields("last"),
      });
      const { [MAIN_BANK]: main = openings[MAIN_BANK], ...others } = carried;
      setYear((prev) =>
        prev
          ? {
              ...prev,
              bankOpeningBalance: main,
              bankOpenings: { ...prev.bankOpenings, ...others },
              cashOpeningBalance: previousClosing.cash,
            }
          : prev,
      );
    } catch (error) {
      console.error("Error saving opening balances:", error);
      alert(saveErrorMessage(error));
    } finally {
      setSavingBalance(false);
    }
  };

  /** A locked year keeps the name and address it was printed with. */
  const profile = societyOfBooks(chartOfYear(year, society?.accounts), normaliseSociety(society));

  /** The bank books, the cash book and a summary for the chosen month, as a Word file. */
  const handleDownloadWord = () => {
    const period = selectedMonth === "all" ? "All months" : monthLabel(selectedMonth);
    const fy = year?.year || "";
    const societyName = profile.name || "Society";
    const table = (name: string, book: Book): ExcelTable => {
      const rows: ExcelCell[][] = [["", "", "", "Opening balance", null, null, book.opening]];
      book.entries.forEach((t, i) => {
        const out = isMoneyOut(t);
        rows.push([formatDate(t.date), entryNumber(t), t.chequeNumber || "", entryDetails(t), out ? t.amount : null, out ? null : t.amount, book.balances[i]]);
      });
      return {
        sheet: name,
        title: [societyName, `${name} – ${period}`, `Financial year ${fy}`],
        columns: [
          { header: "Date", width: 11 },
          { header: "Receipt / voucher no.", width: 10 },
          { header: "Cheque no.", width: 10 },
          { header: "Details", width: 34 },
          { header: "Paid (₹)", money: true, width: 13 },
          { header: "Received (₹)", money: true, width: 13 },
          { header: "Balance (₹)", money: true, width: 14 },
        ],
        rows,
        footer: [
          ["", "", "", "Total", book.expense, book.income, null],
          ["", "", "", "Closing balance", null, null, book.closing],
        ],
      };
    };
    const tables = [...banks.map((b) => table(bankBookTitle(b), b.book)), table("Cash book", cashBook)];
    const line = (label: string, b: Omit<Book, "entries" | "balances">): ExcelCell[] => [label, b.opening, b.expense, b.income, b.closing];
    tables.unshift({
      sheet: "Summary",
      title: [societyName, `Cash and bank summary – ${period}`, `Financial year ${fy}`],
      columns: [
        { header: "", width: 18 },
        { header: "Opening (₹)", money: true },
        { header: "Paid (₹)", money: true },
        { header: "Received (₹)", money: true },
        { header: "Closing (₹)", money: true },
      ],
      rows: [...banks.map((b) => line(b.name, b.book)), line("Cash", cashBook)],
      footer: [line("Total", total)],
    });
    downloadWord(tables, `${societyName} - Cash book - ${fy} - ${period}`.replace(/[\\/:*?"<>|]/g, "-"));
  };

  const handleDownloadXLSX = async () => {
    try {
      const workbook = new ExcelJS.Workbook();
      const usedNames = new Set<string>();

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

      const buildSheet = (wanted: string, title: string, label: string, book: Book) => {
        const sheet = workbook.addWorksheet(sheetName(wanted, usedNames));

        sheet.columns = [
          { width: 12 },
          { width: 13 },
          { width: 12 },
          { width: 42 },
          { width: 15 },
          { width: 15 },
          { width: 16 },
        ];

        let r = 1;

        sheet.mergeCells(`A${r}:G${r}`);
        sheet.getCell(`A${r}`).value = profile.name;
        sheet.getCell(`A${r}`).style = titleStyle;
        r++;

        sheet.mergeCells(`A${r}:G${r}`);
        sheet.getCell(`A${r}`).value = title.toUpperCase();
        sheet.getCell(`A${r}`).style = subtitleStyle;
        r++;

        sheet.mergeCells(`A${r}:G${r}`);
        sheet.getCell(`A${r}`).value = `FINANCIAL YEAR: ${year?.year}`;
        sheet.getCell(`A${r}`).style = subtitleStyle;

        sheet.addRow([]);

        /*
      HEADER
      */

        const headerRow = sheet.addRow([
          "Date",
          "Receipt / Voucher No",
          "Cheque No",
          "Details",
          "Paid (₹)",
          "Received (₹)",
          "Balance (₹)",
        ]);

        headerRow.eachCell((c) => {
          c.border = headerBorder;
          c.font = { bold: true };
          c.alignment = { ...center, wrapText: true };
        });

        /*
      OPENING
      */

        const openRow = sheet.addRow([
          "",
          "",
          "",
          `${label} Opening Balance`,
          "",
          "",
          book.opening,
        ]);

        openRow.getCell(4).font = { bold: true };
        openRow.getCell(7).numFmt = "0.00";
        openRow.eachCell((c) => (c.border = verticalBorder));

        addEmptyBorderRow(sheet);

        /*
      TRANSACTIONS
      */

        book.entries.forEach((t, i) => {
          let details = entryDetails(t);
          if (t.paymentMethod === "cheque" && t.chequeNumber) {
            details += ` (Cheque: ${t.chequeNumber})`;
          }

          const row = sheet.addRow([
            formatDate(t.date),
            entryNumber(t),
            t.chequeNumber || "",
            details,
            isMoneyOut(t) ? t.amount : "",
            !isMoneyOut(t) ? t.amount : "",
            book.balances[i],
          ]);

          row.alignment = { vertical: "top" };
          row.getCell(4).alignment = { vertical: "top", wrapText: true };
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
          book.expense,
          book.income,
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
          `${label} Closing Balance`,
          "",
          "",
          book.closing,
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

      banks.forEach((b) => {
        const title = severalBanks
          ? `${b.name} – Bank Transactions (${reportSuffix})`
          : `Bank Transactions (${reportSuffix})`;
        buildSheet(severalBanks ? b.name : title, title, b.name, b.book);
      });

      /*
    CASH
    */

      const cashTitle = `Cash Transactions (${reportSuffix})`;
      buildSheet(cashTitle, cashTitle, "Cash", cashBook);

      /*
    SUMMARY SHEET
    */

      const summary = workbook.addWorksheet(sheetName("Summary", usedNames));

      summary.columns = [{ width: 30 }, { width: 18 }];

      summary.mergeCells("A1:B1");
      summary.getCell("A1").value = profile.name;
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

      const addSummary = (title: string, data: Omit<Book, "entries" | "balances">) => {
        const titleRow = summary.addRow([title, ""]);
        titleRow.getCell(1).font = { bold: true };

        const rows = [
          ["Opening Balance", data.opening],
          ["Income", data.income],
          ["Expense", data.expense],
          ["Closing Balance", data.closing],
        ];

        rows.forEach((r) => {
          const row = summary.addRow(r);
          row.getCell(2).numFmt = "0.00";
          row.eachCell((c) => (c.border = summaryBorder));
        });

        summary.addRow([]);
      };

      banks.forEach((b) => addSummary(`${b.name} Summary`, b.book));
      addSummary("Cash Summary", cashBook);
      addSummary("Total Summary", total);

      const buffer = await workbook.xlsx.writeBuffer();

      saveAs(
        new Blob([buffer]),
        `${profile.name}-Cashbook-${year?.year}-${selectedMonth === "all" ? "All-Months" : selectedMonth}.xlsx`,
      );
    } catch (error) {
      console.error(error);
    }
  };

  /** The books on paper: month by month, as in the year-end report. */
  const printed = useMemo(() => {
    const range = getFinancialYearRange(year?.year);
    if (!range) return [];
    return monthlyBooks({
      entries: transactions,
      banks: banks.filter((b) => banks.length === 1 || openings[b.id] || transactions.some((t) => bankIdOf(t) === b.id)),
      openings,
      cashOpening: Number(year?.cashOpeningBalance) || 0,
      start: range.start,
      end: range.end - 1,
    }).filter((m) =>
      selectedMonth === "all" ? m.cash.entries.length > 0 || m.banks.some((b) => b.book.entries.length > 0) : m.month === selectedMonth,
    );
  }, [year, transactions, banks, openings, selectedMonth]);

  if (loading) {
    return (
      <div className="page">
        <PageLoader />
      </div>
    );
  }

  const periodLabel = monthLabel(selectedMonth);
  const openingHint = (yearOpening: number) =>
    selectedMonth === "all"
      ? "Opening of the year"
      : `Balance at the start of ${periodLabel} · year opening ${formatMoney(yearOpening)}`;
  const societyBanks = bankAccounts(society?.accounts);

  return (
    <>
    <div className="page no-print">
      <PageHeader
        title="Cash book"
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
              onClick={() => window.print()}
              className="btn btn-secondary"
              title="Opens the print window: choose “Save as PDF” there"
            >
              <Icon name="download" />
              <span>PDF ({periodLabel})</span>
            </button>
            <button type="button" onClick={() => window.print()} className="btn btn-primary">
              <Icon name="printer" />
              <span>Print ({periodLabel})</span>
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
            cash book.
          </p>
          <button type="button" className="btn btn-secondary sm:ml-auto" onClick={() => setCounting(true)}>
            <Icon name="cash" /> Count the cash
          </button>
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
            Last year closed with {openingWords("last")}. This year opens with {openingWords("now")}.
          </Alert>
        )}

        {/* Opening balances */}
        <div>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">Opening balances</h2>
            {canEdit && (
              <button type="button" className="btn btn-secondary" onClick={() => setBankDialog({ account: null })}>
                <Icon name="plus" /> Add bank account
              </button>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
            {banks.map((b) => (
              <OpeningBalanceCard
                key={b.id}
                label={`${b.name} opening balance`}
                icon="bank"
                amount={b.book.opening}
                hint={`${b.number ? `A/c ${b.number} · ` : ""}${openingHint(openings[b.id] || 0)}`}
                help="Copy the bank balance from last year's balance sheet (31 March), not from the passbook. Cheques the bank had not passed by then are entered under Bank check. Type a minus for an overdraft."
                editing={!severalBanks && editingBankOpening}
                value={bankOpeningBalance}
                inputId="bank-opening-balance"
                saving={savingBalance}
                onEdit={
                  !canEdit || !societyBanks.some((x) => x.id === b.id)
                    ? undefined
                    : severalBanks
                      ? () => setBankDialog({ account: b })
                      : () => {
                          setBankOpeningBalance(String(Number(year?.bankOpeningBalance) || 0));
                          setEditingBankOpening(true);
                        }
                }
                onChange={setBankOpeningBalance}
                onSave={() => handleSaveBalance("bankOpening")}
                onCancel={() => setEditingBankOpening(false)}
              />
            ))}
            <OpeningBalanceCard
              label="Cash opening balance"
              icon="cash"
              amount={cashBook.opening}
              hint={openingHint(year?.cashOpeningBalance || 0)}
              help="Copy the cash in hand from last year's balance sheet (31 March)."
              editing={editingCashOpening}
              value={cashOpeningBalance}
              inputId="cash-opening-balance"
              saving={savingBalance}
              onEdit={
                canEdit
                  ? () => {
                      setCashOpeningBalance(String(Number(year?.cashOpeningBalance) || 0));
                      setEditingCashOpening(true);
                    }
                  : undefined
              }
              onChange={setCashOpeningBalance}
              onSave={() => handleSaveBalance("cashOpening")}
              onCancel={() => setEditingCashOpening(false)}
            />
          </div>
        </div>

        {/* Bank and cash books */}
        <div className="space-y-6">
          {banks.map((b) => (
            <BookSection
              key={b.id}
              title={bankBookTitle(b)}
              description={`${periodLabel} · cheque and UPI entries`}
            >
              <BookTable book={b.book} emptyText="No bank entries for this period" />
            </BookSection>
          ))}

          <BookSection
            title="Cash book"
            description={`${periodLabel} · cash entries`}
          >
            <BookTable book={cashBook} emptyText="No cash entries for this period" />
          </BookSection>
        </div>

        {/* Summary */}
        <div>
          <h2 className="mb-3 text-base font-semibold text-slate-900">
            Closing balances · {periodLabel}
          </h2>
          <div className="grid gap-3 sm:gap-4 md:grid-cols-3">
            {banks.map((b) => (
              <StatCard
                key={b.id}
                label={b.name}
                value={formatMoney(b.book.closing)}
                tone={b.book.closing < 0 ? "red" : "default"}
                icon="bank"
              >
                <SummaryLines {...b.book} />
              </StatCard>
            ))}
            <StatCard
              label="Cash"
              value={formatMoney(cashBook.closing)}
              tone={cashBook.closing < 0 ? "red" : "default"}
              icon="cash"
            >
              <SummaryLines {...cashBook} />
            </StatCard>
            <StatCard
              label="Total (bank + cash)"
              value={formatMoney(total.closing)}
              tone={total.closing < 0 ? "red" : "blue"}
              icon="wallet"
            >
              <SummaryLines {...total} />
            </StatCard>
          </div>
        </div>
      </div>

      {bankDialog && ownerId && (
        <BankAccountDialog
          account={bankDialog.account}
          banks={societyBanks}
          year={year}
          present={{ name: society?.bankName, number: society?.bankAccountNumber }}
          societyId={societyId}
          yearId={yearId}
          ownerId={ownerId}
          onClose={() => setBankDialog(null)}
          onSaved={() => {
            setBankDialog(null);
            fetchData();
            reload();
          }}
        />
      )}
    </div>
    {counting ? (
      <CashCount
        society={profile}
        yearLabel={year?.year || ""}
        entries={transactions}
        opening={Number(year?.cashOpeningBalance) || 0}
        auditHref={`/society/${societyId}/year/${yearId}/audit`}
        onClose={() => setCounting(false)}
      />
    ) : (
      <BooksPrint society={profile} yearLabel={year?.year || ""} period={periodLabel} months={printed} />
    )}
    </>
  );
}
