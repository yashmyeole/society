"use client";

import { useState } from "react";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { Alert } from "@/components/ui";
import { type AccountsResult, type ChartConfig, type Journal, type OpeningBalanceItem, accountInfo } from "@/lib/accounts";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { isBadDebtProvision } from "@/lib/badDebts";
import { formatDate } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";
import {
  type ProvisionRow,
  alreadyThisYear,
  keptAlready,
  paidUnder,
  provisionHeads,
  provisionLabel,
  provisionPlaces,
  provisionProblem,
  provisionRows,
  provisionUpdates,
  usualPlace,
} from "@/lib/provisions";

/** An added row: what it is for is chosen, or typed. */
const OWN_NAME = "own";
type Row = ProvisionRow & { key: number; text: string; added?: boolean; head?: string; choosing?: boolean };

/**
 * Every provision of the year on one form, beside last year's figures. Each
 * becomes an adjustment on the last day (provisions.ts).
 */
export function ProvisionsDialog({
  societyId,
  yearId,
  label,
  lastLabel,
  date,
  chart,
  accounts,
  journals,
  opening,
  lastYear,
  byEmail,
  onClose,
  onSaved,
}: {
  societyId: string;
  yearId: string;
  /** The year, e.g. "2025-2026", the one before it, and the year's last day. */
  label: string;
  lastLabel: string;
  date: number;
  chart: ChartConfig;
  accounts: AccountsResult;
  journals: Record<string, Omit<Journal, "id">> | null | undefined;
  opening: Record<string, OpeningBalanceItem> | null | undefined;
  /** Last year's expenditure (finalStatements.ts: lastYearExpenditure). */
  lastYear: Array<{ label: string; amount: number }>;
  byEmail: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [rows, setRows] = useState<Row[]>(() =>
    provisionRows({ chart, journals, lastYear, opening }).map((r, key) => ({ ...r, key, text: r.amount ? String(r.amount) : "" })),
  );
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const heads = provisionHeads(chart);
  const total = rows.reduce((s, r) => s + (Number(r.text) || 0), 0);

  const change = (key: number, value: Partial<Row>) => {
    setTouched(true);
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...value } : r)));
  };
  /** A name chosen or typed brings its usual place with it. */
  const rename = (key: number, name: string, head: string) => change(key, { name, head, place: usualPlace(name, chart, opening) });
  const add = () => {
    setError("");
    setRows((all) => [
      ...all,
      { key: Math.max(-1, ...all.map((r) => r.key)) + 1, id: "", name: "", amount: 0, lastYear: 0, place: "", text: "", added: true, head: "" },
    ]);
  };
  const close = () => {
    if (touched && !window.confirm("Close without saving what you typed?")) return;
    onClose();
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const typed = rows.map((r) => ({ ...r, amount: Number(r.text) || 0 }));
    const problem = provisionProblem(typed);
    if (problem) {
      setError(problem);
      return;
    }
    const { updates, changed } = provisionUpdates({ societyId, yearId, date, chart, journals, rows: typed, newKey, byEmail });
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
        entity: "journal",
        entityId: "provisions",
        summary: `Provisions for ${label}: ${changed.map((c) => `${c.name} ${formatMoney(c.after)}`).join(", ")}`,
        before: changed.map((c) => `${c.name}: ${formatMoney(c.before)}`),
        after: changed.map((c) => `${c.name}: ${formatMoney(c.after)}`),
      });
      onSaved();
    } catch (err) {
      setError(saveErrorMessage(err));
      setBusy(false);
    }
  };

  /** Where the amount goes in the balance sheet, and what to do when it is paid. */
  const placeOf = (row: Row) => {
    if (!row.name.trim() || !row.place) return null;
    const under = paidUnder(row.place, chart);
    if (row.choosing) {
      return (
        <select
          className="input"
          aria-label={`Where ${provisionLabel(row.name)} stands in the balance sheet`}
          value={row.place}
          autoFocus
          onChange={(e) => change(row.key, { place: e.target.value })}
        >
          {provisionPlaces(row.name, chart, usualPlace(row.name, chart, opening), row.place).map((group) => (
            <optgroup key={group.title} label={group.title}>
              {group.places.map((p) => (
                <option key={p.place} value={p.place}>
                  {p.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      );
    }
    const fund = under ? "" : row.place.startsWith("new:") ? row.place.slice(4) : accountInfo(row.place, chart).name;
    return (
      <p className="text-xs text-slate-500">
        {under ? (
          <>Still to be paid. Next year, enter its payment in “Add expense” under “{under}”.</>
        ) : (
          <>Added to “{fund}” in the balance sheet.</>
        )}{" "}
        <button type="button" className="link" onClick={() => change(row.key, { choosing: true })}>
          Change
        </button>
      </p>
    );
  };

  const already = (row: Row) => {
    const amount = row.name.trim() && row.place ? alreadyThisYear(row, accounts, chart) : 0;
    if (!(amount > 0.004)) return null;
    return (
      <p className="text-xs text-amber-700">
        {paidUnder(row.place, chart)
          ? `${formatMoney(amount)} is in this year's expenses already. Enter only what is still to be paid.`
          : `${formatMoney(amount)} came into this fund this year already. Don't enter that again.`}
      </p>
    );
  };

  /** Bad debts: what to go by. How much is doubtful is for the committee and the auditor to say. */
  const doubtful = (row: Row) => {
    if (!isBadDebtProvision(row.name)) return null;
    const { dues } = accounts.members;
    const kept = row.place && !paidUnder(row.place, chart) ? keptAlready(row, accounts) : 0;
    return (
      <p className="text-xs text-slate-500">
        Money owed to the society that may never come.
        {dues > 0.004 && ` Members owe ${formatMoney(dues)} on ${formatDate(accounts.asOf)}.`}
        {kept > 0.004 && ` ${formatMoney(kept)} is kept for it already: enter only what is needed above that.`}
      </p>
    );
  };

  return (
    <Modal
      isOpen
      onClose={close}
      size="lg"
      title={`Provisions for ${label}`}
      description={`What ${label} has to bear but hasn't paid by ${formatDate(date)}, and what it sets aside for a fund or for bad debts. Leave a line empty if there is none.`}
    >
      <form onSubmit={save} className="space-y-4">
        <div>
          <div className="flex gap-3 border-b border-slate-300 pb-2 text-xs font-semibold text-slate-600">
            <span className="min-w-0 flex-1">Provision for</span>
            <span className="w-20 text-right sm:w-28">{lastLabel}</span>
            <span className="w-28 text-right sm:w-32">{label}</span>
          </div>
          <ul className="divide-y divide-slate-100">
            {rows.map((row) => (
              <li key={row.key} className="space-y-1.5 py-3">
                <div className={row.added ? "flex flex-wrap items-center justify-end gap-3 sm:flex-nowrap sm:items-start" : "flex items-center gap-3"}>
                  {row.added ? (
                    <div className="w-full min-w-0 space-y-2 sm:w-auto sm:flex-1">
                      <div className="flex items-center gap-1">
                        <select
                          className="input min-w-0 flex-1"
                          aria-label="What it is for"
                          value={row.head}
                          autoFocus
                          onChange={(e) => rename(row.key, e.target.value === OWN_NAME ? "" : e.target.value, e.target.value)}
                        >
                          <option value="">What is it for?</option>
                          <option value={OWN_NAME}>Other: write name</option>
                          {heads.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="btn btn-danger-ghost btn-icon btn-sm shrink-0"
                          aria-label={`Take out ${row.name || "this line"}`}
                          onClick={() => setRows((all) => all.filter((r) => r.key !== row.key))}
                        >
                          <Icon name="trash" />
                        </button>
                      </div>
                      {row.head === OWN_NAME && (
                        <input
                          className="input"
                          aria-label="Name, as it should be printed"
                          placeholder="e.g. Provision for lift repairs bill"
                          value={row.name}
                          maxLength={80}
                          autoFocus
                          onChange={(e) => rename(row.key, e.target.value, OWN_NAME)}
                        />
                      )}
                    </div>
                  ) : (
                    <label htmlFor={`provision-${row.key}`} className="min-w-0 flex-1 text-sm font-medium text-slate-900">
                      {provisionLabel(row.name)}
                    </label>
                  )}
                  <span className="num w-20 shrink-0 text-right text-sm text-slate-600 sm:w-28">
                    {row.lastYear ? formatMoney(row.lastYear) : "–"}
                  </span>
                  <input
                    id={`provision-${row.key}`}
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    className="input w-28 shrink-0 text-right sm:w-32"
                    aria-label={row.added ? "Amount" : undefined}
                    value={row.text}
                    onChange={(e) => change(row.key, { text: e.target.value })}
                  />
                </div>
                {doubtful(row)}
                {already(row)}
                {placeOf(row)}
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn-secondary btn-sm mt-1" onClick={add}>
            <Icon name="plus" /> Add another provision
          </button>
        </div>
        <div className="card-muted flex items-start justify-between gap-4 px-4 py-3 text-sm text-slate-700">
          <p>
            It counts as this year&apos;s expenditure on {formatDate(date)}. Nothing goes out of the cash or the bank until it
            is paid.
          </p>
          <p className="shrink-0 text-right font-semibold text-slate-900">
            Total
            <span className="num block">{formatMoney(total)}</span>
          </p>
        </div>
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <button type="button" className="btn btn-secondary" onClick={close}>
            Back
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
