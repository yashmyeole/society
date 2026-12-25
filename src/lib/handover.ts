/**
 * The statement of handing over charge, signed when the committee or the
 * treasurer changes: the society's money, what it owes and is owed, the last
 * numbers used, what is still open, and its books and property as a list to
 * tick, all as at the end of one day.
 *
 * Section 160 of the Act makes the outgoing Chairman hand over every paper
 * and all property; the model bye-laws have the outgoing Secretary make the
 * list. No form is prescribed. The one who hands over is safe with it, since
 * it shows what was given and when; the one who takes over signs for what was
 * counted and received, not for the accounts of earlier days.
 *
 * The figures are those of the year's own reports, worked out from the
 * entries, charges and adjustments up to that day.
 */
import {
  type AccountsResult,
  type ChartConfig,
  type FixedDeposit,
  accountInfo,
  closingAsOpening,
  depositLabel,
} from "@/lib/accounts";
import { type BankOnDay, type OtherYear, reconciliationsOn } from "@/lib/bankYear";
import { MAIN_BANK } from "@/lib/banks";
import { monthStart } from "@/lib/books";
import type { ReconItem } from "@/lib/brs";
import { cashBalances } from "@/lib/cash";
import { formatDate } from "@/lib/dateFormat";
import { interestIn, unpaidLots } from "@/lib/duesKinds";
import { depositsHeld, interestAdded } from "@/lib/fdInterest";
import { formatMoney, monthName } from "@/lib/format";
import { journalVouchers } from "@/lib/journalVouchers";
import { membersOfYear as yearsMembers } from "@/lib/lockedMembers";
import {
  type DemandHead,
  type DuesMember,
  type InterestSettings,
  type MemberStatement,
  buildYearStatements,
  getFinancialYearRange,
  keepsOldDues,
  statementsAsOn,
} from "@/lib/memberDues";
import { duesInOneAmount } from "@/lib/membersContribution";
import type { Paper, PaperLine } from "@/lib/paper";
import { signedPages } from "@/lib/paperPages";
import { lastReceiptNumber, shortYear } from "@/lib/reports";
import { type SocietyRecords, factNumber, factText } from "@/lib/societyRecords";
import type { SocietyProfile } from "@/lib/society";
import type { ExcelCell, ExcelTable } from "@/lib/tableExcel";
import { type TdsMonth, tdsOfYear } from "@/lib/tds";
import type { YearData, YearTransaction } from "@/lib/useYearData";
import { accountsOfYear } from "@/lib/yearBooks";
import { memberDuesLines, membersOfYear } from "@/lib/yearEndReport";

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;
const some = (n: number) => Math.abs(n) > 0.004;
/** What a deposit's receipt says; the books can have added interest to it. */
const onReceipt = (fd: FixedDeposit) => round2(Number(fd.principal) || 0);
/** Nothing is an empty cell. */
const orNone = (n: number): number | null => (some(n) ? round2(n) : null);

/** What useYearData loads; `earlierYears` for cheques that are on the way since then. */
export interface HandoverData {
  year: YearData;
  /** For the interest it added to the deposits. */
  previousYear?: Pick<YearData, "year" | "journals"> | null;
  societyYears?: Array<Pick<YearData, "year" | "journals" | "openingBalances">>;
  members: DuesMember[];
  demands: DemandHead[];
  interest: InterestSettings;
  /** The entries that count, and those with the cancelled receipts: their numbers are used up too. */
  transactions: YearTransaction[];
  yearEntries: YearTransaction[];
  previousTransactions: YearTransaction[];
  earlierYears?: OtherYear[];
  legacyOpening?: Record<string, number>;
  fds: FixedDeposit[];
}

export interface BooksOnDay {
  /** The last moment of the day. */
  end: number;
  entries: YearTransaction[];
  /** The adjustments made up to the day. */
  year: YearData;
  statements: Map<string, MemberStatement>;
  accounts: AccountsResult;
}

/** The year's books as they stood at the end of a day; on its last day they are its final accounts. Null: not a day of the year. */
export function booksOn(data: HandoverData, chart: ChartConfig, day: number): BooksOnDay | null {
  const range = getFinancialYearRange(data.year.year);
  if (!range || day < range.start || day >= range.end) return null;
  const d = new Date(day);
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  const end = next - 1;
  const entries = data.transactions.filter((t) => t.date <= end);
  const year = { ...data.year, journals: Object.fromEntries(Object.entries(data.year.journals || {}).filter(([, j]) => (Number(j.date) || 0) <= end)) };
  const statements = statementsAsOn(
    buildYearStatements({
      members: yearsMembers(data.year, data.members),
      yearLabel: data.year.year,
      demands: data.demands,
      memberDues: data.year.memberDues || {},
      legacyOpeningByName: data.legacyOpening,
      transactions: entries,
      interest: data.interest,
      asLocked: keepsOldDues(data.year),
      now: next,
    }),
    end,
  );
  const accounts = accountsOfYear(year, entries, { statements, demands: data.demands }, chart, next >= range.end ? next : end);
  return accounts && { end, entries, year, statements, accounts };
}

export interface HandoverMember {
  flat: string;
  name: string;
  due: number;
  /** Of what is due. */
  interest: number;
  advance: number;
}

export interface Handover {
  day: number;
  yearLabel: string;
  cash: number;
  banks: BankOnDay[];
  deposits: Array<{ fd: FixedDeposit; amount: number; heldFor: string }>;
  /** What the books have as deposits. */
  depositsInBooks: number;
  /** What of the deposits' amounts is interest the books added: the receipts don't show it. */
  depositInterest: number;
  funds: Array<{ name: string; balance: number; deposits: number }>;
  members: HandoverMember[];
  /** Last year's dues that the books have as one amount: in no flat's line, and any flat can owe some of it. */
  unnamed: number;
  /** Everything else the society has to get (+) or to pay (−). */
  owed: Array<{ what: string; amount: number }>;
  assets: Array<{ name: string; amount: number }>;
  lastNumbers: Array<{ what: string; last: string }>;
  open: Array<{ what: string; details: string; amount: number | null }>;
}

/** The last bill's number: the highest of the latest month billed. */
function lastBill(year: YearData, end: number): string {
  const [key, issued] =
    Object.entries(year.issuedBills || {})
      .filter(([month]) => monthStart(month) <= end)
      .sort(([a], [b]) => b.localeCompare(a))[0] || [];
  if (!key || !issued) return "";
  const serial = Math.max(...Object.values(issued.numbers || {}), Number(issued.count) || 0);
  return serial > 0 ? `${shortYear(year.year)}/${key.slice(5)}/${String(serial).padStart(3, "0")}` : "";
}

/** The cheque written last on an account: a new cheque book may start with a lower number. */
function lastCheque(entries: YearTransaction[], bankId: string): string {
  const digits = (t: YearTransaction) => Number(String(t.chequeNumber).replace(/\D/g, "")) || 0;
  const cheques = entries
    .filter((t) => t.transactionType === "expense" && t.paymentMethod === "cheque" && t.chequeNumber && (t.bankId || MAIN_BANK) === bankId)
    .sort((a, b) => b.date - a.date || digits(b) - digits(a));
  return String(cheques[0]?.chequeNumber || "");
}

/** More than so many of a kind are one line with their number and total. */
const ONE_BY_ONE = 8;
/** Enough of what an entry says to find it again. */
const short = (text: string, most = 60) => (text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text);
/** A date is worth a line when it falls within so many days. */
const SOON = 92 * 86400000;

/** What the new office bearers have to look after first. */
function openMatters(
  { end, accounts }: BooksOnDay,
  tds: TdsMonth[],
  banks: BankOnDay[],
  deposits: Handover["deposits"],
  records: SocietyRecords,
): Handover["open"] {
  const open: Handover["open"] = [];
  const cheques = (what: string, items: ReconItem[], total: number, bank: string) => {
    if (items.length > ONE_BY_ONE)
      open.push({ what, details: `${items.length} entries from ${formatDate(items[0].date)} to ${formatDate(items[items.length - 1].date)}${bank}`, amount: total });
    else
      items.forEach((i) =>
        open.push({
          what,
          details: `${formatDate(i.date)}${i.chequeNumber ? `, cheque ${i.chequeNumber}` : i.paymentRef ? `, ref. ${i.paymentRef}` : ""}: ${short(i.particulars)}${bank}`,
          amount: Math.abs(i.effect),
        }),
      );
  };
  banks.forEach(({ bank, recon }) => {
    const at = banks.length > 1 ? ` (${bank.name})` : "";
    cheques("Payment not cleared yet", recon.unpresented, recon.unpresentedTotal, at);
    cheques("Deposit not credited yet", recon.uncredited, recon.uncreditedTotal, at);
    if (some(recon.difference || 0)) open.push({ what: "Difference with the bank", details: `Its statement and the books, not explained yet${at}`, amount: recon.difference });
  });
  const unlinked = accounts.members.notLinked;
  if (unlinked.length > ONE_BY_ONE)
    open.push({ what: "Receipts in no member's account", details: `${unlinked.length} entries`, amount: Math.abs(accounts.members.unlinked) });
  else
    unlinked.forEach((t) =>
      open.push({
        what: "Receipt in no member's account",
        details: [formatDate(t.date), t.receiptNumber && `receipt ${t.receiptNumber}`, t.memberName].filter(Boolean).join(", "),
        amount: Number(t.amount) || 0,
      }),
    );
  tds.forEach((m) => {
    const left = round2(m.deducted - m.paid);
    if (left > 0.004) open.push({ what: "Tax deducted (TDS), to be paid", details: `Deducted in ${monthName(m.month)}: pay by ${formatDate(m.dueDate)}`, amount: left });
  });
  deposits.forEach(({ fd }) => {
    if (fd.maturityDate <= end + SOON)
      open.push({ what: `Fixed deposit ${fd.maturityDate <= end ? "to renew or close" : "that ends soon"}`, details: [fd.bank, depositLabel(fd)].filter(Boolean).join(", "), amount: onReceipt(fd) });
  });
  const insuredTill = factNumber(records.facts, "insuredTill");
  if (insuredTill && insuredTill <= end + SOON)
    open.push({ what: "Insurance of the building", details: `${insuredTill <= end ? "Ended" : "Ends"} on ${formatDate(insuredTill)}`, amount: null });
  Object.entries(records.audits).forEach(([year, audit]) => {
    if (!audit.reportOn || audit.reportOn > end || audit.sentOn) return;
    const on = new Date(audit.reportOn);
    const lastOfMonth = new Date(on.getFullYear(), on.getMonth() + 4, 0).getDate();
    const due = new Date(on.getFullYear(), on.getMonth() + 3, Math.min(on.getDate(), lastOfMonth));
    open.push({ what: `Reply to the audit of FY ${year}`, details: `Not sent yet (Form O): due by ${formatDate(due)}`, amount: null });
  });
  records.remarks.forEach((r) => {
    if (r.state === "closed") return;
    const no = [r.part, r.number].filter(Boolean).join("-");
    open.push({ what: `Audit remark${no ? ` ${no}` : ""}, FY ${r.year}`, details: `${short(r.remark, 160)}${r.state === "partly" ? " (partly done)" : ""}`, amount: null });
  });
  return open;
}

/** Everything the statement says, as at the end of a day of the year. */
export function handoverOn(data: HandoverData, chart: ChartConfig, records: SocietyRecords, day: number): Handover | null {
  const books = booksOn(data, chart, day);
  const range = getFinancialYearRange(data.year.year);
  if (!books || !range) return null;
  const { end, entries, year, statements, accounts } = books;

  const banks = reconciliationsOn(data, chart, range.start, end);
  const inBooks = accounts.balances.get("investments")?.closing || 0;
  const held = depositsHeld(data.fds, { date: end, inBooks, known: interestAdded(data.fds, year, data.societyYears || data.previousYear, chart) });
  const deposits = held.items.map((d) => ({ ...d, heldFor: d.fd.fundId ? chart.funds?.[d.fd.fundId]?.name || "" : "" }));

  const members = membersOfYear(statements.values(), data.year.year);
  const lots = unpaidLots(members, accounts.yearOver);
  const lines = memberDuesLines(members, accounts.yearOver).map((l, i) => ({
    flat: l.flat,
    name: l.name,
    due: Math.max(l.closing, 0),
    interest: Math.min(interestIn(lots.get(members[i]) || []), Math.max(l.closing, 0)),
    advance: Math.max(-l.closing, 0),
  }));

  // Unpaid bills one by one, as they go on into the next year.
  const bills = closingAsOpening(accounts, year.journals).filter((i) => i.account === "payables");
  const elsewhere = new Set(["Cash and bank", "Fixed assets", "Reserve fund", "Funds", "Capital"]);
  const owed = [
    ...accounts.assets.filter((l) => l.key !== "membersDues" && l.account !== "investments").map((l) => ({ ...l, sign: 1 })),
    ...accounts.liabilities.filter((l) => l.key !== "membersAdvance" && l.account !== "payables").map((l) => ({ ...l, sign: -1 })),
  ]
    .filter((l) => !elsewhere.has(l.group) && some(l.amount))
    .map((l) => ({ what: l.label, amount: round2(l.sign * l.amount) }));

  const upTo = data.yearEntries.filter((t) => t.date <= end);
  const several = banks.length > 1;
  return {
    day: end,
    yearLabel: data.year.year,
    cash: cashBalances(entries, { cash: Number(data.year.cashOpeningBalance) || 0 }).cash,
    banks,
    deposits,
    depositsInBooks: inBooks,
    depositInterest: held.interest,
    funds: accounts.funds
      .filter((f) => some(f.closing))
      .map((f) => ({ name: f.name, balance: f.closing, deposits: round2(deposits.reduce((sum, d) => (d.fd.fundId === f.id ? sum + d.amount : sum), 0)) })),
    members: lines.filter((l) => some(l.due) || some(l.advance)),
    unnamed: Math.max(duesInOneAmount(accounts).left, 0),
    owed: [
      ...bills.map((b) => ({
        what: `Bill to pay: ${[b.head ? accountInfo(b.head, chart).name : "", b.note].filter(Boolean).join(" – ") || accountInfo("payables", chart).name}`,
        amount: -b.amount,
      })),
      ...owed,
    ],
    assets: accounts.assets.filter((l) => l.group === "Fixed assets" && l.amount > 0.004).map((l) => ({ name: l.label, amount: l.amount })),
    lastNumbers: [
      { what: "Receipt", last: lastReceiptNumber(upTo, "income").last },
      { what: "Payment voucher", last: lastReceiptNumber(upTo, "expense").last },
      { what: "Bill to members", last: lastBill(year, end) },
      { what: "Journal voucher", last: journalVouchers(year, accounts, chart).at(-1)?.number || "" },
      ...banks.map(({ bank }) => ({ what: several ? `Cheque of ${bank.name}` : "Cheque", last: lastCheque(upTo, bank.id) })),
    ],
    open: openMatters(books, tdsOfYear(year.year, [{ year, entries }, ...(data.earlierYears || [])], end), banks, deposits, records),
  };
}

// ---- on paper ----------------------------------------------------------------------

/** What is handed over besides the money. The second words are filled in where the society's own facts have them. */
const LISTS: Array<{ title: string; items: Array<[what: string, known?: (records: SocietyRecords, society: SocietyProfile) => string]> }> = [
  {
    title: "Books and vouchers",
    items: [
      ["Cash book, bank book and ledgers"],
      ["Receipt books: used counterfoils and unused books"],
      ["Payment vouchers with their bills, journal vouchers"],
      ["Copies of the bills to members"],
      ["Bank statements, passbooks and paying-in slips"],
      ["Cheque books: used counterfoils and unused cheques"],
      ["Audited accounts, audit reports, replies to them (Form O)"],
      ["Income-tax and TDS papers: PAN, TAN, challans, returns"],
      ["Contracts with vendors, guarantees, quotations"],
    ],
  },
  {
    title: "Members and meetings",
    items: [
      ["Registers of members, shares and nominations"],
      ["Share certificates: counterfoils and unused forms"],
      ["Each member's file: application, transfer and nomination papers"],
      ["Minutes books of the general body and the committee"],
      ["Notices, election papers, complaints"],
    ],
  },
  {
    title: "The society and its building",
    items: [
      ["Registration certificate and bye-laws", (_, society) => (society.registrationNo ? `Regd. No. ${society.registrationNo}` : "")],
      [
        "Conveyance or lease deed, property card, builder's agreements",
        ({ facts }) => {
          const on = factNumber(facts, "titleOn");
          return [factText(facts, "titleNo") && `No. ${factText(facts, "titleNo")}`, on && formatDate(on)].filter(Boolean).join(", ");
        },
      ],
      ["Approved plans, completion and occupation certificates"],
      ["Property tax, water and electricity papers"],
      [
        "Insurance policy",
        ({ facts }) => {
          const till = factNumber(facts, "insuredTill");
          return [factText(facts, "policyNo") && `No. ${factText(facts, "policyNo")}`, till && `until ${formatDate(till)}`].filter(Boolean).join(", ");
        },
      ],
      ["Structural audit, lift and fire certificates"],
      ["Letters from and to the Registrar, court and recovery cases"],
    ],
  },
  {
    title: "Property, keys and passwords",
    items: [
      ["Common seal and rubber stamps"],
      ["Keys: office, cupboards, locker, meter and pump rooms, terrace"],
      ["Copy of the books on a pen drive (Full copy of the books)"],
      ["Signatures at the bank changed"],
      ["Phone and e-mail for the bank, tax and Registrar's websites changed"],
      ["Passwords changed; in this app the new names are added, the old ones taken out"],
    ],
  },
];

const table = (title: string, columns: ExcelTable["columns"], rows: ExcelCell[][], more: Partial<ExcelTable> = {}): PaperLine => ({
  kind: "table",
  table: { sheet: title, title: [title], columns, rows, ...more },
});
const money = (header: string) => ({ header, money: true });
const sum = (list: number[]) => round2(list.reduce((total, n) => total + n, 0));
const people = (n: number) => `${n} member${n === 1 ? "" : "s"}, listed at the end`;

export interface HandoverNames {
  /** Who hands over and who takes over; empty: written by hand. */
  from: string;
  to: string;
}

/** The statement, cut into pages that are each signed by all four. */
export function handoverPapers(h: Handover, society: SocietyProfile, records: SocietyRecords, { from, to }: HandoverNames): Paper[] {
  const on = formatDate(h.day);
  let part = 0;
  const titled = (title: string) => `${++part}. ${title}`;
  const lines: PaperLine[] = [
    { kind: "text", text: `The charge of the society is handed over with its money, books, papers and property as listed here, at the end of ${on}.` },
    {
      kind: "facts",
      rows: [
        ["Handed over by", from],
        ["Taken over by", to],
        ["Election or resolution, and its date", ""],
        ["Handed over on (date, time, place)", ""],
      ],
    },
    ...moneyLines(h, society, on, titled),
    ...owedLines(h, on, titled),
    table(
      titled("Last numbers used"),
      [{ header: "Kind" }, { header: "Last number used" }, { header: "Unused book or leaves, from – to" }],
      h.lastNumbers.map((n) => [n.what, n.last, ""]),
    ),
    ...(h.open.length
      ? [table(titled("Still open"), [{ header: "What" }, { header: "Details" }, money("Amount (₹)")], h.open.map((o) => [o.what, o.details, o.amount]))]
      : [{ kind: "text", text: `${titled("Still open")}: nothing in the books.`, bold: true } as PaperLine]),
    { kind: "fill", label: "Cases, payments held back, promises made:", lines: 1 },
    ...listLines(h, society, records, titled),
    { kind: "heading", text: titled("Declaration") },
    {
      kind: "text",
      text: "The one who hands over declares that this list is complete as far as they know, that no other money or property of the society is held anywhere, and that they know of no other debt of the society. The one who takes over signs for what was counted and received, not for the accounts of earlier days.",
    },
    { kind: "fill", label: "Nothing is owed to or by the outgoing office bearers, except:", lines: 1 },
    { kind: "fill", label: "Differences and remarks:", lines: 2 },
    duesLine(h, on),
  ];
  return signedPages({
    society,
    title: "Handing over charge",
    subtitle: `At the end of ${on}`,
    lines,
    foot: [
      {
        kind: "sign",
        places: [
          { above: [], name: "Handed over by", below: from ? [from] : [] },
          { above: [], name: "Taken over by", below: to ? [to] : [] },
          { above: [], name: "Chairman", below: [] },
          { above: [], name: "Witness", below: [] },
        ],
      },
    ],
  });
}

function moneyLines(h: Handover, society: SocietyProfile, on: string, titled: (title: string) => string): PaperLine[] {
  const onlyOne = h.banks.length === 1;
  const account = ({ bank }: BankOnDay) => {
    const number = bank.number || (onlyOne ? society.bankAccountNumber : "");
    const name = onlyOne && bank.name === "Bank" ? society.bankName || "Bank account" : bank.name;
    return `${name}${number ? `, A/c no. ${number}` : ""}`;
  };
  const listed = sum(h.deposits.map((d) => d.amount));
  /** The books added interest that the receipts don't show. */
  const grown = some(h.depositInterest);
  return [
    table(
      titled("Cash and bank"),
      [{ header: `On ${on}` }, money("In the books (₹)"), money("Cheques on the way (₹)"), money("The bank should show (₹)"), money("Bank's statement (₹)")],
      [["Cash in hand", h.cash, null, null, null], ...h.banks.map((b): ExcelCell[] => [account(b), b.recon.booksBalance, orNone(b.recon.expectedStatement - b.recon.booksBalance), b.recon.expectedStatement, b.recon.statementBalance])],
      { footer: [["Total", sum([h.cash, ...h.banks.map((b) => b.recon.booksBalance)]), null, null, null]] },
    ),
    table(
      titled("The cash, counted before both"),
      [{ header: "Note" }, { header: "How many" }, { header: "Amount (₹)" }, { header: "Note" }, { header: "How many" }, { header: "Amount (₹)" }],
      [
        ["₹500", "", "", "₹20", "", ""],
        ["₹200", "", "", "₹10", "", ""],
        ["₹100", "", "", "Coins", "", ""],
        ["₹50", "", "", "Total", "", ""],
      ],
    ),
    {
      kind: "facts",
      rows: [
        ["Total in words", ""],
        [`More or less than ${formatMoney(h.cash)}`, ""],
      ],
    },
    h.deposits.length
      ? table(
          titled("Fixed deposits"),
          [
            { header: "Bank" },
            { header: "Receipt no." },
            money("On the receipt (₹)"),
            ...(grown ? [money("In the books, with interest (₹)")] : []),
            { header: "Rate" },
            { header: "Ends on", nowrap: true },
            { header: "Held for" },
            { header: "Receipt lies with" },
          ],
          h.deposits.map(({ fd, amount, heldFor }) => [fd.bank, fd.number || "", onReceipt(fd), ...(grown ? [amount] : []), fd.rate ? `${fd.rate}%` : "", formatDate(fd.maturityDate), heldFor, ""]),
          {
            footer: [["Total", "", sum(h.deposits.map((d) => onReceipt(d.fd))), ...(grown ? [listed] : []), "", "", "", ""]],
            notes: [
              ...(Math.abs(listed - h.depositsInBooks) >= 1 ? [`The books have ${formatMoney(h.depositsInBooks)} as fixed deposits; the difference has to be explained.`] : []),
            ],
          },
        )
      : { kind: "text", text: `${titled("Fixed deposits")}: none${some(h.depositsInBooks) ? ` are listed, but the books have ${formatMoney(h.depositsInBooks)}` : ""}.`, bold: true },
  ];
}

function owedLines(h: Handover, on: string, titled: (title: string) => string): PaperLine[] {
  const dues = sum(h.members.map((m) => m.due));
  const advances = sum(h.members.map((m) => m.advance));
  const rows: ExcelCell[][] = [
    ...(dues ? [[`Members' dues: ${people(h.members.filter((m) => m.due > 0).length)}`, dues, null]] : []),
    ...(advances ? [[`Paid ahead: ${people(h.members.filter((m) => m.advance > 0).length)}`, null, advances]] : []),
    ...h.owed.map((o) => [o.what, orNone(Math.max(o.amount, 0)), orNone(Math.max(-o.amount, 0))]),
  ];
  return [
    ...(h.funds.length
      ? [
          table(
            titled("Funds"),
            [{ header: "Fund" }, money(`Balance on ${on} (₹)`), money("Fixed deposits held for it (₹)")],
            h.funds.map((f) => [f.name, f.balance, orNone(f.deposits)]),
            { footer: h.funds.length > 1 ? [["Total", sum(h.funds.map((f) => f.balance)), sum(h.funds.map((f) => f.deposits))]] : undefined },
          ),
        ]
      : []),
    ...(rows.length
      ? [
          table(titled("Owed to the society, and by it"), [{ header: "What" }, money("The society has to get (₹)"), money("The society owes or holds (₹)")], rows, {
            footer: [["Total", sum(rows.map((r) => Number(r[1]) || 0)), sum(rows.map((r) => Number(r[2]) || 0))]],
          }),
        ]
      : [{ kind: "text", text: `${titled("Owed to the society, and by it")}: nothing in the books.`, bold: true } as PaperLine]),
    { kind: "fill", label: "Bills received that are not in the books yet:", lines: 1 },
  ];
}

function listLines(h: Handover, society: SocietyProfile, records: SocietyRecords, titled: (title: string) => string): PaperLine[] {
  let number = 0;
  return LISTS.map(({ title, items }, i) =>
    table(
      titled(title),
      [{ header: "No." }, { header: "What" }, { header: "Years, or numbers from – to" }, { header: "Given (tick)" }, { header: "Received (tick)" }],
      [
        ...items.map(([what, known]): ExcelCell[] => [String(++number), what, known?.(records, society) || "", "", ""]),
        // The things in the books, with the keys: they are looked at on the spot.
        ...(i === LISTS.length - 1 ? h.assets.map((a): ExcelCell[] => [String(++number), `${a.name} (${formatMoney(a.amount)} in the books)`, "", "", ""]) : []),
      ],
    ),
  );
}

function duesLine(h: Handover, on: string): PaperLine {
  const unnamed = some(h.unnamed) ? `${formatMoney(h.unnamed)} of last year's dues is in the books without names, so it can't be said which flats owe it.` : "";
  if (!h.members.length) return { kind: "text", text: `Members' dues on ${on}: ${unnamed || "no flat owes anything or has paid ahead."}`, bold: true };
  const withInterest = h.members.some((m) => m.interest > 0);
  return table(
    `Members' dues on ${on}, flat by flat`,
    [{ header: "Flat", nowrap: true }, { header: "Member" }, money("Owed (₹)"), ...(withInterest ? [money("Of it, interest (₹)")] : []), money("Paid ahead (₹)")],
    h.members.map((m) => [m.flat, m.name, orNone(m.due), ...(withInterest ? [orNone(m.interest)] : []), orNone(m.advance)]),
    {
      footer: [["", "Total", sum(h.members.map((m) => m.due)), ...(withInterest ? [sum(h.members.map((m) => m.interest))] : []), sum(h.members.map((m) => m.advance))]],
      notes: [unnamed || "Flats that are not listed owe nothing and have paid nothing ahead."],
    },
  );
}
