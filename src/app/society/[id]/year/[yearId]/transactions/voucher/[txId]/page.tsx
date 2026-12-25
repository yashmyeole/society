"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { PaymentVoucher } from "@/components/PaymentVoucher";
import { EmptyState, PageHeader, PageLoader } from "@/components/ui";
import { bankAccountsOf } from "@/lib/banks";
import { formatDate } from "@/lib/dateFormat";
import { chartFor } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

/** The payment voucher of one expense. */
export default function VoucherPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const back = `/society/${societyId}/year/${yearId}/transactions`;
  const data = useYearData(societyId, yearId);
  const t = data.yearEntries.find((x) => x.id === (params.txId as string));

  if (data.loading) return <div className="page"><PageLoader /></div>;

  if (!t || t.transactionType !== "expense") {
    return (
      <div className="page">
        <PageHeader title="Payment voucher" back={{ href: back, label: "Money in & out" }} />
        <div className="card">
          <EmptyState
            icon="receipt"
            title={t ? "No payment voucher for this entry" : "Entry not found"}
            description={t ? "Vouchers are for money paid out. Money received has a receipt." : "It may have been deleted, or it belongs to another financial year."}
            action={
              <Link href={back} className="btn btn-primary">
                Back to Money in &amp; out
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="no-print">
        <PageHeader
          title={`Payment voucher ${t.receiptNumber || ""}${t.cancelled ? " – cancelled" : ""}`.trim()}
          description={
            t.cancelled
              ? `Cancelled on ${formatDate(t.cancelled.at)}${t.cancelled.reason ? ` – ${t.cancelled.reason}` : ""}. It counts nowhere; file it in its place, so that the numbers have no gap.`
              : "Print it, get it signed, and file it with the bill. What the entry doesn't say is left open to be written by hand."
          }
          back={{ href: back, label: "Money in & out" }}
          actions={
            <>
              <Link href={`${back}/vouchers`} className="btn btn-secondary">
                Print a whole month
              </Link>
              <button type="button" className="btn btn-primary" onClick={() => window.print()}>
                <Icon name="printer" /> Print
              </button>
            </>
          }
        />
      </div>
      <PaymentVoucher t={t} society={data.society} banks={bankAccountsOf(chartFor(data), data.yearEntries)} vendors={data.vendors} />
    </div>
  );
}
