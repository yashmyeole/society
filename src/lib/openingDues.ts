/**
 * The list of what members owed on the first day (memberDues.ts), as one form
 * holds it: what each of them owed for each kind of dues, or had paid ahead.
 *
 * Last year's balance sheet can have the same dues as one amount already
 * (previousDues.ts). Whatever is entered member by member comes out of it, so
 * that the total stays what the audited balance sheet says.
 */
import { type AccountInfo, type ChartConfig, type OpeningBalanceItem, accountInfo } from "@/lib/accounts";
import { type DuesPart, duesKind, isInterestKind } from "@/lib/duesKinds";
import { type DemandHead, type DuesMember, type MemberStatement, type MembersCarriedForward, membersCarriedForward } from "@/lib/memberDues";
import { isDuesInOneAmount } from "@/lib/previousDues";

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

/** What of it is interest: it never earns interest (memberDues/{id}/openingInterest). */
export const interestPart = (parts: DuesPart[]): number => round2(parts.reduce((s, p) => (isInterestKind(p.name) ? s + p.amount : s), 0));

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
    if (amount) updates[`${path}/openingDue`] = now.opening;
    if (amount || interestPart(now.parts) !== interestPart(m.parts)) updates[`${path}/openingInterest`] = interestPart(now.parts) || null;
    updates[`${path}/openingParts`] = now.parts.length ? now.parts : null;
    return true;
  });
  return { updates, changed, takenOut: items };
}

/** Members' dues (or what they paid ahead) that the balance sheet has as one amount. */
export interface OneAmount {
  account: string;
  name: string;
  /** Nil when all of it was entered member by member. */
  amount: number;
  /** Its opening balances: financialYears/{id}/openingBalances/{itemId}. */
  itemIds: string[];
  /** What it was before any of it was entered member by member, and how much was: it can be more than there was. */
  was?: number;
  toMembers?: number;
}

/** "Advances from members", "Members' advance A/c": what members paid ahead, and nothing else. */
const isMembersAdvance = (name: string): boolean =>
  /\badvances?\b/i.test(name) &&
  !name
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/\ba\/c\b/g, " ")
    .replace(/\b(advances?|members?|maintenance|contributions?|dues|received|receipts?|paid|account|from|by|of|in|for|the|next|year)\b/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, "");

/** An item of the balance sheet that is members' money in one amount: what they owe, or paid ahead. */
export const isMembersMoney = (info: AccountInfo): boolean => isDuesInOneAmount(info) || (info.type === "liability" && isMembersAdvance(info.name));

/**
 * What last year's balance sheet has as one amount: members' dues, and what
 * they paid ahead. One that is nil by now is among them: what is corrected at
 * a member goes back to it.
 */
export function duesAsOneAmount(
  items: Record<string, OpeningBalanceItem> | null | undefined,
  chart: ChartConfig,
): { dues: OneAmount[]; advances: OneAmount[] } {
  const found = { dues: new Map<string, OneAmount>(), advances: new Map<string, OneAmount>() };
  Object.entries(items || {}).forEach(([id, item]) => {
    const amount = Number(item?.amount) || 0;
    if (!item?.account?.startsWith("custom:") || !(amount > 0 || Number(item.was) > 0)) return;
    const info = accountInfo(item.account, chart);
    const kind = isDuesInOneAmount(info) ? "dues" : info.type === "liability" && isMembersAdvance(info.name) ? "advances" : null;
    if (!kind) return;
    const one = found[kind].get(item.account) || { account: item.account, name: info.name, amount: 0, itemIds: [] };
    found[kind].set(item.account, {
      ...one,
      amount: round2(one.amount + amount),
      itemIds: [...one.itemIds, id],
      ...(Number(item.was) > 0 ? { was: Number(item.was), toMembers: Number(item.toMembers) || 0 } : {}),
    });
  });
  // Changed by hand since: then it is what it says, beside what was entered for members.
  [found.dues, found.advances].forEach((kind) =>
    kind.forEach((one, account) => {
      const { amount, was, toMembers = 0 } = one;
      if (was !== undefined && Math.abs(leftOf(was, toMembers) - amount) > 0.004) kind.set(account, { ...one, was: round2(amount + toMembers) });
    }),
  );
  return { dues: Array.from(found.dues.values()), advances: Array.from(found.advances.values()) };
}

/**
 * The one amount after `change` more is entered (less: it goes back) for a
 * member: never below nil. Its record stays then, with what was entered for
 * members, so that a correction puts back what had come out of it.
 * `beyond`: what the members have been entered with above all it held.
 */
export function moveFromOneAmount(
  yearId: string,
  items: Record<string, OpeningBalanceItem> | null | undefined,
  one: OneAmount | undefined,
  change: number,
): { updates: Record<string, unknown>; left: number; beyond: number } {
  const updates: Record<string, unknown> = {};
  const was = one?.was ?? one?.amount ?? 0;
  const before = one?.toMembers || 0;
  if (!one || Math.abs(change) < 0.005) return { updates, left: one?.amount || 0, beyond: Math.max(round2(before - was), 0) };
  const toMembers = round2(before + change);
  const left = Math.max(round2(was - toMembers), 0);
  const [first] = one.itemIds;
  const base = `financialYears/${yearId}/openingBalances`;
  updates[`${base}/${first}/was`] = toMembers > 0 ? was : null;
  updates[`${base}/${first}/toMembers`] = toMembers > 0 ? toMembers : null;
  return { updates: { ...updates, ...leaveIn(base, items, one, left) }, left, beyond: Math.max(round2(toMembers - was), 0) };
}

/** Several entries of one item, so that `left` is left of it: the first takes what goes back, each gives as far as it goes. */
function leaveIn(base: string, items: Record<string, OpeningBalanceItem> | null | undefined, one: OneAmount, left: number): Record<string, unknown> {
  const updates: Record<string, unknown> = {};
  let rest = round2(one.amount - left);
  one.itemIds.forEach((id, n) => {
    const has = Number(items?.[id]?.amount) || 0;
    const now = round2(has - Math.min(rest, has));
    rest = round2(rest - (has - now));
    if (now === has) return;
    if (now > 0 || n === 0) updates[`${base}/${id}/amount`] = now;
    else updates[`${base}/${id}`] = null;
  });
  return updates;
}

/**
 * An item whose amount or note was typed again: what was entered for members
 * out of it stays known. Else last year, brought forward again, would put it
 * back beside what those members start with.
 */
export function typedAgain(item: OpeningBalanceItem, before: Pick<OpeningBalanceItem, "account" | "toMembers"> | null | undefined): OpeningBalanceItem {
  const toMembers = (before?.account === item.account && Number(before.toMembers)) || 0;
  return toMembers > 0 ? { ...item, was: round2(item.amount + toMembers), toMembers } : item;
}

type OneAmounts = ReturnType<typeof duesAsOneAmount>;
const KINDS = ["dues", "advances"] as const;

/**
 * How much more a member starts with than their account closed with (below
 * zero: less), as dues and as paid ahead. Who had paid ahead, and starts with
 * less of that or owes now, has all of the difference in the dues: ₹300 ahead
 * and ₹700 owed are ₹1,000 of them. Unless what members paid ahead is kept as
 * one amount too: the ₹300 go back to that.
 */
const moreThan = (opening: number, closing: number, one: OneAmounts): Record<(typeof KINDS)[number], number> =>
  closing < 0 && opening > closing && !one.advances.length
    ? { dues: opening - closing, advances: 0 }
    : { dues: Math.max(opening, 0) - Math.max(closing, 0), advances: Math.max(-opening, 0) - Math.max(-closing, 0) };

/**
 * What comes out of the one amounts (below zero: goes back) when a member's
 * opening balance is changed from `was`. `closing`: what the member's own
 * account closed last year with, when that was brought forward.
 */
export function openingMoved(was: number, opening: number, closing: number, one: OneAmounts): Record<(typeof KINDS)[number], number> {
  const [before, after] = [moreThan(was, closing, one), moreThan(opening, closing, one)];
  return { dues: round2(after.dues - before.dues), advances: round2(after.advances - before.advances) };
}

/**
 * What members start with above their own accounts of last year (`dues`:
 * membersCarriedForward), of those whose opening isn't written again
 * (`written`: whose is). Somebody who left before last year is in no `dues`.
 * As far as it came out of a one amount (`one`: what this year has so), it has
 * to stay out of it.
 */
export function keptOut(statements: Map<string, MemberStatement>, dues: MembersCarriedForward["dues"], written = Object.keys(dues), one: OneAmounts = { dues: [], advances: [] }) {
  const kept = { dues: 0, advances: 0 };
  statements.forEach((s, id) => {
    if (written.includes(id)) return;
    const more = moreThan(s.openingDue, dues[id]?.openingDue || 0, one);
    KINDS.forEach((kind) => (kept[kind] += more[kind]));
  });
  return kept;
}

/** The same shared out: the part of each one amount, never more than came out of it. */
function keptParts(one: OneAmounts, kept: ReturnType<typeof keptOut>): Map<string, number> {
  const parts = new Map<string, number>();
  KINDS.forEach((kind) => {
    let rest = Math.max(round2(kept[kind]), 0);
    one[kind].forEach((o) => {
      const part = Math.min(o.toMembers || 0, rest);
      rest = round2(rest - part);
      parts.set(o.account, part);
    });
  });
  return parts;
}

const leftOf = (was: number, toMembers: number) => Math.max(round2(was - toMembers), 0);

/** Last year's closing balances as they go into this year: its one amounts without the parts that stay with members. */
export function lessKept(items: OpeningBalanceItem[], one: OneAmounts, kept: ReturnType<typeof keptOut>): OpeningBalanceItem[] {
  const parts = keptParts(one, kept);
  return items.map((item) => {
    const toMembers = item.amount > 0 && parts.get(item.account);
    return toMembers ? { ...item, amount: leftOf(item.amount, toMembers), was: item.amount, toMembers } : item;
  });
}

/**
 * What bringing the members' own dues forward does with the one amounts. The
 * members' list takes their place, so that nothing is counted twice, but only
 * where it has something to put there, and not of one that last year's own
 * books closed with as well (`closing`): that isn't in the members' accounts,
 * so it stays, with what last year closed with: it gets back what was entered
 * member by member out of it, except for members who aren't written again
 * (`kept`), and loses what was typed above it.
 */
export function oneAmountsForward(
  one: OneAmounts,
  closing: (account: string) => number,
  { arrears, advance }: { arrears: number; advance: number },
  kept = { dues: 0, advances: 0 },
): { replaced: OneAmount[]; back: OneAmount[] } {
  const stays = (o: OneAmount) => Math.abs(closing(o.account)) > 0.004;
  const parts = keptParts(one, kept);
  return {
    replaced: [...(arrears > 0.004 ? one.dues : []), ...(advance > 0.004 ? one.advances : [])].filter((o) => !stays(o)),
    back: [...one.dues, ...one.advances].flatMap((o) => {
      const was = round2(Math.abs(closing(o.account)));
      const toMembers = parts.get(o.account) || 0;
      const same = Math.abs(was - (o.was ?? o.amount)) < 0.005 && Math.abs(toMembers - (o.toMembers || 0)) < 0.005;
      return stays(o) && !same ? [{ ...o, was, toMembers }] : [];
    }),
  };
}

/** The same in words, for the question before it is saved; "" when nothing changes. */
export function oneAmountsForwardText({ replaced, back }: { replaced: OneAmount[]; back: OneAmount[] }, money: (n: number) => string): string {
  const gone = replaced.filter((o) => o.amount > 0.004).map((o) => `“${o.name}” ${money(o.amount)}`);
  return [
    gone.length ? `It also takes the place of ${gone.join(", ")}, which last year's balance sheet has as one amount, so that it isn't counted twice.` : "",
    ...back.map(({ name, was = 0, toMembers = 0 }) => {
      const why = toMembers ? `: last year closed with ${money(was)}, and ${money(toMembers)} is entered for members` : ", as last year closed";
      return `“${name}”, kept as one amount, becomes ${money(leftOf(was, toMembers))}${why}.`;
    }),
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * A member's opening dues after the amount was corrected: the interest stays
 * interest, and the difference is dues of the kind it came from (`from`: the
 * one amount), else of the member's own.
 */
export function openingChanged(parts: DuesPart[], opening: number, interest: number, from?: string): OpeningEntry {
  if (!(opening > 0)) return { opening, parts: [] };
  const own = round2(Math.min(Math.max(interest, 0), opening));
  const bills = parts.filter((p) => !isInterestKind(p.name)).map((p) => ({ ...p }));
  let more = round2(opening - own - bills.reduce((s, p) => s + p.amount, 0));
  if (more > 0) {
    const name = from === undefined ? undefined : duesKind(from) ? from : "";
    const same = name === undefined ? bills[bills.length - 1] : bills.find((p) => duesKind(p.name) === duesKind(name));
    if (same) same.amount = round2(same.amount + more);
    else bills.push({ name: name || "", amount: more });
  } else {
    [...bills].reverse().forEach((p) => {
      const off = Math.min(p.amount, -more);
      p.amount = round2(p.amount - off);
      more = round2(more + off);
    });
  }
  const said = parts.find((p) => isInterestKind(p.name))?.name || "Interest on arrears";
  const all = [...bills, { name: said, amount: own }].filter((p) => p.amount > 0);
  return { opening, parts: all.some((p) => p.name) ? all : [] };
}

/**
 * How much less a list comes to than what was there before: the list as it
 * was, and the one amounts it takes the place of. 0: not less.
 */
export function listFallsShort(before: OpeningEntry[], after: OpeningEntry[], taken: Array<{ amount: number }>): { less: number; listed: number; oneAmount: number } {
  const owed = (list: OpeningEntry[]) => round2(list.reduce((s, m) => s + Math.max(m.opening, 0), 0));
  const listed = owed(before);
  const oneAmount = round2(taken.reduce((s, t) => s + t.amount, 0));
  return { less: oneAmount ? Math.max(round2(listed + oneAmount - owed(after)), 0) : 0, listed, oneAmount };
}

/**
 * Which of the one amounts a list takes the place of. One that doesn't say a
 * kind ("Members' dues") stands for every kind, and so does a list with one
 * column for all dues; the others go with the column of their kind.
 */
export function replacedBy<I extends { name: string }>(items: I[], columns: Array<{ name: string; total: number }>): I[] {
  const filled = columns.filter((c) => c.total > 0.004);
  const all = columns.length === 1 && filled.length === 1 && !duesKind(columns[0].name);
  return items.filter((i) => (duesKind(i.name) && !all ? filled.some((c) => duesKind(c.name) === duesKind(i.name)) : filled.length > 0));
}

/** What to write to bring members' dues forward; `one`: what it does with the balance sheet's one amounts (oneAmountsForward). */
export function forwardUpdates(
  yearId: string,
  dues: MembersCarriedForward["dues"],
  { replaced, back }: { replaced: OneAmount[]; back: OneAmount[] },
  items: Record<string, OpeningBalanceItem> | null | undefined,
): Record<string, unknown> {
  const updates: Record<string, unknown> = {};
  Object.entries(dues).forEach(([memberId, d]) => {
    const path = `financialYears/${yearId}/memberDues/${memberId}`;
    updates[`${path}/openingDue`] = d.openingDue;
    updates[`${path}/openingInterest`] = d.openingInterest;
    updates[`${path}/openingParts`] = d.openingParts || null;
  });
  replaced.forEach((r) => r.itemIds.forEach((id) => (updates[`financialYears/${yearId}/openingBalances/${id}`] = null)));
  back.forEach((o) => {
    const { was = 0, toMembers = 0 } = o;
    const base = `financialYears/${yearId}/openingBalances`;
    const record = `${base}/${o.itemIds[0]}`;
    Object.assign(updates, leaveIn(base, items, o, leftOf(was, toMembers)));
    if (toMembers) Object.assign(updates, { [`${record}/was`]: was, [`${record}/toMembers`]: toMembers });
    // Nothing of it is entered member by member any more.
    else if (items?.[o.itemIds[0]]?.was !== undefined) Object.assign(updates, { [`${record}/was`]: null, [`${record}/toMembers`]: null });
  });
  return updates;
}

/**
 * Members whose dues at the end of last year aren't what this year starts
 * with. Not a seller and a buyer whose sale last year's books don't have (it
 * was locked with its own list of members): their dues are divided by hand.
 * And not those a part of last year's dues in one amount was entered for
 * (`one`: what this year has so). Whose it was isn't kept, so this is said
 * only when all that members start with above their own accounts is exactly
 * what came out of it.
 */
export function changedSinceLastYear(
  members: DuesMember[],
  yearLabel: string,
  last: { statements: Map<string, MemberStatement>; demands: DemandHead[] },
  statements: Map<string, MemberStatement>,
  one: OneAmounts = { dues: [], advances: [] },
): Array<{ member: DuesMember; closing: number; opening: number; dues: MembersCarriedForward["dues"][string] }> {
  const { dues } = membersCarriedForward(members, yearLabel, last.statements, last.demands);
  const changed = members.flatMap((member) => {
    const closing = dues[member.id]?.openingDue;
    const opening = statements.get(member.id)?.openingDue || 0;
    return closing === undefined || Math.abs(closing - opening) < 0.005 ? [] : [{ member, closing, opening, dues: dues[member.id] }];
  });
  const divided = (seller: (typeof changed)[number], buyer: (typeof changed)[number]) =>
    buyer.member.previousMemberId === seller.member.id &&
    !last.statements.has(buyer.member.id) &&
    Math.abs(seller.closing + buyer.closing - seller.opening - buyer.opening) < 0.005;
  const apart = changed.filter((c) => !changed.some((other) => divided(c, other) || divided(other, c)));
  // A member who left before last year is in no such list, but a part can have been entered for them too.
  const former = keptOut(statements, dues);
  const explained = KINDS.filter((kind) => {
    const came = one[kind].reduce((s, o) => s + (o.toMembers || 0), 0);
    const more = apart.reduce((s, c) => s + Math.max(moreThan(c.opening, c.closing, one)[kind], 0), former[kind]);
    return came > 0.004 && Math.abs(came - more) < 0.005;
  });
  return apart.filter((c) => {
    const more = moreThan(c.opening, c.closing, one);
    return !KINDS.every((kind) => Math.abs(more[kind]) < 0.005 || (more[kind] > 0 && explained.includes(kind)));
  });
}
