"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AutoDownload } from "@/components/AutoDownload";
import { DateDialog } from "@/components/DateDialog";
import { Icon } from "@/components/Icon";
import { PaperView } from "@/components/PaperView";
import { SavedNote } from "@/components/SavedNote";
import { Alert, PageHeader, PageLoader, Section } from "@/components/ui";
import { useYearAccess } from "@/context/SocietyAccess";
import { formatDate } from "@/lib/dateFormat";
import { downloadPapers } from "@/lib/paper";
import { societyRecords } from "@/lib/societyRecords";
import { fileName } from "@/lib/tableExcel";
import { tdsOfYear } from "@/lib/tds";
import { type YearData, useYearData } from "@/lib/useYearData";
import { type DateRow, type DateState, SOON, datesPaper, daysAway, otherStateText, yearDates } from "@/lib/yearDates";

const GROUPS: Array<{ state: DateState; title: string; description?: string }> = [
  { state: "late", title: "The day has passed", description: "If it was done, enter the day. If not, it can still be done." },
  { state: "open", title: "Not marked as done", description: "The audit of this year is over or long ago. Enter a day only to have the list complete." },
  { state: "next", title: "Next", description: `In the coming ${SOON} days.` },
  { state: "later", title: "Later" },
  { state: "unknown", title: "No day yet", description: "Enter it once, and the next day is worked out from it." },
  { state: "done", title: "Done" },
  { state: "notOurs", title: "Doesn't apply to us" },
];

function Row({ row, now, base, onMark }: { row: DateRow; now: number; base: string; onMark?: () => void }) {
  const done = row.state === "done";
  const near = row.state === "late" || row.state === "next";
  const settled = done || row.state === "notOurs";
  const button = settled ? "Change" : "Enter the day";
  return (
    <li className="flex flex-col gap-x-4 gap-y-2 px-4 py-3 sm:flex-row sm:items-center sm:px-5">
      <p className="flex items-baseline gap-2 sm:block sm:w-32 sm:shrink-0">
        {row.by && <span className={settled ? "text-slate-500" : "font-semibold text-slate-900"}>{formatDate(row.by)}</span>}
        {near && row.by && <span className={`text-sm sm:block ${row.state === "late" ? "text-amber-800" : "text-slate-600"}`}>{daysAway(row.by, now)}</span>}
      </p>
      <div className="min-w-0 flex-1">
        <p className="font-medium text-slate-900">{row.what}</p>
        {done && (
          <p className="text-sm text-green-800">
            <Icon name="check" className="mr-1 inline h-4 w-4" />
            {[row.doneOn ? `Done on ${formatDate(row.doneOn)}` : "Done", row.ref && `no. ${row.ref}`].filter(Boolean).join(", ")}
          </p>
        )}
        <p className="text-sm text-slate-600">
          {row.rule}
          {row.note && ` · ${row.note}`}
          {row.link && (
            <>
              {" · "}
              <Link className="link" href={`${base}${row.link.path}`}>
                {row.link.label}
              </Link>
            </>
          )}
        </p>
      </div>
      {onMark && (
        <button type="button" className="btn btn-secondary btn-sm self-start sm:self-auto" aria-label={`${button}: ${row.what}`} onClick={onMark}>
          {button}
        </button>
      )}
    </li>
  );
}

/** What falls due for the year on screen, by when, and what was done. */
export default function DatesPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const { canEditSociety } = useYearAccess();
  // March's tax is paid in April, so the entries of the next year are needed too.
  const data = useYearData(societyId, yearId, { bank: "all" });
  const [now] = useState(() => Date.now());
  const [marking, setMarking] = useState<DateRow | null>(null);
  const [saved, setSaved] = useState("");

  const records = useMemo(() => societyRecords(data.chart), [data.chart]);

  if (!data.ready || !data.year) return <div className="page">{data.error ? <Alert tone="danger">{data.error}</Alert> : <PageLoader />}</div>;

  const label = data.year.year;
  const listOf = (year: YearData, followed: boolean) => yearDates({ year, followed, now, records, tds: tdsOfYear(year.year, data.otherYears, now), fds: data.fds });
  const rows = listOf(data.year, !!data.nextYear);
  const before = data.previousYear;
  const openBefore = before ? listOf(before, true).filter((r) => r.state === "late" || r.state === "next").length : 0;
  const paper = datesPaper({ society: data.society, label, rows, now });
  const word = () => downloadPapers([paper], fileName("Dates to keep", data.society.name || "society", label));

  if (!rows.length)
    return (
      <div className="page">
        <PageHeader title="Dates to keep" />
        <Alert tone="info">The dates go by the financial year, and “{label}” can&apos;t be read as one, for example 2026-2027.</Alert>
      </div>
    );

  return (
    <div className="page">
      <div className="no-print">
        <PageHeader
          title="Dates to keep"
          description={`What falls due for FY ${label}. Note the day it was done and the number on the receipt: the auditor asks for both.`}
          actions={
            <>
              <button type="button" className="btn btn-secondary" onClick={word} title="A file you can open and change in Microsoft Word or Google Docs">
                <Icon name="file" /> Word file
              </button>
              <button type="button" className="btn btn-primary" onClick={() => window.print()}>
                <Icon name="printer" /> Print
              </button>
            </>
          }
        />
        <div className="space-y-6">
          {otherStateText(data.society.state) && (
            <Alert tone="info" title="These dates are Maharashtra's">
              {otherStateText(data.society.state)} One that doesn&apos;t apply can be marked so.
            </Alert>
          )}
          {before && openBefore > 0 && (
            <Alert
              tone="info"
              action={
                <Link className="btn btn-secondary btn-sm" href={`/society/${societyId}/year/${before.id}/dates`}>
                  See FY {before.year}
                </Link>
              }
            >
              {openBefore === 1 ? "One date" : `${openBefore} dates`} of FY {before.year} {openBefore === 1 ? "is" : "are"} still open: its audit, meeting and returns come in this year.
            </Alert>
          )}
          {GROUPS.map(({ state, title, description }) => {
            const own = rows.filter((r) => r.state === state);
            return (
              own.length > 0 && (
                <Section key={state} flush title={title} description={description}>
                  <ul className="divide-y divide-slate-100">
                    {own.map((row) => (
                      <Row key={row.id} row={row} now={now} base={base} onMark={canEditSociety && row.saves ? () => setMarking(row) : undefined} />
                    ))}
                  </ul>
                </Section>
              )
            );
          })}
        </div>
      </div>
      <div className="print-only">
        <PaperView paper={paper} />
      </div>
      <AutoDownload run={word} />

      {marking && (
        <DateDialog
          societyId={societyId}
          yearId={yearId}
          label={label}
          row={marking}
          records={records}
          onClose={() => setMarking(null)}
          onSaved={() => {
            setMarking(null);
            setSaved(`Saved: ${marking.what}`);
            data.reload();
          }}
        />
      )}
      {saved && <SavedNote text={saved} onClose={() => setSaved("")} />}
    </div>
  );
}
