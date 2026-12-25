/**
 * Members' dues of last year, and what came in of them this year.
 *
 * They are in last year's balance sheet, so they were last year's income.
 * Received this year they are shown with this year's income and taken off
 * again as last year's dues (membersContribution.ts), and the balance sheet's
 * dues go down by them: counted once, as the text books do with
 * subscriptions received for an earlier year.
 *
 * Last year's balance sheet can have them in two ways:
 *   - member by member (memberDues/{id}/openingDue): whatever a member pays
 *     clears the oldest dues first, in the member's own ledger;
 *   - as one amount, an item of the society's own ("Member dues", or one for
 *     each kind: "Maintenance dues"), when nobody knows any more who owed
 *     what. Money received for it is entered under PREVIOUS_DUES_HEAD and goes
 *     against that item; with several, the entry says which (duesOf).
 * A cheque of last year that comes back makes such an amount owed again
 * (returnsOfEarlierYears), also when all of it had come in.
 * Money under that head which last year's balance sheet has no dues for was
 * never anybody's income: it is income of the year it is received in.
 */
import { type AccountInfo, type ChartConfig, MEMBERS_DUES_GROUP, type PostingLine, accountInfo, headAccount, printsAsLocked } from "@/lib/accounts";
import { type DuesTransaction, type MemberStatement, isIncomeFromMember, returnsOfEarlierYears } from "@/lib/memberDues";
import { PREVIOUS_DUES_HEAD } from "@/lib/transactionHeads";

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;

const INCOME = `inc:${PREVIOUS_DUES_HEAD}`;

/** An item of the society's own that says what members owe, as one amount. */
export const isDuesInOneAmount = (info: Pick<AccountInfo, "id" | "group">): boolean =>
  info.id.startsWith("custom:") && info.group === MEMBERS_DUES_GROUP;

interface Lump {
  account: string;
  /** What can still come in. */
  left: number;
  received: number;
}

/**
 * What each receipt under PREVIOUS_DUES_HEAD was for, besides those the
 * members' own ledgers have (`inLedgers`): entry → what it is credited to
 * (a reversal: debited), amounts above zero.
 */
export function previousDuesReceived<T extends DuesTransaction>({
  transactions,
  inLedgers,
  opening,
  journals,
  statements,
  chart,
  duesHeads,
}: {
  transactions: T[];
  inLedgers: Set<string>;
  /** Opening balance of each account, debit-positive. */
  opening: Map<string, number>;
  journals?: Record<string, { lines?: Array<{ account: string; debit?: number; credit?: number }> }> | null;
  statements: Map<string, MemberStatement>;
  chart?: ChartConfig;
  duesHeads: string[];
}): Map<T, PostingLine[]> {
  const out = new Map<T, PostingLine[]>();
  // Sent somewhere else by the society itself (Income & expense heads).
  if (headAccount(chart, "income", PREVIOUS_DUES_HEAD, duesHeads) !== INCOME) return out;
  const entries = transactions.filter((t) => t.transactionType === "income" && t.incomeType === PREVIOUS_DUES_HEAD && !inLedgers.has(t.id));
  if (!entries.length) return out;

  // An adjustment may have taken part of it off already (written off, split up).
  const adjusted = (account: string) =>
    Object.values(journals || {}).reduce(
      (s, j) => (j.lines || []).reduce((x, l) => (l.account === account ? x + (Number(l.debit) || 0) - (Number(l.credit) || 0) : x), s),
      0,
    );
  const all: Lump[] = Array.from(opening)
    .filter(([account, amount]) => amount > 0 && isDuesInOneAmount(accountInfo(account, chart)))
    .map(([account, amount]) => ({ account, left: Math.max(round2(amount + adjusted(account)), 0), received: 0 }));
  const cameBack = printsAsLocked(chart) ? new Set<T>() : returnsOfEarlierYears(transactions);
  /** The one amount that a cheque of an earlier year had gone against. */
  const lumpOf = (t: T): Lump | undefined => {
    const ids = [t.duesOf || "", ...all.map((l) => l.account).reverse(), ...Object.keys(chart?.custom || {}).map((id) => `custom:${id}`)];
    const account = ids.find((id) => id && isDuesInOneAmount(accountInfo(id, chart)));
    if (!account) return undefined;
    const lump = all.find((l) => l.account === account) || { account, left: 0, received: 0 };
    if (!all.includes(lump)) all.push(lump);
    return lump;
  };
  const members = Array.from(statements.values());
  const byMember = members.some((s) => s.openingDue > 0);
  /** What went to the year's income, and to no member's ledger. */
  const beyond = new Map<string, number>();

  [...entries]
    .sort((a, b) => a.date - b.date)
    .forEach((t) => {
      let rest = round2(Number(t.amount) || 0);
      if (cameBack.has(t) && typeof t.duesAgain === "number" && !t.duesOf) {
        // Known from last year's books: dues of members, though not of whom, or income of that year.
        const again = round2(Math.min(t.duesAgain, rest));
        out.set(t, [{ account: "members", amount: again }, { account: INCOME, amount: round2(rest - again) }].filter((l) => l.amount));
        return;
      }
      const owedAgain = cameBack.has(t) ? lumpOf(t) : undefined;
      if (owedAgain) {
        owedAgain.left = round2(owedAgain.left + rest);
        out.set(t, [{ account: owedAgain.account, amount: rest }]);
        return;
      }
      const chosen = all.filter((l) => l.account === t.duesOf);
      // The amount it was for may be in the members' list since: then it isn't for the other kinds.
      const listed = !!t.duesOf && !chosen.length && byMember;
      const lumps = chosen.length ? chosen : listed ? [] : all;
      const lines: PostingLine[] = [];
      const take = (account: string, most: number) => {
        const amount = round2(Math.min(rest, most));
        if (!(amount > 0)) return 0;
        rest = round2(rest - amount);
        lines.push({ account, amount });
        return amount;
      };
      // Dues are listed member by member, but whose this is wasn't said.
      const nobody = byMember && !lumps.length && !members.some((s) => isIncomeFromMember(t, s.member));
      const other = nobody ? "members" : INCOME;
      if (t.type === "debit") {
        // Taken back: first what was counted as income, then what went against the dues.
        beyond.set(other, round2((beyond.get(other) || 0) - take(other, beyond.get(other) || 0)));
        [...lumps].reverse().forEach((l) => {
          const amount = take(l.account, l.received);
          l.received = round2(l.received - amount);
          l.left = round2(l.left + amount);
        });
        take(other, rest);
      } else {
        lumps.forEach((l) => {
          const amount = take(l.account, l.left);
          l.left = round2(l.left - amount);
          l.received = round2(l.received + amount);
        });
        beyond.set(other, round2((beyond.get(other) || 0) + take(other, rest)));
      }
      out.set(t, lines);
    });
  return out;
}

/** What members owed from last year, one way or the other, and what a receipt under the head will do. */
export function previousDuesHint({
  memberOwed,
  oneAmount,
  byMember,
  choose,
}: {
  /** What the chosen member owed on the first day; null: no member chosen. */
  memberOwed: number | null;
  /** The item of one amount: its name, and what is still to come in. */
  oneAmount: { name: string; left: number } | null;
  /** Last year's dues are listed member by member. */
  byMember: boolean;
  /** There are several such items, and none is chosen yet. */
  choose?: boolean;
}, money: (n: number) => string): string {
  if (memberOwed && memberOwed > 0) return `This member owed ${money(memberOwed)} from last year. The money goes to their own account.`;
  if (choose) return "Choose which dues of last year the money is for.";
  if (oneAmount) {
    return oneAmount.left > 0.004
      ? `${money(oneAmount.left)} of last year's “${oneAmount.name}” is still to come. This money goes against it.`
      : `All of last year's “${oneAmount.name}” has come in. More than that is counted as this year's income.`;
  }
  if (byMember) {
    return memberOwed === null
      ? "Choose the member: the money clears what they owed from last year."
      : "This member owed nothing on the first day, so the money is counted as this year's income.";
  }
  return "Last year's balance sheet has no members' dues in it, so this money is counted as this year's income.";
}
