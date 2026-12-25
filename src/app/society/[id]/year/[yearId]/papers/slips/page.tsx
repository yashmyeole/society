"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { DatePicker } from "@/components/DatePicker";
import { LastYearDuesNotice } from "@/components/LastYearDuesNotice";
import { PaperPage } from "@/components/PaperView";
import { Alert, Field, PageLoader } from "@/components/ui";
import { useYearAccess } from "@/context/SocietyAccess";
import { balanceSlips, slipList, slipPapers } from "@/lib/balanceSlips";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";
import { getFinancialYearRange, hasAnyDemand } from "@/lib/memberDues";
import { unnamedDues } from "@/lib/noDues";
import { useAccounts, usePreviousStatements } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

/** A slip for each flat with its balance on a day, to sign and give back, and the list to tick them off. */
export default function BalanceSlipsPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const { canEdit } = useYearAccess();
  const data = useYearData(societyId, yearId);
  const last = usePreviousStatements(data);
  const accounts = useAccounts(data);
  const [now] = useState(() => Date.now());
  const [typedDate, setTypedDate] = useState<string | null>(null);
  const [onlySome, setOnlySome] = useState(false);
  const [ticked, setTicked] = useState<string[]>([]);

  if (!data.ready || !data.year) return <div className="page">{data.error ? <Alert tone="danger">{data.error}</Alert> : <PageLoader />}</div>;

  const { societyNow: society, members, statements } = data;
  const yearLabel = data.year.year || "";
  const range = getFinancialYearRange(yearLabel);
  const begun = !!range && range.start <= now;
  const dateText = typedDate ?? (range ? formatDate(Math.min(range.end - 1, now)) : "");
  const day = parseDDMMYYYY(dateText);
  const dateProblem =
    day === null
      ? "Choose a date."
      : range && (day < range.start || day >= range.end)
        ? `Choose a date in FY ${yearLabel}. For another year, open that year.`
        : day > now
          ? "Choose today or an earlier date: what will be owed later isn't known yet."
          : "";
  const all = begun && day !== null && !dateProblem ? balanceSlips({ society, yearLabel, members, statements }, day) : [];
  const slips = onlySome ? all.filter((s) => ticked.includes(s.memberId)) : all;
  const unnamed = all.length && accounts && day !== null ? unnamedDues(accounts, day) : 0;
  const options = { society, yearLabel, day: day ?? now, printed: now };
  const pages = slipPapers(slips, options);

  return (
    // Set a little closer than a letter, so that three slips fit on a page; room to write in the list's last column.
    <div className="sm:[&_.paper-facts]:grid-cols-[9.5rem_1fr]! print:[&_.paper]:text-[10pt]! print:[&_.paper>div]:space-y-2! [&_th:last-child]:w-[22%]">
      <PaperPage
        title="Balance slips"
        description="What each flat owes on a day, for the member to sign and give back. Best given out in the first week of April, before the accounts are closed."
        back={{ href: `${base}/papers`, label: "Letters & papers" }}
        papers={slips.length && !onlySome ? [...pages, slipList(slips, options)] : pages}
      >
        {!begun ? (
          <Alert tone="info" title="There is nothing to show yet">
            {range ? `FY ${yearLabel} begins on ${formatDate(range.start)}. For an earlier day, open its year.` : "This financial year's dates couldn't be read."}
          </Alert>
        ) : (
          <>
            <div className="mb-6 empty:hidden">
              <LastYearDuesNotice societyId={societyId} yearId={yearId} data={data} last={last} />
            </div>
            {unnamed > 0 && (
              <div className="mb-6">
                <Alert tone="info" title={`${formatMoney(unnamed)} of last year's dues is in the books without names`}>
                  So it is on no slip, and a flat that owes some of it owes more than its slip says. If you know whose it is, enter it in{" "}
                  <Link href={`${base}/ledger`} className="link">
                    Each member&apos;s account
                  </Link>{" "}
                  first.
                </Alert>
              </div>
            )}
            <div className="card mb-6 grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
              <Field label="Balance on" required error={dateProblem || undefined}>
                <DatePicker value={dateText} onChange={setTypedDate} className="w-full" />
              </Field>
              <div>
                <p className="label">Slips for</p>
                <div className="segmented" role="group" aria-label="Slips for">
                  <button type="button" aria-pressed={!onlySome} onClick={() => setOnlySome(false)}>
                    All flats
                  </button>
                  <button type="button" aria-pressed={onlySome} onClick={() => setOnlySome(true)}>
                    Some flats
                  </button>
                </div>
              </div>
              {onlySome && (
                <div className="grid max-h-72 gap-x-4 overflow-y-auto rounded-lg border border-slate-200 p-2 sm:col-span-2 sm:grid-cols-2 lg:grid-cols-3">
                  {all.map((s) => (
                    <label key={s.memberId} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 hover:bg-slate-50">
                      <input
                        type="checkbox"
                        checked={ticked.includes(s.memberId)}
                        onChange={(e) => setTicked(e.target.checked ? [...ticked, s.memberId] : ticked.filter((id) => id !== s.memberId))}
                      />
                      <span>{[s.flat, s.name].filter(Boolean).join(" · ")}</span>
                    </label>
                  ))}
                </div>
              )}
              {!dateProblem && all.length > 0 && (
                <p className="text-sm text-slate-600 sm:col-span-2">
                  {!slips.length
                    ? "Tick the flats."
                    : `${slips.length === 1 ? "1 slip." : `${slips.length} slips, three on a page to cut apart.`}${onlySome ? "" : " The last page is a list to tick off which came back, for the auditor."}`}
                </p>
              )}
            </div>
            {!dateProblem &&
              (!all.length ? (
                <Alert tone="info" title="No members yet">
                  There is a slip for each flat.{" "}
                  <Link href={`/society/${societyId}/members`} className="link">
                    Open Members
                  </Link>
                </Alert>
              ) : (
                !hasAnyDemand(data.demands) && (
                  <div className="mb-6">
                    <Alert tone="warning" title="No charges are set up for this year">
                      So the slips have only old dues and what was paid.{" "}
                      {canEdit && (
                        <Link href={`${base}/demands`} className="link">
                          Open Charges &amp; interest
                        </Link>
                      )}
                    </Alert>
                  </div>
                )
              ))}
          </>
        )}
      </PaperPage>
    </div>
  );
}
