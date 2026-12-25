"use client";

import { Fragment, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { DatePicker } from "@/components/DatePicker";
import { PaperPage } from "@/components/PaperView";
import { Alert, Field, PageLoader } from "@/components/ui";
import { fdsOfBooks } from "@/lib/accounts";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { handoverOn, handoverPapers } from "@/lib/handover";
import { bankOfBooks } from "@/lib/lockedYear";
import { getFinancialYearRange } from "@/lib/memberDues";
import { factText, societyRecords } from "@/lib/societyRecords";
import { chartFor } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

/** The statement the old and the new office bearers sign when the charge changes hands. */
export default function HandoverPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  // With earlier years: a cheque can be on its way since then.
  const data = useYearData(societyId, yearId, { bank: "earlier" });
  const [now] = useState(() => Date.now());
  const [typed, setTyped] = useState<string | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const chart = chartFor(data);
  const records = useMemo(() => societyRecords(data.chart), [data.chart]);
  const range = getFinancialYearRange(data.year?.year);
  const last = range ? Math.min(range.end - 1, now) : now;
  const dayText = typed ?? formatDate(last);
  const day = parseDDMMYYYY(dayText);
  const inYear = !!range && day !== null && day >= range.start && day <= last;
  const handover = useMemo(() => {
    if (!data.ready || !data.year || !inYear || day === null) return null;
    const { year, previousYear, societyYears, members, demands, interest, transactions, yearEntries, previousTransactions, earlierYears, legacyOpening } = data;
    // A locked year goes on printing the deposits it was locked with.
    const fds = fdsOfBooks(chart, data.fds);
    return handoverOn({ year, previousYear, societyYears, members, demands, interest, transactions, yearEntries, previousTransactions, earlierYears, legacyOpening, fds }, chart, records, day);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `data` is a new object each time; it changes with its parts
  }, [data.ready, data.year, data.previousYear, data.societyYears, data.members, data.yearEntries, data.previousTransactions, data.earlierYears, data.fds, chart, records, day, inYear]);

  if (!data.ready || !data.year) return <div className="page">{data.error ? <Alert tone="danger">{data.error}</Alert> : <PageLoader />}</div>;

  const label = `FY ${data.year.year}`;
  const notBegun = !!range && range.start > now;
  const byHand: Array<{ what: string; page: string; href: string }> = handover
    ? [
        ...(handover.banks.some((b) => b.recon.statementBalance === null) ? [{ what: "the balance in the bank's own statement", page: "Bank check", href: `${base}/bank` }] : []),
        ...(handover.lastNumbers.some((n) => n.what === "Payment voucher" && !n.last) ? [{ what: "the last payment voucher number", page: "Money in & out", href: `${base}/transactions` }] : []),
        ...(!factText(records.facts, "policyNo") ? [{ what: "the insurance policy", page: "Auditor's questions", href: `${base}/audit?tab=questions` }] : []),
      ]
    : [];

  return (
    <PaperPage
      title="Handing over charge"
      description="What the old office bearers hand to the new ones, for both to sign with the Chairman and a witness on every page. Section 160 of the Act has all papers and property handed over when the committee changes."
      back={{ href: `${base}/papers`, label: "Letters & papers" }}
      papers={handover ? handoverPapers(handover, bankOfBooks(chart, data.societyNow), records, { from: from.trim(), to: to.trim() }) : []}
      file={[data.societyNow.name, "Handing over charge", dayText.replace(/\//g, "-")]}
    >
      {notBegun || !range ? (
        <Alert tone="info" title={`${label} hasn't begun yet`}>
          Open the year in which the charge changes hands.
        </Alert>
      ) : (
        <div className="card mb-6 grid gap-4 p-4 sm:grid-cols-3 sm:p-5">
          <Field
            label="At the end of"
            required
            hint="Best is the last day of a month, after the bank check."
            error={inYear ? undefined : `Enter a day from ${formatDate(range.start)} to ${formatDate(last)}.`}
          >
            <DatePicker value={dayText} onChange={setTyped} className="w-full" />
          </Field>
          <Field label="Handed over by" htmlFor="handover-from" hint="Name and post">
            <input id="handover-from" className="input" value={from} maxLength={80} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="Taken over by" htmlFor="handover-to" hint="Name and post">
            <input id="handover-to" className="input" value={to} maxLength={80} onChange={(e) => setTo(e.target.value)} />
          </Field>
          {byHand.length > 0 && (
            <p className="text-sm text-slate-600 sm:col-span-3">
              Not entered yet, so left to write by hand:{" "}
              {byHand.map((b, i) => (
                <Fragment key={b.what}>
                  {i > 0 && (i === byHand.length - 1 ? " and " : ", ")}
                  {b.what} (
                  <Link href={b.href} className="link">
                    {b.page}
                  </Link>
                  )
                </Fragment>
              ))}
              .
            </p>
          )}
        </div>
      )}
    </PaperPage>
  );
}
