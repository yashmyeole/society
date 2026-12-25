import type { ReactNode } from "react";
import { DocumentHeader } from "@/components/DocumentHeader";
import { bankIdOf, type BankAccount } from "@/lib/banks";
import { formatDate } from "@/lib/dateFormat";
import { STAMP_ABOVE, hasReference } from "@/lib/entryDetails";
import { amountInWords, formatAmount } from "@/lib/format";
import { PAYMENT_METHOD_LABELS } from "@/lib/receiptMessage";
import type { SocietyProfile } from "@/lib/society";
import type { Vendor } from "@/lib/tds";
import type { YearTransaction } from "@/lib/useYearData";

const SIGNATURES = ["Treasurer", "Secretary", "Chairman", "Receiver's signature"];

/** Something to be written by hand where the entry doesn't say it. */
const Blank = ({ wide }: { wide?: boolean }) => (
  <span aria-label="to be filled in by hand" className={`inline-block border-b border-dotted border-slate-500 ${wide ? "w-64 max-w-full" : "w-28"}`}>
    &nbsp;
  </span>
);

const Line = ({ label, children }: { label: string; children: ReactNode }) => (
  <tr className="align-top">
    <th scope="row" className="w-36 py-1 pr-3 text-left font-normal text-slate-600">
      {label}
    </th>
    <td className="break-words py-1 font-medium text-slate-900">{children}</td>
  </tr>
);

/**
 * The payment voucher of an expense: what the auditor compares with the cash
 * book and the bill, signed by the office-bearers and by who got the money.
 */
export function PaymentVoucher({
  t,
  society,
  banks,
  vendors,
}: {
  t: YearTransaction;
  society: SocietyProfile;
  banks: BankAccount[];
  vendors: Vendor[];
}) {
  const amount = Number(t.amount) || 0;
  const tds = Number(t.tdsAmount) || 0;
  const payee = (t.payee || vendors.find((v) => v.id === t.vendorId)?.name || "").trim();
  const bankId = bankIdOf(t);
  const cash = bankId === null;
  const bank = banks.find((b) => b.id === bankId);
  const method = PAYMENT_METHOD_LABELS[t.paymentMethod || ""] || t.paymentMethod || "";
  const moved = t.expenseType === "Contra";
  return (
    <article className="voucher card mx-auto max-w-3xl p-5 text-sm sm:p-6">
      <DocumentHeader society={society} title={t.cancelled ? "Payment voucher – CANCELLED" : "Payment voucher"} subtitle={moved ? "Contra" : cash ? "Cash" : "Bank"} />
      <div className="mt-3 flex flex-wrap justify-between gap-3">
        <p>
          <span className="text-slate-600">Voucher no.: </span>
          <span className="font-semibold text-slate-900">{t.receiptNumber || <Blank />}</span>
        </p>
        <p>
          <span className="text-slate-600">Date: </span>
          <span className="font-semibold text-slate-900">{formatDate(t.date)}</span>
        </p>
      </div>
      <table className="mt-2 w-full">
        <tbody>
          <Line label="Paid to">{payee || (moved ? "Society's own money" : <Blank wide />)}</Line>
          <Line label="Head of account">{t.expenseType || <Blank wide />}</Line>
          {(t.reason || !moved) && <Line label="For">{t.reason || <Blank wide />}</Line>}
          {!moved && (
            <Line label="Bill">
              No. {t.billNo || <Blank />} dated {t.billDate ? formatDate(t.billDate) : <Blank />}
            </Line>
          )}
          {!moved && (
            <Line label="Approved by">
              Committee resolution no. <Blank /> dated <Blank />
            </Line>
          )}
          <Line label="Paid by">
            {method}
            {t.paymentMethod === "cheque" && t.chequeNumber ? ` no. ${t.chequeNumber}` : ""}
            {hasReference(t.paymentMethod) && t.paymentRef ? `, reference no. ${t.paymentRef}` : ""}
            {bank ? `, ${bank.name}` : ""}
          </Line>
          {tds > 0 && (
            <Line label="Bill amount">
              ₹ {formatAmount(amount + tds)}, less tax deducted (TDS{t.tdsSection ? `, section ${t.tdsSection}` : ""}) ₹ {formatAmount(tds)}
            </Line>
          )}
          <Line label="Amount in words">{amountInWords(amount)}</Line>
        </tbody>
      </table>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
        <p className="rounded border-2 border-slate-800 px-3 py-1.5">
          <span className="text-slate-600">Amount paid </span>
          <span className="tabular text-lg font-bold text-slate-900">₹ {formatAmount(amount)}</span>
        </p>
        {cash && !moved && amount > STAMP_ABOVE && (
          <p className="flex h-14 w-20 items-center justify-center border border-dashed border-slate-500 text-center text-[11px] leading-tight text-slate-500">₹1 revenue stamp</p>
        )}
      </div>
      <div className="mt-10 grid grid-cols-4 gap-4 text-center text-xs text-slate-700">
        {SIGNATURES.map((who) => (
          <p key={who} className="border-t border-slate-500 pt-1">
            {who}
          </p>
        ))}
      </div>
    </article>
  );
}
