"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { PaperPage } from "@/components/PaperView";
import { Alert, PageLoader } from "@/components/ui";
import { useYearAccess } from "@/context/SocietyAccess";
import { formatDate } from "@/lib/dateFormat";
import { meetingsHeld, meetingsList } from "@/lib/meetingPapers";
import { getFinancialYearRange } from "@/lib/memberDues";
import { agmOfAccounts, societyRecords } from "@/lib/societyRecords";
import { useYearData } from "@/lib/useYearData";

/** The year's meetings with their dates and numbers, for the auditor. */
export default function MeetingsListPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const { canEditSociety } = useYearAccess();
  const data = useYearData(societyId, yearId);
  const [now] = useState(() => Date.now());

  if (!data.ready || !data.year) return <div className="page">{data.error ? <Alert tone="danger">{data.error}</Alert> : <PageLoader />}</div>;

  const label = data.year.year;
  const range = getFinancialYearRange(label);
  const { meetings } = societyRecords(data.chart);
  const input = range && { society: data.society, yearLabel: label, meetings, ...range, now };
  const held = input ? meetingsHeld(input) : [];
  const undated = held.filter((m) => (m.kind === "agm" || m.kind === "sgm") && !m.noticeOn);

  return (
    <PaperPage
      title="List of the year's meetings"
      description="The auditor asks for the dates of the general meetings and how many times the committee met (audit form 1, question 5)."
      back={{ href: `${base}/meetings`, label: "Meetings" }}
      papers={input && held.length ? [meetingsList(input)] : []}
      file={[data.society.name, "Meetings", label]}
    >
      {!input || !held.length ? (
        <Alert tone="info" title={`No meeting held in FY ${label} is entered yet`}>
          The list is made from what is entered on the page{" "}
          <Link className="link" href={`${base}/meetings`}>
            Meetings
          </Link>
          .
        </Alert>
      ) : (
        (undated.length > 0 || (now >= input.end && !agmOfAccounts(meetings, input.end))) && (
          <Alert tone="info">
            {undated.length > 0
              ? `The date of the notice isn't entered for the meeting of ${undated.map((m) => formatDate(m.date)).join(", ")}.`
              : `The annual general meeting on the accounts for FY ${label} isn't entered yet.`}
            {canEditSociety && (
              <>
                {" "}
                <Link className="link" href={`${base}/meetings`}>
                  Enter it
                </Link>
              </>
            )}
          </Alert>
        )
      )}
    </PaperPage>
  );
}
