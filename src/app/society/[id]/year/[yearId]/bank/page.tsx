"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { DatePicker } from "@/components/DatePicker";
import { DocumentHeader } from "@/components/DocumentHeader";
import { ReturnedChequeDialog } from "@/components/ReturnedChequeDialog";
import { SavedNote } from "@/components/SavedNote";
import { Alert, Badge, EmptyState, Field, PageHeader, PageLoader, Section } from "@/components/ui";
import { useAuth } from "@/context/AuthContext";
import { useYearAccess } from "@/context/SocietyAccess";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { MAIN_BANK, REMOVED_BANK, bankAccountsOf, bankOpenings, bankStatementsOf, bankStatementsPath } from "@/lib/banks";
import {
  type MonthBalance,
  type OpeningItem,
  type ReconItem,
  type SameNumber,
  type StatementLine,
  type StatementMatch,
  clearsSameDay,
  earliestBankDate,
  financialYearLabel,
  matchStatement,
  monthEnd,
  parseCsv,
  readStatement,
  reconcile,
  returnedWords,
  sameNumberWords,
  settledDayChanged,
  statementBalances,
} from "@/lib/brs";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { formatMoney, monthName } from "@/lib/format";
import { bankOfBooks } from "@/lib/lockedYear";
import { getFinancialYearRange } from "@/lib/memberDues";
import { monthKey, yearMonths } from "@/lib/reports";
import { fileName } from "@/lib/tableExcel";
import { ENTERED_LATER, RETURNED, bankItemsOfYear, carriedOver, paperWords, reconciliationTable, settledDays } from "@/lib/bankYear";
import { type OldCheque, chequesCleared, chequesToReturn } from "@/lib/returnedCheque";
import { type FileKind, saveTables } from "@/lib/reportFiles";
import { AutoDownload } from "@/components/AutoDownload";
import { chartFor } from "@/lib/useAccounts";
import { type StatementBalance, useYearData } from "@/lib/useYearData";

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
  /** Lines with the number of entries they don't fit. */
  sameNumber: SameNumber[];
  balances: MonthBalance[];
  /** Lines of other years: "FY 2025-2026" → how many. */
  otherYears: Array<[label: string, lines: number]>;
  balancesUnread: boolean;
}

const sameAmount = (a: number, b: number) => Math.abs(a - b) < 0.005;

export default function BankReconciliationPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const data = useYearData(societyId, yearId, { bank: "all" });
  const { user } = useAuth();
  const { canEdit, ownerId } = useYearAccess();
  const [now] = useState(() => Date.now());

  const months = useMemo(() => yearMonths(data.year?.year), [data.year]);
  const [month, setMonth] = useState<number | null>(null);
  const selectedMonth = month ?? defaultMonth(months, now);
  const key = selectedMonth !== null ? monthKey(selectedMonth) : "";
  const asOf = selectedMonth !== null ? monthEnd(selectedMonth) : 0;
  const range = getFinancialYearRange(data.year?.year);
  const { year, transactions, previousTransactions, earlierYears, otherYears } = data;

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
    const openings = bankOpenings(year);
    return bankAccountsOf(chart, transactions, openings).map((bank) => {
      const items = bankItemsOfYear({ year, transactions, previousTransactions, earlierYears }, range?.start ?? 0, bank.id);
      const saved = key ? bankStatementsOf<StatementBalance>(year, bank.id)?.[key] : undefined;
      const recon = reconcile({
        items,
        openingBalance: openings[bank.id] || 0,
        asOf,
        statementBalance: saved ? Number(saved.balance) : null,
      });
      return { bank, items, seen: saved, recon };
    });
  }, [chart, year, transactions, previousTransactions, earlierYears, range?.start, key, asOf]);
  const severalBanks = accounts.length > 1;
  const [bankId, setBankId] = useState(MAIN_BANK);
  const { bank, items, seen: saved, recon } = accounts.find((a) => a.bank.id === bankId) || accounts[0];
  const savedBalances = bankStatementsOf(data.year, bank.id);
  /** The days whose reconciliation must stay as it is: months that agree with the bank, and locked years. */
  const settled = useMemo(() => settledDays(otherYears, bank.id), [otherYears, bank.id]);
  const openingItems = allOpeningItems.filter((o) => (o.bankId || MAIN_BANK) === bank.id);
  /** Typed in an earlier year and not passed by the bank since. */
  const carriedItems = useMemo(
    () =>
      carriedOver({ year, transactions, previousTransactions, earlierYears }, bank.id).typed.filter(
        (o) => !year?.brsOpening?.[o.id] && items.some((i) => i.source === "opening" && i.id === o.id),
      ),
    [year, transactions, previousTransactions, earlierYears, bank.id, items],
  );
  /** Added to titles and the activity log when there is more than one account. */
  const ofBank = severalBanks ? ` – ${bank.name}` : "";
  const monthStart = selectedMonth ?? 0;
  const clearedThisMonth = useMemo(() => {
    const returned = new Set(recon.returned.flatMap((r) => [r.reversal, r.receipt]));
    return items.filter((i) => i.clearedOn !== null && i.clearedOn >= monthStart && i.clearedOn <= asOf && !returned.has(i));
  }, [items, recon, monthStart, asOf]);
  const outstanding = useMemo(
    () => [...recon.unpresented, ...recon.uncredited].sort((a, b) => a.date - b.date),
    [recon],
  );

  const unmarked = outstanding.filter((i) => i.clearedOn === null);

  // ---- statement balance ---------------------------------------------------
  const [balanceInput, setBalanceInput] = useState<{ key: string; value: string; paper: string; seenOn: string } | null>(null);
  const balanceForm =
    balanceInput?.key === key
      ? balanceInput
      : {
          key,
          value: saved ? String(saved.balance) : "",
          paper: saved?.paper || "statement",
          seenOn: saved?.seenOn ? formatDate(saved.seenOn) : "",
        };
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** The message stands at the top of the page, the lists far below it. */
  const showAbove = (text: string) => {
    setError(text);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const saveBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || selectedMonth === null) return;
    const text = balanceForm.value.replace(/,/g, "").trim();
    const value = text === "" ? null : Number(text);
    if (value !== null && Number.isNaN(value)) {
      setError("Enter the closing balance shown on the bank statement, e.g. 367227.97 (use − for an overdraft).");
      return;
    }
    const seenOn = balanceForm.seenOn ? parseDDMMYYYY(balanceForm.seenOn) : null;
    if (balanceForm.seenOn && (seenOn === null || seenOn > Date.now())) {
      setError("Enter the day you saw this balance (dd/mm/yyyy), or leave it empty.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const record =
        value === null
          ? null
          : {
              balance: Math.round(value * 100) / 100,
              savedAt: Date.now(),
              byEmail: user.email || "",
              source: "typed",
              paper: balanceForm.paper,
              seenOn,
            };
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
              : `Bank balance on ${formatDate(asOf)}: ${formatMoney(value)}, as per ${paperWords(record)}${ofBank}`,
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
  const [clearing, setClearing] = useState<{ items: ReconItem[]; date: string } | null>(null);
  /** An item typed in an earlier year is marked on a copy in this one: that year keeps its own. */
  const clearPaths = (item: ReconItem, value: number | null): Record<string, unknown> => {
    if (item.source !== "opening") return { [`transactions/${item.id}/clearedOn`]: value };
    const carried = carriedItems.find((o) => o.id === item.id);
    if (!carried) return { [`financialYears/${yearId}/brsOpening/${item.id}/clearedOn`]: value };
    const { id, ...record } = carried;
    return { [`financialYears/${yearId}/brsOpening/${id}`]: { ...record, clearedOn: value } };
  };

  /** Why an entry can't have this bank date: a month that agrees with the bank, or a locked year, would change. */
  const refusal = (item: ReconItem, clearedOn: number | null): string | null => {
    if (clearedOn !== null && item.source !== "entry" && range && clearedOn < range.start) {
      return `${item.particulars} was still on the way when this year began. Enter the day from ${formatDate(range.start)} on which the bank passed it.`;
    }
    const day = settledDayChanged(item, clearedOn, settled);
    if (day === null) return null;
    const there = item.clearedOn !== null && item.clearedOn <= day;
    const locked = otherYears.find((y) => {
      const r = getFinancialYearRange(y.year.year);
      return y.year.lock && r && day >= r.start && day < r.end;
    });
    if (locked) {
      return `FY ${locked.year.year} is locked, with ${item.particulars} ${there ? "in the bank" : "still on the way to the bank"}. That can't change any more.`;
    }
    return `${monthName(day)} agrees with the bank, with ${item.particulars} ${
      there ? "in the bank" : "still on the way"
    }. ${
      clearedOn === null ? "" : `The earliest day is ${formatDate(earliestBankDate(item, settled))}. `
    }If ${monthName(day)} is wrong, first empty its bank balance above and press Save.`;
  };

  /** The statement's last day, or today, but never a day that would change a month that is settled. */
  const proposedDate = (list: ReconItem[]): string => {
    const earliest = Math.max(range?.start ?? 0, ...list.map((i) => earliestBankDate(i, settled)));
    const day = Math.max(Math.min(new Date(asOf).setHours(0, 0, 0, 0), now), earliest);
    return day > now ? "" : formatDate(day);
  };

  const writeCleared = async (list: ReconItem[], value: number | null, summary: string) => {
    setBusy(true);
    setError("");
    try {
      await saveChanges(Object.assign({}, ...list.map((i) => clearPaths(i, value))), {
        societyId,
        yearId,
        action: "clear",
        entity: "bank",
        entityId: list.length === 1 ? list[0].id : key,
        summary,
        ...(list.length === 1 ? { before: { clearedOn: list[0].clearedOn } } : {}),
        after: { clearedOn: value, ...(list.length > 1 ? { count: list.length } : {}) },
      });
      data.reload();
      return true;
    } catch (err) {
      setError(saveErrorMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const openClearing = (list: ReconItem[]) => {
    setError("");
    setClearing({ items: list, date: proposedDate(list) });
  };

  const confirmClear = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clearing) return;
    const list = clearing.items;
    const date = parseDDMMYYYY(clearing.date);
    if (date === null) {
      setError("Enter the date shown on the bank statement (dd/mm/yyyy).");
      return;
    }
    if (date > now) {
      setError("That day hasn't come yet. Enter the date shown on the bank statement.");
      return;
    }
    const early = list.find((i) => date < i.date);
    if (early) {
      setError(`${early.particulars} is entered on ${formatDate(early.date)}: it can't reach the bank before that day.`);
      return;
    }
    const why = list.map((i) => refusal(i, date)).find(Boolean);
    if (why) {
      setError(why);
      return;
    }
    const ok = await writeCleared(
      list,
      date,
      list.length === 1
        ? `In the bank on ${formatDate(date)}: ${list[0].particulars} ${formatMoney(Math.abs(list[0].effect))}`
        : `${list.length} entries marked as in the bank on ${formatDate(date)}${ofBank}`,
    );
    if (ok) setClearing(null);
  };

  const undoClear = (item: ReconItem) => {
    const why = refusal(item, null);
    if (why) {
      showAbove(why);
      return;
    }
    // UPI and transfers are in the bank on their own date unless marked "not yet" (0).
    const value = item.source !== "opening" && clearsSameDay(item.method) ? 0 : null;
    writeCleared([item], value, `Not in the bank yet: ${item.particulars} ${formatMoney(Math.abs(item.effect))}`);
  };

  // ---- cheques of earlier years that came back ------------------------------
  /** `receipt`: null lets the user choose, from the cheques of every bank account. */
  const [returning, setReturning] = useState<{ receipt: OldCheque | null } | null>(null);
  const oldCheques = useMemo(() => {
    const last = earlierYears[0]?.year.id;
    const waiting = new Set(accounts.flatMap((a) => a.items.filter((i) => i.source === "earlier").map((i) => i.id)));
    const entries: Array<OldCheque & { yearId?: string }> = [...earlierYears.flatMap((y) => y.entries), ...transactions];
    return chequesToReturn(entries)
      .filter((t) => (t.yearId === last || waiting.has(t.id)) && t.yearId !== yearId)
      .sort((a, b) => b.date - a.date);
  }, [earlierYears, transactions, accounts, yearId]);

  const clearedOf = useMemo(
    () => chequesCleared(earlierYears, { members: data.members, chart: data.chart, legacyOpening: data.previousLegacyOpening, now }),
    [earlierYears, data.members, data.chart, data.previousLegacyOpening, now],
  );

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
      setError(`This is for items from before ${formatDate(range.start)}. Enter later ones in Money in & out.`);
      return;
    }
    const agreed = settled.filter((day) => range && day >= range.start && day < range.end);
    if (agreed.length) {
      setError(
        `${monthName(Math.min(...agreed))} already agrees with the bank without this cheque. If that is wrong, first empty that month's bank balance and press Save.`,
      );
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
    const shown = items.find((i) => i.source === "opening" && i.id === item.id);
    const agreed = settled.filter((day) => range && day >= range.start && day < range.end && shown && (shown.clearedOn === null || shown.clearedOn > day));
    if (agreed.length) {
      showAbove(
        `${monthName(Math.min(...agreed))} agrees with the bank, with ${item.particulars} still on the way. If that is wrong, first empty that month's bank balance above and press Save.`,
      );
      return;
    }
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
          "This kind of file can't be read here. Open it in Excel, choose File → Save As, pick “Excel Workbook (.xlsx)”, save, and choose the new file here.",
        );
        return;
      }
      const { lines: allLines, error: readError, balancesUnread } = readStatement(rows);
      if (readError) {
        setImportError(readError);
        return;
      }
      const yearStart = range?.start ?? 0;
      const yearEnd = range?.end ?? Infinity;
      // Lines of another year are in that year's books, or belong there.
      const lines = allLines.filter((l) => l.date >= yearStart && l.date < yearEnd);
      const others = new Map<string, number>();
      allLines.forEach((l) => {
        if (lines.includes(l)) return;
        const label = `FY ${financialYearLabel(l.date)}`;
        others.set(label, (others.get(label) || 0) + 1);
      });
      if (!lines.length) {
        setImportError(`All lines of this file belong to ${Array.from(others.keys()).join(" and ")}. Open that year, and import the file on its Bank check page.`);
        return;
      }
      const { matches, unmatchedLines, sameNumber } = matchStatement(lines, items, settled);
      const balances = statementBalances(allLines, yearStart, yearEnd);
      // Not ticked by themselves: a balance from the middle of a month, another one for a month that agrees, and all when no line fits (another account's file?).
      setSkip(new Set(balances.filter((b) => !matches.length || !b.whole || settled.includes(monthEnd(b.month))).map((b) => `balance:${b.key}`)));
      setImported({ fileName: file.name, lines, matches, unmatchedLines, sameNumber, balances, otherYears: Array.from(others), balancesUnread: !!balancesUnread });
    } catch (err) {
      console.error(err);
      setImportError("Couldn't read this file. Check that it is the statement's CSV or .xlsx download.");
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const matchKey = (m: StatementMatch) => `${m.item.source}:${m.item.id}`;
  const newlyMarked = (m: StatementMatch) => m.items.filter((i) => i.clearedOn !== m.line.date);
  const changedMatches = imported ? imported.matches.filter((m) => newlyMarked(m).length) : [];
  const alreadySaved = (b: MonthBalance) => !!savedBalances?.[b.key] && sameAmount(Number(savedBalances[b.key].balance), b.balance);
  const newBalances = imported ? imported.balances.filter((b) => !alreadySaved(b)) : [];
  const nothingTicked =
    changedMatches.every((m) => skip.has(matchKey(m))) && newBalances.every((b) => skip.has(`balance:${b.key}`));

  const applyImport = async () => {
    if (!imported || !user) return;
    const paths: Record<string, unknown> = {};
    let cleared = 0;
    changedMatches.forEach((m) => {
      if (skip.has(matchKey(m))) return;
      newlyMarked(m).forEach((i) => {
        Object.assign(paths, clearPaths(i, m.line.date));
        cleared++;
      });
    });
    let balances = 0;
    newBalances.forEach((b) => {
      if (skip.has(`balance:${b.key}`)) return;
      paths[`${bankStatementsPath(yearId, bank.id)}/${b.key}`] = {
        balance: b.balance,
        savedAt: Date.now(),
        byEmail: user.email || "",
        source: imported.fileName.slice(0, 80),
        paper: "statement",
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
    saveTables(
      kind,
      accounts.map((account) => reconciliationTable(account, data.society.name || "Society", severalBanks)),
      fileName("BRS", data.society.name || "society", key),
    );
  };

  if (data.error) {
    return (
      <div className="page">
        <Alert tone="danger">{data.error}</Alert>
      </div>
    );
  }
  // Read again after a save, the page stays where it is.
  if (!data.ready) return <div className="page"><PageLoader /></div>;

  const matched = recon.difference !== null && Math.abs(recon.difference) < 0.005;
  // With one account its name and number come from the society's details.
  const details = bankOfBooks(chart, data.society);
  const bankName = severalBanks ? bank.name : details.bankName;
  const bankNumber = severalBanks ? bank.number : details.bankAccountNumber;
  const amountCell = (i: ReconItem) => (
    <span className={`tabular font-semibold ${i.effect > 0 ? "text-in" : "text-out"}`}>
      {i.effect > 0 ? "+" : "−"}
      {formatMoney(Math.abs(i.effect))}
    </span>
  );
  /** Beside each month: whether it agrees. */
  const monthMark = (m: number) => {
    const typed = savedBalances?.[monthKey(m)];
    if (!typed) return "";
    const { difference } = reconcile({
      items,
      openingBalance: bankOpenings(data.year)[bank.id] || 0,
      asOf: monthEnd(m),
      statementBalance: Number(typed.balance),
    });
    return sameAmount(difference || 0, 0) ? " ✓" : " – doesn't agree";
  };
  const printItem = (i: ReconItem, amount: string) => (
    <tr key={`${i.source}:${i.id}`}>
      <td className="pl-6">
        {formatDate(i.date)} · {i.particulars}
        {i.chequeNumber ? ` · Chq ${i.chequeNumber}` : i.paymentRef ? ` · Ref. ${i.paymentRef}` : ""}
      </td>
      <td className="num">{amount}</td>
    </tr>
  );
  const sourceBadge = (i: ReconItem) =>
    i.source === "earlier" ? (
      <Badge tone="slate">FY {financialYearLabel(i.date)}</Badge>
    ) : i.source === "opening" ? (
      <Badge tone="slate">Before the books</Badge>
    ) : null;

  return (
    <div className="page">
      <div className="no-print">
        <PageHeader
          title="Bank check"
          description="Compare the bank book with the bank statement, month by month (bank reconciliation). Cheques take a few days to reach the bank; until they do, the two balances differ."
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
                      {monthMark(m)}
                    </option>
                  ))}
                </select>
              </div>
              <form onSubmit={saveBalance} className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="label" htmlFor="brs-balance">
                    Bank&apos;s balance on {formatDate(asOf)}
                  </label>
                  <input
                    id="brs-balance"
                    className="input sm:w-52"
                    inputMode="decimal"
                    placeholder="e.g. 367227.97"
                    value={balanceForm.value}
                    disabled={!canEdit}
                    onChange={(e) => setBalanceInput({ ...balanceForm, value: e.target.value })}
                  />
                </div>
                {balanceForm.value.trim() !== "" && (
                  <>
                    <div>
                      <label className="label" htmlFor="brs-paper">
                        Read from
                      </label>
                      <select
                        id="brs-paper"
                        className="input sm:w-44"
                        value={balanceForm.paper}
                        disabled={!canEdit}
                        onChange={(e) => setBalanceInput({ ...balanceForm, paper: e.target.value })}
                      >
                        <option value="statement">Bank statement</option>
                        <option value="passbook">Passbook</option>
                        <option value="certificate">Bank&apos;s certificate</option>
                      </select>
                    </div>
                    {canEdit ? (
                      <div className="sm:w-44">
                        <label className="label">Seen on (optional)</label>
                        <DatePicker value={balanceForm.seenOn} onChange={(v) => setBalanceInput({ ...balanceForm, seenOn: v })} />
                      </div>
                    ) : (
                      balanceForm.seenOn && <p className="pb-2.5 text-sm text-slate-600">Seen on {balanceForm.seenOn}</p>
                    )}
                  </>
                )}
                {canEdit && balanceInput?.key === key && (
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy ? "Saving…" : "Save"}
                  </button>
                )}
              </form>
            </div>
            <dl className="flex flex-wrap gap-6 text-sm">
              <div>
                <dt className="text-slate-500">Bank book</dt>
                <dd className="tabular text-lg font-bold text-slate-900">{formatMoney(recon.booksBalance)}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Bank should show</dt>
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
              The bank and the bank book agree
              {outstanding.length === 0
                ? "."
                : outstanding.length === 1
                  ? ", with the one entry below that is not in the bank yet."
                  : `, with the ${outstanding.length} entries below that are not in the bank yet.`}
            </Alert>
          ) : (
            <Alert tone="warning" title={`${formatMoney(Math.abs(recon.difference))} not explained`}>
              {recon.difference > 0
                ? "The bank shows more than expected: money the bank received that isn't in the books (bank interest, a member's direct deposit), or a payment marked as in the bank that isn't yet."
                : "The bank shows less than expected: bank charges, TDS or a payment not entered in the books, or a deposit marked as in the bank that isn't yet."}{" "}
              Compare the statement with the lists below and add any missing entries in{" "}
              <Link className="link" href={`${base}/transactions`}>
                Money in &amp; out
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
                <td className="font-semibold">Balance as per the bank book</td>
                <td className="num font-semibold">{formatMoney(recon.booksBalance)}</td>
              </tr>
              <tr>
                <td colSpan={2} className="pt-4 font-semibold text-slate-700">
                  Add: paid by the society, not yet taken from the bank
                </td>
              </tr>
              {recon.unpresented.length === 0 ? (
                <tr>
                  <td className="pl-6 text-slate-500">None</td>
                  <td className="num">—</td>
                </tr>
              ) : (
                recon.unpresented.map((i) => printItem(i, formatMoney(-i.effect)))
              )}
              <tr>
                <td colSpan={2} className="pt-4 font-semibold text-slate-700">
                  Less: deposited, not yet credited by the bank
                </td>
              </tr>
              {recon.uncredited.length === 0 ? (
                <tr>
                  <td className="pl-6 text-slate-500">None</td>
                  <td className="num">—</td>
                </tr>
              ) : (
                recon.uncredited.map((i) => printItem(i, `(${formatMoney(i.effect)})`))
              )}
              {recon.enteredLater.length > 0 && (
                <>
                  <tr>
                    <td colSpan={2} className="pt-4 font-semibold text-slate-700">
                      {ENTERED_LATER}
                    </td>
                  </tr>
                  {recon.enteredLater.map((i) => printItem(i, i.effect < 0 ? `(${formatMoney(-i.effect)})` : formatMoney(i.effect)))}
                </>
              )}
              {recon.returned.length > 0 && (
                <>
                  <tr>
                    <td colSpan={2} className="pt-4 font-semibold text-slate-700">
                      {RETURNED}
                    </td>
                  </tr>
                  {recon.returned.map((r) => (
                    <tr key={r.reversal.id}>
                      <td className="pl-6">
                        {returnedWords(r)}
                        {r.reversal.chequeNumber ? ` · Chq ${r.reversal.chequeNumber}` : ""}: {formatMoney(Math.abs(r.reversal.effect))}
                      </td>
                      <td className="num">—</td>
                    </tr>
                  ))}
                </>
              )}
              <tr className="border-t-2 border-slate-800">
                <td className="font-semibold">Balance the bank should show</td>
                <td className="num font-semibold">{formatMoney(recon.expectedStatement)}</td>
              </tr>
              <tr>
                <td>Balance as per {paperWords(saved)}</td>
                <td className="num">{recon.statementBalance === null ? "not entered" : formatMoney(recon.statementBalance)}</td>
              </tr>
              {recon.statementBalance !== null && (
                <tr>
                  <td className="font-semibold">Difference</td>
                  <td className={`num font-semibold ${matched ? "text-emerald-700" : "text-red-600"}`}>
                    {matched ? "Nil" : formatMoney(recon.difference || 0)}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <div className="print-only">
            <div className="flex justify-between gap-10 pt-16 text-sm">
              <span className="w-56 border-t border-slate-500 pt-1">Prepared by</span>
              <span className="w-56 border-t border-slate-500 pt-1 text-right">{data.society.signatory || "Treasurer"}</span>
            </div>
          </div>
        </article>

        <Section
          className="no-print"
          title={`Not in the bank by ${formatDate(asOf)}`}
          description="Entries of the books the bank hadn't processed by this date. When the statement shows one, mark it with the date."
          actions={
            canEdit &&
            unmarked.length > 1 && (
              <button type="button" className="btn btn-secondary btn-sm" disabled={busy || data.loading} onClick={() => openClearing(unmarked)}>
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
                    <div className="flex flex-wrap gap-2">
                      {i.source === "earlier" && oldCheques.some((c) => c.id === i.id) && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={busy || data.loading}
                          onClick={() => setReturning({ receipt: oldCheques.find((c) => c.id === i.id) || null })}
                        >
                          Returned by the bank
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={busy || data.loading}
                        onClick={() => openClearing([i])}
                      >
                        <Icon name="check" /> In the bank on…
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {canEdit && oldCheques.length > 0 && (
            <p className="border-t border-slate-100 px-4 py-3 text-sm text-slate-600 sm:px-5">
              Did the bank return a cheque of last year that isn&apos;t in this list?{" "}
              <button type="button" className="link" onClick={() => setReturning({ receipt: null })}>
                Enter the return
              </button>
            </p>
          )}
        </Section>

        <Section
          className="no-print"
          title={`Reached the bank in ${selectedMonth !== null ? monthName(selectedMonth) : "this month"}`}
          description="UPI and bank transfers count as in the bank on the day of the entry unless you say otherwise."
          flush
        >
          {clearedThisMonth.length + recon.returned.length === 0 ? (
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
                    <button type="button" className="btn btn-ghost btn-sm" disabled={busy || data.loading} onClick={() => undoClear(i)}>
                      Not in the bank yet
                    </button>
                  )}
                </li>
              ))}
              {recon.returned.map((r) => (
                <li key={r.reversal.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-slate-900">{returnedWords(r)}</p>
                    <p className="text-xs text-slate-500">
                      {r.reversal.chequeNumber ? `Cheque ${r.reversal.chequeNumber} · ` : ""}the receipt and its return cancel each other
                    </p>
                    <div className="mt-1 flex gap-1.5">
                      <Badge tone="red">Returned</Badge>
                    </div>
                  </div>
                  <span className="tabular font-semibold text-slate-500">{formatMoney(Math.abs(r.reversal.effect))}</span>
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
              ? `Cheques of FY ${data.previousYear.year} that the bank hadn't passed by its end are in the list above by themselves, and older ones too when each year since was compared with the bank. Add here only cheques from before the books in this app.`
              : `Cheques given or deposited before ${range ? formatDate(range.start) : "this year"} that the bank passed only later. Copy them from last year's bank reconciliation.`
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
          {openingItems.length + carriedItems.length === 0 ? (
            <p className="px-4 py-4 text-sm text-slate-500 sm:px-5">None added.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {[...openingItems, ...carriedItems].map((o) => (
                <li key={o.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-slate-900">{o.particulars}</p>
                    <p className="text-xs text-slate-500">
                      {formatDate(o.date)} · {o.direction === "out" ? "Paid by cheque" : "Deposited"}
                      {o.chequeNumber ? ` · Cheque ${o.chequeNumber}` : ""}
                      {o.clearedOn ? ` · in the bank ${formatDate(o.clearedOn)}` : " · not in the bank yet"}
                      {carriedItems.includes(o) ? " · typed in an earlier year" : ""}
                    </p>
                  </div>
                  <span className="tabular font-semibold">{formatMoney(o.amount)}</span>
                  {canEdit && !carriedItems.includes(o) && (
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
        description={
          clearing && clearing.items.length > 1
            ? "All of them get this date. Entries the statement shows on other days are better marked one by one, or by importing the statement."
            : "The date the bank statement shows for this entry."
        }
      >
        <form onSubmit={confirmClear} className="space-y-4">
          {clearing && (
            <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
              {clearing.items.length > 1
                ? `${clearing.items.length} entries, ${formatDate(clearing.items[0].date)} to ${formatDate(clearing.items[clearing.items.length - 1].date)}`
                : `${clearing.items[0].particulars} · ${formatMoney(Math.abs(clearing.items[0].effect))} · entry ${formatDate(clearing.items[0].date)}${
                    clearing.items[0].chequeNumber ? ` · Cheque ${clearing.items[0].chequeNumber}` : ""
                  }`}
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
        description="From last year's bank reconciliation: a cheque the bank hadn't passed by the last day of that year."
        unsaved={!!openingForm && !!(openingForm.amount || openingForm.particulars || openingForm.date)}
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
                  <option value="out">Cheque paid by the society</option>
                  <option value="in">Cheque deposited</option>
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
            {imported.otherYears.map(([label, count]) => (
              <Alert key={label} tone="info">
                {count === 1 ? "1 line belongs" : `${count} lines belong`} to {label} and {count === 1 ? "is" : "are"} left out here. Check{" "}
                {count === 1 ? "it" : "them"} on that year&apos;s page.
              </Alert>
            ))}
            {imported.matches.length === 0 && (
              <Alert tone="warning">
                No line fits the entries of {severalBanks ? bank.name : "this account"}. Is this file of another account? Check the account number on
                the statement.
              </Alert>
            )}
            {imported.balancesUnread && (
              <Alert tone="warning">The balances in this file couldn&apos;t be read. Type the bank&apos;s balance yourself.</Alert>
            )}
            <div>
              <h3 className="mb-1 font-semibold text-slate-900">
                Found in the books ({imported.matches.length})
              </h3>
              <p className="mb-2 text-slate-500">
                Same amount, nearest date
                {imported.matches.some((m) => m.byCheque) ? " (or the same cheque or reference number)" : ""}. Untick any that
                don&apos;t belong together.
                {changedMatches.some((m) => m.items.length > 1) &&
                  " Several entries beside one line of the bank are one payment, e.g. a cheque for several months: they are marked together."}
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
                              aria-label={`Use match for ${m.items.map((i) => i.particulars).join(", ")}`}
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
                            {m.items.length > 1 ? (
                              <>
                                <span className="font-medium">{m.items.length} entries, one payment:</span>
                                <ul className="list-disc pl-4">
                                  {m.items.map((i) => (
                                    <li key={i.id}>
                                      {i.particulars}: <span className="tabular">{formatMoney(i.effect * Math.sign(m.line.credit || -m.line.debit))}</span>
                                    </li>
                                  ))}
                                </ul>
                              </>
                            ) : (
                              m.item.particulars
                            )}
                            <div className="text-xs text-slate-500">
                              {[...new Set(m.items.map((i) => formatDate(i.date)))].join(", ")}
                              {m.byCheque ? (m.item.chequeNumber ? " · same cheque no." : " · same reference no.") : m.byName ? " · name matches" : ""}
                            </div>
                          </td>
                          <td className="num">{formatMoney(m.line.credit || m.line.debit)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {imported.balances.length > 0 && (
              <div>
                <h3 className="mb-1 font-semibold text-slate-900">The bank&apos;s balances</h3>
                <ul className="space-y-1">
                  {imported.balances.map((b) => (
                    <li key={b.key} className="flex items-center gap-2">
                      <input
                        id={`bal-${b.key}`}
                        type="checkbox"
                        checked={alreadySaved(b) || !skip.has(`balance:${b.key}`)}
                        disabled={alreadySaved(b)}
                        onChange={() => toggle(`balance:${b.key}`)}
                      />
                      <label htmlFor={`bal-${b.key}`}>
                        {monthName(b.month)}: <span className="tabular font-semibold">{formatMoney(b.balance)}</span>
                        {b.whole ? "" : ` – the balance on ${formatDate(b.date)}. Tick it only if nothing followed that month.`}
                        {alreadySaved(b)
                          ? " (saved already)"
                          : savedBalances?.[b.key]
                            ? ` (replaces ${formatMoney(Number(savedBalances[b.key].balance))}${settled.includes(monthEnd(b.month)) ? ", which agrees" : ""})`
                            : ""}
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {imported.sameNumber.length > 0 && (
              <Alert tone="warning" title="In the books already, but something doesn't fit">
                <ul className="list-disc space-y-1 pl-4">
                  {imported.sameNumber.map((s) => (
                    <li key={s.line.row}>
                      {formatDate(s.line.date)}, {s.line.credit ? "in" : "out"} {formatMoney(s.line.credit || s.line.debit)} at the bank. {sameNumberWords(s)}
                    </li>
                  ))}
                </ul>
              </Alert>
            )}

            {imported.unmatchedLines.length > 0 && (
              <div>
                <h3 className="mb-1 font-semibold text-slate-900">
                  In the statement, not in the books ({imported.unmatchedLines.length})
                </h3>
                <p className="mb-2 text-slate-500">
                  Usually bank charges, interest, TDS or a member paying straight into the account. Add them in{" "}
                  <Link className="link" href={`${base}/transactions`}>
                    Money in &amp; out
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
              <button type="button" className="btn btn-primary" disabled={busy || nothingTicked} onClick={applyImport}>
                {busy ? "Saving…" : "Apply"}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {returning && range && ownerId && (
        <ReturnedChequeDialog
          receipt={returning.receipt}
          cheques={oldCheques}
          clearedOf={clearedOf}
          yearLabel={data.year?.year || ""}
          range={range}
          bankNameOf={severalBanks ? (id) => accounts.find((a) => a.bank.id === id)?.bank.name || REMOVED_BANK : undefined}
          settledIn={(id) => settledDays(otherYears, id).filter((day) => day >= range.start)}
          owner={{ societyId, yearId, userId: ownerId }}
          onClose={() => setReturning(null)}
          onSaved={(text) => {
            setReturning(null);
            setNote(text);
            data.reload();
          }}
        />
      )}
      {note && <SavedNote text={note} onClose={() => setNote("")} />}
    </div>
  );
}
