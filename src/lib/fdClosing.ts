/**
 * A fixed deposit that ended and wasn't renewed: the bank paid it out with
 * its interest, in one amount.
 *
 * That amount is two things in the accounts: the deposit itself, which was
 * in the balance sheet already ("F.D. Closed"), and the interest, which is
 * this year's income ("F.D. Interest Received"). Entered as one amount under
 * either head, the income or the investments are wrong. Interest that
 * earlier years' accounts have added to the deposit is a part of the first:
 * it was income then.
 */
import {
  type ChartConfig,
  FD_HEADS,
  type FixedDeposit,
  type Journal,
  fdInterestBetween,
  fdValue,
  headAccount,
} from "@/lib/accounts";
import { formatDate } from "@/lib/dateFormat";
import { interestCounted } from "@/lib/fdInterest";
import { formatMoney } from "@/lib/format";
import { FD_INTEREST_HEAD } from "@/lib/transactionHeads";

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;

export interface ClosingForm {
  fd: FixedDeposit;
  /** null: not a date. */
  date: number | null;
  /** All the bank paid into the account: the deposit and its interest, less TDS. */
  received: number;
  /** Interest the books have added to this deposit already, in earlier years or by an adjustment. */
  counted: number;
  /** Tax the bank took off the interest. */
  tds: number;
  /** The money is entered already: only the register is to say that the deposit ended. */
  entered: boolean;
  money: { paymentMethod: string; bankId: string | null; paymentRef: string | null };
}

/** The two parts of what the bank paid. Less than nothing: it took interest back that it had paid out before. */
export function closingParts(f: Pick<ClosingForm, "fd" | "received" | "counted" | "tds">): { deposit: number; interest: number } {
  const deposit = round2(f.fd.principal + f.counted);
  return { deposit, interest: round2(f.received - deposit) };
}

/** What is wrong with the form, in words; "" when it can be saved. */
export function closingProblem(f: ClosingForm, { start, end, label }: { start: number; end: number; label: string }, now = Date.now()): string {
  if (f.date === null || f.date < start || f.date >= end) return `Enter the date the money came, within ${label}.`;
  if (f.date > now) return "That date is still to come. Enter the day the money came.";
  if (f.date <= f.fd.startDate) return `This F.D. was made on ${formatDate(f.fd.startDate)}: it can only end after that.`;
  if (f.entered) return "";
  if (!(f.received > 0)) return "Enter the amount the bank paid, as it is in the passbook.";
  if (f.counted < 0 || f.tds < 0) return "An amount can't be less than zero.";
  if (f.received < f.fd.principal / 2) {
    return `The F.D. was for ${formatMoney(f.fd.principal)}. Enter all the bank paid: the deposit and its interest together.`;
  }
  return "";
}

/** What the books had added to this deposit when the year began, by what each one's rate gives (interestCounted). */
export function interestInBooks(fd: FixedDeposit, held: FixedDeposit[], inBooks: number, yearStart: number): number {
  const known = new Map(held.map((f) => [f.id, fdInterestBetween(f, f.startDate, yearStart)]));
  return interestCounted(held, { date: yearStart, inBooks, known }).get(fd.id) || 0;
}

/**
 * What the deposit's rate gives by a day, when the interest typed is far more
 * than that (over one and a half times): perhaps it is another deposit, or a
 * wrong amount. null: nothing odd, or the rate isn't known. `counted`: the
 * part of it the books have already.
 */
export function farMoreThanRate(fd: FixedDeposit, date: number | null, interest: number, counted = 0): number | null {
  if (!fd.rate || date === null || date <= fd.startDate) return null;
  const until = Math.min(date, fd.maturityDate);
  const earned =
    fd.payout === "cumulative" ? fdValue(fd, until) - fd.principal : (fd.principal * fd.rate * (until - fd.startDate)) / (100 * 365 * 86400000);
  const left = Math.max(round2(earned - counted), 0);
  // A few rupees apart is no mistake.
  return interest > left * 1.5 && interest - left > Math.max(100, fd.principal / 500) ? left : null;
}

/** What to save: the two receipts, the tax, and the end of the deposit in the register. */
export function closingUpdates(
  f: ClosingForm,
  {
    societyId,
    yearId,
    userId,
    chart,
    newKey,
    byEmail,
    now = Date.now(),
  }: { societyId: string; yearId: string; userId: string; chart: ChartConfig; newKey: (path: string) => string; byEmail: string; now?: number },
): { updates: Record<string, unknown>; summary: string } {
  const updates: Record<string, unknown> = {
    [`societies/${societyId}/fds/${f.fd.id}/status`]: "closed",
    [`societies/${societyId}/fds/${f.fd.id}/closedOn`]: f.date,
  };
  const which = [f.fd.bank, f.fd.number].filter(Boolean).join(" ");
  const ended = `F.D. ${which} ended on ${formatDate(f.date as number)}`;
  if (f.entered) return { updates, summary: ended };

  const { deposit, interest } = closingParts(f);
  /** What is entered here, so that “Open again” can take it out. */
  const entries: string[] = [];
  const adjustments: string[] = [];
  const receipt = (incomeType: string, amount: number, reason: string, i: number) => {
    const id = newKey("transactions");
    entries.push(id);
    updates[`transactions/${id}`] = {
      date: f.date,
      receiptNumber: "",
      memberName: incomeType,
      memberId: "",
      incomeType,
      type: amount < 0 ? "debit" : "credit",
      ...f.money,
      chequeNumber: "",
      amount: Math.abs(amount),
      reason,
      transactionType: "income",
      endedFdId: f.fd.id,
      societyId,
      yearId,
      userId,
      createdAt: now + i,
    };
  };
  receipt(FD_HEADS.closed, deposit, `F.D. ${which}`.trim(), 0);
  if (interest) receipt(FD_INTEREST_HEAD, interest, interest > 0 ? `F.D. ${which}`.trim() : `Taken back by the bank: F.D. ${which} ended early`, 1);

  const journals = `financialYears/${yearId}/journals`;
  const income = headAccount(chart, "income", FD_INTEREST_HEAD, []);
  const adjust = (record: Pick<Journal, "narration" | "preset" | "lines" | "fdId">) => {
    const id = newKey(journals);
    adjustments.push(id);
    updates[`${journals}/${id}`] = { ...record, date: f.date, reverseNextYear: false, createdAt: now, byEmail };
  };
  if (f.tds > 0) {
    adjust({
      narration: `TDS deducted by the bank on the interest of F.D. ${which}`,
      preset: "tds-bank",
      fdId: f.fd.id,
      lines: [
        { account: "tdsReceivable", debit: f.tds, credit: 0 },
        { account: income, debit: 0, credit: f.tds },
      ],
    });
  }
  // The interest of a deposit held for a fund is the fund's.
  const fund = f.fd.fundId && chart.funds?.[f.fd.fundId] ? `fund:${f.fd.fundId}` : "";
  const earned = round2(interest + f.tds);
  if (fund && fund !== income && earned) {
    const name = chart.funds?.[f.fd.fundId as string]?.name;
    const [from, to] = earned > 0 ? [income, fund] : [fund, income];
    adjust({
      narration: earned > 0 ? `Interest of F.D. ${which} added to ${name}` : `Interest of F.D. ${which} the bank took back, out of ${name}`,
      preset: "free",
      lines: [
        { account: from, debit: Math.abs(earned), credit: 0 },
        { account: to, debit: 0, credit: Math.abs(earned) },
      ],
    });
  }
  updates[`societies/${societyId}/fds/${f.fd.id}/closedWith`] = { yearId, entries, journals: adjustments, counted: f.counted };
  return { updates, summary: `${ended}: ${formatMoney(f.received)} received, of it interest ${formatMoney(interest)}` };
}
