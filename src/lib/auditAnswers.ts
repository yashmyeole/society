/**
 * Answers to the auditor's questions (auditForms.ts), drafted from what is
 * kept here: the books, the registers, the meetings, the auditor's remarks
 * and the facts about the society.
 *
 * A draft says only what stands there. "" means that only the society knows
 * the answer; a gap inside one is a line to write on (BLANK). The figures
 * come from the functions the reports use.
 */
import {
  type AccountsResult,
  type ChartConfig,
  type DepositsInBooks,
  type FixedDeposit,
  accountInfo,
  canBeInterest,
  depositLabel,
  depositsInBooks,
  fdsHeldOn,
  fdsOfBooks,
} from "@/lib/accounts";
import { type AssetLine, movementOf, rateCharged, ratesOf } from "@/lib/assets";
import { isLandOrBuilding } from "@/lib/assetNames";
import { auditorDetails, auditorLines, namesAuditor } from "@/lib/auditor";
import { type BankOnDay, paperWords, reconciliationsOn } from "@/lib/bankYear";
import { isBankMethod } from "@/lib/cash";
import { formatDate } from "@/lib/dateFormat";
import { type Statement, type StatementId, buildFinalStatements } from "@/lib/finalStatements";
import { formatMoney, yearLabelBefore } from "@/lib/format";
import { INTEREST_HEAD_NAME, formatMemberLocation, getFinancialYearRange, startOfDay } from "@/lib/memberDues";
import { admissionOf, cessationReason, inRegisterOrder, isCurrent, sharesHeld, sharesOfFlat, sharesStillHeld } from "@/lib/registers";
import { assetsOfYear, completedWhen, furnitureOf, insuredInWords, loansIn, titleInWords } from "@/lib/propertyRegister";
import { balancesByDay } from "@/lib/reports";
import type { SocietyProfile } from "@/lib/society";
import { type Meeting, type MeetingKind, type SocietyFacts, type SocietyRecords, factNumber, factText, meetingsBetween, yearKey } from "@/lib/societyRecords";
import { FD_INTEREST_HEADS, isPay, isStaffWork } from "@/lib/transactionHeads";
import type { YearData, YearMember, YearTransaction, useYearData } from "@/lib/useYearData";

/** A gap in an answer: filled in on the page, or by hand on paper. */
export const BLANK = "__________";
export const hasBlank = (text: string) => /_{4,}/.test(text);

export interface AnswersInput {
  society: SocietyProfile;
  year: YearData;
  /** The first moment of the year and of the next one. */
  start: number;
  end: number;
  members: YearMember[];
  transactions: YearTransaction[];
  accounts: AccountsResult;
  chart: ChartConfig;
  /** The three statements as they are printed. */
  final: Record<StatementId, Statement>;
  /** The fixed assets the year had. */
  assets: AssetLine[];
  fds: FixedDeposit[];
  /** Every bank account used, compared with the bank on the last day. */
  banks: BankOnDay[];
  records: SocietyRecords;
}

type Loaded = Pick<
  ReturnType<typeof useYearData>,
  "society" | "year" | "previousYear" | "members" | "transactions" | "previousTransactions" | "earlierYears" | "statements" | "demands" | "fds"
>;

/** What the answers are drafted from; null when the year's dates can't be read. */
export function answersInput(
  data: Loaded,
  { accounts, previous, chart, records }: { accounts: AccountsResult; previous: AccountsResult | null; chart: ChartConfig; records: SocietyRecords },
): AnswersInput | null {
  const { society, year, previousYear, members, transactions, previousTransactions, earlierYears, statements, demands } = data;
  const range = getFinancialYearRange(year?.year);
  if (!year || !range) return null;
  const rates = ratesOf(chart, year, previousYear);
  // A locked year keeps the deposits it was printed with.
  const fds = fdsOfBooks(chart, data.fds);
  return {
    society,
    year,
    ...range,
    members,
    transactions,
    accounts,
    chart,
    final: buildFinalStatements({
      accounts,
      previous: previous ? { label: previousYear?.year || "", accounts: previous } : null,
      year,
      transactions,
      statements,
      demands,
      chart,
      rates,
      members,
      fds,
    }),
    assets: assetsOfYear(accounts, chart, rates),
    fds,
    banks: reconciliationsOn({ year, transactions, previousTransactions, earlierYears }, chart, range.start, accounts.asOf),
    records,
  };
}

// ---- small helpers -------------------------------------------------------------

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;
const total = <T>(list: T[], amount: (item: T) => number) => round2(list.reduce((sum, item) => sum + amount(item), 0));
const same = (a: number, b: number) => Math.abs(a - b) < 0.005;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** The first few by name, the others counted. */
const list = (items: string[], most = 8) => `${items.slice(0, most).join("; ")}${items.length > most ? `; and ${items.length - most} more` : ""}`;
const asOf = (x: AnswersInput) => formatDate(x.accounts.asOf);
/** In the year, and not still to come. */
const inYear = (x: AnswersInput, date: number | null | undefined): date is number => !!date && date >= x.start && date <= x.accounts.asOf;
const who = (m: YearMember) => [formatMemberLocation(m), m.name].filter(Boolean).join(" ");
const nameOf = (x: AnswersInput, account: string) => accountInfo(account, x.chart).name;

const NO_INVESTMENTS = "Not applicable – the books have no investments.";
const NO_ASSETS = "Not applicable – the books have no fixed assets.";

// ---- the society and the audit ------------------------------------------------------

export function registration({ society, records }: AnswersInput): string {
  const on = factNumber(records.facts, "registeredOn");
  return society.registrationNo || on ? `${society.registrationNo || BLANK}, registered on ${on ? formatDate(on) : BLANK}` : "";
}

export const address = ({ society }: AnswersInput) => society.address.replace(/[\s,]*\n\s*/g, ", ");

export function place({ records: { facts } }: AnswersInput): string {
  const [village, taluka, district] = ["village", "taluka", "district"].map((key) => factText(facts, key));
  return village || taluka || district ? `${village || BLANK}, taluka ${taluka || BLANK}, district ${district || BLANK}` : "";
}

/** A fact as it was typed. */
export const fact = (key: string) => (x: AnswersInput) => factText(x.records.facts, key);

export function auditor({ year, records }: AnswersInput): string {
  const details = auditorDetails(year.auditor);
  if (!details || !namesAuditor(details)) return records.audits[yearKey(year.year)]?.auditor || "";
  const { name, below } = auditorLines({ ...details, udin: "", date: null });
  return [name, ...below, details.firm && `for ${details.firm}`, details.firmNo && `firm regn. no. ${details.firmNo}`].filter(Boolean).join(", ");
}

export const period = (x: AnswersInput) => `${formatDate(x.start)} to ${formatDate(x.end - 1)}`;

export function auditDates({ year, records }: AnswersInput): string {
  const reportOn = records.audits[yearKey(year.year)]?.reportOn || auditorDetails(year.auditor)?.date;
  return reportOn ? `Report dated ${formatDate(reportOn)}.` : "";
}

// ---- members ------------------------------------------------------------------------

const membersNow = (x: AnswersInput) => x.members.filter((m) => isCurrent(m, x.accounts.asOf));
const admitted = (x: AnswersInput) => inRegisterOrder(x.members.filter((m) => inYear(x, admissionOf(m))));
const gone = (x: AnswersInput) => inRegisterOrder(x.members.filter((m) => inYear(x, m.exitDate)));

export function memberCount(x: AnswersInput): string {
  const n = membersNow(x).length;
  return n ? `${n} in all on ${asOf(x)}, as per the register of members.` : "";
}

/** The entrance fees of the year, one entry for each who paid one that wasn't given back. */
function entranceFees(x: AnswersInput) {
  const fees = new Map<string, { member?: YearMember; name: string; amount: number; on: number }>();
  x.transactions
    .filter((t) => t.transactionType === "income" && /\b(entrance|admission)\s+fees?\b/i.test(t.incomeType || "") && inYear(x, t.date))
    .forEach((t) => {
      const name = (t.memberName || "").trim();
      const member = x.members.find((m) => (t.memberId ? m.id === t.memberId : !!name && m.name.trim().toLowerCase() === name.toLowerCase()));
      const key = member?.id || name.toLowerCase();
      const fee = fees.get(key) || { member, name: member ? who(member) : name || BLANK, amount: 0, on: t.date };
      const back = t.type === "debit";
      fees.set(key, { ...fee, amount: round2(fee.amount + (back ? -t.amount : t.amount)), on: back ? fee.on : t.date });
    });
  return Array.from(fees.values()).filter((f) => f.amount > 0);
}

export function newMembers(x: AnswersInput): string {
  if (!membersNow(x).length) return "";
  const fees = entranceFees(x);
  const fresh = admitted(x);
  const others = fees.filter((f) => !f.member || !fresh.includes(f.member));
  if (!fresh.length && !others.length) return "None in the year, as per the register of members.";
  const paid = (m: YearMember) => {
    const fee = fees.find((f) => f.member === m);
    return fee ? `entrance fee of ${formatMoney(fee.amount)} received on ${formatDate(fee.on)}` : "no entrance fee among the receipts of the year";
  };
  const day = (m: YearMember | undefined) => (m && admissionOf(m) ? formatDate(admissionOf(m) as number) : BLANK);
  return [
    fresh.length ? `${count(fresh.length, "new member")}: ${list(fresh.map((m) => `${who(m)} on ${day(m)} (${paid(m)})`))}.` : "",
    others.length ? `Entrance fee received from ${list(others.map((f) => `${f.name} on ${formatDate(f.on)} (${formatMoney(f.amount)}), admitted on ${day(f.member)}`))}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export const applications = (x: AnswersInput) =>
  membersNow(x).length && !admitted(x).length && !entranceFees(x).length ? "Not applicable – no new member in the year." : "";

export function formI(x: AnswersInput): string {
  const now = membersNow(x);
  const undated = now.filter((m) => !admissionOf(m)).length;
  if (undated === now.length) return "";
  return `Yes – kept in the app and printed in Form I: ${count(now.length, "member")} on ${asOf(x)}.${undated ? ` The date of admission is still to be entered for ${undated}.` : ""}`;
}

export function formJ(x: AnswersInput): string {
  const n = membersNow(x).length;
  return n ? `Yes – kept in the app and printed in Form J: ${count(n, "member")} on ${asOf(x)}.` : "";
}

export function whyGone(x: AnswersInput): string {
  if (!x.members.length) return "";
  const left = gone(x);
  return left.length
    ? `Yes, for ${list(left.map((m) => `${who(m)}, left on ${formatDate(m.exitDate as number)}: ${cessationReason(m).toLowerCase() || BLANK}`))}.`
    : "No member left in the year.";
}

export function resignations(x: AnswersInput): string {
  if (!x.members.length) return "";
  const left = gone(x);
  const resigned = left.filter((m) => cessationReason(m) === "Resignation");
  if (resigned.length) return `Resigned: ${list(resigned.map((m) => `${who(m)}, ${accepted(x, m, m.exitDate as number, /\bresign/i)}`))}.`;
  return left.some((m) => !cessationReason(m)) ? "" : "No member resigned in the year.";
}

export function nominations(x: AnswersInput): string {
  const now = membersNow(x);
  const named = now.filter((m) => m.register?.nominees?.some((n) => n.name?.trim())).length;
  if (!named) return "";
  return named === now.length
    ? `Yes – the nominees of all ${count(named, "member")} are in the register.`
    : `For ${named} of ${count(now.length, "member")}; the nominees of ${now.length - named} are still to be entered.`;
}

// ---- shares --------------------------------------------------------------------------

const capital = (x: AnswersInput) => movementOf(x.accounts, "shareCapital");
const sharesOn = (x: AnswersInput) => (x.chart.audited ? x.chart.audited.shares || { shares: 0, value: 0 } : sharesHeld(x.members, x.accounts.asOf));
/** The members whose flat has shares in the register, in their own or still in the seller's name. */
const holders = (x: AnswersInput) => membersNow(x).filter((m) => sharesOfFlat(m, x.members));

/** Money that came in for shares, less what was taken back. */
const shareMoney = (x: AnswersInput) =>
  total(
    x.accounts.postings.filter((p) => p.source === "entry").flatMap((p) => p.lines.filter((l) => l.account === "shareCapital")),
    (l) => -l.amount,
  );

export function shareApplications(x: AnswersInput): string {
  if (!sharesOn(x).shares && !capital(x).closing) return "";
  const money = shareMoney(x);
  return money > 0 ? `${formatMoney(money)} came in for shares in the year. Applications: ${BLANK}` : "Not applicable – no shares were issued in the year.";
}

/** Value of the shares that the register has as issued in the year. */
const sharesIssued = (x: AnswersInput) =>
  total(
    x.members.filter((m) => inYear(x, m.register?.shareIssuedOn) && (isCurrent(m, x.accounts.asOf) || sharesStillHeld(m, x.members, x.accounts.asOf))),
    (m) => Number(m.register?.shareValue) || 0,
  );

/** The answers in which the register of shares differs from the books. */
const sharesDiffer = (x: AnswersInput) =>
  [!same(shareMoney(x), sharesIssued(x)) && "3 (iii)", !same(sharesOn(x).value, capital(x).closing) && "3 (v)"].filter(Boolean).join(" and ");

export function shareRegister(x: AnswersInput): string {
  const { shares, value } = sharesOn(x);
  if (!shares) return "";
  const without = membersNow(x).length - holders(x).length;
  const differ = sharesDiffer(x);
  return [
    `${differ ? "Kept" : "Yes – kept"} in the app: ${shares} shares, ${formatMoney(value)} in all, on ${asOf(x)}.`,
    without ? `${count(without, "member")} without shares in it.` : "",
    differ && `It doesn't agree with the books yet: see ${differ}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

export function sharesAndCash(x: AnswersInput): string {
  if (!sharesOn(x).shares) return "";
  const money = shareMoney(x);
  const issued = sharesIssued(x);
  if (!money && !issued) return "Yes – no money came in for shares in the year, and none were issued.";
  return same(money, issued)
    ? `Yes – ${formatMoney(money)} in both for the shares issued in the year.`
    : `Not yet – ${formatMoney(money)} came in for shares in the year; the register has ${formatMoney(issued)} issued in it.`;
}

export const shareLedger = (x: AnswersInput) => (sharesOn(x).shares ? "Each member's shares stand in the same register, see 3 (ii)." : "");

export function sharesAndCapital(x: AnswersInput): string {
  const { shares, value } = sharesOn(x);
  if (!shares) return "";
  const { closing } = capital(x);
  return same(value, closing)
    ? `Yes – ${formatMoney(value)} in both.`
    : `No – the members' shares come to ${formatMoney(value)}, share capital in the balance sheet to ${formatMoney(closing)}.`;
}

export function certificates(x: AnswersInput): string {
  const all = holders(x);
  const issued = all.filter((m) => sharesOfFlat(m, x.members)?.register?.shareCertificateNo).length;
  if (!issued) return "";
  return issued === all.length ? `Yes – to all ${count(issued, "member")} who hold shares.` : `To ${issued} of ${count(all.length, "member")} who hold shares, as per the register.`;
}

export function shareTransfers(x: AnswersInput): string {
  if (!x.members.length) return "";
  const sold = inRegisterOrder(x.members.filter((m) => m.previousMemberId && inYear(x, m.joinDate))).map((m) => {
    const seller = x.members.find((p) => p.id === m.previousMemberId);
    const waiting = seller && sharesStillHeld(seller, x.members, x.accounts.asOf) ? " (the shares are still in the seller's name)" : "";
    return `${who(m)} from ${seller?.name || "the earlier owner"} on ${formatDate(m.joinDate as number)}${waiting}, ${accepted(x, m, m.joinDate as number, /\b(transfer|admi(t|ssion)|membership)/i)}`;
  });
  const back = capital(x).less;
  if (!sold.length && !back) return "No shares were transferred or given back in the year.";
  return [sold.length ? `Transferred: ${list(sold)}.` : "", back ? `Given back: ${formatMoney(back)}.` : ""].filter(Boolean).join(" ");
}

// ---- meetings -------------------------------------------------------------------------

const held = (x: AnswersInput, kind?: MeetingKind): Meeting[] =>
  meetingsBetween(x.records.meetings, x.start, x.end)
    .filter((m) => m.date <= x.accounts.asOf && (!kind || m.kind === kind))
    .sort((a, b) => a.date - b.date);

/** "accepted by the committee on 14/02/2026 (resolution no. 4)": of the decisions on it within a year, the nearest that names the member or the flat. */
function accepted({ records }: AnswersInput, member: YearMember, day: number, about: RegExp): string {
  const name = member.name.trim().toLowerCase();
  const [wing, flat] = [member.wing, member.flatNumber].map((part) => (part || "").trim().replace(/[^\w]+/g, "\\W*"));
  const ofFlat = flat ? new RegExp(`\\b${wing || "flat(\\s+no)?"}\\W*${flat}\\b`, "i") : null;
  const [found] = records.meetings
    .filter((m) => Math.abs(m.date - day) < 366 * 86400000)
    .flatMap((meeting) => meeting.decisions.map(({ no, text }) => ({ meeting, no, text })))
    .filter(({ text }) => about.test(text) && ((!!name && text.toLowerCase().includes(name)) || ofFlat?.test(text)))
    .sort((a, b) => Math.abs(a.meeting.date - day) - Math.abs(b.meeting.date - day));
  if (!found) return `accepted by the committee on ${BLANK}`;
  return `accepted by the ${found.meeting.kind === "committee" ? "committee" : "meeting"} on ${formatDate(found.meeting.date)}${found.no ? ` (resolution no. ${found.no})` : ""}`;
}

const dayAndPresent = (m: Meeting) => `${formatDate(m.date)}${m.present === null ? "" : ` (${m.present} present)`}`;

export const annualMeeting = (x: AnswersInput) => list(held(x, "agm").map(dayAndPresent));

export function specialMeetings(x: AnswersInput): string {
  const special = held(x, "sgm");
  if (special.length) return list(special.map(dayAndPresent));
  return held(x).length ? "None in the year, as per the list of meetings." : "";
}

export function committeeMeetings(x: AnswersInput): string {
  const committee = held(x, "committee");
  if (!committee.length) return "";
  const other = held(x, "other").length;
  return `${count(committee.length, "committee meeting")}: ${committee.map((m) => formatDate(m.date)).join(", ")}.${other ? ` ${count(other, "other meeting")}.` : ""}`;
}

// ---- earlier audits and the audit fee ------------------------------------------------------

export function repliesSent({ year, records }: AnswersInput): string {
  const before = Object.entries(records.audits)
    .filter(([label, a]) => label < yearKey(year.year) && (a.sentOn || a.reportOn))
    .sort(([a], [b]) => b.localeCompare(a));
  return list(
    before.map(([label, a]) =>
      a.sentOn ? `FY ${label}: sent on ${formatDate(a.sentOn)}${a.ack ? `, acknowledgement ${a.ack}` : ""}` : `FY ${label}: report of ${formatDate(a.reportOn as number)}, not sent yet: ${BLANK}`,
    ),
    3,
  );
}

const shortened = (text: string, most = 70) => (text.length > most ? `${text.slice(0, most).trimEnd()}…` : text);

export function openPoints({ year, records }: AnswersInput): string {
  const earlier = records.remarks.filter((r) => r.year && yearKey(r.year) < yearKey(year.year));
  if (!earlier.length) return "";
  const open = earlier.filter((r) => r.state !== "closed");
  if (!open.length) return earlier.length === 1 ? "No – the one remark of earlier audits is put right." : `No – all ${earlier.length} remarks of earlier audits are put right.`;
  return `Yes, ${open.length} of ${count(earlier.length, "remark")}: ${list(
    open.map((r) => `FY ${r.year}${r.number ? ` no. ${r.number}` : ""}, ${shortened(r.remark)}${r.state === "partly" ? " (partly done)" : ""}`),
    5,
  )}.`;
}

/** The statutory audit's fee, not a structural or a fire audit. */
const isAuditFee = (head: string) => /\baudit/i.test(head) && !/\b(structural|stability|fire|energy|safety|internal)\b/i.test(head);

export function auditFee(x: AnswersInput): string {
  const out: string[] = [];
  const entries = new Map(x.transactions.map((t) => [t.id, t]));
  const how = (t: YearTransaction | undefined) => {
    const ref = t?.chequeNumber ? `cheque no. ${t.chequeNumber}` : t?.paymentRef ? `ref. no. ${t.paymentRef}` : t?.receiptNumber ? `voucher no. ${t.receiptNumber}` : "";
    return ref ? ` (${ref})` : "";
  };
  /** With the tax deducted from it. */
  const fee = (t: YearTransaction | undefined) => round2((t?.amount || 0) + (Number(t?.tdsAmount) || 0));
  const owed = x.accounts.unpaid.filter((u) => isAuditFee(u.head));
  const cleared = new Set<string>();
  owed.forEach((u) => {
    const paid = x.accounts.postings.filter((p) => p.source === "entry" && p.lines.some((l) => l.account === u.account && l.amount > 0 && (u.for ? l.head === u.for : true)));
    paid.forEach((p) => cleared.add(p.ref || ""));
    const on = paid.map((p) => `${formatDate(p.date)}${how(entries.get(p.ref || ""))}`);
    const amount = total(paid, (p) => fee(entries.get(p.ref)));
    const more = amount > u.opening + 0.004;
    out.push(
      `Fee of FY ${yearLabelBefore(x.year.year)}: ${formatMoney(more ? amount : u.opening)}${on.length ? `, paid on ${list(on)}` : ""}${more ? `; ${formatMoney(u.opening)} had been set aside for it` : ""}${u.left > 0.004 ? `, ${formatMoney(u.left)} still unpaid because ${BLANK}` : ""}.`,
    );
  });
  const others = x.transactions.filter((t) => t.transactionType === "expense" && isAuditFee(t.expenseType || "") && !cleared.has(t.id) && t.date <= x.accounts.asOf);
  if (others.length) out.push(`Paid in the year: ${list(others.map((t) => `${formatMoney(fee(t))} on ${formatDate(t.date)}${how(t)}${t.tdsAmount ? `, of it ${formatMoney(t.tdsAmount)} tax deducted` : ""}`))}.`);
  // As it stands among the unpaid amounts of the balance sheet.
  const payable = total(
    x.final.bs.left.rows.filter((r) => r.account === "payables" && isAuditFee(r.label)),
    (r) => r.inner ?? r.amount ?? 0,
  );
  const thisYear = round2(payable - total(owed.filter((u) => u.account === "payables"), (u) => u.left));
  if (thisYear > 0.004) out.push(`Fee of FY ${x.year.year}: ${formatMoney(thisYear)}, unpaid on ${asOf(x)}.`);
  return out.join(" ");
}

// ---- staff, bye-laws, last year's result -----------------------------------------------------

export function staff({ accounts, records }: AnswersInput): string {
  const typed = factText(records.facts, "staff").split("\n").map((s) => s.trim()).filter(Boolean);
  const spent = (like: (head: string) => boolean) => list(accounts.expenditure.filter((l) => l.amount && like(l.label)).map((l) => `${l.label} ${formatMoney(l.amount)}`));
  const [pay, work] = [spent(isPay), spent(isStaffWork)];
  const inBooks = pay && `Pay in the year's accounts: ${pay}.`;
  if (typed.length) return [`${typed.join("; ")}.`, inBooks].filter(Boolean).join(" ");
  const asked = [inBooks && `${inBooks} Names, joining dates and security: ${BLANK}`, work && `${work}: own staff or a contractor? ${BLANK}`].filter(Boolean).join(" ");
  return asked || (accounts.expenditure.length ? "No staff of its own: the year's accounts have no pay." : "");
}

export function bookCopies({ records }: AnswersInput): string {
  const byelaws = factText(records.facts, "byelaws");
  return byelaws ? `Bye-laws: ${byelaws}. Copies of the Act and the Rules: ${BLANK}` : "";
}

/** As the Income & Expenditure account prints it: + surplus, − deficit; null: not known. */
function lastResult({ final: { ie } }: AnswersInput): number | null {
  if (!ie.left.previousTotal && !ie.right.previousTotal) return null;
  const line = (rows: typeof ie.left.rows) => rows.find((r) => /\bexcess of\b/i.test(r.label))?.previous || 0;
  return round2(line(ie.left.rows) - line(ie.right.rows));
}

export function lastYearResult(x: AnswersInput): string {
  const result = lastResult(x);
  if (result === null) return "";
  return `${result < 0 ? "Deficit" : "Surplus"} of ${formatMoney(Math.abs(result))} in FY ${yearLabelBefore(x.year.year)}.`;
}

export function surplusUsed(x: AnswersInput): string {
  const result = lastResult(x);
  if (result === null) return "";
  if (result < 0) return "Not applicable – there was a deficit; it stays in the Income & Expenditure account.";
  const given = new Map<string, number>();
  const add = (where: string, amount: number) => given.set(where, round2((given.get(where) || 0) + amount));
  x.accounts.postings.forEach((p) => {
    if (p.source === "entry") p.lines.filter((l) => l.account === "generalFund").forEach((l) => add(`for ${p.head}`, l.amount));
    // To a fund, or set aside to be paid. An expense of an earlier year is no share of the surplus.
    else if (p.source === "journal" && p.lines.some((l) => l.account === "generalFund" && l.amount > 0))
      p.lines
        .filter((l) => l.amount < 0 && ["fund", "liability"].includes(accountInfo(l.account, x.chart).type))
        .forEach((l) => add(`to ${nameOf(x, l.account)}`, -l.amount));
  });
  const shares = Array.from(given).filter(([, amount]) => amount > 0.004);
  return shares.length ? `${list(shares.map(([where, amount]) => `${formatMoney(amount)} ${where}`))}.` : "Nothing was shared out; it stays in the Income & Expenditure account.";
}

// ---- cash, bank and investments ------------------------------------------------------------------

const cashDays = (x: AnswersInput) => {
  const opening = Number(x.year.cashOpeningBalance) || 0;
  const days = balancesByDay(x.transactions.filter((t) => !isBankMethod(t.paymentMethod) && inYear(x, t.date)), opening);
  return days.length || opening ? [{ day: x.start, balance: opening }, ...days] : [];
};
const NO_CASH = "Not applicable – the year's books have no cash.";

export const cashInHand = (x: AnswersInput) => (cashDays(x).length ? `${formatMoney(movementOf(x.accounts, "cash").closing)} on ${asOf(x)}.` : NO_CASH);

export function cashKeeper(x: AnswersInput): string {
  if (!cashDays(x).length) return NO_CASH;
  const keeper = factText(x.records.facts, "cashHolder");
  return keeper ? `Kept by ${keeper}.` : "";
}

export function mostCash(x: AnswersInput): string {
  const days = cashDays(x);
  if (!days.length) return NO_CASH;
  const most = days.reduce((a, b) => (b.balance > a.balance ? b : a));
  return `${formatMoney(most.balance)} on ${formatDate(most.day)}.`;
}

export const cashSafe = (x: AnswersInput) => (cashDays(x).length ? "" : NO_CASH);

export function bankAgrees({ banks }: AnswersInput): string {
  if (!banks.some((b) => b.recon.difference !== null)) return "";
  return `${banks
    .map(({ bank, recon, seen }) => {
      if (recon.difference === null) return `${bank.name}: ${BLANK}`;
      if (!same(recon.difference, 0)) return `${bank.name}: no, ${formatMoney(Math.abs(recon.difference))} more in ${recon.difference > 0 ? "the bank" : "the books"}`;
      const onTheWay = !same(recon.booksBalance, recon.statementBalance || 0);
      return `${bank.name}: yes, ${formatMoney(recon.statementBalance || 0)} as per ${paperWords(seen)}${onTheWay ? ` (${formatMoney(recon.booksBalance)} in the books: cheques were on their way, see the reconciliation)` : ""}`;
    })
    .join(". ")}.`;
}

export function bankCertificates({ banks, year, records }: AnswersInput): string {
  // Typed under "Do the books agree?", or in Bank check.
  const typed = records.counts[yearKey(year.year)]?.banks || {};
  const said = banks.map(({ bank, recon, seen }) => {
    const certified = seen?.paper === "certificate" && recon.statementBalance !== null;
    const amount = typed[bank.id] ?? (certified ? recon.statementBalance : null);
    if (amount === null) return "";
    return `${bank.name}: ${same(amount, recon.expectedStatement) ? "yes" : "no"}, ${formatMoney(amount)} as per ${certified ? paperWords(seen) : "the bank's certificate"}`;
  });
  return said.some(Boolean) ? `${said.map((text, i) => text || `${banks[i].bank.name}: ${BLANK}`).join(". ")}.` : "";
}

const invested = (x: AnswersInput) => ({
  held: fdsHeldOn(x.fds, x.accounts.asOf),
  inBooks: movementOf(x.accounts, "investments").closing,
  /** Shares of a bank, savings certificates: items of the society's own. */
  others: x.accounts.assets.filter((l) => l.group === "Investments" && l.account !== "investments" && l.amount > 0.004),
});
const hasInvestments = (x: AnswersInput) => {
  const { held: deposits, inBooks, others } = invested(x);
  return deposits.length > 0 || others.length > 0 || !same(inBooks, 0);
};

/** What the books have beyond the deposits of the register is the interest that was added to them. */
const interestAlone = (x: AnswersInput, { items, rest }: DepositsInBooks) => rest > 0.004 && canBeInterest(items.map((i) => i.fd), x.accounts.asOf, rest);

export function investments(x: AnswersInput): string {
  if (!hasInvestments(x)) return NO_INVESTMENTS;
  const { held: deposits, inBooks, others } = invested(x);
  const inBalanceSheet = `${formatMoney(round2(inBooks + total(others, (l) => l.amount)))} in the balance sheet on ${asOf(x)}`;
  const listed = depositsInBooks(x.fds, x.accounts.asOf, inBooks);
  if (!listed && deposits.length)
    return `As per the register of deposits: ${list(deposits.map((fd) => `${depositLabel(fd)}, ${formatMoney(fd.principal)}`), 12)}. But ${inBalanceSheet}.`;
  const items = [
    ...(listed?.items || []).map(({ fd, amount }) => `${depositLabel(fd)}, ${formatMoney(amount)}`),
    ...others.map((l) => `${l.label}, ${formatMoney(l.amount)}`),
  ];
  const rest = listed ? listed.rest : inBooks;
  if (listed && interestAlone(x, listed)) items.push(`${formatMoney(rest)} of interest added to these deposits`);
  else if (rest > 0.004) items.push(`${formatMoney(rest)} ${listed ? "more than the register has" : "of deposits that aren't in the register"}: ${BLANK}`);
  return `${inBalanceSheet}: ${list(items, 12)}.`;
}

export const receiptsSeen = (x: AnswersInput) => (hasInvestments(x) ? "" : NO_INVESTMENTS);

const isDepositInterest = (head: string) => FD_INTEREST_HEADS.includes(head) || (/\binterest\b/i.test(head) && /\b(f\.?\s?d\.?(\s?r\.?)?s?|fixed|deposits?)(?=\W|$)/i.test(head));

export function interestCollected(x: AnswersInput): string {
  if (!hasInvestments(x)) return NO_INVESTMENTS;
  const income = total(x.accounts.income.filter((l) => isDepositInterest(l.label)), (l) => l.amount);
  // Added to a deposit, or to come, and given to the fund it is held for.
  const toFunds = total(
    x.accounts.postings
      .filter((p) => p.source === "journal" && p.lines.some((l) => (l.account === "investments" || l.account === "accruedIncome") && l.amount > 0))
      .flatMap((p) => p.lines.filter((l) => l.amount < 0 && accountInfo(l.account, x.chart).type === "fund")),
    (l) => -l.amount,
  );
  if (!income && !toFunds) return "";
  // Counted as last year's income and not received since then: turned around on the first day.
  if (income < 0) return `Not yet: ${formatMoney(-income)} of last year's interest is still to come.${toFunds ? ` ${formatMoney(toFunds)} was added to the funds.` : ""}`;
  const parts = [income ? `${formatMoney(income)} of interest is in the year's income` : "", toFunds ? `${formatMoney(toFunds)} was added to the funds` : ""].filter(Boolean);
  const toCome = x.final.bs.right.rows.filter((r) => r.account === "accruedIncome" && isDepositInterest(r.label.replace(/ receivable$/, "")));
  const open = total(toCome, (r) => r.inner ?? r.amount ?? 0);
  return open ? `${parts.join(", and ")}. Still to come on ${asOf(x)}: ${formatMoney(open)}.` : `Yes – ${parts.join(", and ")}.`;
}

export function investmentRegister(x: AnswersInput): string {
  if (!hasInvestments(x)) return NO_INVESTMENTS;
  const { held: deposits, inBooks } = invested(x);
  if (!deposits.length) return "";
  const listed = depositsInBooks(x.fds, x.accounts.asOf, inBooks);
  return listed && (!listed.rest || interestAlone(x, listed))
    ? `Yes – kept in the app, ${count(deposits.length, "deposit")}; it agrees with the balance sheet${listed.rest ? `, which has ${formatMoney(listed.rest)} of interest added` : ""}.`
    : `Not yet – the register has deposits of ${formatMoney(total(deposits, (f) => f.principal))}, the balance sheet ${formatMoney(inBooks)}.`;
}

// ---- property ---------------------------------------------------------------------------------------

const knowsLand = (facts: SocietyFacts) => ["survey", "land", "title"].some((key) => factText(facts, key));

/** As many as the list of furniture and equipment numbers. */
function furnitureItems({ assets, records }: AnswersInput): number {
  const { inBooks, others } = furnitureOf(assets, records.facts);
  return inBooks.length + others.length;
}

export function propertyRegisters(x: AnswersInput): string {
  const known = knowsLand(x.records.facts);
  if (!x.assets.length && !known) return "";
  const property = x.assets.some((a) => isLandOrBuilding(a.name));
  const items = furnitureItems(x);
  const kept = [property || known ? "land and building in Form X-1" : "", items ? `${count(items, "item")} in the list of furniture and equipment` : ""];
  const value = x.assets.length
    ? `${formatMoney(total(x.assets, (a) => a.closing))} on ${asOf(x)}, as the fixed assets in the balance sheet`
    : "the books have no fixed assets";
  return `Yes – kept in the app: ${kept.filter(Boolean).join(", ")}; ${value}.${property && !known ? " The land's area, survey number and title are still to be entered." : ""}`;
}

export const physicalCheck = (x: AnswersInput) => (furnitureItems(x) ? "" : "Not applicable – the books have no furniture or equipment.");

/** Without a "Yes": whether the deeds are at hand is for the auditor to see. */
export const title = ({ records }: AnswersInput) => titleInWords(records.facts);

/** "Yes" only when the policy in the facts covers the last day: they have the present one, whatever the year. */
export function insurance(x: AnswersInput): string {
  const till = factNumber(x.records.facts, "insuredTill");
  const policy = [insuredInWords(x.records.facts), till && `until ${formatDate(till)}`].filter(Boolean).join(", ");
  if (policy) {
    const day = new Date(startOfDay(x.accounts.asOf));
    const yearLater = new Date(day.getFullYear() + 1, day.getMonth(), day.getDate());
    if (till && till < day.getTime()) return `Insured ${policy}; renewed until ${BLANK}`;
    // A policy runs for a year: this one may have begun only after that day.
    if (till && till >= yearLater.getTime()) return `Now insured ${policy}. On ${asOf(x)}: ${BLANK}`;
    return `Yes – ${policy}.`;
  }
  const premium = x.transactions.filter((t) => t.transactionType === "expense" && /\binsurance\b/i.test(t.expenseType || "") && inYear(x, t.date));
  return premium.length ? `Premium paid: ${list(premium.map((t) => `${formatMoney(t.amount)} on ${formatDate(t.date)}`))}. Policy and sum insured: ${BLANK}` : "";
}

export const NO_DEPRECIATION = "No depreciation is charged in the year's accounts.";

export function depreciation(x: AnswersInput): string {
  if (!x.assets.length) return NO_ASSETS;
  const charged = x.assets.filter((a) => a.depreciation > 0.004);
  // Still to come, or worked out and waiting to be charged: open.
  if (!charged.length) return x.accounts.yearOver && !x.assets.some((a) => a.worked > 0.004) ? NO_DEPRECIATION : "";
  const without = x.assets.filter((a) => !charged.includes(a)).map((a) => a.name);
  return `Yes – ${formatMoney(total(charged, (a) => a.depreciation))}: ${charged.map((a) => `${a.name}${rateCharged(a)} ${formatMoney(a.depreciation)}`).join("; ")}.${without.length ? ` None on ${without.join(", ")}.` : ""}`;
}

export function draftDiscussed({ end, records }: AnswersInput): string {
  const meeting = records.meetings.find(
    (m) => m.kind === "committee" && m.date >= end && m.date < end + 366 * 86400000 && /\bdraft\b.{0,40}\baudit|\baudit.{0,40}\bdraft\b/i.test([m.agenda, ...m.decisions.map((d) => d.text)].join("\n")),
  );
  return meeting ? `Yes – in the committee meeting on ${formatDate(meeting.date)}.` : "";
}

// ---- the housing questions (Form No. 28) ------------------------------------------------------------------

export function borrowing(x: AnswersInput): string {
  const limit = factText(x.records.facts, "borrowing");
  const taken = loansIn(x.accounts, "liability");
  if (!taken.length) return `${limit ? `Limit: ${limit}. ` : ""}The books have no loan taken by the society.`;
  return `Limit: ${limit || BLANK}. Owed on ${asOf(x)}: ${list(taken.map((l) => `${l.name} ${formatMoney(l.closing)}`))}. Permission: ${BLANK}`;
}

export function loansTaken(x: AnswersInput): string {
  const taken = loansIn(x.accounts, "liability");
  if (!taken.length) return "The books have no loan taken by the society.";
  return `${list(
    taken.map((l) => `${l.name}: ${formatMoney(l.opening)} on ${formatDate(x.start)}, taken ${formatMoney(l.added)}, repaid ${formatMoney(l.less)}, ${formatMoney(l.closing)} on ${asOf(x)}`),
  )}. Purpose, amount sanctioned and overdue: ${BLANK}`;
}

export const loanTerms = (x: AnswersInput) => (loansIn(x.accounts, "liability").length ? "" : "Not applicable – the books have no loan.");

export function subsidy({ accounts }: AnswersInput): string {
  const got = Array.from(accounts.balances.values()).filter((r) => r.credit > 0.004 && /\b(subsid(y|ies)|grants?)\b/i.test(r.info.name));
  if (got.length) return `${list(got.map((r) => `${r.info.name} ${formatMoney(r.credit)}`))} in the year's books. Sanctioned: ${BLANK}`;
  return accounts.postings.length ? "None in the year's books." : "";
}

/** For all that is asked about putting up the building. */
export function finished({ records }: AnswersInput): string {
  const when = completedWhen(records.facts);
  return when && `Not applicable – the building was completed ${when}.`;
}

export const completion = (x: AnswersInput) => finished(x).replace(/^Not applicable – t/, "T");

export function land({ records: { facts } }: AnswersInput): string {
  const [size, survey] = [factText(facts, "land"), factText(facts, "survey")];
  const [price, rent] = [factNumber(facts, "landPrice"), factNumber(facts, "leaseRent")];
  if (!size && !survey && !price && !rent) return "";
  const money = [price && `price ${formatMoney(price)}`, rent && `lease rent ${formatMoney(rent)} a year`].filter(Boolean).join(", ");
  return `Area ${size || BLANK}, survey or CTS number ${survey || BLANK}, ${money || `price or lease rent ${BLANK}`}.`;
}

export function flatsBuilt(x: AnswersInput): string {
  const now = membersNow(x);
  const built = factNumber(x.records.facts, "flats");
  if (!now.length && !built) return "";
  const taken = new Set(now.map((m) => formatMemberLocation(m) || m.id)).size;
  return `${built ?? BLANK} built; ${taken} with members on ${asOf(x)}.`;
}

export function sinkingFund(x: AnswersInput): string {
  const funds = x.accounts.funds.filter((f) => x.chart.funds?.[f.id]?.kind === "sinking" || /\bsinking\b/i.test(f.name));
  if (!funds.length) return x.accounts.postings.length ? "No – the books have no sinking fund." : "";
  const deposits = fdsHeldOn(x.fds, x.accounts.asOf).filter((d) => funds.some((f) => f.id === d.fundId));
  const cost = factNumber(x.records.facts, "constructionCost");
  return [
    `Yes – ${list(funds.map((f) => `${f.name}: ${formatMoney(f.closing)} on ${asOf(x)}, ${formatMoney(f.added)} added in the year`))}.`,
    deposits.length ? `Fixed deposits held for it: ${formatMoney(total(deposits, (d) => d.principal))}.` : "",
    cost ? `The least for a year is ${formatMoney(round2(cost * 0.0025))} (0.25% of the cost of construction).` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function chargesCover(x: AnswersInput): string {
  const charged = x.accounts.postings.filter((p) => p.source === "charge").flatMap((p) => p.lines.filter((l) => l.account !== "members"));
  const forFunds = total(charged.filter((l) => accountInfo(l.account, x.chart).type === "fund"), (l) => -l.amount);
  const forExpenses = total(charged.filter((l) => l.account.startsWith("inc:") && l.account !== `inc:${INTEREST_HEAD_NAME}`), (l) => -l.amount);
  if (!forExpenses && !forFunds) return "";
  const { totalExpenditure: spent, totalIncome } = x.accounts;
  const alone = forExpenses >= spent;
  const other = round2(totalIncome - forExpenses);
  return `${alone ? "Yes" : totalIncome >= spent ? "Yes, together with other income" : "No"} – charged to members for expenses ${formatMoney(forExpenses)}${
    forFunds ? ` (and ${formatMoney(forFunds)} for funds)` : ""
  }${alone ? "" : `, other income ${other < 0 ? "none so far" : formatMoney(other)}`}; expenses of the year ${formatMoney(spent)}.`;
}

export function loansGiven(x: AnswersInput): string {
  const given = loansIn(x.accounts, "asset");
  if (!given.length) return "None: the books have no loan given to a member.";
  return `Loans in the books: ${list(given.map((l) => `${l.name} ${formatMoney(l.closing)}`))}. Overdue, and steps taken: ${BLANK}`;
}

export function spendingApproved(x: AnswersInput): string {
  const committee = held(x, "committee");
  const approved = committee.filter((m) => /\b(payments?|bills?|expenses?|expenditure|spending|vouchers?)\b/i.test([m.agenda, ...m.decisions.map((d) => d.text)].join("\n")));
  return approved.length ? `Yes – payments were before the committee in ${approved.length} of its ${count(committee.length, "meeting")} in the year.` : "";
}
