"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { DatePicker } from "@/components/DatePicker";
import { PaperPage } from "@/components/PaperView";
import { Alert, Field, PageLoader } from "@/components/ui";
import { fdsHeldOn, fdsOfBooks } from "@/lib/accounts";
import { bankLetters } from "@/lib/bankLetter";
import { reconciliationsOn } from "@/lib/bankYear";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { bankOfBooks } from "@/lib/lockedYear";
import { getFinancialYearRange } from "@/lib/memberDues";
import { chartFor } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

/** A letter to each bank that asks it to certify the balances on the last day of the year. */
export default function BankLetterPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  // A cheque can be on its way since an earlier year.
  const data = useYearData(societyId, yearId, { bank: "earlier" });
  const [now] = useState(() => Date.now());
  const [typed, setTyped] = useState<string | null>(null);

  if (!data.ready || !data.year) return <div className="page">{data.error ? <Alert tone="danger">{data.error}</Alert> : <PageLoader />}</div>;

  const range = getFinancialYearRange(data.year.year);
  const lastDay = range ? range.end - 1 : now;
  const written = parseDDMMYYYY(typed ?? formatDate(now));
  const early = lastDay > now;
  const chart = chartFor(data);
  const accounts = range && !early ? reconciliationsOn(data, chart, range.start, lastDay).map(({ bank, recon }) => ({ ...bank, balance: recon.expectedStatement })) : [];
  const deposits = early ? [] : fdsHeldOn(fdsOfBooks(chart, data.fds), lastDay);
  // Written today, but to the bank that had the account in that year.
  const papers = written && (accounts.length || deposits.length) ? bankLetters({ society: bankOfBooks(chart, data.societyNow), asOf: lastDay, written, accounts, deposits }) : [];

  return (
    <PaperPage
      title="Letter to the bank"
      description={`Asks each bank to certify what it holds for the society on ${formatDate(lastDay)}. The auditor wants this certificate besides the passbook.`}
      back={{ href: `${base}/papers`, label: "Letters & papers" }}
      papers={papers}
      file={[data.societyNow.name, "Letter to the bank", data.year.year]}
    >
      {early ? (
        <Alert tone="info" title={`FY ${data.year.year} isn't over yet`}>
          Send this letter in the first days after {formatDate(lastDay)}, when the last entries are in.
        </Alert>
      ) : !accounts.length && !deposits.length ? (
        <Alert tone="info" title="Nothing is with a bank in this year">
          The letter lists the bank accounts used in the year and the deposits held on its last day.{" "}
          <Link href={`${base}/transactions`} className="link">
            Money in &amp; out
          </Link>
        </Alert>
      ) : (
        <div className="card mb-6 grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
          <Field label="Date of the letter" required error={written ? undefined : "Enter the date (dd/mm/yyyy)."}>
            <DatePicker value={typed ?? formatDate(now)} onChange={setTyped} className="w-full" />
          </Field>
          <p className="self-end text-sm text-slate-600">
            {papers.length === 1 ? "One letter" : `${papers.length} letters, one for each bank`}. Cheques still on their way on the last day are allowed for
            in the balance the bank should show. Print it on the society&apos;s letterhead if you have one.
          </p>
        </div>
      )}
    </PaperPage>
  );
}
