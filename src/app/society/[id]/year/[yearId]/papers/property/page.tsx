"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { PaperPage } from "@/components/PaperView";
import { SavedNote } from "@/components/SavedNote";
import { FactsDialog } from "@/components/audit/FactsDialog";
import { Alert, PageLoader } from "@/components/ui";
import { useYearAccess } from "@/context/SocietyAccess";
import { ratesOf } from "@/lib/assets";
import { getFinancialYearRange } from "@/lib/memberDues";
import { assetsOfYear, factsMissing, propertyPapers, thingsTyped } from "@/lib/propertyRegister";
import { societyRecords } from "@/lib/societyRecords";
import { chartFor, useAccounts, usePreviousAccounts } from "@/lib/useAccounts";
import { isMaharashtra } from "@/lib/society";
import { useYearData } from "@/lib/useYearData";

/** Land and building in the official Form X-1, and the list of everything else for the yearly check. */
export default function PropertyRegisterPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const { canEditSociety } = useYearAccess();
  const data = useYearData(societyId, yearId);
  const accounts = useAccounts(data);
  const previous = usePreviousAccounts(data);
  const [askFacts, setAskFacts] = useState(false);
  const [note, setNote] = useState("");

  const range = getFinancialYearRange(data.year?.year);
  if (!data.ready || !data.year || !accounts || !range) return <div className="page">{data.error ? <Alert tone="danger">{data.error}</Alert> : <PageLoader />}</div>;

  const chart = chartFor(data);
  const records = societyRecords(data.chart);
  const { facts } = records;
  const assets = assetsOfYear(accounts, chart, ratesOf(chart, data.year, data.previousYear));
  const papers = propertyPapers({
    society: data.society,
    yearLabel: data.year.year,
    start: range.start,
    accounts,
    previous: data.previousYear && previous ? { label: data.previousYear.year, accounts: previous } : null,
    assets,
    facts,
    transactions: data.transactions,
    vendors: data.vendors,
  });
  const missing = factsMissing(facts);
  const noThings = !thingsTyped(facts).length;
  const undepreciated = accounts.yearOver && assets.some((a) => a.worked > 0.004) && !assets.some((a) => a.depreciation > 0.004);
  const assetsLink = (
    <Link href={`${base}/assets`} className="link">
      Assets &amp; depreciation
    </Link>
  );
  const factsLink = canEditSociety ? (
    <button type="button" className="link" onClick={() => setAskFacts(true)}>
      Facts about the society
    </button>
  ) : (
    "Facts about the society"
  );

  return (
    <PaperPage
      title="Property register"
      description="Land and building in the official Form X-1, and a list of everything else for the yearly check."
      back={{ href: `${base}/papers`, label: "Letters & papers" }}
      papers={papers}
      file={[data.society.name, "Property register", data.year.year]}
      actions={
        canEditSociety && (
          <button type="button" className="btn btn-secondary" onClick={() => setAskFacts(true)}>
            <Icon name="edit" /> Facts about the society
          </button>
        )
      }
    >
        {!!data.society.state && !isMaharashtra(data.society.state) && (
          <Alert tone="info" title="The form is Maharashtra's">
            Form X-1 and rule 65 are of Maharashtra; the society&apos;s state is {data.society.state}. Ask the auditor for the form that applies.
          </Alert>
        )}
      {(missing.length > 0 || noThings) && (
        <div className="mb-6">
          <Alert tone="info" title="Some of it is left to fill in by hand">
            {missing.length > 0 && (
              <p>
                Form X-1 has lines to write on for: {missing.join(", ")}. Enter them once in {factsLink}.
              </p>
            )}
            {noThings && (
              <p>
                The list has only what the books name. Enter the chairs, cupboards, fire extinguishers and the like once in {factsLink}, and they are in it every year.
              </p>
            )}
          </Alert>
        </div>
      )}
      {!assets.length && (
        <div className="mb-6">
          <Alert tone="info" title="The books have no fixed assets">
            If the balance sheet should have land, a building, a pump or furniture, add them in {assetsLink}.
          </Alert>
        </div>
      )}
      {undepreciated && (
        <div className="mb-6">
          <Alert tone="warning" title="The year's depreciation isn't in the books yet">
            The values below are those before it. Charge it in {assetsLink}, then print.
          </Alert>
        </div>
      )}
      {askFacts && (
        <FactsDialog
          societyId={societyId}
          yearId={yearId}
          label={data.year.year}
          records={records}
          onClose={() => setAskFacts(false)}
          onSaved={() => {
            setAskFacts(false);
            setNote("Facts about the society saved");
            data.reload();
          }}
        />
      )}
      {note && <SavedNote text={note} onClose={() => setNote("")} />}
    </PaperPage>
  );
}
