/**
 * The papers of a meeting, made from what the Meetings page keeps of it: the
 * notice that calls it, a draft of its minutes, and the list of a year's
 * meetings the auditor asks for (audit form 1, question 5).
 *
 * The days of notice, the quorum and what the notice must say follow rule
 * 106C-13 and the Model bye-laws, nos. 94 to 107. They are shown and printed,
 * never enforced: a society may have bye-laws of its own.
 */
import { financialYearLabel } from "@/lib/brs";
import { formatDate } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";
import { startOfDay } from "@/lib/memberDues";
import type { Paper, PaperLine } from "@/lib/paper";
import type { SocietyProfile } from "@/lib/society";
import { type Decision, MEETING_KINDS, type Meeting, type MeetingKind, agmOfAccounts, meetingsBetween, yearOfAccounts } from "@/lib/societyRecords";

const DAY = 86400000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const NAMES: Record<MeetingKind, string> = {
  agm: "annual general meeting",
  sgm: "special general meeting",
  committee: "committee meeting",
  other: "meeting",
};
const blank = (letters: number) => "_".repeat(letters);
/** "a, b and c" */
export const andList = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : words[0] || "");

type Called = Pick<Meeting, "kind" | "date" | "agenda">;

export const isGeneral = (kind: MeetingKind) => kind === "agm" || kind === "sgm";
/** "Annual general meeting on 20/09/2026" */
export const meetingName = (m: Pick<Meeting, "kind" | "date">) => `${MEETING_KINDS[m.kind]} on ${formatDate(m.date)}`;
/** The same inside a sentence. */
export const theMeeting = (m: Pick<Meeting, "kind" | "date">) => `the ${MEETING_KINDS[m.kind].toLowerCase()} on ${formatDate(m.date)}`;
export const dayAndDate = (date: number) => `${WEEKDAYS[new Date(date).getDay()]}, ${formatDate(date)}`;

/** "10.30 am", "6 pm" or "18:30" in minutes of the day; null: it can't be told, as with "10.30" alone. */
export function minutesOf(time: string): number | null {
  const [, hours, minutes = "0", half = ""] = /^(\d{1,2})(?:\s*[.:]\s*(\d{2}))?\s*([ap])?\.?\s*(?:m\.?)?$/i.exec(time.trim()) || [];
  const [h, m] = [Number(hours), Number(minutes)];
  if (!hours || h > 23 || m > 59) return null;
  if (!half) return h > 12 || h === 0 ? h * 60 + m : null;
  return h > 12 ? h * 60 + m : ((h % 12) + (half.toLowerCase() === "p" ? 12 : 0)) * 60 + m;
}
const clock = (minutes: number) => `${Math.floor(minutes / 60) % 12 || 12}.${String(minutes % 60).padStart(2, "0")} ${minutes % 1440 < 720 ? "am" : "pm"}`;
/** Every time in one way, "6.30 pm". Other words stay as they were typed. */
export function clockTime(time: string): string {
  const minutes = minutesOf(time);
  return minutes === null ? time.trim() : clock(minutes);
}
function halfAnHourAfter(time: string): string {
  const minutes = minutesOf(time);
  return minutes === null ? "" : clock(minutes + 30);
}

/**
 * The matters as typed, without numbers of their own ("1. ", "2)"): the papers
 * number them. An amount or a date stays: "7.50 lakh for the painting".
 */
export const agendaMatters = (agenda: string): string[] =>
  agenda
    .split("\n")
    .map((line) => line.trim().replace(/^[\d०-९]+\s*(?:\)|\.(?![\d०-९]))\s*/, ""))
    .filter(Boolean);

// ---- notice and quorum ------------------------------------------------------------

/** A special meeting on redevelopment is stricter: 14 days, and two-thirds of all the members (rule 106C-13). */
const isRedevelopment = (m: Called) => m.kind === "sgm" && /\bre[\s-]?develop|पुनर्विकास/i.test(m.agenda);

/** Days between the notice and the meeting; neither of the two counts. 0: none is laid down. */
export const daysNeeded = (m: Called): number => (m.kind === "agm" || isRedevelopment(m) ? 14 : m.kind === "sgm" ? 5 : 0);
export const clearDays = (noticeOn: number, date: number): number => Math.round((startOfDay(date) - startOfDay(noticeOn)) / DAY) - 1;

/** The last day the notice may go out: 12/09 for a meeting on 27/09. */
export function noticeBy(m: Called): number | null {
  const needed = daysNeeded(m);
  const day = new Date(m.date);
  return needed ? new Date(day.getFullYear(), day.getMonth(), day.getDate() - needed - 1).getTime() : null;
}

/** Was the notice early enough? null: nothing is laid down, or its day isn't entered. */
export function noticeCheck(m: Called & Pick<Meeting, "noticeOn">): { ok: boolean; text: string } | null {
  const needed = daysNeeded(m);
  if (!needed || !m.noticeOn) return null;
  const days = clearDays(m.noticeOn, m.date);
  if (days < 0) return { ok: false, text: "The notice is dated on or after the day of the meeting." };
  if (days > 120) return { ok: false, text: "The notice is dated more than four months before the meeting. Is the year right?" };
  const text = `${days} clear day${days === 1 ? "" : "s"} before the meeting`;
  return days >= needed ? { ok: true, text } : { ok: false, text: `Only ${text}; ${needed} are asked for.` };
}

/** How many must be present: two-thirds of the members or 20, whichever is less. */
export function quorumOf(m: Called, members: number): number {
  const twoThirds = Math.ceil((members * 2) / 3);
  return isRedevelopment(m) ? twoThirds : Math.min(twoThirds, 20);
}

/**
 * The usual matters, to start the agenda from. `electedOn`: when the
 * committee was elected, for five years; `accountsOf`: an annual meeting's
 * accounts, when not of the year before. A special meeting takes up what it
 * is called for, so it has none.
 */
export function usualAgenda(kind: MeetingKind, date: number, electedOn: number | null = null, accountsOf = ""): string[] {
  const other = "To take up any other matter with the leave of the chair";
  if (kind === "committee")
    return [
      "To read and confirm the minutes of the last committee meeting",
      "To go through the receipts and payments since then and the balances of bank and cash",
      "To approve the bills and payments",
      "To go through the members' dues and decide on their recovery",
      "To take up repairs and complaints",
      "To take up applications for membership and transfer, if any",
      other,
    ];
  if (kind !== "agm") return [];
  const now = financialYearLabel(date);
  const accounts = yearOfAccounts({ date, accountsOf });
  const elected = electedOn ? new Date(electedOn) : null;
  const election = elected && new Date(elected.getFullYear() + 5, elected.getMonth(), elected.getDate()).getTime();
  return [
    "To read and confirm the minutes of the last general meeting, and to hear what was done on its decisions",
    `To consider the committee's report for FY ${accounts}`,
    `To consider and accept the audited accounts for FY ${accounts}`,
    `To consider the audit report for FY ${accounts} and the committee's reply to the last audit report`,
    "To note the loans to committee members, their families and their firms, if any",
    `To decide the use of the surplus of FY ${accounts}, or how its deficit is met`,
    `To consider the budget for FY ${now}`,
    ...(election && election < date + 366 * DAY ? [`To take up the election of the managing committee, due on ${formatDate(election)}`] : []),
    `To appoint the auditor for FY ${now} and fix the fee`,
    "To note the members who joined and left since the last meeting",
    other,
  ];
}

/**
 * The number the next decision gets: one more than the last of this meeting.
 * Its first one runs on from the meeting before (general body and committee
 * apart) when that one's numbers ran on too, and is 1 otherwise. "" when the
 * society numbers them in a way of its own.
 */
export function nextDecisionNo(meeting: Pick<Meeting, "kind" | "date">, typed: Array<Pick<Decision, "no">>, meetings: Meeting[]): string {
  const plain = (d?: Pick<Decision, "no">) => (d && /^\d+$/.test(d.no.trim()) ? Number(d.no) : null);
  const after = (n: number | null) => (n === null ? "" : String(n + 1));
  if (typed.length) return after(plain(typed[typed.length - 1]));
  const before = meetings
    .filter((m) => isGeneral(m.kind) === isGeneral(meeting.kind) && m.date < meeting.date && m.decisions.length)
    .sort((a, b) => b.date - a.date)[0];
  if (!before) return "1";
  const [first, last] = [plain(before.decisions[0]), plain(before.decisions[before.decisions.length - 1])];
  return first === 1 ? "1" : after(last);
}

export interface MeetingPaperInput {
  society: SocietyProfile;
  meeting: Meeting;
  /** Members on the day of the meeting. */
  members: number;
}

function notes(meeting: Meeting, members: number): string[] {
  if (!isGeneral(meeting.kind)) return ["If you cannot come, please tell the Secretary before the meeting."];
  const quorum = quorumOf(meeting, members);
  const present = members ? `At least ${quorum} of the ${members} members must be present` : "Enough members must be present";
  const later = halfAnHourAfter(meeting.time) || blank(12);
  return [
    isRedevelopment(meeting)
      ? `${present}: redevelopment needs two-thirds of all the members (rule 106C-13).`
      : `${present} (two-thirds of the members or 20, whichever is less). If they are not there within half an hour, the meeting is adjourned to ${later} on the same day at the same place, and the business will then be done whatever the number present.`,
    ...(meeting.kind === "agm"
      ? [
          "Copies of the audited accounts and of the committee's report are on the notice board of the society. Please give questions on them to the Secretary in writing before the meeting, so that the answers are ready.",
        ]
      : []),
    "Please come yourself: a proxy, a power of attorney or an authority letter is not accepted (Model bye-laws, no. 103).",
  ];
}

export function meetingNotice({ society, meeting, members }: MeetingPaperInput): Paper {
  const { kind, date, time, place, noticeOn } = meeting;
  const matters = agendaMatters(meeting.agenda);
  const called: Record<MeetingKind, string> = {
    agm: `Notice is given that the annual general meeting of the society on the accounts for FY ${yearOfAccounts(meeting)} will be held as follows.`,
    sgm: "Notice is given that a special general meeting of the society will be held as follows.",
    committee: "The managing committee will meet as follows.",
    other: "A meeting will be held as follows.",
  };
  const lines: PaperLine[] = [
    { kind: "text", text: `To\n${isGeneral(kind) ? "All members of the society" : kind === "committee" ? "The members of the managing committee" : "All concerned"}` },
    { kind: "text", text: called[kind] },
    {
      kind: "facts",
      rows: [
        ["Day and date", dayAndDate(date)],
        ["Time", clockTime(time)],
        ["Place", place],
      ],
    },
    { kind: "heading", text: "Agenda" },
    matters.length ? { kind: "list", numbered: true, items: matters } : { kind: "fill", label: "1.", lines: 4 },
    { kind: "heading", text: "Please note" },
    { kind: "list", items: notes(meeting, members) },
    {
      kind: "sign",
      places: [
        {
          above: [...(isGeneral(kind) ? ["By order of the managing committee,"] : []), `For ${society.name || "the society"}`],
          name: "Secretary",
          below: [],
        },
      ],
    },
  ];
  if (isGeneral(kind)) lines.push({ kind: "text", small: true, text: "Copies to the notice board, the Registrar and the housing federation." });
  return { society, title: `Notice of ${kind === "agm" ? "the" : "a"} ${NAMES[kind]}`, subtitle: `Date: ${noticeOn ? formatDate(noticeOn) : blank(16)}`, lines };
}

// ---- minutes ------------------------------------------------------------------------

const movers = `Proposed by ${blank(17)}  Seconded by ${blank(17)}  For ${blank(4)}  Against ${blank(4)}`;

function resolution({ no, text, amount }: Decision): PaperLine[] {
  const words = [text, amount ? `Amount: ${formatMoney(amount)}.` : ""].filter(Boolean).join(" ");
  return [
    { kind: "text", text: `Resolution no. ${no || blank(6)}: ${words}` },
    { kind: "text", text: movers },
  ];
}

/** What the Secretary completes by hand or in Word, reads out and gets signed. */
export function meetingMinutes({ society, meeting, members }: MeetingPaperInput): Paper {
  const { kind, date, time, place, noticeOn, present, decisions } = meeting;
  const general = isGeneral(kind);
  const quorum = quorumOf(meeting, members);
  const later = halfAnHourAfter(time);
  const lines: PaperLine[] = [
    {
      kind: "facts",
      rows: [
        ["Day and date", dayAndDate(date)],
        ["Began at", clockTime(time)],
        ["Place", place],
        ...(general ? ([["Notice given on", noticeOn ? formatDate(noticeOn) : ""]] as Array<[string, string]>) : []),
        ["In the chair", ""],
        ["Members present", present === null ? "" : `${present}${general && members ? ` of ${members}` : ""}`],
        ...(general && members ? ([["Quorum", `${quorum} members`]] as Array<[string, string]>) : []),
      ],
    },
  ];
  if (!general) lines.push({ kind: "fill", label: "Names of those present", lines: 1 });
  if (general && members && present !== null)
    lines.push({
      kind: "text",
      text:
        present >= quorum
          ? "The quorum was present. The Secretary read out the notice and the agenda."
          : isRedevelopment(meeting)
            ? "The quorum was not present."
            : `The quorum was not present within half an hour. As the notice says, the meeting was adjourned and held at ${later || blank(12)} on the same day at the same place.`,
    });
  agendaMatters(meeting.agenda).forEach((matter, i) => {
    lines.push({ kind: "heading", text: `${i + 1}. ${matter}` }, { kind: "fill", label: "Discussed and decided:", lines: 1 });
  });
  lines.push({ kind: "heading", text: "Decisions" });
  if (decisions.length) lines.push(...decisions.flatMap(resolution));
  else [1, 2].forEach(() => lines.push({ kind: "fill", label: "Resolution no.", lines: 1 }, { kind: "text", text: movers }));
  if (meeting.note.trim()) lines.push({ kind: "text", text: meeting.note.trim() });
  lines.push({ kind: "fill", label: "The meeting ended with thanks to the chair at" }, { kind: "sign", places: ["Chairman of the meeting", "Secretary"] });
  if (general) lines.push({ kind: "text", small: true, text: "Remarks on this draft may be given to the Secretary in writing within 15 days of receiving it." });
  return { society, title: `Minutes of the ${NAMES[kind]}`, subtitle: "Draft", lines };
}

// ---- the year's list for the auditor --------------------------------------------------

export interface YearsMeetingsInput {
  society: SocietyProfile;
  yearLabel: string;
  /** All that are kept, of any year. */
  meetings: Meeting[];
  start: number;
  /** The moment the year ends. */
  end: number;
  now: number;
}

/** Held in the year up to now, the earliest first. */
export const meetingsHeld = ({ meetings, start, end, now }: Pick<YearsMeetingsInput, "meetings" | "start" | "end" | "now">): Meeting[] =>
  meetingsBetween(meetings, start, end)
    .filter((m) => m.date <= now)
    .sort((a, b) => a.date - b.date);

/** How often the committee met: the auditor asks, and the bye-laws want one meeting a month at least. */
export function committeeMet(input: Pick<YearsMeetingsInput, "meetings" | "start" | "end" | "now">): { enough: boolean; text: string } {
  const { start, end, now } = input;
  const met = meetingsHeld(input).filter((m) => m.kind === "committee").length;
  const [from, today] = [new Date(start), new Date(now)];
  const months = now >= end ? 12 : (today.getFullYear() - from.getFullYear()) * 12 + today.getMonth() - from.getMonth();
  const when = now >= end ? "in the year" : "so far this year";
  const text = met ? `${met} committee meeting${met === 1 ? "" : "s"} ${when}` : `No committee meeting entered ${when}`;
  return met >= months ? { enough: true, text: `${text}.` } : { enough: false, text: `${text}. The Model bye-laws (no. 126) ask for one a month at least.` };
}

/** "12, 13, 14", or how many there are when they have no numbers. */
export function decisionNumbers(decisions: Decision[]): string {
  if (!decisions.length) return "";
  const numbers = decisions.map((d) => d.no.trim()).filter(Boolean);
  return numbers.length === decisions.length ? `No${numbers.length > 1 ? "s" : ""}. ${numbers.join(", ")}` : String(decisions.length);
}

export function meetingsList(input: YearsMeetingsInput): Paper {
  const { society, yearLabel, start, end, now } = input;
  const held = meetingsHeld(input);
  const yearOver = now >= end;
  const until = formatDate(yearOver ? end - 1 : now);
  const agm = agmOfAccounts(input.meetings, end);
  const count = (kind: MeetingKind, dates: boolean) => {
    const own = held.filter((m) => m.kind === kind);
    if (!own.length) return "None";
    return dates ? `${own.length}, held on ${own.map((m) => formatDate(m.date)).join(", ")}` : String(own.length);
  };
  const check = agm && noticeCheck(agm);
  const notice = agm?.noticeOn ? `, by the notice of ${formatDate(agm.noticeOn)}${check?.ok ? ` (${check.text})` : ""}` : "";
  const lines: PaperLine[] = [
    {
      kind: "facts",
      rows: [
        ["Annual general meetings", count("agm", true)],
        ["Special general meetings", count("sgm", true)],
        ["Committee meetings", count("committee", false)],
        ["Other meetings", count("other", false)],
      ],
    },
  ];
  if (held.length)
    lines.push({
      kind: "table",
      table: {
        sheet: "Meetings",
        title: [],
        columns: [
          { header: "No.", width: 6, nowrap: true },
          { header: "Date", width: 13, nowrap: true },
          { header: "Meeting", width: 26 },
          { header: "Notice given on", width: 16 },
          { header: "Present", width: 10 },
          { header: "Decisions", width: 22 },
        ],
        rows: held.map((m, i) => [
          String(i + 1),
          formatDate(m.date),
          MEETING_KINDS[m.kind],
          m.noticeOn ? formatDate(m.noticeOn) : "",
          m.present === null ? "" : String(m.present),
          decisionNumbers(m.decisions),
        ]),
      },
    });
  if (agm)
    lines.push({
      kind: "text",
      text: `The accounts for FY ${yearLabel} ${agm.date <= now ? "were" : "will be"} placed before the annual general meeting on ${formatDate(agm.date)}${notice}.`,
    });
  lines.push({ kind: "sign", places: ["Secretary", "Chairman"] });
  return { society, title: "Meetings of the year", subtitle: `FY ${yearLabel}: ${formatDate(start)} to ${until}`, lines };
}
