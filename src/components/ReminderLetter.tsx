"use client";

import { DocumentHeader, SignatureBlock } from "@/components/DocumentHeader";
import { UpiQr } from "@/components/UpiQr";
import { amountInWords, formatAmount } from "@/lib/format";
import { formatDate } from "@/lib/dateFormat";
import { type DemandHead, type InterestSettings, formatMemberLocation, isInterestOn } from "@/lib/memberDues";
import { type DuesAgeing, owedByKind } from "@/lib/reports";
import { type SocietyProfile, paymentDetailLines } from "@/lib/society";

/** A letter to one member who owes the society, to print and sign. */
export function ReminderLetter({
  dues,
  demands,
  interest,
  society,
  asOf,
  written,
  payBy,
}: {
  dues: DuesAgeing;
  demands: DemandHead[];
  interest: InterestSettings;
  society: SocietyProfile;
  asOf: number;
  /** The date of the letter. */
  written: number;
  payBy: number;
}) {
  const { member } = dues.statement;
  const location = formatMemberLocation(member);
  const payment = paymentDetailLines(society);
  return (
    <article className="print-sheet text-sm text-slate-800">
      <DocumentHeader society={society} title="Reminder" subtitle={`Date: ${formatDate(written)}`} />
      <div className="mt-5">
        <p>To</p>
        <p className="font-semibold text-slate-900">{member.name}</p>
        {location && <p>Flat {location}</p>}
      </div>
      <p className="mt-5 font-semibold text-slate-900">Subject: Payment of the society&apos;s dues</p>
      <p className="mt-4">Dear {member.name},</p>
      <p className="mt-2">As per the society&apos;s books, this is unpaid for your flat as on {formatDate(asOf)}:</p>
      <table className="table mt-3 border border-slate-200">
        <thead>
          <tr>
            <th>For</th>
            <th>Unpaid since</th>
            <th className="num">Amount (₹)</th>
          </tr>
        </thead>
        <tbody>
          {owedByKind(dues, demands).map((k) => (
            <tr key={k.name}>
              <td>{k.name}</td>
              <td>{k.since === null ? "Last year or before" : formatDate(k.since)}</td>
              <td className="num">{formatAmount(k.amount)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={2}>Total to pay</td>
            <td className="num">{formatAmount(dues.total)}</td>
          </tr>
        </tfoot>
      </table>
      <p className="mt-2 font-medium">{amountInWords(dues.total)}</p>
      <p className="mt-4">
        Please pay it by <span className="font-semibold">{formatDate(payBy)}</span>.
        {isInterestOn(interest) && ` Interest at ${interest.rate}% a year goes on until the bills are paid.`}
      </p>
      <div className="mt-4 flex items-start gap-4">
        <div className="min-w-0 flex-1 space-y-2">
          {payment.length > 0 && (
            <p>
              <span className="font-semibold">How to pay: </span>
              {payment.join(" · ")}
              {society.name ? ` · Cheques in favour of “${society.name}”` : ""}
            </p>
          )}
          <p>If you have paid already, please show us the receipt or the bank entry, so that we can correct our books.</p>
        </div>
        <UpiQr
          upiId={society.upiId}
          payee={society.bankAccountName || society.name}
          amount={dues.total}
          note={`Dues ${location || member.name}`}
          size={96}
        />
      </div>
      <SignatureBlock society={society} />
    </article>
  );
}
