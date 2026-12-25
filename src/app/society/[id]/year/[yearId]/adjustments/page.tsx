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
  ACCRUAL_ACCOUNTS,
  type ChartConfig,
  FD_ACCRUAL_PRESET,
  type JournalLine,
  WRITTEN_BACK_PRESET,
  accountChoices,
  accountInfo,
  closingGeneralFund,
  headAccount,
  isFixedHead,
  isOwnReserveFund,
  isReserveAccount,
} from "@/lib/accounts";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { BAD_DEBTS, BAD_DEBTS_WRITTEN_OFF, isBadDebts } from "@/lib/badDebts";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { lastYearExpenditure } from "@/lib/finalStatements";
import { TDS_PRESET, depositName } from "@/lib/fdInterest";
import { formatMoney, yearLabelBefore } from "@/lib/format";
import { INTEREST_HEAD_NAME, countedIncomeHeads, getFinancialYearRange } from "@/lib/memberDues";
import { PROVISION_PRESET } from "@/lib/provisions";
import { FD_RENEWAL_PRESET } from "@/lib/fdRenewal";
import { FD_INTEREST_HEAD, FD_INTEREST_OLD_HEAD, FD_RENEWAL_HEAD, PREVIOUS_DUES_HEAD, expenseTypeOptions, incomeTypeOptions } from "@/lib/transactionHeads";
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
  | "fund-interest"
  | "to-fund"
  | "from-fund"
  | "earlier-expense"
  | "earlier-income"
  | "free";

interface Preset {
  id: PresetId;
  title: string;
  hint: string;
  /** Which pickers the form shows. */
  needs: Array<"expense" | "income" | "asset" | "fund" | "credit" | "deposit">;
  reverseNextYear?: boolean;
  lines?: (f: PresetFields, chart: ChartConfig) => JournalLine[];
  narration?: (f: PresetFields, chart: ChartConfig) => string;
}

interface PresetFields {
  amount: number;
  /** To a fund: out of the surplus, not as an expense of the year. */
  fromSurplus: boolean;
  expense: string;
  income: string;
  asset: string;
  fund: string;
  credit: string;
  /** TDS: the interest was entered after it ("net") or in full; "": not chosen yet. */
  tdsFrom: "" | "net" | "full";
  /** The deposit, as a name; "": none chosen. */
  deposit: string;
}

const dr = (account: string, amount: number): JournalLine => ({ account, debit: amount, credit: 0 });
const cr = (account: string, amount: number): JournalLine => ({ account, debit: 0, credit: amount });
const nameOf = (account: string, chart: ChartConfig) => accountInfo(account, chart).name;
const FD_INTEREST = `inc:${FD_INTEREST_HEAD}`;

/** The expense a contribution to a fund is booked under: bad debts have a line of their own. */
const setAsideFor = (fund: string, chart: ChartConfig) =>
  isBadDebts(nameOf(fund, chart)) ? `exp:${BAD_DEBTS}` : `exp:Transfer to ${nameOf(fund, chart)}`;

/** Looked for by what they are: they stay it when they are changed here as debit and credit lines. */
const KEPT_PRESETS: string[] = [WRITTEN_BACK_PRESET, FD_RENEWAL_PRESET, FD_ACCRUAL_PRESET, TDS_PRESET, "fund-interest"];
/** No deposit of the register, or several together. */
const NO_DEPOSIT = "none";
/** What tells the heads of deposit interest apart. */
const HEAD_NOTES: Record<string, string> = {
  [FD_INTEREST]: "paid by the bank, or earned",
  [`inc:${FD_RENEWAL_HEAD}`]: "stayed in the F.D. at renewal",
  [`inc:${FD_INTEREST_OLD_HEAD}`]: "older entries",
};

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
    hint: "E.g. interest on an F.D. that is due up to 31 March and comes later. Enter all that hasn't come in, last year's part too: last year's entry is taken off by itself. Not for members' dues: they are counted already.",
    needs: ["income"],
    reverseNextYear: true,
    lines: (f) => [dr("accruedIncome", f.amount), cr(f.income, f.amount)],
    narration: (f, c) => `${nameOf(f.income, c)} accrued, not yet received`,
  },
  {
    id: "advance-income",
    title: "Received now, belongs to next year",
    hint: "E.g. rent received in March for April. Not for members who paid ahead: their own accounts show that already.",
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
    hint: "Interest that stayed in the F.D., from the bank's interest certificate, before tax. “Funds & FDs” works it out for every F.D. at once.",
    needs: ["deposit", "credit"],
    lines: (f) => [dr("investments", f.amount), cr(f.credit, f.amount)],
    narration: (f, c) => (f.deposit ? `Interest added to F.D. ${f.deposit}` : `Interest added to fixed deposits – ${nameOf(f.credit, c)}`),
  },
  {
    id: "tds-bank",
    title: "TDS deducted by the bank on interest",
    hint: "From the bank's TDS certificate (Form 131; for tax taken off up to 31 March 2026, Form 16A) or Form 168 (old Form 26AS). It stands in the balance sheet until it is refunded.",
    needs: ["deposit", "credit"],
    lines: (f) => [dr("tdsReceivable", f.amount), cr(f.tdsFrom === "full" ? "investments" : f.credit, f.amount)],
    narration: (f, c) =>
      `TDS deducted by the bank on ${f.deposit ? `the interest of F.D. ${f.deposit}` : f.tdsFrom === "full" ? "interest added to fixed deposits" : nameOf(f.credit, c)}`,
  },
  {
    id: "fund-interest",
    title: "F.D. interest received that belongs to a fund",
    hint: "For an F.D. held for a fund whose interest was paid into the bank: takes it out of the year's income and adds it to the fund.",
    needs: ["income", "fund"],
    lines: (f) => [dr(f.income, f.amount), cr(f.fund, f.amount)],
    narration: (f, c) => `F.D. interest added to ${nameOf(f.fund, c)}`,
  },
  {
    id: "to-fund",
    title: "Transfer to a fund",
    hint: "Money set aside for a fund. Choose where it comes from: that decides whether it is an expense of the year.",
    needs: ["fund"],
    lines: (f, c) => [dr(f.fromSurplus ? "generalFund" : setAsideFor(f.fund, c), f.amount), cr(f.fund, f.amount)],
    narration: (f, c) => `${f.fromSurplus ? "Share of the surplus transferred" : "Transfer"} to ${nameOf(f.fund, c)}`,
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
    id: "earlier-expense",
    title: "Expense of an earlier year, paid this year",
    hint: "A bill that was forgotten in the accounts of an earlier year, which are signed. Takes it out of this year's expenses and shows it by itself under the Income & Expenditure A/c in the balance sheet.",
    needs: ["expense"],
    lines: (f) => [dr("generalFund", f.amount), cr(f.expense, f.amount)],
    narration: (f, c) => `${nameOf(f.expense, c)} of an earlier year`,
  },
  {
    id: "earlier-income",
    title: "Income of an earlier year, received this year",
    hint: "Money that was forgotten in the accounts of an earlier year, which are signed. Takes it out of this year's income and shows it by itself under the Income & Expenditure A/c in the balance sheet.",
    needs: ["income"],
    lines: (f) => [dr(f.income, f.amount), cr("generalFund", f.amount)],
    narration: (f, c) => `${nameOf(f.income, c)} of an earlier year`,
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
  fromSurplus: boolean;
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
  tdsFrom: "" | "net" | "full";
  /** The deposit's id, NO_DEPOSIT, or "": not chosen yet. */
  fdId: string;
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
  /** Something was typed in the form. */
  const [typed, setTyped] = useState(false);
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
  /** Heads members pay under or are charged: what they owe or paid ahead is in the accounts already. */
  const notMembers = useMemo(() => {
    const dues = [...countedIncomeHeads(data.demands), INTEREST_HEAD_NAME, PREVIOUS_DUES_HEAD, ...data.demands.map((h) => h.name)];
    return incomeHeads.filter((h) => !isFixedHead("income", h.slice(4), dues));
  }, [incomeHeads, data.demands]);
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
  const bsChoices = useMemo(() => accountChoices(chart, { surplus: true }), [chart]);
  // The Reserve Fund as one fund here; its parts (entrance fees …) fill themselves from the receipts.
  const funds = bsChoices.filter((c) => c.type === "fund" && !c.id.startsWith("reserve:"));
  const assets = bsChoices.filter((c) => c.id === "fixedAssets" || (c.id.startsWith("custom:") && ["Fixed assets", "Other assets"].includes(c.group)));

  /** The deposits the interest or its tax can be of. */
  const deposits = useMemo(
    () => (range ? data.fds.filter((f) => f.startDate < range.end && !(f.status === "closed" && (f.closedOn || 0) < range.start)) : []),
    [data.fds, range],
  );
  const chosenDeposit = (id: string) => data.fds.find((f) => f.id === id);
  /** The year has interest that was added to deposits: then it was entered before tax. */
  const addedToDeposits = journals.some((j) => j.preset === FD_ACCRUAL_PRESET || j.preset === FD_RENEWAL_PRESET);
  const interestCameIn = data.transactions.some((t) => t.transactionType === "income" && t.incomeType === FD_INTEREST_HEAD);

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
    fromSurplus: f.fromSurplus,
    expense: f.expense,
    income: f.income,
    asset: f.asset,
    fund: f.fund,
    credit: f.credit,
    tdsFrom: f.tdsFrom,
    deposit: depositName(chosenDeposit(f.fdId) || { bank: "", number: "" }),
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
        .filter((l) => l.debit || l.credit);
    }
    const p = PRESETS.find((x) => x.id === f.preset);
    return p?.lines ? p.lines(fields(f), chart) : [];
  };

  /** What is still to be chosen, in words; "" when nothing is. */
  const notChosen = (f: Form): string => {
    if (f.preset === "free") return "";
    const needs = PRESETS.find((x) => x.id === f.preset)?.needs || [];
    if (needs.includes("deposit") && !f.fdId) return "Choose the F.D.";
    if (f.preset === TDS_PRESET && !f.tdsFrom) return "Choose how the interest was entered.";
    if (needs.includes("asset") && !f.asset) return "Choose the asset.";
    if (needs.includes("income") && !f.income) return "Choose the income head.";
    if (needs.includes("fund") && !f.fund) return "Choose the fund.";
    if (needs.includes("expense") && !f.expense) return "Choose the expense head.";
    if (needs.includes("credit") && !f.credit && f.tdsFrom !== "full") return "Choose where the interest goes.";
    return "";
  };

  /** Its lines have something unpaid, prepaid or not yet received, which next year starts with. */
  const carriesOver = (f: Form) => f.lines.some((l) => (ACCRUAL_ACCOUNTS as readonly string[]).includes(l.account));

  const openNew = () => {
    setError("");
    setTyped(false);
    setForm({
      preset: "",
      fromSurplus: false,
      date: range ? formatDate(range.end - 86400000) : formatDate(Date.now()),
      narration: "",
      amount: "",
      expense: "",
      income: "",
      asset: "",
      fund: "",
      credit: "",
      tdsFrom: addedToDeposits === interestCameIn ? "" : addedToDeposits ? "full" : "net",
      fdId: deposits.length ? "" : NO_DEPOSIT,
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
    const p = PRESETS.find((x) => x.id === form.preset);
    const missing = notChosen(form);
    if (missing) {
      setError(missing);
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
      setError("There is an amount on a line without an account. Choose the account, or empty the amount.");
      return;
    }
    if (Math.abs(debit - credit) > 0.004) {
      setError(`Debits (${formatMoney(debit)}) and credits (${formatMoney(credit)}) must be equal.`);
      return;
    }
    if (
      form.preset === "from-fund" &&
      fundHolds !== null &&
      debit > fundHolds + 0.004 &&
      !window.confirm(
        `${nameOf(form.fund, chart)} holds ${formatMoney(fundHolds)} only, so it would come to less than nothing.\n\nPress Cancel and enter ${formatMoney(Math.max(fundHolds, 0))} at most, or OK to save it all the same.`,
      )
    ) {
      return;
    }
    const narration = form.narration.trim() || p?.narration?.(fields(form), chart) || "Adjustment";
    const id = form.id || newKey(`financialYears/${yearId}/journals`);
    const before = data.year?.journals?.[id] || null;
    const record = {
      date,
      narration,
      lines,
      // Written back: known by it in “Last year's figures”.
      preset: before?.preset && KEPT_PRESETS.includes(before.preset) ? before.preset : form.preset,
      reverseNextYear: form.preset === "free" ? form.reverseNextYear && (carriesOver(form) || !!before?.reverseNextYear) : !!p?.reverseNextYear,
      fdId: form.preset === "free" ? before?.fdId || null : p?.needs.includes("deposit") && form.fdId !== NO_DEPOSIT ? form.fdId : null,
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
    setTyped(false);
    const lines = (j.lines || []).map((l) => ({
      account: l.account,
      debit: l.debit ? String(l.debit) : "",
      credit: l.credit ? String(l.credit) : "",
      head: l.head || null,
    }));
    const plain: Form = {
      id,
      preset: "free",
      fromSurplus: false,
      date: formatDate(j.date),
      narration: j.narration || "",
      amount: "",
      expense: "",
      income: "",
      asset: "",
      fund: "",
      credit: "",
      tdsFrom: "",
      fdId: "",
      reverseNextYear: !!j.reverseNextYear,
      lines,
    };
    setForm(asAdded(plain, j.preset, j.fdId) || plain);
  };

  /** The question it was entered with, when that gives the same lines; else its debit and credit lines, so that nothing is lost. */
  const asAdded = (plain: Form, id: string | undefined, fdId: string | null | undefined): Form | null => {
    const p = PRESETS.find((x) => x.id === id);
    const from = plain.lines.find((l) => l.debit);
    const to = plain.lines.find((l) => l.credit);
    if (!p?.lines || plain.lines.length !== 2 || !from || !to || from.head || to.head) return null;
    const form: Form = {
      ...plain,
      preset: p.id,
      amount: from.debit,
      fromSurplus: from.account === "generalFund",
      ...(p.id === "advance-income" || p.id === "earlier-income" || p.id === "fund-interest" ? { income: from.account } : {}),
      ...(p.id === "from-fund" ? { fund: from.account, expense: to.account } : {}),
      ...(p.id === "to-fund" || p.id === "fund-interest" ? { fund: to.account } : {}),
      ...(p.id === "prepaid" || p.id === "earlier-expense" ? { expense: to.account } : {}),
      ...(p.id === "accrued" ? { income: to.account } : {}),
      ...(p.id === "depreciation" ? { asset: to.account } : {}),
      ...(p.id === "asset-bought" ? { asset: from.account, expense: to.account } : {}),
      ...(p.needs.includes("credit") ? { credit: to.account === "investments" ? "" : to.account } : {}),
      tdsFrom: p.id !== TDS_PRESET ? "" : to.account === "investments" ? "full" : "net",
      fdId: fdId || NO_DEPOSIT,
    };
    const same = p.lines(fields(form), chart);
    if (
      !!p.reverseNextYear !== plain.reverseNextYear ||
      same.length !== 2 ||
      same[0].account !== from.account ||
      same[1].account !== to.account ||
      same[1].credit !== round2(Number(to.credit) || 0)
    ) {
      return null;
    }
    // Its standard wording follows what is changed.
    return { ...form, narration: form.narration === p.narration?.(fields(form), chart) ? "" : form.narration };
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
      <option value="">Choose…</option>
      {(value && !options.includes(value) ? [...options, value] : options).map((o) => (
        <option key={o} value={o}>
          {nameOf(o, chart)}
          {HEAD_NOTES[o] ? ` – ${HEAD_NOTES[o]}` : ""}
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
  const incomeChoices =
    form?.preset === "fund-interest"
      ? [FD_INTEREST, `inc:${FD_INTEREST_OLD_HEAD}`]
      : form?.preset === "accrued" || form?.preset === "advance-income"
        ? notMembers.filter((h) => h !== `inc:${FD_RENEWAL_HEAD}`)
        : incomeHeads;
  const preview = form ? notChosen(form) ? [] : formLines(form) : [];
  /** What the entry being changed has on an account already: the balances include it. */
  const already = (account: string) =>
    (data.year?.journals?.[form?.id || ""]?.lines || []).reduce(
      (s, l) => (l.account === account ? s + (Number(l.debit) || 0) - (Number(l.credit) || 0) : s),
      0,
    );
  const fundHolds = form?.fund && accounts ? round2(-(accounts.balances.get(form.fund)?.closing || 0) + already(form.fund)) : null;
  /** What the Income & Expenditure account has, with this year's result and what was taken out of it already. */
  const surplusLeft = accounts ? round2(closingGeneralFund(accounts) + already("generalFund")) : 0;
  const quarters = [
    { label: data.previousYear?.year ? `FY ${data.previousYear.year}` : "", surplus: previousAccounts?.yearOver ? previousAccounts.surplus : 0 },
    { label: `FY ${data.year?.year || ""}`, surplus: accounts?.yearOver ? accounts.surplus : 0 },
  ]
    .filter((q) => q.label && q.surplus > 0.004)
    .map((q) => ({ ...q, amount: round2(q.surplus / 4) }));

  return (
    <div className="page">
      <PageHeader
        title="Adjustments"
        description="Year-end entries that aren't receipts or payments: provisions, bills not yet paid, bad and doubtful debts, income earned but not received, depreciation, interest added to FDs, transfers to funds. They go into the final accounts only."
        actions={
          <>
            {journals.length > 0 && (
              <Link href={`${base}/papers/journal-vouchers`} className="btn btn-secondary">
                <Icon name="printer" /> Vouchers
              </Link>
            )}
            {canEdit && (
              <>
                <button type="button" className="btn btn-secondary" onClick={openNew}>
                  <Icon name="plus" /> Add adjustment
                </button>
                <button type="button" className="btn btn-primary" onClick={() => setProvisions(true)}>
                  <Icon name="plus" /> Add provisions
                </button>
              </>
            )}
          </>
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

      <Modal isOpen={form !== null} onClose={() => setForm(null)} title={form?.id ? "Edit adjustment" : "Add adjustment"} size="lg" unsaved={typed}>
        {form && (
          <form onSubmit={save} onChange={() => setTyped(true)} className="space-y-4">
            {!form.id && (
              <Field label="What is it?" htmlFor="adj-preset">
                <select
                  id="adj-preset"
                  className="input"
                  value={form.preset}
                  onChange={(e) => {
                    setError("");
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
                {(!form.id || form.preset !== "free") && (
                  <p className={form.id ? "text-sm text-slate-500" : "-mt-2 text-sm text-slate-500"}>
                    {form.id && <span className="block font-medium text-slate-900">{preset.title}</span>}
                    {preset.hint}
                  </p>
                )}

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
                      {accountSelect(form.income, (v) => setForm({ ...form, income: v }), incomeChoices, "Income head", "adj-income")}
                    </Field>
                  )}
                  {preset.needs.includes("asset") && form.preset !== "free" && (
                    <Field label="Asset" htmlFor="adj-asset">
                      {accountSelect(form.asset, (v) => setForm({ ...form, asset: v }), assets.map((a) => a.id), "Asset", "adj-asset")}
                    </Field>
                  )}
                  {preset.needs.includes("fund") && form.preset !== "free" && (
                    <Field label="Fund" htmlFor="adj-fund" hint={funds.length ? undefined : "Add funds in “Last year's figures” first."}>
                      {accountSelect(
                        form.fund,
                        (v) => setForm({ ...form, fund: v, fromSurplus: isReserveAccount(v) || isOwnReserveFund(chart.funds?.[v.slice(5)]) }),
                        funds.map((f) => f.id),
                        "Fund",
                        "adj-fund",
                      )}
                    </Field>
                  )}
                  {preset.needs.includes("deposit") && form.preset !== "free" && (
                    <Field label="Which F.D.?" htmlFor="adj-deposit" required>
                      <select
                        id="adj-deposit"
                        className="input"
                        value={form.fdId}
                        onChange={(e) => {
                          const fd = chosenDeposit(e.target.value);
                          const fund = fd?.fundId && chart.funds?.[fd.fundId] ? `fund:${fd.fundId}` : "";
                          setForm({
                            ...form,
                            fdId: e.target.value,
                            // The interest of a deposit held for a fund is the fund's; paid out, it came in as income.
                            credit: fd ? (fund && fd.payout === "cumulative" ? fund : FD_INTEREST) : form.credit,
                            tdsFrom: form.preset === TDS_PRESET && fd ? (fd.payout === "payout" ? "net" : form.tdsFrom) : form.tdsFrom,
                          });
                        }}
                      >
                        <option value="">Choose…</option>
                        {deposits.map((f) => (
                          <option key={f.id} value={f.id}>
                            {depositName(f)} – {formatMoney(f.principal)}
                          </option>
                        ))}
                        {form.fdId && form.fdId !== NO_DEPOSIT && !deposits.some((f) => f.id === form.fdId) && (
                          <option value={form.fdId}>{depositName(chosenDeposit(form.fdId) || { bank: "An F.D. no longer in the register", number: "" })}</option>
                        )}
                        <option value={NO_DEPOSIT}>None of these, or several together</option>
                      </select>
                    </Field>
                  )}
                  {preset.needs.includes("credit") && form.preset !== "free" && !(form.preset === TDS_PRESET && form.tdsFrom !== "net") && (
                    <Field label={form.preset === TDS_PRESET ? "The interest was entered under" : "Interest goes to"} htmlFor="adj-credit">
                      {accountSelect(
                        form.credit,
                        (v) => setForm({ ...form, credit: v }),
                        [FD_INTEREST, "inc:Bank Interest", ...funds.map((f) => f.id)],
                        "Interest goes to",
                        "adj-credit",
                      )}
                    </Field>
                  )}
                </div>

                {form.preset === TDS_PRESET && (
                  <fieldset className="space-y-2">
                    <legend className="label">How did you enter this interest?</legend>
                    {(
                      [
                        ["net", "The money that came in, after TDS.", "The tax is added to the interest, so that the year's income has all of it."],
                        [
                          "full",
                          "In full, before TDS, as interest added to the F.D.",
                          "The income is right already. The tax comes off the F.D., which has that much less.",
                        ],
                      ] as const
                    ).map(([value, title, text]) => (
                      <label key={value} className="flex cursor-pointer items-start gap-2 text-sm text-slate-700">
                        <input
                          type="radio"
                          name="adj-tds"
                          className="mt-1"
                          checked={form.tdsFrom === value}
                          onChange={() => setForm({ ...form, tdsFrom: value })}
                        />
                        <span>
                          <span className="font-medium text-slate-900">{title}</span> {text}
                        </span>
                      </label>
                    ))}
                  </fieldset>
                )}

                {form.preset === "from-fund" && fundHolds !== null && (
                  <Alert tone={round2(Number(form.amount) || 0) > fundHolds + 0.004 ? "warning" : "info"}>
                    {nameOf(form.fund, chart)} holds {formatMoney(fundHolds)}.
                    {round2(Number(form.amount) || 0) > fundHolds + 0.004 &&
                      " It can't bear more than that: the rest stays an expense of the year."}
                  </Alert>
                )}
                {form.preset === "to-fund" && form.fund && (
                  <fieldset className="space-y-2">
                    <legend className="label">Where does it come from?</legend>
                    <label className="flex cursor-pointer items-start gap-2 text-sm text-slate-700">
                      <input
                        type="radio"
                        name="adj-from"
                        className="mt-1"
                        checked={!form.fromSurplus}
                        onChange={() => setForm({ ...form, fromSurplus: false })}
                      />
                      <span>
                        <span className="font-medium text-slate-900">This year&apos;s income.</span> It is an expense of the year, like a
                        provision: “{nameOf(setAsideFor(form.fund, chart), chart)}”.
                      </span>
                    </label>
                    <label className="flex cursor-pointer items-start gap-2 text-sm text-slate-700">
                      <input
                        type="radio"
                        name="adj-from"
                        className="mt-1"
                        checked={form.fromSurplus}
                        onChange={() => setForm({ ...form, fromSurplus: true })}
                      />
                      <span>
                        <span className="font-medium text-slate-900">The surplus, as the general body decided.</span> It is no expense: it
                        comes off the Income &amp; Expenditure A/c in the balance sheet.
                      </span>
                    </label>
                    {form.fromSurplus && accounts && (
                      <Alert tone={round2(Number(form.amount) || 0) > surplusLeft + 0.004 ? "warning" : "info"}>
                        {surplusLeft > 0.004
                          ? `The Income & Expenditure A/c has ${formatMoney(surplusLeft)}, ${
                              accounts.surplus >= 0 ? "with" : "after"
                            } this year's ${accounts.surplus >= 0 ? "surplus" : "deficit"} of ${formatMoney(Math.abs(accounts.surplus))}.`
                          : "The Income & Expenditure A/c has no surplus, so there is nothing to set aside from it."}
                        {quarters.map((q) => (
                          <span key={q.label} className="mt-1 block">
                            A quarter of {q.label}&apos;s surplus of {formatMoney(q.surplus)} is {formatMoney(q.amount)}: the least the
                            Co-operative Societies Act asks for the Reserve Fund.{" "}
                            <button type="button" className="link" onClick={() => setForm({ ...form, amount: String(q.amount) })}>
                              Use {formatMoney(q.amount)}
                            </button>
                          </span>
                        ))}
                      </Alert>
                    )}
                  </fieldset>
                )}

                {form.preset === "free" && (
                  <div className="space-y-2">
                    <div className="hidden grid-cols-[1fr_7rem_7rem_2rem] gap-2 text-xs font-semibold text-slate-500 sm:grid">
                      <span>Account</span>
                      <span className="text-right">Debit</span>
                      <span className="text-right">Credit</span>
                      <span />
                    </div>
                    {form.lines.map((l, i) => (
                      <div
                        key={i}
                        className="grid grid-cols-[1fr_1fr_2rem] gap-2 border-b border-slate-100 pb-3 sm:grid-cols-[1fr_7rem_7rem_2rem] sm:border-0 sm:pb-0"
                      >
                        <select
                          aria-label={`Account, line ${i + 1}`}
                          className="input col-span-3 sm:col-span-1"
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
                                {nameOf(h, chart)} (income)
                              </option>
                            ))}
                          </optgroup>
                          <optgroup label="Expenditure">
                            {freeExpenses.map((h) => (
                              <option key={h} value={h}>
                                {nameOf(h, chart)} (expense)
                              </option>
                            ))}
                          </optgroup>
                          <optgroup label="Balance sheet">
                            {bsChoices.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                                {c.type === "fund" || c.type === "asset" || c.type === "liability" ? ` (${c.type})` : ""}
                              </option>
                            ))}
                          </optgroup>
                          {l.account && !allAccounts.includes(l.account) && <option value={l.account}>{nameOf(l.account, chart)}</option>}
                        </select>
                        {(["debit", "credit"] as const).map((side) => (
                          <input
                            key={side}
                            aria-label={`${side}, line ${i + 1}`}
                            placeholder={side === "debit" ? "Debit" : "Credit"}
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
                    {(carriesOver(form) || (!!form.id && form.reverseNextYear)) && (
                      <label className="flex items-start gap-2 text-sm text-slate-700">
                        <input
                          type="checkbox"
                          className="mt-1"
                          checked={form.reverseNextYear}
                          onChange={(e) => setForm({ ...form, reverseNextYear: e.target.checked })}
                        />
                        <span>
                          Take it into next year with its head, so that it doesn&apos;t count again when it is paid or received there. Leave this
                          ticked for something unpaid, paid ahead, or not yet received.
                        </span>
                      </label>
                    )}
                  </div>
                )}

                <Field label="Narration" htmlFor="adj-narration" hint={form.preset !== "free" ? "Leave empty for the standard wording." : undefined}>
                  <input
                    id="adj-narration"
                    className="input"
                    value={form.narration}
                    placeholder={form.preset !== "free" ? (notChosen(form) ? "" : preset.narration?.(fields(form), chart)) : "What this adjustment is for"}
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
