/**
 * The dates a society has to keep for a financial year, worked out from the
 * year's end, the annual meeting and the date on the audit report: accounts,
 * audit, meeting, returns, tax, and the safety checks. What the books and
 * the records show already is marked as done by itself; the rest is marked
 * by hand, with the day and the number on the acknowledgement. The days are
 * those of the Maharashtra Act, Rules and bye-laws, said as a reminder.
 */
import type { FixedDeposit } from "@/lib/accounts";
import { auditOf, monthsLater, replyDue } from "@/lib/auditRemarks";
import { type AuditorDetails, auditorDetails } from "@/lib/auditor";
import { formatDate } from "@/lib/dateFormat";
import { formatMoney, monthName, yearLabelBefore } from "@/lib/format";
import { returnDue } from "@/lib/incomeTax";
import { getFinancialYearRange, startOfDay } from "@/lib/memberDues";
import type { Paper, PaperLine } from "@/lib/paper";
import { type SocietyProfile, isMaharashtra } from "@/lib/society";
import { type DateKept, type SocietyRecords, agmOfAccounts, factNumber, factText, yearKey } from "@/lib/societyRecords";
import type { ExcelCell } from "@/lib/tableExcel";
import { type TdsMonth, returnDueDates, tdsPapers } from "@/lib/tds";

/** Shown as coming up this many days ahead. */
export const SOON = 45;
const DAY = 86400000;

/** "open": past its day in a year nobody is reminded of any more. */
export type DateState = "late" | "open" | "next" | "later" | "unknown" | "done" | "notOurs";

/** What is typed for it: its own day and number, or the one fact it goes by, kept with the audit or the society's details. */
export type Saves = "date" | "report" | "reply" | "insuredTill" | "structuralOn" | "liftOn" | "electedOn";

export const DATE_FIELDS: Record<Saves, { on: string; ref?: string }> = {
  date: { on: "Done on", ref: "Number on the receipt or acknowledgement" },
  report: { on: "Date on the audit report" },
  reply: { on: "Sent on", ref: "Number on the acknowledgement" },
  insuredTill: { on: "Insured until" },
  structuralOn: { on: "Last done on" },
  liftOn: { on: "Last tested on" },
  electedOn: { on: "Elected on" },
};

export interface DateRow {
  id: string;
  what: string;
  /** The last day for it; null while the society hasn't entered what it goes by. */
  by: number | null;
  /** The law behind it, in three words. */
  rule: string;
  note: string;
  /** Can be null when it is done: the day isn't known. */
  doneOn: number | null;
  ref: string;
  state: DateState;
  /** null: nothing to type here, the books say it. */
  saves: Saves | null;
  /** The page of the year it is kept on. */
  link?: { label: string; path: string };
}

export interface DatesInput {
  /** As stored. A year is locked when its audit is over. */
  year: { year?: string; lock?: { lockedAt?: number } | null; auditor?: Partial<AuditorDetails> | null };
  /** The society has a later year in the app. */
  followed: boolean;
  now: number;
  records: SocietyRecords;
  /** Tax deducted from the year's payments (tdsOfYear). */
  tds: TdsMonth[];
  fds: FixedDeposit[];
}

/** A locked year, or one that ended more than two years ago: its list is for looking up, and nothing in it is late. */
export const isQuiet = ({ year, lock }: DatesInput["year"], now: number) => !!lock || monthsLater(getFinancialYearRange(year)?.end ?? 0, 24) <= now;

const NOT_KEPT: DateKept = { doneOn: null, ref: "", notOurs: false };

/**
 * What was marked in this year. What doesn't apply to the society stays so in
 * the years after; but one audit without remarks says nothing about the next.
 */
function keptIn(records: SocietyRecords, label: string) {
  const start = (year: string) => getFinancialYearRange(year)?.start ?? 0;
  const earlier = Object.keys(records.dates)
    .filter((year) => start(year) < start(label))
    .sort((a, b) => start(b) - start(a));
  return (id: string): DateKept => {
    const own = records.dates[yearKey(label)]?.[id];
    if (own) return own;
    const last = id === "formO" ? undefined : earlier.find((year) => records.dates[year][id]);
    return last && records.dates[last][id].notOurs ? { ...NOT_KEPT, notOurs: true } : NOT_KEPT;
  };
}

const depositName = (fd: FixedDeposit) =>
  ["Fixed deposit", fd.number && `no. ${fd.number}`, fd.bank ? `with ${fd.bank}` : `of ${formatMoney(fd.principal)}`].filter(Boolean).join(" ");

const QUARTERS = ["April to June", "July to September", "October to December", "January to March"];

/** The list of a year: what is past its day first, then what comes next, and what is done last. */
export function yearDates({ year, followed, now, records, tds, fds }: DatesInput): DateRow[] {
  const label = year.year || "";
  const range = getFinancialYearRange(label);
  if (!range) return [];
  const { facts } = records;
  const first = new Date(range.start).getFullYear();
  const last = first + 1;
  const on = (day: number, month: number, year: number) => new Date(year, month - 1, day).getTime();
  const daysFrom = (ms: number, days: number) => {
    const d = new Date(ms);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
  };
  const today = startOfDay(now);
  const quiet = isQuiet(year, now);
  const kept = keptIn(records, label);
  const rows: DateRow[] = [];

  /** `seen`: done as far as the books show, with the day where they have it. What the books say is not marked by hand too. */
  const add = (
    row: Pick<DateRow, "id" | "what" | "by" | "rule" | "saves"> & Partial<Pick<DateRow, "note" | "link">>,
    seen: { done: boolean; on?: number | null; ref?: string } = { done: false },
  ) => {
    const own = kept(row.id);
    const marked = row.saves === "date" ? own : NOT_KEPT;
    const state = (): DateState => {
      if (row.saves && own.notOurs) return "notOurs";
      if (seen.done || marked.doneOn) return "done";
      if (row.by !== null && row.by >= today) return row.by < daysFrom(today, SOON + 1) ? "next" : "later";
      return quiet ? "open" : row.by === null ? "unknown" : "late";
    };
    rows.push({ note: "", ...row, doneOn: marked.doneOn ?? seen.on ?? null, ref: marked.ref || seen.ref || "", state: state() });
  };

  // ---- tax deducted from payments: paid when the books have its payment, so it isn't marked here
  const months = tds.filter((m) => m.month >= range.start && m.month < range.end && m.deducted > 0.004);
  const vendors = { label: "Vendors & TDS", path: "/vendors" };
  const tax = (id: string, list: TdsMonth[], by: number, seen?: { done: boolean; on: number }) => {
    if (!list.length) return;
    const left = list.reduce((sum, m) => sum + m.deducted - m.paid, 0);
    add(
      {
        id,
        what: `Payment of the tax deducted in ${list.length === 1 ? monthName(list[0].month) : `${list.length} months`}${seen ? "" : `: ${formatMoney(left)}`}`,
        by,
        rule: "Income-tax Act",
        saves: null,
        link: vendors,
        note: seen ? "" : "Done once the payment is entered under “TDS Paid”.",
      },
      seen,
    );
  };
  const unpaid = months.filter((m) => m.paid + 0.004 < m.deducted);
  const paid = months.filter((m) => !unpaid.includes(m));
  const missed = unpaid.filter((m) => m.dueDate < today);
  tax("tds-late", missed, Math.min(...missed.map((m) => m.dueDate)));
  unpaid.filter((m) => m.dueDate >= today).forEach((m) => tax(`tds-${m.key}`, [m], m.dueDate));
  // One that was paid late keeps its own day beside the day it was paid.
  paid.filter((m) => m.status === "late").forEach((m) => tax(`tds-${m.key}`, [m], m.dueDate, { done: true, on: m.paidOn || 0 }));
  const inTime = paid.filter((m) => m.status !== "late");
  tax("tds-paid", inTime, Math.max(...inTime.map((m) => m.dueDate)), { done: true, on: Math.max(...inTime.map((m) => m.paidOn || 0)) });
  returnDueDates(range.start).forEach(({ due }, i) => {
    const from = new Date(first, 3 + i * 3, 1).getTime();
    const deducted = months.filter((m) => m.month >= from && m.month < monthsLater(from, 3));
    if (!deducted.length) return;
    add({
      id: `tds-q${i + 1}`,
      what: `Statement of tax deducted, ${QUARTERS[i]} ${i === 3 ? last : first} (${tdsPapers(range.start).statement})`,
      by: due,
      rule: "Income-tax Act",
      saves: "date",
      link: vendors,
    });
  });

  // ---- twice in the year: the fire system
  const fireOn = factNumber(facts, "fireOn");
  [
    { id: "fire-jul", month: "July", by: on(31, 7, first) },
    { id: "fire-jan", month: "January", by: on(31, 1, last) },
  ].forEach(({ id, month, by }) => {
    const seen = fireOn !== null && fireCheck(fireOn).id === id && fireCheck(fireOn).year === first;
    add({ id, what: `Fire safety certificate for ${month} (Form B)`, by, rule: "Fire Act", saves: "date" }, { done: seen, on: seen ? fireOn : null });
  });
  if (factText(facts, "staff")) add({ id: "ptax", what: "Profession tax return for the society's own staff", by: on(15, 3, last), rule: "Profession tax", saves: "date" });

  // ---- the accounts of the year, after its end
  const audit = auditOf(records, label, auditorDetails(year.auditor));
  const audited = !!year.lock || !!audit.reportOn;
  add({ id: "accounts", what: "Accounts of the year, signed by the committee", by: on(15, 5, last), rule: "Rule 61", saves: "date" }, { done: audited });
  add(
    { id: "audit", what: "Audit of the accounts", by: on(31, 7, last), rule: "Section 81", saves: "report", note: year.lock && !audit.reportOn ? "The year is locked." : "" },
    { done: audited, on: audit.reportOn },
  );

  const meeting = agmOfAccounts(records.meetings, range.end);
  const held = !!meeting && meeting.date < today;
  const agmOn = meeting ? (held ? meeting.date : null) : kept("agm").doneOn;
  const agmDay = agmOn ?? meeting?.date ?? null;
  const meetings = { label: "Meetings", path: "/meetings" };
  const noticeBy = daysFrom(agmDay ?? on(30, 9, last), -15);
  add(
    {
      id: "notice",
      what: "Notice of the annual meeting, with the accounts",
      by: noticeBy,
      rule: "Bye-law 98",
      saves: meeting ? null : "date",
      link: meetings,
      note: meeting?.noticeOn && meeting.noticeOn > noticeBy ? "Less than 14 clear days before the meeting." : meeting?.noticeOn || agmOn ? "" : "14 clear days before the meeting.",
    },
    // Once the meeting was held there is no notice left to send.
    { done: !!meeting?.noticeOn || !!agmOn, on: meeting?.noticeOn },
  );
  add(
    {
      id: "agm",
      what: "Annual general meeting",
      by: on(30, 9, last),
      rule: "Section 75",
      saves: meeting ? null : "date",
      link: meetings,
      note: !meeting ? "" : !held ? `Called for ${formatDate(meeting.date)}.` : meeting.present === null ? "Enter in Meetings how many were present." : "",
    },
    { done: held, on: held ? meeting.date : null },
  );
  add({ id: "formY", what: "Yearly return to the Registrar (Form Y)", by: on(30, 9, last), rule: "Section 79", saves: "date" });
  add({
    id: "auditorName",
    what: "Next auditor's name and consent, to the Registrar",
    by: daysFrom(agmDay ?? on(30, 9, last), 30),
    rule: "Section 75",
    saves: "date",
    note: "30 days after the annual meeting.",
  });
  // Before the audit is due: as if the report came on the last day for it.
  const replyBy = audit.reportOn ? replyDue(audit.reportOn) : today <= on(31, 7, last) ? on(31, 10, last) : null;
  add(
    {
      id: "formO",
      what: "Reply to the audit remarks (Form O)",
      by: replyBy,
      rule: "Section 82",
      // Its day goes by the report's: that one is asked for first.
      saves: replyBy || audit.sentOn ? "reply" : "report",
      link: { label: "Audit remarks", path: "/audit?tab=remarks" },
      note: audit.sentOn
        ? ""
        : `${replyBy ? "Three months from the date on the audit report." : "First enter the date on the audit report: the reply is due three months from it."} If it has no remarks, ask the auditor whether to send one.`,
    },
    { done: !!audit.sentOn, on: audit.sentOn, ref: audit.ack },
  );
  const usualReturn = on(31, 10, last);
  const returnBy = returnDue(first);
  const lateReturn = on(31, 12, last);
  add({
    id: "itr",
    what: "Income-tax return",
    by: returnBy,
    rule: "Income-tax Act",
    saves: "date",
    note:
      returnBy === null
        ? "The last day for this year was moved; the accountant knows whether the return was filed."
        : returnBy !== usualReturn && today <= returnBy
          ? `The government moved it from ${formatDate(usualReturn)}.`
          : today <= returnBy
            ? "Some years the government gives more time."
            : today <= lateReturn && !kept("itr").doneOn
              ? `It can still be filed until ${formatDate(lateReturn)}, with a fee.`
              : "",
  });

  // ---- what goes by a day of its own and not by the year: in the year that runs, or the last one there is
  if (!quiet && now >= range.start && (now < range.end || !followed)) {
    const till = factNumber(facts, "insuredTill");
    add({
      id: "insurance",
      what: "Insurance of the building",
      by: till,
      rule: "Bye-law 159",
      saves: "insuredTill",
      note: !till ? "" : till < today ? "It has run out." : "Renew it before this day.",
    });

    const built = Number(factText(facts, "completed").match(/\b(?:19|20)\d{2}\b/)?.[0]) || null;
    const checked = factNumber(facts, "structuralOn");
    // Every five years from the building's 15th year, every three from its 30th on.
    const every = checked && built && new Date(checked).getFullYear() + 3 - built >= 30 ? 3 : 5;
    if (checked || !built || built + 15 <= last)
      add({
        id: "structural",
        what: "Structural audit of the building",
        by: checked && monthsLater(checked, every * 12),
        rule: "Bye-law 75",
        saves: "structuralOn",
        note: checked ? `Last one on ${formatDate(checked)}, every ${every} years.` : "Every five years from the building's 15th year, every three after its 30th.",
      });

    const tested = factNumber(facts, "liftOn");
    add({ id: "lift", what: "Yearly test of the lift", by: tested && monthsLater(tested, 12), rule: "Lift Rules", saves: "liftOn", note: tested ? `Last one on ${formatDate(tested)}.` : "" });

    const elected = factNumber(facts, "electedOn");
    const termEnds = elected && monthsLater(elected, 60);
    if (termEnds && termEnds >= today && monthsLater(elected, 54) < monthsLater(now, 6))
      add({
        id: "term",
        what: `Letter to the election authority and the Registrar: the committee's term ends on ${formatDate(termEnds)}`,
        by: monthsLater(elected, 54),
        rule: "Section 73CB",
        saves: "date",
        note: "Six months before it ends.",
      });
    add({
      id: "committee",
      what: "Election of the next committee",
      by: termEnds,
      rule: "Section 154B-19",
      saves: "electedOn",
      note: elected ? `This one was elected on ${formatDate(elected)}; its five years run from its first meeting.` : "A committee is elected for five years.",
    });

    fds
      .filter((fd) => fd.status === "active" && fd.maturityDate && fd.maturityDate < monthsLater(now, 6))
      .forEach((fd) =>
        add({
          id: `fd-${fd.id}`,
          what: `${depositName(fd)} ${fd.maturityDate < today ? "has matured" : "matures"}`,
          by: fd.maturityDate,
          rule: "Fixed deposit",
          saves: null,
          link: { label: "Funds & F.D.s", path: "/funds" },
          note: "Renew it, or enter that it ended.",
        }),
      );
  }

  const order: DateState[] = ["late", "open", "next", "later", "unknown", "done", "notOurs"];
  return rows
    .map((row, i) => ({ row, i }))
    .sort((a, b) => order.indexOf(a.row.state) - order.indexOf(b.row.state) || (a.row.by ?? Infinity) - (b.row.by ?? Infinity) || a.i - b.i)
    .map(({ row }) => row);
}

/** Which half-yearly check of the fire system a day belongs to: July's until December, January's until June. `year`: the financial year begins in it. */
function fireCheck(day: number): { id: "fire-jul" | "fire-jan"; year: number } {
  const on = new Date(day);
  return on.getMonth() >= 6 ? { id: "fire-jul", year: on.getFullYear() } : { id: "fire-jan", year: on.getFullYear() - 1 };
}

/**
 * The society's facts keep one day, that of the last check of the fire
 * system. The one it replaces stays with its own half-year.
 */
export function keepFireDay(records: SocietyRecords, label: string, next: number | null): Record<string, unknown> {
  const before = factNumber(records.facts, "fireOn");
  const start = getFinancialYearRange(label)?.start;
  if (!before || !next || !start) return {};
  const [was, is] = [fireCheck(before), fireCheck(next)];
  if (was.id === is.id && was.year === is.year) return {};
  let own = label;
  for (let back = new Date(start).getFullYear() - was.year; back > 0; back--) own = yearLabelBefore(own);
  if (was.year > new Date(start).getFullYear() || records.dates[yearKey(own)]?.[was.id]) return {};
  return { [`dates/${yearKey(own)}/${was.id}`]: { ...NOT_KEPT, doneOn: before } };
}

/** What the dialog of a date saves: paths under the society's records. */
export function dateUpdates(
  row: Pick<DateRow, "id" | "saves" | "state" | "doneOn">,
  label: string,
  records: SocietyRecords,
  typed: { on: number | null; ref: string; notOurs: boolean },
): Record<string, unknown> {
  const own = `dates/${yearKey(label)}/${row.id}`;
  const audit = `audits/${yearKey(label)}`;
  if (typed.notOurs) return { [own]: { ...NOT_KEPT, notOurs: true } };
  // Said out loud when it applies again: an earlier year may still say that it doesn't.
  const applies = row.state === "notOurs" ? { [own]: NOT_KEPT } : {};
  switch (row.saves) {
    case "date": {
      const updates: Record<string, unknown> = { [own]: { doneOn: typed.on, ref: typed.ref, notOurs: false } };
      const fireOn = factNumber(records.facts, "fireOn");
      if (row.id.startsWith("fire-") && (fireOn === null || fireOn === row.doneOn || (typed.on || 0) > fireOn))
        return { ...updates, "facts/fireOn": typed.on, ...(fireOn === row.doneOn ? {} : keepFireDay(records, label, typed.on)) };
      return updates;
    }
    case "report":
      return { ...applies, [`${audit}/reportOn`]: typed.on };
    case "reply":
      return { ...applies, [`${audit}/sentOn`]: typed.on, [`${audit}/ack`]: typed.ref };
    case null:
      return {};
    default:
      return { ...applies, [`facts/${row.saves}`]: typed.on };
  }
}

/** The nearest dates of one or more lists: those that come up, and those just missed. */
/** Tax and the society's own deposits: the same in every state. The other dates are those of Maharashtra. */
export const isForEveryState = (row: Pick<DateRow, "id">): boolean => /^(tds|itr|fd)\b/.test(row.id);

/** Said to a society of another state; "" when the dates are its own, or its state isn't entered. */
export const otherStateText = (state?: string): string =>
  state && !isMaharashtra(state) ? `Except for tax and fixed deposits these are the dates of Maharashtra; the society's state is ${state}. Ask the auditor which of them apply.` : "";

export const nearDates = <T extends DateRow>(rows: T[], now: number): T[] =>
  rows
    .filter((r) => r.by !== null && (r.state === "next" || (r.state === "late" && r.by > now - (SOON + 1) * DAY)))
    .sort((a, b) => (a.by || 0) - (b.by || 0));

/** "in 12 days", "today", "3 days ago", "over a year ago". */
export function daysAway(by: number, now: number): string {
  const days = Math.round((by - startOfDay(now)) / DAY);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  if (days > 0) return `in ${days} days`;
  if (days > -60) return `${-days} days ago`;
  return days > -365 ? `${Math.floor(-days / 30.5)} months ago` : "over a year ago";
}

/** Room to write in an empty cell: a table is as wide as its words, and these can't be broken. */
const ROOM = "\u00a0".repeat(28);

/** The list for the notice board of the office: what is to be done, with room to write, then what is done. */
export function datesPaper({ society, label, rows, now }: { society: SocietyProfile; label: string; rows: DateRow[]; now: number }): Paper {
  const elsewhere = otherStateText(society.state);
  const lines: PaperLine[] = elsewhere ? [{ kind: "text", text: elsewhere }] : [];
  const add = (heading: string, states: DateState[]) => {
    const list = rows.filter((r) => states.includes(r.state));
    if (!list.length) return;
    lines.push(
      { kind: "heading", text: heading },
      {
        kind: "table",
        table: {
          sheet: heading,
          title: [],
          columns: [
            { header: "What", width: 38 },
            { header: "By", width: 13, nowrap: true },
            { header: "Rule", width: 17, nowrap: true },
            { header: "Done on", width: 14, nowrap: true },
            { header: "Reference no.", width: 18 },
          ],
          rows: list.map((r): ExcelCell[] => [r.what, r.by ? formatDate(r.by) : "", r.rule, r.doneOn ? formatDate(r.doneOn) : r.state === "done" ? "Yes" : ROOM, r.ref || ROOM]),
        },
      },
    );
  };
  add("To do", ["late", "next", "later", "unknown"]);
  add("Not marked as done", ["open"]);
  add("Done", ["done"]);
  const notOurs = rows.filter((r) => r.state === "notOurs");
  if (notOurs.length) lines.push({ kind: "text", small: true, text: `Doesn't apply to this society: ${notOurs.map((r) => r.what).join("; ")}.` });
  return { society, title: "Dates to keep", subtitle: `FY ${label} · as on ${formatDate(now)}`, lines };
}
