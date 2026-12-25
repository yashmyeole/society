"use client";

import { useParams, useSearchParams } from "next/navigation";
import { AgreementTab } from "@/components/audit/AgreementTab";
import { PapersTab } from "@/components/audit/PapersTab";
import { QuestionsTab } from "@/components/audit/QuestionsTab";
import { RemarksTab } from "@/components/audit/RemarksTab";
import type { AuditTabProps } from "@/components/audit/types";
import { Alert, PageHeader, PageLoader } from "@/components/ui";
import { useYearAccess } from "@/context/SocietyAccess";
import { societyRecords } from "@/lib/societyRecords";
import { chartFor, useAccounts, usePreviousAccounts } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

const TABS = [
  { key: "agree", label: "Do the books agree?", Tab: AgreementTab },
  { key: "papers", label: "Papers to hand over", Tab: PapersTab },
  { key: "questions", label: "Auditor's questions", Tab: QuestionsTab },
  { key: "remarks", label: "Audit remarks", Tab: RemarksTab },
];

/** What the statutory auditor needs besides the accounts, in the order it is used. */
export default function AuditPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const { canEditSociety } = useYearAccess();
  const data = useYearData(societyId, yearId, { bank: "earlier" });
  const accounts = useAccounts(data);
  const previous = usePreviousAccounts(data);
  // Not window.location: when a link of another page opens this one, that still has the other page's address.
  const asked = useSearchParams().get("tab");
  const { key: tab, Tab } = TABS.find((t) => t.key === asked) || TABS[0];
  const open = (next: string) => window.history.replaceState(null, "", `${window.location.pathname}?tab=${next}`);

  if (!data.ready || !data.year || !accounts) return <div className="page">{data.error ? <Alert tone="danger">{data.error}</Alert> : <PageLoader />}</div>;

  const props: AuditTabProps = {
    societyId,
    yearId,
    base: `/society/${societyId}/year/${yearId}`,
    data,
    accounts,
    previous,
    chart: chartFor(data),
    // Always from the society as it is now: a locked year's own setup has none.
    records: societyRecords(data.chart),
    canEdit: canEditSociety,
  };
  return (
    <div className="page">
      <div className="no-print">
        <PageHeader title="For the auditor" description={`What the auditor asks for besides the accounts of FY ${data.year.year}: checks, papers, answers, and the reply to the remarks.`} />
        <div className="segmented mb-6 max-w-full overflow-x-auto" role="tablist" aria-label="For the auditor">
          {TABS.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => open(t.key)} className="shrink-0">
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <Tab {...props} />
    </div>
  );
}
