/**
 * Papers to recover dues from a member who doesn't pay, up to the application
 * to the Registrar (section 154B-29 of the Maharashtra Co-operative Societies
 * Act, rule 106C-14, Form Y-6 since June 2026): three notices, the member's
 * account certified as a true copy with the working of its interest, the
 * figures the form asks for, the resolutions to adopt, and the list of papers
 * that go with it.
 *
 * Every amount is the one of Pending dues (ageDues in reports.ts) or of the
 * member's account (memberDues.ts) on the day of the paper.
 */
import { formatDate } from "@/lib/dateFormat";
import { type Decided, resolutionText } from "@/lib/decisions";
import { amountInWords, formatMoney } from "@/lib/format";
import { type InterestWorking, interestWorking } from "@/lib/interestWorking";
import {
  type DemandHead,
  type DuesMember,
  INTEREST_HEAD_ID,
  type InterestSettings,
  type MemberStatement,
  billDueDate,
  formatMemberLocation,
  getFinancialYearRange,
  interestRateCapOn,
  isFormerMember,
  isInterestOn,
  letOffWords,
  startOfDay,
} from "@/lib/memberDues";
import type { Paper, PaperLine } from "@/lib/paper";
import { type MemberRegister, admissionOf } from "@/lib/registers";
import { type Bill, type DuesAgeing, ageDues, owedByKind } from "@/lib/reports";
import type { SentMark } from "@/lib/send";
import { type SocietyProfile, isMaharashtra, paymentDetailLines } from "@/lib/society";
import type { ExcelCell } from "@/lib/tableExcel";

/** One year of the members' accounts. */
export interface DuesBooks {
  label: string;
  statements: Map<string, MemberStatement>;
  demands: DemandHead[];
  interest: InterestSettings;
}

export interface RecoveryCase {
  society: SocietyProfile;
  /** The day it was registered, when it is known. */
  registeredOn?: number | null;
  member: DuesMember & { register?: MemberRegister | null };
  year: DuesBooks;
  lastYear: DuesBooks | null;
  /** The books say nothing after this: today, or the last day of a year that is over. */
  asOf: number;
}

export const NOTICES = ["first", "second", "final"] as const;
export type Notice = (typeof NOTICES)[number];
export type NoticeDates = Record<Notice, number>;
export const NOTICE_TITLES: Record<Notice, string> = { first: "First notice", second: "Second notice", final: "Final notice" };

const ACT = "the Maharashtra Co-operative Societies Act, 1960";
const BLANK = "_".repeat(30);
const SEAL = "Seal of the society";

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;
const plusDays = (ms: number, days: number) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
};
const sum = (list: Array<{ amount: number }>) => round2(list.reduce((s, x) => s + x.amount, 0));
const nameOf = (s: SocietyProfile) => s.name || "the society";
const flatOf = (m: DuesMember) => (formatMemberLocation(m) ? `flat ${formatMemberLocation(m)}` : "the flat");

// ---- who, and when ---------------------------------------------------------------

/** Members with dues older than three months, the oldest first, and those of last year whose date isn't known. */
export const oldDues = (all: DuesAgeing[]): DuesAgeing[] =>
  all.filter((a) => a.overThreeMonths || a.undated > 0.004).sort((a, b) => (a.oldestDate ?? 0) - (b.oldestDate ?? 0) || b.total - a.total);

/** A notice sent: kept with the reminders of Pending dues. */
export type NoticeMark = SentMark & { notice?: Notice };

/** The notices sent for what is unpaid now. One from before the oldest unpaid bill was for other dues. */
export function noticesSent(marks: NoticeMark[], dues: DuesAgeing): Partial<NoticeDates> {
  const since = dues.oldestIs ? 0 : (dues.oldestDate ?? 0);
  const sent: Partial<NoticeDates> = {};
  marks.forEach((m) => {
    if (m.notice && m.at >= since) sent[m.notice] = startOfDay(m.at);
  });
  return sent;
}

const DAYS_TO_PAY = 15;
export const payByFor = (notice: number): number => plusDays(notice, DAYS_TO_PAY);

/** The dates that aren't known yet: 15 days to pay each time, and the next notice after them, not before today. */
export function proposedDates(today: number, known: Partial<NoticeDates>): NoticeDates {
  const after = (ms: number) => Math.max(startOfDay(today), plusDays(ms, DAYS_TO_PAY + 1));
  const first = known.first ?? startOfDay(today);
  const second = known.second ?? after(first);
  return { first, second, final: known.final ?? after(second) };
}

/**
 * What the member owed at the end of a day, as Pending dues has it, and the
 * books of the year it is in; null when nothing was owed.
 */
export function duesOn({ member, year, lastYear, asOf }: RecoveryCase, day: number): { on: number; books: DuesBooks; before: DuesBooks | null; dues: DuesAgeing | null } {
  const on = Math.min(plusDays(day, 1) - 1, asOf);
  const inLastYear = !!lastYear && on < (getFinancialYearRange(year.label)?.start ?? 0);
  const books = inLastYear ? lastYear : year;
  const before = inLastYear ? null : lastYear;
  const statement = books.statements.get(member.id);
  return { on, books, before, dues: statement ? ageDues(statement, books.label, on, { statements: books.statements, lastYear: before?.statements }) : null };
}

/**
 * The oldest unpaid bill (interest, when only that is unpaid), the last day to
 * pay it, and the day three months after that, when the member counts as a
 * defaulter (section 154B-1). Of dues from last year without a date, the
 * latest day they can have.
 */
export function defaultOf(c: Pick<RecoveryCase, "year" | "lastYear">, dues: DuesAgeing): { bill: number | null; payBy: number; threeMonths: number } {
  const { bill, payBy } = lastDayToPay(c, dues.lots.find((lot) => !lot.interest) || dues.lots[0]);
  const d = new Date(payBy);
  const threeMonths = new Date(d.getFullYear(), d.getMonth() + 3, d.getDate());
  // 30 November and three months: the last day of February.
  if (threeMonths.getDate() !== d.getDate()) threeMonths.setDate(0);
  return { bill, payBy, threeMonths: threeMonths.getTime() };
}

/** The day of a bill, when it is known, and the last day to pay it. */
function lastDayToPay({ year, lastYear }: Pick<RecoveryCase, "year" | "lastYear">, lot: DuesAgeing["lots"][number]): { bill: number | null; payBy: number } {
  const start = getFinancialYearRange(year.label)?.start ?? 0;
  const known = lot.date !== null && lot.known !== "before" && lot.known !== "unknown";
  const date = known ? (lot.date as number) : plusDays(lot.date ?? start, -1);
  const books = date < start && lastYear ? lastYear : year;
  return { bill: known ? date : null, payBy: billDueDate(date, books.interest.graceDays, books.demands.find((h) => h.id === lot.headId)?.frequency) };
}

/** The first day on which a meeting can have decided to recover these dues: that of the oldest unpaid bill, and not before the member had the flat. */
export function decidedSince(c: Pick<RecoveryCase, "year" | "lastYear" | "member">, dues: DuesAgeing): number {
  // Dues from last year without a date: from the latest day they can have, so that nothing older is taken for a decision on them.
  const bill = defaultOf(c, dues).bill ?? dues.oldestDate ?? getFinancialYearRange(c.year.label)?.start ?? 0;
  return Math.max(bill, c.member.joinDate ?? 0);
}

// ---- amounts ---------------------------------------------------------------------

type Owed = ReturnType<typeof duesOn> & { dues: DuesAgeing };

const billsIn = (dues: DuesAgeing, demands: DemandHead[]) => owedByKind({ ...dues, lots: dues.lots.filter((lot) => !lot.interest) }, demands);

/** The rate for the time to come: the society's own, but no more than the rules allow on the day of the paper. */
export const rateToCome = ({ society }: Pick<RecoveryCase, "society">, { interest }: DuesBooks, day: number): number =>
  society.state && !isMaharashtra(society.state) ? interest.rate : Math.min(interest.rate, interestRateCapOn(day));

/** The days of the year on which interest was charged, up to the paper's own. */
const interestDays = ({ on, dues }: Owed): number[] =>
  dues.statement.rows.flatMap((r) => (r.kind === "demand" && r.headId === INTEREST_HEAD_ID && r.date !== null && r.date <= on ? [r.date] : []));

/** The day the flat was sold, when that was before the year of the books; 0: it wasn't. Interest was charged up to the day before. */
const soldBefore = ({ books, dues }: Owed): number => {
  const sold = dues.statement.member.exitDate ?? 0;
  return sold < (getFinancialYearRange(books.label)?.start ?? 0) ? sold : 0;
};

/**
 * What is claimed besides the figures: the interest from the first day that
 * isn't in them yet, so that no day is left out between the last interest
 * charged and the application. When none is charged in the year so far, that
 * is the first day the books charge it for (as in buildInterest, memberDues.ts).
 */
function interestToCome(c: RecoveryCase, owed: Owed, principal: number, today: number): string {
  const { books, dues } = owed;
  const days = interestDays(owed);
  const first = Math.max(getFinancialYearRange(books.label)?.start ?? 0, dues.statement.member.joinDate ?? 0, books.interest.fromDate ?? 0);
  const next = days.length ? plusDays(Math.max(...days), 1) : (dues.interest > 0 && soldBefore(owed)) || first;
  const from = Math.max(next, plusDays(defaultOf(c, dues).payBy, 1));
  const later = dues.lots.some((lot) => !lot.interest && lastDayToPay(c, lot).payBy >= from);
  return `Also claimed: simple interest at ${rateToCome(c, books, today)}% a year on the bills of ${formatMoney(principal)}, from ${formatDate(from)}${
    later ? " (on a bill that is not overdue by then, from the day after its last day to pay)" : ""
  } until they are paid, and the costs of the application.`;
}

/** Unpaid interest with its rate. Last year's has a line of its own where its rate was another one: till June 2026 the bye-laws allowed 21%. */
function interestIn(owed: Owed): Array<{ text: string; amount: number }> {
  const { books, before, dues } = owed;
  const rateOf = (b: DuesBooks | null) => (b && isInterestOn(b.interest) ? ` at ${b.interest.rate}% a year` : "");
  const start = getFinancialYearRange(books.label)?.start ?? 0;
  const days = interestDays(owed);
  // A buyer's interest that was all taken over with the flat ran till the day before the sale.
  const sale = dues.statement.transferredIn?.date;
  const upTo = days.length ? formatDate(Math.max(...days)) : sale ? formatDate(plusDays(sale, -1)) : "";
  const old = sum(dues.lots.filter((lot) => lot.interest && lot.before));
  const now = round2(dues.interest - old);
  const oldLine = { text: `Simple interest${rateOf(before)} up to ${formatDate(plusDays(soldBefore(owed) || start, -1))}`, amount: old };
  if (!(now > 0)) return old > 0 ? [oldLine] : [];
  if (!(old > 0) || rateOf(before) === rateOf(books)) return [{ text: `Simple interest${rateOf(books)} up to ${upTo}`, amount: dues.interest }];
  return [oldLine, { text: `Simple interest${rateOf(books)} from ${formatDate(start)} to ${upTo}`, amount: now }];
}

// ---- the notices ------------------------------------------------------------------

/** One notice; null when nothing was owed on its day. */
export function noticePaper(c: RecoveryCase, notice: Notice, dates: NoticeDates, payBy: number, committee: Decided | null): Paper | null {
  const { society, member } = c;
  const owed = duesOn(c, dates[notice]);
  if (!owed.dues) return null;
  const { on, books, dues } = owed as Owed;
  const day = formatDate(on);
  const flat = flatOf(member);
  const left = isFormerMember(member, dates[notice]) && member.exitDate;
  const bills = billsIn(dues, books.demands);
  const interest = interestIn(owed as Owed);
  const { bill, payBy: due, threeMonths } = defaultOf(c, dues);
  // Nothing is charged in the books after the flat is sold.
  const rate = isInterestOn(books.interest) && !left ? ` Simple interest at ${rateToCome(c, books, dates[notice])}% a year goes on until the bills are paid.` : "";
  const payment = paymentDetailLines(society);
  const where = left ? `for ${flat}, which was yours until ${formatDate(left)},` : "for your flat";

  const opening: Record<Notice, string> = {
    first: `As per the society's books, this is unpaid ${where} as on ${day}:`,
    second: `We wrote to you on ${formatDate(dates.first)}. The dues have still not been paid in full. As per the society's books, this is unpaid ${where} as on ${day}:`,
    final: `We wrote to you on ${formatDate(dates.first)} and on ${formatDate(dates.second)}. The dues have still not been paid in full. As per the society's books, this is unpaid ${where} as on ${day}:`,
  };
  const pay = `Please pay ${formatMoney(dues.total)} (${amountInWords(dues.total)}) by ${formatDate(payBy)}.${rate}`;
  const closing: Record<Notice, PaperLine[]> = {
    first: [{ kind: "text", text: pay }],
    second: [
      ...(threeMonths < on
        ? [
            {
              kind: "text" as const,
              text: `The oldest unpaid amount is ${bill === null ? "from last year or before" : `of ${formatDate(bill)} and was to be paid by ${formatDate(due)}`}. Dues that stay unpaid for three months after that make a member a defaulter (section 154B-1 of ${ACT}). A defaulter can't stand for the managing committee, and the society may recover the dues through the Registrar.`,
            },
          ]
        : []),
      { kind: "text", text: `${pay} If the amount isn't paid by then, the committee will decide on recovering it through the Registrar of Co-operative Societies.` },
    ],
    final: [
      {
        kind: "text",
        text: `${pay} The managing committee has decided to recover these dues (${resolutionText(committee)}). If they aren't paid in full by then, the society will apply to the Registrar of Co-operative Societies, without writing again, for a recovery certificate under section 154B-29 of ${ACT}. It will ask for this amount, the interest until it is paid, and the costs. Such a certificate is carried out like arrears of land revenue.`,
      },
    ],
  };

  const cells = (label: string, since: string, amount: number): ExcelCell[] => [label, since, amount];
  const since = (k: { since: number | null }) => (k.since === null ? "Last year or before" : formatDate(k.since));
  const interestRows = interest.map((i) => cells(i.text, "", i.amount));
  // The first notice names every kind of bill. The later ones say more, and still fit one page.
  const billRows =
    bills.length > 1 && notice !== "first"
      ? [cells(`Bills: ${bills.map((k) => k.name).join(", ")}`, since(bills.reduce((a, b) => ((b.since ?? 0) < (a.since ?? 0) ? b : a))), sum(bills))]
      : bills.map((k) => cells(k.name, since(k), k.amount));
  return {
    society,
    title: NOTICE_TITLES[notice],
    subtitle: `Date: ${formatDate(dates[notice])}`,
    lines: [
      {
        kind: "text",
        text: ["To", member.name, ...(left ? [member.register?.address || BLANK] : [formatMemberLocation(member) && `Flat ${formatMemberLocation(member)}`])].filter(Boolean).join("\n"),
      },
      { kind: "text", bold: true, text: `Subject: ${NOTICE_TITLES[notice]} to pay the society's dues, ${flat}` },
      { kind: "text", text: `Dear ${member.name},` },
      { kind: "text", text: opening[notice] },
      {
        kind: "table",
        table: {
          sheet: "Dues",
          title: [],
          columns: [{ header: "For", width: 40 }, { header: "Unpaid since", width: 20 }, { header: "Amount (₹)", width: 18, money: true }],
          rows: billRows.length ? billRows : interestRows,
          footer: [...(billRows.length > 1 && interest.length ? [cells("Bills", "", sum(bills))] : []), ...(billRows.length ? interestRows : []), cells("Total to pay", "", dues.total)],
        },
      },
      ...closing[notice],
      {
        kind: "text",
        text: `How to pay: ${[...payment, `Cheques in favour of “${nameOf(society)}”`].join(" · ")}`,
      },
      {
        kind: "text",
        text: `${notice === "final" ? "Enclosed is your account in the society's books, with the working of the interest. " : ""}If you have paid already, or a figure is wrong, please show us the receipt or the bank entry, so that we can correct our books.`,
      },
      { kind: "sign", places: [{ above: ["Yours faithfully,", `For ${nameOf(society)}`], name: "Secretary", below: [] }, "Treasurer"] },
      { kind: "gap", as: "cut" },
      // What proves to the Registrar that the notice reached the member.
      { kind: "text", small: true, text: `For the society's file: ${NOTICE_TITLES[notice].toLowerCase()} of ${formatDate(dates[notice])} to ${member.name}, ${flat}, for ${formatMoney(dues.total)}` },
      { kind: "fill", label: "Received (name, signature and date):" },
      { kind: "fill", label: "☐ Registered post  ☐ Courier, receipt no. and date:" },
    ],
  };
}

// ---- the account -------------------------------------------------------------------

/** One year's account; the arrears a buyer took over are shown by the account of the earlier owner. */
const accountLines = (statement: MemberStatement, books: DuesBooks, on: number): PaperLine[] => {
  const range = getFinancialYearRange(books.label);
  const rows = statement.rows.filter((r) => r.date !== null && r.date <= on);
  const { member } = statement;
  const seller = rows.some((r) => r.kind === "transfer-in" && r.debit > 0) ? books.statements.get(statement.transferredIn?.fromMemberId || "") : undefined;
  const charged = round2(rows.reduce((s, r) => s + r.debit, 0));
  const paid = round2(rows.reduce((s, r) => s + r.credit, 0));
  const balance = round2(statement.openingDue + charged - paid);
  const until = range ? Math.min(on, range.end - 1) : on;
  // Who joined after the first day can have opening dues too, typed in the ledger.
  const opens = !(member.joinDate && range && member.joinDate > range.start) || Math.abs(statement.openingDue) > 0.004;
  const minus = [statement.openingDue, ...rows.map((r) => r.balance)].some((n) => n < -0.004);
  return [
    ...(seller
      ? [
          { kind: "heading" as const, text: `Account of the earlier owner, ${seller.member.name}, whose arrears were taken over` },
          ...accountLines(seller, books, on),
          { kind: "heading" as const, text: `Account of ${member.name}` },
        ]
      : []),
    {
      kind: "table",
      table: {
        sheet: books.label,
        title: [`Financial year ${books.label}`],
        columns: [
          { header: "Date", width: 13, nowrap: true },
          { header: "Details", width: 38 },
          { header: "Receipt no.", width: 12 },
          { header: "Charged (₹)", width: 14, money: true },
          // Not everything that lowers the dues was paid.
          { header: rows.some((r) => r.writeOff) ? `Paid / ${letOffWords([{ rows }])} (₹)` : "Paid (₹)", width: 14, money: true },
          { header: "Balance (₹)", width: 14, money: true },
        ],
        landscape: false,
        rows: [
          ...(range && opens ? [[formatDate(range.start), "Brought forward from last year", "", null, null, statement.openingDue]] : []),
          ...rows.map((r): ExcelCell[] => [formatDate(r.date as number), r.particulars, r.receiptNumber || "", r.debit || null, r.credit || null, r.balance]),
        ],
        footer: [["", `Balance on ${formatDate(until)}`, "", charged, paid, balance]],
        ...(minus ? { notes: ["A minus before the balance: paid in advance."] } : {}),
      },
    },
    ...workingLines(interestWorking(statement, books, on), books),
  ];
};

function workingLines(working: InterestWorking | null, { interest }: DuesBooks): PaperLine[] {
  if (!working) return [];
  const { spans, charged, upTo } = working;
  const how = `Simple interest at ${interest.rate}% a year on bills not paid within ${interest.graceDays} days${interest.resolution ? ` (${interest.resolution})` : ""}: the overdue amount × ${interest.rate}% × days ÷ 365. Interest isn't charged on interest. ${
    interest.applyTo === "interest-first" ? "A payment clears the interest first, then the oldest bill." : "A payment clears the oldest bill first, and the interest last."
  }`;
  if (!spans.length) return [{ kind: "text", small: true, text: `${how} The account has the interest of each month.` }];
  return [
    { kind: "heading", text: `How the interest up to ${formatDate(upTo)} was worked out` },
    { kind: "text", small: true, text: how },
    {
      kind: "table",
      table: {
        sheet: "Interest",
        title: [],
        columns: [
          { header: "From", width: 14, nowrap: true },
          { header: "To", width: 14, nowrap: true },
          { header: "Days", width: 9 },
          { header: "Bills overdue (₹)", width: 18, money: true },
          { header: `Interest at ${interest.rate}% (₹)`, width: 18, money: true },
        ],
        rows: spans.map((s): ExcelCell[] => [formatDate(s.from), formatDate(s.to), String(s.days), s.overdue, s.interest]),
        footer: [
          ["", "Together", "", null, round2(spans.reduce((s, x) => s + x.interest, 0))],
          ["", "Charged, in whole rupees each month", "", null, charged],
        ],
      },
    },
  ];
}

/** The member's account up to a day, with last year's when it goes on from there, certified as a true copy. */
export function accountPaper(c: RecoveryCase, day: number): Paper | null {
  const { member, society } = c;
  const owed = duesOn(c, day);
  const { on, books, before, dues } = owed;
  const statement = books.statements.get(member.id);
  if (!statement) return null;
  const last = before?.statements.get(member.id);
  const goesOn = before && last && statement.openingDue > 0 && Math.abs(last.closingDue - statement.openingDue) < 0.01;
  const no = member.register?.memberNo;
  const interest = dues?.interest || 0;
  return {
    society,
    title: "Member's account",
    subtitle: `Certified copy, up to ${formatDate(on)}`,
    lines: [
      {
        kind: "facts",
        rows: [
          ["Member", `${member.name}${no ? ` (no. ${no} in the register)` : ""}`],
          ["Flat", formatMemberLocation(member)],
          ...(member.exitDate && member.exitDate <= on ? [["Member until", formatDate(member.exitDate)] as [string, string]] : []),
        ],
      },
      ...(goesOn ? accountLines(last, before, on) : []),
      ...accountLines(statement, books, on),
      { kind: "heading", text: `Owed on ${formatDate(on)}` },
      {
        kind: "facts",
        rows: [
          ["Bills", formatMoney(round2((dues?.total || 0) - interest))],
          ["Interest", formatMoney(interest)],
          ["Total", `${formatMoney(dues?.total || 0)}\n${amountInWords(dues?.total || 0)}`],
          ...(dues && dues.later > 0 ? [["In the balance, for months still to come", formatMoney(dues.later)] as [string, string]] : []),
        ],
      },
      // The signatures can come on a page of their own: it says whose account it is.
      {
        kind: "text",
        text: `Certified that this is a true extract of the account of ${member.name}${formatMemberLocation(member) ? `, flat ${formatMemberLocation(member)},` : ""} in the society's books up to ${formatDate(on)}.`,
      },
      { kind: "facts", rows: [["Place", ""], ["Date", ""]] },
      { kind: "sign", places: [{ above: [`For ${nameOf(society)}`], name: "Secretary", below: [] }, "Chairman", SEAL] },
    ],
  };
}

// ---- Form Y-6 ----------------------------------------------------------------------

export interface Decisions {
  committee: Decided | null;
  general: Decided | null;
}

export interface FormDetails {
  day: number;
  /** Of the notices that were sent. */
  sent: Partial<NoticeDates>;
  /** Postage and other costs of the notices. */
  costs: number;
  /** The last bill the member got. */
  bill: Pick<Bill, "billNo" | "billDate"> | null;
  decisions: Decisions;
  /** The day it is filled in: the application is made then or later. */
  today: number;
}

/** What Form Y-6 asks for, in its order, to copy into the form. */
export function formFigures(c: RecoveryCase, { day, sent, costs, bill, decisions, today }: FormDetails): Paper | null {
  const { society, member } = c;
  const { register } = member;
  const owed = duesOn(c, day);
  if (!owed.dues) return null;
  const { on, books, dues } = owed as Owed;
  const bills = billsIn(dues, books.demands);
  const tax = sum(bills.filter((k) => /\bgst\b/i.test(k.name)));
  const principal = sum(bills);
  const total = round2(dues.total + costs);
  const left = member.exitDate && member.exitDate <= on;
  const admitted = admissionOf(member);
  const decided = (d: Decided | null) => (d ? `${formatDate(d.date)}${d.no ? `, no. ${d.no}` : ""}` : "");
  const latest = sent.final ?? sent.second ?? sent.first;
  const interest = interestIn(owed as Owed);
  return {
    society,
    title: "Figures for Form Y-6",
    subtitle: "Section 154B-29, rule 106C-14",
    lines: [
      { kind: "heading", text: "The society" },
      {
        kind: "facts",
        rows: [
          ["Name", society.name],
          ["Registration no. and date", [society.registrationNo, c.registeredOn ? formatDate(c.registeredOn) : society.registrationNo && "__________"].filter(Boolean).join(", ")],
          ["Address", society.address],
        ],
      },
      { kind: "heading", text: "The member" },
      {
        kind: "facts",
        rows: [
          ["Name", member.name],
          ["Flat", formatMemberLocation(member)],
          ["Address", register?.address || (left ? "" : [formatMemberLocation(member) && `Flat ${formatMemberLocation(member)}`, society.address].filter(Boolean).join(", "))],
          ["Occupation", register?.occupation || ""],
          [
            "Member of the society?",
            `${left ? `Until ${formatDate(member.exitDate as number)}, when the flat was sold` : `Yes${admitted ? `, since ${formatDate(admitted)}` : ""}`}${register?.memberNo ? ` (no. ${register.memberNo} in the register)` : ""}`,
          ],
        ],
      },
      { kind: "heading", text: `What is claimed, as on ${formatDate(on)}` },
      {
        kind: "table",
        table: {
          sheet: "Claim",
          title: [],
          columns: [{ header: "No.", width: 6 }, { header: "What for", width: 24 }, { header: "Details", width: 40 }, { header: "Amount (₹)", width: 16, money: true }],
          rows: [
            ["1", "Dues", bill ? `Last bill: no. ${bill.billNo} of ${formatDate(bill.billDate)}` : latest ? `Notice of ${formatDate(latest)}` : "", round2(principal - tax)],
            ...(interest.length ? interest.map((i, n): ExcelCell[] => [n ? "" : "2", n ? "" : "Interest", i.text, i.amount]) : [["2", "Interest", "", 0]]),
            ["3", "Other costs", "Notices and postage", costs],
            ["4", "Taxes", "GST", tax],
          ],
          footer: [["", "Total", "", total]],
        },
      },
      { kind: "text", text: amountInWords(total) },
      ...(isInterestOn(books.interest) && principal > 0 ? [{ kind: "text" as const, text: interestToCome(c, owed as Owed, principal, today) }] : []),
      { kind: "heading", text: "Dates the form asks for" },
      {
        kind: "facts",
        rows: [
          ...NOTICES.map((n): [string, string] => [NOTICE_TITLES[n], sent[n] ? formatDate(sent[n]) : ""]),
          ["Committee's resolution", decided(decisions.committee)],
          ["General body's resolution", decided(decisions.general)],
          ["Officer who signs (name and post)", ""],
        ],
      },
    ],
  };
}

// ---- the resolutions ----------------------------------------------------------------

/**
 * The resolutions of the committee and of the general body: Form Y-6 wants a
 * certified copy of both. One that is under Meetings prints as it was adopted;
 * else a text to adopt, which can be certified once it is in the minutes.
 */
export function resolutionPapers(c: RecoveryCase, day: number, sent: Partial<NoticeDates>, decisions: Decisions, today: number): Paper[] {
  const { society, member } = c;
  const owed = duesOn(c, day);
  if (!owed.dues) return [];
  const { on, books, dues } = owed as Owed;
  const rate = isInterestOn(books.interest) ? ` at ${rateToCome(c, books, today)}% a year` : "";
  const written = [sent.first, sent.second].flatMap((d) => (d ? [formatDate(d)] : []));
  const toAdopt = [
    `${member.name}, ${flatOf(member)}, owes the society ${formatMoney(dues.total)} as on ${formatDate(on)}: bills of ${formatMoney(round2(dues.total - dues.interest))} and interest of ${formatMoney(dues.interest)}. The society wrote on ${written.join(" and ") || BLANK}, and the amount was not paid.`,
    `The society applies to the Registrar of Co-operative Societies for a certificate to recover this amount, with simple interest${rate} until it is paid and the costs, under section 154B-29 of ${ACT}, in Form Y-6.`,
    "Once the certificate is given, it is carried out through the Recovery Officer.",
    `${BLANK}, Secretary / Chairman / Treasurer, is authorised to sign and file the application, to attend the hearings, and to do what else it needs.`,
  ];
  const bodies: Array<[title: string, body: string, decided: Decided | null]> = [
    ["Resolution of the committee", "The managing committee", decisions.committee],
    ["Resolution of the general body", "The general body", decisions.general],
  ];
  return bodies.map(([title, body, decided]) => ({
    society,
    title,
    subtitle: decided ? "Certified copy" : "Text to adopt",
    lines: [
      { kind: "facts", rows: [["Meeting held on", decided ? formatDate(decided.date) : ""], ["Place", decided?.place || ""], ["Resolution no.", decided?.no || ""]] },
      { kind: "text", bold: true, text: `${body} resolved:` },
      decided ? { kind: "text", text: decided.text } : { kind: "list", numbered: true, items: toAdopt },
      { kind: "facts", rows: [["Proposed by", ""], ["Seconded by", ""], ["Votes for and against", ""]] },
      { kind: "text", text: "Certified that this is a true copy of the resolution in the minutes book." },
      { kind: "sign", places: ["Secretary", "Chairman", SEAL] },
    ],
  }));
}

// ---- the list -----------------------------------------------------------------------

/** What goes to the Registrar with the application, to tick by hand. */
export function listOfPapers(c: RecoveryCase, day: number, bill: FormDetails["bill"]): Paper {
  const { society, member } = c;
  const { interest } = duesOn(c, day).books;
  const box = (text: string, note = ""): ExcelCell[] => ["☐", text, note];
  const table = (title: string, rows: ExcelCell[][]): PaperLine => ({
    kind: "table",
    table: { sheet: "Papers", title: [title], columns: [{ header: "", width: 5 }, { header: "Paper", width: 45 }, { header: "Note", width: 40 }], rows },
  });
  return {
    society,
    title: "Papers for the Registrar",
    subtitle: `To recover dues from ${member.name}, ${flatOf(member)}`,
    lines: [
      { kind: "text", text: "Rule 106C-14 asks for these with Form Y-6. A mistake or a missing paper has to be put right within seven days, so tick each one before you file." },
      table("Printed here", [
        box("The member's account, certified", "With the working of the interest"),
        box("Copies of the notices", "With the slips the member signed"),
        box("Resolution of the committee to recover", "Certified copy, after it is adopted"),
        box("Resolution of the general body to recover", "Certified copy, after it is adopted"),
        box("Figures for Form Y-6", "To copy into the form; it stays with you"),
      ]),
      table("To be added", [
        box("Form Y-6, filled in and signed", "One copy for the office and one for each person it is against"),
        box("The last bill, certified", bill ? `No. ${bill.billNo} of ${formatDate(bill.billDate)}, from Bills` : "From Bills"),
        box("Proof that the notices were delivered", "Signature, post acknowledgement or courier receipt"),
        box("Proof of the fee of ₹100", "Challan"),
        box("Letter of authority", "For the officer who files and attends"),
        box("Resolution that fixed the charges", "Certified copy, from the minutes book"),
        ...(isInterestOn(interest) ? [box("Resolution that fixed simple interest", interest.resolution ? `Certified copy: ${interest.resolution}` : "Certified copy, from the minutes book")] : []),
      ]),
      { kind: "fill", label: "Filed on, at the office of:" },
      { kind: "fill", label: "Inward no.:" },
    ],
  };
}
