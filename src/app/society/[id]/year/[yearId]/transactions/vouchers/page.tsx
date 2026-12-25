"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { PaymentVoucher } from "@/components/PaymentVoucher";
import { EmptyState, Field, PageHeader, PageLoader } from "@/components/ui";
import { bankAccountsOf } from "@/lib/banks";
import { chartFor } from "@/lib/useAccounts";
import { monthKey, monthName } from "@/lib/bulkEntries";
import { formatMoney } from "@/lib/format";
import { useYearData } from "@/lib/useYearData";

/** Payment vouchers of a month or the whole year, in the order of the cash book. */
export default function VouchersPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const back = `/society/${societyId}/year/${yearId}/transactions`;
  const data = useYearData(societyId, yearId);
  const [chosen, setChosen] = useState("");

  const payments = useMemo(
    // The cancelled ones too: filed in their place, the numbers have no gap.
    () => data.yearEntries.filter((t) => t.transactionType === "expense").sort((a, b) => a.date - b.date || (a.createdAt || 0) - (b.createdAt || 0)),
    [data.yearEntries],
  );
  const months = useMemo(() => Array.from(new Set(payments.map((t) => monthKey(t.date)))).sort(), [payments]);
  // The latest month first of all: printing goes on month by month.
  const month = chosen || months[months.length - 1] || "all";
  const shown = month === "all" ? payments : payments.filter((t) => monthKey(t.date) === month);
  const paid = shown.filter((t) => !t.cancelled);
  const cancelled = shown.length - paid.length;
  const banks = bankAccountsOf(chartFor(data), data.yearEntries);

  if (data.loading) return <div className="page"><PageLoader /></div>;

  return (
    <div className="page">
      <div className="no-print">
        <PageHeader
          title="Payment vouchers"
          description="One voucher for each payment, two on a page, in the order of the cash book. Sign them and file them with their bills for the auditor."
          back={{ href: back, label: "Money in & out" }}
          actions={
            <button type="button" className="btn btn-primary" disabled={!shown.length} onClick={() => window.print()}>
              <Icon name="printer" /> Print {shown.length === 1 ? "1 voucher" : `${shown.length} vouchers`}
            </button>
          }
        />
        {payments.length > 0 && (
          <div className="mb-4 flex flex-wrap items-end gap-4">
            <div className="w-full sm:w-60">
              <Field label="Month" htmlFor="voucher-month">
                <select id="voucher-month" className="input" value={month} onChange={(e) => setChosen(e.target.value)}>
                  {months.map((m) => (
                    <option key={m} value={m}>
                      {monthName(m)}
                    </option>
                  ))}
                  <option value="all">Whole year</option>
                </select>
              </Field>
            </div>
            <p className="pb-2 text-sm text-slate-600">
              {paid.length} payment{paid.length === 1 ? "" : "s"}, {formatMoney(paid.reduce((sum, t) => sum + (Number(t.amount) || 0), 0))} in all
              {cancelled > 0 && `, and ${cancelled} cancelled voucher${cancelled === 1 ? "" : "s"}`}
            </p>
          </div>
        )}
      </div>
      {payments.length === 0 ? (
        <div className="card">
          <EmptyState
            icon="receipt"
            title="No payments yet"
            description="Vouchers are made from the expenses in Money in & out."
            action={
              <Link href={back} className="btn btn-primary">
                Back to Money in &amp; out
              </Link>
            }
          />
        </div>
      ) : (
        <div className="vouchers space-y-6">
          {shown.map((t) => (
            <PaymentVoucher key={t.id} t={t} society={data.society} banks={banks} vendors={data.vendors} />
          ))}
        </div>
      )}
    </div>
  );
}
