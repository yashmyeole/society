"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { DatePicker } from "@/components/DatePicker";
import { DocumentHeader, SignatureBlock } from "@/components/DocumentHeader";
import { Icon } from "@/components/Icon";
import { LastYearDuesNotice } from "@/components/LastYearDuesNotice";
import { SearchableSelect } from "@/components/SearchableSelect";
import { Alert, Field, PageHeader, PageLoader } from "@/components/ui";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";
import { formatDueBalance, formatMemberLocation, formatMemberOptionLabel, getFinancialYearRange, hasAnyDemand, isStatementRelevant, orderMembersByFlat } from "@/lib/memberDues";
import { notPaid, otherDuesLastYear, otherFlatsOwing, owedForLetter, paidText, unnamedDues } from "@/lib/noDues";
import { useAccounts, usePreviousStatements } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

/** A letter that a member owes the society nothing on a day: printed only when that is so. */
export default function NoDuesPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const data = useYearData(societyId, yearId);
  const [now] = useState(() => Date.now());
  const [memberId, setMemberId] = useState("");
  const [typedDate, setTypedDate] = useState<string | null>(null);
  /** The member of whom it was ticked that none of the dues without names are theirs. */
  const [notTheirs, setNotTheirs] = useState("");

  const range = getFinancialYearRange(data.year?.year);
  const lastDay = range ? Math.min(range.end - 1, now) : now;
  const dateText = typedDate ?? formatDate(lastDay);
  const date = parseDDMMYYYY(dateText);
  const dateProblem =
    date === null
      ? "Choose a date."
      : range && (date < range.start || date >= range.end)
        ? `Choose a date in FY ${data.year?.year}. For another year, open that year.`
        : date > now
          ? "Choose today or an earlier date: what will be owed later isn't known yet."
          : "";

  const members = useMemo(
    () =>
      orderMembersByFlat(data.members).filter((m) => {
        const s = data.statements.get(m.id);
        return !!s && isStatementRelevant(s, data.year?.year);
      }),
    [data.members, data.statements, data.year],
  );
  const member = members.find((m) => m.id === memberId);
  const last = usePreviousStatements(data);
  const accounts = useAccounts(data);
  const { owed = null, interest = null } = (member && date !== null && !dateProblem && owedForLetter(data, member.id, date)) || {};
  const lastYear = member ? otherDuesLastYear(data, last, member.id, now) : null;
  const nothing = owed !== null && owed < 0.005 && !lastYear;
  const unnamed = nothing && accounts && date !== null ? unnamedDues(accounts, date) : 0;
  const clear = nothing && (!unnamed || notTheirs === memberId);

  if (data.loading) return <div className="page"><PageLoader /></div>;
  if (data.error) {
    return (
      <div className="page">
        <Alert tone="danger">{data.error}</Alert>
      </div>
    );
  }

  const flat = member ? formatMemberLocation(member) : "";
  const left = !!member?.exitDate && date !== null && member.exitDate <= date;
  const others = member && owed !== null && date !== null && hasAnyDemand(data.demands) ? otherFlatsOwing(data, member, date) : [];
  /** Another flat of theirs owes: the letter then says for which flat it is. */
  const thisFlatOnly = others.length > 0 && !!flat;
  // What was given up: this year's and last year's from the member's account, that of older years as it was entered.
  const [own, before] = [data.statements, last?.statements].map((s) => (member ? s?.get(member.id) : undefined));
  const otherYears = data.societyYears.filter((y) => !(own && y.id === data.year?.id) && !(before && y.id === data.previousYear?.id));

  return (
    <div className="page">
      <div className="no-print">
        <PageHeader
          title="No dues letter"
          description={
            <>
              A letter that a member owes the society nothing. For the society&apos;s consent to a sale, a loan or a tenant, open{" "}
              <Link className="link" href={`${base}/papers/noc${memberId ? `?member=${encodeURIComponent(memberId)}` : ""}`}>
                No-objection letter
              </Link>
              .
            </>
          }
          actions={
            <button type="button" className="btn btn-primary" disabled={!clear} onClick={() => window.print()}>
              <Icon name="printer" /> Print
            </button>
          }
        />
        <div className="card mb-6 grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
          <Field label="Member" required>
            <SearchableSelect
              value={memberId}
              onChange={setMemberId}
              options={members.map((m) => ({ value: m.id, label: formatMemberOptionLabel(m) }))}
              placeholder="Choose a member"
              searchPlaceholder="Flat or name"
            />
          </Field>
          <Field label="Nothing owed as on" required error={dateProblem || undefined}>
            <DatePicker value={dateText} onChange={setTypedDate} className="w-full" />
          </Field>
        </div>
        {hasAnyDemand(data.demands) && (
          <div className="mb-6 empty:hidden">
            <LastYearDuesNotice societyId={societyId} yearId={yearId} data={data} last={last} />
          </div>
        )}
        {!hasAnyDemand(data.demands) ? (
          <Alert tone="warning" title="No charges are set up for this year">
            So it can&apos;t be said what a member owes.{" "}
            <Link href={`${base}/demands`} className="link">
              Open Charges &amp; interest
            </Link>
          </Alert>
        ) : (
          member &&
          owed !== null &&
          !nothing &&
          (lastYear ? (
            <Alert tone="warning" title={`The letter for ${member.name} can't be printed yet`}>
              FY {data.previousYear?.year} closed with {formatDueBalance(lastYear.closing)}
              {lastYear.member.id === member.id ? "" : ` for ${lastYear.member.name}, whose dues were taken over with the flat`}, but this year starts with{" "}
              {formatDueBalance(lastYear.opening)}. So it isn&apos;t sure that nothing is owed. Bring last year&apos;s dues forward first.{" "}
              <Link href={`${base}/ledger?member=${encodeURIComponent(lastYear.member.id)}`} className="link">
                Each member&apos;s account
              </Link>
            </Alert>
          ) : (
            <Alert tone="warning" title={`${member.name} owes ${formatMoney(owed)} on ${formatDate(date as number)}`}>
              {interest &&
                `${owed - interest.amount < 0.005 ? "This is" : `${formatMoney(interest.amount)} of it is`} interest of the month up to that day. The books charge it on ${formatDate(interest.chargedOn)}; until then a payment for it shows as paid in advance. `}
              The letter can be printed when this is paid and entered.{" "}
              <Link href={`${base}/ledger`} className="link">
                Each member&apos;s account
              </Link>
            </Alert>
          ))
        )}
        {member && unnamed > 0 && hasAnyDemand(data.demands) && (
          <div className="mb-6">
            <Alert tone="warning" title={`${formatMoney(unnamed)} of last year's dues is in the books without names`}>
              Does {member.name} owe any of it? Please look in last year&apos;s list of dues. If yes, enter it in{" "}
              <Link href={`${base}/ledger?member=${encodeURIComponent(member.id)}`} className="link">
                Each member&apos;s account
              </Link>
              . If no, tick here, and the letter can be printed.
              <label className="mt-2 flex items-start gap-2 font-medium">
                <input type="checkbox" className="mt-1" checked={notTheirs === memberId} onChange={(e) => setNotTheirs(e.target.checked ? memberId : "")} />
                None of it is owed by {member.name}
              </label>
            </Alert>
          </div>
        )}
        {member && others.length > 0 && (
          <div className="mt-4 mb-6">
            <Alert tone="info" title={`Another flat in the name of ${member.name} owes the society`}>
              {others.map((o) => `${formatMemberOptionLabel(o.member)}: ${formatMoney(o.owed)}`).join("; ")} on {formatDate(date as number)}.
              {flat && ` This letter is only about flat ${flat}.`}
            </Alert>
          </div>
        )}
      </div>

      {member && clear && hasAnyDemand(data.demands) && date !== null && (
        <article className="card print-part mx-auto max-w-3xl p-5 sm:p-8">
          <DocumentHeader society={data.societyNow} title="No dues letter" subtitle={`Date: ${formatDate(now)}`} />
          <div className="mt-8 space-y-4 text-base leading-relaxed text-slate-900">
            <p>
              This is to certify that <strong>{member.name}</strong>, {left ? "former member" : "member"} of this society
              {flat ? (
                <>
                  {left ? " and earlier owner" : " and owner"} of flat <strong className="whitespace-nowrap">{flat}</strong>
                </>
              ) : null}
              , owes the society{" "}
              <strong>
                nothing{thisFlatOnly && <> for flat <span className="whitespace-nowrap">{flat}</span></>} as on {formatDate(date)}
              </strong>
              .
            </p>
            <p>{paidText(owed, notPaid(otherYears, own, member.id, date, before), thisFlatOnly)}</p>
            <p className="text-sm text-slate-600">
              This letter is about money owed to the society only. It is not a permission to sell, transfer or mortgage the
              flat.
            </p>
          </div>
          <div className="mt-10">
            <SignatureBlock society={data.societyNow} />
          </div>
        </article>
      )}
    </div>
  );
}
