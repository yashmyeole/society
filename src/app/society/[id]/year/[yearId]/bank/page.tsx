"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { DatePicker } from "@/components/DatePicker";
import { DocumentHeader } from "@/components/DocumentHeader";
import { Alert, Badge, EmptyState, Field, PageHeader, PageLoader, Section } from "@/components/ui";
import { useAuth } from "@/context/AuthContext";
import { useYearAccess } from "@/context/SocietyAccess";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { MAIN_BANK, bankAccountsOf, bankOpenings, bankStatementsOf, bankStatementsPath } from "@/lib/banks";
import {
  type OpeningItem,
  type ReconItem,
  type StatementLine,
  type StatementMatch,
  bankItems,
  clearsSameDay,
  matchStatement,
  monthEnd,
  monthEndBalances,
  parseCsv,
  readStatement,
  reconcile,
} from "@/lib/brs";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { formatMoney, monthName } from "@/lib/format";
import { getFinancialYearRange } from "@/lib/memberDues";
import { monthKey, yearMonths } from "@/lib/reports";
import { fileName } from "@/lib/tableExcel";
import { type FileKind, saveTables } from "@/lib/reportFiles";
import { AutoDownload } from "@/components/AutoDownload";
import { chartFor } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

const footerClass = "flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end";

const METHOD: Record<string, string> = { cheque: "Cheque", upi: "UPI", bank: "Bank transfer" };

/** Last month that has ended, else the year's first month. */
function defaultMonth(months: number[], now: number): number | null {
  if (!months.length) return null;
  const ended = [...months].reverse().find((m) => monthEnd(m) < now);
  return ended ?? months[0];
}

interface ImportResult {
  fileName: string;
  lines: StatementLine[];
  matches: StatementMatch[];
  unmatchedLines: StatementLine[];
  balances: Array<{ key: string; month: number; date: number; balance: number }>;
}

export default function BankReconciliationPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const data = useYearData(societyId, yearId);
  const { user } = useAuth();
  const { canEdit } = useYearAccess();
  const [now] = useState(() => Date.now());

  const months = useMemo(() => yearMonths(data.year?.year), [data.year]);
  const [month, setMonth] = useState<number | null>(null);
  const selectedMonth = month ?? defaultMonth(months, now);
  const key = selectedMonth !== null ? monthKey(selectedMonth) : "";
  const asOf = selectedMonth !== null ? monthEnd(selectedMonth) : 0;
  const range = getFinancialYearRange(data.year?.year);

  const allOpeningItems: OpeningItem[] = useMemo(
    () =>
      Object.entries(data.year?.brsOpening || {}).map(([id, v]) => ({
        ...v,
        id,
        amount: Number(v.amount) || 0,
      })),
    [data.year],
  );
  const chart = chartFor(data);
  /** Every bank account, reconciled on the chosen date. */
  const accounts = useMemo(() => {
    const openings = bankOpenings(data.year);
    return bankAccountsOf(chart, data.transactions, openings).map((bank) => {
      const items = bankItems(
        data.transactions,
        data.previousTransactions,
        allOpeningItems,
        range?.start ?? 0,
        bank.id,
      );
      const saved = key ? bankStatementsOf(data.year, bank.id)?.[key] : undefined;
      const recon = reconcile({
        items,
        openingBalance: openings[bank.id] || 0,
        asOf,
        statementBalance: saved ? Number(saved.balance) : null,
      });
      return { bank, items, saved, recon };
    });
  }, [chart, data.year, data.transactions, data.previousTransactions, allOpeningItems, range?.start, key, asOf]);
  const severalBanks = accounts.length > 1;
  const [bankId, setBankId] = useState(MAIN_BANK);
  const { bank, items, saved, recon } = accounts.find((a) => a.bank.id === bankId) || accounts[0];
  const savedBalances = bankStatementsOf(data.year, bank.id);
  const openingItems = allOpeningItems.filter((o) => (o.bankId || MAIN_BANK) === bank.id);
  /** Added to titles and the activity log when there is more than one account. */
  const ofBank = severalBanks ? ` – ${bank.name}` : "";
  const monthStart = selectedMonth ?? 0;
  const clearedThisMonth = useMemo(
    () => items.filter((i) => i.clearedOn !== null && i.clearedOn >= monthStart && i.clearedOn <= asOf),
    [items, monthStart, asOf],
  );
  const outstanding = useMemo(
    () => [...recon.unpresented, ...recon.uncredited].sort((a, b) => a.date - b.date),
    [recon],
  );

  // ---- statement balance ---------------------------------------------------
  const [balanceInput, setBalanceInput] = useState<{ key: string; value: string } | null>(null);
  const balanceText = balanceInput?.key === key ? balanceInput.value : saved ? String(saved.balance) : "";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const saveBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || selectedMonth === null) return;
    const text = balanceText.replace(/,/g, "").trim();
    const value = text === "" ? null : Number(text);
    if (value !== null && Number.isNaN(value)) {
      setError("Enter the closing balance shown on the bank statement, e.g. 367227.97 (use − for an overdraft).");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const record =
        value === null
          ? null
          : { balance: Math.round(value * 100) / 100, savedAt: Date.now(), byEmail: user.email || "", source: "typed" };
      await saveChanges(
        { [`${bankStatementsPath(yearId, bank.id)}/${key}`]: record },
        {
          societyId,
          yearId,
          action: value === null ? "delete" : "update",
          entity: "bank",
          entityId: key,
          summary:
            value === null
              ? `Removed the bank statement balance for ${monthName(selectedMonth)}${ofBank}`
              : `Bank statement balance on ${formatDate(asOf)}: ${formatMoney(value)}${ofBank}`,
          before: saved ? { balance: saved.balance } : null,
          after: record ? { balance: record.balance } : null,
        },
      );
      setBalanceInput(null);
      data.reload();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  // ---- clearing one item ---------------------------------------------------
  const [clearing, setClearing] = useState<{ item: ReconItem; date: string } | null>(null);
  const clearPath = (item: ReconItem) =>
    item.source === "opening"
      ? `financialYears/${yearId}/brsOpening/${item.id}/clearedOn`
      : `transactions/${item.id}/clearedOn`;

  const writeCleared = async (item: ReconItem, value: number | null, summary: string) => {
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        { [clearPath(item)]: value },
        {
          societyId,
          yearId,
          action: "clear",
          entity: "bank",
          entityId: item.id,
          summary,
          before: { clearedOn: item.clearedOn },
          after: { clearedOn: value },
        },
      );
      data.reload();
      return true;
    } catch (err) {
      setError(saveErrorMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const confirmClear = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clearing) return;
    const date = parseDDMMYYYY(clearing.date);
    if (date === null) {
      setError("Enter the date shown on the bank statement (dd/mm/yyyy).");
      return;
    }
    if (date < clearing.item.date) {
      setError("An entry can't reach the bank before the day it was made.");
      return;
    }
    const ok = await writeCleared(
      clearing.item,
      date,
      `In the bank on ${formatDate(date)}: ${clearing.item.particulars} ${formatMoney(Math.abs(clearing.item.effect))}`,
    );
    if (ok) setClearing(null);
  };

  const clearAll = async () => {
    if (!outstanding.length) return;
    if (
      !window.confirm(
        `Mark all ${outstanding.length} entries as in the bank on their own entry dates? Use this when the bank statement shows all of them. You can change single ones afterwards.`,
      )
    ) {
      return;
    }
    const paths: Record<string, unknown> = {};
    outstanding.forEach((i) => (paths[clearPath(i)] = i.date));
    setBusy(true);
    setError("");
    try {
      await saveChanges(paths, {
        societyId,
        yearId,
        action: "clear",
        entity: "bank",
        entityId: key,
        summary: `${outstanding.length} entries up to ${formatDate(asOf)} marked as in the bank on their entry dates${ofBank}`,
        after: { count: outstanding.length },
      });
      data.reload();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const undoClear = (item: ReconItem) => {
    // UPI / transfers clear on their own date unless marked "not yet" (0).
    const sameDay = item.source !== "opening" && clearsSameDay(item.method);
    const value = sameDay && item.explicit && item.clearedOn !== item.date ? null : sameDay ? 0 : null;
    writeCleared(
      item,
      value,
      value === 0
        ? `Not in the bank statement yet: ${item.particulars} ${formatMoney(Math.abs(item.effect))}`
        : `Clearing date removed: ${item.particulars} ${formatMoney(Math.abs(item.effect))}`,
    );
  };

  // ---- opening items -------------------------------------------------------
  const blankOpening = { date: "", particulars: "", chequeNumber: "", amount: "", direction: "out" as "in" | "out" };
  const [openingForm, setOpeningForm] = useState<typeof blankOpening | null>(null);
  const saveOpening = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!openingForm || !user) return;
    const date = parseDDMMYYYY(openingForm.date);
    const amount = Number(openingForm.amount);
    if (date === null || !(amount > 0) || !openingForm.particulars.trim()) {
      setError("Enter the date, what it was for and the amount.");
      return;
    }
    if (range && date >= range.start) {
      setError(`This is for items from before ${formatDate(range.start)}. Enter later ones in Transactions.`);
      return;
    }
    const id = newKey(`financialYears/${yearId}/brsOpening`);
    const record = {
      date,
      particulars: openingForm.particulars.trim(),
      chequeNumber: openingForm.chequeNumber.trim(),
      amount: Math.round(amount * 100) / 100,
      direction: openingForm.direction,
      clearedOn: null,
      ...(bank.id !== MAIN_BANK ? { bankId: bank.id } : {}),
    };
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        { [`financialYears/${yearId}/brsOpening/${id}`]: record },
        {
          societyId,
          yearId,
          action: "create",
          entity: "bank",
          entityId: id,
          summary: `Uncleared at the start of the year: ${record.particulars} ${formatMoney(record.amount)}${ofBank}`,
          after: record,
        },
      );
      setOpeningForm(null);
      data.reload();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const removeOpening = async (item: OpeningItem) => {
    if (!window.confirm(`Remove "${item.particulars}" (${formatMoney(item.amount)})?`)) return;
    try {
      await saveChanges(
        { [`financialYears/${yearId}/brsOpening/${item.id}`]: null },
        {
          societyId,
          yearId,
          action: "delete",
          entity: "bank",
          entityId: item.id,
          summary: `Removed uncleared item: ${item.particulars} ${formatMoney(item.amount)}`,
          before: item,
        },
      );
      data.reload();
    } catch (err) {
      alert(saveErrorMessage(err));
    }
  };

  // ---- statement import ----------------------------------------------------
  const fileRef = useRef<HTMLInputElement>(null);
  const [imported, setImported] = useState<ImportResult | null>(null);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [importError, setImportError] = useState("");

  const readFile = async (file: File) => {
    setImportError("");
    try {
      let rows: unknown[][] = [];
      if (/\.xlsx$/i.test(file.name)) {
        const ExcelJS = (await import("exceljs")).default;
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(await file.arrayBuffer());
        const sheet = workbook.worksheets[0];
        sheet?.eachRow({ includeEmpty: true }, (row) => {
          const values = (row.values as unknown[]).slice(1).map((v) => {
            if (v && typeof v === "object" && !(v instanceof Date)) {
              const o = v as { result?: unknown; text?: unknown; richText?: Array<{ text: string }> };
              if (o.result !== undefined) return o.result;
              if (o.richText) return o.richText.map((r) => r.text).join("");
              if (o.text !== undefined) return o.text;
            }
            return v;
          });
          rows.push(values);
        });
      } else if (/\.(csv|txt)$/i.test(file.name)) {
        rows = parseCsv(await file.text());
      } else {
        setImportError(
          "Use the CSV or Excel (.xlsx) download of the statement. For an old .xls file, open it and save it as .xlsx or CSV first.",
        );
        return;
      }
      const { lines, error: readError } = readStatement(rows);
      if (readError) {
        setImportError(readError);
        return;
      }
      const { matches, unmatchedLines } = matchStatement(lines, items);
      const yearStart = range?.start ?? 0;
      const yearEnd = range?.end ?? Infinity;
      const balances = Array.from(monthEndBalances(lines).entries())
        .map(([k, v]) => {
          const [y, m] = k.split("-").map(Number);
          return { key: k, month: new Date(y, m - 1, 1).getTime(), ...v };
        })
        .filter((b) => b.month >= yearStart && b.month < yearEnd)
        // Only months the statement covers to the end.
        .filter((b) => {
          const last = Math.max(...lines.map((l) => l.date));
          return monthEnd(b.month) <= last || new Date(last).getMonth() !== new Date(b.month).getMonth();
        })
        .sort((a, b) => a.month - b.month);
      setSkip(new Set());
      setImported({ fileName: file.name, lines, matches, unmatchedLines, balances });
    } catch (err) {
      console.error(err);
      setImportError("Couldn't read this file. Check that it is the statement's CSV or .xlsx download.");
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const matchKey = (m: StatementMatch) => `${m.item.source}:${m.item.id}`;
  const changedMatches = imported ? imported.matches.filter((m) => m.item.clearedOn !== m.line.date) : [];

  const applyImport = async () => {
    if (!imported || !user) return;
    const paths: Record<string, unknown> = {};
    let cleared = 0;
    changedMatches.forEach((m) => {
      if (skip.has(matchKey(m))) return;
      paths[clearPath(m.item)] = m.line.date;
      cleared++;
    });
    let balances = 0;
    imported.balances.forEach((b) => {
      if (skip.has(`balance:${b.key}`)) return;
      paths[`${bankStatementsPath(yearId, bank.id)}/${b.key}`] = {
        balance: b.balance,
        savedAt: Date.now(),
        byEmail: user.email || "",
        source: imported.fileName.slice(0, 80),
      };
      balances++;
    });
    if (!cleared && !balances) {
      setImported(null);
      return;
    }
    setBusy(true);
    setImportError("");
    try {
      await saveChanges(paths, {
        societyId,
        yearId,
        action: "clear",
        entity: "bank",
        entityId: "statement",
        summary: `Bank statement ${imported.fileName}${ofBank}: ${cleared} entr${cleared === 1 ? "y" : "ies"} marked as in the bank, ${balances} month-end balance${balances === 1 ? "" : "s"} saved`,
        after: { cleared, balances },
      });
      setImported(null);
      data.reload();
    } catch (err) {
      setImportError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const toggle = (k: string) =>
    setSkip((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  // ---- export --------------------------------------------------------------
  const exportExcel = (kind: FileKind = "excel") => {
    const row = (i: ReconItem): Array<string | number | null> => [
      formatDate(i.date),
      i.particulars,
      i.chequeNumber || "",
      Math.abs(i.effect),
    ];
    saveTables(
      kind,
      accounts.map(({ bank, recon }) => ({
        sheet: severalBanks ? bank.name : "BRS",
        title: [
          data.society.name || "Society",
          `Bank reconciliation statement as on ${formatDate(asOf)}`,
          ...(severalBanks ? [`${bank.name}${bank.number ? ` · A/c ${bank.number}` : ""}`] : []),
        ],
        columns: [
          { header: "Date", width: 12 },
          { header: "Particulars", width: 48 },
          { header: "Cheque no.", width: 14 },
          { header: "Amount", width: 16, money: true },
        ],
        rows: [
          ["", "Balance as per cash book (bank)", "", recon.booksBalance],
          ["", "Add: cheques issued but not yet presented", "", null],
          ...recon.unpresented.map(row),
          ["", "Total", "", recon.unpresentedTotal],
          ["", "Less: deposits not yet credited by the bank", "", null],
          ...recon.uncredited.map(row),
          ["", "Total", "", recon.uncreditedTotal],
        ],
        footer: [
          ["", "Balance the bank statement should show", "", recon.expectedStatement],
          ...(recon.statementBalance !== null
            ? [
                ["", "Balance as per bank statement", "", recon.statementBalance],
                ["", "Difference", "", recon.difference],
              ]
            : []),
        ],
      })),
      fileName("BRS", data.society.name || "society", key),
    );
  };

  if (data.loading) return <div className="page"><PageLoader /></div>;
  if (data.error) {
    return (
      <div className="page">
        <Alert tone="danger">{data.error}</Alert>
      </div>
    );
  }

  const matched = recon.difference !== null && Math.abs(recon.difference) < 0.005;
  // With one account its name and number come from the society's details.
  const bankName = severalBanks ? bank.name : data.society.bankName;
  const bankNumber = severalBanks ? bank.number : data.society.bankAccountNumber;
  const amountCell = (i: ReconItem) => (
    <span className={`tabular font-semibold ${i.effect > 0 ? "text-in" : "text-out"}`}>
      {i.effect > 0 ? "+" : "−"}
      {formatMoney(Math.abs(i.effect))}
    </span>
  );
  const sourceBadge = (i: ReconItem) =>
    i.source === "earlier" ? (
      <Badge tone="slate">Last year</Badge>
    ) : i.source === "opening" ? (
      <Badge tone="slate">Before the books</Badge>
    ) : null;

  return (
    <div className="page">
      <div className="no-print">
        <PageHeader
          title="Bank reconciliation"
          description="Match the bank column of the cash book with the bank statement, month by month. Cheques take a few days to reach the bank; until they do, the two balances differ."
          actions={
            <>
              {canEdit && (
                <>
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".csv,.xlsx,.txt"
                    className="hidden"
                    onChange={(e) => e.target.files?.[0] && readFile(e.target.files[0])}
                  />
                  <button type="button" className="btn btn-secondary" onClick={() => fileRef.current?.click()}>
                    <Icon name="download" className="h-4 w-4 rotate-180" /> Import bank statement
                  </button>
                </>
              )}
              <button type="button" className="btn btn-secondary" onClick={() => exportExcel("word")} title="Download as a Word file">
                <Icon name="file" /> Word
              </button>
              <AutoDownload run={() => exportExcel("word")} />
              <button type="button" className="btn btn-secondary" onClick={() => exportExcel("excel")}>
                <Icon name="download" /> Excel
              </button>
              <button type="button" className="btn btn-primary" onClick={() => window.print()}>
                <Icon name="printer" /> Print
              </button>
            </>
          }
        />
      </div>

      <div className="space-y-5">
        <div className="no-print space-y-4">
          {importError && <Alert tone="danger">{importError}</Alert>}
          {error && <Alert tone="danger">{error}</Alert>}
          <div className="card flex flex-col gap-4 p-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
              {severalBanks && (
                <div>
                  <label className="label" htmlFor="brs-bank">
                    Bank account
                  </label>
                  <select
                    id="brs-bank"
                    className="input sm:w-56"
                    value={bank.id}
                    onChange={(e) => {
                      setBankId(e.target.value);
                      setBalanceInput(null);
                      setError("");
                      setImportError("");
                    }}
                  >
                    {accounts.map((a) => (
                      <option key={a.bank.id} value={a.bank.id}>
                        {a.bank.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="label" htmlFor="brs-month">
                  Statement up to
                </label>
                <select
                  id="brs-month"
                  className="input sm:w-56"
                  value={selectedMonth ?? ""}
                  onChange={(e) => setMonth(Number(e.target.value))}
                >
                  {months.map((m) => (
                    <option key={m} value={m}>
                      {formatDate(monthEnd(m))} ({monthName(m)})
                      {savedBalances?.[monthKey(m)] ? " ✓" : ""}
                    </option>
                  ))}
                </select>
              </div>
              <form onSubmit={saveBalance} className="flex items-end gap-2">
                <div>
                  <label className="label" htmlFor="brs-balance">
                    Balance as per bank statement
                  </label>
                  <input
                    id="brs-balance"
                    className="input sm:w-52"
                    inputMode="decimal"
                    placeholder="e.g. 367227.97"
                    value={balanceText}
                    disabled={!canEdit}
                    onChange={(e) => setBalanceInput({ key, value: e.target.value })}
                  />
                </div>
                {canEdit && balanceInput?.key === key && (
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy ? "Saving…" : "Save"}
                  </button>
                )}
              </form>
            </div>
            <dl className="flex flex-wrap gap-6 text-sm">
              <div>
                <dt className="text-slate-500">Cash book (bank)</dt>
                <dd className="tabular text-lg font-bold text-slate-900">{formatMoney(recon.booksBalance)}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Statement should show</dt>
                <dd className="tabular text-lg font-bold text-slate-900">{formatMoney(recon.expectedStatement)}</dd>
              </div>
              {recon.difference !== null && (
                <div>
                  <dt className="text-slate-500">Difference</dt>
                  <dd className={`tabular text-lg font-bold ${matched ? "text-emerald-600" : "text-red-600"}`}>
                    {matched ? "None" : formatMoney(recon.difference)}
                  </dd>
                </div>
              )}
            </dl>
          </div>

          {recon.difference === null ? (
            <Alert tone="info" title="Enter the balance from the bank statement">
              Type the closing balance on {formatDate(asOf)} from the bank passbook or statement, or import the
              statement file to fill it in and tick off the entries the bank has processed.
            </Alert>
          ) : matched ? (
            <Alert tone="success" title={`Reconciled on ${formatDate(asOf)}`}>
              The bank statement agrees with the cash book once the {outstanding.length} item
              {outstanding.length === 1 ? "" : "s"} not yet in the bank are taken into account.
            </Alert>
          ) : (
            <Alert tone="warning" title={`${formatMoney(Math.abs(recon.difference))} not explained`}>
              {recon.difference > 0
                ? "The bank shows more than expected: money the bank received that isn't in the books (bank interest, a member's direct deposit), or a payment marked as in the bank that isn't yet."
                : "The bank shows less than expected: bank charges, TDS or a debit not entered in the books, or a deposit marked as in the bank that isn't yet."}{" "}
              Compare the statement with the lists below and add any missing entries in{" "}
              <Link className="link" href={`${base}/transactions`}>
                Transactions
              </Link>
              .
            </Alert>
          )}
        </div>

        {/* Printable statement */}
        <article className="card print-sheet p-5 sm:p-6">
          <div className="print-only mb-4">
            <DocumentHeader
              society={data.society}
              title="Bank reconciliation"
              subtitle={`As on ${formatDate(asOf)}${bankName ? ` · ${bankName}` : ""}${
                bankNumber ? ` A/c ${bankNumber}` : ""
              }`}
            />
          </div>
          <h2 className="no-print mb-3 text-base font-semibold text-slate-900">
            Statement as on {formatDate(asOf)}
            {ofBank}
          </h2>
          <table className="table text-sm">
            <tbody>
              <tr>
                <td className="font-semibold">Balance as per cash book (bank column)</td>
                <td className="num font-semibold">{formatMoney(recon.booksBalance)}</td>
              </tr>
              <tr>
                <td colSpan={2} className="pt-4 font-semibold text-slate-700">
                  Add: cheques issued but not yet presented to the bank
                </td>
              </tr>
              {recon.unpresented.length === 0 ? (
                <tr>
                  <td className="pl-6 text-slate-500">None</td>
                  <td className="num">—</td>
                </tr>
              ) : (
                recon.unpresented.map((i) => (
                  <tr key={`${i.source}:${i.id}`}>
                    <td className="pl-6">
                      {formatDate(i.date)} · {i.particulars}
                      {i.chequeNumber ? ` · Chq ${i.chequeNumber}` : ""}
                    </td>
                    <td className="num">{formatMoney(-i.effect)}</td>
                  </tr>
                ))
              )}
              <tr>
                <td colSpan={2} className="pt-4 font-semibold text-slate-700">
                  Less: deposits not yet credited by the bank
                </td>
              </tr>
              {recon.uncredited.length === 0 ? (
                <tr>
                  <td className="pl-6 text-slate-500">None</td>
                  <td className="num">—</td>
                </tr>
              ) : (
                recon.uncredited.map((i) => (
                  <tr key={`${i.source}:${i.id}`}>
                    <td className="pl-6">
                      {formatDate(i.date)} · {i.particulars}
                      {i.chequeNumber ? ` · Chq ${i.chequeNumber}` : ""}
                    </td>
                    <td className="num">({formatMoney(i.effect)})</td>
                  </tr>
                ))
              )}
              <tr className="border-t-2 border-slate-800">
                <td className="font-semibold">Balance the bank statement should show</td>
                <td className="num font-semibold">{formatMoney(recon.expectedStatement)}</td>
              </tr>
              {recon.statementBalance !== null && (
                <>
                  <tr>
                    <td>Balance as per bank statement</td>
                    <td className="num">{formatMoney(recon.statementBalance)}</td>
                  </tr>
                  <tr>
                    <td className="font-semibold">Difference</td>
                    <td className={`num font-semibold ${matched ? "text-emerald-700" : "text-red-600"}`}>
                      {matched ? "Nil" : formatMoney(recon.difference || 0)}
                    </td>
                  </tr>
                </>
              )}
            </tbody>
          </table>
          <div className="print-only mt-10 flex justify-between text-sm">
            <span>Prepared by</span>
            <span>{data.society.signatory || "Treasurer"}</span>
          </div>
        </article>

        <Section
          className="no-print"
          title={`Not in the bank by ${formatDate(asOf)}`}
          description="Entries of the books the bank hadn't processed by this date. When the statement shows one, mark it with the date."
          actions={
            canEdit &&
            outstanding.length > 1 && (
              <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={clearAll}>
                <Icon name="check" /> Mark all as in the bank
              </button>
            )
          }
          flush
        >
          {outstanding.length === 0 ? (
            <EmptyState icon="check" title="Nothing pending" description="Every bank entry up to this date has reached the bank." />
          ) : (
            <ul className="divide-y divide-slate-100">
              {outstanding.map((i) => (
                <li key={`${i.source}:${i.id}`} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-slate-900">{i.particulars}</p>
                    <p className="text-xs text-slate-500">
                      {formatDate(i.date)} · {i.effect < 0 ? "Paid out" : "Deposited"}
                      {i.method ? ` · ${METHOD[i.method] || i.method}` : ""}
                      {i.chequeNumber ? ` · Cheque ${i.chequeNumber}` : ""}
                      {i.clearedOn ? ` · in the bank ${formatDate(i.clearedOn)}` : ""}
                    </p>
                    <div className="mt-1 flex gap-1.5">{sourceBadge(i)}</div>
                  </div>
                  {amountCell(i)}
                  {canEdit && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setError("");
                        setClearing({ item: i, date: formatDate(i.clearedOn || i.date) });
                      }}
                    >
                      <Icon name="check" /> In the bank on…
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section
          className="no-print"
          title={`Reached the bank in ${selectedMonth !== null ? monthName(selectedMonth) : "this month"}`}
          description="UPI and bank transfers count as in the bank on the day of the entry unless you say otherwise."
          flush
        >
          {clearedThisMonth.length === 0 ? (
            <EmptyState icon="bank" title="Nothing this month" />
          ) : (
            <ul className="divide-y divide-slate-100">
              {clearedThisMonth.map((i) => (
                <li key={`${i.source}:${i.id}`} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-slate-900">{i.particulars}</p>
                    <p className="text-xs text-slate-500">
                      Entry {formatDate(i.date)} · in the bank {formatDate(i.clearedOn || i.date)}
                      {i.method ? ` · ${METHOD[i.method] || i.method}` : ""}
                      {i.chequeNumber ? ` · Cheque ${i.chequeNumber}` : ""}
                      {!i.explicit ? " · automatically" : ""}
                    </p>
                    <div className="mt-1 flex gap-1.5">{sourceBadge(i)}</div>
                  </div>
                  {amountCell(i)}
                  {canEdit && (
                    <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => undoClear(i)}>
                      Not yet
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section
          className="no-print"
          title="Uncleared before this year"
          description={
            data.previousYear
              ? `Cheques of FY ${data.previousYear.year} not yet in the bank by its end are picked up automatically. Add here only older ones, from before the books in this app.`
              : "Cheques issued or deposited before this year that the bank hadn't processed by its start (from last year's reconciliation). They explain part of the difference until they clear."
          }
          actions={
            canEdit && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setError("");
                  setOpeningForm(blankOpening);
                }}
              >
                <Icon name="plus" /> Add item
              </button>
            )
          }
          flush
        >
          {openingItems.length === 0 ? (
            <p className="px-4 py-4 text-sm text-slate-500 sm:px-5">None added.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {openingItems.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-slate-900">{o.particulars}</p>
                    <p className="text-xs text-slate-500">
                      {formatDate(o.date)} · {o.direction === "out" ? "Issued, not presented" : "Deposited, not credited"}
                      {o.chequeNumber ? ` · Cheque ${o.chequeNumber}` : ""}
                      {o.clearedOn ? ` · in the bank ${formatDate(o.clearedOn)}` : ""}
                    </p>
                  </div>
                  <span className="tabular font-semibold">{formatMoney(o.amount)}</span>
                  {canEdit && (
                    <button
                      type="button"
                      className="btn btn-danger-ghost btn-icon btn-sm"
                      aria-label={`Remove ${o.particulars}`}
                      onClick={() => removeOpening(o)}
                    >
                      <Icon name="trash" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      {/* Mark one entry as in the bank */}
      <Modal
        isOpen={clearing !== null}
        onClose={() => setClearing(null)}
        title="Reached the bank on"
        description="The date the bank statement shows for this entry."
      >
        <form onSubmit={confirmClear} className="space-y-4">
          {clearing && (
            <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
              {clearing.item.particulars} · {formatMoney(Math.abs(clearing.item.effect))} · entry{" "}
              {formatDate(clearing.item.date)}
              {clearing.item.chequeNumber ? ` · Cheque ${clearing.item.chequeNumber}` : ""}
            </p>
          )}
          <Field label="Date on the bank statement" required>
            <DatePicker
              required
              value={clearing?.date || ""}
              onChange={(v) => clearing && setClearing({ ...clearing, date: v })}
            />
          </Field>
          {error && <Alert tone="danger">{error}</Alert>}
          <div className={footerClass}>
            <button type="button" className="btn btn-secondary" onClick={() => setClearing(null)}>
              Back
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      </Modal>

      {/* Add an uncleared item from before the books */}
      <Modal
        isOpen={openingForm !== null}
        onClose={() => setOpeningForm(null)}
        title="Uncleared at the start of the year"
        description="From last year's bank reconciliation: a cheque issued but not presented, or deposited but not credited."
      >
        {openingForm && (
          <form onSubmit={saveOpening} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Kind" htmlFor="op-kind" required>
                <select
                  id="op-kind"
                  className="input"
                  value={openingForm.direction}
                  onChange={(e) => setOpeningForm({ ...openingForm, direction: e.target.value as "in" | "out" })}
                >
                  <option value="out">Cheque issued, not yet presented</option>
                  <option value="in">Deposited, not yet credited</option>
                </select>
              </Field>
              <Field label="Date" required>
                <DatePicker
                  required
                  value={openingForm.date}
                  onChange={(v) => setOpeningForm({ ...openingForm, date: v })}
                />
              </Field>
              <Field label="Particulars" htmlFor="op-particulars" required>
                <input
                  id="op-particulars"
                  className="input"
                  value={openingForm.particulars}
                  placeholder="e.g. MSEB bill, A-104 maintenance"
                  onChange={(e) => setOpeningForm({ ...openingForm, particulars: e.target.value })}
                />
              </Field>
              <Field label="Cheque no." htmlFor="op-cheque">
                <input
                  id="op-cheque"
                  className="input"
                  value={openingForm.chequeNumber}
                  onChange={(e) => setOpeningForm({ ...openingForm, chequeNumber: e.target.value })}
                />
              </Field>
              <Field label="Amount (₹)" htmlFor="op-amount" required>
                <input
                  id="op-amount"
                  className="input"
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={openingForm.amount}
                  onChange={(e) => setOpeningForm({ ...openingForm, amount: e.target.value })}
                />
              </Field>
            </div>
            {error && <Alert tone="danger">{error}</Alert>}
            <div className={footerClass}>
              <button type="button" className="btn btn-secondary" onClick={() => setOpeningForm(null)}>
                Back
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Saving…" : "Add"}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Statement import */}
      <Modal
        isOpen={imported !== null}
        onClose={() => setImported(null)}
        title={`Bank statement${ofBank}`}
        size="lg"
        description={
          imported
            ? `${imported.lines.length} lines from ${formatDate(Math.min(...imported.lines.map((l) => l.date)))} to ${formatDate(
                Math.max(...imported.lines.map((l) => l.date)),
              )}. Nothing is saved until you apply.`
            : undefined
        }
      >
        {imported && (
          <div className="space-y-5 text-sm">
            <div>
              <h3 className="mb-1 font-semibold text-slate-900">
                Found in the books ({imported.matches.length})
              </h3>
              <p className="mb-2 text-slate-500">
                Same amount, nearest date
                {imported.matches.some((m) => m.byCheque) ? " (or the same cheque number)" : ""}. Untick any that
                don&apos;t belong together.
              </p>
              {changedMatches.length === 0 ? (
                <p className="text-slate-500">
                  {imported.matches.length ? "All of them are already marked with these dates." : "No entry matched."}
                </p>
              ) : (
                <div className="max-h-72 overflow-auto rounded-lg border border-slate-200">
                  <table className="table">
                    <thead>
                      <tr>
                        <th />
                        <th>Bank</th>
                        <th>Entry in the books</th>
                        <th className="num">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {changedMatches.map((m) => (
                        <tr key={matchKey(m)}>
                          <td className="w-px">
                            <input
                              type="checkbox"
                              aria-label={`Use match for ${m.item.particulars}`}
                              checked={!skip.has(matchKey(m))}
                              onChange={() => toggle(matchKey(m))}
                            />
                          </td>
                          <td className="whitespace-nowrap">
                            {formatDate(m.line.date)}
                            <div className="max-w-[14rem] truncate text-xs text-slate-500" title={m.line.description}>
                              {m.line.description || m.line.reference}
                            </div>
                          </td>
                          <td>
                            {m.item.particulars}
                            <div className="text-xs text-slate-500">
                              {formatDate(m.item.date)}
                              {m.byCheque ? " · same cheque no." : m.byName ? " · name matches" : ""}
                            </div>
                          </td>
                          <td className="num">{formatMoney(Math.abs(m.item.effect))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {imported.balances.length > 0 && (
              <div>
                <h3 className="mb-1 font-semibold text-slate-900">Month-end balances</h3>
                <ul className="space-y-1">
                  {imported.balances.map((b) => (
                    <li key={b.key} className="flex items-center gap-2">
                      <input
                        id={`bal-${b.key}`}
                        type="checkbox"
                        checked={!skip.has(`balance:${b.key}`)}
                        onChange={() => toggle(`balance:${b.key}`)}
                      />
                      <label htmlFor={`bal-${b.key}`}>
                        {monthName(b.month)}: <span className="tabular font-semibold">{formatMoney(b.balance)}</span>
                        {savedBalances?.[b.key] && Number(savedBalances[b.key].balance) !== b.balance
                          ? ` (replaces ${formatMoney(Number(savedBalances[b.key].balance))})`
                          : ""}
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {imported.unmatchedLines.length > 0 && (
              <div>
                <h3 className="mb-1 font-semibold text-slate-900">
                  In the statement, not in the books ({imported.unmatchedLines.length})
                </h3>
                <p className="mb-2 text-slate-500">
                  Usually bank charges, interest, TDS or a member paying straight into the account. Add them in{" "}
                  <Link className="link" href={`${base}/transactions`}>
                    Transactions
                  </Link>{" "}
                  and import again.
                </p>
                <div className="max-h-56 overflow-auto rounded-lg border border-slate-200">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Description</th>
                        <th className="num">Out</th>
                        <th className="num">In</th>
                      </tr>
                    </thead>
                    <tbody>
                      {imported.unmatchedLines.map((l) => (
                        <tr key={l.row}>
                          <td className="whitespace-nowrap">{formatDate(l.date)}</td>
                          <td className="max-w-[18rem] truncate" title={l.description}>
                            {l.description || l.reference || "—"}
                          </td>
                          <td className="num">{l.debit ? formatMoney(l.debit) : ""}</td>
                          <td className="num">{l.credit ? formatMoney(l.credit) : ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {importError && <Alert tone="danger">{importError}</Alert>}
            <div className={footerClass}>
              <button type="button" className="btn btn-secondary" onClick={() => setImported(null)}>
                Close
              </button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={applyImport}>
                {busy ? "Saving…" : "Apply"}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
