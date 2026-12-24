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
  newItemProblem,
  sheetTotals,
  sheetUpdates,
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
  "Current liabilities": "Current liabilities",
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

/**
 * Last year's balance sheet on one form, laid out like the printed one. What
 * is typed becomes this year's opening balances (lastYearSheet.ts).
 */
export function LastYearSheetDialog({
  societyId,
  yearId,
  label,
  date,
  lines,
  members,
  heads,
  onClose,
  onSaved,
}: {
  societyId: string;
  yearId: string;
  /** The year before, e.g. "2024-2025", and its last day. */
  label: string;
  date: string;
  lines: SheetLine[];
  /** From the members' own opening balances. */
  members: { dues: number; advances: number };
  /** Income and expense heads an outstanding or prepaid amount can be for. */
  heads: { expenditure: string[]; income: string[] };
  onClose: () => void;
  onSaved: () => void;
}) {
  const [rows, setRows] = useState<Record<string, Row>>(() =>
    Object.fromEntries(lines.map((l) => [l.id, { amount: amountText(l.amount), head: l.head }])),
  );
  const [added, setAdded] = useState<Added[]>([]);
  const [touched, setTouched] = useState(false);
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

  const totals = useMemo(
    () =>
      sheetTotals(
        [
          ...lines.map((l) => ({ side: l.side, amount: Number(rows[l.id]?.amount) || 0 })),
          ...added.map((a) => ({ side: a.side, amount: Number(a.amount) || 0 })),
        ],
        members,
      ),
    [lines, rows, added, members],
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
    const { updates, changed } = sheetUpdates({ societyId, yearId, lines, typed, added: items, newKey });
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
  const fixedLine = (name: string, from: string, amount: number) => (
    <div className="flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2">
      <span className="min-w-0 flex-1 text-sm text-slate-700">
        {name}
        <span className="block text-xs text-slate-500">{from}</span>
      </span>
      <span className="num shrink-0 text-sm font-semibold text-slate-900">{formatMoney(amount)}</span>
    </div>
  );

  const side = ({ id, title }: (typeof SIDES)[number]) => {
    const own = lines.filter((l) => l.side === id);
    return (
      <fieldset key={id} className="min-w-0 space-y-2">
        <legend className="mb-1 font-semibold text-slate-900">{title}</legend>
        {own.map((line, i) => (
          <div key={line.id} className="space-y-2">
            {GROUP_TITLES[line.group] !== GROUP_TITLES[own[i - 1]?.group] && (
              <p className="pt-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">{GROUP_TITLES[line.group]}</p>
            )}
            <div className="flex items-center gap-2">
              <label htmlFor={`sheet-${line.id}`} className="min-w-0 flex-1 text-sm text-slate-700">
                {line.account === "shareCapital" ? "Issued and paid up" : line.label}
                {line.note && <span className="block text-xs text-slate-500">{line.note}</span>}
              </label>
              {amountInput(`sheet-${line.id}`, rows[line.id].amount, (amount) => change(line.id, { amount }))}
            </div>
            {line.accrual && Number(rows[line.id].amount) !== 0 &&
              headSelect(`sheet-head-${line.id}`, line.account, rows[line.id].head, (head) => change(line.id, { head }))}
          </div>
        ))}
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
          {id === "liabilities"
            ? members.advances > 0 && fixedLine("Advances from members", "from the list of members' dues", members.advances)
            : fixedLine("Members' dues", "from the list of members' dues", members.dues)}
          {(id === "liabilities" ? totals.surplus >= 0 : totals.surplus < 0) &&
            fixedLine(
              "Income & Expenditure A/c",
              `${totals.surplus < 0 ? "deficit" : "surplus"} so far, worked out`,
              Math.abs(totals.surplus),
            )}
          <div className="flex items-center justify-between border-t-2 border-slate-800 px-3 pt-2 text-sm font-semibold text-slate-900">
            <span>Total</span>
            <span className="num">{formatMoney(totals.total)}</span>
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
        <p className="card-muted px-4 py-3 text-sm text-slate-700">
          Check two figures with the printed balance sheet: the <strong>Total</strong> and the{" "}
          <strong>Income &amp; Expenditure A/c</strong>, which is worked out as the difference. If they aren&apos;t the same, an
          amount is missing or wrong, or the members&apos; dues aren&apos;t entered yet.
        </p>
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
