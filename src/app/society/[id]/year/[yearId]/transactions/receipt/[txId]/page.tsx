"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { DocumentHeader, SignatureBlock } from "@/components/DocumentHeader";
import { Alert, EmptyState, PageHeader, PageLoader } from "@/components/ui";
import { amountInWords, formatAmount, formatMoney } from "@/lib/format";
import { formatDate } from "@/lib/dateFormat";
import { formatMemberLocation, isIncomeFromMember } from "@/lib/memberDues";
import { SendButtons } from "@/components/SendButtons";
import { useYearData } from "@/lib/useYearData";

const METHOD: Record<string, string> = {
  cash: "Cash",
  cheque: "Cheque",
  upi: "UPI",
  bank: "Bank transfer",
};

export default function ReceiptPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const txId = params.txId as string;
  const back = `/society/${societyId}/year/${yearId}/transactions`;
  const data = useYearData(societyId, yearId);

  // Cancelled receipts are shown too, marked as cancelled.
  const t = data.yearEntries.find((x) => x.id === txId);
  const member = useMemo(
    () => (t ? data.members.find((m) => isIncomeFromMember(t, m)) : undefined),
    [t, data.members],
  );
  const statementRow = useMemo(() => {
    if (!member || !t) return undefined;
    return data.statements.get(member.id)?.rows.find((r) => r.key === t.id);
  }, [member, t, data.statements]);

  if (data.loading) return <div className="page"><PageLoader /></div>;

  if (!t || t.transactionType !== "income" || t.type === "debit") {
    return (
      <div className="page">
        <PageHeader title="Receipt" back={{ href: back, label: "Transactions" }} />
        <div className="card">
          <EmptyState
            icon="receipt"
            title={t ? "No receipt for this entry" : "Entry not found"}
            description={
              t
                ? "Receipts are issued only for money received. A reversal or an expense has none."
                : "It may have been deleted, or it belongs to another financial year."
            }
            action={
              <Link href={back} className="btn btn-primary">
                Back to transactions
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  const society = data.society;
  const amount = Number(t.amount) || 0;
  const from = member?.name || t.memberName || "—";
  const location = member ? formatMemberLocation(member) : "";
  const method = METHOD[t.paymentMethod || ""] || t.paymentMethod || "—";
  const isCheque = t.paymentMethod === "cheque";
  const towards = [t.incomeType, t.reason].filter(Boolean).join(" – ") || "Contribution";
  const balance = statementRow?.balance;

  const message = [
    `*${society.name || "Society"}* – Receipt no. ${t.receiptNumber || "—"}`,
    `Received with thanks from ${from}${location ? ` (${location})` : ""} ${formatMoney(amount)} on ${formatDate(t.date)} by ${method}${
      isCheque && t.chequeNumber ? ` no. ${t.chequeNumber}` : ""
    } towards ${towards}.`,
    isCheque ? "Cheque subject to realisation." : "",
    balance !== undefined
      ? balance > 0.004
        ? `Balance due after this payment: ${formatMoney(balance)}.`
        : balance < -0.004
          ? `Advance with the society: ${formatMoney(-balance)}.`
          : "No dues after this payment. Thank you!"
      : "",
    `– ${society.signatory || "Treasurer"}`,
  ]
    .filter(Boolean)
    .join("\n");

  const contact = member ? data.members.find((m) => m.id === member.id) : undefined;
  const phone = contact?.contactNumber;

  return (
    <div className="page">
      <div className="no-print">
        <PageHeader
          title={`Receipt ${t.receiptNumber || ""}`.trim()}
          description="Print it, save it as PDF from the print window, or send it by WhatsApp, SMS or e-mail."
          back={{ href: back, label: "Transactions" }}
          actions={
            <>
              {!t.cancelled && !t.bounced && (
                <SendButtons
                  className="btn btn-secondary"
                  text={message}
                  subject={`${society.name || "Society"} – Receipt no. ${t.receiptNumber || "—"}`}
                  phone={phone}
                  email={contact?.email}
                />
              )}
              <button type="button" className="btn btn-primary" onClick={() => window.print()}>
                <Icon name="printer" /> Print
              </button>
            </>
          }
        />
        {!t.receiptNumber && (
          <div className="mb-4">
            <Alert tone="warning">This entry has no receipt number. Edit it to add one before issuing.</Alert>
          </div>
        )}
      </div>
      {(t.cancelled || t.bounced) && (
        <div className="mx-auto mb-4 max-w-3xl">
          <Alert tone="danger" title={t.cancelled ? "This receipt is cancelled" : "Cheque returned unpaid"}>
            {t.cancelled
              ? `Cancelled on ${formatDate(t.cancelled.at)}${t.cancelled.reason ? ` – ${t.cancelled.reason}` : ""}. It doesn't count anywhere; keep it only for the record.`
              : `The bank returned this cheque on ${formatDate(t.bounced?.on || t.date)}. The amount is due again from the member.`}
          </Alert>
        </div>
      )}

      <article className="card print-sheet mx-auto max-w-3xl p-5 sm:p-8">
        <DocumentHeader
          society={society}
          title={t.cancelled ? "Receipt – CANCELLED" : t.bounced ? "Receipt – CHEQUE RETURNED" : "Receipt"}
          subtitle={isCheque ? "Subject to realisation" : undefined}
        />

        <div className="mt-4 flex flex-wrap justify-between gap-3 text-sm">
          <p>
            <span className="text-slate-500">Receipt no.: </span>
            <span className="font-semibold text-slate-900">{t.receiptNumber || "—"}</span>
          </p>
          <p>
            <span className="text-slate-500">Date: </span>
            <span className="font-semibold text-slate-900">{formatDate(t.date)}</span>
          </p>
        </div>

        <p className="mt-5 text-[0.95rem] leading-8 text-slate-800">
          Received with thanks from <span className="font-semibold">{from}</span>
          {location && (
            <>
              , flat <span className="font-semibold">{location}</span>
            </>
          )}
          , the sum of <span className="font-semibold">{amountInWords(amount)}</span> by{" "}
          <span className="font-semibold">{method}</span>
          {isCheque && t.chequeNumber && (
            <>
              {" "}
              no. <span className="font-semibold">{t.chequeNumber}</span>
            </>
          )}{" "}
          towards <span className="font-semibold">{towards}</span>.
        </p>

        <div className="mt-5 flex flex-wrap items-end justify-between gap-4">
          <div className="rounded-lg border-2 border-slate-800 px-4 py-2">
            <span className="text-sm text-slate-600">Amount </span>
            <span className="tabular text-xl font-bold text-slate-900">₹ {formatAmount(amount)}</span>
          </div>
          {balance !== undefined && (
            <p className="text-sm text-slate-700">
              {balance > 0.004 ? (
                <>
                  Balance due after this payment:{" "}
                  <span className="font-semibold">{formatMoney(balance)}</span>
                </>
              ) : balance < -0.004 ? (
                <>
                  Advance with the society: <span className="font-semibold">{formatMoney(-balance)}</span>
                </>
              ) : (
                "No dues after this payment."
              )}
            </p>
          )}
        </div>

        <SignatureBlock society={society} />
        {isCheque && (
          <p className="mt-4 text-xs text-slate-500">
            Cheque subject to realisation. This receipt is valid only after the cheque is cleared.
          </p>
        )}
        <p className="mt-2 text-center text-[11px] text-slate-400">Computer-generated receipt.</p>
      </article>
    </div>
  );
}
