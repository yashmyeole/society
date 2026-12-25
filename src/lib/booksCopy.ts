/**
 * A full copy of a year's books as one Excel file, to keep outside the app:
 * on 31 March, after the audit, before the committee changes. With it alone
 * a new treasurer, an accountant or an auditor can read every entry, check
 * every figure and go on with the accounts.
 *
 * Statements, ledgers and schedules come from the functions of the reports.
 * What is only typed (entries, members, charges, meetings) stands in lists,
 * one line each, that Excel can sort and filter. The first sheet says what
 * is in the file and what the books close with.
 */
import { noteLines, notesTable } from "@/lib/accountNotes";
import { type AccountsResult, type ChartConfig, type FixedDeposit, accountInfo, accountLedger, balanceSheetTotal } from "@/lib/accounts";
import { ratesOf } from "@/lib/assets";
import { auditorDetails, auditorLines } from "@/lib/auditor";
import { type OtherYear, reconciliationTable, reconciliationsOn } from "@/lib/bankYear";
import { REMOVED_BANK, bankAccounts, bankIdOf, bankLedger } from "@/lib/banks";
import { isMoneyOut } from "@/lib/books";
import { budgetRows } from "@/lib/budget";
import { type ChargePeriod, chargePeriods, monthText } from "@/lib/charges";
import { formatDate } from "@/lib/dateFormat";
import { accountsToPrint, buildFinalStatements, signaturePlaces, statementTable } from "@/lib/finalStatements";
import { depositsHeld, interestAdded } from "@/lib/fdInterest";
import { formatMoney, monthName } from "@/lib/format";
import { journalVouchers } from "@/lib/journalVouchers";
import { memberStatementTable } from "@/lib/ledgerWord";
import { bankOfBooks } from "@/lib/lockedYear";
import {
  type DemandHead,
  type InterestSettings,
  type MemberStatement,
  formatMemberLocation,
  frequencyLabel,
  getFinancialYearRange,
  monthKey,
} from "@/lib/memberDues";
import { duesInOneAmount } from "@/lib/membersContribution";
import { PAYMENT_METHOD_LABELS } from "@/lib/receiptMessage";
import { admissionOf, cessationReason } from "@/lib/registers";
import { interestTerms, yearMonths } from "@/lib/reports";
import type { SocietyProfile } from "@/lib/society";
import { FACT_GROUPS, type FactField, MEETING_KINDS, REMARK_STATES, type SocietyRecords, yearKey } from "@/lib/societyRecords";
import { type ExcelCell, type ExcelColumn, type ExcelTable, sheetName } from "@/lib/tableExcel";
import { NATURE_LABELS, type TdsEntry, type TdsMonth, type Vendor, type YearOfTds, tdsOfYear, vendorYear } from "@/lib/tds";
import type { YearData, YearMember, YearTransaction } from "@/lib/useYearData";
import { yearDates } from "@/lib/yearDates";
import { assetsTable, depositsTable, fundsTable, membersDuesTable, membersOfYear } from "@/lib/yearEndReport";

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;
const some = (n: number) => Math.abs(n) > 0.004;
const orNone = (n: number): number | null => (some(n) ? round2(n) : null);
const day = (date: number | null | undefined) => (date ? formatDate(date) : "");
const sum = (list: number[]) => round2(list.reduce((total, n) => total + n, 0));
const words = (parts: Array<string | null | undefined | false>, between = ", ") => parts.filter(Boolean).join(between);

/** What useYearData loads (`earlierYears` for cheques on the way since then, `otherYears` for the tax of March), and the year's accounts. */
export interface BooksToCopy {
  society: SocietyProfile;
  year: YearData;
  previousYear: YearData | null;
  /** All of the society's years, for the interest they added to the deposits. */
  societyYears?: Array<Pick<YearData, "year" | "journals" | "openingBalances">>;
  members: YearMember[];
  demands: DemandHead[];
  interest: InterestSettings;
  statements: Map<string, MemberStatement>;
  /** The entries that count, and those with the cancelled receipts. */
  transactions: YearTransaction[];
  yearEntries: YearTransaction[];
  previousTransactions: YearTransaction[];
  earlierYears?: OtherYear[];
  otherYears?: YearOfTds[];
  vendors: Vendor[];
  fds: FixedDeposit[];
  chart: ChartConfig;
  records: SocietyRecords;
  accounts: AccountsResult;
  previousAccounts: AccountsResult | null;
  now: number;
}

/** A sheet and what the first one says about it. One without lines is left out and named there. */
interface Sheet {
  about: string;
  table: ExcelTable;
}

const text = (header: string, width: number): ExcelColumn => ({ header, width });
const money = (header: string, width = 15): ExcelColumn => ({ header, width, money: true });

export function booksCopy(books: BooksToCopy): ExcelTable[] {
  const { society, year, accounts, now } = books;
  const range = getFinancialYearRange(year.year);
  if (!range) return [];
  const name = society.name || "Society";
  const heading = { society: name, yearLabel: year.year, start: range.start, asOf: accounts.asOf };
  const title = (what: string) => [name, `${what} · FY ${year.year}`];
  const nothing = (sheet: string): ExcelTable => ({ sheet, title: [], columns: [], rows: [] });
  const { chart, demands, members, previousAccounts, previousYear, statements, transactions } = books;
  const rates = ratesOf(chart, year, previousYear);
  const auditor = auditorDetails(year.auditor);
  const final = buildFinalStatements({
    accounts,
    previous: previousAccounts ? { label: previousYear?.year || "", accounts: previousAccounts } : null,
    year,
    transactions,
    statements,
    demands,
    chart,
    rates,
    members,
    fds: books.fds,
  });
  const people = membersOfYear(statements.values(), year.year);
  const on = formatDate(accounts.asOf);
  const banks = reconciliationsOn(books, chart, range.start, accounts.asOf);

  const sheets: Sheet[] = [
    { about: "Every receipt and payment as entered; cancelled ones are marked", table: entriesTable(books) },
    ...[final.rp, final.ie, final.bs].map((s) => ({
      about: "As in the Final accounts, with room for the signatures",
      table: statementTable(s, { ...society, name, auditor }),
    })),
    { about: "The notes printed after the balance sheet", table: notesTable(noteLines(year.accountNotes), title("Notes to the accounts"), signaturePlaces(name, auditor)) || nothing("Notes") },
    { about: `The balance of every account on ${on}`, table: trialTable(accounts, title(`Trial balance as on ${on}`)) },
    { about: "Every account with its entries, cash and bank among them", table: ledgersTable(accounts, chart, title("Ledgers of all accounts")) },
    { about: "Names, flats, phone numbers, shares and nominees, former members too", table: membersTable(members) },
    { about: "What the members are charged, how often and how much", table: chargesTable(books, range.start, title("Charges to members")) },
    { about: "What each member owed, was charged, paid and owes now", table: membersDuesTable(people, accounts.yearOver, heading, duesInOneAmount(accounts)) },
    { about: "Every member's own account, line by line", table: memberAccountsTable(people, books, title("Members' accounts")) },
    { about: `What the year began with on ${formatDate(range.start)}`, table: openingTable(books, people, title(`Opening balances on ${formatDate(range.start)}`)) },
    { about: "Year-end entries in which no money moved (journal vouchers)", table: adjustmentsTable(books, title("Adjustments")) },
    { about: "Every deposit with its receipt and dates, closed ones too", table: allDepositsTable(books, heading, title(`Fixed deposits on ${on}`)) },
    { about: "Value, purchases and depreciation of the year", table: assetsTable(accounts, chart, heading, rates) || nothing("Fixed assets") },
    { about: "The Reserve Fund and the other funds: added, used, left", table: fundsTable(accounts, heading) || nothing("Funds") },
    ...vendorSheets(books, range.start, title),
    ...banks.map((b) => ({ about: "The bank book against the bank's statement", table: reconciliationTable(b, name, banks.length > 1) })),
    { about: "What was planned, last year's and this year's figures", table: budgetTable(books, title("Budget")) },
    ...recordSheets(books, name),
  ];

  const used = new Set<string>();
  const first = sheetName("Contents", used);
  const filled = sheets.filter((s) => s.table.rows.length > 0).map((s) => ({ ...s, table: { ...s.table, sheet: sheetName(s.table.sheet, used) } }));
  const missing = sheets.filter((s) => !s.table.rows.length).map((s) => s.table.sheet);
  const made = new Date(now);
  const at = `${String(made.getHours()).padStart(2, "0")}:${String(made.getMinutes()).padStart(2, "0")}`;
  const lockedAt = Number(year.lock?.lockedAt) || 0;
  return [
    {
      sheet: first,
      title: [
        name,
        `Full copy of the books · FY ${year.year}`,
        `Made on ${formatDate(now)} at ${at}, ${accounts.yearOver ? (year.lock ? `the year is locked${lockedAt ? ` since ${formatDate(lockedAt)}` : ""}` : "the year is over but not locked") : "the year is still running"}`,
      ],
      columns: [text("Sheet", 30), text("What is in it", 66), text("Lines", 8), money("Amount (₹)", 16)],
      rows: filled.map(({ about, table }) => [table.sheet, about, table.rows.length, null]),
      footer: closingLines(accounts, bankNumbers(books)),
      notes: missing.length ? [`Nothing is entered for: ${missing.join(", ")}.`] : undefined,
    },
    ...filled.map((s) => s.table),
  ];
}

/** The account number of each bank account, by its ledger. */
const bankNumbers = ({ chart, society }: BooksToCopy): Map<string, string> => {
  const list = bankAccounts(chart);
  return new Map(list.map((b) => [bankLedger(b.id), b.number || (list.length === 1 ? bankOfBooks(chart, society).bankAccountNumber : "")]));
};

/** What the books close with, in a few lines: whoever has the signed balance sheet sees that it is the same. */
function closingLines(accounts: AccountsResult, numbers: Map<string, string>): ExcelCell[][] {
  const funds = sum(accounts.funds.map((f) => f.closing));
  const line = (what: string, amount: number, details = ""): ExcelCell[] => [what, details, "", round2(amount)];
  // The cash, the bank accounts, the deposits.
  const place = (account?: string) => (account === "cash" ? 0 : account === "investments" ? 2 : 1);
  return [
    ["Closing balances", `On ${formatDate(accounts.asOf)}`, "", null],
    ...accounts.assets
      .filter((l) => l.group === "Cash and bank" || l.account === "investments")
      .sort((a, b) => place(a.account) - place(b.account))
      .map((l) => line(l.label, l.amount, numbers.get(l.account || "") ? `A/c no. ${numbers.get(l.account || "")}` : "")),
    ...(some(funds) ? [line("Reserve fund and other funds", funds)] : []),
    ...(some(accounts.members.dues) ? [line("Members' dues", accounts.members.dues)] : []),
    ...(some(accounts.members.advances) ? [line("Advances from members", accounts.members.advances)] : []),
    line("Total of the balance sheet", balanceSheetTotal(accounts)),
  ];
}

// ---- entries -------------------------------------------------------------------

/** No title above it: it would stand in the middle of so many columns, out of sight. */
function entriesTable({ yearEntries, members, vendors, chart }: BooksToCopy): ExcelTable {
  const flats = new Map(members.map((m) => [m.id, formatMemberLocation(m)]));
  const banks = new Map(bankAccounts(chart).map((b) => [b.id, b.name]));
  const vendorNames = new Map(vendors.map((v) => [v.id, v.name]));
  const amountOf = (t: YearTransaction) => (t.cancelled ? 0 : Number(t.amount) || 0);
  return {
    sheet: "Entries",
    title: [],
    columns: [
      text("Date", 11),
      text("Kind", 16),
      text("Receipt / voucher no.", 11),
      text("Head", 26),
      text("Member / paid to", 26),
      text("Flat", 10),
      text("Notes", 34),
      money("Received (₹)"),
      money("Paid (₹)"),
      text("How", 13),
      text("Bank account", 22),
      text("Cheque no.", 11),
      text("Cheque drawn on", 20),
      text("Reference no.", 18),
      text("At the bank on", 11),
      text("Bill no.", 12),
      text("Bill date", 11),
      text("Vendor", 24),
      text("TDS section", 14),
      money("TDS deducted (₹)", 13),
      text("Cancelled or returned", 34),
      text("Entered on", 11),
    ],
    rows: yearEntries.map((t) => {
      const income = t.transactionType === "income";
      const out = isMoneyOut(t);
      const head = (income ? t.incomeType : t.expenseType) || "";
      const name = (income ? t.memberName : t.payee) || "";
      const bank = bankIdOf(t);
      return [
        formatDate(t.date),
        !income ? "Payment" : out ? "Receipt reversed" : "Receipt",
        t.receiptNumber || "",
        head,
        name === head ? "" : name,
        flats.get(t.memberId || "") || "",
        t.reason || "",
        orNone(out ? 0 : amountOf(t)),
        orNone(out ? amountOf(t) : 0),
        PAYMENT_METHOD_LABELS[t.paymentMethod || ""] || t.paymentMethod || "",
        bank ? banks.get(bank) || REMOVED_BANK : "",
        t.chequeNumber || "",
        t.drawnOn || "",
        t.paymentRef || "",
        day(t.clearedOn),
        t.billNo || "",
        day(t.billDate),
        vendorNames.get(t.vendorId || "") || "",
        t.tdsSection || "",
        t.cancelled ? null : orNone(Number(t.tdsAmount) || 0),
        t.cancelled
          ? `Cancelled on ${formatDate(t.cancelled.at)} (${formatMoney(Number(t.amount) || 0)})${t.cancelled.reason ? `: ${t.cancelled.reason}` : ""}`
          : t.bounced
            ? `Cheque returned on ${formatDate(t.bounced.on)}`
            : "",
        day(t.createdAt),
      ];
    }),
    footer: [
      [
        "Total",
        ...Array<string>(6).fill(""),
        sum(yearEntries.filter((t) => !isMoneyOut(t)).map(amountOf)),
        sum(yearEntries.filter(isMoneyOut).map(amountOf)),
        ...Array<string>(10).fill(""),
        orNone(sum(yearEntries.map((t) => (t.cancelled ? 0 : Number(t.tdsAmount) || 0)))),
        "",
        "",
      ],
    ],
  };
}

// ---- accounts ------------------------------------------------------------------

const trialTable = (accounts: AccountsResult, title: string[]): ExcelTable => ({
  sheet: "Trial balance",
  title,
  columns: [text("Account", 46), text("Group", 24), money("Debit (₹)"), money("Credit (₹)")],
  rows: accounts.trial.map((t) => [t.info.name, t.info.group, t.debit || null, t.credit || null]),
  footer: [["Total", "", sum(accounts.trial.map((t) => t.debit)), sum(accounts.trial.map((t) => t.credit))]],
});

/** One account after the other. Its name stands on every line, so that Excel can show one account alone. */
function ledgersTable(accounts: AccountsResult, chart: ChartConfig, title: string[]): ExcelTable {
  let debit = 0;
  let credit = 0;
  const rows = accountsToPrint(accounts).flatMap((info) => {
    const ledger = accountLedger(accounts, info.id, chart);
    const line = (date: string, what: string, others: string, dr: number, cr: number, balance: number): ExcelCell[] => {
      debit += dr;
      credit += cr;
      return [info.name, date, what, others, orNone(dr), orNone(cr), Math.abs(round2(balance)), some(balance) ? (balance > 0 ? "Dr" : "Cr") : ""];
    };
    return [
      ...(some(ledger.opening) ? [line("", "Opening balance", "", 0, 0, ledger.opening)] : []),
      ...ledger.rows.map((r) => line(formatDate(r.posting.date), r.posting.narration, r.others.join(", "), r.debit, r.credit, r.balance)),
      line("", "Closing balance", "", 0, 0, ledger.closing),
    ];
  });
  return {
    sheet: "Ledgers",
    title,
    columns: [text("Account", 32), text("Date", 11), text("Particulars", 48), text("Other account", 32), money("Debit (₹)"), money("Credit (₹)"), money("Balance (₹)"), text("Dr / Cr", 7)],
    rows,
    footer: [["Total of all accounts", "", "", "", round2(debit), round2(credit), null, ""]],
  };
}

/** What each account began with, piece by piece where the pieces are known. */
function openingTable({ year, accounts, chart }: BooksToCopy, people: MemberStatement[], title: string[]): ExcelTable {
  const items = Object.values(year.openingBalances || {});
  const lines = accountsToPrint(accounts).flatMap((info): Array<{ name: string; what: string; amount: number }> => {
    const total = accounts.balances.get(info.id)?.opening || 0;
    const pieces =
      info.id === "members"
        ? people.map((s) => ({ what: words([formatMemberLocation(s.member), s.member.name]), amount: s.openingDue }))
        : items
            .filter((i) => i.account === info.id)
            .map((i) => ({ what: words([i.head && accountInfo(i.head, chart).name, i.note], " – "), amount: Number(i.amount) || 0 }));
    const together = sum(pieces.map((p) => p.amount));
    // An item is typed as an amount, whichever side its account is on.
    const sign = !some(together - total) ? 1 : !some(together + total) ? -1 : 0;
    return (sign ? pieces.map((p) => ({ ...p, amount: sign * p.amount })) : [{ what: "", amount: total }]).map((p) => ({ ...p, name: info.name }));
  });
  if (some(accounts.openingGeneralFund)) lines.push({ name: accountInfo("generalFund", chart).name, what: "", amount: -accounts.openingGeneralFund });
  const known = lines.filter((l) => some(l.amount));
  return {
    sheet: "Opening balances",
    title,
    columns: [text("Account", 40), text("Member, or what for", 44), money("Debit (₹)"), money("Credit (₹)")],
    rows: known.map((l) => [l.name, l.what, orNone(Math.max(l.amount, 0)), orNone(Math.max(-l.amount, 0))]),
    footer: [["Total", "", sum(known.map((l) => Math.max(l.amount, 0))), sum(known.map((l) => Math.max(-l.amount, 0)))]],
  };
}

function adjustmentsTable({ year, accounts, chart }: BooksToCopy, title: string[]): ExcelTable {
  const lines = journalVouchers(year, accounts, chart).flatMap((v) => v.lines.map((line, i) => ({ v, line, first: i === 0 })));
  return {
    sheet: "Adjustments",
    title,
    columns: [text("No.", 8), text("Date", 11), text("Account", 40), money("Debit (₹)"), money("Credit (₹)"), text("Why", 44), text("Next year", 24), text("Resolution, papers", 36)],
    rows: lines.map(({ v, line, first }) => [
      v.number,
      formatDate(v.date),
      line.name,
      orNone(line.debit),
      orNone(line.credit),
      first ? v.narration : "",
      first ? v.next : "",
      first ? words([v.resolution, v.paper], "; ") : "",
    ]),
    footer: [["Total", "", "", sum(lines.map((l) => l.line.debit)), sum(lines.map((l) => l.line.credit)), "", "", ""]],
  };
}

function allDepositsTable({ fds, accounts, chart, year, previousYear, societyYears }: BooksToCopy, heading: Parameters<typeof depositsTable>[2], title: string[]): ExcelTable {
  const known = interestAdded(fds, year, societyYears || previousYear, chart);
  const { items, interest } = depositsHeld(fds, { date: accounts.asOf, inBooks: accounts.balances.get("investments")?.closing || 0, known });
  const held = new Map(items.map((i) => [i.fd.id, i.amount]));
  const list = fds.filter((f) => f.startDate <= accounts.asOf).sort((a, b) => a.startDate - b.startDate);
  return {
    sheet: "Fixed deposits",
    title,
    columns: [
      text("Bank", 28),
      text("Receipt no.", 14),
      text("From", 11),
      text("Matures on", 11),
      text("Rate", 8),
      text("Interest", 20),
      text("Held for", 22),
      money("Amount put in (₹)"),
      money(`Held on ${formatDate(accounts.asOf)} (₹)`),
      text("Closed on", 11),
      text("Notes", 34),
    ],
    rows: list.map((f) => [
      f.bank,
      f.number || "",
      formatDate(f.startDate),
      formatDate(f.maturityDate),
      f.rate ? `${f.rate}%` : "",
      f.payout === "cumulative" ? "Added to the deposit" : "Paid out",
      (f.fundId && chart.funds?.[f.fundId]?.name) || "",
      round2(f.principal),
      held.get(f.id) ?? null,
      f.status === "closed" ? day(f.closedOn) || "Closed" : "",
      f.note || "",
    ]),
    footer: [["Total", ...Array<string>(6).fill(""), null, sum(items.map((i) => i.amount)), "", ""]],
    notes: [
      ...(interest > 0.004 ? [`${formatMoney(interest)} of what is held is interest the accounts have added.`] : []),
      ...(depositsTable(fds, accounts, heading, known)?.notes?.slice(0, 1) || []),
    ],
  };
}

function budgetTable({ year, accounts, previousAccounts, chart }: BooksToCopy, title: string[]): ExcelTable {
  const planned = Object.keys(year.budget?.lines || {}).length > 0;
  return {
    sheet: "Budget",
    title,
    columns: [text("Side", 12), text("Head", 40), money("Last year (₹)"), money("Budget (₹)"), money(accounts.yearOver ? "Actual (₹)" : "Actual so far (₹)"), money("Actual − budget (₹)")],
    rows: planned
      ? budgetRows({ budget: year.budget, actual: accounts, previous: previousAccounts, chart }).map((r) => [
          r.type === "income" ? "Income" : "Expenditure",
          r.name,
          orNone(r.lastYear),
          r.budget,
          orNone(r.actual),
          r.budget === null ? null : round2(r.actual - r.budget),
        ])
      : [],
    notes: [year.budget?.approvedOn && `Approved by the general body on ${formatDate(year.budget.approvedOn)}.`, year.budget?.note].filter((n): n is string => !!n),
  };
}

// ---- members -------------------------------------------------------------------

/** Flat by flat, the seller before the buyer. No title above it, as in the entries. */
function membersTable(members: YearMember[]): ExcelTable {
  const names = new Map(members.map((m) => [m.id, m.name]));
  const other = (id: string | null | undefined) => names.get(id || "") || "";
  return {
    sheet: "Members",
    title: [],
    columns: [
      text("Flat", 10),
      text("Name", 28),
      text("Member no.", 9),
      text("Member from", 11),
      text("Member until", 11),
      text("Flat taken over from / went to", 28),
      text("Phone", 16),
      text("E-mail", 26),
      text("Address", 30),
      text("Occupation", 16),
      text("Age when admitted", 9),
      money("Entrance fee (₹)", 12),
      text("Share certificate", 12),
      text("Share nos.", 12),
      text("Shares", 8),
      money("Paid for shares (₹)", 13),
      text("Certificate given on", 11),
      text("Nominees", 44),
      text("Nominated on", 11),
      text("Recorded on", 11),
      text("Why the membership ended", 20),
      text("Remarks", 30),
    ],
    rows: [...members]
      .sort((a, b) => formatMemberLocation(a).localeCompare(formatMemberLocation(b), "en", { numeric: true }) || (a.joinDate || 0) - (b.joinDate || 0))
      .map((m) => {
        const r = m.register || {};
        return [
          formatMemberLocation(m),
          m.name,
          r.memberNo ?? "",
          day(admissionOf(m)),
          day(m.exitDate),
          words([other(m.previousMemberId) && `from ${other(m.previousMemberId)}`, other(m.nextMemberId) && `to ${other(m.nextMemberId)}`]),
          m.contactNumber || "",
          m.email || "",
          r.address || "",
          r.occupation || "",
          r.ageAtAdmission ?? "",
          r.entranceFee ?? null,
          r.shareCertificateNo || "",
          r.shareFrom != null ? `${r.shareFrom} – ${r.shareTo ?? r.shareFrom}` : "",
          r.shares ?? "",
          r.shareValue ?? null,
          day(r.shareIssuedOn),
          (r.nominees || [])
            .filter((n) => n.name)
            .map((n) => words([n.name, n.relation, n.share ? `${n.share}%` : "", n.address]))
            .join("\n"),
          day(r.nominatedOn),
          day(r.nominationRecordedOn),
          m.exitDate ? cessationReason(m) : "",
          r.remarks || "",
        ];
      }),
  };
}

/** A line for each amount: what all pay, and each flat with an amount of its own. */
function chargesTable({ year, demands, members, interest }: BooksToCopy, start: number, title: string[]): ExcelTable {
  const byId = new Map(members.map((m) => [m.id, m]));
  const months = yearMonths(year.year).map(monthKey);
  const terms = interestTerms(interest, formatDate);
  return {
    sheet: "Charges",
    title,
    columns: [text("Charge", 28), text("How often", 12), text("From", 16), text("To", 16), text("Who pays it", 34), money("Each time (₹)"), text("Receipts for it are under", 28)],
    rows: demands.flatMap((head) => {
      const periods: ChargePeriod[] =
        head.frequency === "one-time"
          ? [{ mode: head.mode, amount: head.amount, memberAmounts: head.memberAmounts, from: day(head.dueDate ?? start), to: "" }]
          : chargePeriods(head, months).map((p) => ({ ...p, from: monthText(p.from), to: monthText(p.to) }));
      return periods.flatMap((p) => {
        const line = (who: string, amount: number): ExcelCell[] => [head.name, frequencyLabel(head.frequency), p.from, p.to, who, amount, head.incomeHead];
        const own = Object.entries(p.memberAmounts)
          .flatMap(([id, amount]) => (byId.has(id) ? [{ who: words([formatMemberLocation(byId.get(id)!), byId.get(id)!.name]), amount }] : []))
          .sort((a, b) => a.who.localeCompare(b.who, "en", { numeric: true }));
        return [...(p.mode === "same" ? [line(own.length ? "All other members" : "All members", p.amount)] : []), ...own.map((o) => line(o.who, o.amount))];
      });
    }),
    notes: terms ? [terms] : undefined,
  };
}

/** One member after the other, flat and name on every line. */
const memberAccountsTable = (people: MemberStatement[], { society, year, now }: BooksToCopy, title: string[]): ExcelTable => ({
  sheet: "Members accounts",
  title,
  columns: [text("Flat", 10), text("Member", 26), text("Date", 11), text("Receipt no.", 11), text("Details", 46), money("Charged (₹)"), money("Paid or written off (₹)"), money("Balance (₹)"), text("Status", 14)],
  rows: people.flatMap((s) => {
    const { rows, footer = [], notes = [] } = memberStatementTable(s, society.name, year.year, now);
    return [...rows, ...footer, ...notes.map((note): ExcelCell[] => ["", "", note, null, null, null, ""])].map((row) => [formatMemberLocation(s.member), s.member.name, ...row]);
  }),
});

// ---- vendors -------------------------------------------------------------------

const TDS_STATES: Record<TdsMonth["status"], string> = { "on-time": "Paid on time", late: "Paid late", part: "Partly paid", unpaid: "Not paid", nil: "Nil" };

/** The tax deducted in the year, and what an earlier year still owed when it began. */
const taxMonths = ({ year, transactions, otherYears, now }: BooksToCopy) => tdsOfYear(year.year, otherYears || [{ year, entries: transactions }], now);

function vendorSheets(books: BooksToCopy, start: number, title: (what: string) => string[]): Sheet[] {
  const entries = books.transactions as unknown as TdsEntry[];
  const months = taxMonths(books);
  return [
    {
      about: "Contractors and suppliers, what they were paid and the tax deducted (TDS)",
      table: {
        sheet: "Vendors",
        title: title("Vendors, payments and TDS"),
        columns: [
          text("Vendor", 28),
          text("PAN", 14),
          text("Kind of payment", 30),
          text("Section", 18),
          text("Payments", 9),
          money("Bills before TDS (₹)"),
          money("TDS deducted (₹)"),
          money("TDS by the rules (₹)"),
          text("Phone", 16),
          text("GSTIN", 18),
          text("Notes", 30),
        ],
        rows: vendorYear(books.vendors, entries, start).map((v) => [
          v.vendor.name,
          v.vendor.pan || "",
          NATURE_LABELS[v.vendor.nature],
          v.rule?.section || "",
          v.payments,
          orNone(v.gross),
          orNone(v.deducted),
          orNone(v.expected),
          v.vendor.phone || "",
          v.vendor.gstin || "",
          v.vendor.note || "",
        ]),
      },
    },
    {
      about: "Tax deducted in each month and when it was paid to the government",
      table: {
        sheet: "TDS by month",
        title: title("TDS deducted and paid"),
        columns: [text("Month", 16), money("Deducted (₹)"), text("Pay by", 11), money("Paid (₹)"), text("Paid on", 11), text("Status", 14), money("Interest, estimated (₹)")],
        rows: months.map((m) => [`${monthName(m.month)}${m.earlier ? " (last year)" : ""}`, m.deducted, formatDate(m.dueDate), orNone(m.paid), day(m.paidOn), TDS_STATES[m.status], orNone(m.interest)]),
      },
    },
  ];
}

// ---- the society's records -------------------------------------------------------

const PROFILE: Array<[keyof SocietyProfile, string]> = [
  ["name", "Name"],
  ["address", "Address"],
  ["registrationNo", "Registration no."],
  ["state", "State"],
  ["contactNumber", "Office / contact number"],
  ["pan", "PAN"],
  ["tan", "TAN (for TDS)"],
  ["gstin", "GSTIN"],
  ["bankName", "Bank and branch"],
  ["bankAccountName", "Name on the account"],
  ["bankAccountNumber", "Account number"],
  ["ifsc", "IFSC"],
  ["upiId", "UPI ID"],
  ["signatory", "Bills and receipts signed by"],
];

/** How the society is paid: always as it is today. */
const PAID_INTO = new Set<keyof SocietyProfile>(["bankName", "bankAccountName", "bankAccountNumber", "ifsc", "upiId"]);

const factWords = (field: FactField, value: unknown): string => {
  if (value === null || value === undefined || value === "") return "";
  if (field.kind === "date") return day(Number(value));
  if (field.kind === "money") return formatMoney(Number(value));
  if (field.kind === "choice") return field.options?.find(([key]) => key === value)?.[1] || String(value);
  return String(value);
};

/** What fell due for the year and when it was done, once somebody marks it on the page "Dates to keep". */
function datesTable(books: BooksToCopy, title: string[]): ExcelTable {
  const { year, records, fds, now } = books;
  const marked = Object.keys(records.dates[yearKey(year.year)] || {}).length > 0;
  const rows = marked ? yearDates({ year, followed: true, now, records, tds: taxMonths(books), fds }) : [];
  return {
    sheet: "Dates kept",
    title,
    columns: [text("What", 44), text("Due by", 11), text("Rule", 24), text("Done on", 11), text("Reference no.", 24), text("State", 24)],
    rows: rows.map((r) => [r.what, day(r.by), r.rule, day(r.doneOn), r.ref, r.state === "done" ? "Done" : r.state === "notOurs" ? "Doesn't apply to the society" : "Not marked as done"]),
  };
}

/** Meetings, audits and facts: kept with the society, not with the year. */
function recordSheets(books: BooksToCopy, name: string): Sheet[] {
  const { society, year, chart, records } = books;
  const { above, name: signs, below } = auditorLines(auditorDetails(year.auditor));
  const auditor = words([...above, signs, ...below]);
  // Locked before the society went to another bank: its number is on the first sheet, so its name has to be here.
  const ofYear = bankAccounts(chart).length === 1 ? bankOfBooks(chart, society) : society;
  const itsBank = ofYear === society ? "" : words([ofYear.bankName, ofYear.bankAccountNumber && `A/c no. ${ofYear.bankAccountNumber}`]);
  const facts: string[][] = [
    ...PROFILE.flatMap(([key, label]) => [
      ...(key === "bankName" ? [["The society", `Bank of FY ${year.year}`, itsBank]] : []),
      ["The society", itsBank && PAID_INTO.has(key) ? `${label} today` : label, society[key]],
    ]),
    ...(Object.keys(chart.banks || {}).length ? bankAccounts(chart).map((b) => ["Bank accounts", b.name, b.number]) : []),
    ...(chart.capital?.shares ? [["Share capital", "Authorised", `${chart.capital.shares} shares${chart.capital.shareValue ? ` of ${formatMoney(chart.capital.shareValue)}` : ""}`]] : []),
    ...(auditor === "Auditor" ? [] : [["Audit", `Auditor of FY ${year.year}`, auditor]]),
    ...FACT_GROUPS.flatMap((g) => g.fields.map((f) => [g.title, f.label, factWords(f, records.facts[f.key])])),
  ].filter(([, , value]) => value);
  return [
    {
      about: "Every meeting that was entered, with its decisions",
      table: {
        sheet: "Meetings",
        title: [name, "Meetings and what they decided"],
        columns: [text("Date", 11), text("Meeting", 24), text("Time and place", 24), text("Notice given on", 11), text("Present", 8), text("Agenda", 40), text("Decisions", 60), text("Notes", 34)],
        rows: records.meetings.map((m) => [
          day(m.date),
          MEETING_KINDS[m.kind],
          words([m.time, m.place]),
          day(m.noticeOn),
          m.present ?? "",
          m.agenda,
          m.decisions.map((d) => `${d.no ? `No. ${d.no}: ` : ""}${d.text}${d.amount ? ` (${formatMoney(d.amount)})` : ""}`).join("\n"),
          m.note,
        ]),
      },
    },
    {
      about: "The auditor's remarks, the replies and what was done",
      table: {
        sheet: "Audit remarks",
        title: [name, "Remarks of the auditors and the replies"],
        columns: [text("Year audited", 11), text("Part", 6), text("No.", 6), text("Remark", 50), text("Reply", 50), text("State", 12), text("Put right on", 11), text("Paper that shows it", 28), text("What the auditor says", 30)],
        rows: records.remarks.map((r) => [r.year, r.part, r.number, r.remark, r.reply, REMARK_STATES[r.state], day(r.doneOn), r.proof, r.auditorSays]),
      },
    },
    {
      about: "Date and class of each audit, and when the reply went out",
      table: {
        sheet: "Audits",
        title: [name, "Audits"],
        columns: [text("Year audited", 11), text("Report dated", 11), text("Class", 7), text("Reply approved by", 28), text("Reply sent on", 11), text("Acknowledgement", 22), text("Before the general body on", 13)],
        rows: Object.entries(records.audits)
          .sort(([a], [b]) => b.localeCompare(a))
          .map(([audited, a]) => [audited, day(a.reportOn), a.grade, a.resolution, day(a.sentOn), a.ack, day(a.placedOn)]),
      },
    },
    { about: "Returns, payments and meetings that fell due, and when each was done", table: datesTable(books, [name, `Dates to keep · FY ${year.year}`]) },
    {
      about: "Registration, bank, building, insurance and committee",
      table: { sheet: "The society", title: [name, "Facts about the society"], columns: [text("Part", 26), text("What", 34), text("Entered", 70)], rows: facts },
    },
  ];
}
