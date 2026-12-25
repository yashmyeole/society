/**
 * What adding, correcting, selling or deleting a member would do to the books
 * besides the member's own record: another owner of the same flat, years that
 * were audited, and older entries that know the member only by name.
 */
import { lockedList } from "@/lib/lockedMembers";
import {
  type DuesMember,
  type DuesTransaction,
  type MemberDuesRecord,
  decodeDbKey,
  firstChargeableMonth,
  flatKeyOf,
  getFinancialYearRange,
  isMemberActiveInYear,
} from "@/lib/memberDues";
import type { ChartConfig } from "@/lib/accounts";
import { openingParts } from "@/lib/duesKinds";
import { formatMoney } from "@/lib/format";

/** A year, as far as its members are concerned (financialYears/{id}). */
export interface MembersYear {
  id: string;
  year: string;
  lock?: unknown;
  chartSnapshot?: ChartConfig | null;
  memberDues?: Record<string, MemberDuesRecord> | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;
const from = (m: Pick<DuesMember, "joinDate">) => m.joinDate ?? -Infinity;
const till = (m: Pick<DuesMember, "exitDate">) => m.exitDate ?? Infinity;

/** The same flat, also when the wing was typed with the number: "A" + "101", "A-101" and "A" + "A-101". */
function sameFlat(a: DuesMember, b: DuesMember): boolean {
  const key = (m: DuesMember) => {
    const [wing, flat] = flatKeyOf(m).startsWith("id:") ? ["", ""] : flatKeyOf(m).split("|");
    const typed = flat.match(/^([a-z]+)[\s-]*(\d.*)$/);
    if (typed && (!wing || wing === typed[1])) return `${typed[1]}|${typed[2]}`;
    return wing || flat ? `${wing}|${flat}` : "";
  };
  return !!key(a) && key(a) === key(b);
}

/** Someone who has the same flat for some of the same time: both would be billed for it. */
export const otherOwner = <T extends DuesMember>(members: T[], member: DuesMember): T | undefined =>
  members.find((m) => m.id !== member.id && sameFlat(m, member) && from(m) < till(member) && from(member) < till(m));

/**
 * Locked years without a list of their own members (lockedMembers.ts) whose
 * figures or lists would change with this change of the society's members.
 */
export function lockedYearsChanged(years: MembersYear[], before: DuesMember[], after: DuesMember[]): string[] {
  return years
    .filter((y) => {
      const range = getFinancialYearRange(y.year);
      if (!y.lock || lockedList(y) || !range) return false;
      const picture = (members: DuesMember[]) =>
        JSON.stringify(
          members
            .filter((m) => from(m) < range.end && till(m) > range.start)
            .map((m) => [
              m.id,
              flatKeyOf(m),
              Math.max(from(m), range.start - 1),
              Math.min(till(m), range.end),
              m.previousMemberId || "",
              m.transferBalance || "",
            ])
            .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
        );
      return picture(before) !== picture(after);
    })
    .map((y) => y.year)
    .sort();
}

/**
 * A sale dated in years that were locked with their own list of members: their
 * accounts stay as audited, with the seller as the owner to the end. So what
 * the buyer has to pay of them goes into the opening balances of the year
 * after (null: not added yet) by hand. Null: there is nothing to do by hand.
 */
export function saleInLockedYears(years: MembersYear[], saleDate: number, carry: boolean): { locked: string[]; next: MembersYear | null } | null {
  const endOf = (y: MembersYear) => getFinancialYearRange(y.year)?.end ?? 0;
  const locked = years.filter((y) => lockedList(y) && endOf(y) > saleDate).sort((x, y) => endOf(x) - endOf(y));
  if (!locked.length) return null;
  const end = endOf(locked[locked.length - 1]);
  // Sold in the last month: the seller pays all of the year in any case.
  if (!carry && firstChargeableMonth(saleDate).getTime() >= end) return null;
  return { locked: locked.map((y) => y.year), next: years.find((y) => getFinancialYearRange(y.year)?.start === end) || null };
}

/** "2022-23 and 2023-24" */
export const yearsText = (labels: string[]) => {
  const short = labels.map((l) => l.replace(/^(\d{4})-\d{2}(\d{2})$/, "$1-$2"));
  return short.length > 1 ? `${short.slice(0, -1).join(", ")} and ${short[short.length - 1]}` : short[0] || "";
};

const plain = (name?: string) => (name || "").trim().replace(/\s+/g, " ").toLowerCase();

/** The members an older entry is for: it has no member's id, only a name. */
function namedIn(t: DuesTransaction, members: DuesMember[], yearLabel: string): DuesMember[] {
  if (t.memberId) return [];
  const name = plain(t.transactionType === "expense" ? t.reason : t.memberName);
  if (!name) return [];
  const all = members.filter((m) => plain(m.name) === name);
  const inYear = all.filter((m) => isMemberActiveInYear(m, yearLabel));
  return t.transactionType === "expense" || inYear.length ? inYear : all;
}

export interface NamedEntries<T extends DuesTransaction> {
  /** Entry id → the member it belongs to: saved with the change, so that the entry stays theirs. */
  keep: Record<string, string>;
  /** Several members have the name: the treasurer has to say whose it is. */
  ask: Array<{ entry: T; members: string[] }>;
  /** Locked years (without a list of their own) with such entries: these can't be changed. */
  lockedYears: string[];
}

/** Older entries that would lose their member, or get another one, when names change from `before` to `after`. */
export function namedEntries<T extends DuesTransaction>(entries: T[], years: MembersYear[], before: DuesMember[], after: DuesMember[]): NamedEntries<T> {
  const yearOf = new Map(years.map((y) => [y.id, y]));
  const out: NamedEntries<T> = { keep: {}, ask: [], lockedYears: [] };
  entries.forEach((t) => {
    const year = yearOf.get(t.yearId || "");
    if (!year || lockedList(year)) return;
    const was = namedIn(t, before, year.year).map((m) => m.id);
    if (!was.length) return;
    const is = namedIn(t, after, year.year).map((m) => m.id);
    if (was.join() === is.join()) return;
    if (year.lock) {
      if (!out.lockedYears.includes(year.year)) out.lockedYears.push(year.year);
    } else if (was.length === 1) {
      if (after.some((m) => m.id === was[0])) out.keep[t.id] = was[0];
    } else if (!t.cancelled) {
      out.ask.push({ entry: t, members: was });
    }
  });
  out.lockedYears.sort();
  return out;
}

/** Opening balances of the oldest books, kept by name (personOpeningBalances/{societyId}): year → name → amount. */
export type NamedOpenings = Record<string, Record<string, number>>;

/** Changes that keep such an opening balance with the member whose name is corrected. */
export function openingsToKeep(openings: NamedOpenings, years: MembersYear[], before: DuesMember, after: DuesMember): { updates: Record<string, number>; lockedYears: string[] } {
  const updates: Record<string, number> = {};
  const lockedYears: string[] = [];
  years.forEach((y) => {
    const byName = Object.fromEntries(Object.entries(openings[y.id] || {}).map(([name, v]) => [decodeDbKey(name), Number(v) || 0]));
    const was = byName[before.name] || 0;
    if (lockedList(y) || was === (byName[after.name] || 0) || typeof y.memberDues?.[before.id]?.openingDue === "number") return;
    // They were kept the other way round: what the society owed the member.
    if (y.lock) lockedYears.push(y.year);
    else updates[`financialYears/${y.id}/memberDues/${before.id}/openingDue`] = was ? -was : 0;
  });
  return { updates, lockedYears };
}

/** The entries of a member, also the older ones that have only the name; cancelled receipts don't count. */
export function entriesOf<T extends DuesTransaction>(member: DuesMember, members: DuesMember[], years: MembersYear[], entries: T[]): T[] {
  const yearOf = new Map(years.map((y) => [y.id, y.year]));
  return entries.filter((t) => {
    const year = yearOf.get(t.yearId || "");
    if (year === undefined || t.cancelled) return false;
    return t.memberId ? t.memberId === member.id : namedIn(t, members, year).some((m) => m.id === member.id);
  });
}

/**
 * What undoing a sale does with the dues the new owner started a year with:
 * they go back to the earlier owner's account, as they would be in nobody's.
 * `stop`: what has to be undone by hand before. Years that are locked keep
 * both owners as they were audited.
 */
export function duesBackToSeller(buyer: DuesMember, seller: DuesMember, years: MembersYear[]): { updates: Record<string, unknown>; text: string; stop: string } {
  const recordOf = (y: MembersYear, m: DuesMember): MemberDuesRecord | undefined => y.memberDues?.[m.id] || undefined;
  const dueOf = (r?: MemberDuesRecord) => Number(r?.openingDue) || 0;
  const open = years.filter((y) => !y.lock && recordOf(y, buyer));
  const writtenOff = open.filter((y) => Object.keys(recordOf(y, buyer)?.writeOffs || {}).length > 0);
  if (writtenOff.length) {
    return { updates: {}, text: "", stop: `Dues of ${buyer.name} were written off, or interest was taken off, in ${yearsText(writtenOff.map((y) => y.year))}. Undo that in their ledger first.` };
  }
  const updates: Record<string, unknown> = {};
  const back: string[] = [];
  open.forEach((y) => {
    updates[`financialYears/${y.id}/memberDues/${buyer.id}`] = null;
    const both = [recordOf(y, seller), recordOf(y, buyer)];
    const moved = dueOf(both[1]);
    if (Math.abs(moved) < 0.005) return;
    const due = round2(dueOf(both[0]) + moved);
    const kinds = new Map<string, number>();
    both.forEach((r) => {
      const parts = openingParts(r?.openingParts, dueOf(r));
      (parts.length ? parts : dueOf(r) > 0 ? [{ name: "", amount: dueOf(r) }] : []).forEach((p) => kinds.set(p.name, round2((kinds.get(p.name) || 0) + p.amount)));
    });
    // With an advance among them the kinds no longer come to the whole: then none are kept.
    const parts = openingParts(Array.from(kinds, ([name, amount]) => ({ name, amount })), due);
    const interest = Math.min(round2(both.reduce((s, r) => s + (Number(r?.openingInterest) || 0), 0)), Math.max(due, 0));
    const path = `financialYears/${y.id}/memberDues/${seller.id}`;
    updates[`${path}/openingDue`] = due;
    updates[`${path}/openingInterest`] = interest > 0 ? interest : null;
    updates[`${path}/openingParts`] = parts.length ? parts : null;
    back.push(`${formatMoney(Math.abs(moved))}${moved < 0 ? " paid in advance" : ""} (FY ${y.year})`);
  });
  return { updates, text: back.length ? `What ${buyer.name} started the year with goes back to ${seller.name}'s account: ${back.join(", ")}.` : "", stop: "" };
}

/** Why a member can't be deleted, or "" when nothing depends on them. */
export function whyKept(member: DuesMember, members: DuesMember[], years: MembersYear[], entries: DuesTransaction[]): string {
  const other = (id?: string | null) => members.find((m) => m.id === id);
  const buyer = other(member.nextMemberId);
  if (buyer) {
    return `${member.name} sold this flat to ${buyer.name}. Former owners stay in the records: what the new owner is charged goes on from theirs.`;
  }
  const own = entriesOf(member, members, years, entries);
  if (own.length) {
    return `${member.name} has ${own.length} ${own.length === 1 ? "entry" : "entries"} in the books, so they stay in the records. If the flat was sold, use “Transfer flat”.`;
  }
  const seller = other(member.previousMemberId);
  if (seller) return `${member.name} bought this flat from ${seller.name}. If that was a mistake, use “Undo transfer”.`;
  const audited = years.filter((y) => lockedList(y)?.[member.id]);
  if (audited.length) return `${member.name} is in the audited accounts of ${yearsText(audited.map((y) => y.year))}, so they stay in the records.`;
  const dues = years.filter((y) => Number(y.memberDues?.[member.id]?.openingDue) || y.memberDues?.[member.id]?.writeOffs);
  if (dues.length) {
    return `Opening dues are entered for ${member.name} in ${yearsText(dues.map((y) => y.year))}. If this member was added by mistake, first set them to 0 in “Each member's account”.`;
  }
  return "";
}
