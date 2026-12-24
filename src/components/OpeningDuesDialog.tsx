"use client";

import { useState } from "react";
import { Modal } from "@/components/Modal";
import { Alert } from "@/components/ui";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { formatMoney } from "@/lib/format";

export interface OpeningDue {
  memberId: string;
  flat: string;
  name: string;
  /** As saved now: + owed to the society, − paid in advance. */
  opening: number;
}

/** Members' dues entered as one balance-sheet item, before this list was filled in. */
export interface OwnDuesItem {
  name: string;
  amount: number;
  /** Its opening balances: financialYears/{id}/openingBalances/{itemId}. */
  itemIds: string[];
}

type Row = { due: string; advance: string };

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;

/** The list of members' dues of last year on one form: each amount is that member's opening balance. */
export function OpeningDuesDialog({
  societyId,
  yearId,
  label,
  date,
  members,
  replaces,
  onClose,
  onSaved,
}: {
  societyId: string;
  yearId: string;
  /** The year before, e.g. "2024-2025", and its last day. */
  label: string;
  date: string;
  members: OpeningDue[];
  /** Taken out when the list is saved with amounts, so that nothing is counted twice. */
  replaces?: OwnDuesItem;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [rows, setRows] = useState<Record<string, Row>>(() =>
    Object.fromEntries(
      members.map((m) => [m.memberId, { due: m.opening > 0 ? String(m.opening) : "", advance: m.opening < 0 ? String(-m.opening) : "" }]),
    ),
  );
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // One or the other: a member owes money or has paid ahead.
  const change = (id: string, row: Row) => {
    setTouched(true);
    setRows((all) => ({ ...all, [id]: row }));
  };
  const openingOf = (id: string) => round2((Number(rows[id].due) || 0) - (Number(rows[id].advance) || 0));
  const total = (key: keyof Row) => Object.values(rows).reduce((s, r) => s + (Number(r[key]) || 0), 0);

  const close = () => {
    if (touched && !window.confirm("Close without saving what you typed?")) return;
    onClose();
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const changed = members.filter((m) => Math.abs(openingOf(m.memberId) - m.opening) > 0.004);
    const takeOut = replaces && total("due") > 0.004 ? replaces : undefined;
    if (!changed.length && !takeOut) {
      onClose();
      return;
    }
    const updates: Record<string, unknown> = {};
    takeOut?.itemIds.forEach((id) => (updates[`financialYears/${yearId}/openingBalances/${id}`] = null));
    changed.forEach((m) => {
      const path = `financialYears/${yearId}/memberDues/${m.memberId}`;
      updates[`${path}/openingDue`] = openingOf(m.memberId);
      // Interest brought forward inside the old balance no longer applies.
      updates[`${path}/openingInterest`] = null;
    });
    const line = (m: OpeningDue, amount: number) =>
      `${m.flat ? `${m.flat} ` : ""}${m.name}: ${formatMoney(Math.abs(amount))}${amount < 0 ? " in advance" : ""}`;
    setBusy(true);
    setError("");
    try {
      await saveChanges(updates, {
        societyId,
        yearId,
        action: "update",
        entity: "opening",
        entityId: yearId,
        summary: `Members' dues of ${label}: opening balance of ${changed.length} member${changed.length === 1 ? "" : "s"} entered or changed${
          takeOut ? `, in place of the item “${takeOut.name}” ${formatMoney(takeOut.amount)}` : ""
        }`,
        before: changed.map((m) => line(m, m.opening)),
        after: changed.map((m) => line(m, openingOf(m.memberId))),
      });
      onSaved();
    } catch (err) {
      setError(saveErrorMessage(err));
      setBusy(false);
    }
  };

  const input = (m: OpeningDue, key: keyof Row, name: string) => (
    <input
      type="number"
      inputMode="decimal"
      step="0.01"
      min="0"
      className="input ml-auto w-28 text-right sm:w-32"
      aria-label={`${m.name}: ${name}`}
      value={rows[m.memberId][key]}
      onChange={(e) => change(m.memberId, key === "due" ? { due: e.target.value, advance: "" } : { due: "", advance: e.target.value })}
    />
  );

  return (
    <Modal
      isOpen
      onClose={close}
      size="lg"
      title={`Members' dues of ${label}`}
      description={`What each member owed, or had paid ahead, on ${date}. Leave both empty for a member with nothing pending.`}
    >
      <form onSubmit={save} className="space-y-5">
        {replaces && (
          <Alert tone="info">
            “{replaces.name}” is in the balance sheet as one amount, {formatMoney(replaces.amount)}. Enter here which members
            owed it. When you save, that one amount is taken out, so it isn&apos;t counted twice.
          </Alert>
        )}
        <div className="-mx-5 overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Member</th>
                <th className="num">Owed</th>
                <th className="num">Paid in advance</th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.memberId}>
                  <td>
                    <span className="font-medium text-slate-900">{m.name}</span>
                    {m.flat && <span className="block text-xs text-slate-500">{m.flat}</span>}
                  </td>
                  <td className="num">{input(m, "due", "owed")}</td>
                  <td className="num">{input(m, "advance", "paid in advance")}</td>
                </tr>
              ))}
              <tr className="bg-slate-50 font-semibold">
                <td>Total</td>
                <td className="num">{formatMoney(total("due"))}</td>
                <td className="num">{formatMoney(total("advance"))}</td>
              </tr>
            </tbody>
          </table>
        </div>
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
