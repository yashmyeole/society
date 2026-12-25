"use client";

import { useState } from "react";
import { DatePicker } from "@/components/DatePicker";
import { Modal } from "@/components/Modal";
import { SearchableSelect } from "@/components/SearchableSelect";
import { Alert, Field } from "@/components/ui";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { MAIN_BANK } from "@/lib/banks";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { describeEntry } from "@/lib/entries";
import { formatMoney, monthName } from "@/lib/format";
import { type Cleared, type OldCheque, alsoOnCheque, owedAgainText, returnEntries } from "@/lib/returnedCheque";

/** A member's cheque of an earlier year that the bank returned in this year (see returnedCheque.ts). */
export function ReturnedChequeDialog({
  receipt,
  cheques,
  clearedOf,
  yearLabel,
  range,
  bankNameOf,
  settledIn,
  owner,
  onClose,
  onSaved,
}: {
  /** The receipt it was started from; null: to be chosen. */
  receipt: OldCheque | null;
  /** The cheques of earlier years that can come back, of every bank account. */
  cheques: OldCheque[];
  /** What a cheque had cleared, by last year's books (clearedBy). */
  clearedOf: (t: OldCheque) => Cleared;
  yearLabel: string;
  range: { start: number; end: number };
  /** Name of a bank account, when there is more than one. */
  bankNameOf?: (bankId: string) => string;
  /** Days on which the reconciliation of a bank account must stay as it is (settledDays). */
  settledIn: (bankId: string) => number[];
  owner: { societyId: string; yearId: string; userId: string };
  onClose: () => void;
  onSaved: (text: string) => void;
}) {
  const [chosen, setChosen] = useState(receipt?.id || "");
  const [form, setForm] = useState({ date: "", charges: "", others: true });
  const [now] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const t = cheques.find((c) => c.id === chosen);
  const others = t ? alsoOnCheque(t, cheques) : [];
  const owedAgain = t ? owedAgainText([t, ...(form.others ? others : [])].map(clearedOf), formatMoney) : "";
  const nameOf = (c: OldCheque) =>
    `${c.memberName || c.incomeType || "Receipt"} · ${formatMoney(Number(c.amount) || 0)} · ${formatDate(c.date)}${
      c.chequeNumber ? ` · cheque ${c.chequeNumber}` : ""
    }${c.receiptNumber ? ` · receipt ${c.receiptNumber}` : ""}${bankNameOf ? ` · ${bankNameOf(c.bankId || MAIN_BANK)}` : ""}`;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!t) {
      setError("Choose the cheque that came back.");
      return;
    }
    const date = parseDDMMYYYY(form.date);
    if (date === null || date < range.start || date >= range.end) {
      setError(`Enter the day the bank returned the cheque, in FY ${yearLabel} (dd/mm/yyyy).`);
      return;
    }
    if (date > now) {
      setError("That day hasn't come yet.");
      return;
    }
    const charges = Math.round((Number(form.charges) || 0) * 100) / 100;
    if (charges < 0) {
      setError("Bank charges must be more than nothing, or empty.");
      return;
    }
    const receipts = [t, ...(form.others ? others : [])];
    // One the bank had credited: every balance from that day on changes, as it does with charges.
    const credited = receipts.some((r) => typeof r.clearedOn === "number" && r.clearedOn > 0);
    const agreed = settledIn(t.bankId || MAIN_BANK).filter((day) => day >= date).sort((a, b) => a - b)[0];
    if (agreed !== undefined && (credited || charges > 0)) {
      setError(
        `${monthName(agreed)} already agrees with ${bankNameOf ? bankNameOf(t.bankId || MAIN_BANK) : "the bank"} without this return${
          credited ? "" : " and its charges"
        }. Look at the date again. If that month is wrong, first empty its bank balance on this page and press Save.`,
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      const entries = returnEntries({ receipts, clearedOf, date, charges, owner, now, newId: () => newKey("transactions") });
      const [firstId] = Object.keys(entries);
      await saveChanges(Object.fromEntries(Object.entries(entries).map(([id, entry]) => [`transactions/${id}`, entry])), {
        societyId: owner.societyId,
        yearId: owner.yearId,
        action: "bounce",
        entity: "transaction",
        entityId: firstId,
        summary: `${receipts.map(describeEntry).join(", ")} of ${formatDate(t.date)} – cheque${
          t.chequeNumber ? ` ${t.chequeNumber}` : ""
        } returned unpaid on ${formatDate(date)}${charges > 0 ? `, bank charges ${formatMoney(charges)}` : ""}`,
        after: { entries: Object.values(entries) },
      });
      onSaved(
        `Saved: the cheque of ${t.memberName || t.incomeType || "receipt"} came back on ${formatDate(date)}. ${formatMoney(
          receipts.reduce((sum, r) => sum + (Number(r.amount) || 0), 0),
        )} is taken back in this year.${owedAgain ? ` ${owedAgain}` : ""}`,
      );
    } catch (err) {
      setError(saveErrorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      unsaved={!!form.date || !!form.charges}
      title="Cheque of last year returned"
      description={`The amount is taken back in FY ${yearLabel}, on the day the bank returned the cheque.${owedAgain ? ` ${owedAgain}` : ""} Last year's books stay as they are.`}
    >
      <form onSubmit={save} className="space-y-4">
        {receipt ? (
          <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">{nameOf(receipt)}</p>
        ) : (
          <Field label="Which cheque came back?" required>
            <SearchableSelect
              value={chosen}
              onChange={setChosen}
              options={cheques.map((c) => ({ value: c.id, label: nameOf(c) }))}
              placeholder="Choose the cheque"
              searchPlaceholder="Name, amount or cheque number"
              emptyText="No such cheque in last year's books"
            />
          </Field>
        )}
        {others.length > 0 && (
          <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <input
              type="checkbox"
              className="mt-1"
              checked={form.others}
              onChange={(e) => setForm({ ...form, others: e.target.checked })}
            />
            <span>
              The same cheque also paid {others.length === 1 ? "receipt" : "receipts"}{" "}
              {others.map((x) => x.receiptNumber || formatDate(x.date)).join(", ")} (
              {formatMoney(others.reduce((sum, x) => sum + (Number(x.amount) || 0), 0))}). Take{" "}
              {others.length === 1 ? "it" : "them"} back too.
            </span>
          </label>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Returned on" required>
            <DatePicker required value={form.date} onChange={(v) => setForm({ ...form, date: v })} />
          </Field>
          <Field label="Bank charges (₹)" htmlFor="return-charges" hint="Leave it empty if the bank took none.">
            <input
              id="return-charges"
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              className="input"
              value={form.charges}
              onChange={(e) => setForm({ ...form, charges: e.target.value })}
            />
          </Field>
        </div>
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Back
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Saving…" : "Save the return"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
