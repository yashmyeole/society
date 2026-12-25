/**
 * A cheque of an earlier year that the bank returns in this one. That year
 * was closed with the receipt in it and stays so: the return is an entry of
 * this year, on the day the bank gave the cheque back, under the same member
 * and head, and the bank's charges are an expense of this year.
 *
 * What the cheque had paid of the member's dues is owed again (duesAgain), and
 * what had gone against dues kept in one amount goes back to it (duesOf). A
 * fee that wasn't billed was no dues: it only comes off its own head.
 */
import { type AccountsResult, type ChartConfig, chartOfYear } from "@/lib/accounts";
import { type BankEntry, returnedReceipts } from "@/lib/brs";
import { type StoredEntry, onSameCheque } from "@/lib/entries";
import { DUES_INCOME_TYPES, type DuesMember } from "@/lib/memberDues";
import { isDuesInOneAmount } from "@/lib/previousDues";
import { PREVIOUS_DUES_HEAD } from "@/lib/transactionHeads";
import type { YearData, YearTransaction } from "@/lib/useYearData";
import { accountsOfYear, statementsOfYear } from "@/lib/yearBooks";

export interface OldCheque extends StoredEntry {
  amount: number;
  transactionType: "income" | "expense";
  yearId?: string;
  clearedOn?: number | null;
  duesOf?: string | null;
}

/** Cheques received in an earlier year (their entries, and those of the years after it) that can still come back. */
export function chequesToReturn<T extends OldCheque>(entries: T[]): T[] {
  const back = new Set(returnedReceipts(entries as BankEntry[]).values());
  return entries.filter(
    (t) =>
      t.transactionType === "income" &&
      t.type !== "debit" &&
      t.paymentMethod === "cheque" &&
      t.incomeType !== "Contra" &&
      !t.bounced &&
      !t.cancelled &&
      !back.has(t.id),
  );
}

/** The other receipts the same cheque paid for. */
export const alsoOnCheque = <T extends OldCheque>(t: T, cheques: T[]): T[] => onSameCheque(t, cheques);

/** What a cheque had cleared, by the books of the year it was received in. */
export interface Cleared {
  /** Of its amount, what the member owes again. */
  dues: number;
  /** The one amount for all members that it goes back to. */
  duesOf?: { account: string; name: string };
}

export function clearedBy(t: OldCheque, books: AccountsResult | null): Cleared {
  const amount = Number(t.amount) || 0;
  if (!t.incomeType || DUES_INCOME_TYPES.includes(t.incomeType)) return { dues: amount };
  const lines = books?.postings.find((p) => p.source === "entry" && p.ref === t.id)?.lines || [];
  const lump = lines.map((l) => books?.balances.get(l.account)?.info).find((info) => info && isDuesInOneAmount(info));
  if (lump) return { dues: 0, duesOf: { account: lump.id, name: lump.name } };
  // Last year's dues that its balance sheet didn't have: the member owes them all the same.
  const wasIncome = lines.some((l) => l.account === `inc:${PREVIOUS_DUES_HEAD}`) || !books;
  if (t.incomeType === PREVIOUS_DUES_HEAD && wasIncome) return { dues: t.memberId ? amount : 0 };
  return { dues: Math.min(Math.max(lines.reduce((s, l) => (l.account === "members" ? s - l.amount : s), 0), 0), amount) };
}

/** clearedBy for the cheques of earlier years, the latest first; a year's books are worked out when one of its cheques is asked for. */
export function chequesCleared(
  years: Array<{ year: YearData; entries: YearTransaction[] }>,
  /** `legacyOpening`: of the latest of these years. */
  { members, chart, legacyOpening, now }: { members: DuesMember[]; chart: ChartConfig; legacyOpening: Record<string, number>; now: number },
): (t: OldCheque) => Cleared {
  const books = new Map<string, AccountsResult | null>();
  return (t) => {
    const last = years.find((y) => y.year.id === t.yearId);
    if (last && !books.has(last.year.id)) {
      const statements = statementsOfYear(last.year, members, last.entries, last === years[0] ? legacyOpening : {});
      books.set(last.year.id, accountsOfYear(last.year, last.entries, statements, chartOfYear(last.year, chart), now));
    }
    return clearedBy(t, books.get(last?.year.id || "") || null);
  };
}

/** "₹500.00 is due again from the member." – what happens to the money besides the bank; "" when nobody owes it. */
export function owedAgainText(cleared: Cleared[], money: (n: number) => string): string {
  const dues = Math.round(cleared.reduce((s, c) => s + c.dues, 0) * 100) / 100;
  const lumps = Array.from(new Set(cleared.flatMap((c) => (c.duesOf ? [`“${c.duesOf.name}”`] : []))));
  return [
    dues > 0 ? `${money(dues)} is due again from the member.` : "",
    lumps.length ? `It goes back to ${lumps.join(" and ")}, which the balance sheet has as one amount.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** The entries of this year for cheques returned on `date`: one for each receipt, and the bank's charges. */
export function returnEntries({
  receipts,
  clearedOf,
  date,
  charges,
  owner,
  now,
  newId,
}: {
  receipts: OldCheque[];
  /** What each receipt had cleared (clearedBy). */
  clearedOf?: (t: OldCheque) => Cleared;
  date: number;
  charges: number;
  owner: { societyId: string; yearId: string; userId: string };
  now: number;
  newId: () => string;
}): Record<string, Record<string, unknown>> {
  const [first] = receipts;
  const note = `Cheque${first.chequeNumber ? ` ${first.chequeNumber}` : ""} returned unpaid`;
  const group = receipts.length > 1 ? newId() : null;
  // Kept on the return: the receipt itself is in a year that is closed.
  const chargesId = charges > 0 ? newId() : null;
  const out: Record<string, Record<string, unknown>> = {};
  receipts.forEach((t) => {
    const cleared = clearedOf?.(t);
    const duesOf = cleared ? cleared.duesOf?.account : t.duesOf;
    out[newId()] = {
      date,
      receiptNumber: t.receiptNumber || "",
      memberName: t.memberName || "",
      memberId: t.memberId || "",
      incomeType: t.incomeType || "",
      ...(duesOf ? { duesOf } : {}),
      ...(cleared ? { duesAgain: cleared.dues } : {}),
      type: "debit",
      paymentMethod: "cheque",
      bankId: t.bankId || null,
      chequeNumber: t.chequeNumber || "",
      amount: t.amount,
      transactionType: "income",
      reason: note,
      bounceOf: t.id,
      ...(group ? { bounceGroup: group } : {}),
      ...(chargesId ? { returnChargesId: chargesId } : {}),
      ...owner,
      createdAt: now,
    };
  });
  if (chargesId) {
    out[chargesId] = {
      date,
      expenseType: "Bank Charges",
      reason: `${note} – ${first.memberName || ""}`,
      amount: charges,
      paymentMethod: "bank",
      bankId: first.bankId || null,
      chequeNumber: "",
      transactionType: "expense",
      type: "debit",
      memberName: "Bank Charges",
      memberId: "",
      ...owner,
      createdAt: now,
    };
  }
  return out;
}
