"use client";

import { Fragment, useMemo, useState } from "react";
import { AssetNameInput } from "@/components/AssetNameInput";
import { DatePicker } from "@/components/DatePicker";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { ReadyNameInput } from "@/components/ReadyNameInput";
import { Alert } from "@/components/ui";
import { type FixedDeposit, MEMBERS_DUES_GROUP, depositLabel, depositsInBooks, fdsHeldOn } from "@/lib/accounts";
import { type FixedAsset, proposedRate } from "@/lib/assets";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { TYPED_OPENINGS } from "@/lib/carryForward";
import { duesChoices } from "@/lib/duesKinds";
import { formatMoney } from "@/lib/format";
import {
  type ListedDues,
  type NewItem,
  type NewItemKind,
  SECTIONS,
  type SheetLine,
  type SheetSection,
  type SheetSide,
  type Surplus,
  type SurplusEntry,
  type TypedLine,
  depositsTotal,
  duesListedAlready,
  newItemProblem,
  rateProblem,
  receiptsProblem,
  sheetTotals,
  sheetUpdates,
  surplusAmount,
  surplusBalance,
  surplusTyped,
} from "@/lib/lastYearSheet";
import type { NewDeposit } from "@/lib/newDeposit";

const SIDES: Array<{ id: SheetSide; title: string }> = [
  { id: "liabilities", title: "Liabilities" },
  { id: "assets", title: "Assets" },
];

/** `rate`: depreciation in % a year, for fixed assets. */
type Row = { amount: string; head: string; rate: string };
type Added = Row & { side: SheetSide; kind: NewItemKind; name: string; /** The rate was typed, not proposed. */ ownRate?: boolean };

/** A fixed deposit's receipt, as it is typed. */
type Receipt = Omit<NewDeposit, "amount"> & { amount: string };
const BLANK_RECEIPT: Receipt = { number: "", bank: "", start: "", maturity: "", amount: "" };
const sumOf = (list: Array<{ amount: string | number }>) => list.reduce((s, r) => s + (Number(r.amount) || 0), 0);

/** An unpaid amount that isn't for one of the expense heads: its name is typed. */
const OWN_NAME = "own";
/** Examples, where the heading alone may not say what is meant. */
const NAME_HINTS: Partial<Record<NewItemKind, string>> = {
  capital: "e.g. Share application money",
  reserve: "e.g. Premium on transfer",
  fund: "e.g. Major repairs fund",
  owed: "e.g. Contractor's deposit",
  unpaid: "e.g. Water tanker bill",
  investment: "e.g. Shares of the federation",
  deposit: "e.g. Water meter deposit",
  owned: "e.g. Stamps in hand",
  current: "e.g. Insurance claim due",
};

const NEEDED_FOR = "Which income or expense was it? Needed, so that it isn't counted again this year.";

const amountText = (n: number) => (n ? String(n) : "");
const savedRow = (l: SheetLine): Row => ({ amount: amountText(l.amount), head: l.head, rate: amountText(l.rate || 0) });
const groupTitle = "text-sm font-semibold tracking-wide text-slate-900 uppercase";

/**
 * Last year's balance sheet on one form, laid out like the printed one. What
 * is typed becomes this year's opening balances (lastYearSheet.ts).
 */
export function LastYearSheetDialog({
  societyId,
  yearId,
  label,
  date,
  lines: allLines,
  surplus,
  members,
  heads,
  assets,
  start,
  fds,
  lastDay,
  duesNames,
  onlyTyped,
  onMembers,
  onAddBank,
  canAddReceipts,
  onClose,
  onSaved,
}: {
  societyId: string;
  yearId: string;
  /** The year before, e.g. "2024-2025", and its last day. */
  label: string;
  date: string;
  lines: SheetLine[];
  /** The Income & Expenditure A/c as saved now. */
  surplus: Surplus;
  /** From the members' own opening balances. */
  members: { dues: number; advances: number; /** What the dues are for, when the list says so. */ kinds: string; /** The same, by kind. */ listed: ListedDues[] };
  /** Opens the list those come from, on top of this form. */
  onMembers?: () => void;
  /** Opens the form for another bank account, on top of this one. */
  onAddBank?: () => void;
  /** May add to the society's F.D. register. */
  canAddReceipts: boolean;
  /** Income and expense heads an outstanding or prepaid amount can be for. */
  heads: { expenditure: string[]; income: string[] };
  /** The fixed assets with their depreciation, and the year they are for: a new one gets a rate like theirs. */
  assets: FixedAsset[];
  start: number;
  /** The F.D. register, and the last day of the year the balance sheet is of. */
  fds: FixedDeposit[];
  lastDay: number;
  /** Kinds of members' dues to choose from. */
  duesNames: string[];
  /** There was no older year to bring the figures forward from. */
  onlyTyped: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  // Added by the society as an item of its own, when the Income & Expenditure
  // A/c couldn't be typed: its amount moves to the lines meant for it.
  const [moved] = useState(() => (surplusBalance(surplus) === null ? allLines.filter((l) => l.surplus && l.amount) : []));
  const lines = useMemo(() => allLines.filter((l) => !(l.surplus && (!l.amount || moved.some((m) => m.id === l.id)))), [allLines, moved]);
  const [rows, setRows] = useState<Record<string, Row>>(() =>
    Object.fromEntries(lines.map((l) => [l.id, savedRow(l)])),
  );
  const [fund, setFund] = useState<Record<keyof Surplus, SurplusEntry>>(() => {
    const entry = (n: number | null): SurplusEntry => ({ amount: n === null ? "" : String(Math.abs(n)), deficit: (n || 0) < 0 });
    return {
      last: entry(moved.length ? moved.reduce((s, l) => s + (l.side === "assets" ? -l.amount : l.amount), 0) : surplus.last),
      year: entry(surplus.year),
    };
  });
  const [added, setAdded] = useState<Added[]>([]);
  // Fixed deposits: those the register has for that day, and receipts typed here.
  const depositLines = lines.filter((l) => l.account === "investments");
  const depositLine = depositLines.length === 1 ? depositLines[0] : undefined;
  const held = (
    depositsInBooks(fds, lastDay, depositLine?.amount || 0)?.items ||
    fdsHeldOn(fds, lastDay).map((fd) => ({ fd, amount: Number(fd.principal) || 0 }))
  ).map(({ fd, amount }) => ({ id: fd.id, label: depositLabel(fd), amount }));
  const heldTotal = sumOf(held);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  /** Their total is what the receipts come to, until another is typed. */
  const [autoTotal, setAutoTotal] = useState(() => (depositLine?.amount ? Math.abs(depositLine.amount - heldTotal) < 1 : !heldTotal));
  const [touched, setTouched] = useState(moved.length > 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  /** What the form holds for a line; a bank account added meanwhile shows what is saved for it. */
  const typedRow = (l: SheetLine): Row => rows[l.id] || savedRow(l);
  const depositsAmount = (l: SheetLine, given = receipts) =>
    depositsTotal({ typed: Number(typedRow(l).amount) || 0, auto: autoTotal, held: heldTotal, added: sumOf(given) });
  const rowOf = (l: SheetLine): Row =>
    l === depositLine && receipts.length ? { ...typedRow(l), amount: amountText(depositsAmount(l)) } : typedRow(l);
  const change = (line: SheetLine, value: Partial<Row>) => {
    setTouched(true);
    if (line === depositLine && value.amount !== undefined) setAutoTotal(!value.amount.trim());
    setRows((all) => ({ ...all, [line.id]: { ...rowOf(line), ...all[line.id], ...value } }));
  };
  const changeAdded = (index: number, value: Partial<Added>) => {
    setTouched(true);
    setAdded((all) => all.map((a, i) => (i === index ? { ...a, ...value } : a)));
  };

  const changeReceipts = (list: Receipt[]) => {
    setTouched(true);
    // Without receipts the line is typed again: it keeps what it stood at.
    if (!list.length && depositLine) {
      const row = { ...typedRow(depositLine), amount: amountText(depositsAmount(depositLine, [])) };
      setRows((all) => ({ ...all, [depositLine.id]: row }));
    }
    setReceipts(list);
  };

  const changeFund = (part: keyof Surplus, entry: SurplusEntry) => {
    setTouched(true);
    setFund((all) => ({ ...all, [part]: entry }));
  };
  const typedFund = useMemo<Surplus>(() => ({ last: surplusAmount(fund.last), year: surplusAmount(fund.year) }), [fund]);
  const balance = surplusBalance(typedFund);

  const totals = sheetTotals(
    [
      ...lines.map((l) => ({ side: l.side, amount: Number(rowOf(l).amount) || 0 })),
      ...added.map((a) => ({ side: a.side, amount: Number(a.amount) || 0 })),
    ],
    members,
    balance,
  );

  const close = () => {
    if (touched && !window.confirm("Close without saving what you typed?")) return;
    onClose();
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const items: NewItem[] = added.map(({ side, kind, name, head: chosen, ...a }) => {
      const amount = Number(a.amount) || 0;
      const item = { side, kind, name, head: chosen, amount };
      if (kind === "asset") return { ...item, rate: Number(a.rate) || 0 };
      if (kind !== "unpaid") return item;
      if (chosen !== OWN_NAME) return { ...item, name: "" };
      // Its name typed though it is one of the expenses: the same as choosing it.
      const head = heads.expenditure.find((h) => h.trim().toLowerCase() === name.trim().toLowerCase());
      return head ? { ...item, name: "", head: `exp:${head}` } : { ...item, head: "" };
    });
    const typed: Record<string, TypedLine> = Object.fromEntries(
      lines.map((l) => {
        const r = rowOf(l);
        return [l.id, { amount: Number(r.amount) || 0, head: r.head, ...(l.rate === undefined ? {} : { rate: Number(r.rate) || 0 }) }];
      }),
    );
    const deposits: NewDeposit[] = receipts.map((r) => ({ ...r, amount: Number(r.amount) || 0 }));
    const problem = newItemProblem(items, lines, members.listed, typed) || rateProblem(lines, typed, items) || receiptsProblem(deposits, fds, lastDay);
    if (problem) {
      setError(problem);
      return;
    }
    moved.forEach((l) => (typed[l.id] = { amount: 0, head: l.head }));
    const { updates, changed } = sheetUpdates({
      societyId,
      yearId,
      lines: allLines,
      typed,
      added: items,
      deposits,
      surplus: { saved: surplus, typed: typedFund },
      newKey,
    });
    if (!changed.length) {
      onClose();
      return;
    }
    // Typed now: no longer simply what last year's books closed with (openingsTyped).
    if (changed.some((c) => !c.percent)) updates[`financialYears/${yearId}/openingFrom`] = onlyTyped ? TYPED_OPENINGS : null;
    setBusy(true);
    setError("");
    try {
      await saveChanges(updates, {
        societyId,
        yearId,
        action: "update",
        entity: "opening",
        entityId: yearId,
        summary: `Balance sheet of ${label}: ${changed.length} figure${changed.length === 1 ? "" : "s"} entered or changed`,
        before: changed.map((c) => `${c.name}: ${c.percent ? `${c.before}%` : formatMoney(c.before)}`),
        after: changed.map((c) => `${c.name}: ${c.percent ? `${c.after}%` : formatMoney(c.after)}`),
      });
      onSaved();
    } catch (err) {
      setError(saveErrorMessage(err));
      setBusy(false);
    }
  };

  const amountInput = (id: string, value: string, onChange: (value: string) => void, name?: string, placeholder?: string) => (
    <input
      id={id}
      type="number"
      inputMode="decimal"
      step="0.01"
      className="input w-32 shrink-0 text-right"
      aria-label={name}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );

  /** Depreciation of a fixed asset, before its amount. */
  const rateInput = (id: string, value: string, onChange: (value: string) => void, name: string) => (
    <span className="flex shrink-0 items-center gap-1">
      <input
        id={id}
        type="number"
        inputMode="decimal"
        min="0"
        max="100"
        step="0.01"
        className="input w-20 text-right"
        aria-label={`Depreciation on ${name}, % a year`}
        placeholder="Dep."
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <span className="text-sm text-slate-500">%</span>
    </span>
  );

  const headSelect = (id: string, account: string, value: string, onChange: (value: string) => void, ownName = false) => {
    const income = account === "accruedIncome" || account === "incomeInAdvance";
    const list = (income ? heads.income : heads.expenditure).map((h) => `${income ? "inc" : "exp"}:${h}`);
    return (
      <div>
        <select
          id={id}
          className="input"
          aria-label="What it is for"
          value={value}
          autoFocus={ownName}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">What is it for?</option>
          {ownName && <option value={OWN_NAME}>Other: write name</option>}
          {(value && value !== OWN_NAME && !list.includes(value) ? [value, ...list] : list).map((h) => (
            <option key={h} value={h}>
              {h.slice(4)}
            </option>
          ))}
        </select>
        {value !== OWN_NAME && <p className="hint">{NEEDED_FOR}</p>}
      </div>
    );
  };

  /** A line that is worked out or comes from another list. */
  const fixedLine = (name: string, from: string, amount: number, action?: React.ReactNode) => (
    <div className="flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2">
      <span className="min-w-0 flex-1 text-sm text-slate-700">
        {name}
        <span className="block text-xs text-slate-500">{from}</span>
      </span>
      {action}
      <span className="num shrink-0 text-sm font-semibold text-slate-900">{formatMoney(amount)}</span>
    </div>
  );
  /** What members owed or had paid ahead: typed member by member, in their list. */
  const membersLine = (name: string, from: string, amount: number) =>
    fixedLine(
      name,
      from,
      amount,
      onMembers && (
        <button
          type="button"
          className="btn btn-secondary btn-sm shrink-0"
          aria-label={`${amount ? "Change" : "Enter"} ${name}`}
          onClick={onMembers}
        >
          {amount ? "Change" : "Enter"}
        </button>
      ),
    );

  const surplusLine = (part: keyof Surplus, name: string) => (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <label htmlFor={`sheet-surplus-${part}`} className="w-full min-w-0 text-sm text-slate-700 sm:w-auto sm:flex-1">
        {name}
      </label>
      <select
        className="input w-32 shrink-0"
        aria-label={`${name}: surplus or deficit`}
        value={fund[part].deficit ? "deficit" : "surplus"}
        onChange={(e) => changeFund(part, { ...fund[part], deficit: e.target.value === "deficit" })}
      >
        <option value="surplus">Surplus</option>
        <option value="deficit">Deficit</option>
      </select>
      {amountInput(`sheet-surplus-${part}`, fund[part].amount, (amount) => changeFund(part, surplusTyped(amount, fund[part].deficit)))}
    </div>
  );
  /** The Income & Expenditure A/c in its two printed lines. */
  const surplusLines = (
    <div className="space-y-2">
      <p className={`${groupTitle} pt-2`}>Income &amp; Expenditure A/c</p>
      <p className="text-xs text-slate-500">
        Choose Surplus or Deficit on each line; the amount needs no sign. “Current year” is the result of {label}, added to the
        balance or taken off it.
      </p>
      {surplusLine("last", "As per last balance sheet")}
      {surplusLine("year", "Current year")}
      {totals.surplus >= 0 &&
        fixedLine("Balance", balance === null ? "not typed, so worked out as the difference" : "the two lines together", totals.surplus)}
    </div>
  );

  /** Dues typed as one amount that the members' list has already. */
  const listedNote = (name: string) => {
    const already = duesListedAlready(name, members.listed);
    return already && <p className="text-xs font-medium text-amber-800">{already}</p>;
  };

  const lineRow = (line: SheetLine) => {
    const row = rowOf(line);
    return (
      <div key={line.id} className="space-y-2">
        <div className={`flex items-center gap-2 ${line.rate === undefined ? "" : "flex-wrap justify-end"}`}>
          <label
            htmlFor={`sheet-${line.id}`}
            className={`min-w-0 text-sm text-slate-700 ${line.rate === undefined ? "flex-1" : "w-full sm:w-auto sm:flex-1"}`}
          >
            {line.account === "shareCapital" ? "Issued and paid up" : line === depositLine ? "Fixed deposits, total" : line.label}
            {line.note && <span className="block text-xs text-slate-500">{line.note}</span>}
          </label>
          {line.rate !== undefined && rateInput(`sheet-rate-${line.id}`, row.rate, (rate) => change(line, { rate }), line.label)}
          {amountInput(`sheet-${line.id}`, row.amount, (amount) => change(line, { amount }))}
        </div>
        {line.accrual && !line.named && Number(row.amount) !== 0 &&
          headSelect(`sheet-head-${line.id}`, line.account, row.head, (head) => change(line, { head }))}
        {line.dues && Number(row.amount) > line.amount && listedNote(line.label)}
      </div>
    );
  };

  /** A field added under a heading: its name, as printed, and its amount. */
  const addedRow = (a: Added, i: number) => {
    const nameInput = (
      <input
        className="input"
        aria-label="Name, as printed"
        placeholder={NAME_HINTS[a.kind] || "Name, as printed"}
        value={a.name}
        maxLength={80}
        autoFocus
        onChange={(e) => changeAdded(i, { name: e.target.value })}
      />
    );
    const takeOut = (
      <button
        type="button"
        className="btn btn-danger-ghost btn-icon btn-sm shrink-0"
        aria-label={`Take out ${a.name || "this field"}`}
        onClick={() => setAdded((all) => all.filter((_, at) => at !== i))}
      >
        <Icon name="trash" />
      </button>
    );
    if (a.kind === "dues") {
      return (
        <div key={i} className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <ReadyNameInput
              value={a.name}
              ready={duesChoices(duesNames, a.name, [
                ...lines.filter((l) => l.dues).map((l) => l.label),
                ...added.filter((o) => o.kind === "dues" && o !== a).map((o) => o.name),
              ])}
              label="What the dues are for"
              choose="Dues for what?"
              placeholder="Their name, as printed"
              autoFocus
              onChange={(name) => changeAdded(i, { name })}
            />
            {listedNote(a.name)}
          </div>
          {takeOut}
          {amountInput(`sheet-added-amount-${i}`, a.amount, (amount) => changeAdded(i, { amount }), "Amount")}
        </div>
      );
    }
    if (a.kind === "asset") {
      return (
        <div key={i} className="space-y-2 rounded-lg border border-slate-200 p-2">
          <AssetNameInput
            value={a.name}
            taken={[...lines, ...added].filter((l) => l.side === "assets").map((l) => ("label" in l ? l.label : l.name))}
            autoFocus
            onChange={(name) => changeAdded(i, { name, ...(a.ownRate ? {} : { rate: amountText(proposedRate(name, start, assets) || 0) }) })}
          />
          <div className="flex items-center justify-end gap-2">
            {takeOut}
            <span className="flex-1" />
            {rateInput(`sheet-added-rate-${i}`, a.rate, (rate) => changeAdded(i, { rate, ownRate: true }), a.name || "the new asset")}
            {amountInput(`sheet-added-amount-${i}`, a.amount, (amount) => changeAdded(i, { amount }), "Amount", "Amount")}
          </div>
        </div>
      );
    }
    return (
      <div key={i} className="space-y-2">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            {a.kind === "unpaid"
              ? headSelect(`sheet-added-${i}`, "payables", a.head, (head) => changeAdded(i, { head }), true)
              : nameInput}
          </div>
          {takeOut}
          {amountInput(`sheet-added-amount-${i}`, a.amount, (amount) => changeAdded(i, { amount }), "Amount")}
        </div>
        {a.kind === "unpaid" && a.head === OWN_NAME && (
          <>
            {nameInput}
            <p className="text-xs text-slate-500">
              When it is paid, choose this name as the expense head in “Add expense”: it is then not counted as this
              year&apos;s expense. Money kept aside, for repairs still to come or for bad debts, goes under Other funds.
            </p>
          </>
        )}
      </div>
    );
  };

  /** Fixed deposits: the receipts known for that day, those typed here, and what the total leaves out. */
  const receiptRows = () => {
    const listed = heldTotal + sumOf(receipts);
    const total = depositLines.reduce((sum, l) => sum + (Number(rowOf(l).amount) || 0), 0);
    const changeReceipt = (index: number, value: Partial<Receipt>) =>
      changeReceipts(receipts.map((r, i) => (i === index ? { ...r, ...value } : r)));
    return (
      <div className="space-y-2">
        {held.map((h) => (
          <div key={h.id} className="flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm">
            <span className="min-w-0 flex-1 text-slate-700">{h.label}</span>
            <span className="num shrink-0 font-semibold text-slate-900">{formatMoney(h.amount)}</span>
          </div>
        ))}
        {receipts.map((r, i) => (
          <div key={i} className="space-y-2 rounded-lg border border-slate-200 p-2">
            <div className="grid grid-cols-2 gap-2">
              <input
                className="input"
                aria-label="Receipt no."
                placeholder="Receipt no."
                value={r.number}
                maxLength={40}
                autoFocus
                onChange={(e) => changeReceipt(i, { number: e.target.value })}
              />
              <input
                className="input"
                aria-label="Bank"
                placeholder="Bank (if you like)"
                value={r.bank}
                maxLength={80}
                onChange={(e) => changeReceipt(i, { bank: e.target.value })}
              />
              <div>
                <span className="mb-1 block text-xs text-slate-500">From</span>
                <DatePicker value={r.start} onChange={(start) => changeReceipt(i, { start })} />
              </div>
              <div>
                <span className="mb-1 block text-xs text-slate-500">To</span>
                <DatePicker value={r.maturity} onChange={(maturity) => changeReceipt(i, { maturity })} />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                className="btn btn-danger-ghost btn-icon btn-sm shrink-0"
                aria-label={`Take out ${r.number ? `receipt ${r.number}` : "this receipt"}`}
                onClick={() => changeReceipts(receipts.filter((_, at) => at !== i))}
              >
                <Icon name="trash" />
              </button>
              <span className="flex-1" />
              {amountInput(`sheet-receipt-${i}`, r.amount, (amount) => changeReceipt(i, { amount }), "Amount of the receipt", "Amount")}
            </div>
          </div>
        ))}
        {total - listed > 0.99 ? (
          <p className="text-xs text-slate-500">
            {listed > 0 ? `${formatMoney(total - listed)} of the total isn't listed by receipt.` : "The total isn't listed by receipt yet."}{" "}
            {canAddReceipts && "Add each receipt: its number and dates are then printed in the balance sheet. Leave the total as it is."}
          </p>
        ) : (
          listed - total > 0.99 && (
            <p className="text-xs text-slate-500">
              The receipts in the F.D. register come to {formatMoney(listed)}.{" "}
              {depositLine && (
                <button type="button" className="link" onClick={() => change(depositLine, { amount: amountText(listed) })}>
                  Use this total
                </button>
              )}
            </p>
          )
        )}
      </div>
    );
  };

  const section = (id: SheetSide, { title, groups, adds = [] }: SheetSection) => {
    const own = lines.filter((l) => l.side === id && groups.includes(l.group));
    const press = (kind: (typeof adds)[number]["kind"]) => {
      if (kind === "bank") return onAddBank;
      if (kind === "receipt") return canAddReceipts ? () => changeReceipts([...receipts, BLANK_RECEIPT]) : undefined;
      return () => {
        setError("");
        setAdded((all) => [...all, { side: id, kind, name: "", head: "", amount: "", rate: "" }]);
      };
    };
    if (!own.length && !adds.length) return null;
    const dues = groups.includes(MEMBERS_DUES_GROUP);
    return (
      <div key={title} className="space-y-2 pt-2">
        <p className={groupTitle}>{title}</p>
        {groups.includes("Fixed assets") && (
          <p className="text-xs text-slate-500">
            Beside each asset: its depreciation in % a year, then its amount after depreciation. The % is a usual one to start
            with; put the one your auditor uses.
          </p>
        )}
        {dues && (
          <p className="text-xs text-slate-500">
            Enter each kind of dues once: here as one amount, or member by member in the list, not in both.
          </p>
        )}
        {own.map((l) => (
          <Fragment key={l.id}>
            {lineRow(l)}
            {l === depositLines.at(-1) && receiptRows()}
          </Fragment>
        ))}
        {added.map((a, i) => adds.some((add) => add.kind === a.kind) && addedRow(a, i))}
        {dues && membersLine("From the members' list", members.kinds || "what each member owed", members.dues)}
        <div className="flex flex-wrap gap-2">
          {adds.map((add) => {
            const onClick = press(add.kind);
            return (
              onClick && (
                <button key={add.kind} type="button" className="btn btn-secondary btn-sm" onClick={onClick}>
                  <Icon name="plus" /> {add.label}
                </button>
              )
            );
          })}
        </div>
        {groups.includes("Current liabilities") && membersLine("Advance A/c", "paid ahead by members, from their list", members.advances)}
      </div>
    );
  };

  const side = ({ id, title }: (typeof SIDES)[number]) => {
    const liabilities = id === "liabilities";
    return (
      <fieldset key={id} className="min-w-0 space-y-2">
        <legend className="mb-1 text-lg font-semibold text-slate-900">{title}</legend>
        {SECTIONS[id].map((s) => section(id, s))}
        <div className="space-y-2 pt-1">
          {liabilities
            ? surplusLines
            : totals.surplus < 0 &&
              fixedLine(
                "Income & Expenditure A/c (deficit)",
                balance === null ? "not typed, so worked out as the difference" : "from the lines on the left",
                -totals.surplus,
              )}
          <div className="flex items-center justify-between border-t-2 border-slate-800 px-3 pt-2 text-sm font-semibold text-slate-900">
            <span>Total</span>
            <span className="num">{formatMoney(liabilities ? totals.liabilities : totals.assets)}</span>
          </div>
        </div>
      </fieldset>
    );
  };

  return (
    <Modal
      isOpen
      onClose={close}
      size="xl"
      title={`Balance sheet of ${label}`}
      description={`Copy it from the printed balance sheet as on ${date}. Leave a line empty if it isn't there.`}
    >
      <form onSubmit={save} className="space-y-5">
        <div className="grid gap-x-8 gap-y-6 sm:grid-cols-2">{SIDES.map(side)}</div>
        {moved.length > 0 && (
          <Alert tone="info">
            “{moved[0].label}” was entered as an item of its own. Its {formatMoney(moved.reduce((s, l) => s + l.amount, 0))} is now under
            Income &amp; Expenditure A/c; press Save to keep it there.
          </Alert>
        )}
        {balance === null ? (
          <p className="card-muted px-4 py-3 text-sm text-slate-700">
            The <strong>Income &amp; Expenditure A/c</strong> can be typed as it is printed; the two totals then show whether
            every amount is right. Left empty, it is worked out as the difference: check it and the <strong>Total</strong> with
            the printed balance sheet.
          </p>
        ) : Math.abs(totals.difference) > 0.004 ? (
          <Alert tone="warning" title={`The two sides differ by ${formatMoney(Math.abs(totals.difference))}`}>
            {totals.difference > 0 ? "Liabilities" : "Assets"} are less. An amount is missing or wrong, or the members&apos; list
            isn&apos;t entered yet. You can save now and put it right later; until then the accounts show it as “Difference in
            opening balances”.
          </Alert>
        ) : (
          <Alert tone="success">Both sides agree. Check the Total with the printed balance sheet.</Alert>
        )}
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className="btn btn-secondary" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
