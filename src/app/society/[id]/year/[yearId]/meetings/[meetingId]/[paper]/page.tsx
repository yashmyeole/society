"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { MeetingDialog } from "@/components/MeetingDialog";
import { PaperPage } from "@/components/PaperView";
import { SavedNote } from "@/components/SavedNote";
import { Alert, PageLoader } from "@/components/ui";
import { useYearAccess } from "@/context/SocietyAccess";
import { agendaMatters, andList, isGeneral, meetingMinutes, meetingName, meetingNotice, minutesOf, noticeCheck } from "@/lib/meetingPapers";
import { isCurrent } from "@/lib/registers";
import { type Meeting, societyRecords } from "@/lib/societyRecords";
import { useYearData } from "@/lib/useYearData";

/** What prints as a line to fill in by hand. */
const leftOpen = (m: Meeting, minutes: boolean, now: number): string[] => {
  const held = m.date <= now;
  return [
    !m.time.trim() ? "the time" : !minutes && isGeneral(m.kind) && minutesOf(m.time) === null ? "whether the time is am or pm" : "",
    !m.place.trim() ? "the place" : "",
    !agendaMatters(m.agenda).length ? "the agenda" : "",
    !m.noticeOn && (isGeneral(m.kind) || !minutes) ? "the date of the notice" : "",
    minutes && held && m.present === null ? "how many members were present" : "",
    minutes && held && !m.decisions.length ? "the decisions" : "",
  ].filter(Boolean);
};

/** The notice of a meeting (…/notice) or the draft of its minutes (…/minutes). */
export default function MeetingPaperPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const minutes = params.paper === "minutes";
  const base = `/society/${societyId}/year/${yearId}`;
  const { canEditSociety } = useYearAccess();
  const data = useYearData(societyId, yearId);
  const [now] = useState(() => Date.now());
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState("");
  const records = useMemo(() => societyRecords(data.chart), [data.chart]);

  if (!data.ready || !data.year) return <div className="page">{data.error ? <Alert tone="danger">{data.error}</Alert> : <PageLoader />}</div>;

  const meeting = records.meetings.find((m) => m.id === params.meetingId);
  const back = { href: `${base}/meetings`, label: "Meetings" };
  if (!meeting)
    return (
      <PaperPage title={minutes ? "Minutes" : "Notice"} description="" back={back} papers={[]}>
        <Alert tone="info">
          This meeting isn&apos;t entered any more.{" "}
          <Link className="link" href={back.href}>
            See the meetings
          </Link>
        </Alert>
      </PaperPage>
    );

  const input = { society: data.societyNow, meeting, members: data.members.filter((m) => isCurrent(m, meeting.date)).length };
  const general = isGeneral(meeting.kind);
  const missing = leftOpen(meeting, minutes, now);
  const check = minutes ? null : noticeCheck(meeting);
  return (
    <>
      <PaperPage
        title={minutes ? "Draft of the minutes" : "Notice of the meeting"}
        description={
          minutes
            ? `${meetingName(meeting)}. Complete it by hand, or open the Word file and write on.${general ? " The committee settles it within three months and sends it to all members (Model bye-laws, no. 107)." : ""}`
            : `${meetingName(meeting)}. ${general ? "Give it to every member and put one on the notice board." : "Give it to everyone who is to come."}`
        }
        back={back}
        papers={[minutes ? meetingMinutes(input) : meetingNotice(input)]}
        file={[data.societyNow.name, minutes ? "Minutes" : "Notice", meetingName(meeting)]}
        actions={
          canEditSociety && (
            <button type="button" className="btn btn-secondary" onClick={() => setOpen(true)}>
              Change the meeting
            </button>
          )
        }
      >
        <div className="mb-6 space-y-3 empty:hidden">
          {missing.length > 0 && <Alert tone="info">Not entered yet, so it prints as a line to fill in by hand: {andList(missing)}.</Alert>}
          {check && !check.ok && <Alert tone="warning">{check.text}</Alert>}
          {!minutes && meeting.kind === "sgm" && (
            <p className="text-sm text-slate-600">
              Did the members themselves ask for this meeting? Then take out the sentence on adjourning it: without a quorum such a meeting is closed (rule 106C-13).
            </p>
          )}
        </div>
      </PaperPage>
      {open && (
        <MeetingDialog
          societyId={societyId}
          yearId={yearId}
          yearLabel={data.year.year}
          meeting={meeting}
          around={meeting.date}
          records={records}
          members={data.members}
          onClose={() => setOpen(false)}
          onSaved={(note) => {
            setOpen(false);
            setSaved(note);
            data.reload();
          }}
        />
      )}
      {saved && <SavedNote text={saved} onClose={() => setSaved("")} />}
    </>
  );
}
