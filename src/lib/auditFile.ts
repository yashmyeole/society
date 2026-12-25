/**
 * The audit file: the papers a society hands to its auditor, in folders 0 to
 * 10, each with the question of the audit forms it answers. No rule fixes an
 * order; this is the one the forms ask in. What the books show the society
 * doesn't have (a loan, cash, staff of its own) is left out. A paper that
 * isn't printed here is marked by hand, once a year:
 * societies/{id}/accounts/records/papers/{year}.
 */
import { type AccountsResult, type ChartConfig, fdsHeldOn, fdsOfBooks, hasBooks } from "@/lib/accounts";
import { auditorPlace, owingLines } from "@/lib/agreements";
import { auditorDetails } from "@/lib/auditor";
import { formatDate } from "@/lib/dateFormat";
import { societyOfBooks } from "@/lib/lockedYear";
import { formatMemberLocation, getFinancialYearRange } from "@/lib/memberDues";
import { type Paper, type PaperLine, placeToSign } from "@/lib/paper";
import { loansIn } from "@/lib/propertyRegister";
import { type PaperState, type SocietyRecords, factNumber, factText, yearKey } from "@/lib/societyRecords";
import type { ExcelCell } from "@/lib/tableExcel";
import { isPay, isStaffWork } from "@/lib/transactionHeads";
import type { useYearData } from "@/lib/useYearData";

export interface AuditPaper {
  /** What was marked is kept under it: it never changes. */
  id: string;
  name: string;
  /** The question of the audit forms, or the part of the report, it is for. */
  question: string;
  /** The page of the year that prints it. */
  path?: string;
  /** It comes from elsewhere, but a page of the year has something for it: a letter, a slip, a list. */
  help?: { label: string; path: string };
}

export interface AuditFolder {
  no: number;
  name: string;
  papers: AuditPaper[];
}

export interface AuditFile {
  folders: AuditFolder[];
  /** What the books show nothing of, so that its papers aren't asked for. */
  leftOut: string[];
  /** The year is over and entered: what the app prints can be handed over. */
  printed: boolean;
}

export interface AuditFileInput {
  data: Pick<ReturnType<typeof useYearData>, "society" | "year" | "members" | "transactions" | "fds">;
  /** The heads setup of the year. */
  chart: ChartConfig;
  accounts: AccountsResult;
  records: SocietyRecords;
}

export const inWords = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}` : items[0] || "");

const DEEDS: Record<string, string> = {
  society: "Conveyance deed, property card",
  lease: "Lease deed, property card",
  applied: "Application for deemed conveyance",
  builder: "Letters about the missing conveyance",
};

export function auditFile({ data, chart, accounts, records }: AuditFileInput): AuditFile {
  const range = getFinancialYearRange(data.year?.year);
  if (!data.year || !range) return { folders: [], leftOut: [], printed: false };
  const { facts } = records;
  const day = formatDate(range.end - 1);

  const used = [...accounts.balances.values()].filter((r) => [r.opening, r.debit, r.credit].some((n) => Math.abs(n) > 0.004));
  /** In a year without entries the books can't say what the society doesn't have. */
  const maybe = (seen: boolean) => seen || !used.length;
  const paidUnder = (like: (head: string) => boolean) => data.transactions.some((t) => t.transactionType === "expense" && like(t.expenseType || ""));
  const cash = maybe(used.some((r) => r.info.id === "cash"));
  const bank = maybe(used.some((r) => r.info.group === "Cash and bank" && r.info.id !== "cash"));
  const staff = maybe(!!factText(facts, "staff") || paidUnder((head) => isPay(head) || isStaffWork(head)));
  const lift = maybe(!!factNumber(facts, "liftOn") || paidUnder((head) => /\b(lifts?|elevators?)\b/i.test(head)));
  const loan = loansIn(accounts, "liability").length > 0;
  const things = maybe(used.some((r) => r.info.group === "Fixed assets"));
  const funds = accounts.funds.filter((f) => [f.opening, f.added, f.used].some((n) => Math.abs(n) > 0.004));
  // A receipt that was only taken back, such as a returned cheque, was not spent.
  const spentFunds = funds.filter((f) => f.used - (f.takenBack || 0) > 0.004).map((f) => f.name);
  // A locked year keeps the deposits it was printed with.
  const receipts = fdsHeldOn(fdsOfBooks(chart, data.fds), accounts.asOf).length;
  const deposits = receipts > 0 || used.some((r) => r.info.id === "investments");
  const registers = data.members.flatMap((m) => m.register || []);
  const newOwners = data.members.filter((m) => m.previousMemberId && m.joinDate && m.joinDate >= range.start && m.joinDate < range.end);

  /** The app prints it as soon as its details are entered; until then it is a paper like the others. */
  const once = (entered: boolean, path: string, label: string): Partial<AuditPaper> => (entered ? { path } : { help: { label, path } });
  const only = (there: boolean, ...papers: AuditPaper[]) => (there ? papers : []);

  const folders: Array<[name: string, papers: AuditPaper[]]> = [
    [
      "Index and answers",
      [
        { id: "agreement", name: "Agreement of the books, thirteen checks", question: "Form 1: 3 (v), 12, 13", path: "/audit?tab=agree" },
        { id: "answers", name: "Answers for the audit forms", question: "Forms 1 and 28", path: "/audit?tab=questions" },
      ],
    ],
    [
      "Auditor and last audit",
      [
        { id: "appointment", name: "Resolution that appoints the auditor", question: "Form 1: 1" },
        { id: "consent", name: "Auditor's consent, sent to the Registrar", question: "Form 1: 1" },
        { id: "lastReport", name: "Last year's audit report", question: "Form 1: 6" },
        {
          id: "lastReply",
          name: "Reply to its remarks (Form O), stamped",
          question: "Form 1: 6",
          help: { label: "Form O, ready to print", path: "/audit?tab=remarks" },
        },
        { id: "auditFee", name: "Bill and receipt of the last audit fee", question: "Form 1: 7" },
        { id: "internalAudit", name: "Internal auditor's report, if any", question: "Form 1: 8" },
      ],
    ],
    [
      "Accounts",
      [
        { id: "accounts", name: "Final accounts and trial balance, signed", question: "Form N-2", path: "/accounts" },
        { id: "ledger", name: "Ledger of every account", question: "Form N-2", path: "/accounts?view=ledger&account=all" },
        ...only(Object.keys(data.year.journals || {}).length > 0, { id: "journals", name: "Journal vouchers of the adjustments", question: "Part C", path: "/papers/journal-vouchers" }),
        { id: "lastAccounts", name: "Last year's audited accounts", question: "Form 1: 11" },
      ],
    ],
    [
      "Cash and bank",
      [
        { id: "books", name: "Cash book and bank book", question: "Form 1: 12", path: "/cashbook" },
        ...only(
          cash,
          { id: "cashSlip", name: `Cash counted on ${day}: signed slip`, question: "Form 1: 12 (a)", help: { label: "The slip, to count and sign", path: "/cashbook" } },
          { id: "cashHolder", name: "Resolution that says who keeps the cash", question: "Form 1: 12 (a)" },
        ),
        ...only(
          bank,
          { id: "bankCheck", name: "Bank check of every account", question: "Form 1: 12 (b)", path: "/bank" },
          { id: "bankStatements", name: "Bank statements or pass books, whole year", question: "Form 1: 12 (b)" },
          {
            id: "bankCertificates",
            name: "Bank certificates: balance, deposits, tax",
            question: "Form 1: 12 (b), (c)",
            help: { label: "The letter that asks for it", path: "/papers/bank-letter" },
          },
        ),
      ],
    ],
    [
      "Payments",
      [
        { id: "vouchers", name: "Payment vouchers, in cash-book order", question: "Part C", path: "/transactions/vouchers" },
        { id: "bills", name: "The bill or receipt for each voucher", question: "Part C" },
        {
          id: "approvals",
          name: "Committee's approval of the payments",
          question: "Form 28: 7",
          help: { label: "The month's payments, to approve", path: "/papers/month" },
        },
        { id: "contracts", name: "Contracts, and the quotations compared", question: "Form 28: 5 (iv), (v)" },
        ...only(paidUnder((head) => /honorari|donation/i.test(head)), { id: "honorarium", name: "Resolution for honorarium and donations", question: "Part C" }),
        ...only(staff, { id: "staff", name: "Staff list and salary register", question: "Form 1: 9" }),
      ],
    ],
    [
      "Bills and dues",
      [
        { id: "charges", name: "Resolution on charges and interest", question: "Form 28: 5 (xvii)" },
        { id: "monthly", name: "Every flat, month by month", question: "Section 81 (2)", path: "/papers/flats" },
        { id: "receipts", name: "Receipts, in the order of their numbers", question: "Part C", path: "/statements?tab=receipts" },
        { id: "dues", name: "Members' dues, by age", question: "Section 81 (2)", path: "/defaulters" },
        { id: "slips", name: "Balance slips, signed by the members", question: "Section 81 (2)", help: { label: "The slips, ready to print", path: "/papers/slips" } },
        ...only(accounts.members.dues > 0.004, {
          id: "recovery",
          name: "Notices about old dues, recovery papers",
          question: "Section 81 (2)",
          help: { label: "The notice and the other papers", path: "/papers/recovery" },
        }),
        ...only(accounts.postings.some((p) => p.source === "write-off"), { id: "writeOff", name: "Resolution that writes off dues", question: "Section 81 (2)" }),
      ],
    ],
    [
      "Members and shares",
      [
        {
          id: "members",
          name: "Register and list of members (Forms I, J)",
          question: "Form 1: 2",
          ...once(registers.some((r) => r.admissionDate || r.memberNo), "/registers", "Enter the details, and it prints here"),
        },
        {
          id: "shares",
          name: "Share register, register of nominations",
          question: "Form 1: 2 (viii), 3",
          ...once(registers.some((r) => r.shares), "/registers", "Enter the shares, and it prints here"),
        },
        { id: "certificates", name: "Counterfoils of the share certificates", question: "Form 1: 3 (vi)" },
        { id: "nominations", name: "Nomination forms", question: "Form 1: 2 (viii)" },
        ...only(newOwners.length > 0, {
          id: "transfers",
          name: `Transfer papers of ${newOwners.length > 6 ? `${newOwners.length} flats` : inWords(newOwners.map((m) => formatMemberLocation(m) || m.name))}`,
          question: "Form 1: 3 (vii)",
        }),
      ],
    ],
    [
      "Funds and deposits",
      [
        ...only(funds.length > 0 || deposits, {
          id: "funds",
          name: !funds.length ? "List of fixed deposits" : `Statement of each fund${deposits ? ", list of deposits" : ""}`,
          question: funds.length ? "Form 28: 5 (xvi)" : "Form 1: 12 (c)",
          path: "/funds",
        }),
        ...only(deposits, { id: "deposits", name: `Fixed deposit receipts${receipts ? ` (${receipts})` : ""}`, question: "Form 1: 12 (c)" }),
        ...only(spentFunds.length > 0, {
          id: "fundUse",
          name: `Resolution for money spent from ${spentFunds.length > 3 ? `${spentFunds.length} funds` : inWords(spentFunds)}`,
          question: "Form 28: 5 (xvi)",
        }),
        ...only(loan, { id: "loan", name: "Loan: sanction letter, lender's certificate", question: "Form 28: 1" }),
      ],
    ],
    [
      "Property",
      [
        { id: "property", name: "Property register (Form X-1)", question: "Form 1: 13 (1)", path: "/papers/property" },
        ...only(
          things,
          { id: "assets", name: "List of assets with depreciation", question: "Form 1: 13 (5)", path: "/assets" },
          {
            id: "assetCheck",
            name: "Physical check of the assets: signed list",
            question: "Form 1: 13 (2)",
            help: { label: "The list to go round with", path: "/papers/property" },
          },
        ),
        { id: "deed", name: DEEDS[factText(facts, "title")] || "Conveyance or lease deed, property card", question: "Form 1: 13 (3)" },
        { id: "plans", name: "Approved plans, completion certificate", question: "Form 28: 4 (iii)-(v)" },
        { id: "insurance", name: "Insurance policy and premium receipt", question: "Form 1: 13 (4)" },
        { id: "safety", name: `Safety papers: ${inWords(["structural audit", "fire", ...(lift ? ["lift"] : [])])}`, question: "Part B" },
      ],
    ],
    [
      "Taxes and yearly fees",
      [
        ...only(data.transactions.some((t) => Number(t.tdsAmount) > 0), {
          id: "tds",
          name: "TDS: tax receipts, quarterly statements",
          question: "Part B",
          help: { label: "The tax taken off, by vendor", path: "/vendors" },
        }),
        ...only(!!societyOfBooks(chart, data.society).gstin, { id: "gst", name: "GST returns of the year", question: "Part B" }),
        { id: "incomeTax", name: "Last income-tax return, with its receipt", question: "Part B", help: { label: "Working for the return", path: "/papers/income-tax" } },
        { id: "propertyTax", name: "Property tax and water: bills, receipts", question: "Part B" },
        { id: "federation", name: "Education fund, federation: receipts", question: "Part B" },
        ...only(owingLines(accounts).some((l) => Math.abs(l.amount) > 0.004), { id: "unpaid", name: `Bills unpaid on ${day}`, question: "Part B" }),
      ],
    ],
    [
      "Meetings and returns",
      [
        {
          id: "generalMeetings",
          name: "General meetings: notices and minutes",
          question: "Form 1: 5",
          help: { label: "Notice of a meeting", path: "/meetings" },
        },
        { id: "committeeMeetings", name: "Minutes of the committee's meetings", question: "Form 1: 5" },
        {
          id: "budget",
          name: "Budget, beside what was spent",
          question: "Part B",
          ...once(Object.keys(data.year.budget?.lines || {}).length > 0, "/budget", "Enter the budget, and it prints here"),
        },
        { id: "dates", name: "Dates of the year, and when each was kept", question: "Part B", path: "/dates" },
        { id: "yearlyReturn", name: "Yearly return to the Registrar (Form Y)", question: "Part B" },
        { id: "byelaws", name: "Registration, bye-laws, Act and Rules", question: "Form 1: 10" },
      ],
    ],
  ];
  return {
    folders: folders
      .map(([name, papers], no) => ({ no, name, papers }))
      .filter((f) => f.papers.length),
    leftOut: [!loan && "loan", !staff && "staff of the society's own", !lift && "lift"].filter((x) => x !== false),
    printed: accounts.yearOver && hasBooks(accounts),
  };
}

/** What was marked for the papers of a year. */
export type Marks = Record<string, PaperState | null | undefined>;

export const marksOf = (records: SocietyRecords, yearLabel: string | undefined): Marks => records.papers[yearKey(yearLabel)] || {};

/** "in": in the file. "none": not needed here. "open": still to come. */
export type Standing = PaperState | "open";

/** `printed`: whether what the app prints is there (AuditFile); the others are as they were marked. */
export const standingOf = (paper: AuditPaper, marks: Marks, printed: boolean): Standing => (paper.path ? (printed ? "in" : "open") : marks[paper.id] || "open");

export function countPapers(folders: AuditFolder[], marks: Marks, printed: boolean): Record<Standing, number> {
  const counts = { in: 0, none: 0, open: 0 };
  folders.forEach((f) => f.papers.forEach((p) => counts[standingOf(p, marks, printed)]++));
  return counts;
}

const ON_PAPER: Record<Standing, string> = { in: "Given", none: "Not needed", open: "Still to come" };
/** What the app prints is ticked by hand: only the paper in the folder shows that somebody printed it. */
const TO_TICK = "☐";

/** The list on top of the audit file, for both sides to sign. */
export function auditIndexPaper(input: AuditFileInput, marks: Marks = marksOf(input.records, input.data.year?.year)): Paper {
  const { data } = input;
  const { folders, printed } = auditFile(input);
  const counts = countPapers(folders, marks, printed);
  const toTick = printed ? folders.reduce((n, f) => n + f.papers.filter((p) => p.path).length, 0) : 0;
  const auditor = placeToSign(auditorPlace(auditorDetails(data.year?.auditor)));
  const date = "Date: ______________";
  const lines: PaperLine[] = [
    {
      kind: "table",
      table: {
        sheet: "Index",
        title: [],
        columns: [
          { header: "Folder", width: 19 },
          { header: "No.", width: 5, nowrap: true },
          { header: "Paper", width: 42 },
          { header: "For", width: 19 },
          { header: "Handed over", width: 13, nowrap: true },
        ],
        rows: folders.flatMap((f) =>
          f.papers.map((p, i): ExcelCell[] => [i ? "" : `${f.no} ${f.name}`, `${f.no}.${i + 1}`, p.name, p.question, printed && p.path ? TO_TICK : ON_PAPER[standingOf(p, marks, printed)]]),
        ),
        notes: [
          `${toTick ? `${TO_TICK} Printed from the app: ${toTick}, to be ticked when they are handed over. ` : ""}Given: ${counts.in - toTick}. Still to come: ${counts.open}. Not needed: ${counts.none}.`,
        ],
      },
    },
    // The signatures can come on a page of their own: it says what is signed.
    { kind: "text", small: true, text: `Papers for the auditor, financial year ${data.year?.year || ""}: given ${counts.in - toTick}, to be ticked ${toTick}, still to come ${counts.open}.` },
    ...(counts.open ? [{ kind: "fill" as const, label: "What is still to come follows by (date):" }] : []),
    {
      kind: "sign",
      places: [
        { above: ["Handed over by"], name: "Secretary or Treasurer", below: [date] },
        { ...auditor, above: ["Received by the auditor", ...auditor.above], below: [date] },
      ],
    },
  ];
  return { society: societyOfBooks(input.chart, data.society), title: "Papers for the auditor", subtitle: `Financial year ${data.year?.year || ""}`, lines };
}
