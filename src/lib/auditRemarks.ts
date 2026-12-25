/**
 * The audit of a year and the society's reply to it: when the reply is due,
 * what makes a reply one, remarks that come up often with a reply to
 * complete, and the two papers: the rectification report (Form O of the
 * Rules) and the register of audit objections. A remark stays open until it
 * is put right, whichever year it is from, so the lists run across the years.
 */
import { type AuditorDetails, auditorLines, namesAuditor } from "@/lib/auditor";
import { formatDate } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";
import { getFinancialYearRange } from "@/lib/memberDues";
import type { Paper, PaperLine } from "@/lib/paper";
import type { SocietyProfile } from "@/lib/society";
import {
  type AuditOfYear,
  type AuditRemark,
  type Meeting,
  type SocietyRecords,
  MEETING_KINDS,
  REMARK_STATES,
  factNumber,
  factText,
  meetingsBetween,
  yearKey,
} from "@/lib/societyRecords";
import type { ExcelCell } from "@/lib/tableExcel";

export const PARTS: Record<string, string> = {
  A: "Part A: serious matters",
  B: "Part B: working and accounts",
  C: "Part C: vouchers and suggestions",
};

/** The same day some months later, or the last day of that month when it is shorter. */
export function monthsLater(day: number, months: number): number {
  const d = new Date(day);
  const last = new Date(d.getFullYear(), d.getMonth() + months + 1, 0).getDate();
  return new Date(d.getFullYear(), d.getMonth() + months, Math.min(d.getDate(), last)).getTime();
}

/** The reply is due three months from the date on the report, whatever day it came (section 82). */
export const replyDue = (reportOn: number) => monthsLater(reportOn, 3);

const startOf = (label: string) => getFinancialYearRange(label)?.start ?? 0;

export const remarksOf = (remarks: AuditRemark[], label: string) => remarks.filter((r) => startOf(r.year) === startOf(label));

/** Remarks on the years before this one that nobody has put right yet. */
export const stillOpenBefore = (remarks: AuditRemark[], label: string) =>
  remarks.filter((r) => r.state !== "closed" && startOf(r.year) < startOf(label));

const NO_AUDIT: AuditOfYear = { reportOn: null, grade: "", resolution: "", sentOn: null, ack: "", placedOn: null, auditor: "" };

/** What is known of a year's audit. `auditor`, as Final accounts have it: its date may stand for the report's, and its name comes before one typed here. */
export function auditOf(records: SocietyRecords, label: string, auditor: AuditorDetails | null): AuditOfYear {
  const audit = records.audits[yearKey(label)] || NO_AUDIT;
  return { ...audit, reportOn: audit.reportOn ?? auditor?.date ?? null, auditor: namesAuditor(auditor) ? "" : audit.auditor };
}

/** "C-3" as in the report; without a number its place in the list. */
export const remarkNumber = (r: Pick<AuditRemark, "part" | "number">, index?: number) =>
  [r.part, r.number].filter(Boolean).join("-") || (index === undefined ? "" : String(index + 1));

// ---- replies --------------------------------------------------------------------

const BLANK = "____";

/** Words that acknowledge or promise. A reply made of nothing else doesn't say what was done. */
const EMPTY_WORDS = new Set(
  (
    "noted note will shall be is are was were has have been being the a an it this that we i by to for of in on at and as per your our same " +
    "done do under consideration process progress follow followup up going due course soon next later time year years from now onwards " +
    "agreed accepted ok okay yes no nil action steps taken take necessary needful future compliance comply complied corrected rectified " +
    "attended looked into matter point points remark remarks suggestion suggestions auditor auditors audit society committee members informed " +
    "care try trying best efforts made kept mind hereafter henceforth please"
  ).split(" "),
);

/** What a reply is still short of, said kindly; "" when it says what was done and when. */
export function replyHint({ reply, doneOn }: Pick<AuditRemark, "reply" | "doneOn">): string {
  if (/_{2}/.test(reply)) return "Fill in the blanks (____), or take them out.";
  const words = reply.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  if (!words.length) return "No reply yet. Say what was done, and when.";
  if (words.every((word) => EMPTY_WORDS.has(word))) return "The Registrar's office doesn't accept a reply like this. Say what was done, and when.";
  return doneOn || /\p{N}/u.test(reply) ? "" : "Add the day it was done.";
}

export interface ReadyRemark {
  id: string;
  label: string;
  part: string;
  remark: string;
  /** To complete: what the books don't know is a blank. */
  reply: string;
}

/** The remarks small societies get most often. What the society has entered already stands in the reply. */
export function readyRemarks(records: SocietyRecords, label: string, members: { all: number; nominated: number }): ReadyRemark[] {
  const { facts } = records;
  const or = (value: string | number | null) => (value ? String(value) : BLANK);
  const day = (value: number | null) => (value ? formatDate(value) : BLANK);
  const start = new Date(startOf(label)).getFullYear();
  const before = `${start - 1}-${start}`;
  const lastYears = remarksOf(records.remarks, before);
  const lastAudit = auditOf(records, before, null);
  const sum = factNumber(facts, "insuredSum");
  return [
    {
      id: "vouchers",
      label: "Vouchers without bills",
      part: "C",
      remark: "Some payment vouchers have no bill attached.",
      reply: `Bills for ${BLANK} of the ${BLANK} vouchers in the auditor's list were obtained and attached on ${BLANK}. For the others the payee's signed receipt is attached.`,
    },
    {
      id: "cash",
      label: "Too much cash in hand",
      part: "B",
      remark: "Cash in hand was above the limit on some days.",
      reply: `The cash above the limit was put in the bank on ${BLANK}. Cash in hand on ${BLANK} was ₹${BLANK}. It is now banked within three days, and bills are paid by cheque or online.`,
    },
    {
      id: "bank",
      label: "Bank balance does not agree",
      part: "B",
      remark: "The bank balance in the books does not agree with the bank statement.",
      reply: `The books were compared with the bank statement up to ${BLANK}. The difference of ₹${BLANK} came from ${BLANK} and was corrected on ${BLANK} by voucher no. ${BLANK}.`,
    },
    {
      id: "funds",
      label: "Funds not in fixed deposits",
      part: "B",
      remark: "The sinking fund and the reserve fund are not fully kept in fixed deposits.",
      reply: `₹${BLANK} was put in a fixed deposit with ${BLANK} on ${BLANK}, receipt no. ${BLANK}, for the ${BLANK} fund.`,
    },
    {
      id: "dues",
      label: "Old dues of members",
      part: "B",
      remark: "Dues of some members are older than a year, and no action was taken to recover them.",
      reply: `Demand notices went to ${BLANK} members on ${BLANK}, and ₹${BLANK} has come in since. For the rest the committee decided on ${BLANK} to apply to the Registrar for recovery (section 154B-29).`,
    },
    {
      id: "nominations",
      label: "Nominations not complete",
      part: "B",
      remark: "Nomination forms have not come from all members.",
      reply: `Forms have come from ${or(members.nominated)} of ${or(members.all)} members and are entered in the register. A second notice went to the others on ${BLANK}.`,
    },
    {
      id: "minutes",
      label: "Minutes not complete or not signed",
      part: "B",
      remark: "The minutes of the meetings are not complete, or not signed.",
      reply: `The minutes of the ${BLANK} meetings from ${BLANK} to ${BLANK} were written up, and signed by the Chairman and the Secretary on ${BLANK}.`,
    },
    {
      id: "insurance",
      label: "Building not insured",
      part: "B",
      remark: "The building is not insured.",
      reply: `The building is insured with ${or(factText(facts, "insurer"))} for ${sum ? formatMoney(sum) : `₹${BLANK}`} up to ${day(factNumber(facts, "insuredTill"))}, policy no. ${or(factText(facts, "policyNo"))}.`,
    },
    {
      id: "conveyance",
      label: "Land not in the society's name",
      part: "B",
      remark: "The land and the building are not yet conveyed to the society.",
      reply: `The society applied for deemed conveyance on ${BLANK}, application no. ${BLANK}. It has reached this stage: ${BLANK}.`,
    },
    {
      id: "last-year",
      label: "Last year's remarks still open",
      part: "A",
      remark: "The remarks of last year's audit were not attended to.",
      reply: `Of the ${or(lastYears.length)} remarks on FY ${before}, ${lastYears.length ? lastYears.filter((r) => r.state === "closed").length : BLANK} have been put right. The reply (Form O) was sent on ${day(lastAudit.sentOn)}, acknowledgement ${or(lastAudit.ack)}.`,
    },
  ];
}

// ---- Form O ----------------------------------------------------------------------

/**
 * The resolution that appointed the auditor. The accounts of a year are
 * audited by the one its own annual meeting appointed, half a year before
 * they close. "" while the meetings don't have it.
 */
export function appointment(meetings: Meeting[], label: string): string {
  const range = getFinancialYearRange(label);
  if (!range) return "";
  for (const meeting of meetingsBetween(meetings, range.start, range.end)) {
    if (meeting.kind !== "agm" && meeting.kind !== "sgm") continue;
    const decision = meeting.decisions.find((d) => /appoint/i.test(d.text) && /auditor/i.test(d.text) && !/internal/i.test(d.text));
    if (decision) {
      const no = decision.no.trim();
      return `${/[a-z]{2}/i.test(no) ? no : no ? `Resolution no. ${no}` : "Resolution"} of the ${MEETING_KINDS[meeting.kind].toLowerCase()} on ${formatDate(meeting.date)}`;
    }
  }
  return "";
}

/** Room to write in an empty cell: a table is as wide as its words, and these can't be broken. */
const ROOM = "\u00a0".repeat(60);
/** Room for some lines of writing: these can be broken. */
const LINES = Array.from({ length: 5 }, () => "\u00a0".repeat(24)).join(" ");

const sentence = (text: string) => (/[.!?।)]$/.test(text) ? text : `${text}.`);

/** What the society answers, with the day and the paper unless the reply has them. */
function whatWasDone(r: AuditRemark): string {
  const day = r.doneOn ? formatDate(r.doneOn) : "";
  return [
    r.reply.trim() && sentence(r.reply.trim()),
    day && !r.reply.includes(day) && `Done on ${day}.`,
    r.proof.trim() && !r.reply.includes(r.proof.trim()) && `Proof: ${sentence(r.proof.trim())}`,
  ]
    .filter(Boolean)
    .join(" ");
}

export interface FormOInput {
  society: SocietyProfile;
  /** The year that was audited: "2025-2026". */
  label: string;
  records: SocietyRecords;
  auditor: AuditorDetails | null;
}

/** The rectification report on one year's audit. It is sent again until every remark is put right. */
export function formO({ society, label, records, auditor }: FormOInput): Paper {
  const range = getFinancialYearRange(label);
  const audit = auditOf(records, label, auditor);
  const remarks = remarksOf(records.remarks, label);
  // Without the UDIN and the date: they belong to the audit report.
  const { name, below } = auditorLines(auditor && { ...auditor, udin: "", place: "", date: null });
  return {
    society,
    title: "Audit rectification report",
    subtitle: `Form O (rule 73) · Audit of FY ${label}`,
    landscape: true,
    lines: [
      {
        kind: "facts",
        rows: [
          ["Date of audit", audit.reportOn ? formatDate(audit.reportOn) : ""],
          ["Period covered by the audit", range ? `${formatDate(range.start)} to ${formatDate(range.end - 1)}` : label],
          ["Number and date of the order", appointment(records.meetings, label)],
          ["Name and designation of the auditor", audit.auditor || (auditor ? [name, ...below, auditor.firm].filter((part) => part && part !== "Auditor").join(", ") : "")],
        ],
      },
      {
        kind: "table",
        table: {
          sheet: "Form O",
          title: [],
          columns: [
            { header: "Serial no.", width: 8, nowrap: true },
            { header: "What the auditor observed", width: 25 },
            { header: "Explanation of the society, and what it did to put the matter right", width: 34 },
            { header: "Committee resolution, no. and date", width: 15 },
            { header: "Remarks of the auditor", width: 18 },
          ],
          rows: remarks.length
            ? remarks.map((r, i): ExcelCell[] => [remarkNumber(r, i), r.remark, whatWasDone(r) || LINES, audit.resolution, r.auditorSays || ROOM])
            : Array.from({ length: 5 }, (_, i): ExcelCell[] => [String(i + 1), LINES, LINES, "", ROOM]),
        },
      },
      {
        kind: "sign",
        places: [
          { above: [`For ${society.name || "the society"}`], name: "Chairman", below: [] },
          { above: [], name: "Secretary", below: [`Date: ${audit.sentOn ? formatDate(audit.sentOn) : "_".repeat(12)}`] },
          audit.auditor
            ? { above: [], name: audit.auditor, below: ["Auditor"] }
            : { above: auditor?.firm ? [`For ${auditor.firm}`] : [], name, below: [below.join(", ")].filter(Boolean) },
        ],
      },
    ],
  };
}

// ---- the register -----------------------------------------------------------------

export interface RegisterInput {
  society: SocietyProfile;
  records: SocietyRecords;
  /** The years in the app: who audited them. */
  years: Array<{ label: string; auditor: AuditorDetails | null }>;
  asOf: number;
}

/** Every remark of every audit that was entered, the latest year first (rule 65). */
export function objectionsRegister({ society, records, years, asOf }: RegisterInput): Paper {
  const labels = new Map([...Object.keys(records.audits).map((key) => [key, key] as const), ...records.remarks.map((r) => [yearKey(r.year), r.year] as const)]);
  const latestFirst = [...labels.values()].sort((a, b) => startOf(b) - startOf(a) || b.localeCompare(a));
  const lines = latestFirst.flatMap((label): PaperLine[] => {
    const auditor = years.find((y) => yearKey(y.label) === yearKey(label))?.auditor || null;
    const audit = auditOf(records, label, auditor);
    const remarks = records.remarks.filter((r) => yearKey(r.year) === yearKey(label));
    const about = [
      audit.auditor || namesAuditor(auditor) ? `Audited by ${audit.auditor || [auditor?.name, auditor?.firm].filter(Boolean).join(", ")}` : "",
      audit.reportOn ? `Report dated ${formatDate(audit.reportOn)}${audit.grade ? `, class ${audit.grade}` : ""}` : audit.grade ? `Class ${audit.grade}` : "",
      audit.sentOn
        ? `Reply (Form O) sent on ${formatDate(audit.sentOn)}${audit.ack ? `, acknowledgement ${audit.ack}` : ""}`
        : audit.reportOn && remarks.length
          ? `Reply (Form O) due by ${formatDate(replyDue(audit.reportOn))}`
          : "",
      audit.placedOn ? `Placed before the general body on ${formatDate(audit.placedOn)}` : "",
    ].filter(Boolean);
    return [
      { kind: "heading", text: `Audit of FY ${label}` },
      ...(about.length ? [{ kind: "text", text: about.map(sentence).join(" ") } as const] : []),
      remarks.length
        ? {
            kind: "table",
            table: {
              sheet: label,
              title: [],
              columns: [
                { header: "No.", width: 6, nowrap: true },
                { header: "What the auditor observed", width: 25 },
                { header: "What the society did", width: 29 },
                { header: "Done on", width: 10, nowrap: true },
                { header: "Paper that shows it", width: 11 },
                { header: "Remarks of the auditor", width: 11 },
                { header: "State", width: 8 },
              ],
              rows: remarks.map((r, i): ExcelCell[] => [remarkNumber(r, i), r.remark, r.reply, r.doneOn ? formatDate(r.doneOn) : "", r.proof, r.auditorSays, REMARK_STATES[r.state]]),
            },
          }
        : { kind: "text", text: "No remarks are entered." },
    ];
  });
  return {
    society,
    title: "Register of audit objections",
    subtitle: `As on ${formatDate(asOf)}`,
    landscape: true,
    lines: lines.length ? lines : [{ kind: "text", text: "No remarks of an auditor are entered yet." }],
  };
}
