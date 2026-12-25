"use client";

import { Fragment, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { PaperPage } from "@/components/PaperView";
import { SavedNote } from "@/components/SavedNote";
import { Alert, Field, PageLoader } from "@/components/ui";
import { useYearAccess } from "@/context/SocietyAccess";
import { fdsOfBooks, hasBooks } from "@/lib/accounts";
import { annualReport, reportGaps, reportWords } from "@/lib/annualReport";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { formatDate } from "@/lib/dateFormat";
import { getFinancialYearRange } from "@/lib/memberDues";
import { type ReportWords, recordPath, societyRecords, yearKey } from "@/lib/societyRecords";
import { chartFor, useAccounts, usePreviousAccounts, usePreviousStatements } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

const BOXES: Array<{ key: "work" | "plans" | "thanks"; label: string; placeholder: string; rows: number }> = [
  { key: "work", label: "Work done in the year", placeholder: "e.g. The terrace was made waterproof in May. A new pump was fitted in August.", rows: 4 },
  { key: "plans", label: "Plans", placeholder: "e.g. The building is to be painted after the monsoon.", rows: 4 },
  { key: "thanks", label: "Thanks", placeholder: "e.g. The committee thanks the members and the staff for their help.", rows: 2 },
];

/** The committee's yearly report to the general body, written from the books, with a few boxes for what they can't know. */
export default function AnnualReportPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const { canEditSociety } = useYearAccess();
  const data = useYearData(societyId, yearId);
  const accounts = useAccounts(data);
  const previousAccounts = usePreviousAccounts(data);
  const previousStatements = usePreviousStatements(data);
  const [now] = useState(() => Date.now());
  /** Typed since the page was opened, and what of it is saved. */
  const [typed, setTyped] = useState<Partial<ReportWords>>({});
  const [kept, setKept] = useState<Partial<ReportWords>>({});
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const records = useMemo(() => societyRecords(data.chart), [data.chart]);

  if (!data.ready || !data.year) return <div className="page">{data.error ? <Alert tone="danger">{data.error}</Alert> : <PageLoader />}</div>;

  const { year, previousYear, nextYear } = data;
  const label = year.year;
  const range = getFinancialYearRange(label);
  const chart = chartFor(data);
  const stored = { ...reportWords(data.chart, label), ...kept };
  const words = { ...stored, ...typed };
  const input = range &&
    accounts && {
      society: data.society,
      year,
      previousYear,
      nextYear,
      ...range,
      now,
      accounts,
      previous: previousYear && previousAccounts && { label: previousYear.year, accounts: previousAccounts },
      chart,
      members: data.members,
      statements: data.statements,
      previousStatements: previousStatements?.statements || null,
      transactions: data.transactions,
      fds: fdsOfBooks(chart, data.fds),
      records,
      words,
    };
  const ready = !!input && hasBooks(accounts);
  const gaps = ready ? reportGaps(input) : [];

  const keep = async (key: keyof ReportWords, value: string | boolean) => {
    const next = typeof value === "string" ? value.trim() : value;
    if (next === stored[key]) return;
    setError("");
    try {
      await saveChanges(
        { [recordPath(societyId, "report", yearKey(label), key)]: next || null },
        {
          societyId,
          yearId,
          action: "update",
          entity: "meeting",
          entityId: yearKey(label),
          summary: `${
            key === "nil" ? `${next ? "Ticked" : "Took the tick off"} “no loans, dividend or change of work”` : `Changed “${BOXES.find((b) => b.key === key)?.label}”`
          } in the committee's report, FY ${label}`,
          before: { [key]: stored[key] },
          after: { [key]: next },
        },
      );
      setKept((all) => ({ ...all, [key]: next }));
      setSaved("Saved with the year");
    } catch (e) {
      setError(saveErrorMessage(e));
    }
  };

  return (
    <>
      <PaperPage
        title="Committee's yearly report"
        description="Goes to all members with the accounts. It is written from the books: open the Word file to change the words. The Chairman signs it, or a member the committee authorised (section 75)."
        back={{ href: `${base}/papers`, label: "Letters & papers" }}
        papers={ready ? [annualReport(input)] : []}
        file={[data.society.name, "Committee's report", label]}
      >
        <div className="mb-6 space-y-4">
          {!ready ? (
            <Alert tone="info" title={`Nothing is entered for FY ${label} yet`}>
              The report is written from the year&apos;s income and expenses.{" "}
              <Link className="link" href={`${base}/transactions`}>
                Money in &amp; out
              </Link>
            </Alert>
          ) : (
            <>
              {range.end > now && (
                <Alert tone="info" title={`FY ${label} isn't over yet`}>
                  The figures go up to {formatDate(now)}. Come back when the year is closed and audited.
                </Alert>
              )}
              {gaps.length > 0 && (
                <Alert tone="info">
                  Not entered yet, so the report leaves it out:{" "}
                  {gaps.map((gap, i) => (
                    <Fragment key={gap.path}>
                      {i > 0 && (i === gaps.length - 1 ? " and " : ", ")}
                      <Link
                        className="link"
                        href={!gap.nextYear ? `${base}${gap.path}` : nextYear ? `/society/${societyId}/year/${nextYear.id}${gap.path}` : `/society/${societyId}`}
                      >
                        {gap.text}
                      </Link>
                    </Fragment>
                  ))}
                  .
                </Alert>
              )}
              {canEditSociety && (
                <section className="card space-y-4 p-4 sm:p-5" aria-label="What the books can't know">
                  <p className="text-sm text-slate-600">What the books can&apos;t know. It is saved when you leave the box; an empty box is left out.</p>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {BOXES.map(({ key, label: name, placeholder, rows }) => (
                      <div key={key} className={key === "thanks" ? "sm:col-span-2" : ""}>
                        <Field label={name} htmlFor={`report-${key}`}>
                          <textarea
                            id={`report-${key}`}
                            className="input"
                            rows={rows}
                            placeholder={placeholder}
                            value={words[key]}
                            onChange={(e) => setTyped((all) => ({ ...all, [key]: e.target.value }))}
                            onBlur={(e) => keep(key, e.target.value)}
                          />
                        </Field>
                      </div>
                    ))}
                  </div>
                  <label className="flex cursor-pointer items-start gap-2 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 shrink-0"
                      checked={words.nil}
                      onChange={(e) => {
                        setTyped((all) => ({ ...all, nil: e.target.checked }));
                        keep("nil", e.target.checked);
                      }}
                    />
                    No loans to committee members, their families or firms; no dividend, bonus or honorarium; no change in the society&apos;s work
                  </label>
                  {error && (
                    <Alert
                      tone="danger"
                      action={
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => (Object.keys(typed) as Array<keyof ReportWords>).forEach((key) => keep(key, words[key]))}
                        >
                          Try again
                        </button>
                      }
                    >
                      Not saved: {error}
                    </Alert>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      </PaperPage>
      {saved && <SavedNote text={saved} onClose={() => setSaved("")} />}
    </>
  );
}
