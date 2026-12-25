"use client";

import { useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { DatePicker } from "@/components/DatePicker";
import { DocumentHeader } from "@/components/DocumentHeader";
import { Icon } from "@/components/Icon";
import { Alert, Field, PageHeader, PageLoader } from "@/components/ui";
import { useYearAccess } from "@/context/SocietyAccess";
import { changedPaths } from "@/lib/updatePaths";
import { headAccount } from "@/lib/accounts";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { type BudgetRow, budgetKey, budgetRows, fromLastYear, lastYearLines, monthsGone, outsideBudget } from "@/lib/budget";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";
import { countedIncomeHeads, getFinancialYearRange, keepsOldDues } from "@/lib/memberDues";
import { fileName } from "@/lib/tableExcel";
import { type FileKind, saveTables } from "@/lib/reportFiles";
import { AutoDownload } from "@/components/AutoDownload";
import { PREVIOUS_DUES_HEAD, expenseTypeOptions, incomeTypeOptions } from "@/lib/transactionHeads";
import { chartFor, useAccounts, usePreviousAccounts } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "—");

export default function BudgetPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const data = useYearData(societyId, yearId);
  const accounts = useAccounts(data);
  const previousBooks = usePreviousAccounts(data);
  const previous = useMemo(() => lastYearLines(data.year?.lastYearFigures, previousBooks), [data.year, previousBooks]);
  const chart = chartFor(data);
  const { canEdit } = useYearAccess();
  const [now] = useState(() => Date.now());

  const [editing, setEditing] = useState<{
    lines: Record<string, string>;
    extra: string[];
    approvedOn: string;
    note: string;
    increase: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const budget = data.year?.budget || null;
  const rows = useMemo(
    () => budgetRows({ budget, actual: accounts, previous, extra: editing?.extra, chart }),
    [budget, accounts, previous, editing?.extra, chart],
  );
  const range = getFinancialYearRange(data.year?.year);
  const gone = range ? monthsGone(range.start, Math.min(now, range.end)) : 0;

  // Heads that can be budgeted (income and expenditure accounts).
  const addable = useMemo(() => {
    const duesHeads = countedIncomeHeads(data.demands, keepsOldDues(data.year));
    const seen = new Set(rows.map((r) => r.account));
    const out: Array<{ account: string; label: string }> = [];
    const consider = (kind: "income" | "expense" | "demand", name: string) => {
      const account = headAccount(chart, kind, name, duesHeads);
      if (seen.has(account) || !(account.startsWith("inc:") || account.startsWith("exp:"))) return;
      seen.add(account);
      out.push({ account, label: `${account.startsWith("inc:") ? "Income" : "Expense"} – ${account.slice(4)}` });
    };
    data.demands.forEach((d) => consider("demand", d.name));
    // Last year's dues that come in are no income of this year.
    incomeTypeOptions.filter((o) => o.value !== PREVIOUS_DUES_HEAD).forEach((o) => consider("income", o.value));
    expenseTypeOptions.forEach((o) => consider("expense", o.value));
    return out.sort((a, b) => a.label.localeCompare(b.label));
  }, [rows, chart, data.demands, data.year]);

  const valueOf = (r: BudgetRow) => {
    if (!editing) return r.budget;
    const text = editing.lines[r.account];
    return text === undefined || text === "" ? null : Number(text) || 0;
  };
  const total = (type: BudgetRow["type"], pick: (r: BudgetRow) => number | null) =>
    rows.filter((r) => r.type === type).reduce((s, r) => s + (pick(r) || 0), 0);
  const budgetIncome = total("income", valueOf);
  const budgetExpense = total("expense", valueOf);
  const actualIncome = total("income", (r) => r.actual);
  const actualExpense = total("expense", (r) => r.actual);
  const lastIncome = total("income", (r) => r.lastYear);
  const lastExpense = total("expense", (r) => r.lastYear);
  const hasBudget = rows.some((r) => r.budget !== null);
  const outside = rows.filter((r) => outsideBudget(r, hasBudget));
  const outsideText = outside.map((r) => `${r.name} ${formatMoney(r.actual)}`).join("; ");

  const startEditing = () => {
    const lines: Record<string, string> = {};
    rows.forEach((r) => {
      if (r.budget !== null) lines[r.account] = String(r.budget);
    });
    setError("");
    setEditing({
      lines,
      extra: [],
      approvedOn: budget?.approvedOn ? formatDate(budget.approvedOn) : "",
      note: budget?.note || "",
      increase: "5",
    });
  };

  const save = async () => {
    if (!editing) return;
    const lines: Record<string, number> = {};
    Object.entries(editing.lines).forEach(([account, text]) => {
      if (text.trim() === "") return;
      // A 0 stays: nothing is to be spent under that head.
      lines[budgetKey(account)] = Math.round((Number(text) || 0) * 100) / 100;
    });
    const approvedOn = editing.approvedOn ? parseDDMMYYYY(editing.approvedOn) : null;
    if (editing.approvedOn && approvedOn === null) {
      setError("Write the approval date as dd/mm/yyyy.");
      return;
    }
    const record = { lines, approvedOn, note: editing.note.trim(), updatedAt: Date.now() };
    setBusy(true);
    setError("");
    try {
      const path = `financialYears/${yearId}/budget`;
      await saveChanges(
        // Only what changed: another line, or a note, can have been saved on another computer meanwhile.
        { ...changedPaths(`${path}/lines`, budget?.lines, lines), ...changedPaths(path, { note: "", ...budget, lines: null }, { ...budget, ...record, lines: null }) },
        {
          societyId,
          yearId,
          action: budget ? "update" : "create",
          entity: "budget",
          entityId: yearId,
          summary: `Budget for FY ${data.year?.year}: income ${formatMoney(budgetIncome)}, expenditure ${formatMoney(budgetExpense)}`,
          before: budget,
          after: record,
        },
      );
      setEditing(null);
      data.reload();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const exportExcel = (kind: FileKind = "excel") => {
    const line = (r: BudgetRow) => [r.name, r.lastYear || null, r.budget, r.actual || null, r.budget === null ? null : r.actual - r.budget];
    saveTables(kind, 
      [
        {
          sheet: "Budget",
          title: [data.society.name || "Society", `Budget and actuals – FY ${data.year?.year || ""}`],
          columns: [
            { header: "Head", width: 36 },
            { header: "Last year", width: 16, money: true },
            { header: "Budget", width: 16, money: true },
            { header: accounts?.yearOver ? "Actual" : "Actual so far", width: 16, money: true },
            { header: "Actual − budget", width: 16, money: true },
          ],
          rows: [
            ["INCOME", null, null, null, null],
            ...rows.filter((r) => r.type === "income").map(line),
            ["Total income", lastIncome, budgetIncome, actualIncome, actualIncome - budgetIncome],
            ["EXPENDITURE", null, null, null, null],
            ...rows.filter((r) => r.type === "expense").map(line),
            ["Total expenditure", lastExpense, budgetExpense, actualExpense, actualExpense - budgetExpense],
          ],
          footer: [["Surplus / (deficit)", lastIncome - lastExpense, budgetIncome - budgetExpense, actualIncome - actualExpense, null]],
          notes: [
            ...(budget?.approvedOn ? [`Approved by the general body on ${formatDate(budget.approvedOn)}.`] : []),
            ...(outside.length ? [`Spent, but not in the budget: ${outsideText}.`] : []),
          ],
        },
      ],
      fileName("Budget", data.society.name || "Society", data.year?.year || ""),
    );
  };

  if (data.loading || !accounts) return <div className="page"><PageLoader /></div>;
  if (data.error) {
    return (
      <div className="page">
        <Alert tone="danger">{data.error}</Alert>
      </div>
    );
  }

  const section = (type: BudgetRow["type"], title: string) => {
    const list = rows.filter((r) => r.type === type);
    const bt = type === "income" ? budgetIncome : budgetExpense;
    const at = type === "income" ? actualIncome : actualExpense;
    const lt = type === "income" ? lastIncome : lastExpense;
    const over = type === "expense" && hasBudget && at - bt > 0.5;
    return (
      <>
        <tr className="bg-slate-50">
          <td colSpan={6} className="font-semibold text-slate-900">
            {title}
          </td>
        </tr>
        {list.map((r) => {
          const b = valueOf(r);
          const diff = b === null ? null : r.actual - b;
          const notPlanned = !editing && outsideBudget(r, hasBudget);
          const bad = diff !== null && (type === "expense" ? diff > 0.5 : diff < -0.5 && accounts.yearOver);
          return (
            <tr key={r.account}>
              <td>{r.name}</td>
              <td className="num text-slate-500">{r.lastYear ? formatMoney(r.lastYear) : "—"}</td>
              <td className="num">
                {editing ? (
                  <input
                    className="input no-print w-32 text-right"
                    type="number"
                    step="100"
                    inputMode="decimal"
                    aria-label={`Budget for ${r.name}`}
                    value={editing.lines[r.account] ?? ""}
                    onChange={(e) => setEditing({ ...editing, lines: { ...editing.lines, [r.account]: e.target.value } })}
                  />
                ) : b === null ? (
                  "—"
                ) : (
                  formatMoney(b)
                )}
              </td>
              <td className="num">{r.actual ? formatMoney(r.actual) : "—"}</td>
              <td className={`num ${bad || notPlanned ? "font-semibold text-red-600" : ""}`}>
                {notPlanned ? "not in the budget" : diff === null ? "—" : `${diff > 0 ? "+" : diff < 0 ? "−" : ""}${formatMoney(Math.abs(diff))}`}
              </td>
              <td className="num text-slate-600">{b ? pct(r.actual, b) : "—"}</td>
            </tr>
          );
        })}
        <tr className="font-semibold">
          <td>Total {type === "income" ? "income" : "expenditure"}</td>
          <td className="num text-slate-500">{formatMoney(lt)}</td>
          <td className="num">{formatMoney(bt)}</td>
          <td className="num">{formatMoney(at)}</td>
          <td className={`num ${over ? "text-red-600" : ""}`}>{formatMoney(at - bt)}</td>
          <td className={`num ${over ? "text-red-600" : ""}`}>{pct(at, bt)}</td>
        </tr>
      </>
    );
  };

  return (
    <div className="page">
      <div className="no-print">
        <PageHeader
          title="Budget"
          description={`What the society plans to collect and spend in FY ${data.year?.year}, against the actual figures${
            accounts.yearOver ? "" : ` so far (${gone} of 12 months gone)`
          }.`}
          actions={
            editing ? (
              <>
                <button type="button" className="btn btn-secondary" onClick={() => setEditing(null)}>
                  Cancel
                </button>
                <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
                  {busy ? "Saving…" : "Save budget"}
                </button>
              </>
            ) : (
              <>
                <button type="button" className="btn btn-secondary" onClick={() => exportExcel("word")} title="Download as a Word file">
                  <Icon name="file" /> Word
                </button>
                <AutoDownload run={() => exportExcel("word")} />
                <button type="button" className="btn btn-secondary" onClick={() => exportExcel("excel")}>
                  <Icon name="download" /> Excel
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => window.print()}>
                  <Icon name="printer" /> Print
                </button>
                {canEdit && (
                  <button type="button" className="btn btn-primary" onClick={startEditing}>
                    <Icon name="edit" /> {hasBudget ? "Edit budget" : "Make the budget"}
                  </button>
                )}
              </>
            )
          }
        />
      </div>

      <div className="space-y-5">
        {error && <Alert tone="danger">{error}</Alert>}
        {!hasBudget && !editing && (
          <div className="no-print">
            <Alert tone="info" title="No budget yet">
              The committee prepares the budget and the general body approves it. Start from last year&apos;s figures with
              “Make the budget”.
            </Alert>
          </div>
        )}

        {outside.length > 0 && !editing && (
          <div className="no-print">
            <Alert tone="warning" title="Spent, but not in the budget">
              {outsideText}. Tell the general body, or add these heads with “Edit budget” if it approved them.
            </Alert>
          </div>
        )}

        {editing && (
          <div className="card no-print space-y-4 p-4 sm:p-5">
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Last year's figures plus (%)" htmlFor="b-increase">
                <input
                  id="b-increase"
                  className="input w-28"
                  type="number"
                  step="1"
                  value={editing.increase}
                  onChange={(e) => setEditing({ ...editing, increase: e.target.value })}
                />
              </Field>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={!previous}
                onClick={() => {
                  const filled = fromLastYear(rows, Number(editing.increase) || 0);
                  const lines = { ...editing.lines };
                  Object.entries(filled).forEach(([account, amount]) => (lines[account] = String(amount)));
                  setEditing({ ...editing, lines });
                }}
              >
                Fill from last year
              </button>
              {!previous && <span className="text-xs text-slate-500">Last year&apos;s figures aren&apos;t in the app. Type them on “Last year&apos;s figures”.</span>}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Add a head" htmlFor="b-add">
                <select
                  id="b-add"
                  className="input"
                  value=""
                  onChange={(e) => e.target.value && setEditing({ ...editing, extra: [...editing.extra, e.target.value] })}
                >
                  <option value="">Choose…</option>
                  {addable.map((a) => (
                    <option key={a.account} value={a.account}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Approved by the general body on">
                <DatePicker value={editing.approvedOn} onChange={(v) => setEditing({ ...editing, approvedOn: v })} />
              </Field>
            </div>
            <Field label="Note" htmlFor="b-note">
              <input
                id="b-note"
                className="input"
                value={editing.note}
                placeholder="e.g. Maintenance raised to ₹2,500 a month from April"
                onChange={(e) => setEditing({ ...editing, note: e.target.value })}
              />
            </Field>
          </div>
        )}

        <div className="no-print grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="card p-4">
            <p className="text-sm text-slate-500">Budgeted {budgetIncome - budgetExpense >= 0 ? "surplus" : "deficit"}</p>
            <p className="tabular text-xl font-bold text-slate-900">{formatMoney(Math.abs(budgetIncome - budgetExpense))}</p>
          </div>
          <div className="card p-4">
            <p className="text-sm text-slate-500">
              Actual {actualIncome - actualExpense >= 0 ? "surplus" : "deficit"}
              {accounts.yearOver ? "" : " so far"}
            </p>
            <p className={`tabular text-xl font-bold ${actualIncome - actualExpense < 0 ? "text-red-600" : "text-slate-900"}`}>
              {formatMoney(Math.abs(actualIncome - actualExpense))}
            </p>
          </div>
          <div className="card p-4">
            <p className="text-sm text-slate-500">Expenditure used</p>
            <p className={`tabular text-xl font-bold ${hasBudget && actualExpense - budgetExpense > 0.5 ? "text-red-600" : "text-slate-900"}`}>
              {pct(actualExpense, budgetExpense)}
            </p>
            {!accounts.yearOver && <p className="text-xs text-slate-500">{Math.round((gone / 12) * 100)}% of the year gone</p>}
          </div>
        </div>

        <div className="card print-sheet overflow-hidden print:overflow-visible">
          <div className="hidden print:block">
            <DocumentHeader
              society={data.society}
              title="Budget and actuals"
              subtitle={`FY ${data.year?.year}${budget?.approvedOn ? ` · approved by the general body on ${formatDate(budget.approvedOn)}` : ""}`}
            />
          </div>
          <div className="overflow-x-auto">
            <table className="table min-w-[640px]">
              <thead>
                <tr>
                  <th>Head</th>
                  <th className="num">Last year</th>
                  <th className="num">Budget</th>
                  <th className="num">{accounts.yearOver ? "Actual" : "Actual so far"}</th>
                  <th className="num">Actual − budget</th>
                  <th className="num">Used</th>
                </tr>
              </thead>
              <tbody>
                {section("income", "Income")}
                {section("expense", "Expenditure")}
                <tr className="border-t-2 border-slate-300 font-bold">
                  <td>Surplus / (deficit)</td>
                  <td className="num text-slate-500">{formatMoney(lastIncome - lastExpense)}</td>
                  <td className="num">{formatMoney(budgetIncome - budgetExpense)}</td>
                  <td className="num">{formatMoney(actualIncome - actualExpense)}</td>
                  <td />
                  <td />
                </tr>
              </tbody>
            </table>
          </div>
          {budget?.note && <p className="px-4 py-3 text-sm text-slate-600 sm:px-5">{budget.note}</p>}
        </div>
        <p className="no-print text-xs text-slate-500">
          Actual figures come from Final accounts (Income &amp; Expenditure), so heads moved to the balance sheet under
          “Income &amp; expense heads” don&apos;t show here.
        </p>
      </div>
    </div>
  );
}
