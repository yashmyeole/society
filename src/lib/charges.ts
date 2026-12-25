/**
 * Charges that change during the year: raised, lowered, started or stopped
 * from a month on. A charge holds its last amounts; what was charged before
 * them is kept beside it with the last month it held for (DemandHead.earlier),
 * so that bills already sent stay as they were. memberDues.ts works out the
 * year from that; this is what the form and the lists need. Months are
 * written "2026-12".
 */
import { formatMoney } from "@/lib/format";
import { type DemandAmounts, type DemandHead, type EarlierAmount, chargedInMonth, frequencyMonths, monthKey, monthYear } from "@/lib/memberDues";

const monthOf = (key: string, by = 0): string => monthKey(new Date(Number(key.slice(0, 4)), Number(key.slice(5)) - 1 + by, 1).getTime());

/** "Dec 2026" */
export const monthText = (key: string): string => monthYear(new Date(Number(key.slice(0, 4)), Number(key.slice(5)) - 1, 1));

const amountsOf = ({ mode, amount, memberAmounts }: DemandAmounts): DemandAmounts => ({ mode, amount, memberAmounts });

export function sameAmounts(a: DemandAmounts, b: DemandAmounts): boolean {
  const [x, y] = [a.memberAmounts, b.memberAmounts];
  return (
    a.mode === b.mode &&
    (a.mode === "per-member" || a.amount === b.amount) &&
    Object.keys(x).length === Object.keys(y).length &&
    Object.keys(x).every((id) => x[id] === y[id])
  );
}

const stepsOf = (head: Pick<DemandHead, "earlier">) => Object.entries(head.earlier || {}).sort(([a], [b]) => (a < b ? -1 : 1));

/** The month the amounts of now began, when there were others before; "" when they hold from the start. */
export function amountsSince(head: Pick<DemandHead, "earlier">): string {
  const last = stepsOf(head).pop();
  return last ? monthOf(last[0], 1) : "";
}

/** A step of the charge with only what was edited between `saved` and `next`: the common amount, or some flats' own. */
function withEdits(step: DemandAmounts, saved: DemandAmounts, next: DemandAmounts): DemandAmounts {
  const common = next.mode === "same" && saved.amount !== next.amount;
  if (saved.mode !== next.mode || (common && step.mode !== next.mode)) return next;
  const memberAmounts = { ...step.memberAmounts };
  new Set([...Object.keys(saved.memberAmounts), ...Object.keys(next.memberAmounts)]).forEach((id) => {
    if (saved.memberAmounts[id] === next.memberAmounts[id]) return;
    // Without an amount of its own a flat pays the common one, or nothing: said in full where the step has it the other way round.
    const own = next.memberAmounts[id] ?? (step.mode === next.mode ? undefined : next.mode === "same" ? next.amount : 0);
    if (own === undefined) delete memberAmounts[id];
    else memberAmounts[id] = own;
  });
  return { mode: step.mode, amount: common ? next.amount : step.amount, memberAmounts };
}

/**
 * What to keep of the other months when `next` holds from the month `from` on
 * ("": from the beginning). Changes that come later than `from` stay, but for
 * what was edited. With the same amounts as now it is the month of the last
 * change that was corrected.
 */
export function earlierAmounts(saved: DemandHead, next: DemandAmounts, from: string): DemandHead["earlier"] {
  const steps = stepsOf(saved);
  const moved = steps.length > 0 && sameAmounts(saved, next);
  if (moved && !from) return undefined;
  const last = moved ? steps.pop()![1] : amountsOf(saved);
  const until = from && monthOf(from, -1);
  const kept = [
    ...steps.filter(([u]) => u < until),
    ...(until ? [[until, steps.find(([u]) => u >= until)?.[1] ?? last] as const] : []),
    ...(moved ? [] : steps.filter(([u]) => u > until).map(([u, amounts]) => [u, withEdits(amounts, saved, next)] as const)),
  ];
  // A step that is the same as what follows it is none.
  let after: DemandAmounts = next;
  const out = kept.reverse().filter(([, amounts]) => {
    const differs = !sameAmounts(amounts, after);
    after = amounts;
    return differs;
  });
  return out.length ? Object.fromEntries(out.reverse()) : undefined;
}

/** The months a new amount can start with: a bill for several months has one amount. Never the first month, which is the whole year. */
export function monthsToChange(months: string[], head: Pick<DemandHead, "frequency" | "firstMonth" | "lastMonth">): string[] {
  const every = frequencyMonths(head.frequency) || 1;
  return months.filter((m, i) => i > 0 && i % every === 0 && chargedInMonth(head, m) && m !== head.firstMonth);
}

/** The first month of the year whose bills weren't issued or sent yet; "" when none were, or all. */
export function firstUnbilled(choices: string[], billed: string[]): string {
  const last = [...billed].sort().pop();
  return last ? choices.find((m) => m > last) || "" : "";
}

/** " (from Oct 2026; ₹800.00 till Nov 2026)", for an amount that isn't the same all year; "" for one that is. */
export function whenCharged(amount: number, charge: Pick<DemandHead, "firstMonth" | "lastMonth"> & { earlier?: EarlierAmount[] }): string {
  const said = [
    charge.firstMonth && `from ${monthText(charge.firstMonth)}`,
    ...(charge.earlier || []).flatMap((e, i, all) => (e.amount === (all[i + 1]?.amount ?? amount) ? [] : [`${formatMoney(e.amount)} till ${monthText(e.until)}`])),
    charge.lastMonth && `stopped after ${monthText(charge.lastMonth)}`,
  ].filter(Boolean);
  return said.length ? ` (${said.join("; ")})` : "";
}

export interface ChargePeriod extends DemandAmounts {
  /** First and last month, "2026-04". */
  from: string;
  to: string;
}

/** What a charge costs from when to when in the year; nothing for a one-time charge. */
export function chargePeriods(head: DemandHead, months: string[]): ChargePeriod[] {
  if (head.frequency === "one-time") return [];
  const out: ChargePeriod[] = [];
  months.forEach((month) => {
    if (!chargedInMonth(head, month)) return;
    const amounts = amountsOf(stepsOf(head).find(([until]) => month <= until)?.[1] ?? head);
    const last = out[out.length - 1];
    if (last && sameAmounts(last, amounts)) last.to = month;
    else out.push({ ...amounts, from: month, to: month });
  });
  return out;
}

/** The first month a charge comes out differently after it was edited; "" when none does. */
export function firstMonthChanged(saved: DemandHead, next: DemandHead, months: string[]): string {
  if (saved.frequency !== next.frequency) return months[0] || "";
  const [before, after] = [chargePeriods(saved, months), chargePeriods(next, months)];
  const inMonth = (periods: ChargePeriod[], month: string) => periods.find((p) => p.from <= month && month <= p.to);
  return (
    months.find((month) => {
      const [x, y] = [inMonth(before, month), inMonth(after, month)];
      return x && y ? !sameAmounts(x, y) : !!x !== !!y;
    }) || ""
  );
}

/** Another charge of the list goes by this name. */
export const nameTaken = (heads: DemandHead[], { id, name }: { id: string | null; name: string }): boolean =>
  heads.some((h) => h.id !== id && h.name.trim().toLowerCase() === name.trim().toLowerCase());

/**
 * A charge that is about to be saved, new or with a new name, and that
 * somebody else has saved too since the page was opened: every flat would be
 * charged twice. `opened`: the charges as the page has them.
 */
export const savedMeanwhile = (stored: DemandHead[], opened: DemandHead[], next: DemandHead[]): DemandHead | undefined =>
  next.find((h) => !opened.some((o) => o.id === h.id && o.name === h.name) && nameTaken(stored, h));

/** The charges a new year starts with: the recurring ones with their last amounts, without those that were stopped. */
export function chargesToCopy(heads: DemandHead[]): DemandHead[] {
  return heads
    .filter((h) => h.frequency !== "one-time" && !h.lastMonth)
    .map(({ firstMonth: _first, earlier: _earlier, ...head }) => {
      void _first;
      void _earlier;
      return head;
    });
}
