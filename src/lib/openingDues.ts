/**
 * The list of what members owed on the first day (memberDues.ts), as one form
 * holds it: what each of them owed for each kind of dues, or had paid ahead.
 */
import { type DuesPart, duesKind } from "@/lib/duesKinds";

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;

export interface OpeningEntry {
  /** + owed to the society, − paid in advance. */
  opening: number;
  /** What is owed, by kind; none when no kind was said. */
  parts: DuesPart[];
}

export function openingEntry(dues: DuesPart[], advance: number): OpeningEntry {
  const owed = dues.map((d) => ({ name: d.name.trim(), amount: round2(d.amount) })).filter((d) => d.amount > 0);
  const opening = round2(owed.reduce((s, d) => s + d.amount, 0) - advance);
  return { opening, parts: opening > 0 && !advance && owed.some((d) => duesKind(d.name)) ? owed : [] };
}

const sameParts = (a: DuesPart[], b: DuesPart[]) =>
  a.length === b.length && a.every((p, i) => p.name === b[i].name && Math.abs(p.amount - b[i].amount) < 0.005);

/**
 * What to write: only the members that changed. `items`: dues the balance
 * sheet had as one amount, which the list takes the place of.
 */
export function openingListUpdates<M extends OpeningEntry & { memberId: string }, I extends { itemIds: string[] }>({
  yearId,
  members,
  entries,
  items,
}: {
  yearId: string;
  members: M[];
  entries: Record<string, OpeningEntry>;
  items: I[];
}): { updates: Record<string, unknown>; changed: M[]; takenOut: I[] } {
  const updates: Record<string, unknown> = {};
  items.forEach((i) => i.itemIds.forEach((id) => (updates[`financialYears/${yearId}/openingBalances/${id}`] = null)));
  const changed = members.filter((m) => {
    const now = entries[m.memberId];
    const amount = Math.abs(now.opening - m.opening) > 0.004;
    if (!amount && sameParts(now.parts, m.parts)) return false;
    const path = `financialYears/${yearId}/memberDues/${m.memberId}`;
    if (amount) {
      updates[`${path}/openingDue`] = now.opening;
      // Interest brought forward inside the old balance no longer applies.
      updates[`${path}/openingInterest`] = null;
    }
    updates[`${path}/openingParts`] = now.parts.length ? now.parts : null;
    return true;
  });
  return { updates, changed, takenOut: items };
}
