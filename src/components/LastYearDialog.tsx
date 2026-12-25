"use client";

import { useState } from "react";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { Alert } from "@/components/ui";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { changedPaths } from "@/lib/updatePaths";
import { type LastYearFigures, type LastYearHeads, lastYearFigures, typedLastYear } from "@/lib/finalStatements";
import { formatMoney } from "@/lib/format";

type Side = "expenditure" | "income";

interface Line {
  name: string;
  amount: string;
  /** Added here: its name can be typed. */
  own?: boolean;
}

const SIDES: Array<{ id: Side; title: string }> = [
  { id: "expenditure", title: "Expenditure" },
  { id: "income", title: "Income" },
];

/**
 * Last year's income and expenditure, copied once from its printed account:
 * the column beside this year's figures when that year isn't in the app.
 */
export function LastYearDialog({
  societyId,
  yearId,
  label,
  heads,
  figures,
  booksLabel,
  onClose,
  onSaved,
}: {
  societyId: string;
  yearId: string;
  /** The year before, e.g. "2024-2025". */
  label: string;
  /** That year when its own books are kept in the app, e.g. "FY 2024-2025": used when nothing is typed. */
  booksLabel?: string;
  /** Heads to offer, in the order of the account. */
  heads: LastYearHeads;
  figures: LastYearFigures | null | undefined;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [lines, setLines] = useState<Record<Side, Line[]>>(() => {
    const typed = typedLastYear(figures);
    const start = (side: Side): Line[] =>
      heads[side].map((name) => ({ name, amount: String(typed[side].find((l) => l.label === name)?.amount ?? "") }));
    return { expenditure: start("expenditure"), income: start("income") };
  });
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const change = (side: Side, index: number, value: Partial<Line>) => {
    setTouched(true);
    setLines((all) => ({ ...all, [side]: all[side].map((l, i) => (i === index ? { ...l, ...value } : l)) }));
  };
  const addLine = (side: Side) => setLines((all) => ({ ...all, [side]: [...all[side], { name: "", amount: "", own: true }] }));

  const total = (side: Side) => lines[side].reduce((s, l) => s + (Number(l.amount) || 0), 0);
  const excess = total("income") - total("expenditure");

  // About forty lines of typing: Cancel asks too.
  const cancel = () => {
    if (!touched || window.confirm("Close without saving what you typed?")) onClose();
  };

  const write = async (after: LastYearFigures | null) => {
    const path = `financialYears/${yearId}/lastYearFigures`;
    // Only the lines that changed: another one can have been saved on another computer meanwhile.
    const updates = after ? changedPaths(path, figures, after) : figures ? { [path]: null } : {};
    if (!Object.keys(updates).length) {
      onSaved();
      return;
    }
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        updates,
        {
          societyId,
          yearId,
          action: "update",
          entity: "accounts",
          entityId: "lastYearFigures",
          summary: `Income and expenditure of ${label} ${after ? "entered" : "removed"}, to show beside this year's`,
          before: figures ?? null,
          after,
        },
      );
      onSaved();
    } catch (err) {
      setError(saveErrorMessage(err));
      setBusy(false);
    }
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (SIDES.some(({ id }) => lines[id].some((l) => Number(l.amount) && !l.name.trim()))) {
      setError("Write the name of each head you added.");
      return;
    }
    const amounts = (side: Side) => {
      const out: Record<string, number> = {};
      lines[side].forEach((l) => (out[l.name.trim()] = (out[l.name.trim()] || 0) + (Number(l.amount) || 0)));
      return out;
    };
    void write(lastYearFigures(amounts("expenditure"), amounts("income")));
  };

  const remove = () => {
    if (!window.confirm(`Remove the typed figures of ${label}?${booksLabel ? ` The books of ${booksLabel} kept in the app are used then.` : " The column stays empty then."}`)) return;
    void write(null);
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      unsaved={touched}
      size="lg"
      title={`Income & expenditure of ${label}`}
      description={`Copy them from the printed Income & Expenditure account of ${label}. Leave a head empty if it isn't there.`}
    >
      <form onSubmit={save} className="space-y-5">
        <div className="grid gap-6 sm:grid-cols-2">
          {SIDES.map(({ id, title }) => (
            <fieldset key={id} className="min-w-0 space-y-2">
              <legend className="mb-1 font-semibold text-slate-900">{title}</legend>
              {lines[id].map((line, i) => (
                <div key={i} className="flex items-center gap-2">
                  {line.own ? (
                    <input
                      className="input min-w-0 flex-1"
                      aria-label={`Name of the ${id} head`}
                      placeholder="Name"
                      value={line.name}
                      onChange={(e) => change(id, i, { name: e.target.value })}
                      maxLength={80}
                    />
                  ) : (
                    <label htmlFor={`${id}-${i}`} className="min-w-0 flex-1 text-sm text-slate-700">
                      {line.name}
                      {id === "income" && line.name === heads.dues && (
                        <span className="block text-xs text-slate-500">Members&apos; contribution</span>
                      )}
                    </label>
                  )}
                  <input
                    id={`${id}-${i}`}
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    className="input w-32 shrink-0 text-right"
                    aria-label={line.own ? "Amount" : undefined}
                    value={line.amount}
                    onChange={(e) => change(id, i, { amount: e.target.value })}
                  />
                </div>
              ))}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => addLine(id)}>
                <Icon name="plus" /> Add another head
              </button>
            </fieldset>
          ))}
        </div>
        <div className="card-muted space-y-1 px-4 py-3 text-sm text-slate-700">
          <p>
            Expenditure <strong>{formatMoney(total("expenditure"))}</strong> · Income <strong>{formatMoney(total("income"))}</strong>
          </p>
          <p>
            Excess of {excess >= 0 ? "income over expenditure" : "expenditure over income"}{" "}
            <strong>{formatMoney(Math.abs(excess))}</strong>. It should be the same as in the printed account.
          </p>
        </div>
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {figures && Object.keys(figures).length > 0 && (
            <button type="button" className="btn btn-danger-ghost sm:mr-auto" disabled={busy} onClick={remove}>
              Remove these figures
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={cancel}>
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
