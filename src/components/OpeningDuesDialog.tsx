"use client";

import { useState } from "react";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { ReadyNameInput } from "@/components/ReadyNameInput";
import { Alert } from "@/components/ui";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { type DuesPart, duesChoices, duesKind } from "@/lib/duesKinds";
import { formatMoney } from "@/lib/format";
import { type OneAmount, type OpeningEntry, listFallsShort, openingEntry, openingListUpdates, replacedBy } from "@/lib/openingDues";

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
export type OwnDuesItem = OneAmount;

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
  oneAmounts,
  stays,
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
  /** Members' dues and advances in the balance sheet as one amount: taken out when the list is saved with amounts for them, so that nothing is counted twice … */
  oneAmounts: { dues: OwnDuesItem[]; advances: OwnDuesItem[] };
  /** … except these, which last year's own books closed with beside what the members owed. */
  stays: OwnDuesItem[];
  /** Kinds of dues to choose from. */
  duesNames: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const replaced = (items: OwnDuesItem[]) => items.filter((r) => r.amount > 0 && !stays.includes(r));
  const replaces = replaced(oneAmounts.dues);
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
  /** The list comes to less than it replaces: asked before it is saved. */
  const [short, setShort] = useState("");

  // One or the other: a member owes money or has paid ahead.
  const change = (id: string, row: Row) => {
    setTouched(true);
    setShort("");
    setRows((all) => ({ ...all, [id]: row }));
  };
  const rename = (at: number, name: string) => {
    setTouched(true);
    setShort("");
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
    setShort("");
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
  /** The one amounts that go when this is saved, and those that stay. */
  const taken = replacedBy(
    replaces,
    columns.map((name, i) => ({ name, total: totalOf(i) })),
  );
  const kept = replaces.filter((r) => !taken.includes(r));
  const advances = replaced(oneAmounts.advances);
  const takenAdvances = totalAdvance > 0.004 ? advances : [];
  const staying = stays.filter((r) => r.amount > 0);
  const named = (items: OwnDuesItem[]) => items.map((r) => `“${r.name}” ${formatMoney(r.amount)}`).join(", ");

  const save = async (evenIfShort: boolean) => {
    const twice = columns.find((c, i) => totalOf(i) && columns.some((o, j) => j < i && totalOf(j) && duesKind(o) === duesKind(c)));
    if (twice !== undefined) {
      setError(
        twice
          ? `Two columns are for “${twice}”. Put its amounts in one of them.`
          : "Two columns don't say what the dues are for. Choose it on top of the column.",
      );
      return;
    }
    const entries = Object.fromEntries(members.map((m) => [m.memberId, entryOf(m.memberId)]));
    const paidAhead = (list: OpeningEntry[]) => list.map((m) => ({ ...m, opening: -m.opening }));
    const falls = [
      { what: "", ...listFallsShort(members, Object.values(entries), taken) },
      { what: " paid in advance", ...listFallsShort(paidAhead(members), paidAhead(Object.values(entries)), takenAdvances) },
    ].filter((f) => f.less > 0.004);
    if (falls.length && !evenIfShort) {
      setError("");
      setShort(
        `${falls
          .map(
            ({ what, less, listed, oneAmount }) =>
              `The list${what && ` of what was${what}`} comes to ${formatMoney(less)} less than the ${formatMoney(listed + oneAmount)} typed before${
                listed ? ` (${formatMoney(listed)} in this list and ${formatMoney(oneAmount)} as one amount)` : ""
              }.`,
          )
          .join(" ")} Is a member missing?`,
      );
      return;
    }
    setShort("");
    const takenOut = [...taken, ...takenAdvances];
    // One that is nil by now, entered member by member before: the list stands for it from here.
    const emptied = [...(totalDue > 0.004 ? oneAmounts.dues : []), ...(totalAdvance > 0.004 ? oneAmounts.advances : [])].filter((r) => !r.amount && !stays.includes(r));
    const { updates, changed } = openingListUpdates({ yearId, members, entries, items: takenOut });
    if (!Object.keys(updates).length) {
      onClose();
      return;
    }
    Object.assign(updates, openingListUpdates({ yearId, members: [], entries: {}, items: emptied }).updates);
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
          takenOut.length ? `, in place of ${named(takenOut)}` : ""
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
      className="input ml-auto w-32 text-right"
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
  const several = columns.length > 1;
  /** On top of a column: what its dues are for. */
  const columnHead = (name: string, i: number) => (
    <>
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
    </>
  );
  const owedInput = (m: OpeningDue, name: string, i: number) =>
    input(`${m.name}: owed${name ? ` for ${name}` : ""}`, rows[m.memberId].dues[i], (value) =>
      change(m.memberId, { dues: rows[m.memberId].dues.map((d, at) => (at === i ? value : d)), advance: "" }),
    );
  const advanceInput = (m: OpeningDue) =>
    input(`${m.name}: paid in advance`, rows[m.memberId].advance, (advance) =>
      change(m.memberId, { dues: advance ? rows[m.memberId].dues.map(() => "") : rows[m.memberId].dues, advance }),
    );
  const totalLine = (label: string, amount: number) => (
    <p className="flex justify-between gap-3">
      <span>{label}</span>
      <span className="tabular">{formatMoney(amount)}</span>
    </p>
  );

  return (
    <Modal
      isOpen
      onClose={onClose}
      unsaved={touched}
      size={several ? "xl" : "lg"}
      title={`Members' dues of ${label}`}
      description={`What each member owed, or had paid ahead, on ${date}. Leave a member empty when nothing was pending.`}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save(false);
        }}
        className="space-y-5"
      >
        {staying.length > 0 && (
          <Alert tone="info">
            {named(staying)} {staying.length > 1 ? "stay" : "stays"} in the balance sheet beside this list, as last year&apos;s books
            closed with {staying.length > 1 ? "them" : "it"}. When you know which member it is for, enter it in Each member&apos;s
            account instead: there it comes out of that amount, so that it isn&apos;t counted twice.
          </Alert>
        )}
        {advances.length > 0 && (
          <Alert tone="info">
            {named(advances)} {advances.length > 1 ? "are" : "is"} in the balance sheet as one amount. Enter under “Paid in advance”
            which members it is from: when you save, it is taken out, so that it isn&apos;t counted twice.
          </Alert>
        )}
        {replaces.length > 0 && (
          <Alert tone="info">
            {named(replaces)} {replaces.length > 1 ? "are" : "is"} in the balance sheet as one amount
            {replaces.length > 1 ? " each" : ""}. Enter here which members owed it.{" "}
            {taken.length > 0
              ? `When you save, ${named(taken)} is taken out, so that it isn't counted twice.`
              : "It is then taken out, so that it isn't counted twice."}
            {taken.length > 0 && kept.length > 0 && ` ${named(kept)} stays: no column with amounts is for it.`}
          </Alert>
        )}
        <div className="-mx-5 hidden overflow-x-auto sm:block">
          <table className="table">
            <thead>
              <tr>
                <th className="sticky left-0 z-10 bg-slate-50">Member</th>
                {columns.map((name, i) => (
                  <th key={i} className="num align-top normal-case">
                    <span className="ml-auto block w-40 text-left font-normal">{columnHead(name, i)}</span>
                  </th>
                ))}
                <th className="num align-top">Paid in advance</th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.memberId}>
                  <td className="sticky left-0 z-10 min-w-28 bg-white">
                    <span className="font-medium text-slate-900">{m.name}</span>
                    {m.flat && <span className="block text-xs text-slate-500">{m.flat}</span>}
                  </td>
                  {columns.map((name, i) => (
                    <td key={i} className="num">
                      {owedInput(m, name, i)}
                    </td>
                  ))}
                  <td className="num">{advanceInput(m)}</td>
                </tr>
              ))}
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
        {/* On a phone: each member as a small block. */}
        <div className="space-y-4 sm:hidden">
          {columns.map((name, i) => (
            <div key={i} className="text-sm text-slate-700">
              {columnHead(name, i)}
            </div>
          ))}
          <ul className="divide-y divide-slate-200 border-y border-slate-200">
            {members.map((m) => (
              <li key={m.memberId} className="space-y-2 py-3 text-sm">
                <p className="font-medium text-slate-900">
                  {m.name}
                  {m.flat && <span className="font-normal text-slate-500"> · {m.flat}</span>}
                </p>
                {columns.map((name, i) => (
                  <div key={i} className="flex items-center justify-between gap-3">
                    <span className="min-w-0 text-slate-700">{several ? `Owed: ${name || "not split up"}` : "Owed"}</span>
                    {owedInput(m, name, i)}
                  </div>
                ))}
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-700">Paid in advance</span>
                  {advanceInput(m)}
                </div>
              </li>
            ))}
          </ul>
          <div className="space-y-1 text-sm font-semibold text-slate-900">
            {several && columns.map((name, i) => <div key={i}>{totalLine(`Total owed: ${name || "not split up"}`, totalOf(i))}</div>)}
            {totalLine("Total owed", totalDue)}
            {totalLine("Total paid in advance", totalAdvance)}
          </div>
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
        {short ? (
          <Alert tone="warning">
            <p>{short}</p>
            {/* Below a long list: brought into view with the question. */}
            <div className="mt-3 flex flex-wrap gap-2" ref={(el) => el?.scrollIntoView({ block: "nearest" })}>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setShort("")}>
                Go back
              </button>
              <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => save(true)}>
                Save anyway
              </button>
            </div>
          </Alert>
        ) : (
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </button>
          </div>
        )}
      </form>
    </Modal>
  );
}
