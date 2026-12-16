/**
 * Yearly budget (financialYears/{id}/budget): an amount per income and
 * expense account, as approved by the general body, compared with the
 * final accounts' figures.
 */
import { type AccountsResult, type ChartConfig, accountInfo } from "@/lib/accounts";

export interface YearBudget {
  /** budgetKey(account) → amount for the year. */
  lines?: Record<string, number>;
  /** Date the general body approved it. */
  approvedOn?: number | null;
  note?: string;
  updatedAt?: number;
}

/** Account ids hold "." in some head names, which keys can't. */
export const budgetKey = (account: string) => encodeURIComponent(account).replace(/\./g, "%2E");
export const budgetAccount = (key: string) => decodeURIComponent(key);

export interface BudgetRow {
  account: string;
  name: string;
  type: "income" | "expense";
  lastYear: number;
  budget: number | null;
  actual: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function budgetRows(input: {
  budget?: YearBudget | null;
  actual: AccountsResult | null;
  previous?: AccountsResult | null;
  /** Accounts added in the editor (no figures yet). */
  extra?: string[];
  chart?: ChartConfig;
}): BudgetRow[] {
  const rows = new Map<string, BudgetRow>();
  const row = (account: string) => {
    let r = rows.get(account);
    if (!r) {
      const info = accountInfo(account, input.chart);
      if (info.type !== "income" && info.type !== "expense") return null;
      r = { account, name: info.name, type: info.type, lastYear: 0, budget: null, actual: 0 };
      rows.set(account, r);
    }
    return r;
  };
  input.actual?.income.forEach((l) => {
    const r = l.account && row(l.account);
    if (r) r.actual = r2(r.actual + l.amount);
  });
  input.actual?.expenditure.forEach((l) => {
    const r = l.account && row(l.account);
    if (r) r.actual = r2(r.actual + l.amount);
  });
  input.previous?.income.forEach((l) => {
    const r = l.account && row(l.account);
    if (r) r.lastYear = r2(r.lastYear + l.amount);
  });
  input.previous?.expenditure.forEach((l) => {
    const r = l.account && row(l.account);
    if (r) r.lastYear = r2(r.lastYear + l.amount);
  });
  Object.entries(input.budget?.lines || {}).forEach(([key, amount]) => {
    const r = row(budgetAccount(key));
    if (r) r.budget = r2(Number(amount) || 0);
  });
  (input.extra || []).forEach((account) => row(account));
  return Array.from(rows.values()).sort(
    (a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "income" ? -1 : 1),
  );
}

/** Whole months of the year gone by `now` (0–12). */
export function monthsGone(yearStart: number, now: number): number {
  const a = new Date(yearStart);
  const b = new Date(now);
  const months = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
  return Math.max(0, Math.min(12, months));
}

/** Last year's figures, rounded up to the next ₹100 after the increase. */
export function fromLastYear(rows: BudgetRow[], increasePercent: number): Record<string, number> {
  const out: Record<string, number> = {};
  rows.forEach((r) => {
    if (!r.lastYear) return;
    // Round to paise first: 3000 × 1.1 is 3300.0000000000005 in floating point.
    const raised = r2(r.lastYear * (1 + (increasePercent || 0) / 100));
    out[r.account] = Math.ceil(raised / 100) * 100;
  });
  return out;
}
