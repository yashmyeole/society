"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { DatePicker } from "@/components/DatePicker";
import { ProvisionsDialog } from "@/components/ProvisionsDialog";
import { Alert, Badge, EmptyState, Field, PageHeader, PageLoader, Section } from "@/components/ui";
import { useAuth } from "@/context/AuthContext";
import { useYearAccess } from "@/context/SocietyAccess";
import {
  type ChartConfig,
  type JournalLine,
  WRITTEN_BACK_PRESET,
  accountChoices,
  accountInfo,
  headAccount,
} from "@/lib/accounts";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { BAD_DEBTS, BAD_DEBTS_WRITTEN_OFF, isBadDebts } from "@/lib/badDebts";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { lastYearExpenditure, yearLabelBefore } from "@/lib/finalStatements";
import { formatMoney } from "@/lib/format";
import { INTEREST_HEAD_NAME, getFinancialYearRange } from "@/lib/memberDues";
import { PROVISION_PRESET } from "@/lib/provisions";
import { FD_RENEWAL_PRESET } from "@/lib/fdRenewal";
import { expenseTypeOptions, incomeTypeOptions } from "@/lib/transactionHeads";
import { chartFor, useAccounts, usePreviousAccounts } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

const footerClass = "flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end";
const round2 = (n: number) => Math.round(n * 100) / 100;

type PresetId =
  | "provision"
  | "prepaid"
  | "accrued"
  | "advance-income"
  | "depreciation"
  | "asset-bought"
  | "fd-interest"
  | "tds-bank"
  | "to-fund"
  | "from-fund"
  | "free";

interface Preset {
  id: PresetId;
  title: string;
  hint: string;
  /** Which pickers the form shows. */
  needs: Array<"expense" | "income" | "asset" | "fund" | "credit">;
  reverseNextYear?: boolean;
  lines?: (f: PresetFields, chart: ChartConfig) => JournalLine[];
  narration?: (f: PresetFields, chart: ChartConfig) => string;
}

interface PresetFields {
  amount: number;
  expense: string;
  income: string;
  asset: string;
  fund: string;
  credit: string;
}

const dr = (account: string, amount: number): JournalLine => ({ account, debit: amount, credit: 0 });
const cr = (account: string, amount: number): JournalLine => ({ account, debit: 0, credit: amount });
const nameOf = (account: string, chart: ChartConfig) => accountInfo(account, chart).name;

/** The expense a contribution to a fund is booked under: bad debts have a line of their own. */
const setAsideFor = (fund: string, chart: ChartConfig) =>
  isBadDebts(nameOf(fund, chart)) ? `exp:${BAD_DEBTS}` : `exp:Transfer to ${nameOf(fund, chart)}`;

/** Entered elsewhere: they stay what they are when they are changed here. */
const KEPT_PRESETS: string[] = [WRITTEN_BACK_PRESET, FD_RENEWAL_PRESET];

const PRESETS: Preset[] = [
  {
    // Has a form of its own, for all of them at once (ProvisionsDialog).
    id: "provision",
    title: "Provision, or a bill for this year not yet paid",
    hint: "",
    needs: [],
  },
  {
    id: "prepaid",
    title: "Paid now for next year (prepaid)",
    hint: "E.g. insurance or AMC paid in advance. Moves the part for next year out of this year's expense.",
    needs: ["expense"],
    reverseNextYear: true,
    lines: (f) => [dr("prepaid", f.amount), cr(f.expense, f.amount)],
    narration: (f, c) => `${nameOf(f.expense, c)} paid in advance for next year`,
  },
  {
    id: "accrued",
    title: "Income earned, not yet received",
    hint: "E.g. interest on an FD for the months up to 31 March, received later.",
    needs: ["income"],
    reverseNextYear: true,
    lines: (f) => [dr("accruedIncome", f.amount), cr(f.income, f.amount)],
    narration: (f, c) => `${nameOf(f.income, c)} accrued, not yet received`,
  },
  {
    id: "advance-income",
    title: "Received now, belongs to next year",
    hint: "Income (other than members' dues, which the ledger handles) received this year for next year.",
    needs: ["income"],
    reverseNextYear: true,
    lines: (f) => [dr(f.income, f.amount), cr("incomeInAdvance", f.amount)],
    narration: (f, c) => `${nameOf(f.income, c)} received in advance`,
  },
  {
    id: "depreciation",
    title: "Depreciation",
    hint: "Wear and tear of one asset for the year, as worked out for the audit. “Assets & depreciation” works it out for every asset at once.",
    needs: ["asset"],
    lines: (f) => [dr("exp:Depreciation", f.amount), cr(f.asset, f.amount)],
    narration: (f, c) => `Depreciation for the year on ${nameOf(f.asset, c)}`,
  },
  {
    id: "asset-bought",
    title: "Asset bought (paid under an expense head)",
    hint: "E.g. a pump or CCTV whose payment was recorded as an expense: moves the cost out of the year's expenses and adds it to the asset.",
    needs: ["asset", "expense"],
    lines: (f) => [dr(f.asset, f.amount), cr(f.expense, f.amount)],
    narration: (f, c) => `${nameOf(f.asset, c)} bought – moved out of ${nameOf(f.expense, c)}`,
  },
  {
    id: "fd-interest",
    title: "Interest added to a fixed deposit",
    hint: "Interest the bank added to a cumulative FD (from the interest certificate). Goes to income, or to the fund the FD belongs to.",
    needs: ["credit"],
    lines: (f) => [dr("investments", f.amount), cr(f.credit, f.amount)],
    narration: (f, c) => `Interest added to fixed deposits – ${nameOf(f.credit, c)}`,
  },
  {
    id: "tds-bank",
    title: "TDS deducted by the bank on interest",
    hint: "From Form 16A / 26AS. The interest entered was after TDS; this adds the TDS back to the interest and shows it as recoverable.",
    needs: ["credit"],
    lines: (f) => [dr("tdsReceivable", f.amount), cr(f.credit, f.amount)],
    narration: (f, c) => `TDS deducted by the bank on ${nameOf(f.credit, c)}`,
  },
  {
    id: "to-fund",
    title: "Transfer to a fund",
    hint: "Set aside part of the year's surplus, as decided in the general body meeting.",
    needs: ["fund"],
    lines: (f, c) => [dr(setAsideFor(f.fund, c), f.amount), cr(f.fund, f.amount)],
    narration: (f, c) => `Transfer to ${nameOf(f.fund, c)}`,
  },
  {
    id: "from-fund",
    title: "Expense met from a fund",
    hint: "E.g. major repairs paid out of the repairs fund: takes the expense out of the year's account and reduces the fund.",
    needs: ["fund", "expense"],
    lines: (f) => [dr(f.fund, f.amount), cr(f.expense, f.amount)],
    narration: (f, c) => `${nameOf(f.expense, c)} met from ${nameOf(f.fund, c)}`,
  },
  {
    id: "free",
    title: "Other (write your own)",
    hint: "Any debit and credit lines; they must add up to the same total.",
    needs: [],
  },
];

type Form = {
  id?: string;
  /** "": not chosen yet. */
  preset: PresetId | "";
  date: string;
  narration: string;
  amount: string;
  expense: string;
  income: string;
  asset: string;
  fund: string;
  credit: string;
  reverseNextYear: boolean;
  /** `head` is kept as it was saved (JournalLine). */
  lines: Array<{ account: string; debit: string; credit: string; head?: string | null }>;
};

export default function AdjustmentsPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const data = useYearData(societyId, yearId);
  const { user } = useAuth();
  const { canEdit } = useYearAccess();
  const chart = chartFor(data);
  const accounts = useAccounts(data);
  const previousAccounts = usePreviousAccounts(data);
  const range = getFinancialYearRange(data.year?.year);
  const [form, setForm] = useState<Form | null>(null);
  const [provisions, setProvisions] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const journals = useMemo(
    () =>
      Object.entries(data.year?.journals || {})
        .map(([id, j]) => ({ ...j, id }))
        .sort((a, b) => (a.date || 0) - (b.date || 0) || (a.createdAt || 0) - (b.createdAt || 0)),
    [data.year],
  );

  /** Entered in the members' ledgers; here to be read with the rest. */
  const writtenOff = useMemo(() => (accounts?.postings || []).filter((p) => p.source === "write-off"), [accounts]);

  const incomeHeads = useMemo(
    () =>
      Array.from(
        new Set([
          ...incomeTypeOptions.map((o) => o.value),
          "Bank Interest",
          INTEREST_HEAD_NAME,
          ...data.demands.map((h) => h.name),
          ...data.transactions.filter((t) => t.transactionType === "income").map((t) => t.incomeType || ""),
        ]),
      )
        .filter((h) => h && h !== "Contra" && h !== "F.D. Closed")
        // Share capital and the Reserve Fund's receipts aren't income (unless the society chose otherwise under Income & expense heads).
        .filter((h) => headAccount(chart, "income", h, []).startsWith("inc:"))
        .map((h) => `inc:${h}`),
    [chart, data.demands, data.transactions],
  );
  const expenseHeads = useMemo(
    () =>
      Array.from(
        new Set([
          ...expenseTypeOptions.map((o) => o.value),
          "Depreciation",
          ...data.transactions.filter((t) => t.transactionType === "expense").map((t) => t.expenseType || ""),
        ]),
      )
        .filter((h) => h && !["Contra", "Fixed Deposit", "Advance Return", "Electric Deposit"].includes(h))
        .map((h) => `exp:${h}`),
    [data.transactions],
  );
  const bsChoices = useMemo(() => accountChoices(chart), [chart]);
  // The Reserve Fund as one fund here; its parts (entrance fees …) fill themselves from the receipts.
  const funds = bsChoices.filter((c) => c.type === "fund" && !c.id.startsWith("reserve:"));
  const assets = bsChoices.filter((c) => c.id === "fixedAssets" || (c.id.startsWith("custom:") && ["Fixed assets", "Other assets"].includes(c.group)));

  const preset = PRESETS.find((p) => p.id === form?.preset);

  // The final accounts link here with ?add=provisions. Once, when the data is there.
  const linkHandled = useRef(false);
  useEffect(() => {
    if (data.loading || linkHandled.current || !canEdit) return;
    linkHandled.current = true;
    if (new URLSearchParams(window.location.search).get("add") !== "provisions") return;
    window.history.replaceState(null, "", window.location.pathname);
    setProvisions(true);
  }, [data.loading, canEdit]);

  const lastYear = useMemo(
    () =>
      data.year
        ? lastYearExpenditure({
            year: data.year,
            previous: data.previousYear && previousAccounts ? { label: data.previousYear.year, accounts: previousAccounts } : null,
          })
        : [],
    [data.year, data.previousYear, previousAccounts],
  );

  const fields = (f: Form): PresetFields => ({
    amount: round2(Number(f.amount) || 0),
    expense: f.expense,
    income: f.income,
    asset: f.asset,
    fund: f.fund,
    credit: f.credit,
  });

  const formLines = (f: Form): JournalLine[] => {
    if (f.preset === "free") {
      return f.lines
        .map((l) => ({
          account: l.account,
          debit: round2(Number(l.debit) || 0),
          credit: round2(Number(l.credit) || 0),
          ...(l.head && l.account === "payables" ? { head: l.head } : {}),
        }))
        .filter((l) => l.account && (l.debit || l.credit));
    }
    const p = PRESETS.find((x) => x.id === f.preset);
    return p?.lines ? p.lines(fields(f), chart) : [];
  };

  const openNew = () => {
    setError("");
    setForm({
      preset: "",
      date: range ? formatDate(range.end - 86400000) : formatDate(Date.now()),
      narration: "",
      amount: "",
      expense: expenseHeads[0] || "",
      income: incomeHeads.find((h) => h === "inc:F.D.R. Interest") || incomeHeads[0] || "",
      asset: "fixedAssets",
      fund: funds[0]?.id || "",
      credit: "inc:F.D.R. Interest",
      reverseNextYear: true,
      lines: [
        { account: "", debit: "", credit: "" },
        { account: "", debit: "", credit: "" },
      ],
    });
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form || !user) return;
    const date = parseDDMMYYYY(form.date);
    if (date === null || (range && (date < range.start || date >= range.end))) {
      setError(`Enter a date within FY ${data.year?.year} (usually 31 March).`);
      return;
    }
    const lines = formLines(form);
    const debit = round2(lines.reduce((s, l) => s + l.debit, 0));
    const credit = round2(lines.reduce((s, l) => s + l.credit, 0));
    if (!lines.length || debit <= 0) {
      setError("Enter the amount.");
      return;
    }
    if (lines.some((l) => !l.account)) {
      setError("Choose an account on every line.");
      return;
    }
    if (Math.abs(debit - credit) > 0.004) {
      setError(`Debits (${formatMoney(debit)}) and credits (${formatMoney(credit)}) must be equal.`);
      return;
    }
    const p = PRESETS.find((x) => x.id === form.preset);
    const narration = form.narration.trim() || p?.narration?.(fields(form), chart) || "Adjustment";
    const id = form.id || newKey(`financialYears/${yearId}/journals`);
    const before = data.year?.journals?.[id] || null;
    const record = {
      date,
      narration,
      lines,
      // Written back: known by it in “Last year's figures”.
      preset: before?.preset && KEPT_PRESETS.includes(before.preset) ? before.preset : form.preset,
      reverseNextYear: form.preset === "free" ? form.reverseNextYear : !!p?.reverseNextYear,
      createdAt: before?.createdAt || Date.now(),
      byEmail: user.email || "",
    };
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        { [`financialYears/${yearId}/journals/${id}`]: record },
        {
          societyId,
          yearId,
          action: before ? "update" : "create",
          entity: "journal",
          entityId: id,
          summary: `Adjustment ${formatMoney(debit)} – ${narration}`,
          before,
          after: record,
        },
      );
      setForm(null);
      data.reload();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    const j = data.year?.journals?.[id];
    if (!j || !window.confirm(`Delete the adjustment “${j.narration}”?`)) return;
    try {
      await saveChanges(
        { [`financialYears/${yearId}/journals/${id}`]: null },
        {
          societyId,
          yearId,
          action: "delete",
          entity: "journal",
          entityId: id,
          summary: `Deleted adjustment – ${j.narration}`,
          before: j,
        },
      );
      data.reload();
    } catch (err) {
      alert(saveErrorMessage(err));
    }
  };

  const edit = (id: string) => {
    const j = data.year?.journals?.[id];
    if (!j) return;
    if (j.preset === PROVISION_PRESET) {
      setProvisions(true);
      return;
    }
    setError("");
    // Edits always use the line editor so nothing is lost.
    setForm({
      id,
      preset: "free",
      date: formatDate(j.date),
      narration: j.narration || "",
      amount: "",
      expense: "",
      income: "",
      asset: "",
      fund: "",
      credit: "",
      reverseNextYear: !!j.reverseNextYear,
      lines: (j.lines || []).map((l) => ({
        account: l.account,
        debit: l.debit ? String(l.debit) : "",
        credit: l.credit ? String(l.credit) : "",
        head: l.head || null,
      })),
    });
  };

  if (data.loading) return <div className="page"><PageLoader /></div>;
  if (data.error) {
    return (
      <div className="page">
        <Alert tone="danger">{data.error}</Alert>
      </div>
    );
  }

  const accountSelect = (value: string, onChange: (v: string) => void, options: string[], label: string, id: string) => (
    <select id={id} aria-label={label} className="input" value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => (
        <option key={o} value={o}>
          {nameOf(o, chart)}
        </option>
      ))}
    </select>
  );

  // Only here: with the auditor's own debit and credit lines.
  const freeExpenses = [...expenseHeads, `exp:${BAD_DEBTS_WRITTEN_OFF}`];
  const allAccounts = [
    ...incomeHeads,
    ...freeExpenses,
    ...bsChoices.map((c) => c.id),
  ];
  const preview = form ? formLines(form) : [];

  return (
    <div className="page">
      <PageHeader
        title="Adjustments"
        description="Year-end entries that aren't receipts or payments: provisions, bills not yet paid, bad and doubtful debts, income earned but not received, depreciation, interest added to FDs, transfers to funds. They go into the final accounts only."
        actions={
          canEdit && (
            <>
              <button type="button" className="btn btn-secondary" onClick={openNew}>
                <Icon name="plus" /> Add adjustment
              </button>
              <button type="button" className="btn btn-primary" onClick={() => setProvisions(true)}>
                <Icon name="plus" /> Add provisions
              </button>
            </>
          )
        }
      />
      <Section flush>
        {journals.length === 0 ? (
          <EmptyState
            icon="file"
            title="No adjustments"
            description="Add them when closing the year, as the auditor advises. For the audit fee, education fund, sinking fund and bad debts, press “Add provisions”."
          />
        ) : (
          <ul className="divide-y divide-slate-100">
            {journals.map((j) => {
              const total = round2((j.lines || []).reduce((s, l) => s + (Number(l.debit) || 0), 0));
              return (
                <li key={j.id} className="px-4 py-3 sm:px-5">
                  <div className="flex flex-wrap items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-slate-900">{j.narration}</p>
                      <p className="text-xs text-slate-500">
                        {formatDate(j.date)}
                        {j.byEmail ? ` · ${j.byEmail}` : ""}
                      </p>
                      {j.reverseNextYear && (
                        <div className="mt-1">
                          <Badge tone="blue">
                            {(j.lines || []).some((l) => l.account === "payables") ? "Unpaid: goes on into next year" : "Turns around on 1 April"}
                          </Badge>
                        </div>
                      )}
                    </div>
                    <span className="tabular font-semibold">{formatMoney(total)}</span>
                    {canEdit && (
                      <div className="flex gap-1">
                        <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label={`Edit ${j.narration}`} onClick={() => edit(j.id)}>
                          <Icon name="edit" />
                        </button>
                        <button type="button" className="btn btn-danger-ghost btn-icon btn-sm" aria-label={`Delete ${j.narration}`} onClick={() => remove(j.id)}>
                          <Icon name="trash" />
                        </button>
                      </div>
                    )}
                  </div>
                  <table className="mt-2 w-full text-sm">
                    <tbody>
                      {(j.lines || []).map((l, i) => (
                        <tr key={i} className="text-slate-600">
                          <td className={l.credit ? "pl-6" : ""}>
                            {l.credit ? "To " : ""}
                            {nameOf(l.account, chart)}
                            {l.head ? ` – ${nameOf(l.head, chart)}` : ""}
                            {l.debit ? " Dr" : ""}
                          </td>
                          <td className="num w-28">{l.debit ? formatMoney(l.debit) : ""}</td>
                          <td className="num w-28">{l.credit ? formatMoney(l.credit) : ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </li>
              );
            })}
          </ul>
        )}
      </Section>
      {writtenOff.length > 0 && (
        <Section flush className="mt-4" title="Members' dues written off" description="Entered in the member's ledger, and undone there.">
          <ul className="divide-y divide-slate-100">
            {writtenOff.map((p) => (
              <li key={p.ref} className="px-4 py-3 sm:px-5">
                <div className="flex flex-wrap items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-slate-900">{p.narration}</p>
                    <p className="text-xs text-slate-500">
                      {formatDate(p.date)} ·{" "}
                      <Link className="link" href={`${base}/ledger?member=${encodeURIComponent(p.memberId || "")}`}>
                        Open the ledger
                      </Link>
                    </p>
                  </div>
                  <span className="tabular font-semibold">{formatMoney(p.lines.reduce((s, l) => s + Math.max(l.amount, 0), 0))}</span>
                </div>
                <table className="mt-2 w-full text-sm">
                  <tbody>
                    {p.lines.map((l) => (
                      <tr key={l.account} className="text-slate-600">
                        <td className={l.amount < 0 ? "pl-6" : ""}>
                          {l.amount < 0 ? "To " : ""}
                          {nameOf(l.account, chart)}
                          {l.amount > 0 ? " Dr" : ""}
                        </td>
                        <td className="num w-28">{l.amount > 0 ? formatMoney(l.amount) : ""}</td>
                        <td className="num w-28">{l.amount < 0 ? formatMoney(-l.amount) : ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <p className="mt-3 text-xs text-slate-500">
        See the effect in{" "}
        <Link className="link" href={`${base}/accounts`}>
          Final accounts
        </Link>
        . To write off a member&apos;s dues that can never be recovered, open the member in{" "}
        <Link className="link" href={`${base}/ledger`}>
          Each member&apos;s account
        </Link>{" "}
        and press “Write off dues”.
      </p>

      <Modal isOpen={form !== null} onClose={() => setForm(null)} title={form?.id ? "Edit adjustment" : "Add adjustment"} size="lg">
        {form && (
          <form onSubmit={save} className="space-y-4">
            {!form.id && (
              <Field label="What is it?" htmlFor="adj-preset">
                <select
                  id="adj-preset"
                  className="input"
                  value={form.preset}
                  onChange={(e) => {
                    if (e.target.value === "provision") {
                      setForm(null);
                      setProvisions(true);
                    } else setForm({ ...form, preset: e.target.value as PresetId | "" });
                  }}
                >
                  <option value="">Choose…</option>
                  {PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {preset && (
              <>
                {!form.id && <p className="-mt-2 text-sm text-slate-500">{preset.hint}</p>}

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Date" required>
                    <DatePicker required value={form.date} onChange={(v) => setForm({ ...form, date: v })} />
                  </Field>
                  {form.preset !== "free" && (
                    <Field label="Amount (₹)" htmlFor="adj-amount" required>
                      <input
                        id="adj-amount"
                        className="input"
                        type="number"
                        min="0"
                        step="0.01"
                        inputMode="decimal"
                        value={form.amount}
                        onChange={(e) => setForm({ ...form, amount: e.target.value })}
                      />
                    </Field>
                  )}
                  {preset.needs.includes("expense") && form.preset !== "free" && (
                    <Field label="Expense head" htmlFor="adj-expense">
                      {accountSelect(form.expense, (v) => setForm({ ...form, expense: v }), expenseHeads, "Expense head", "adj-expense")}
                    </Field>
                  )}
                  {preset.needs.includes("income") && form.preset !== "free" && (
                    <Field label="Income head" htmlFor="adj-income">
                      {accountSelect(form.income, (v) => setForm({ ...form, income: v }), incomeHeads, "Income head", "adj-income")}
                    </Field>
                  )}
                  {preset.needs.includes("asset") && form.preset !== "free" && (
                    <Field label="Asset" htmlFor="adj-asset">
                      {accountSelect(form.asset, (v) => setForm({ ...form, asset: v }), assets.map((a) => a.id), "Asset", "adj-asset")}
                    </Field>
                  )}
                  {preset.needs.includes("fund") && form.preset !== "free" && (
                    <Field label="Fund" htmlFor="adj-fund" hint={funds.length ? undefined : "Add funds in “Last year's figures” first."}>
                      {accountSelect(form.fund, (v) => setForm({ ...form, fund: v }), funds.map((f) => f.id), "Fund", "adj-fund")}
                    </Field>
                  )}
                  {preset.needs.includes("credit") && form.preset !== "free" && (
                    <Field label="Interest goes to" htmlFor="adj-credit">
                      {accountSelect(
                        form.credit,
                        (v) => setForm({ ...form, credit: v }),
                        [
                          "inc:F.D.R. Interest",
                          "inc:Bank Interest",
                          ...funds.map((f) => f.id),
                          ...(form.preset === "tds-bank" ? ["investments"] : []),
                        ],
                        "Interest goes to",
                        "adj-credit",
                      )}
                    </Field>
                  )}
                </div>

                {form.preset === "free" && (
                  <div className="space-y-2">
                    <div className="grid grid-cols-[1fr_7rem_7rem_2rem] gap-2 text-xs font-semibold text-slate-500">
                      <span>Account</span>
                      <span className="text-right">Debit</span>
                      <span className="text-right">Credit</span>
                      <span />
                    </div>
                    {form.lines.map((l, i) => (
                      <div key={i} className="grid grid-cols-[1fr_7rem_7rem_2rem] gap-2">
                        <select
                          aria-label={`Account, line ${i + 1}`}
                          className="input"
                          value={l.account}
                          onChange={(e) => {
                            const lines = [...form.lines];
                            lines[i] = { ...l, account: e.target.value };
                            setForm({ ...form, lines });
                          }}
                        >
                          <option value="">Choose…</option>
                          <optgroup label="Income">
                            {incomeHeads.map((h) => (
                              <option key={h} value={h}>
                                {nameOf(h, chart)}
                              </option>
                            ))}
                          </optgroup>
                          <optgroup label="Expenditure">
                            {freeExpenses.map((h) => (
                              <option key={h} value={h}>
                                {nameOf(h, chart)}
                              </option>
                            ))}
                          </optgroup>
                          <optgroup label="Balance sheet">
                            {bsChoices.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </optgroup>
                          {l.account && !allAccounts.includes(l.account) && <option value={l.account}>{nameOf(l.account, chart)}</option>}
                        </select>
                        {(["debit", "credit"] as const).map((side) => (
                          <input
                            key={side}
                            aria-label={`${side}, line ${i + 1}`}
                            className="input text-right"
                            type="number"
                            min="0"
                            step="0.01"
                            inputMode="decimal"
                            value={l[side]}
                            onChange={(e) => {
                              const lines = [...form.lines];
                              lines[i] = { ...l, [side]: e.target.value };
                              setForm({ ...form, lines });
                            }}
                          />
                        ))}
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon btn-sm"
                          aria-label={`Remove line ${i + 1}`}
                          disabled={form.lines.length <= 2}
                          onClick={() => setForm({ ...form, lines: form.lines.filter((_, k) => k !== i) })}
                        >
                          <Icon name="x" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setForm({ ...form, lines: [...form.lines, { account: "", debit: "", credit: "" }] })}
                    >
                      <Icon name="plus" /> Add line
                    </button>
                    <label className="flex items-center gap-2 text-sm text-slate-700">
                      <input
                        type="checkbox"
                        checked={form.reverseNextYear}
                        onChange={(e) => setForm({ ...form, reverseNextYear: e.target.checked })}
                      />
                      Take it into next year, so that it doesn&apos;t count again there (outstanding, prepaid or accrued items)
                    </label>
                  </div>
                )}

                <Field label="Narration" htmlFor="adj-narration" hint={form.preset !== "free" ? "Leave empty for the standard wording." : undefined}>
                  <input
                    id="adj-narration"
                    className="input"
                    value={form.narration}
                    placeholder={form.preset !== "free" ? preset.narration?.(fields(form), chart) : "What this adjustment is for"}
                    onChange={(e) => setForm({ ...form, narration: e.target.value })}
                  />
                </Field>

                {preview.length > 0 && form.preset !== "free" && (
                  <div className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
                    {preview.map((l, i) => (
                      <div key={i} className="flex justify-between gap-3">
                        <span className={l.credit ? "pl-6" : ""}>
                          {l.credit ? "To " : ""}
                          {nameOf(l.account, chart)}
                          {l.debit ? " Dr" : ""}
                        </span>
                        <span className="tabular">{formatMoney(l.debit || l.credit)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
            {error && <Alert tone="danger">{error}</Alert>}
            <div className={footerClass}>
              <button type="button" className="btn btn-secondary" onClick={() => setForm(null)}>
                Back
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy || !preset}>
                {busy ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {provisions && accounts && range && (
        <ProvisionsDialog
          societyId={societyId}
          yearId={yearId}
          label={data.year?.year || ""}
          lastLabel={data.previousYear?.year || yearLabelBefore(data.year?.year || "")}
          date={range.end - 86400000}
          chart={chart}
          accounts={accounts}
          journals={data.year?.journals}
          opening={data.year?.openingBalances}
          lastYear={lastYear}
          byEmail={user?.email || ""}
          onClose={() => setProvisions(false)}
          onSaved={() => {
            setProvisions(false);
            data.reload();
          }}
        />
      )}
    </div>
  );
}
