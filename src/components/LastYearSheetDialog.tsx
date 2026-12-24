"use client";

import { useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { Alert } from "@/components/ui";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { formatMoney } from "@/lib/format";
import {
  NEW_ITEMS,
  type NewItem,
  type NewItemKind,
  type SheetLine,
  type SheetSide,
  type Surplus,
  newItemProblem,
  sheetTotals,
  sheetUpdates,
  surplusBalance,
} from "@/lib/lastYearSheet";

const SIDES: Array<{ id: SheetSide; title: string }> = [
  { id: "liabilities", title: "Liabilities" },
  { id: "assets", title: "Assets" },
];

/** Shown above the lines of a group. */
const GROUP_TITLES: Record<string, string> = {
  Capital: "Share capital",
  "Reserve fund": "Reserve fund",
  Funds: "Other funds",
  "Other liabilities": "Deposits & other liabilities",
  "Deposits received": "Deposits & other liabilities",
  "Current liabilities": "Outstanding liabilities & provision",
  "Cash and bank": "Cash & bank balance",
  Investments: "Investments",
  "Deposits and advances": "Deposits & advances",
  "Fixed assets": "Fixed assets",
  "Other assets": "Other assets",
  "Current assets": "Current assets",
};

type Row = { amount: string; head: string };
type Added = { side: SheetSide; kind: NewItemKind; name: string; head: string; amount: string };

const amountText = (n: number) => (n ? String(n) : "");
const groupTitle = "pt-2 text-xs font-semibold tracking-wide text-slate-500 uppercase";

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
  onMembers,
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
  members: { dues: number; advances: number };
  /** Opens the list those come from, on top of this form. */
  onMembers?: () => void;
  /** Income and expense heads an outstanding or prepaid amount can be for. */
  heads: { expenditure: string[]; income: string[] };
  onClose: () => void;
  onSaved: () => void;
}) {
  // Added by the society as an item of its own, when the Income & Expenditure
  // A/c couldn't be typed: its amount moves to the lines meant for it.
  const [moved] = useState(() => (surplusBalance(surplus) === null ? allLines.filter((l) => l.surplus && l.amount) : []));
  const lines = useMemo(() => allLines.filter((l) => !(l.surplus && (!l.amount || moved.some((m) => m.id === l.id)))), [allLines, moved]);
  const [rows, setRows] = useState<Record<string, Row>>(() =>
    Object.fromEntries(lines.map((l) => [l.id, { amount: amountText(l.amount), head: l.head }])),
  );
  const [fund, setFund] = useState(() => {
    const last = moved.length ? moved.reduce((s, l) => s + (l.side === "assets" ? -l.amount : l.amount), 0) : surplus.last;
    return {
      last: last === null ? "" : String(last),
      year: surplus.year === null ? "" : String(Math.abs(surplus.year)),
      deficit: (surplus.year || 0) < 0,
    };
  });
  const [added, setAdded] = useState<Added[]>([]);
  const [touched, setTouched] = useState(moved.length > 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const change = (id: string, value: Partial<Row>) => {
    setTouched(true);
    setRows((all) => ({ ...all, [id]: { ...all[id], ...value } }));
  };
  const changeAdded = (index: number, value: Partial<Added>) => {
    setTouched(true);
    setAdded((all) => all.map((a, i) => (i === index ? { ...a, ...value } : a)));
  };

  const changeFund = (value: Partial<typeof fund>) => {
    setTouched(true);
    setFund((all) => ({ ...all, ...value }));
  };
  const typedFund = useMemo<Surplus>(
    () => ({
      last: fund.last.trim() === "" ? null : Number(fund.last) || 0,
      year: fund.year.trim() === "" ? null : Math.abs(Number(fund.year) || 0) * (fund.deficit ? -1 : 1),
    }),
    [fund],
  );
  const balance = surplusBalance(typedFund);

  const totals = useMemo(
    () =>
      sheetTotals(
        [
          ...lines.map((l) => ({ side: l.side, amount: Number(rows[l.id]?.amount) || 0 })),
          ...added.map((a) => ({ side: a.side, amount: Number(a.amount) || 0 })),
        ],
        members,
        balance,
      ),
    [lines, rows, added, members, balance],
  );

  const close = () => {
    if (touched && !window.confirm("Close without saving what you typed?")) return;
    onClose();
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const items: NewItem[] = added.map((a) => ({ ...a, amount: Number(a.amount) || 0 }));
    const problem = newItemProblem(items, lines);
    if (problem) {
      setError(problem);
      return;
    }
    const typed = Object.fromEntries(Object.entries(rows).map(([id, r]) => [id, { amount: Number(r.amount) || 0, head: r.head }]));
    moved.forEach((l) => (typed[l.id] = { amount: 0, head: l.head }));
    const { updates, changed } = sheetUpdates({
      societyId,
      yearId,
      lines: allLines,
      typed,
      added: items,
      surplus: { saved: surplus, typed: typedFund },
      newKey,
    });
    if (!changed.length) {
      onClose();
      return;
    }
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
        before: changed.map((c) => `${c.name}: ${formatMoney(c.before)}`),
        after: changed.map((c) => `${c.name}: ${formatMoney(c.after)}`),
      });
      onSaved();
    } catch (err) {
      setError(saveErrorMessage(err));
      setBusy(false);
    }
  };

  const amountInput = (id: string, value: string, onChange: (value: string) => void, name?: string) => (
    <input
      id={id}
      type="number"
      inputMode="decimal"
      step="0.01"
      className="input w-32 shrink-0 text-right"
      aria-label={name}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );

  const headSelect = (id: string, account: string, value: string, onChange: (value: string) => void) => {
    const income = account === "accruedIncome" || account === "incomeInAdvance";
    const list = (income ? heads.income : heads.expenditure).map((h) => `${income ? "inc" : "exp"}:${h}`);
    return (
      <select id={id} className="input" aria-label="What it is for" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">What is it for?</option>
        {(value && !list.includes(value) ? [value, ...list] : list).map((h) => (
          <option key={h} value={h}>
            {h.slice(4)}
          </option>
        ))}
      </select>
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

  /** The Income & Expenditure A/c in its two printed lines. */
  const surplusLines = (
    <div className="space-y-2">
      <p className={groupTitle}>Income &amp; Expenditure A/c</p>
      <div className="flex items-center gap-2">
        <label htmlFor="sheet-surplus-last" className="min-w-0 flex-1 text-sm text-slate-700">
          As per last balance sheet
          <span className="block text-xs text-slate-500">For a deficit, put a minus sign</span>
        </label>
        {amountInput("sheet-surplus-last", fund.last, (last) => changeFund({ last }))}
      </div>
      <div className="flex items-center gap-2">
        <select
          className="input min-w-0 flex-1"
          aria-label="Current year: surplus or deficit"
          value={fund.deficit ? "less" : "add"}
          onChange={(e) => changeFund({ deficit: e.target.value === "less" })}
        >
          <option value="add">Add: Current year</option>
          <option value="less">Less: Current year</option>
        </select>
        {amountInput("sheet-surplus-year", fund.year, (year) => changeFund({ year }), "Current year: amount")}
      </div>
      {totals.surplus >= 0 &&
        fixedLine("Balance", balance === null ? "not typed, so worked out as the difference" : "the two lines together", totals.surplus)}
    </div>
  );

  const side = ({ id, title }: (typeof SIDES)[number]) => {
    const own = lines.filter((l) => l.side === id);
    const liabilities = id === "liabilities";
    return (
      <fieldset key={id} className="min-w-0 space-y-2">
        <legend className="mb-1 font-semibold text-slate-900">{title}</legend>
        {own.map((line, i) => (
          <div key={line.id} className="space-y-2">
            {GROUP_TITLES[line.group] !== GROUP_TITLES[own[i - 1]?.group] && (
              <p className={groupTitle}>{GROUP_TITLES[line.group]}</p>
            )}
            <div className="flex items-center gap-2">
              <label htmlFor={`sheet-${line.id}`} className="min-w-0 flex-1 text-sm text-slate-700">
                {line.account === "shareCapital" ? "Issued and paid up" : line.label}
                {line.note && <span className="block text-xs text-slate-500">{line.note}</span>}
              </label>
              {amountInput(`sheet-${line.id}`, rows[line.id].amount, (amount) => change(line.id, { amount }))}
            </div>
            {line.accrual && !line.named && Number(rows[line.id].amount) !== 0 &&
              headSelect(`sheet-head-${line.id}`, line.account, rows[line.id].head, (head) => change(line.id, { head }))}
          </div>
        ))}
        {liabilities
          ? membersLine("Advance A/c", "paid ahead by members, from their list", members.advances)
          : membersLine("Members' dues", "from the list of members' dues", members.dues)}
        {added.map(
          (a, i) =>
            a.side === id && (
              <div key={i} className="space-y-2 rounded-lg border border-slate-200 p-2">
                <div className="flex items-center gap-2">
                  <select
                    className="input min-w-0 flex-1"
                    aria-label="What it is"
                    value={a.kind}
                    onChange={(e) => changeAdded(i, { kind: e.target.value as NewItemKind })}
                  >
                    {NEW_ITEMS[id].map((k) => (
                      <option key={k.kind} value={k.kind}>
                        {k.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-danger-ghost btn-icon btn-sm"
                    aria-label="Take this item out"
                    onClick={() => setAdded((all) => all.filter((_, at) => at !== i))}
                  >
                    <Icon name="trash" />
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    {a.kind === "unpaid" ? (
                      headSelect(`sheet-added-${i}`, "payables", a.head, (head) => changeAdded(i, { head }))
                    ) : (
                      <input
                        className="input"
                        aria-label="Name"
                        placeholder="Name, as printed"
                        value={a.name}
                        maxLength={80}
                        autoFocus
                        onChange={(e) => changeAdded(i, { name: e.target.value })}
                      />
                    )}
                  </div>
                  {amountInput(`sheet-added-amount-${i}`, a.amount, (amount) => changeAdded(i, { amount }), "Amount")}
                </div>
              </div>
            ),
        )}
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => setAdded((all) => [...all, { side: id, kind: NEW_ITEMS[id][0].kind, name: "", head: "", amount: "" }])}
        >
          <Icon name="plus" /> Add another item
        </button>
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
