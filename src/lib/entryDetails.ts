/**
 * What an entry says besides its head and amount: who was paid, the bill,
 * the number of a UPI payment or transfer, notes. An auditor finds a payment's
 * bill and bank line by these, and the payment voucher prints them. All of
 * them are optional; the date and the amount are checked here as well.
 */
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { getFinancialYearRange } from "@/lib/memberDues";

/** Ways of paying that have a reference number (UPI, NEFT / IMPS / RTGS). */
export const hasReference = (method: string | null | undefined): boolean => method === "upi" || method === "bank";

/** Above this a receipt carries a revenue stamp of one rupee (Indian Stamp Act, Schedule I, Article 53). */
export const STAMP_ABOVE = 5000;

/** Payments above this go by crossed cheque (model bye-laws no. 144; rule 107D asks it for every payment, with no least amount). */
export const CASH_PAYMENT_LIMIT = 1500;

/** Said beside a payment in cash while it is being entered. */
export const cashPaymentHint = (method: string, amount: string | number): string =>
  method === "cash" && Number(amount) > CASH_PAYMENT_LIMIT
    ? `Above ₹${CASH_PAYMENT_LIMIT.toLocaleString("en-IN")} the model bye-laws ask for a crossed cheque; a bank transfer is as good. Auditors remark on large cash payments.`
    : "";

/** What the bank adds by itself, a deposit that ended, money moved between cash and bank: nobody paid it in, and no receipt is given for it. */
const FROM_NOBODY = ["Contra", "Bank Interest", "F.D. Interest Received", "F.D.R. Interest", "F.D. Closed", "Dividend"];
export const hasPayer = (incomeHead: string): boolean => !FROM_NOBODY.includes(incomeHead);

/** TDS without the bill it was taken from would be added to the expense. */
export function tdsProblem({ billAmount, tdsAmount, gst }: { billAmount: string; tdsAmount: string; gst?: string }): string {
  const tds = Number(tdsAmount) || 0;
  if (tds < 0) return "The TDS can't be less than zero.";
  const bill = Number(billAmount) || 0;
  if (bill && ((Number(gst) || 0) < 0 || (Number(gst) || 0) >= bill)) return "The GST has to be less than the bill: enter only the GST that is in it.";
  if (!tds) return "";
  if (!bill) return "Please enter the bill amount before TDS too: what is paid is the bill less the TDS.";
  return bill > tds ? "" : "The TDS can't be as much as the bill.";
}

/** As typed in the forms. */
export interface TypedDetails {
  payee: string;
  billNo: string;
  /** dd/mm/yyyy */
  billDate: string;
  paymentRef: string;
  /** A member's cheque: its bank and its date. */
  drawnOn: string;
}
export const NO_DETAILS: TypedDetails = { payee: "", billNo: "", billDate: "", paymentRef: "", drawnOn: "" };

/** The saved details of an entry, for its Edit form. */
export const detailsOf = (t: {
  payee?: string | null;
  billNo?: string | null;
  billDate?: number | null;
  paymentRef?: string | null;
  drawnOn?: string | null;
}): TypedDetails => ({
  payee: t.payee || "",
  billNo: t.billNo || "",
  billDate: t.billDate ? formatDate(t.billDate) : "",
  paymentRef: t.paymentRef || "",
  drawnOn: t.drawnOn || "",
});

/** What an expense keeps of them; null where nothing was typed, so an edit clears it. */
export function expenseDetails(typed: TypedDetails, method: string) {
  return {
    payee: typed.payee.trim() || null,
    billNo: typed.billNo.trim() || null,
    billDate: parseDDMMYYYY(typed.billDate),
    paymentRef: referenceToSave(typed.paymentRef, method),
  };
}

export const referenceToSave = (reference: string, method: string): string | null => (hasReference(method) && reference.trim()) || null;
export const drawnOnToSave = (drawnOn: string, method: string): string | null => (method === "cheque" && drawnOn.trim()) || null;

/** "12/2025-26": a number with the year in it begins again in the new year; any other goes on. */
export const startsAgain = (number: string): boolean => /\d\s*\/\s*\d|(?:^|\D)(?:20)?\d\d\s*[-–]\s*(?:20)?\d\d(?!\d)/.test(number);

/**
 * What is wrong with the date or the amount of an entry, in words for the
 * form; "" when nothing is. Entries of another year would be missing from
 * that year's books and wrong in this one's.
 */
export function entryProblem({ date, amount, yearLabel }: { date: string; amount: string; yearLabel?: string }): string {
  const at = parseDDMMYYYY(date);
  if (at === null) return "Please enter the date as dd/mm/yyyy.";
  const range = getFinancialYearRange(yearLabel);
  if (range && (at < range.start || at >= range.end)) {
    return `${date} is not in the financial year ${yearLabel} (${formatDate(range.start)} to ${formatDate(range.end - 1)}). Correct the date, or open the year it belongs to and enter it there.`;
  }
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return "The amount must be more than zero.";
  return "";
}
