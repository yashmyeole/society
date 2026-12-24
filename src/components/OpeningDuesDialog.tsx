"use client";

import { useState } from "react";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { ReadyNameInput } from "@/components/ReadyNameInput";
import { Alert } from "@/components/ui";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { type DuesPart, duesChoices, duesKind } from "@/lib/duesKinds";
import { formatMoney } from "@/lib/format";
import { type OpeningEntry, openingEntry, openingListUpdates } from "@/lib/openingDues";

export interface OpeningDue {
  memberId: string;
  flat: string;
  name: string;
  /** As saved now: + owed to the society, − paid in advance. */
  opening: number;
  /** What it is for, when that was said. */
  parts: DuesPart[];
}

/** Members' dues entered as one balance-sheet item, before this list was filled in. */
export interface OwnDuesItem {
  name: string;
  amount: number;
  /** Its opening balances: financialYears/{id}/openingBalances/{itemId}. */
  itemIds: string[];
}

/** One amount for each column of dues, and what was paid ahead instead. */
type Row = { dues: string[]; advance: string };

const ALL = "";

/** The columns the list starts with: the kinds that are known, else one for all dues. */
function columnsOf(members: OpeningDue[], items: OwnDuesItem[]): string[] {
  const names: string[] = [];
  const add = (name: string) => {
    if (!names.some((n) => duesKind(n) === duesKind(name))) names.push(duesKind(name) ? name : ALL);
  };
  members.forEach((m) => {
    if (m.opening > 0) (m.parts.length ? m.parts : [{ name: ALL }]).forEach((p) => add(p.name));
  });
  items.forEach((i) => add(i.name));
  return names.length ? names : [ALL];
}

/**
 * The list of members' dues of last year on one form: each amount is that
 * member's opening balance. Dues for different things (maintenance, a repair
 * fund …) each have a column.
 */
export function OpeningDuesDialog({
  societyId,
  yearId,
  label,
  date,
  members,
  replaces,
  duesNames,
  onClose,
  onSaved,
}: {
  societyId: string;
  yearId: string;
  /** The year before, e.g. "2024-2025", and its last day. */
  label: string;
  date: string;
  members: OpeningDue[];
  /** Taken out when the list is saved with amounts for them, so that nothing is counted twice. */
  replaces: OwnDuesItem[];
  /** Kinds of dues to choose from. */
  duesNames: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [columns, setColumns] = useState(() => columnsOf(members, replaces));
  const [rows, setRows] = useState<Record<string, Row>>(() =>
    Object.fromEntries(
      members.map((m) => {
        const parts = m.parts.length ? m.parts : [{ name: ALL, amount: m.opening }];
        const of = (column: string) => parts.reduce((s, p) => (duesKind(p.name) === duesKind(column) ? s + p.amount : s), 0);
        return [
          m.memberId,
          {
            dues: columns.map((c) => (m.opening > 0 && of(c) ? String(Math.round(of(c) * 100) / 100) : "")),
            advance: m.opening < 0 ? String(-m.opening) : "",
          },
        ];
      }),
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
  const rename = (at: number, name: string) => {
    setTouched(true);
    setColumns((all) => all.map((c, i) => (i === at ? name : c)));
  };
  const addColumn = () => {
    setTouched(true);
    setColumns((all) => [...all, ALL]);
    setRows((all) => Object.fromEntries(Object.entries(all).map(([id, r]) => [id, { ...r, dues: [...r.dues, ""] }])));
  };
  const totalOf = (at: number) => Object.values(rows).reduce((s, r) => s + (Number(r.dues[at]) || 0), 0);
  const removeColumn = (at: number) => {
    if (totalOf(at) && !window.confirm(`Take out this column? Its amounts, ${formatMoney(totalOf(at))}, are taken out too.`)) return;
    setTouched(true);
    setColumns((all) => all.filter((_, i) => i !== at));
    setRows((all) => Object.fromEntries(Object.entries(all).map(([id, r]) => [id, { ...r, dues: r.dues.filter((_, i) => i !== at) }])));
  };
  const entryOf = (id: string): OpeningEntry =>
    openingEntry(
      columns.map((name, i) => ({ name, amount: Number(rows[id].dues[i]) || 0 })),
      Number(rows[id].advance) || 0,
    );
  const totalDue = columns.reduce((s, _, i) => s + totalOf(i), 0);
  const totalAdvance = Object.values(rows).reduce((s, r) => s + (Number(r.advance) || 0), 0);
  /** The balance-sheet item a column stands for. */
  const itemOf = (column: string) => replaces.find((r) => duesKind(r.name) === duesKind(column));

  const close = () => {
    if (touched && !window.confirm("Close without saving what you typed?")) return;
    onClose();
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const twice = columns.find((c, i) => totalOf(i) && columns.some((o, j) => j < i && totalOf(j) && duesKind(o) === duesKind(c)));
    if (twice !== undefined) {
      setError(
        twice
          ? `Two columns are for “${twice}”. Put its amounts in one of them.`
          : "Two columns don't say what the dues are for. Choose it on top of the column.",
      );
      return;
    }
    const { updates, changed, takenOut } = openingListUpdates({
      yearId,
      members,
      entries: Object.fromEntries(members.map((m) => [m.memberId, entryOf(m.memberId)])),
      items: replaces.filter((r) => columns.some((c, i) => itemOf(c) === r && totalOf(i) > 0.004)),
    });
    if (!Object.keys(updates).length) {
      onClose();
      return;
    }
    const line = (m: OpeningDue, { opening, parts }: OpeningEntry) =>
      `${m.flat ? `${m.flat} ` : ""}${m.name}: ${formatMoney(Math.abs(opening))}${opening < 0 ? " in advance" : ""}${
        parts.length ? ` (${parts.map((p) => `${p.name || "not said for what"} ${formatMoney(p.amount)}`).join(", ")})` : ""
      }`;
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
          takenOut.length ? `, in place of ${takenOut.map((t) => `“${t.name}” ${formatMoney(t.amount)}`).join(", ")}` : ""
        }`,
        before: changed.map((m) => line(m, m)),
        after: changed.map((m) => line(m, entryOf(m.memberId))),
      });
      onSaved();
    } catch (err) {
      setError(saveErrorMessage(err));
      setBusy(false);
    }
  };

  const input = (label: string, value: string, onChange: (value: string) => void) => (
    <input
      type="number"
      inputMode="decimal"
      step="0.01"
      min="0"
      className="input ml-auto w-28 text-right sm:w-32"
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
  const several = columns.length > 1;

  return (
    <Modal
      isOpen
      onClose={close}
      size={several ? "xl" : "lg"}
      title={`Members' dues of ${label}`}
      description={`What each member owed, or had paid ahead, on ${date}. Leave a member empty when nothing was pending.`}
    >
      <form onSubmit={save} className="space-y-5">
        {replaces.length > 0 && (
          <Alert tone="info">
            {replaces.map((r) => `“${r.name}” ${formatMoney(r.amount)}`).join(", ")} {replaces.length > 1 ? "are" : "is"} in the
            balance sheet as one amount{replaces.length > 1 ? " each" : ""}. Enter here which members owed it. When you save, that
            one amount is taken out, so it isn&apos;t counted twice.
            {replaces.length > 1 && " A column you leave empty keeps its one amount."}
          </Alert>
        )}
        <div className="-mx-5 overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th className="sticky left-0 z-10 bg-slate-50">Member</th>
                {columns.map((name, i) => (
                  <th key={i} className="num align-top normal-case">
                    <span className="ml-auto block w-40 text-left font-normal">
                      <span className="flex items-center justify-between gap-1 font-medium">
                        Owed for
                        {several && (
                          <button
                            type="button"
                            className="btn btn-danger-ghost btn-icon btn-sm"
                            aria-label={`Take out the column ${name || "of dues not split up"}`}
                            onClick={() => removeColumn(i)}
                          >
                            <Icon name="trash" />
                          </button>
                        )}
                      </span>
                      <ReadyNameInput
                        key={columns.length}
                        value={name}
                        ready={duesChoices(duesNames, name, columns.filter((_, at) => at !== i))}
                        label="What the dues of this column are for"
                        choose={several ? "Not split up" : "All dues"}
                        placeholder="Their name"
                        onChange={(next) => rename(i, next)}
                      />
                      {itemOf(name) && <span className="mt-1 block text-xs">{formatMoney(itemOf(name)?.amount || 0)} in the balance sheet</span>}
                    </span>
                  </th>
                ))}
                <th className="num align-top">Paid in advance</th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => {
                const row = rows[m.memberId];
                return (
                  <tr key={m.memberId}>
                    <td className="sticky left-0 z-10 min-w-28 bg-white">
                      <span className="font-medium text-slate-900">{m.name}</span>
                      {m.flat && <span className="block text-xs text-slate-500">{m.flat}</span>}
                    </td>
                    {columns.map((name, i) => (
                      <td key={i} className="num">
                        {input(`${m.name}: owed${name ? ` for ${name}` : ""}`, row.dues[i], (value) =>
                          change(m.memberId, { dues: row.dues.map((d, at) => (at === i ? value : d)), advance: "" }),
                        )}
                      </td>
                    ))}
                    <td className="num">
                      {input(`${m.name}: paid in advance`, row.advance, (advance) =>
                        change(m.memberId, { dues: advance ? row.dues.map(() => "") : row.dues, advance }),
                      )}
                    </td>
                  </tr>
                );
              })}
              <tr className="bg-slate-50 font-semibold">
                <td className="sticky left-0 z-10 bg-slate-50">Total{several && <span className="block text-xs font-normal text-slate-500">owed {formatMoney(totalDue)}</span>}</td>
                {columns.map((_, i) => (
                  <td key={i} className="num">
                    {formatMoney(totalOf(i))}
                  </td>
                ))}
                <td className="num">{formatMoney(totalAdvance)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={addColumn}>
            <Icon name="plus" /> Add another kind of dues
          </button>
          <p className="hint">
            For dues printed separately in the balance sheet, e.g. maintenance and a repair fund. Choose what each column is for on
            top of it.
          </p>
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
