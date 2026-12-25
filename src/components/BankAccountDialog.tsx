"use client";

import { useState } from "react";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { Alert, Field } from "@/components/ui";
import { loadSocietyRecords, loadYearTransactions } from "@/lib/access";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import {
  type BankAccount,
  type BankYear,
  MAIN_BANK,
  bankOpeningPath,
  bankOpenings,
  usesBank,
} from "@/lib/banks";
import { formatMoney } from "@/lib/format";

/**
 * Add a bank account, or change one: its name, account number and opening
 * balance of the year. Adding the second account also names the one the
 * society already had, so the two can be told apart.
 */
export function BankAccountDialog({
  account,
  banks,
  year,
  present,
  societyId,
  yearId,
  ownerId,
  onClose,
  onSaved,
}: {
  /** The account to change; null adds one. */
  account: BankAccount | null;
  /** The society's accounts now. */
  banks: BankAccount[];
  year: BankYear | null;
  /** What the society's details say about its bank, to fill in the first name. */
  present: { name?: string; number?: string };
  societyId: string;
  yearId: string;
  ownerId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const openings = bankOpenings(year);
  const mainOpening = Number(openings[MAIN_BANK]);
  const was = account ? Number(openings[account.id]) || 0 : 0;
  /** Adding the second account: the first one gets its name too. */
  const naming = !account && banks.length === 1;
  const [form, setForm] = useState({
    name: account?.name || "",
    number: account?.number || "",
    opening: was ? String(was) : "",
  });
  const [first, setFirst] = useState({ name: present.name || "", number: present.number || "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const recordPath = (id: string) => `societies/${societyId}/accounts/banks/${id}`;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = form.name.trim();
    const number = form.number.trim();
    const firstName = first.name.trim();
    const opening = Math.round((Number(form.opening) || 0) * 100) / 100;
    if (!name || (naming && !firstName)) {
      setError("Please give each bank account a name.");
      return;
    }
    const others = naming ? [firstName] : banks.filter((b) => b.id !== account?.id).map((b) => b.name);
    if (others.some((n) => n.toLowerCase() === name.toLowerCase())) {
      setError(`Two accounts can't both be called “${name}”. Add something to tell them apart, e.g. “${name} – Sinking fund”.`);
      return;
    }
    const id = account?.id ?? newKey(`societies/${societyId}/accounts/banks`);
    const changes = [
      account && account.name !== name && `renamed from ${account.name}`,
      account && account.number !== number && `account no. ${number || "removed"}`,
      opening !== was && `opening balance ${formatMoney(opening)}${account ? ` (was ${formatMoney(was)})` : ""}`,
      naming && `the account used so far is named ${firstName}`,
    ].filter(Boolean);
    if (account && !changes.length) {
      onClose();
      return;
    }
    const updates: Record<string, unknown> = {};
    if (account) {
      updates[`${recordPath(id)}/name`] = name;
      updates[`${recordPath(id)}/number`] = number || null;
    } else {
      updates[recordPath(id)] = { name, number: number || null, createdAt: Date.now() };
    }
    if (naming) updates[recordPath(MAIN_BANK)] = { name: firstName, number: first.number.trim() || null };
    if (opening !== was) updates[bankOpeningPath(yearId, id)] = opening;
    setBusy(true);
    setError("");
    try {
      await saveChanges(updates, {
        societyId,
        yearId,
        action: account ? "update" : "create",
        entity: "accounts",
        entityId: id,
        summary: `Bank account ${name}${changes.length ? ` – ${changes.join(", ")}` : ""}`,
        before: account ? { name: account.name, number: account.number, opening: was } : null,
        after: { name, number, opening },
      });
      onSaved();
    } catch (err) {
      setError(saveErrorMessage(err));
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!account) return;
    setBusy(true);
    setError("");
    try {
      const years = await loadSocietyRecords<BankYear & { year?: string }>("financialYears", societyId, ownerId);
      const entries = await loadYearTransactions<{ yearId?: string; paymentMethod?: string; bankId?: string | null }>(
        years.map((y) => y.id),
        ownerId,
      );
      const used = years.filter((y) => usesBank(account.id, y, entries.filter((t) => t.yearId === y.id)));
      if (used.length) {
        setError(
          `${account.name} can't be removed: it has entries, an opening balance or bank check figures in FY ${used.map((y) => y.year).join(", ")}. Move its entries to another account and clear those first.`,
        );
        setBusy(false);
        return;
      }
      if (!window.confirm(`Remove ${account.name}? Nothing has been recorded under it.`)) {
        setBusy(false);
        return;
      }
      await saveChanges(
        { [recordPath(account.id)]: null },
        {
          societyId,
          yearId,
          action: "delete",
          entity: "accounts",
          entityId: account.id,
          summary: `Bank account ${account.name} removed`,
          before: { name: account.name, number: account.number },
        },
      );
      onSaved();
    } catch (err) {
      setError(saveErrorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={account ? "Bank account" : "Add bank account"}
      description={
        account
          ? undefined
          : "When you add income or an expense by cheque, UPI or bank transfer, you'll choose which bank account it is."
      }
    >
      <form onSubmit={save} className="space-y-4">
        {naming && (
          <fieldset className="rounded-lg border border-slate-200 p-3">
            <legend className="px-1 text-sm font-medium text-slate-900">The bank account you use now</legend>
            <p className="mb-3 text-sm text-slate-600">
              Everything entered so far stays in it: its opening balance of {formatMoney(mainOpening)} and all
              cheque, UPI and bank transfer entries. Give it a name to tell the two apart.
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name" htmlFor="bank-first-name" required>
                <input
                  id="bank-first-name"
                  className="input"
                  required
                  value={first.name}
                  placeholder="e.g. HDFC Bank"
                  onChange={(e) => setFirst({ ...first, name: e.target.value })}
                />
              </Field>
              <Field label="Account number" htmlFor="bank-first-number" hint="Optional.">
                <input
                  id="bank-first-number"
                  className="input"
                  inputMode="numeric"
                  value={first.number}
                  onChange={(e) => setFirst({ ...first, number: e.target.value })}
                />
              </Field>
            </div>
          </fieldset>
        )}
        {naming && <p className="text-sm font-medium text-slate-900">The new bank account</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" htmlFor="bank-name" required>
            <input
              id="bank-name"
              className="input"
              required
              value={form.name}
              placeholder="e.g. SBI – Sinking fund"
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </Field>
          <Field label="Account number" htmlFor="bank-number" hint="Optional.">
            <input
              id="bank-number"
              className="input"
              inputMode="numeric"
              value={form.number}
              onChange={(e) => setForm({ ...form, number: e.target.value })}
            />
          </Field>
        </div>
        <Field
          label="Opening balance of the year (₹)"
          htmlFor="bank-opening"
          hint="Copy it from last year's balance sheet (31 March), not from the passbook. Cheques the bank had not passed by then are entered under Bank check. Leave it empty if the account was opened later."
        >
          <input
            id="bank-opening"
            type="number"
            step="0.01"
            inputMode="decimal"
            className="input"
            value={form.opening}
            placeholder="0.00"
            onChange={(e) => setForm({ ...form, opening: e.target.value })}
          />
        </Field>
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          {account && account.id !== MAIN_BANK && (
            <button type="button" className="btn btn-danger-ghost sm:mr-auto" disabled={busy} onClick={remove}>
              <Icon name="trash" /> Remove
            </button>
          )}
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Please wait…" : account ? "Save" : "Add bank account"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
