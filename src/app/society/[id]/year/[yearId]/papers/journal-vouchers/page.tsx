"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { PaperPage } from "@/components/PaperView";
import { Alert, EmptyState, Field, PageLoader } from "@/components/ui";
import { formatDate } from "@/lib/dateFormat";
import { journalVoucherPapers, journalVouchers } from "@/lib/journalVouchers";
import { chartFor, useAccounts } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

/** A voucher for each adjustment of the year: the entries that no bill or receipt proves. */
export default function JournalVouchersPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const data = useYearData(societyId, yearId);
  const accounts = useAccounts(data);
  const chart = chartFor(data);
  const [chosen, setChosen] = useState("");
  const vouchers = useMemo(() => (data.year ? journalVouchers(data.year, accounts, chart) : []), [data.year, accounts, chart]);

  if (!data.ready || !data.year) return <div className="page">{data.error ? <Alert tone="danger">{data.error}</Alert> : <PageLoader />}</div>;

  const shown = chosen ? vouchers.filter((v) => v.id === chosen) : vouchers;

  return (
    <PaperPage
      title="Journal vouchers"
      description="One voucher for each adjustment of the year, two on a page. Sign them and file them with the payment vouchers for the auditor."
      back={{ href: `${base}/papers`, label: "Letters & papers" }}
      papers={journalVoucherPapers(shown, data.society)}
      file={[data.society.name, "Journal vouchers", data.year.year]}
    >
      {vouchers.length === 0 ? (
        <div className="card">
          <EmptyState
            icon="file"
            title="No adjustments in this year yet"
            description="Vouchers are made from the year-end entries under Adjustments: provisions, unpaid bills, depreciation and the like."
            action={
              <Link href={`${base}/adjustments`} className="btn btn-primary">
                Open Adjustments
              </Link>
            }
          />
        </div>
      ) : (
        <div className="card mb-6 grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
          <Field label="Voucher" htmlFor="journal-voucher">
            <select id="journal-voucher" className="input" value={chosen} onChange={(e) => setChosen(e.target.value)}>
              <option value="">{vouchers.length === 1 ? "The one of this year" : `All ${vouchers.length} of this year`}</option>
              {vouchers.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.number} · {formatDate(v.date)} · {v.narration}
                </option>
              ))}
            </select>
          </Field>
          <p className="self-end text-sm text-slate-600">
            The numbers go by date. They stay the same when you print again, unless an adjustment with an earlier date is added; so print them when the{" "}
            <Link href={`${base}/adjustments`} className="link">
              year&apos;s adjustments
            </Link>{" "}
            are complete.
          </p>
        </div>
      )}
    </PaperPage>
  );
}
