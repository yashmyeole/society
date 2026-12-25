/**
 * The receipt as a message (WhatsApp, SMS or e-mail), used by the receipt
 * page and by "E-mail the receipt" when income from a member is recorded.
 */
import { formatDate } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";
import { monthYear } from "@/lib/memberDues";

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: "Cash",
  cheque: "Cheque",
  upi: "UPI",
  bank: "Bank transfer",
};

export interface ReceiptMessageInput {
  societyName?: string;
  /** Who signs: the society's signatory, else "Treasurer". */
  signatory?: string;
  receiptNumber?: string;
  from: string;
  /** "A - 101" */
  location?: string;
  amount: number;
  date: number;
  paymentMethod?: string;
  chequeNumber?: string;
  /** A cheque's bank and date. */
  drawnOn?: string | null;
  /** Reference number of a UPI payment or bank transfer. */
  paymentRef?: string | null;
  /** "Member Contribution A/C – May rent" */
  towards?: string;
  /** The member's balance after this payment, when known (negative: advance). */
  balance?: number;
  /** Every month up to this one is paid; the balance is for later months (StatementRow.paidUpTo). */
  paidUpTo?: number;
}

/** "Paid up to Apr 2026. ₹2,200.00 is left for the months to come." */
export const paidUpToText = (balance: number, paidUpTo: number) =>
  `Paid up to ${monthYear(new Date(paidUpTo))}. ${formatMoney(balance)} is left for the months to come.`;

export const receiptSubject = (societyName?: string, receiptNumber?: string) =>
  `${societyName || "Society"} – Receipt no. ${receiptNumber || "—"}`;

export function receiptMessage(r: ReceiptMessageInput): string {
  const method = PAYMENT_METHOD_LABELS[r.paymentMethod || ""] || r.paymentMethod || "—";
  const isCheque = r.paymentMethod === "cheque";
  const balance = r.balance;
  return [
    `*${r.societyName || "Society"}* – Receipt no. ${r.receiptNumber || "—"}`,
    `Received with thanks from ${r.from}${r.location ? ` (${r.location})` : ""} ${formatMoney(r.amount)} on ${formatDate(r.date)} by ${method}${
      isCheque ? `${r.chequeNumber ? ` no. ${r.chequeNumber}` : ""}${r.drawnOn ? ` (${r.drawnOn})` : ""}` : r.paymentRef ? ` (ref. no. ${r.paymentRef})` : ""
    } towards ${r.towards || "Contribution"}.`,
    isCheque ? "Cheque subject to realisation." : "",
    balance !== undefined
      ? balance > 0.004 && r.paidUpTo !== undefined
        ? paidUpToText(balance, r.paidUpTo)
        : balance > 0.004
          ? `Balance due after this payment: ${formatMoney(balance)}.`
          : balance < -0.004
            ? `Advance with the society: ${formatMoney(-balance)}.`
            : "No dues after this payment. Thank you!"
      : "",
    `– ${r.signatory || "Treasurer"}`,
  ]
    .filter(Boolean)
    .join("\n");
}
