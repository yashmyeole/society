/**
 * The society's bank accounts.
 *
 * A society has one bank account until another is added on the Cash & bank
 * page. That first account ("main") owns every bank entry that doesn't name
 * an account, and its opening balance is the year's bankOpeningBalance. So
 * nothing recorded before the second account was added has to change, and
 * with one account everything looks and adds up as it always did.
 *
 *   societies/{id}/accounts/banks/{bankId}     name, account number
 *   transactions/{id}/bankId                   account of a cheque, UPI or transfer
 *   financialYears/{id}/bankOpenings/{bankId}  opening balance (main: bankOpeningBalance)
 *   financialYears/{id}/brsBanks/{bankId}      statement balances (main: brs)
 */
import { type CashEntry, cashEffect, isBankMethod } from "@/lib/cash";

/** The account the society had before it added others. */
export const MAIN_BANK = "main";

/** societies/{id}/accounts/banks/{bankId} */
export interface BankAccountDef {
  name: string;
  number?: string | null;
  createdAt?: number;
}

export interface BankAccount {
  id: string;
  name: string;
  /** Account number, or "". */
  number: string;
}

type BankSetup = { banks?: Record<string, BankAccountDef> } | null | undefined;

/** The part of a financial year that holds its bank balances. */
export interface BankYear {
  bankOpeningBalance?: number;
  bankOpenings?: Record<string, number> | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Every account, the main one first, then in the order they were added. One account is just "Bank". */
export function bankAccounts(setup: BankSetup): BankAccount[] {
  const banks = setup?.banks || {};
  const others = Object.entries(banks)
    .filter(([id]) => id !== MAIN_BANK)
    .sort(([, a], [, b]) => (a.createdAt || 0) - (b.createdAt || 0))
    .map(([id, b]) => ({ id, name: b.name, number: b.number || "" }));
  const main = others.length ? banks[MAIN_BANK] : undefined;
  return [{ id: MAIN_BANK, name: main?.name || "Bank", number: main?.number || "" }, ...others];
}

/** The account an entry went through; null for cash. */
export const bankIdOf = (t: { paymentMethod?: string; bankId?: string | null }): string | null =>
  isBankMethod(t.paymentMethod) ? t.bankId || MAIN_BANK : null;

/** Opening balances of a year (account id → amount): the main account's, and the others that aren't zero. */
export function bankOpenings(year: BankYear | null | undefined): Record<string, number> {
  const out: Record<string, number> = { [MAIN_BANK]: Number(year?.bankOpeningBalance) || 0 };
  Object.entries(year?.bankOpenings || {}).forEach(([id, amount]) => {
    if (Number(amount)) out[id] = Number(amount);
  });
  return out;
}

/** Balance of every account after `entries` (cash entries are skipped). */
export function bankBalances(entries: CashEntry[], openings: Record<string, number> = {}): Record<string, number> {
  const out: Record<string, number> = { [MAIN_BANK]: 0, ...openings };
  entries.forEach((t) => {
    const id = bankIdOf(t);
    if (id) out[id] = (out[id] || 0) + cashEffect(t);
  });
  Object.keys(out).forEach((id) => (out[id] = round2(out[id])));
  return out;
}

/** All accounts together. */
export const bankTotal = (balances: Record<string, number>) =>
  round2(Object.values(balances).reduce((sum, amount) => sum + amount, 0));

/**
 * The accounts a year's books are shown by: the society's, and any it has
 * since removed that the year still uses, so the accounts always add up to
 * the whole bank balance.
 */
export function bankAccountsOf(
  setup: BankSetup,
  entries: CashEntry[],
  ...balances: Array<Record<string, number> | null | undefined>
): BankAccount[] {
  const list = bankAccounts(setup);
  const known = new Set(list.map((b) => b.id));
  const add = (id: string | null) => {
    if (!id || known.has(id)) return;
    known.add(id);
    list.push({ id, name: REMOVED_BANK, number: "" });
  };
  balances.forEach((b) => Object.entries(b || {}).forEach(([id, amount]) => amount && add(id)));
  entries.forEach((t) => add(bankIdOf(t)));
  return list;
}

export const REMOVED_BANK = "Bank account (removed)";

/** Whether a year's books have anything under an account (then it can't be removed). */
export function usesBank(
  bankId: string,
  year: BankYear & {
    brsBanks?: Record<string, unknown> | null;
    brsOpening?: Record<string, { bankId?: string | null }> | null;
  },
  entries: Array<{ paymentMethod?: string; bankId?: string | null }>,
): boolean {
  return (
    !!Number(year.bankOpenings?.[bankId]) ||
    !!year.brsBanks?.[bankId] ||
    Object.values(year.brsOpening || {}).some((o) => o.bankId === bankId) ||
    entries.some((t) => bankIdOf(t) === bankId)
  );
}

/**
 * The opening balances last year's books call for (account id → amount):
 * each account's closing. An account last year's books didn't have is left
 * out, as there is nothing to compare it with. So is every account when last
 * year had one and this year's openings share its closing between several.
 */
export function openingsFromLastYear(
  openings: Record<string, number>,
  lastClosings: Record<string, number>,
): Record<string, number> {
  const shared =
    Object.keys(lastClosings).length === 1 &&
    Object.keys(openings).length > 1 &&
    bankTotal(openings) === bankTotal(lastClosings);
  return shared ? {} : lastClosings;
}

// ---- where things are kept -------------------------------------------------

export const bankOpeningPath = (yearId: string, bankId: string) =>
  bankId === MAIN_BANK
    ? `financialYears/${yearId}/bankOpeningBalance`
    : `financialYears/${yearId}/bankOpenings/${bankId}`;

/** Month-end balances of the bank's own statement (see brs.ts). */
export const bankStatementsPath = (yearId: string, bankId: string) =>
  bankId === MAIN_BANK ? `financialYears/${yearId}/brs` : `financialYears/${yearId}/brsBanks/${bankId}`;

/** What is stored there: "2026-03" → balance. */
export const bankStatementsOf = <T>(
  year: { brs?: Record<string, T>; brsBanks?: Record<string, Record<string, T>> } | null | undefined,
  bankId: string,
): Record<string, T> | undefined => (bankId === MAIN_BANK ? year?.brs : year?.brsBanks?.[bankId]);

/** Its account in the final accounts (see accounts.ts). */
export const bankLedger = (bankId: string) => (bankId === MAIN_BANK ? "bank" : `bank:${bankId}`);

export const isBankLedger = (account: string) => account === "bank" || account.startsWith("bank:");
