/**
 * What a society keeps beside its accounts, for the audit and the yearly
 * papers: facts about it (registration, title, insurance), its meetings and
 * what they decided, the auditor's remarks with the replies to them, the
 * dates it kept, which papers lie in the audit file, what was counted and
 * certified on the last day, the words of the committee's yearly report, and
 * where an income belongs for the income tax.
 *
 * All of it is under societies/{id}/accounts/records and not in the year:
 * most of it is typed when the year is audited and locked already (the reply
 * to the auditor goes out in October). A lock leaves it out of the setup it
 * keeps (chartSnapshot).
 */
import type { ChartConfig } from "@/lib/accounts";
import { financialYearLabel } from "@/lib/brs";
import { yearLabelBefore } from "@/lib/format";
import type { TaxChoices } from "@/lib/incomeTax";
import { getFinancialYearRange } from "@/lib/memberDues";

/** Where a record is saved: recordPath(id, "meetings", key). */
export const recordPath = (societyId: string, ...rest: string[]) => ["societies", societyId, "accounts", "records", ...rest].join("/");

// ---- facts --------------------------------------------------------------------

export interface FactField {
  key: string;
  label: string;
  kind: "text" | "lines" | "date" | "money" | "number" | "choice";
  /** kind "choice": what is stored and what it says. */
  options?: Array<[value: string, label: string]>;
  hint?: string;
  placeholder?: string;
}

/** What is typed once and looked at every April. Every field may stay empty. */
export const FACT_GROUPS: Array<{ title: string; description: string; fields: FactField[] }> = [
  {
    title: "Registration and bye-laws",
    description: "From the registration certificate.",
    fields: [
      { key: "registeredOn", label: "Registered on", kind: "date" },
      { key: "village", label: "Village or town", kind: "text" },
      { key: "taluka", label: "Taluka or ward", kind: "text" },
      { key: "district", label: "District", kind: "text" },
      { key: "area", label: "Area of operation", kind: "text", placeholder: "e.g. the society's own plot" },
      { key: "byelaws", label: "Bye-laws in force", kind: "text", placeholder: "e.g. Model bye-laws of 2014, adopted on 10/08/2015" },
      { key: "borrowing", label: "Most the society may borrow", kind: "text", placeholder: "As the bye-laws say", hint: "The bye-laws name the limit; the auditor asks for it." },
    ],
  },
  {
    title: "Land and building",
    description: "From the conveyance deed, the property card and the completion certificate.",
    fields: [
      { key: "flats", label: "Flats and shops built", kind: "number" },
      { key: "building", label: "Buildings, wings, floors", kind: "text", placeholder: "e.g. 1 building, 2 wings, 4 floors" },
      { key: "completed", label: "Completed in", kind: "text", placeholder: "Year or date of the occupation certificate" },
      { key: "survey", label: "Survey or CTS number", kind: "text" },
      { key: "land", label: "Area of the land", kind: "text", placeholder: "e.g. 640 sq. metres" },
      {
        key: "title",
        label: "In whose name is the land?",
        kind: "choice",
        options: [
          ["society", "The society's: the conveyance is done"],
          ["lease", "The society has it on lease"],
          ["applied", "Not yet: deemed conveyance is applied for"],
          ["builder", "Not yet: still the builder's or the owner's"],
        ],
      },
      { key: "titleOn", label: "Date of the deed", kind: "date" },
      { key: "titleNo", label: "Number of the deed", kind: "text" },
      { key: "seller", label: "Land and building came from", kind: "text", placeholder: "e.g. the builder or the owner of the land" },
      { key: "landPrice", label: "Price of the land (₹)", kind: "money" },
      { key: "leaseRent", label: "Lease rent a year (₹)", kind: "money" },
      {
        key: "constructionCost",
        label: "Cost of construction (₹)",
        kind: "money",
        hint: "Without the land, as the architect certified it. The least a year for the sinking fund and the repair fund is worked out from it.",
      },
    ],
  },
  {
    title: "Furniture and equipment",
    description: "What the society owns besides land and building, for the yearly check that it is all there.",
    fields: [{ key: "things", label: "One thing a line", kind: "lines", placeholder: "e.g. Water pump, 1, pump room, bought in 2015 for ₹18,000" }],
  },
  {
    title: "Insurance",
    description: "From the policy of the building.",
    fields: [
      { key: "insurer", label: "Insurance company", kind: "text" },
      { key: "policyNo", label: "Policy number", kind: "text" },
      { key: "insuredSum", label: "Sum insured (₹)", kind: "money" },
      { key: "insuredTill", label: "Insured until", kind: "date" },
    ],
  },
  {
    title: "Safety checks",
    description: "When each was last done. Leave empty what the building doesn't have.",
    fields: [
      { key: "structuralOn", label: "Structural audit", kind: "date" },
      { key: "fireOn", label: "Fire system checked", kind: "date" },
      { key: "liftOn", label: "Lift inspected", kind: "date" },
    ],
  },
  {
    title: "Committee and staff",
    description: "",
    fields: [
      { key: "electedOn", label: "Committee elected on", kind: "date", hint: "A committee is elected for five years." },
      { key: "committeeSize", label: "Members of the committee", kind: "number" },
      { key: "cashHolder", label: "Who keeps the cash", kind: "text", hint: "Rule 107C: the Secretary, or a paid employee the committee names." },
      { key: "staff", label: "Staff paid by the society itself", kind: "lines", placeholder: "Name, work, pay a month – one a line. Leave empty if an agency sends them." },
    ],
  },
];

/** societies/{id}/accounts/records/facts: a date is a number (ms), everything else text or a number. */
export type SocietyFacts = Record<string, string | number | null | undefined>;

export const factText = (facts: SocietyFacts, key: string): string => (typeof facts[key] === "string" ? (facts[key] as string).trim() : "");
export const factNumber = (facts: SocietyFacts, key: string): number | null => {
  const value = Number(facts[key]);
  return facts[key] === null || facts[key] === undefined || facts[key] === "" || !Number.isFinite(value) ? null : value;
};

// ---- meetings -----------------------------------------------------------------

export const MEETING_KINDS = {
  agm: "Annual general meeting",
  sgm: "Special general meeting",
  committee: "Committee meeting",
  other: "Other meeting",
} as const;
export type MeetingKind = keyof typeof MEETING_KINDS;

/** What a meeting decided: "Resolution no. 4: …". */
export interface Decision {
  no: string;
  text: string;
  amount?: number | null;
}

/** …/records/meetings/{id} */
export interface Meeting {
  id: string;
  kind: MeetingKind;
  /** Day it is or was held. */
  date: number;
  /** An annual meeting: the year whose accounts it takes up, "2024-2025". "": the year before its day. */
  accountsOf: string;
  time: string;
  place: string;
  noticeOn: number | null;
  /** Members who came; null: not entered (a meeting to come). */
  present: number | null;
  /** One matter a line, in order. */
  agenda: string;
  decisions: Decision[];
  /** Proposed and seconded by, adjourned to …, anything for the minutes. */
  note: string;
}

// ---- the auditor's remarks ------------------------------------------------------

export const REMARK_STATES = { open: "Open", partly: "Partly done", closed: "Put right" } as const;
export type RemarkState = keyof typeof REMARK_STATES;

/** …/records/remarks/{id}: one objection of an auditor, open until it is put right. */
export interface AuditRemark {
  id: string;
  /** The year that was audited, "2024-2025". */
  year: string;
  /** "A", "B" or "C" of the report, or "". */
  part: string;
  /** Its number in the report. */
  number: string;
  remark: string;
  /** What the society answers, and what it did. */
  reply: string;
  doneOn: number | null;
  /** The paper that shows it: "Policy no. …", "Receipt no. …". */
  proof: string;
  /** What the auditor wrote on the reply. */
  auditorSays: string;
  state: RemarkState;
}

/** …/records/audits/{year}: the audit of a year and the reply to it. */
export interface AuditOfYear {
  /** Date on the report: the reply is due three months from it. */
  reportOn: number | null;
  /** "A" to "D". */
  grade: string;
  /** Committee resolution that approved the reply. */
  resolution: string;
  /** Reply (Form O) sent to the Registrar, and the acknowledgement. */
  sentOn: number | null;
  ack: string;
  /** Placed before the general body on. */
  placedOn: number | null;
  /** Who audited it, where Final accounts can't say: a locked year, or one that isn't in the app. */
  auditor: string;
}

// ---- dates and papers of a year ---------------------------------------------------

/** …/records/dates/{year}/{id}: a yearly duty that was done, or that this society doesn't have. */
export interface DateKept {
  doneOn: number | null;
  /** Acknowledgement or challan number. */
  ref: string;
  /** Doesn't apply: no lift, no staff of its own. */
  notOurs: boolean;
}

/** …/records/papers/{year}/{id}: a paper of the audit file that isn't made here. */
export type PaperState = "in" | "none";

/** …/records/answers/{year}/{question}: an answer for the auditor's forms, where the ready one was changed. */
export type Answers = Record<string, string>;

/** …/records/counts/{year}: what was counted and certified on the year's last day. */
export interface Counts {
  cash: number | null;
  /** By bank account: the balance on the bank's certificate. */
  banks: Record<string, number>;
}

/** …/records/report/{year}: the committee's yearly report, what the books can't know. */
export interface ReportWords {
  work: string;
  plans: string;
  thanks: string;
  /** No loans to committee members, no dividend, bonus or honorarium, no change in the society's work. */
  nil: boolean;
}

export interface SocietyRecords {
  facts: SocietyFacts;
  /** The latest first. */
  meetings: Meeting[];
  /** By year, the latest first, then as numbered. */
  remarks: AuditRemark[];
  audits: Record<string, AuditOfYear>;
  dates: Record<string, Record<string, DateKept>>;
  papers: Record<string, Record<string, PaperState>>;
  answers: Record<string, Answers>;
  counts: Record<string, Counts>;
  report: Record<string, ReportWords>;
  /** …/records/tax: for the society, not for one year. */
  tax: TaxChoices;
}

const text = (v: unknown) => (typeof v === "string" ? v : v === null || v === undefined ? "" : String(v));
const day = (v: unknown) => (typeof v === "number" && v > 0 ? v : null);
const count = (v: unknown) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const entries = (v: unknown) => Object.entries((v || {}) as Record<string, Record<string, unknown>>);
const oneOf = <T extends string>(v: unknown, list: Record<T, unknown>, otherwise: T): T => (typeof v === "string" && v in list ? (v as T) : otherwise);

/** As stored → as the pages use it. `chart` is societies/{id}/accounts (useYearData's `chart`). */
export function societyRecords(chart: ChartConfig | null | undefined): SocietyRecords {
  const raw = ((chart as { records?: unknown } | null | undefined)?.records || {}) as Record<string, Record<string, unknown>>;
  return {
    facts: (raw.facts || {}) as SocietyFacts,
    meetings: entries(raw.meetings)
      .map(
        ([id, m]): Meeting => ({
          id,
          kind: oneOf(m.kind, MEETING_KINDS, "other"),
          date: day(m.date) ?? 0,
          accountsOf: text(m.accountsOf),
          time: text(m.time),
          place: text(m.place),
          noticeOn: day(m.noticeOn),
          present: count(m.present),
          agenda: text(m.agenda),
          decisions: Object.values((m.decisions || {}) as Record<string, Partial<Decision>>)
            .filter(Boolean)
            .map((d) => ({ no: text(d.no), text: text(d.text), amount: count(d.amount) })),
          note: text(m.note),
        }),
      )
      // Always entered with a day. Without one it is what is left when one person deleted it while another changed it.
      .filter((m) => m.date > 0)
      .sort((a, b) => b.date - a.date),
    remarks: entries(raw.remarks)
      .map(
        ([id, r]): AuditRemark => ({
          id,
          year: text(r.year),
          part: text(r.part),
          number: text(r.number),
          remark: text(r.remark),
          reply: text(r.reply),
          doneOn: day(r.doneOn),
          proof: text(r.proof),
          auditorSays: text(r.auditorSays),
          state: oneOf(r.state, REMARK_STATES, "open"),
        }),
      )
      .filter((r) => r.year && r.remark)
      .sort((a, b) => b.year.localeCompare(a.year) || a.part.localeCompare(b.part) || a.number.localeCompare(b.number, "en", { numeric: true })),
    audits: Object.fromEntries(
      entries(raw.audits).map(([year, a]): [string, AuditOfYear] => [
        year,
        { reportOn: day(a.reportOn), grade: text(a.grade), resolution: text(a.resolution), sentOn: day(a.sentOn), ack: text(a.ack), placedOn: day(a.placedOn), auditor: text(a.auditor) },
      ]),
    ),
    dates: Object.fromEntries(
      entries(raw.dates).map(([year, kept]) => [
        year,
        Object.fromEntries(entries(kept).map(([id, d]): [string, DateKept] => [id, { doneOn: day(d.doneOn), ref: text(d.ref), notOurs: !!d.notOurs }])),
      ]),
    ),
    papers: (raw.papers || {}) as SocietyRecords["papers"],
    answers: (raw.answers || {}) as SocietyRecords["answers"],
    counts: Object.fromEntries(
      entries(raw.counts).map(([year, c]): [string, Counts] => [
        year,
        {
          cash: count(c.cash),
          banks: Object.fromEntries(Object.entries((c.banks || {}) as Record<string, unknown>).flatMap(([id, v]) => (count(v) === null ? [] : [[id, Number(v)]]))),
        },
      ]),
    ),
    report: Object.fromEntries(
      entries(raw.report).map(([year, w]): [string, ReportWords] => [year, { work: text(w.work), plans: text(w.plans), thanks: text(w.thanks), nil: w.nil === true }]),
    ),
    tax: (raw.tax || {}) as TaxChoices,
  };
}

/** The meetings held or called in a year. */
export const meetingsBetween = (meetings: Meeting[], start: number, end: number): Meeting[] => meetings.filter((m) => m.date >= start && m.date < end);

/** The year whose accounts an annual meeting takes up. A society behind with its audit holds it late: then it is entered. */
export const yearOfAccounts = (m: Pick<Meeting, "date"> & Partial<Pick<Meeting, "accountsOf">>): string =>
  m.accountsOf || yearLabelBefore(financialYearLabel(m.date));

/** The annual meeting the accounts of a year went to. `yearEnd`: the moment the year is over. */
export const agmOfAccounts = (meetings: Meeting[], yearEnd: number): Meeting | null =>
  meetings.filter((m) => m.kind === "agm" && getFinancialYearRange(yearOfAccounts(m))?.end === yearEnd).sort((a, b) => a.date - b.date)[0] || null;

/** A key for a new meeting or remark. Made without the database, which this file has nothing to do with: tests can read it. */
export const newRecord = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** "2024-2025" is a safe key; anything typed as a year is made one. */
export const yearKey = (label: string | undefined) => (label || "").trim().replace(/[.#$/[\]\s]+/g, "-") || "year";
