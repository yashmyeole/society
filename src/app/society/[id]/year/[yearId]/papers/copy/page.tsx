"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { SavedNote } from "@/components/SavedNote";
import { Alert, PageHeader, PageLoader } from "@/components/ui";
import { fdsOfBooks } from "@/lib/accounts";
import { booksCopy } from "@/lib/booksCopy";
import { formatDate } from "@/lib/dateFormat";
import { getFinancialYearRange } from "@/lib/memberDues";
import { societyRecords } from "@/lib/societyRecords";
import { downloadTables, fileName } from "@/lib/tableExcel";
import { chartFor, useAccounts, usePreviousAccounts } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

/** When the last copy of a year was made on this computer; 0: never, or the browser doesn't keep it. */
const madeKey = (yearId: string) => `booksCopy:${yearId}`;
const readMade = (yearId: string): number => {
  try {
    return Number(window.localStorage.getItem(madeKey(yearId))) || 0;
  } catch {
    return 0;
  }
};
const keepMade = (yearId: string, at: number) => {
  try {
    window.localStorage.setItem(madeKey(yearId), String(at));
  } catch {
    // Private browsing: shown for this visit only.
  }
};

/** Every entry, account and list of the year in one Excel file, to keep outside the app. */
export default function FullCopyPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  // A cheque can be on its way since an earlier year, and the tax deducted in March is paid in the next.
  const data = useYearData(societyId, yearId, { bank: "all" });
  const accounts = useAccounts(data);
  const previousAccounts = usePreviousAccounts(data);
  const chart = chartFor(data);
  const [now] = useState(() => Date.now());
  const [made, setMade] = useState(() => (typeof window === "undefined" ? 0 : readMade(yearId)));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");

  if (!data.ready || !data.year) return <div className="page">{data.error ? <Alert tone="danger">{data.error}</Alert> : <PageLoader />}</div>;

  const { year } = data;
  const label = `FY ${year.year}`;
  const range = getFinancialYearRange(year.year);
  const begun = !!range && range.start <= now;

  const make = async () => {
    if (!accounts) return;
    setBusy(true);
    setError("");
    setSaved("");
    // The button says so before the work holds up the page for a moment.
    await new Promise((shown) => setTimeout(shown, 50));
    try {
      const at = Date.now();
      const tables = booksCopy({
        ...data,
        year,
        chart,
        // A locked year goes on with the deposits it was locked with.
        fds: fdsOfBooks(chart, data.fds),
        records: societyRecords(data.chart),
        accounts,
        previousAccounts,
        now: at,
      });
      const file = fileName(data.society.name || "Society", "Full copy of the books", year.year, formatDate(at).replace(/\//g, "-"));
      await downloadTables(tables, file);
      keepMade(yearId, at);
      setMade(at);
      setSaved(file);
    } catch (e) {
      console.error("Error making the full copy:", e);
      setError("The file couldn't be made. Please refresh the page and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <PageHeader
        title="Full copy of the books"
        description={`One Excel file with everything in ${label}, to keep outside this app. Make one on 31 March, one after the audit, and one before the committee changes.`}
        back={{ href: `/society/${societyId}/year/${yearId}/papers`, label: "Letters & papers" }}
      />
      {!begun || !accounts ? (
        <Alert tone="info" title={`${label} hasn't begun yet`}>
          Open the year whose books you want to copy.
        </Alert>
      ) : (
        <div className="card max-w-3xl space-y-4 p-4 sm:p-5">
          <p className="text-slate-700">
            In the file: all entries, the final accounts, the ledger of every account, the members with their shares and their own accounts, charges, opening balances, adjustments, deposits, assets, funds,
            vendors and TDS, the bank check, the budget, meetings and audit remarks. Its first sheet lists them, with the closing balances.
          </p>
          {error && <Alert tone="danger">{error}</Alert>}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <button type="button" className="btn btn-primary" disabled={busy} onClick={make}>
              <Icon name="download" /> {busy ? "Making the file…" : "Make the full copy (Excel)"}
            </button>
            <p className="text-sm text-slate-600">
              {made ? (
                <>
                  Last made on this computer: <strong className="text-slate-900">{formatDate(made)}</strong>
                </>
              ) : (
                "None was made on this computer yet."
              )}
            </p>
          </div>
          <p className="hint">Copy it to a pen drive and keep it with the society&apos;s papers: members&apos; phone numbers and nominees are in it.</p>
        </div>
      )}
      {saved && <SavedNote text={`Saved in your Downloads folder: ${saved}`} onClose={() => setSaved("")} />}
    </div>
  );
}
