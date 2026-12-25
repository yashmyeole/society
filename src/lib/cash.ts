/**
 * How an entry moves the society's cash and bank balances. Used by the
 * Cashbook, the Overview and the reports so they always agree.
 *
 * - income received (credit) adds,
 * - an income entry of type "debit" reverses a receipt (e.g. a bounced
 *   cheque) and takes the money off again,
 * - expenses take money off.
 * Bank = bank transfer, cheque and UPI; everything else is cash.
 */

export interface CashEntry {
  amount: number;
  transactionType: "income" | "expense";
  type?: "debit" | "credit";
  paymentMethod?: string;
  /** Bank account of a bank entry (see banks.ts). */
  bankId?: string | null;
}

export const isBankMethod = (method?: string) =>
  method === "bank" || method === "cheque" || method === "upi";

/** + money in, - money out. */
export function cashEffect(t: CashEntry): number {
  const amount = Number(t.amount) || 0;
  if (t.transactionType === "income") return t.type === "debit" ? -amount : amount;
  return -amount;
}

/** Notes and coins, for counting the cash in hand. */
export const NOTES = [500, 200, 100, 50, 20, 10];
export const COINS = [20, 10, 5, 2, 1];

/** Total of a count: how many of each, as typed ("" for none). Keys: "note-500", "coin-5". */
export function countedCash(count: Record<string, string>): number {
  return Object.entries(count).reduce((sum, [key, typed]) => sum + (Number(key.split("-")[1]) || 0) * Math.max(Math.floor(Number(typed) || 0), 0), 0);
}

export function cashBalances(
  entries: CashEntry[],
  opening: { bank?: number; cash?: number } = {},
): { bank: number; cash: number } {
  let bank = Number(opening.bank) || 0;
  let cash = Number(opening.cash) || 0;
  entries.forEach((t) => {
    const delta = cashEffect(t);
    if (isBankMethod(t.paymentMethod)) bank += delta;
    else cash += delta;
  });
  return { bank: Math.round(bank * 100) / 100, cash: Math.round(cash * 100) / 100 };
}
