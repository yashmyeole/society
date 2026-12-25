/**
 * A fixed deposit typed from its receipt: beside last year's balance sheet
 * (lastYearSheet.ts), or with the entry of the money put into it. It is kept
 * in the F.D. register, societies/{id}/fds, from where the balance sheet
 * takes its receipt number and dates.
 */
import type { FixedDeposit } from "@/lib/accounts";
import { parseDDMMYYYY } from "@/lib/dateFormat";

/** Dates as dd/mm/yyyy. */
export interface NewDeposit {
  number: string;
  bank: string;
  start: string;
  maturity: string;
  amount: number;
  /** % a year; not known: 0. Only for working out the interest that builds up. */
  rate?: number;
  /** Where its interest goes; "": asked and not chosen yet; missing: not asked. */
  payout?: "" | FixedDeposit["payout"];
  /** The fund it is held for. */
  fundId?: string | null;
}

/** Above this a rate is most likely a slip (725 for 7.25). */
const HIGH_RATE = 15;
/** A question about a rate no bank gives; "" when it is usual. */
export const highRateQuestion = (rate: number): string =>
  rate > HIGH_RATE ? `${rate}% a year is far more than banks pay on an F.D. Is it right? (7.25 is typed as 7.25, not 725.)` : "";

/** Nothing of the receipt was typed. */
export const isBlankDeposit = (d: NewDeposit): boolean => !d.amount && !d.number.trim() && !d.bank.trim() && !d.start && !d.maturity;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** What is wrong with it, in words; "" when it can be saved. `taken`: receipt numbers the register has. */
export function newDepositProblem(d: NewDeposit, taken: string[]): string {
  const number = d.number.trim();
  const name = number ? `Receipt no. ${number}` : "The F.D. receipt";
  const start = parseDDMMYYYY(d.start);
  const maturity = parseDDMMYYYY(d.maturity);
  if (!number && !d.bank.trim()) return `${name}: write its number, or the bank.`;
  if (start === null || maturity === null) return `${name}: choose both dates, from the receipt.`;
  if (maturity <= start) return `${name}: the second date must be after the first.`;
  if (!(d.amount > 0)) return `${name}: enter its amount.`;
  if (d.rate !== undefined && !(d.rate >= 0 && d.rate <= 100)) return `${name}: enter the interest as a percentage a year.`;
  if (d.payout === "") return `${name}: choose whether its interest is added to the F.D. or paid into the bank.`;
  if (number && taken.some((n) => same(n || "", number))) return `${name} is already in the F.D. register.`;
  return "";
}

/** As the register keeps it. */
export const newDepositRecord = (d: NewDeposit): Omit<FixedDeposit, "id"> => ({
  bank: d.bank.trim(),
  number: d.number.trim(),
  principal: Math.round(d.amount * 100) / 100,
  rate: d.rate || 0,
  startDate: parseDDMMYYYY(d.start) as number,
  maturityDate: parseDDMMYYYY(d.maturity) as number,
  payout: d.payout || "cumulative",
  fundId: d.fundId || null,
  note: "",
  status: "active",
  closedOn: null,
});
