"use client";

import { type ReactNode, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { DatePicker } from "@/components/DatePicker";
import { LastYearDuesNotice } from "@/components/LastYearDuesNotice";
import { PaperPage } from "@/components/PaperView";
import { SavedNote } from "@/components/SavedNote";
import { SearchableSelect } from "@/components/SearchableSelect";
import { Alert, EmptyState, Field, PageLoader } from "@/components/ui";
import { useAuth } from "@/context/AuthContext";
import { useYearAccess } from "@/context/SocietyAccess";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { parseAmount } from "@/lib/brs";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { decisionOn, isToRecover } from "@/lib/decisions";
import { formatMoney } from "@/lib/format";
import {
  formatMemberLocation,
  getFinancialYearRange,
  hasAnyDemand,
  interestRateCap,
  isFormerMember,
  isInterestOn,
  isStatementRelevant,
  keepsOldDues,
  normaliseInterest,
  orderMembersByFlat,
} from "@/lib/memberDues";
import type { Paper } from "@/lib/paper";
import {
  NOTICES,
  NOTICE_TITLES,
  type DuesBooks,
  type Notice,
  type NoticeDates,
  type NoticeMark,
  type RecoveryCase,
  accountPaper,
  decidedSince,
  defaultOf,
  duesOn,
  formFigures,
  listOfPapers,
  noticePaper,
  noticesSent,
  oldDues,
  payByFor,
  proposedDates,
  rateToCome,
  resolutionPapers,
} from "@/lib/recoveryPapers";
import { ageAll, buildMonthBills, unpaidSince, yearAsOf, yearMonths } from "@/lib/reports";
import { hasPaymentDetails, isMaharashtra } from "@/lib/society";
import { factNumber, societyRecords } from "@/lib/societyRecords";
import { usePreviousStatements } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

type Choice = Notice | "account" | "form" | "resolutions" | "list" | "all";

const CHOICES: Array<{ key: Choice; label: string; /** Notices whose dates it names. */ dates: Notice[] }> = [
  { key: "first", label: "First notice", dates: ["first"] },
  { key: "second", label: "Second notice", dates: ["first", "second"] },
  { key: "final", label: "Final notice", dates: ["first", "second", "final"] },
  { key: "account", label: "Certified account", dates: [] },
  { key: "form", label: "Figures for Form Y-6", dates: ["first", "second", "final"] },
  { key: "resolutions", label: "Resolutions", dates: ["first", "second"] },
  { key: "list", label: "List of papers", dates: [] },
  { key: "all", label: "All together", dates: ["first", "second", "final"] },
];

/** The papers to recover old dues from one member: three notices, then what goes to the Registrar. */
export default function RecoveryPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const data = useYearData(societyId, yearId);
  if (!data.ready || !data.year) return <div className="page">{data.error ? <Alert tone="danger">{data.error}</Alert> : <PageLoader />}</div>;
  return <Recovery societyId={societyId} yearId={yearId} data={data} />;
}

function Recovery({ societyId, yearId, data }: { societyId: string; yearId: string; data: ReturnType<typeof useYearData> }) {
  const base = `/society/${societyId}/year/${yearId}`;
  const { societyNow: society, year, previousYear, nextYear } = data;
  const { user } = useAuth();
  const { canEdit } = useYearAccess();
  const [now] = useState(() => Date.now());
  // The page shows a loader first, so reading the address here is safe.
  const [memberId, setMemberId] = useState(() => new URLSearchParams(window.location.search).get("member") || "");
  const [chosen, setChosen] = useState<Choice | null>(null);
  const [typedDates, setTypedDates] = useState<Partial<Record<Notice, string>>>({});
  const [typedPayBy, setTypedPayBy] = useState<Partial<Record<Notice, string>>>({});
  const [typedDay, setTypedDay] = useState<string | null>(null);
  const [costs, setCosts] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");

  const label = year?.year || "";
  const asOf = yearAsOf(label, now);
  const last = usePreviousStatements(data);
  const thisYear: DuesBooks = { label, statements: data.statements, demands: data.demands, interest: data.interest };
  const lastYear: DuesBooks | null = last && previousYear ? { label: previousYear.year, ...last, interest: normaliseInterest(previousYear.interest) } : null;

  const list = useMemo(() => {
    const relevant = orderMembersByFlat(data.members).flatMap((m) => {
      const s = data.statements.get(m.id);
      return s && isStatementRelevant(s, label) ? [s] : [];
    });
    return oldDues(ageAll(relevant, label, asOf, last?.statements));
  }, [data.members, data.statements, label, asOf, last]);

  const dues = list.find((a) => a.statement.member.id === memberId);
  const member = dues && data.members.find((m) => m.id === memberId);

  /** The last bill that charged the member something, as Bills numbers it. */
  const bill = useMemo(() => {
    if (!member) return null;
    for (const billDate of yearMonths(label).filter((m) => m <= asOf).reverse()) {
      const found = buildMonthBills({
        statements: data.statements,
        orderedMembers: orderMembersByFlat(data.members),
        billDate,
        yearLabel: label,
        demands: data.demands,
        interest: data.interest,
        issued: year?.issuedBills,
        asLocked: keepsOldDues(year),
        now,
      }).find((b) => b.memberId === member.id && b.charges.length > 0);
      if (found) return found;
    }
    return null;
  }, [member, label, asOf, data.statements, data.members, data.demands, data.interest, year, now]);

  const title = "Papers to recover dues";
  const back = { href: `${base}/papers`, label: "Letters & papers" };
  const description = "For a member who doesn't pay: three notices, then the papers for the Registrar. The amounts are those of Pending dues.";

  const lastYearNotice = (
    <div className="mb-4 empty:hidden">
      <LastYearDuesNotice societyId={societyId} yearId={yearId} data={data} last={last} />
    </div>
  );

  if (!list.length) {
    return (
      <PaperPage title={title} description={description} back={back} papers={[]}>
        {lastYearNotice}
        <div className="card">
          <EmptyState
            icon="check"
            title="Nobody has dues older than three months"
            description={hasAnyDemand(data.demands) ? `As on ${formatDate(asOf)}. For newer dues, print a reminder letter from Pending dues.` : "No charges are entered for this year, so nothing is due here."}
            action={
              <Link href={`${base}/${hasAnyDemand(data.demands) ? "defaulters" : "demands"}`} className="btn btn-secondary">
                {hasAnyDemand(data.demands) ? "Pending dues" : "Charges & interest"}
              </Link>
            }
          />
        </div>
      </PaperPage>
    );
  }

  const picker = (
    <Field label="Member" hint={`Dues older than three months, the oldest first: ${list.length} member${list.length === 1 ? "" : "s"}.`}>
      <SearchableSelect
        value={member ? memberId : ""}
        onChange={(id) => {
          setMemberId(id);
          setChosen(null);
          setTypedDates({});
          setTypedPayBy({});
        }}
        options={list.map((a) => ({
          value: a.statement.member.id,
          label: [formatMemberLocation(a.statement.member), a.statement.member.name, formatMoney(a.total), unpaidSince(a, formatDate)].filter(Boolean).join(" · "),
        }))}
        placeholder="Choose the member"
        searchPlaceholder="Flat or name"
      />
    </Field>
  );

  if (!dues || !member) {
    return (
      <PaperPage title={title} description={description} back={back} papers={[]}>
        {lastYearNotice}
        <div className="card p-4 sm:p-5">{picker}</div>
      </PaperPage>
    );
  }

  const records = societyRecords(data.chart);
  const recovery: RecoveryCase = { society, registeredOn: factNumber(records.facts, "registeredOn"), member, year: thisYear, lastYear, asOf };

  // ---- dates -----------------------------------------------------------------

  const reminders = (y: typeof year) => Object.entries((y?.reminders?.[member.id] || {}) as Record<string, NoticeMark>);
  const sent = noticesSent([...reminders(previousYear), ...reminders(year)].map(([, mark]) => mark), dues);
  const parsed = Object.fromEntries(NOTICES.flatMap((n) => (typedDates[n] === undefined ? [] : [[n, parseDDMMYYYY(typedDates[n]) ?? undefined]]))) as Partial<NoticeDates>;
  const known = { ...sent, ...parsed };
  const dates = proposedDates(now, known);

  const choice = chosen ?? NOTICES.find((n) => !sent[n]) ?? "list";
  const { dates: needed } = CHOICES.find((c) => c.key === choice) as (typeof CHOICES)[number];
  const notice = NOTICES.find((n) => n === choice);
  /** A notice needs its dates, so they are proposed; the papers for the Registrar say only when one was sent. */
  const proposing = notice || choice === "all";
  const dateText = (n: Notice) => typedDates[n] ?? (proposing || sent[n] ? formatDate(dates[n]) : "");
  const earliest = getFinancialYearRange((lastYear || thisYear).label)?.start ?? 0;
  const problemOf = (n: Notice): string | undefined => {
    if (!dateText(n) && !proposing) return undefined;
    if (!parseDDMMYYYY(dateText(n))) return "Enter the date (dd/mm/yyyy).";
    if (dates[n] < earliest) return `The books here begin on ${formatDate(earliest)}.`;
    const before = NOTICES[NOTICES.indexOf(n) - 1];
    return before && dateText(before) && dates[n] <= dates[before] ? `After the ${NOTICE_TITLES[before].toLowerCase()} of ${formatDate(dates[before])}.` : undefined;
  };
  const payByText = (n: Notice) => typedPayBy[n] ?? formatDate(payByFor(dates[n]));
  const payBy = notice ? parseDDMMYYYY(payByText(notice)) : null;
  const payByProblem = notice && !payBy ? "Enter the date (dd/mm/yyyy)." : notice && payBy && payBy <= dates[notice] ? "After the date of the notice." : undefined;

  const wantsDay = !notice && choice !== "list";
  const dayText = typedDay ?? formatDate(asOf);
  const day = parseDDMMYYYY(dayText);
  const dayProblem = !day ? "Enter the date (dd/mm/yyyy)." : day > asOf || day < earliest ? `A day from ${formatDate(earliest)} to ${formatDate(asOf)}.` : undefined;
  const cost = Math.max(parseAmount(costs) || 0, 0);

  // ---- papers ----------------------------------------------------------------

  const between = { from: decidedSince(recovery, dues), until: asOf };
  const decisions = {
    committee: decisionOn(records.meetings, ["committee"], isToRecover, member, between),
    general: decisionOn(records.meetings, ["agm", "sgm"], isToRecover, member, between),
  };
  const on = day ?? asOf;
  const ofChoice = (key: Choice): Array<Paper | null> => {
    switch (key) {
      case "account":
        return [accountPaper(recovery, on)];
      case "form":
        return [formFigures(recovery, { day: on, sent: known, costs: cost, bill, decisions, today: now })];
      case "resolutions":
        return resolutionPapers(recovery, on, known, decisions, now);
      case "list":
        return [listOfPapers(recovery, asOf, bill)];
      case "all":
        return CHOICES.flatMap((c) => (c.key === "all" ? [] : ofChoice(c.key)));
      default:
        return [noticePaper(recovery, key, dates, parseDDMMYYYY(payByText(key)) ?? payByFor(dates[key]), decisions.committee)];
    }
  };
  const valid = needed.every((n) => !problemOf(n)) && !payByProblem && (!wantsDay || !dayProblem);
  const papers = valid ? ofChoice(choice).filter((p): p is Paper => !!p) : [];

  // ---- a notice that went out ----------------------------------------------------

  const path = `financialYears/${yearId}/reminders/${member.id}`;
  const flat = [formatMemberLocation(member), member.name].filter(Boolean).join(" ");
  const save = async (updates: Record<string, unknown>, summary: string, note: string, change: { before?: NoticeMark; after?: NoticeMark }) => {
    setSaving(true);
    setError("");
    try {
      await saveChanges(updates, { societyId, yearId, action: change.after ? "send" : "delete", entity: "reminder", entityId: member.id, summary, ...change });
      setSaved(note);
      setChosen(choice);
      data.reload();
    } catch (e) {
      setError(saveErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  const marked = notice && reminders(year).filter(([, mark]) => mark.notice === notice && sent[notice] === dates[notice] && formatDate(mark.at) === formatDate(dates[notice])).at(-1);
  const markSent = (n: Notice) => {
    const mark: NoticeMark = { at: dates[n], via: "letter", byEmail: user?.email || null, total: duesOn(recovery, dates[n]).dues?.total ?? 0, notice: n };
    save({ [`${path}/${newKey(path)}`]: mark }, `${NOTICE_TITLES[n]} of ${formatDate(dates[n])} sent to ${flat}, for ${formatMoney(mark.total || 0)}`, `${NOTICE_TITLES[n]} marked as sent on ${formatDate(dates[n])}.`, { after: mark });
  };
  const unmark = ([key, mark]: [string, NoticeMark]) =>
    save({ [`${path}/${key}`]: null }, `${NOTICE_TITLES[mark.notice as Notice]} of ${formatDate(mark.at)} to ${flat}: not sent after all`, "The notice isn't marked as sent any more.", { before: mark });

  // ---- what is missing -------------------------------------------------------------

  const inAnyOf = (...keys: Choice[]) => keys.includes(choice) || choice === "all";
  const cap = interestRateCap(label);
  // A year that is over, with a rate that was allowed then: the papers claim less for the time to come.
  const toCome = rateToCome(recovery, thisYear, notice ? dates[notice] : now);
  const lower = data.interest.rate <= cap && toCome < data.interest.rate && inAnyOf("first", "second", "final", "form", "resolutions");
  const { address, occupation } = member.register || {};
  const unknown = [inAnyOf("first", "second", "final", "form") && isFormerMember(member, asOf) && !address && "address", inAnyOf("form") && !occupation && "occupation"].filter(Boolean);
  const over = asOf < now;
  const missing: Array<[text: string, href?: string, link?: string] | false | undefined> = [
    over && [`The amounts are those of ${formatDate(asOf)}, the last day of this year.`, nextYear ? `/society/${societyId}/year/${nextYear.id}/papers/recovery?member=${member.id}` : undefined, `Open FY ${nextYear?.year}`],
    !over && notice && dates[notice] > asOf && [`The amounts are those of today. Open this page again on ${formatDate(dates[notice])} and print the notice then.`],
    !!society.state && !isMaharashtra(society.state) && [`These papers name the law of Maharashtra; the society's state is ${society.state}.`, `/society/${societyId}`, "Society details"],
    (notice || choice === "all") && !hasPaymentDetails(society) && ["The society's bank account isn't entered, so “How to pay” has only cheques.", `/society/${societyId}`, "Society details"],
    isInterestOn(data.interest) && data.interest.rate > cap && [`Interest is charged at ${data.interest.rate}% a year; rule 106C-12 allows ${cap}%.`, `${base}/demands`, "Charges & interest"],
    isInterestOn(data.interest) && lower && [`Interest was charged at ${data.interest.rate}% a year, as was allowed then. For the time after the paper it claims ${toCome}%, the most rule 106C-12 allows since 22 June 2026.`],
    inAnyOf("final", "form") && !decisions.committee && ["The committee's resolution on this member isn't under Meetings yet, so its number and date are a line to fill in.", `${base}/meetings`, "Meetings"],
    inAnyOf("form") && !decisions.general && ["The form wants a resolution of the general body too; none on this member is under Meetings yet.", `${base}/meetings`, "Meetings"],
    inAnyOf("resolutions") && !(decisions.committee && decisions.general) && ["Read out the text to adopt at the meeting. Once it is entered under Meetings, it prints here as it was adopted.", `${base}/meetings`, "Meetings"],
    inAnyOf("form") && !recovery.registeredOn && ["The day the society was registered isn't entered, so there is a line to fill in.", `${base}/audit?tab=questions`, "Auditor's questions"],
    unknown.length > 0 && [`The member's ${unknown.join(" and ")} ${unknown.length > 1 ? "aren't" : "isn't"} in the register, so there is a line to fill in.`, `${base}/registers`, "Registers"],
  ];
  const notes = missing.filter((m): m is [string, string?, string?] => !!m);

  const { threeMonths } = defaultOf(recovery, dues);
  const dateField = (heading: string, value: string, set: (text: string) => void, problem?: string, hint?: ReactNode) => (
    <Field key={heading} label={heading} error={problem} hint={hint}>
      <DatePicker value={value} onChange={set} className="w-full" />
    </Field>
  );

  return (
    <PaperPage
      title={title}
      description={description}
      back={back}
      papers={papers}
      file={[society.name, CHOICES.find((c) => c.key === choice)?.label || "", formatMemberLocation(member) || member.name]}
    >
      {lastYearNotice}
      <div className="card mb-4 grid grid-cols-1 gap-4 p-4 sm:p-5 lg:grid-cols-2">
        {picker}
        <div className="space-y-1 text-sm text-slate-600 lg:pt-6">
          <p>
            A member counts as a defaulter three months after the bill or its last day to pay, whichever is later: here{" "}
            <span className="font-semibold text-slate-900">
              {threeMonths < asOf ? "since" : "from"} {formatDate(threeMonths)}
            </span>
            .
          </p>
          <p>
            For a friendly reminder first, print the letter in{" "}
            <Link href={`${base}/defaulters`} className="link">
              Pending dues
            </Link>
            .
          </p>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1" role="tablist" aria-label="Paper">
        {CHOICES.map((c) => (
          <button key={c.key} type="button" role="tab" aria-selected={choice === c.key} className={`btn btn-sm ${choice === c.key ? "bg-white text-slate-900 shadow-sm" : "btn-ghost"}`} onClick={() => setChosen(c.key)}>
            {c.label}
          </button>
        ))}
      </div>

      {choice !== "list" && (
        <div className="card mb-4 grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-4">
          {needed.map((n) =>
            dateField(
              `${NOTICE_TITLES[n]}: date`,
              dateText(n),
              (text) => setTypedDates((d) => ({ ...d, [n]: text })),
              problemOf(n),
              sent[n] === dates[n] ? "Marked as sent." : n === notice ? "The day you send it." : !proposing ? "Empty: a line to fill in." : undefined,
            ),
          )}
          {notice && dateField("To be paid by", payByText(notice), (text) => setTypedPayBy((d) => ({ ...d, [notice]: text })), payByProblem, "15 days is usual.")}
          {wantsDay && dateField("Amounts as on", dayText, setTypedDay, dayProblem)}
          {inAnyOf("form") && (
            <Field label="Postage and other costs (₹)" htmlFor="notice-costs" hint="Of the notices, if you claim them.">
              <input id="notice-costs" className="input" inputMode="decimal" value={costs} onChange={(e) => setCosts(e.target.value)} placeholder="0.00" />
            </Field>
          )}
          {notice && canEdit && valid && dates[notice] <= now && papers.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-4">
              {marked ? (
                <button type="button" className="btn btn-ghost btn-sm" disabled={saving} onClick={() => unmark(marked)}>
                  It wasn&apos;t sent: take the mark off
                </button>
              ) : (
                <>
                  <button type="button" className="btn btn-secondary btn-sm" disabled={saving} onClick={() => markSent(notice)}>
                    Mark as sent on {formatDate(dates[notice])}
                  </button>
                  <p className="text-sm text-slate-600">The next notice then names this day, and Pending dues shows it.</p>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="mb-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      {valid && papers.length === 0 && (
        <div className="mb-4">
          <Alert tone="info">Nothing was owed on that day. Choose a later date.</Alert>
        </div>
      )}
      {notes.length > 0 && (
        <div className="mb-4">
          <Alert tone="info">
            <ul className="space-y-1">
              {notes.map(([text, href, link]) => (
                <li key={text}>
                  {text}{" "}
                  {href && (
                    <Link href={href} className="link">
                      {link}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </Alert>
        </div>
      )}
      {saved && <SavedNote text={saved} onClose={() => setSaved("")} />}
    </PaperPage>
  );
}
