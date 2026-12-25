/**
 * Where a fund or balance-sheet item of the society is used. The list of them
 * is the society's, one for all years: taken out while any year has figures
 * under it, that year's balance sheet would print "Account (removed)" and its
 * Income & Expenditure A/c would come out wrong.
 */
import { type ChartConfig, type FixedDeposit, accountInfo, headKey } from "@/lib/accounts";
import type { DuesTransaction, MemberDuesRecord } from "@/lib/memberDues";

export interface YearUse {
  id: string;
  year?: string;
  openingBalances?: Record<string, { account?: string } | null> | null;
  journals?: Record<string, { lines?: Array<{ account?: string } | null> } | null> | null;
  memberDues?: Record<string, MemberDuesRecord | null> | null;
  chartSnapshot?: ChartConfig | null;
  headPlaces?: Record<string, string> | null;
}

export interface AccountUse {
  /** Years with figures under it, the oldest first. */
  years: string[];
  /** Income & expense heads that go to it. */
  heads: string[];
  /** Heads that go to it in one year only, whether or not that year has figures under them. */
  yearHeads: Array<{ year: string; heads: string[] }>;
  /** Fixed deposits kept for the fund, by receipt. */
  deposits: string[];
}

const unique = (all: string[]) => Array.from(new Set(all));
const headName = (key: string) => decodeURIComponent(key).replace(/^(income|expense|demand):/, "");

/** A year has it in its opening balances, its adjustments or the dues it wrote off. */
export const hasFigures = (account: string, y: YearUse): boolean =>
  Object.values(y.openingBalances || {}).some((o) => o?.account === account) ||
  Object.values(y.journals || {}).some((j) => (j?.lines || []).some((l) => l?.account === account)) ||
  Object.values(y.memberDues || {}).some((d) =>
    Object.values(d?.writeOffs || {}).some((w) => Object.values(w?.lines || []).some((l) => l?.account === account)),
  );

/** The heads a year sends to it by a place of its own (headPlaces): what is billed under them is no entry. */
export const headsOfYear = (account: string, y: YearUse): string[] =>
  unique(Object.entries(y.headPlaces || {}).filter(([, target]) => target === account).map(([key]) => headName(key)));

export function accountUse(
  account: string,
  { chart, years, entries, fds }: { chart: ChartConfig; years: YearUse[]; entries: Array<Partial<DuesTransaction>>; fds: FixedDeposit[] },
): AccountUse {
  // Money entered under a head that goes to it.
  const heads = Object.entries(chart.heads || {}).filter(([, target]) => target === account).map(([key]) => key);
  const goesThere = (t: Partial<DuesTransaction>, own: YearUse["headPlaces"]) => {
    const key = headKey(t.transactionType === "expense" ? "expense" : "income", (t.transactionType === "expense" ? t.expenseType : t.incomeType) || "");
    // A year may keep the place the head had before.
    return t.duesOf === account || (own?.[key] ? own[key] === account : heads.includes(key));
  };
  const used = years.filter((y) => hasFigures(account, y) || entries.some((t) => t.yearId === y.id && goesThere(t, y.headPlaces)));
  return {
    years: used.map((y) => y.year || "").sort(),
    heads: unique(heads.map(headName)),
    yearHeads: years
      .map((y) => ({ year: y.year || "", heads: headsOfYear(account, y) }))
      .filter((y) => y.heads.length)
      .sort((a, b) => a.year.localeCompare(b.year)),
    deposits: fds.filter((f) => account === `fund:${f.fundId}`).map((f) => f.number || f.bank),
  };
}

const list = (all: string[]) => (all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}` : all[0] || "");

/** Why it can't be removed, and what to do first; "" when nothing uses it. */
export function whyKept(account: string, use: AccountUse, chart: ChartConfig): string {
  const name = accountInfo(account, chart).name;
  const reasons = [
    use.years.length ? `It has figures in ${list(use.years.map((y) => `FY ${y}`))} (opening balances, adjustments or entries).` : "",
    use.heads.length ? `${list(use.heads.map((h) => `“${h}”`))} ${use.heads.length > 1 ? "go" : "goes"} to it: choose another place in “Income & expense heads”.` : "",
    ...use.yearHeads.map(
      (y) => `In FY ${y.year}, ${list(y.heads.map((h) => `“${h}”`))} ${y.heads.length > 1 ? "go" : "goes"} to it: choose another place in “Income & expense heads” of that year.`,
    ),
    use.deposits.length
      ? `Fixed deposit${use.deposits.length > 1 ? "s" : ""} ${list(use.deposits)} ${use.deposits.length > 1 ? "are" : "is"} kept for it: change that in “Funds & fixed deposits”.`
      : "",
  ].filter(Boolean);
  if (!reasons.length) return "";
  const inUse = unique([...use.years, ...use.yearHeads.map((y) => y.year)]);
  return `${name} can't be removed.\n\n${reasons.join("\n\n")}${
    inUse.length
      ? `\n\nWithout it the balance sheet of ${inUse.length > 1 ? "those years" : "that year"} would come out wrong. If only its name is wrong, rename it.`
      : ""
  }`;
}
