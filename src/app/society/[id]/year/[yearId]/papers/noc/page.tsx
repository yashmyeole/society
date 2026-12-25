"use client";

import { type ReactNode, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { DatePicker } from "@/components/DatePicker";
import { LastYearDuesNotice } from "@/components/LastYearDuesNotice";
import { PaperPage } from "@/components/PaperView";
import { SearchableSelect } from "@/components/SearchableSelect";
import { Alert, Field, PageLoader } from "@/components/ui";
import { parseAmount } from "@/lib/brs";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { decisionOn } from "@/lib/decisions";
import { formatMoney } from "@/lib/format";
import { formatDueBalance, formatMemberLocation, formatMemberOptionLabel, getFinancialYearRange, hasAnyDemand, isMemberOnDate, orderMembersByFlat } from "@/lib/memberDues";
import { type NoObjection, PURPOSES, type Purpose, decidesOn, isAboutTitle, noObjection, timeLimits, usualConditions } from "@/lib/noObjection";
import { otherDuesLastYear, otherFlatsOwing, owedForLetter, unnamedDues } from "@/lib/noDues";
import { type RegisterMember, admissionOf, sharesOfFlat } from "@/lib/registers";
import { yearAsOf } from "@/lib/reports";
import { isMaharashtra } from "@/lib/society";
import { societyRecords } from "@/lib/societyRecords";
import { useAccounts, usePreviousStatements } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

/** What was typed for one member's letter; null: the page proposes it. */
interface Typed {
  purpose: Purpose;
  party: Partial<Record<Purpose, string>>;
  amount: string;
  asked: string;
  no: string | null;
  decided: string | null;
  urgent: boolean;
  loan: "" | "none" | "yes";
  lender: string;
  loanAmount: string;
  /** Conditions that were switched off. */
  off: string[];
  more: string;
}
const NOTHING: Typed = { purpose: "sale", party: {}, amount: "", asked: "", no: null, decided: null, urgent: false, loan: "", lender: "", loanAmount: "", off: [], more: "" };

const HINTS: Partial<Record<Purpose, string>> = {
  sale: "No buyer yet? Leave it empty.",
  rent: "No tenant yet? Leave it empty.",
  other: "In a few words, e.g. repairs in the kitchen from 10/01/2027 to 25/01/2027.",
};
const NO_DATE = "Enter the date (dd/mm/yyyy).";
/** A resolution of the last three months can be about a letter whose day of asking isn't entered. */
const RECENT = 92 * 86400000;

/** The society's letter that it has no objection to a sale, a loan, a tenant or something else. */
export default function NoObjectionPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const data = useYearData(societyId, yearId);
  if (!data.ready || !data.year) return <div className="page">{data.error ? <Alert tone="danger">{data.error}</Alert> : <PageLoader />}</div>;
  return <Choice societyId={societyId} yearId={yearId} data={data} />;
}

interface Books {
  societyId: string;
  yearId: string;
  data: ReturnType<typeof useYearData>;
}

/** The member, the day, and what is owed on it: worked out here, not again with every letter typed below. */
function Choice({ societyId, yearId, data }: Books) {
  const { year, members } = data;
  const [now] = useState(() => Date.now());
  // The page shows a loader first, so reading the address here is safe.
  const [memberId, setMemberId] = useState(() => new URLSearchParams(window.location.search).get("member") || "");
  const [typedDate, setTypedDate] = useState<string | null>(null);

  const label = year?.year || "";
  const range = getFinancialYearRange(label);
  const lastDay = yearAsOf(label, now);
  const dateText = typedDate ?? formatDate(lastDay);
  const date = parseDDMMYYYY(dateText);
  const dateProblem = !date
    ? NO_DATE
    : range && (date < range.start || date >= range.end)
      ? `Choose a day in FY ${label}. For another year, open that year.`
      : date > now
        ? "Choose today or an earlier day: what will be owed later isn't known yet."
        : undefined;
  const on = date && !dateProblem ? date : lastDay;

  const list = orderMembersByFlat(members).filter((m) => isMemberOnDate(m, on));
  const member = list.find((m) => m.id === memberId);
  const last = usePreviousStatements(data);
  const accounts = useAccounts(data);
  const lastYearOpen = !!member && !!otherDuesLastYear(data, last, member.id, now);
  return (
    <Letter
      societyId={societyId}
      yearId={yearId}
      data={data}
      now={now}
      on={dateProblem ? null : on}
      member={member}
      dues={member && hasAnyDemand(data.demands) && !lastYearOpen ? owedForLetter(data, member.id, on) : null}
      lastYearOpen={lastYearOpen}
      unnamed={accounts ? unnamedDues(accounts, on) : 0}
      others={member ? otherFlatsOwing(data, member, on) : []}
      notice={
        <div className="mb-4 empty:hidden">
          <LastYearDuesNotice societyId={societyId} yearId={yearId} data={data} last={last} />
        </div>
      }
      picker={
        list.length ? (
          <Field label="Member" required>
            <SearchableSelect value={member?.id || ""} onChange={setMemberId} options={list.map((m) => ({ value: m.id, label: formatMemberOptionLabel(m) }))} placeholder="Choose a member" searchPlaceholder="Flat or name" />
          </Field>
        ) : (
          <p className="text-sm text-slate-600">No member is entered yet.</p>
        )
      }
      day={
        <Field label="Date of the letter" required error={dateProblem}>
          <DatePicker value={dateText} onChange={setTypedDate} className="w-full" />
        </Field>
      }
    />
  );
}

function Letter({
  societyId,
  yearId,
  data,
  now,
  on,
  member,
  dues,
  lastYearOpen,
  unnamed,
  others,
  notice,
  picker,
  day,
}: Books & {
  now: number;
  /** The day of the letter; null while it is wrong. */
  on: number | null;
  member: RegisterMember | undefined;
  dues: ReturnType<typeof owedForLetter>;
  /** Last year's dues of this member aren't what this year starts with, so what is owed can't be said. */
  lastYearOpen: boolean;
  /** Last year's dues without names: some of it can be this member's, so what is owed can't be said either. */
  unnamed: number;
  /** Other flats in the same name that owe something. */
  others: ReturnType<typeof otherFlatsOwing>;
  notice: ReactNode;
  picker: ReactNode;
  day: ReactNode;
}) {
  const base = `/society/${societyId}/year/${yearId}`;
  const { societyNow: society, year, nextYear, members } = data;
  const owed = unnamed ? null : (dues?.owed ?? null);
  const [typed, setTyped] = useState<Record<string, Typed>>({});

  const title = "No-objection letter";
  const description = (
    <>
      For a member who sells, takes a loan on the flat or gives it on rent. For a letter only about money, open{" "}
      <Link href={`${base}/no-dues`} className="link">
        No dues letter
      </Link>
      .
    </>
  );
  const back = { href: `${base}/papers`, label: "Letters & papers" };
  if (!member) {
    return (
      <PaperPage title={title} description={description} back={back} papers={[]}>
        {notice}
        <div className="card grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 sm:p-5">
          {picker}
          {day}
        </div>
      </PaperPage>
    );
  }

  const place = formatMemberLocation(member);
  const form = typed[member.id] ?? NOTHING;
  const set = (change: Partial<Typed>) => setTyped((all) => ({ ...all, [member.id]: { ...form, ...change } }));
  const { purpose } = form;

  // ---- what was typed ----------------------------------------------------------

  const askedOn = parseDDMMYYYY(form.asked);
  const askedProblem = !form.asked ? undefined : !askedOn ? NO_DATE : on && askedOn > on ? "The letter is dated before this day." : undefined;
  const until = on ?? now;
  /** One from before this application, or an old one when that day isn't known, was about another matter. */
  const from = Math.max(member.joinDate ?? admissionOf(member) ?? 0, askedOn ?? until - RECENT);
  const proposed = decisionOn(societyRecords(data.chart).meetings, ["committee"], (words) => decidesOn(purpose, words), member, { from, until });
  const noText = form.no ?? proposed?.no ?? "";
  const decidedText = form.decided ?? (proposed ? formatDate(proposed.date) : "");
  const decidedOn = parseDDMMYYYY(decidedText);
  const decidedProblem = !decidedText ? undefined : !decidedOn ? NO_DATE : on && decidedOn > on ? "The letter is dated before this day." : undefined;
  const decision = form.urgent || decidedProblem ? null : decidedOn;
  const limits = askedOn && !askedProblem ? timeLimits(askedOn, decision) : null;

  const holder = sharesOfFlat(member, members);
  const loan: NoObjection["loan"] = form.loan === "yes" ? { lender: form.lender.trim(), amount: parseAmount(form.loanAmount) || null } : form.loan || null;
  const usual = usualConditions(purpose, loan);
  const papers = !on || askedProblem || (decidedProblem && !form.urgent)
    ? []
    : [
        noObjection({
          society,
          member,
          holder,
          date: on,
          purpose,
          party: (form.party[purpose] || "").trim(),
          amount: parseAmount(form.amount) || null,
          askedOn,
          decided: form.urgent ? "later" : { no: noText.trim(), date: decidedOn },
          loan,
          owed,
          interest: dues?.interest,
          thisFlatOnly: others.length > 0,
          conditions: [...usual.filter((c) => !form.off.includes(c)), form.more.trim()].filter(Boolean),
        }),
      ];

  // ---- what is missing ----------------------------------------------------------

  const range = getFinancialYearRange(year?.year);
  const { memberNo } = member.register || {};
  const shares = holder?.register;
  const lacking = [!memberNo && "the member's number", isAboutTitle(purpose) && !(shares?.shareCertificateNo && shares.shares && shares.shareFrom != null && shares.shareTo != null) && "the share certificate with its numbers"].filter(Boolean);
  const earlier = [];
  for (let m = members.find((x) => x.id === member.previousMemberId); m && earlier.length < members.length; m = members.find((x) => x.id === m?.previousMemberId)) earlier.push(m);
  const missing: Array<[text: string, href?: string, link?: string] | false | null | undefined> = [
    !!range && range.end <= now && [`FY ${year?.year} is over, so the letter is of its last day.`, nextYear ? `/society/${societyId}/year/${nextYear.id}/papers/noc?member=${member.id}` : undefined, `For a letter of today, open FY ${nextYear?.year}`],
    lastYearOpen && [`Last year's dues of ${member.name} aren't settled in this year's books yet (see above), so what is owed is a line to fill in.`, `${base}/ledger?member=${encodeURIComponent(member.id)}`, "Each member's account"],
    !hasAnyDemand(data.demands) && ["No charges are entered for this year, so what is owed is a line to fill in.", `${base}/demands`, "Charges & interest"],
    unnamed > 0 && [
      `${formatMoney(unnamed)} of last year's dues is in the books without names, so what ${member.name} owes is a line to fill in.${dues ? ` Their own account shows: ${formatDueBalance(dues.owed)}.` : ""}`,
      `${base}/last-year`,
      "Last year's figures",
    ],
    others.length > 0 && [
      `Another flat in the name of ${member.name} owes the society: ${others.map((o) => `${formatMemberOptionLabel(o.member)}, ${formatMoney(o.owed)}`).join("; ")}.${place ? ` This letter is only about flat ${place}.` : ""}`,
      `${base}/ledger`,
      "Each member's account",
    ],
    lacking.length > 0 && [`The register doesn't have ${lacking.join(" and ")}, so there is a line to fill in.`, `${base}/registers`, "Registers"],
    isAboutTitle(purpose) && !!holder && holder.id !== member.id && [`The shares of this flat are still in the name of ${holder.name}.`, `${base}/registers`, "Registers"],
    ...earlier.map((m): [string, string, string] | false => {
      const still = data.statements.get(m.id)?.dueAsOfToday ?? 0;
      return still >= 0.005 && [`The earlier owner, ${m.name}, still owes ${formatMoney(still)} for this flat. The letter speaks only of what ${member.name} owes.`, `${base}/ledger`, "Each member's account"];
    }),
    !!limits && !form.urgent && (decision ? limits.tell : limits.decide) < now && [`${decision ? `The answer was due by ${formatDate(limits.tell)}` : `The 30 days to decide were over on ${formatDate(limits.decide)}`}. A member who gets no answer may appeal to the Registrar.`],
    !!society.state && !isMaharashtra(society.state) && [`The time limits are those of Maharashtra; the society's state is ${society.state}.`, `/society/${societyId}`, "Society details"],
  ];
  const notes = missing.filter((m): m is [string, string?, string?] => !!m);

  const input = (name: string, key: "amount" | "lender" | "loanAmount" | "more", placeholder?: string) => (
    <Field label={name} htmlFor={`noc-${key}`}>
      <input id={`noc-${key}`} className="input" inputMode={placeholder === "0.00" ? "decimal" : undefined} placeholder={placeholder} value={form[key]} onChange={(e) => set({ [key]: e.target.value })} />
    </Field>
  );

  return (
    <PaperPage title={title} description={description} back={back} papers={papers} file={[society.name, title, place || member.name]}>
      {notice}
      <div className="card mb-4 grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 sm:p-5">
        {picker}
        <Field label="What for" htmlFor="noc-purpose">
          <select id="noc-purpose" className="input" value={purpose} onChange={(e) => set({ purpose: e.target.value as Purpose })}>
            {PURPOSES.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label={PURPOSES.find((p) => p.key === purpose)?.party || ""}
          htmlFor="noc-party"
          hint={HINTS[purpose]}
        >
          <input id="noc-party" className="input" value={form.party[purpose] || ""} onChange={(e) => set({ party: { ...form.party, [purpose]: e.target.value } })} />
        </Field>
        {purpose === "loan" && input("Loan asked for (₹)", "amount", "0.00")}
        <Field
          label="Asked for on"
          error={askedProblem}
          hint={
            !limits
              ? "From this day the committee has 30 days to decide, and 15 more to answer."
              : decision
                ? `To be decided by ${formatDate(limits.decide)}. Decided on ${formatDate(decision)}, so answer by ${formatDate(limits.tell)} (section 154B-27).`
                : `Decide by ${formatDate(limits.decide)} and answer by ${formatDate(limits.tell)} (section 154B-27).`
          }
        >
          <DatePicker value={form.asked} onChange={(asked) => set({ asked })} className="w-full" />
        </Field>
        {day}
        {!form.urgent && (
          <>
            <Field label="Committee's resolution no." htmlFor="noc-resolution" hint={proposed && form.no === null ? "From Meetings." : undefined}>
              <input id="noc-resolution" className="input" value={noText} onChange={(e) => set({ no: e.target.value })} />
            </Field>
            <Field label="Date of that meeting" error={decidedProblem} hint={proposed && form.decided === null ? "From Meetings." : undefined}>
              <DatePicker value={decidedText} onChange={(decided) => set({ decided })} className="w-full" />
            </Field>
          </>
        )}
        <label className="flex items-start gap-2 text-sm text-slate-700 sm:col-span-2">
          <input type="checkbox" className="mt-1" checked={form.urgent} onChange={(e) => set({ urgent: e.target.checked })} />
          Urgent: the Chairman and the Secretary sign now, and the committee confirms it at its next meeting
        </label>
        {isAboutTitle(purpose) && (
          <Field label="Loan already on this flat" htmlFor="noc-loan" hint="As the society's papers show, e.g. an earlier letter from a bank.">
            <select id="noc-loan" className="input" value={form.loan} onChange={(e) => set({ loan: e.target.value as Typed["loan"] })}>
              <option value="">Not looked up: a line to fill in</option>
              <option value="none">None</option>
              <option value="yes">Yes</option>
            </select>
          </Field>
        )}
        {isAboutTitle(purpose) && form.loan === "yes" && (
          <>
            {input("Who gave that loan", "lender")}
            {input("Amount of that loan (₹)", "loanAmount", "0.00")}
          </>
        )}
        <fieldset className="space-y-2 sm:col-span-2">
          <legend className="label">Conditions</legend>
          {usual.map((c) => (
            <label key={c} className="flex items-start gap-2 text-sm text-slate-700">
              <input type="checkbox" className="mt-1" checked={!form.off.includes(c)} onChange={(e) => set({ off: e.target.checked ? form.off.filter((x) => x !== c) : [...form.off, c] })} />
              {c}
            </label>
          ))}
        </fieldset>
        <div className="sm:col-span-2">{input("One more condition", "more", "e.g. This letter is valid for three months.")}</div>
      </div>

      {on && owed !== null && owed >= 0.005 && (
        <div className="mb-4">
          <Alert tone="warning" title={`${member.name} owes ${formatMoney(owed)} on ${formatDate(on)}`}>
            {dues?.interest && `With ${formatMoney(dues.interest.amount)} of interest of the month up to that day, which the books charge on ${formatDate(dues.interest.chargedOn)}. `}
            The letter says so and holds only when it is paid. The society may also wait with the letter until then.{" "}
            <Link href={`${base}/ledger`} className="link">
              Each member&apos;s account
            </Link>
          </Alert>
        </div>
      )}
      {notes.length > 0 && (
        <div className="mb-4">
          <Alert tone="info">
            <ul className="space-y-1">
              {notes.map(([words, href, link]) => (
                <li key={words}>
                  {words}{" "}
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
    </PaperPage>
  );
}
