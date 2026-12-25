import { MAIN_BANK } from "@/lib/banks";
import { formatMoney } from "@/lib/format";

/** The parts of an entry the shared helpers need. */
export interface EntryLike {
  transactionType?: "income" | "expense";
  type?: "debit" | "credit";
  amount?: number;
  receiptNumber?: string;
  memberName?: string;
  incomeType?: string;
  expenseType?: string;
  reason?: string;
  /** Who an expense was paid to. */
  payee?: string | null;
  cancelled?: { at: number; reason?: string; by?: string } | null;
}

/**
 * Who was paid and what for, in one line. The notes alone when they name the
 * payee already, as they do in entries from before "Paid to" could be typed.
 */
export function paidFor(t: Pick<EntryLike, "payee" | "reason">): string {
  const payee = (t.payee || "").trim();
  const notes = (t.reason || "").trim();
  if (!payee || notes.toLowerCase().includes(payee.toLowerCase())) return notes;
  return notes ? `${payee}, ${notes}` : payee;
}

/** One line for the activity log, e.g. "Receipt 12 ₹500.00 – Asha Demo". */
export function describeEntry(t: EntryLike): string {
  const amount = formatMoney(Number(t.amount) || 0);
  if (t.transactionType === "expense") {
    return `Expense ${amount} – ${t.expenseType || "Expense"}${paidFor(t) ? ` (${paidFor(t)})` : ""}`;
  }
  const what = t.type === "debit" ? "Reversal" : "Receipt";
  return `${what}${t.receiptNumber ? ` ${t.receiptNumber}` : ""} ${amount} – ${t.memberName || t.incomeType || "Income"}${
    t.incomeType && t.memberName !== t.incomeType ? ` (${t.incomeType})` : ""
  }`;
}

/** Cancelled receipts keep their number but count for nothing. */
export const isCancelled = (t: EntryLike) => !!t.cancelled;

/** Entries that count in balances, dues and reports. */
export function activeEntries<T extends EntryLike>(list: T[]): T[] {
  return list.filter((t) => !t.cancelled);
}

const isContra = (t: EntryLike) => (t.transactionType === "expense" ? t.expenseType : t.incomeType) === "Contra";

/** Money that moved from cash to the bank, from the bank to cash, or between two bank accounts: where it came in. */
export function otherSideOf(
  out: { date: number; amount: number; paymentMethod: string; chequeNumber?: string; paymentRef?: string | null; reason?: string },
  /** "cash", or the bank account. */
  into: string,
) {
  const cash = into === "cash";
  return {
    date: out.date,
    receiptNumber: "",
    incomeType: "Contra",
    memberId: "",
    memberName: "Contra",
    type: "credit",
    transactionType: "income",
    reason: out.reason || "",
    amount: out.amount,
    // Cash paid in reaches the bank the same day; a cheque when it clears.
    paymentMethod: cash ? "cash" : out.paymentMethod === "cash" ? "bank" : out.paymentMethod,
    bankId: cash || into === MAIN_BANK ? null : into,
    chequeNumber: !cash && out.paymentMethod === "cheque" ? out.chequeNumber || "" : "",
    ...(!cash && out.paymentRef ? { paymentRef: out.paymentRef } : {}),
  };
}

/**
 * The entry on the other side of a transfer, saved together with this one.
 * Only as long as both still are that transfer: one that was corrected into
 * a salary is an entry of its own.
 */
export function linkedSide<T extends EntryLike & { id: string; contraWith?: string | null }>(entry: T | undefined, list: T[]): T | undefined {
  if (!entry?.contraWith || !isContra(entry)) return undefined;
  return list.find((t) => t.id === entry.contraWith && t.contraWith === entry.id && isContra(t));
}

/** A transfer's entry where the money left: an expense, or a receipt that was taken back. */
export const movedOut = (t: EntryLike) => (t.transactionType === "expense" ? t.type !== "credit" : t.type === "debit");

/**
 * Transfers with only one side entered. Two entries belong together when they
 * were saved together, else when they have the same amount, the nearest dates first.
 */
export function withoutOtherSide<T extends EntryLike & { id?: string; date: number; contraWith?: string | null }>(list: T[]): T[] {
  const transfers = activeEntries(list).filter((t) => isContra(t) && Number(t.amount));
  const ids = new Set(transfers.map((t) => t.id));
  const open = transfers.filter((t) => !(t.contraWith && ids.has(t.contraWith)));
  const cents = (t: T) => Math.round(Number(t.amount) * 100);
  const pairs = open
    .filter(movedOut)
    .flatMap((out) => open.filter((t) => !movedOut(t) && cents(t) === cents(out)).map((into) => ({ out, into, days: Math.abs(into.date - out.date) })))
    .sort((a, b) => a.days - b.days);
  const paired = new Set<T>();
  pairs.forEach(({ out, into }) => {
    if (!paired.has(out) && !paired.has(into)) paired.add(out).add(into);
  });
  return open.filter((t) => !paired.has(t)).sort((a, b) => a.date - b.date);
}

/**
 * Money that came in and went out. What only moved between cash and bank
 * (contra) is neither, and a receipt that was taken back is taken off.
 */
export function moneyInAndOut(list: EntryLike[]): { received: number; paid: number } {
  let received = 0;
  let paid = 0;
  activeEntries(list).forEach((t) => {
    if (isContra(t)) return;
    const amount = Number(t.amount) || 0;
    if (t.transactionType === "expense") paid += amount;
    else received += t.type === "debit" ? -amount : amount;
  });
  return { received: Math.round(received * 100) / 100, paid: Math.round(paid * 100) / 100 };
}

/** What the checks below compare. */
export interface StoredEntry extends EntryLike {
  id: string;
  date: number;
  memberId?: string;
  paymentMethod?: string;
  bankId?: string | null;
  chequeNumber?: string;
  bounced?: unknown;
  bounceOf?: string | null;
  /** Contra: the entry of the other side, when both were saved together. */
  contraWith?: string | null;
  fdId?: string | null;
  /** The same for all receipts taken back with one returned cheque. */
  bounceGroup?: string | null;
}

/** A payment or receipt that made another record with it (the other side of a transfer, a deposit) is deleted with that. */
const isAlone = (t: Pick<StoredEntry, "contraWith" | "fdId">) => !t.contraWith && !t.fdId;
/** A numbered receipt is cancelled (not deleted) so the series stays whole. */
export const isNumberedReceipt = (t: Omit<StoredEntry, "id" | "date">) =>
  t.transactionType === "income" && t.type !== "debit" && !!t.receiptNumber?.trim() && isAlone(t);
/** A payment with a voucher number is cancelled, not deleted, so that the numbers have no gap. */
export const isNumberedVoucher = (t: Omit<StoredEntry, "id" | "date">) =>
  t.transactionType === "expense" && !!t.receiptNumber?.trim() && isAlone(t);

const plain = (s?: string | null) => (s || "").trim().replace(/\s+/g, " ").toLowerCase();
const chequeOf = (t: StoredEntry) => (t.paymentMethod === "cheque" ? plain(t.chequeNumber).replace(/^0+/, "") : "");
const samePerson = (a: StoredEntry, b: StoredEntry) =>
  a.memberId || b.memberId ? a.memberId === b.memberId : plain(a.memberName) === plain(b.memberName) && plain(a.payee) === plain(b.payee);

/** The other receipts the same cheque paid for: when it comes back, none of them is paid. */
export function onSameCheque<T extends StoredEntry>(t: T, list: T[]): T[] {
  const cheque = chequeOf(t);
  if (!cheque || t.transactionType !== "income") return [];
  return activeEntries(list).filter(
    (x) =>
      x.id !== t.id &&
      x.transactionType === "income" &&
      x.type !== "debit" &&
      !x.bounced &&
      chequeOf(x) === cheque &&
      (x.bankId || "") === (t.bankId || "") &&
      samePerson(x, t),
  );
}

/** The other reversals made when that cheque came back; they are undone together. */
export function returnedTogether<T extends StoredEntry>(reversal: T, list: T[]): T[] {
  if (!reversal.bounceGroup) return [];
  return list.filter((x) => x.id !== reversal.id && x.bounceGroup === reversal.bounceGroup);
}

/** An entry exactly like this one that is in the books already: perhaps it is being entered twice. */
export function enteredBefore<T extends StoredEntry>(t: Omit<StoredEntry, "id">, list: T[]): T | undefined {
  return activeEntries(list).find(
    (x) =>
      x.transactionType === t.transactionType &&
      x.type === t.type &&
      x.date === t.date &&
      Math.abs((Number(x.amount) || 0) - (Number(t.amount) || 0)) < 0.005 &&
      (t.transactionType === "expense" ? plain(x.expenseType) === plain(t.expenseType) : plain(x.incomeType) === plain(t.incomeType)) &&
      samePerson(x, { ...t, id: "" }),
  );
}
