/**
 * The questions of the statutory audit as the auditor has to answer them:
 * audit Form No. 1 (every society) and Form No. 28 (housing societies), in
 * plain words. Each has an answer drafted from what is kept here
 * (auditAnswers.ts), which can be changed on "Auditor's questions".
 *
 * No print of the department's forms could be had: the numbers follow a
 * published sample, and what the rules of June 2026 changed is worked in.
 */
import * as A from "@/lib/auditAnswers";
import { formatDate } from "@/lib/dateFormat";
import type { Paper } from "@/lib/paper";
import type { Answers } from "@/lib/societyRecords";
import type { ExcelCell } from "@/lib/tableExcel";

/** What would answer a question the drafts can't. */
export interface Need {
  /** Follows "In Meetings, …" where there is a place, else a sentence of its own. */
  text: string;
  /** "facts": the form with the facts, "society": the society's own page, else a page of the year. Missing: only the society's papers say it. */
  place?: keyof typeof PLACES;
}

/** Names of those places, as the menu has them. */
export const PLACES = {
  facts: "Facts about the society",
  society: "Society details",
  "/members": "Members",
  "/accounts": "Final accounts",
  "/registers": "Registers",
  "/meetings": "Meetings",
  "/audit?tab=remarks": "Audit remarks",
  "/last-year": "Last year's figures",
  "/bank": "Bank check",
  "/papers/bank-letter": "Letter to the bank",
  "/funds": "Funds & FDs",
  "/assets": "Assets & depreciation",
  "/demands": "Charges & interest",
  "/papers/property": "Property register",
} as const;

export interface AuditQuestion {
  /** Its answers are kept under this: never changed, never used again. */
  id: string;
  /** Its number in the form. */
  no: string;
  question: string;
  answer: (x: A.AnswersInput) => string;
  need?: Need;
  /** Ready sentences for what the books can't say. */
  choices?: string[];
  /** The auditor writes it in: nobody here has to. */
  auditors?: boolean;
  /** Asked twice: answered as that question is. */
  sameAs?: string;
}

export interface AuditForm {
  id: string;
  name: string;
  /** "Form 1", before the number of a question. */
  short: string;
  about: string;
  groups: Array<{ no: string; title: string; questions: AuditQuestion[] }>;
}

const nobodyElse = () => "";
const FACT = (text: string): Need => ({ text, place: "facts" });
const FROM_REGISTERS = (text: string): Need => ({ text, place: "/registers" });
const NO_MEMBERS: Need = { text: "enter the members first.", place: "/members" };
const FROM_MEETINGS: Need = { text: "enter the meetings of the year.", place: "/meetings" };

/** Asked for a building being put up. */
const onlyWhenBuilding = (id: string, no: string, question: string): AuditQuestion => ({
  id,
  no,
  question,
  answer: A.finished,
  need: FACT("enter when the building was completed: it answers all of these."),
  choices: ["Not applicable – the building is complete."],
});

const FORM_1: AuditForm = {
  id: "f1",
  name: "Audit Form No. 1",
  short: "Form 1",
  about: "For every co-operative society.",
  groups: [
    {
      no: "",
      title: "The society",
      questions: [
        { id: "f1-reg", no: "Top", question: "Registration number and date", answer: A.registration, need: FACT("enter the day of registration.") },
        { id: "f1-address", no: "Top", question: "Address", answer: A.address, need: { text: "enter it once.", place: "society" } },
        { id: "f1-place", no: "Top", question: "Village or town, taluka and district", answer: A.place, need: FACT("enter them once.") },
        { id: "f1-area", no: "Top", question: "Area of operation; branches, if any", answer: A.fact("area"), need: FACT("enter it once, from the bye-laws.") },
      ],
    },
    {
      no: "1",
      title: "The audit",
      questions: [
        { id: "f1-1a", no: "1", question: "Auditor's name, post and office", answer: A.auditor, need: { text: "name the auditor: “Add them”, under each statement.", place: "/accounts" } },
        { id: "f1-1b", no: "1", question: "Period audited", answer: A.period },
        { id: "f1-1c", no: "1", question: "Audit begun on, ended on, memo sent on", answer: A.auditDates, auditors: true },
      ],
    },
    {
      no: "2",
      title: "Members",
      questions: [
        {
          id: "f1-2i",
          no: "2 (i)",
          question: "Number of members: individuals, nominal members, societies, others, and in all",
          answer: A.memberCount,
          need: NO_MEMBERS,
        },
        { id: "f1-2ii", no: "2 (ii)", question: "Were new members admitted, and did they pay the entrance fee?", answer: A.newMembers, need: FROM_REGISTERS("enter the day the member was admitted.") },
        {
          id: "f1-2iii",
          no: "2 (iii)",
          question: "Are their applications in order and filed?",
          answer: A.applications,
          need: { text: "Look in the members' file." },
          choices: ["Yes – in order, in the members' file."],
        },
        { id: "f1-2iv", no: "2 (iv)", question: "Is the register of members kept in Form I (rules 32 and 65)?", answer: A.formI, need: FROM_REGISTERS("enter the day each member was admitted.") },
        { id: "f1-2v", no: "2 (v)", question: "Is the list of members kept in Form J (rule 33)?", answer: A.formJ, need: NO_MEMBERS },
        { id: "f1-2vi", no: "2 (vi)", question: "Is it noted in the register why a member left (sale, death, removal)?", answer: A.whyGone, need: FROM_REGISTERS("enter why the member left.") },
        { id: "f1-2vii", no: "2 (vii)", question: "Are resignations in order and accepted?", answer: A.resignations, need: FROM_REGISTERS("enter why the member left.") },
        { id: "f1-2viii", no: "2 (viii)", question: "Are nominations entered in the register of members (rule 106C-9)?", answer: A.nominations, need: FROM_REGISTERS("enter the nominees of each member.") },
      ],
    },
    {
      no: "3",
      title: "Shares",
      questions: [
        {
          id: "f1-3i",
          no: "3 (i)",
          question: "Are the applications for shares in order?",
          answer: A.shareApplications,
          need: { text: "Look in the members' file." },
          choices: ["Yes – in order, in the members' file."],
        },
        { id: "f1-3ii", no: "3 (ii)", question: "Is the register of shares up to date?", answer: A.shareRegister, need: FROM_REGISTERS("enter each member's shares.") },
        { id: "f1-3iii", no: "3 (iii)", question: "Do its entries agree with the cash book?", answer: A.sharesAndCash, need: FROM_REGISTERS("enter each member's shares.") },
        { id: "f1-3iv", no: "3 (iv)", question: "Is the share ledger, with each member's shares, up to date?", answer: A.shareLedger, need: FROM_REGISTERS("enter each member's shares.") },
        { id: "f1-3v", no: "3 (v)", question: "Does its total agree with share capital in the balance sheet?", answer: A.sharesAndCapital, need: FROM_REGISTERS("enter each member's shares.") },
        { id: "f1-3vi", no: "3 (vi)", question: "Are certificates issued for all shares?", answer: A.certificates, need: FROM_REGISTERS("enter the number of each share certificate.") },
        {
          id: "f1-3vii",
          no: "3 (vii)",
          question: "Do transfers and refunds of shares follow the Act, the Rules and the bye-laws?",
          answer: A.shareTransfers,
          need: { text: "enter the meeting that accepted the new member, with the name in its decision.", place: "/meetings" },
        },
      ],
    },
    {
      no: "4",
      title: "Borrowing",
      questions: [
        { id: "f1-4", no: "4", question: "Limit for borrowing in the bye-laws; was it raised or crossed, and with whose permission?", answer: A.borrowing, need: FACT("enter the limit once, from the bye-laws.") },
      ],
    },
    {
      no: "5",
      title: "Meetings",
      questions: [
        { id: "f1-5a", no: "5", question: "Annual general meeting held on", answer: A.annualMeeting, need: FROM_MEETINGS },
        { id: "f1-5b", no: "5", question: "Special general meetings held on", answer: A.specialMeetings, need: FROM_MEETINGS },
        { id: "f1-5c", no: "5", question: "Committee and other meetings: how many", answer: A.committeeMeetings, need: FROM_MEETINGS },
      ],
    },
    {
      no: "6",
      title: "Earlier audits",
      questions: [
        {
          id: "f1-6a",
          no: "6",
          question: "Replies to earlier audits (Form O): sent when? If not, why?",
          answer: A.repliesSent,
          need: { text: "enter last year's audit and the day its reply was sent.", place: "/audit?tab=remarks" },
        },
        {
          id: "f1-6b",
          no: "6",
          question: "Are important points of earlier audits still not put right?",
          answer: A.openPoints,
          need: { text: "enter the remarks of last year's audit.", place: "/audit?tab=remarks" },
          choices: ["No – the last audit left no such points."],
        },
      ],
    },
    {
      no: "7",
      title: "Audit fee",
      questions: [
        {
          id: "f1-7",
          no: "7",
          question: "Last audit fee: which year, how much, paid when and how; if unpaid, why?",
          answer: A.auditFee,
          need: { text: "Look in the last audit report and its bill." },
        },
      ],
    },
    {
      no: "8",
      title: "Internal audit",
      questions: [
        {
          id: "f1-8",
          no: "8",
          question: "Internal audit: by whom, for which period; is its report on file, and do the auditors work together?",
          answer: nobodyElse,
          need: { text: "Look in the minutes of the annual general meeting." },
          choices: ["No internal auditor is appointed."],
        },
      ],
    },
    {
      no: "9",
      title: "Secretary, manager and staff",
      questions: [
        {
          id: "f1-9a",
          no: "9",
          question: "Manager or Secretary: name, pay, member or not, money owed",
          answer: nobodyElse,
          need: { text: "For example: Asha Demo, Secretary, a member, no pay, owes nothing." },
        },
        { id: "f1-9b", no: "9", question: "Staff: name, work, pay, joined on, security given", answer: A.staff, need: FACT("enter the staff once, one a line.") },
      ],
    },
    {
      no: "10",
      title: "Act, Rules and bye-laws",
      questions: [
        {
          id: "f1-10a",
          no: "10",
          question: "Does the society have copies of the Act, the Rules and its registered bye-laws?",
          answer: A.bookCopies,
          need: { text: "Look in the society's office." },
          choices: ["Yes – the Act, the Rules and the registered bye-laws."],
        },
        { id: "f1-10b", no: "10", question: "Sections, rules and bye-laws that were not kept", answer: nobodyElse, auditors: true },
        {
          id: "f1-10c",
          no: "10",
          question: "Are the society's own rules approved, and are they followed?",
          answer: nobodyElse,
          need: { text: "Rules the general body made besides the bye-laws, for example for parking." },
          choices: ["The society has no rules of its own besides the bye-laws."],
        },
      ],
    },
    {
      no: "11",
      title: "Last year's result",
      questions: [
        { id: "f1-11a", no: "11", question: "Surplus or deficit of last year", answer: A.lastYearResult, need: { text: "enter last year's income and expenditure.", place: "/last-year" } },
        { id: "f1-11b", no: "11", question: "How was the surplus shared out?", answer: A.surplusUsed, need: { text: "enter last year's income and expenditure.", place: "/last-year" } },
      ],
    },
    {
      no: "12",
      title: "Cash, bank and investments",
      questions: [
        { id: "f1-12a", no: "12 (a)", question: "Cash in hand as per the cash book", answer: A.cashInHand },
        { id: "f1-12a2", no: "12 (a)", question: "Cash counted: how much, on which day; is the cash book signed?", answer: nobodyElse, auditors: true },
        { id: "f1-12a3", no: "12 (a)", question: "Who keeps the cash, and is that person authorised (rule 107C)?", answer: A.cashKeeper, need: FACT("enter who keeps the cash.") },
        { id: "f1-12a4", no: "12 (a)", question: "Most cash in hand at the end of a day", answer: A.mostCash },
        {
          id: "f1-12a5",
          no: "12 (a)",
          question: "Is the cash kept safely, and taken to the bank safely?",
          answer: A.cashSafe,
          need: { text: "Say where it is kept, and who takes it to the bank." },
          choices: ["Yes – locked away, and taken to the bank by a member of the committee."],
        },
        { id: "f1-12b", no: "12 (b)", question: "Do the bank balances agree with the statement or passbook?", answer: A.bankAgrees, need: { text: "enter what the bank shows on the last day.", place: "/bank" } },
        {
          id: "f1-12b2",
          no: "12 (b)",
          question: "Do they agree with the banks' certificates?",
          answer: A.bankCertificates,
          need: { text: "print the letter that asks each bank for it; then enter the balance in Bank check.", place: "/papers/bank-letter" },
        },
        { id: "f1-12c", no: "12 (c)", question: "Investments held", answer: A.investments, need: { text: "enter each deposit with its receipt number.", place: "/funds" } },
        {
          id: "f1-12c2",
          no: "12 (c)",
          question: "Are the receipts at hand and in the society's name (if pledged: the bank's certificate)?",
          answer: A.receiptsSeen,
          need: { text: "Take out the receipts and look." },
          choices: ["Yes – all receipts are at hand and in the society's name."],
        },
        { id: "f1-12c3", no: "12 (c)", question: "Is the interest on them collected?", answer: A.interestCollected, need: { text: "enter the interest of the year.", place: "/funds" } },
        { id: "f1-12c4", no: "12 (c)", question: "Is the register of investments up to date?", answer: A.investmentRegister, need: { text: "enter each deposit with its receipt number.", place: "/funds" } },
      ],
    },
    {
      no: "13",
      title: "Property",
      questions: [
        { id: "f1-13a", no: "13 (1)", question: "Are the property registers up to date?", answer: A.propertyRegisters, need: FACT("enter the land and building.") },
        {
          id: "f1-13b",
          no: "13 (2)",
          question: "Is a list of the physical check on file, and does it agree with the balance sheet?",
          answer: A.physicalCheck,
          need: { text: "print the list of furniture and equipment, look at each thing and sign it.", place: "/papers/property" },
          choices: [`Yes – checked on ${A.BLANK}; it agrees with the balance sheet.`],
        },
        { id: "f1-13c", no: "13 (3)", question: "Are the title deeds in the society's name? (To be shown to the auditor.)", answer: A.title, need: FACT("enter in whose name the land is.") },
        { id: "f1-13d", no: "13 (4)", question: "Is the property insured?", answer: A.insurance, need: FACT("enter the policy of the building, or type an earlier one here."), choices: ["No – the building is not insured."] },
        { id: "f1-13e", no: "13 (5)", question: "Is depreciation charged, and at what rates?", answer: A.depreciation, need: { text: "charge the depreciation, once the year is over.", place: "/assets" }, choices: [A.NO_DEPRECIATION] },
        {
          id: "f1-13f",
          no: "13 (6)",
          question: "Was the draft audit memo discussed by the committee? If not, why?",
          answer: A.draftDiscussed,
          need: { text: "enter the committee meeting that discussed the draft of the audit.", place: "/meetings" },
          choices: ["Not yet – the draft hasn't come."],
        },
      ],
    },
  ],
};

const FORM_28: AuditForm = {
  id: "f28",
  name: "Audit Form No. 28",
  short: "Form 28",
  about: "For housing societies.",
  groups: [
    {
      no: "1",
      title: "Loans to the society",
      questions: [
        {
          id: "f28-1a",
          no: "1",
          question: "Loans from the Government or others: lender, purpose, sanctioned, drawn, repaid, outstanding, overdue",
          answer: A.loansTaken,
          need: { text: "Look in the letter that sanctioned the loan." },
        },
        { id: "f28-1b", no: "1", question: "Are they repaid on time, the conditions kept and the papers signed?", answer: A.loanTerms, need: { text: "Look in the letter that sanctioned the loan." } },
      ],
    },
    {
      no: "2",
      title: "Subsidy and grants",
      questions: [
        {
          id: "f28-2",
          no: "2",
          question: "Government subsidy sanctioned and received; land development grant, and what was spent above it",
          answer: A.subsidy,
          need: { text: "Look in the letter that sanctioned it." },
        },
      ],
    },
    {
      no: "3",
      title: "Certificates and declarations",
      questions: [
        onlyWhenBuilding("f28-3a", "3", "Certificates for a scheme for backward classes or industrial workers"),
        onlyWhenBuilding("f28-3b", "3", "Members' declarations that they own no other land or house in the area"),
      ],
    },
    {
      no: "4",
      title: "Land",
      questions: [
        {
          id: "f28-4i",
          no: "4 (i)",
          question: "Land bought or leased: area, survey and city survey numbers, price, lease rent",
          answer: A.land,
          need: FACT("enter the area, the survey number and the price once."),
        },
        { id: "f28-4ii", no: "4 (ii)", question: "Are the title deeds in the society's name?", answer: A.title, sameAs: "f1-13c", need: FACT("enter in whose name the land is.") },
        onlyWhenBuilding("f28-4iii", "4 (iii)", "Use of the land: houses, roads, open space"),
        onlyWhenBuilding("f28-4iv", "4 (iv)", "Are the layout and the building plans approved?"),
        onlyWhenBuilding("f28-4v", "4 (v)", "Completion certificates for drains, water and roads"),
      ],
    },
    {
      no: "5",
      title: "Building",
      questions: [
        { id: "f28-5i", no: "5 (i)–(vii)", question: "Flats built and allotted", answer: A.flatsBuilt, need: FACT("enter how many flats and shops were built.") },
        onlyWhenBuilding("f28-5ii", "5 (i)–(vii)", "Building contract: terms, approval, tenders (and why the lowest wasn't taken), architect's certificates and bills"),
        { id: "f28-5vii", no: "5 (i)–(vii)", question: "Completion certificates", answer: A.completion, need: FACT("enter when the building was completed.") },
        { id: "f28-5viii", no: "5 (viii)", question: "Is the property register kept properly and up to date?", answer: A.propertyRegisters, sameAs: "f1-13a", need: FACT("enter the land and building.") },
        onlyWhenBuilding("f28-5ix", "5 (ix)", "Work done by the society itself: registers of jobs, measurements and stock; valuation; what is building and what is repairs"),
        onlyWhenBuilding("f28-5x", "5 (x)", "Changes from the approved plan"),
        { id: "f28-5xi", no: "5 (xi)", question: "Has the title to the land passed to the society (conveyance)?", answer: A.title, sameAs: "f1-13c", need: FACT("enter in whose name the land is.") },
        { id: "f28-5xii", no: "5 (xii)", question: "Are the buildings insured?", answer: A.insurance, sameAs: "f1-13d", need: FACT("enter the policy of the building, or type an earlier one here.") },
        {
          id: "f28-5xiii",
          no: "5 (xiii)",
          question: "Did the builder keep the promises made before the society was registered?",
          answer: nobodyElse,
          need: { text: "Only the older members may know." },
          choices: ["Yes – nothing is open with the builder."],
        },
        {
          id: "f28-5xiv",
          no: "5 (xiv)",
          question: "Are the agreements with the builder in the society's interest?",
          answer: nobodyElse,
          need: { text: "Look in the agreements." },
          choices: ["Yes – nothing in them is against the society."],
        },
        {
          id: "f28-5xv",
          no: "5 (xv)",
          question: "Has the society signed lease deeds with its members, where it lets the plots or flats to them?",
          answer: nobodyElse,
          need: { text: "Not needed where members own their flats." },
          choices: ["Not applicable – the members own their flats."],
        },
        { id: "f28-5xvi", no: "5 (xvi)", question: "Has a sinking fund been set up as the bye-laws ask (rule 106C-11)?", answer: A.sinkingFund, need: { text: "add the fund.", place: "/funds" } },
        {
          id: "f28-5xvii",
          no: "5 (xvii)",
          question: "Do the monthly charges cover loan instalments, taxes, lease rent, services, common expenses and the sinking fund?",
          answer: A.chargesCover,
          need: { text: "enter what members are charged.", place: "/demands" },
        },
      ],
    },
    {
      no: "6",
      title: "Loans to members",
      questions: [
        { id: "f28-6", no: "6", question: "Loans to members: repaid on time, overdue, steps taken to recover them", answer: A.loansGiven, need: { text: "Look in the loan papers of the member." } },
      ],
    },
    {
      no: "7",
      title: "Approval of spending",
      questions: [
        { id: "f28-7", no: "7", question: "Does the committee approve the spending from time to time?", answer: A.spendingApproved, need: { text: "enter the committee meetings that approved the payments.", place: "/meetings" } },
      ],
    },
  ],
};

export const AUDIT_FORMS: AuditForm[] = [FORM_1, FORM_28];

export interface Answered {
  question: AuditQuestion;
  /** From the books, or as the same question is answered elsewhere. */
  draft: string;
  /** What is shown and printed: the society's own words, else the draft. */
  text: string;
  /** Changed by hand. */
  changed: boolean;
  /** Nobody has answered it yet, or not in full. */
  open: boolean;
}

/** Every question with its answer. `own`: what was typed for the year. */
export function answersOf(x: A.AnswersInput, own: Answers = {}): Map<string, Answered> {
  const out = new Map<string, Answered>();
  AUDIT_FORMS.flatMap((f) => f.groups.flatMap((g) => g.questions)).forEach((question) => {
    // The question it is the same as stands before it.
    const draft = (question.sameAs && out.get(question.sameAs)?.text) || question.answer(x);
    const typed = (own[question.id] || "").trim();
    const text = typed || draft;
    out.set(question.id, { question, draft, text, changed: text !== draft, open: !question.auditors && (!text || A.hasBlank(text)) });
  });
  return out;
}

export interface OpenAt {
  /** Missing: nothing here can answer them. */
  place?: Need["place"];
  /** A number that stands for several questions is there once, for the first that is open. */
  forms: Array<{ form: AuditForm; questions: AuditQuestion[] }>;
}

/** What is still open, by the place that would answer it, in the order of the forms; what only the society knows comes last. */
export function openAt(answers: Map<string, Answered>): OpenAt[] {
  const places = new Map<Need["place"], OpenAt["forms"]>();
  AUDIT_FORMS.forEach((form) =>
    form.groups
      .flatMap((g) => g.questions)
      .filter((q) => answers.get(q.id)?.open)
      .forEach((question) => {
        const forms = places.get(question.need?.place) || [];
        let mine = forms.find((f) => f.form === form);
        if (!mine) forms.push((mine = { form, questions: [] }));
        if (!mine.questions.some((q) => q.no === question.no)) mine.questions.push(question);
        places.set(question.need?.place, forms);
      }),
  );
  return Array.from(places, ([place, forms]) => ({ place, forms })).sort((a, b) => Number(!a.place) - Number(!b.place));
}

/** What to keep of an answer as it was typed: nothing when it is empty or the draft itself. */
export const answerToKeep = (typed: string, draft: string): string | null => {
  const text = typed.trim();
  return text && text !== draft.trim() ? text : null;
};

/** A form with its answers on paper; an unanswered question has room to write. */
export function formPaper(form: AuditForm, answers: Map<string, Answered>, x: A.AnswersInput): Paper {
  const rows = form.groups.flatMap((group): ExcelCell[][] => [
    // A question alone in its group carries the number; in the others the number of the group isn't said again.
    ...(group.questions.length > 1 ? [[group.no, group.title.toUpperCase(), ""]] : []),
    ...group.questions.map((q) => [group.questions.length > 1 && (!group.no || q.no === group.no) ? "" : q.no, q.question, answers.get(q.id)?.text || ""]),
  ]);
  const { yearOver, asOf } = x.accounts;
  return {
    society: x.society,
    title: `${form.name}: questions and answers`,
    subtitle: `FY ${x.year.year}${yearOver ? "" : `, up to ${formatDate(asOf)}`}`,
    lines: [
      { kind: "text", small: true, text: "Draft for the auditor; the wording of the official forms may differ." },
      // On top: places to sign at the end often come to lie on a page of their own.
      { kind: "fill", label: "Answered for the society by (name, post, date):" },
      {
        kind: "table",
        table: {
          sheet: form.name,
          title: [],
          headings: rows.flatMap((row, i) => (row[1] === String(row[1]).toUpperCase() ? [i] : [])),
          columns: [{ header: "No.", width: 10, nowrap: true }, { header: "Question", width: 36 }, { header: "Answer", width: 50 }],
          rows,
          landscape: false,
        },
      },
    ],
  };
}
