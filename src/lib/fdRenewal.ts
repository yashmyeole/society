/**
 * Renewing a fixed deposit with its interest.
 *
 * When a deposit matures and the bank makes a new one of the whole amount,
 * the interest is earned though no money comes into the cash or the bank
 * account. So it is no receipt: it is entered as an adjustment on the day of
 * the renewal, Dr the fixed deposits, Cr "F.D. Interest on Renewal" (or the
 * fund the deposit is held for). Income & Expenditure and the balance sheet
 * have it; the cash book, the bank book and Receipt & Payment don't.
 * In the register the old deposit is closed and the new one takes its place.
 *
 * Interest the bank does pay out is an ordinary receipt, FD_INTEREST_HEAD.
 */
import { type ChartConfig, type FixedDeposit, type Journal, headAccount } from "@/lib/accounts";
import { formatDate } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";
import { FD_RENEWAL_HEAD } from "@/lib/transactionHeads";

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;

/** The preset of its adjustment. */
export const FD_RENEWAL_PRESET = "fd-renewal";

export interface RenewalForm {
  /** The deposit in the register; null: it isn't there. */
  fd: FixedDeposit | null;
  /** null: not a date. */
  date: number | null;
  /** What the bank added to the deposit: this year's income. */
  interest: number;
  /** The new deposit (only for one of the register). */
  amount: number;
  number: string;
  rate: number;
  maturityDate: number | null;
}

/** What is wrong with the form, in words; "" when it can be saved. */
export function renewalProblem(f: RenewalForm, { start, end, label }: { start: number; end: number; label: string }): string {
  if (f.date === null || f.date < start || f.date >= end) return `Enter the date of the renewal, within ${label}.`;
  if (!f.fd) return f.interest > 0 ? "" : "Enter the interest that was added to the F.D.";
  if (f.date <= f.fd.startDate) return `This F.D. was made on ${formatDate(f.fd.startDate)}: it can only be renewed after that.`;
  if (!(f.amount > 0)) return "Enter the amount of the new F.D.";
  if (f.amount < f.fd.principal - 0.004) {
    return "The new F.D. is smaller than the old one, so part of the money came back. Press “Closed” on the old F.D., enter the money in “Add income” under “F.D. Closed”, and add the new F.D.";
  }
  if (f.interest < 0) return "The interest can't be less than zero.";
  if (f.interest > round2(f.amount - f.fd.principal) + 0.004) {
    return `Only ${formatMoney(f.amount - f.fd.principal)} was added to the F.D. Interest paid into the bank account or in cash goes in “Add income” under “F.D. Interest Received”.`;
  }
  if (!(f.rate >= 0)) return "Enter the interest rate of the new F.D.";
  if (f.maturityDate === null || f.maturityDate <= f.date) return "Enter the new maturity date: it is after the date of the renewal.";
  return "";
}

/** What to save: the interest as an adjustment, and the register's two deposits. */
export function renewalUpdates(
  f: RenewalForm,
  {
    societyId,
    yearId,
    chart,
    newKey,
    byEmail,
    now = Date.now(),
  }: { societyId: string; yearId: string; chart: ChartConfig; newKey: (path: string) => string; byEmail: string; now?: number },
): { updates: Record<string, unknown>; summary: string } {
  const updates: Record<string, unknown> = {};
  const date = f.date as number;
  const interest = round2(f.interest);
  const which = f.fd ? ` ${[f.fd.bank, f.fd.number].filter(Boolean).join(" ")}` : "";
  if (interest > 0) {
    const fund = f.fd?.fundId && chart.funds?.[f.fd.fundId] ? `fund:${f.fd.fundId}` : null;
    const journal: Omit<Journal, "id"> = {
      date,
      narration: `Interest added to the F.D.${which} on renewal`,
      preset: FD_RENEWAL_PRESET,
      reverseNextYear: false,
      lines: [
        { account: "investments", debit: interest, credit: 0 },
        { account: fund || headAccount(chart, "income", FD_RENEWAL_HEAD, []), debit: 0, credit: interest },
      ],
      createdAt: now,
      byEmail,
    };
    const path = `financialYears/${yearId}/journals`;
    updates[`${path}/${newKey(path)}`] = journal;
  }
  if (f.fd) {
    const path = `societies/${societyId}/fds`;
    const id = newKey(path);
    updates[`${path}/${f.fd.id}/status`] = "closed";
    updates[`${path}/${f.fd.id}/closedOn`] = date;
    updates[`${path}/${id}`] = {
      bank: f.fd.bank,
      number: f.number.trim(),
      principal: round2(f.amount),
      rate: f.rate,
      startDate: date,
      maturityDate: f.maturityDate,
      payout: f.fd.payout,
      fundId: f.fd.fundId || null,
      note: f.fd.note || "",
      status: "active",
      closedOn: null,
    };
  }
  return {
    updates,
    summary: `F.D.${which} renewed on ${formatDate(date)}${f.fd ? ` for ${formatMoney(f.amount)}` : ""}: interest added ${formatMoney(interest)}`,
  };
}
