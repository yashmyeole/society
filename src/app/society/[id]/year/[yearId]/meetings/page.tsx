"use client";

import { type ReactNode, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { MeetingDialog } from "@/components/MeetingDialog";
import { SavedNote } from "@/components/SavedNote";
import { Alert, Badge, EmptyState, PageHeader, PageLoader, Section } from "@/components/ui";
import { useYearAccess } from "@/context/SocietyAccess";
import { formatDate } from "@/lib/dateFormat";
import { clockTime, committeeMet, dayAndDate, decisionNumbers, noticeBy, noticeCheck, theMeeting } from "@/lib/meetingPapers";
import { getFinancialYearRange } from "@/lib/memberDues";
import { MEETING_KINDS, type Meeting, type MeetingKind, agmOfAccounts, meetingsBetween, societyRecords, yearOfAccounts } from "@/lib/societyRecords";
import { useYearData } from "@/lib/useYearData";

function Row({ meeting, now, base, onChange }: { meeting: Meeting; now: number; base: string; onChange?: () => void }) {
  const { id, kind, date, time, place, present, decisions, noticeOn } = meeting;
  const toCome = date > now;
  const check = noticeCheck(meeting);
  const by = noticeBy(meeting);
  const name = theMeeting(meeting);
  const numbers = decisionNumbers(decisions);
  const decided = decisions.length === 1 ? "decision" : "decisions";
  const about = [place, present !== null && `${present} present`, numbers && (numbers.startsWith("No") ? `${decided} ${numbers.toLowerCase()}` : `${numbers} ${decided}`)].filter(Boolean);
  return (
    <li className="flex flex-col gap-x-4 gap-y-2 px-4 py-3 sm:flex-row sm:items-center sm:px-5">
      <p className="sm:w-44 sm:shrink-0">
        <span className="font-semibold text-slate-900">{dayAndDate(date)}</span>
        {time && <span className="ml-2 text-sm text-slate-600 sm:ml-0 sm:block">{clockTime(time)}</span>}
      </p>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 font-medium text-slate-900">
          {MEETING_KINDS[kind]}
          {kind === "agm" && ` on the accounts of FY ${yearOfAccounts(meeting)}`}
          {toCome && <Badge tone="blue">To come</Badge>}
        </p>
        {about.length > 0 && <p className="text-sm text-slate-600">{about.join(" · ")}</p>}
        {noticeOn && check ? (
          <p className={`text-sm ${check.ok ? "text-green-800" : "text-amber-800"}`}>
            Notice of {formatDate(noticeOn)}: {check.text}
          </p>
        ) : (
          by !== null && (
            <p className="text-sm text-slate-600">
              {toCome ? `The notice goes out by ${formatDate(by)}.` : "The date of the notice isn't entered."}
            </p>
          )
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Link className="btn btn-secondary btn-sm" href={`${base}/meetings/${id}/notice`} aria-label={`Notice of ${name}`}>
          Notice
        </Link>
        <Link className="btn btn-secondary btn-sm" href={`${base}/meetings/${id}/minutes`} aria-label={`Minutes of ${name}`}>
          Minutes
        </Link>
        {onChange && (
          <button type="button" className="btn btn-secondary btn-sm" aria-label={`Change ${name}`} onClick={onChange}>
            Change
          </button>
        )}
      </div>
    </li>
  );
}

/** The meetings of the year and the annual one its accounts went to, each with its papers. */
export default function MeetingsPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const { canEditSociety } = useYearAccess();
  const data = useYearData(societyId, yearId);
  const [now] = useState(() => Date.now());
  const [open, setOpen] = useState<{ meeting: Meeting | null; kind?: MeetingKind; accountsOf?: string; around: number } | null>(null);
  const [saved, setSaved] = useState("");
  const records = useMemo(() => societyRecords(data.chart), [data.chart]);

  if (!data.ready || !data.year) return <div className="page">{data.error ? <Alert tone="danger">{data.error}</Alert> : <PageLoader />}</div>;

  const label = data.year.year;
  const range = getFinancialYearRange(label);
  if (!range)
    return (
      <div className="page">
        <PageHeader title="Meetings" />
        <Alert tone="info">The meetings go by the financial year, and “{label}” can&apos;t be read as one, for example 2026-2027.</Alert>
      </div>
    );

  const { start, end } = range;
  const own = meetingsBetween(records.meetings, start, end);
  const agm = agmOfAccounts(records.meetings, end);
  // Six months after the year: section 75 of the Act.
  const due = new Date(new Date(end).getFullYear(), 8, 30).getTime();
  const last = noticeBy({ kind: "agm", date: due, agenda: "" });
  const committee = committeeMet({ meetings: records.meetings, start, end, now });
  const add = (kind: MeetingKind, around: number, look = "btn-primary", text = "Add a meeting"): ReactNode =>
    canEditSociety && (
      <button type="button" className={`btn ${look}`} onClick={() => setOpen({ meeting: null, kind, accountsOf: kind === "agm" ? label : "", around })}>
        <Icon name="plus" /> {text}
      </button>
    );
  const row = (meeting: Meeting) => (
    <Row key={meeting.id} meeting={meeting} now={now} base={base} onChange={canEditSociety ? () => setOpen({ meeting, around: meeting.date }) : undefined} />
  );
  const day = now >= start && now < end ? now : start;

  return (
    <div className="page">
      <PageHeader
        title="Meetings"
        description="Enter each meeting once. Its notice, a draft of its minutes and the list for the auditor are made from it."
        actions={
          <>
            {own.length > 0 && (
              <Link className="btn btn-secondary" href={`${base}/meetings/list`}>
                <Icon name="file" /> List for the auditor
              </Link>
            )}
            {own.length > 0 && add("committee", day)}
          </>
        }
      />
      <div className="space-y-6">
        <Section
          flush={!!agm}
          title={`Annual general meeting on the accounts of FY ${label}`}
          description={
            now >= end && (
              <>
                The{" "}
                <Link className="link" href={`${base}/papers/annual-report`}>
                  committee&apos;s yearly report
                </Link>{" "}
                goes to it with the accounts.
              </>
            )
          }
          actions={!agm && now >= end && add("agm", due, "btn-secondary btn-sm", "Add this meeting")}
        >
          {agm ? (
            <ul>{row(agm)}</ul>
          ) : (
            <p className="text-sm text-slate-700">
              {now > due
                ? `It was due by ${formatDate(due)}. If it was held, enter it here.`
                : `Due by ${formatDate(due)}, six months after the year ends (section 75).${last ? ` For a meeting on that day the notice goes out by ${formatDate(last)}.` : ""}`}
            </p>
          )}
        </Section>

        <Section flush={own.length > 0} title={`Meetings in FY ${label}`} description={own.length > 0 && <span className={committee.enough ? "" : "text-amber-800"}>{committee.text}</span>}>
          {own.length ? (
            <ul className="divide-y divide-slate-100">{own.map(row)}</ul>
          ) : (
            <EmptyState
              icon="calendar"
              title="No meeting entered yet"
              description="The auditor asks how often the committee met and when the general meetings were held. Enter what was decided too: it shows that large payments were approved."
              action={add("committee", day)}
            />
          )}
        </Section>
      </div>

      {open && (
        <MeetingDialog
          societyId={societyId}
          yearId={yearId}
          yearLabel={label}
          meeting={open.meeting}
          kind={open.kind}
          accountsOf={open.accountsOf}
          around={open.around}
          records={records}
          members={data.members}
          onClose={() => setOpen(null)}
          onSaved={(note) => {
            setOpen(null);
            setSaved(note);
            data.reload();
          }}
        />
      )}
      {saved && <SavedNote text={saved} onClose={() => setSaved("")} />}
    </div>
  );
}
