"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { PaperPage } from "@/components/PaperView";
import { Alert, Field, PageLoader } from "@/components/ui";
import { useYearAccess } from "@/context/SocietyAccess";
import { monthStart } from "@/lib/books";
import { formatDate } from "@/lib/dateFormat";
import { flatsRegister, registerPaper, registerSheet } from "@/lib/flatsRegister";
import { monthName } from "@/lib/format";
import { getFinancialYearRange, hasAnyDemand } from "@/lib/memberDues";
import { monthsBegun } from "@/lib/monthReport";
import { downloadTables, fileName } from "@/lib/tableExcel";
import { useYearData } from "@/lib/useYearData";

/** Every flat's old dues, bills, receipts and balance, for a month or the whole year. */
export default function FlatsRegisterPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const { canEdit } = useYearAccess();
  const data = useYearData(societyId, yearId);
  const [now] = useState(() => Date.now());
  const [chosen, setChosen] = useState("");
  const [preparing, setPreparing] = useState(false);

  if (!data.ready || !data.year) return <div className="page">{data.error ? <Alert tone="danger">{data.error}</Alert> : <PageLoader />}</div>;

  const { year, society, members, statements, demands } = data;
  const yearLabel = year.year || "";
  const range = getFinancialYearRange(yearLabel);
  const { months, proposed } = monthsBegun(yearLabel, now);
  // "year", "each" or a month ("2026-04")
  const period = chosen || (range && range.end <= now ? "year" : proposed);
  const registers = (period === "year" ? ["year" as const] : (period === "each" ? months : months.filter((m) => m === period)).map(monthStart))
    .flatMap((month) => flatsRegister({ society, yearLabel, members, statements }, month, now) || [])
    .filter((r) => r.lines.length > 0);
  const last = registers[registers.length - 1];
  const file = [society.name, "Every flat", period === "year" || period === "each" ? yearLabel : period];

  const excel = async () => {
    setPreparing(true);
    try {
      await downloadTables(registers.map(registerSheet), fileName(...file));
    } finally {
      setPreparing(false);
    }
  };

  return (
    // Many columns side by side, so set closer than in a letter, and smaller on paper and from 13 columns on.
    // The totals stay with the last lines.
    <div className="[&_.paper]:max-w-none [&_:is(td,th)]:px-1! [&_tr:has(>:nth-child(13))]:text-[0.8rem] print:[&_tr]:text-[8.5pt]! print:[&_:is(td,th)]:px-[1.1mm]! print:[&_:is(td,th)]:py-[0.8mm]! print:[&_tr.closing]:break-before-avoid print:[&_tr:has(+tr.closing)]:break-before-avoid">
      <PaperPage
        title="Every flat, month by month"
        description="Old dues, bills, receipts and balance of each flat: the demand register that the Audit Manual asks for."
        back={{ href: `${base}/papers`, label: "Letters & papers" }}
        papers={registers.map(registerPaper)}
        file={file}
        actions={
          <button type="button" className="btn btn-secondary" onClick={excel} disabled={!last || preparing}>
            <Icon name="download" /> {preparing ? "Preparing…" : "Excel"}
          </button>
        }
      >
        {!months.length ? (
          <Alert tone="info" title="There is nothing to show yet">
            {range ? `FY ${yearLabel} begins on ${formatDate(range.start)}. For an earlier month, open its year.` : "This financial year's dates couldn't be read."}
          </Alert>
        ) : (
          <>
            <div className="card mb-6 flex flex-col gap-3 p-4 sm:flex-row sm:items-end sm:gap-5 sm:p-5">
              <div className="sm:w-72">
                <Field label="Month" htmlFor="register-month">
                  <select id="register-month" className="input" value={period} onChange={(e) => setChosen(e.target.value)}>
                    <option value="year">The whole year</option>
                    <option value="each">Every month, each on its own page</option>
                    {months.map((m) => (
                      <option key={m} value={m}>
                        {monthName(monthStart(m))}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              {last && last.to === now && <p className="text-sm text-slate-600 sm:pb-2">{last.label} isn&apos;t over yet: it has what is entered up to today.</p>}
            </div>
            {!last ? (
              <Alert tone="info" title="No members yet">
                The register has a line for each flat.{" "}
                <Link href={`/society/${societyId}/members`} className="link">
                  Open Members
                </Link>
              </Alert>
            ) : (
              !hasAnyDemand(demands) && (
                <div className="mb-6">
                  <Alert tone="warning" title="No charges are set up for this year">
                    So nothing is billed here, and the register has only old dues and receipts.{" "}
                    {canEdit && (
                      <Link href={`${base}/demands`} className="link">
                        Open Charges &amp; interest
                      </Link>
                    )}
                  </Alert>
                </div>
              )
            )}
          </>
        )}
      </PaperPage>
    </div>
  );
}
