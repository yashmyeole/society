"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { PaperPage } from "@/components/PaperView";
import { Alert, Field, PageLoader } from "@/components/ui";
import { useYearAccess } from "@/context/SocietyAccess";
import { fdsOfBooks } from "@/lib/accounts";
import { monthStart } from "@/lib/books";
import { formatDate } from "@/lib/dateFormat";
import { monthName } from "@/lib/format";
import { getFinancialYearRange } from "@/lib/memberDues";
import { banksNotCompared, monthFigures, monthReport, monthsBegun } from "@/lib/monthReport";
import { chartFor, usePreviousStatements } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

/** One page for the committee's monthly meeting, with the payments to approve. */
export default function MonthReportPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const { canEdit } = useYearAccess();
  const data = useYearData(societyId, yearId, { bank: "earlier" });
  const lastYear = usePreviousStatements(data);
  const [now] = useState(() => Date.now());
  const [chosen, setChosen] = useState("");

  if (!data.ready || !data.year) return <div className="page">{data.error ? <Alert tone="danger">{data.error}</Alert> : <PageLoader />}</div>;

  const { year } = data;
  const { months, proposed } = monthsBegun(year.year, now);
  const month = chosen || proposed;
  const chart = chartFor(data);
  const figures = month ? monthFigures({ ...data, year, chart, fds: fdsOfBooks(chart, data.fds), lastYear: lastYear?.statements }, month, now) : null;
  const begins = getFinancialYearRange(year.year)?.start;
  const notCompared = figures ? banksNotCompared(figures) : [];
  const noVoucher = figures ? figures.payments.filter((p) => !p.number).length : 0;

  return (
    // Lines set closer on paper than in a letter: the report should fit on one page.
    <div className="print:[&_.paper_td]:py-[0.1rem]! print:[&_.paper_th]:py-[0.1rem]!">
      <PaperPage
        title="Month's report"
        description="One page for the committee's meeting, held at least once a month under the Model bye-laws: the money, members' dues, and the payments to approve."
        back={{ href: `${base}/papers`, label: "Letters & papers" }}
        papers={figures ? monthReport(figures) : []}
        file={[data.society.name, "Month's report", month]}
      >
        {!figures ? (
          <Alert tone="info" title="There is nothing to report yet">
            {begins ? `FY ${year.year} begins on ${formatDate(begins)}. For an earlier month, open its year.` : "This financial year's dates couldn't be read."}
          </Alert>
        ) : (
          <>
            <div className="card mb-6 flex flex-col gap-3 p-4 sm:flex-row sm:items-end sm:gap-5 sm:p-5">
              <div className="sm:w-56">
                <Field label="Month" htmlFor="report-month">
                  <select id="report-month" className="input" value={month} onChange={(e) => setChosen(e.target.value)}>
                    {months.map((m) => (
                      <option key={m} value={m}>
                        {monthName(monthStart(m))}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <p className="text-sm text-slate-600 sm:pb-2">
                {figures.running
                  ? `${figures.label} isn't over yet: the report has what is entered up to today.`
                  : "Members appear by flat number only, so that the page can hang on the notice board."}
              </p>
            </div>
            {(notCompared.length > 0 || noVoucher > 0) && (
              <div className="mb-6">
                <Alert tone="info" title="Not in the books yet">
                  {notCompared.length > 0 && (
                    <p>
                      The bank&apos;s own balance on {formatDate(figures.end)}
                      {figures.money.length > 2 && ` for ${notCompared.join(", ")}`}. Write it in by hand
                      {canEdit && (
                        <>
                          , or type it in{" "}
                          <Link href={`${base}/bank`} className="link">
                            Bank check
                          </Link>
                        </>
                      )}
                      .
                    </p>
                  )}
                  {noVoucher > 0 && (
                    <p>
                      The voucher number of {noVoucher === 1 ? "1 payment" : `${noVoucher} payments`}. Write it in by hand
                      {canEdit && (
                        <>
                          , or add it in{" "}
                          <Link href={`${base}/transactions`} className="link">
                            Money in &amp; out
                          </Link>
                        </>
                      )}
                      .
                    </p>
                  )}
                </Alert>
              </div>
            )}
          </>
        )}
      </PaperPage>
    </div>
  );
}
