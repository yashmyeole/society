/**
 * The society's own expense names in "Add expense". Last year's printed
 * account can have lines the usual list of heads hasn't ("Festival exp"). A
 * payment entered under the very same name prints on that line, beside last
 * year's figure; under another head it would make a line of its own.
 */
import { type AccountsResult, type ChartConfig, type UnpaidItem, chartOfYear, headAccount } from "@/lib/accounts";
import { isBadDebts } from "@/lib/badDebts";
import type { DuesMember } from "@/lib/memberDues";
import { isProvisionName, paidUnder, usualPlace } from "@/lib/provisions";
import { expenseTypeOptions } from "@/lib/transactionHeads";
import type { YearData, YearTransaction } from "@/lib/useYearData";
import { accountsOfYear, statementsOfYear } from "@/lib/yearBooks";

const tidy = (s: string) => s.trim().replace(/\s+/g, " ");
const same = (a: string, b: string) => tidy(a).toLowerCase() === tidy(b).toLowerCase();
const isUsual = (name: string) => expenseTypeOptions.some((o) => same(o.value, name) || same(o.label, name));

/** Lines of the account that nobody is paid for. */
const isNotPaid = (name: string) => /^(depreciation|excess of|surplus)\b/i.test(name.trim()) || isBadDebts(name);

/**
 * Last year's own names, in the order of its account, then those this year's
 * entries have besides. Left out are provisions (paid under the expense they
 * were for), and names whose payments the society books somewhere else.
 */
export function ownExpenseNames({
  chart,
  lastYear,
  used,
}: {
  chart: ChartConfig;
  /** Last year's expenditure (finalStatements.ts: lastYearExpenditure). */
  lastYear: Array<{ label: string }>;
  /** The heads of this year's expenses. */
  used: string[];
}): string[] {
  const names: string[] = [];
  const add = (name: string) => {
    if (name.trim() && !isUsual(name) && !names.some((n) => same(n, name))) names.push(name);
  };
  lastYear
    .map((l) => l.label)
    .filter((name) => !isProvisionName(name) && !isNotPaid(name) && headAccount(chart, "expense", name, []) === `exp:${name}`)
    .forEach(add);
  used.forEach(add);
  return names;
}

/**
 * A payment about to be entered under a name of the society's own, though
 * last year left the same thing unpaid under its usual head ("Audit fee", and
 * "Audit Fee & A/C Fee" is owed): that amount, and the head that clears it.
 */
export function unpaidElsewhere(name: string, unpaid: UnpaidItem[], chart: ChartConfig): { head: string; left: number } | null {
  if (!name.trim() || isUsual(name)) return null;
  const head = paidUnder(usualPlace(name, chart), chart);
  const left = unpaid.reduce((sum, u) => (u.head === head && u.left > 0 ? sum + u.left : sum), 0);
  return left > 0.004 && !same(head, name) ? { head, left } : null;
}

/** The final accounts of the year before, from its records (useYearData.ts: loadYearRecords). */
export function accountsOfRecords(
  records: {
    chart: ChartConfig;
    year: YearData;
    members: DuesMember[];
    transactions: YearTransaction[];
    legacyOpening: Record<string, number>;
  },
  now = Date.now(),
): AccountsResult | null {
  const { year, members, transactions, legacyOpening } = records;
  return accountsOfYear(year, transactions, statementsOfYear(year, members, transactions, legacyOpening), chartOfYear(year, records.chart), now);
}
