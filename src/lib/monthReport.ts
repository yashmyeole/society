/**
 * The month's report for the managing committee, on one page: the money, what
 * members owe, the payments to approve, and what is coming. The committee
 * meets at least once a month (Model bye-laws), and an auditor looks for the
 * minute that approved the month's payments.
 *
 * No figure is worked out here a second way: the money comes from the cash
 * book (books.ts), the bank's balance from Bank check (bankYear.ts), the dues
 * from Pending dues (reports.ts) and the rest from the final accounts
 * (yearBooks.ts), each as it stood on the last day of the month.
 */
import { type AccountsResult, type ChartConfig, type FixedDeposit, type Journal, accountInfo, fdsHeldOn } from "@/lib/accounts";
import { bankAccountsOf, bankIdOf, bankOpenings } from "@/lib/banks";
import { type YearBankData, reconciliationsOn } from "@/lib/bankYear";
import { type Book, isMoneyOut, monthKey, monthStart, monthlyBooks } from "@/lib/books";
import { type Reconciliation, monthEnd } from "@/lib/brs";
import { budgetRows, monthsGone } from "@/lib/budget";
import { cashEffect } from "@/lib/cash";
import { formatDate } from "@/lib/dateFormat";
import { formatAmount, formatMoney, monthName } from "@/lib/format";
import {
  DUES_INCOME_TYPES,
  type DemandHead,
  type DuesMember,
  type MemberStatement,
  formatMemberLocation,
  getFinancialYearRange,
  hasAnyDemand,
  isStatementRelevant,
  orderMembersByFlat,
  statementsAsOn,
} from "@/lib/memberDues";
import type { Paper, PaperLine } from "@/lib/paper";
import { PAYMENT_METHOD_LABELS } from "@/lib/receiptMessage";
import { AGE_BUCKETS, ageAll, billedAhead, buildDemandRegister, yearMonths } from "@/lib/reports";
import type { SocietyProfile } from "@/lib/society";
import type { ExcelCell } from "@/lib/tableExcel";
import type { Vendor } from "@/lib/tds";
import type { YearData, YearTransaction } from "@/lib/useYearData";
import { accountsOfYear } from "@/lib/yearBooks";

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;
const sumOf = <T>(list: T[], amount: (item: T) => number) => round2(list.reduce((sum, item) => sum + amount(item), 0));

/** Deposits that mature within so many days are named, so that the renewal can be decided in time. */
export const DAYS_AHEAD = 60;

export interface MonthReportData extends YearBankData {
  society: SocietyProfile;
  year: YearData;
  members: DuesMember[];
  transactions: YearTransaction[];
  /** With the cancelled ones, for their voucher numbers. */
  yearEntries: YearTransaction[];
  statements: Map<string, MemberStatement>;
  demands: DemandHead[];
  /** The members' accounts of the year before, for the age of old dues. */
  lastYear?: Map<string, MemberStatement> | null;
  chart: ChartConfig;
  fds: FixedDeposit[];
  vendors: Vendor[];
}

/** The months of the year that have begun ("2026-04"), and the one to propose: the last that is over. */
export function monthsBegun(yearLabel: string | undefined, now: number): { months: string[]; proposed: string } {
  const months = yearMonths(yearLabel)
    .filter((m) => m <= now)
    .map(monthKey);
  return { months, proposed: [...months].reverse().find((m) => monthEnd(monthStart(m)) < now) || months[0] || "" };
}

export interface HeadAmount {
  name: string;
  amount: number;
}

export interface MonthPayment {
  date: number;
  number: string;
  to: string;
  what: string;
  how: string;
  amount: number;
}

export interface MonthFigures {
  society: SocietyProfile;
  yearLabel: string;
  /** "April 2026" */
  label: string;
  /** The last moment counted: the month's end, or now while it is running. */
  end: number;
  running: boolean;
  /** Cash first, then each bank account. `bank`: compared with the bank on the last day. */
  money: Array<{ name: string; opening: number; received: number; paid: number; closing: number; bank: Reconciliation | null }>;
  /** By head, the largest first. */
  received: HeadAmount[];
  paid: HeadAmount[];
  /** Between cash and bank: neither received nor paid by the society. */
  movedIn: number;
  movedOut: number;
  /** Receipts taken back, such as a cheque the bank returned. */
  takenBack: number;
  /** null: the society charges its members nothing in the app, and nobody owes anything. */
  members: {
    billed: number;
    collected: number;
    owed: number;
    owing: number;
    interest: number;
    ages: HeadAmount[];
    /** Of bills for several months, the months still to come. */
    later: number;
    advances: number;
    inAdvance: number;
    most: HeadAmount[];
  } | null;
  payments: MonthPayment[];
  /** Voucher numbers of the month that were cancelled. */
  cancelled: string[];
  /** Of expenses. `ahead`: used more of their amount than of the year is gone; `unplanned`: spent, though not in the budget. */
  budget: { total: number; spent: number; gone: number; ahead: Array<{ name: string; percent: number }>; unplanned: HeadAmount[] } | null;
  /** null: the society has no deposits. */
  deposits: FixedDeposit[] | null;
  unpaid: HeadAmount[];
}

/** The final accounts as they stood at `end`: with nothing dated after it. */
function accountsUpTo(data: MonthReportData, end: number, yearEnd: number): AccountsResult | null {
  const { year, transactions, demands, chart } = data;
  const statements = statementsAsOn(data.statements, end);
  return accountsOfYear({ ...year, journals: journalsUpTo(year, end, yearEnd) }, transactions, { statements, demands }, chart, end >= yearEnd - 1 ? yearEnd : end);
}

/** An adjustment without a date belongs to the last day of the year. */
const journalsUpTo = (year: YearData, end: number, yearEnd: number): Record<string, Omit<Journal, "id">> =>
  Object.fromEntries(Object.entries(year.journals || {}).filter(([, j]) => (Number(j.date) || yearEnd - 1) <= end));

function headsOf(entries: YearTransaction[], nameOf: (t: YearTransaction) => string): HeadAmount[] {
  const heads = new Map<string, number>();
  entries.forEach((t) => heads.set(nameOf(t), round2((heads.get(nameOf(t)) || 0) + Math.abs(cashEffect(t)))));
  return Array.from(heads, ([name, amount]) => ({ name, amount }))
    .filter((h) => h.amount > 0.004)
    .sort((a, b) => b.amount - a.amount);
}

const headOf = (t: YearTransaction) => (t.transactionType === "expense" ? t.expenseType || "Other expenses" : t.incomeType || "Other income").trim();

/** Head and notes in one, unless the notes begin with the head ("Salary of March"). */
function whatFor(t: YearTransaction): string {
  const head = headOf(t);
  const notes = (t.reason || "").trim();
  const tds = Number(t.tdsAmount) || 0;
  const what = !notes || head.toLowerCase().startsWith(notes.toLowerCase()) ? head : notes.toLowerCase().startsWith(head.toLowerCase()) ? notes : `${head} – ${notes}`;
  return tds > 0 ? `${what} (after TDS of ${formatMoney(tds)})` : what;
}

function membersOn(data: MonthReportData, month: string, end: number): MonthFigures["members"] {
  const { year, members, statements, demands, lastYear } = data;
  const relevant = orderMembersByFlat(members)
    .map((m) => statements.get(m.id))
    .filter((s): s is MemberStatement => !!s && isStatementRelevant(s, year.year));
  const ageing = ageAll(relevant, year.year, end, lastYear);
  if (!hasAnyDemand(demands) && !ageing.length) return null;
  const row = buildDemandRegister(relevant, year.year, end).rows.find((r) => monthKey(r.month) === month);
  const balances = relevant.map((s) => s.rows.reduce((sum, r) => (r.date !== null && r.date <= end ? sum + r.debit - r.credit : sum), s.openingDue));
  const ahead = balances.filter((balance) => balance < -0.004);
  const owed = sumOf(ageing, (a) => a.total);
  return {
    billed: row?.total || 0,
    collected: row?.received || 0,
    owed,
    owing: ageing.length,
    interest: sumOf(ageing, (a) => a.interest),
    ages: AGE_BUCKETS.map((b) => ({ name: b.label, amount: sumOf(ageing, (a) => a.buckets[b.key]) })).filter((b, i) => i > 0 || b.amount > 0),
    later: billedAhead(relevant, ageing, end),
    advances: sumOf(ahead, (balance) => -balance),
    inAdvance: ahead.length,
    most: [...ageing]
      .sort((a, b) => b.total - a.total)
      .slice(0, 5)
      .map(({ statement: { member }, total }) => ({
        name: `${formatMemberLocation(member) || member.name}${member.exitDate && member.exitDate <= end ? " (former member)" : ""}`,
        amount: total,
      })),
  };
}

/** Spending against the budget; null without one. */
function budgetOn(data: MonthReportData, accounts: AccountsResult | null, start: number, end: number): MonthFigures["budget"] {
  const rows = budgetRows({ budget: data.year.budget, actual: accounts, chart: data.chart }).filter((r) => r.type === "expense");
  const total = sumOf(rows, (r) => r.budget || 0);
  if (!(total > 0)) return null;
  const gone = monthsGone(start, end + 1);
  return {
    total,
    spent: sumOf(rows, (r) => r.actual),
    gone,
    ahead: rows
      .map((r) => ({ ...r, planned: r.budget || 0 }))
      .filter((r) => gone > 0 && r.planned > 0 && r.actual > (r.planned * gone) / 12 + 0.004)
      .sort((a, b) => b.actual - b.planned - (a.actual - a.planned))
      .slice(0, 4)
      .map((r) => ({ name: r.name, percent: Math.round((r.actual / r.planned) * 100) })),
    unplanned: rows
      .filter((r) => !r.budget && r.actual > 0.004)
      .map((r) => ({ name: r.name, amount: r.actual }))
      .sort((a, b) => b.amount - a.amount),
  };
}

/** What the accounts know to be unpaid: last year's bills still open, this year's entered as unpaid, and tax held back. */
function unpaidOn(data: MonthReportData, accounts: AccountsResult | null, end: number, yearEnd: number): HeadAmount[] {
  if (!accounts) return [];
  const owedOn = (account: string) => round2(-(accounts.balances.get(account)?.closing || 0));
  const lastYear = accounts.unpaid.filter((u) => u.left > 0.004).map((u) => ({ account: u.account, name: `${u.head} (last year's)`, amount: u.left }));
  const thisYear = Object.values(journalsUpTo(data.year, end, yearEnd)).flatMap((j) => {
    const others = new Set((j.lines || []).filter((l) => l.account !== "payables").map((l) => l.account));
    return (j.lines || []).flatMap((l) => {
      const amount = round2((Number(l.credit) || 0) - (Number(l.debit) || 0));
      const head = l.head || (others.size === 1 ? [...others][0] : "");
      return l.account === "payables" && amount > 0 ? [{ account: "payables", name: head ? accountInfo(head, data.chart).name : "Other bills", amount }] : [];
    });
  });
  const bills = [...lastYear.filter((u) => u.account === "payables"), ...thisYear];
  const inBooks = owedOn("payables");
  const tds = owedOn("tdsPayable");
  return [
    // One figure when the parts don't come to what the balance sheet has.
    ...(Math.abs(sumOf(bills, (b) => b.amount) - inBooks) < 0.005 ? bills : inBooks > 0 ? [{ name: "Unpaid expenses", amount: inBooks }] : []),
    ...lastYear.filter((u) => u.account !== "payables"),
    ...(tds > 0 ? [{ name: "Tax deducted (TDS), to pay to the government", amount: tds }] : []),
  ].map(({ name, amount }) => ({ name, amount }));
}

/** Everything the report says about a month ("2026-04") of the year; null when the year's dates can't be read. */
export function monthFigures(data: MonthReportData, month: string, now: number): MonthFigures | null {
  const { society, year, transactions, chart, fds, vendors } = data;
  const range = getFinancialYearRange(year.year);
  if (!range) return null;
  const last = monthEnd(monthStart(month));
  const running = last >= now;
  const end = running ? now : last;

  const openings = bankOpenings(year);
  const banks = bankAccountsOf(chart, transactions, openings);
  const books = monthlyBooks({
    entries: transactions,
    banks: banks.filter((b) => banks.length === 1 || openings[b.id] || transactions.some((t) => bankIdOf(t) === b.id)),
    openings,
    cashOpening: Number(year.cashOpeningBalance) || 0,
    start: range.start,
    end: range.end - 1,
  }).find((m) => m.month === month);
  if (!books) return null;
  const compared = running ? [] : reconciliationsOn(data, chart, range.start, end);
  const inBook = (name: string, book: Book, bank: Reconciliation | null = null) => ({
    name,
    opening: book.opening,
    received: book.income,
    paid: book.expense,
    closing: book.closing,
    bank,
  });

  const entries = transactions.filter((t) => monthKey(t.date) === month);
  const isContra = (t: YearTransaction) => headOf(t) === "Contra";
  const came = entries.filter((t) => !isMoneyOut(t));
  const went = entries.filter(isMoneyOut);
  const isPayment = (t: YearTransaction) => t.transactionType === "expense" && !isContra(t);

  const accounts = accountsUpTo(data, end, range.end);
  const held = fdsHeldOn(fds, end);
  const soon = new Date(end).setDate(new Date(end).getDate() + DAYS_AHEAD);
  return {
    society,
    yearLabel: year.year || "",
    label: monthName(monthStart(month)),
    end,
    running,
    money: [inBook("Cash in hand", books.cash), ...books.banks.map(({ bank, book }) => inBook(bank.name, book, compared.find((c) => c.bank.id === bank.id)?.recon))],
    received: headsOf(came.filter((t) => !isContra(t)), (t) => (DUES_INCOME_TYPES.includes(headOf(t)) ? "Members' contribution" : headOf(t))),
    paid: headsOf(went.filter(isPayment), headOf),
    movedIn: sumOf(came.filter(isContra), cashEffect),
    movedOut: sumOf(went.filter(isContra), (t) => -cashEffect(t)),
    takenBack: sumOf(went.filter((t) => t.transactionType === "income" && !isContra(t)), (t) => -cashEffect(t)),
    members: membersOn(data, month, end),
    payments: went
      .filter(isPayment)
      .map((t) => ({
        date: t.date,
        number: String(t.receiptNumber ?? "").trim(),
        to: (t.payee || vendors.find((v) => v.id === t.vendorId)?.name || "").trim(),
        what: whatFor(t),
        how: t.paymentMethod === "cheque" && t.chequeNumber ? `Cheque ${t.chequeNumber}` : PAYMENT_METHOD_LABELS[t.paymentMethod || ""] || t.paymentMethod || "",
        amount: Number(t.amount) || 0,
      }))
      .sort((a, b) => new Date(a.date).setHours(0, 0, 0, 0) - new Date(b.date).setHours(0, 0, 0, 0)),
    cancelled: data.yearEntries
      .filter((t) => t.cancelled && t.transactionType === "expense" && monthKey(t.date) === month)
      .map((t) => String(t.receiptNumber ?? "").trim())
      .filter(Boolean),
    budget: budgetOn(data, accounts, range.start, end),
    deposits: held.length ? held.filter((f) => f.maturityDate <= soon).sort((a, b) => a.maturityDate - b.maturityDate) : null,
    unpaid: unpaidOn(data, accounts, end, range.end),
  };
}

/** Bank accounts whose own balance on the month's last day isn't typed in Bank check. */
export const banksNotCompared = (f: MonthFigures): string[] => f.money.filter((m) => m.bank && m.bank.statementBalance === null).map((m) => m.name);

const paidIn = (f: MonthFigures) => sumOf(f.payments, (p) => p.amount);
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The sentence for the minutes. */
export function approval(f: MonthFigures): string {
  const { payments, label } = f;
  if (!payments.length) return `No payments were made in ${label}.`;
  const count = many(payments.length, "payment");
  if (payments.some((p) => !p.number)) return `Payments of ${formatMoney(paidIn(f))} made in ${label} (${count}, as per the list) are approved.`;
  const numbers = payments.map((p) => p.number).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const [first, last] = [numbers[0], numbers[numbers.length - 1]];
  const by = first === last ? `voucher no. ${first}` : `vouchers no. ${first} to no. ${last}`;
  return `Payments of ${formatMoney(paidIn(f))} made in ${label} by ${by} (${count}) are approved.`;
}

/** The largest heads, and the rest in one line, so that they still add up. */
export function largest(heads: HeadAmount[], most: number): HeadAmount[] {
  if (heads.length <= most) return heads;
  const rest = heads.slice(most - 1);
  return [...heads.slice(0, most - 1), { name: `Other (${rest.length} heads)`, amount: sumOf(rest, (h) => h.amount) }];
}

/** Two lists side by side, each with its total below. */
function sideBySide(left: HeadAmount[], right: HeadAmount[]): ExcelCell[][] {
  const cells = (h: HeadAmount | undefined): ExcelCell[] => (h ? [h.name, h.amount] : ["", null]);
  return Array.from({ length: Math.max(left.length, right.length) }, (_, i) => [...cells(left[i]), ...cells(right[i])]);
}

const some = (name: string, amount: number): HeadAmount[] => (Math.abs(amount) > 0.004 ? [{ name, amount }] : []);

/** Whether the bank and the books agree once the cheques on the way are allowed for. */
function bankWords(name: string, r: Reconciliation): string {
  const onTheWay = [
    ...some("paid by us and not drawn yet", r.unpresentedTotal),
    ...some("deposited and not credited yet", r.uncreditedTotal),
    ...some("entered in our books later", r.enteredLaterTotal),
  ].map((x) => `${formatMoney(x.amount)} ${x.name}`);
  const difference = Math.abs(r.difference || 0);
  return `${name}: ${difference < 0.005 ? "the bank and our books agree" : `a difference of ${formatMoney(difference)} isn't explained yet`}${onTheWay.length ? `, allowing for ${onTheWay.join(", ")}` : ""}.`;
}

function moneyTable({ money, running }: MonthFigures): PaperLine {
  const amounts = (m: Pick<MonthFigures["money"][number], "opening" | "received" | "paid" | "closing">) => [m.opening, m.received, m.paid, m.closing];
  const total = (of: "opening" | "received" | "paid" | "closing") => sumOf(money, (m) => m[of]);
  const notes = money.flatMap((m) => (m.bank && m.bank.statementBalance !== null ? [bankWords(m.name, m.bank)] : []));
  return {
    kind: "table",
    table: {
      sheet: "Money",
      title: [],
      columns: [
        { header: "Money of the society", width: 24 },
        ...["Opening", "Received", "Paid", "Closing"].map((name) => ({ header: `${name} (₹)`, width: 17, money: true })),
        ...(running ? [] : [{ header: "As per the bank (₹)", width: 17, money: true }]),
      ],
      rows: money.map((m) => [m.name, ...amounts(m), ...(running ? [] : [m.bank ? m.bank.statementBalance : "—"])]),
      footer: [["Together", ...amounts({ opening: total("opening"), received: total("received"), paid: total("paid"), closing: total("closing") }), ...(running ? [] : ["—"])]],
      ...(notes.length ? { notes } : {}),
    },
  };
}

function headsTable(f: MonthFigures, most: number): PaperLine {
  const left = [...largest(f.received, most), ...some("Moved between cash and bank", f.movedIn)];
  const right = [...largest(f.paid, most), ...some("Moved between cash and bank", f.movedOut), ...some("Receipts taken back (cheque returned)", f.takenBack)];
  return {
    kind: "table",
    table: {
      sheet: "Received and paid",
      title: [],
      columns: [
        { header: "Received", width: 34 },
        { header: "₹", width: 16, money: true },
        { header: "Paid", width: 34 },
        { header: "₹", width: 16, money: true },
      ],
      rows: sideBySide(left, right),
      footer: [["Total received", sumOf(left, (h) => h.amount), "Total paid", sumOf(right, (h) => h.amount)]],
    },
  };
}

function membersTable(f: MonthFigures, m: NonNullable<MonthFigures["members"]>): PaperLine {
  const day = formatDate(f.end);
  const left: HeadAmount[] = [
    { name: `Billed in ${f.label}`, amount: m.billed },
    { name: `Collected in ${f.label}`, amount: m.collected },
    ...some(`Paid in advance (${many(m.inAdvance, "member")})`, m.advances),
    ...some("Bills for months still to come, not owed yet", m.later),
    ...some("Interest in what is still owed", m.interest),
  ];
  return {
    kind: "table",
    table: {
      sheet: "Members' dues",
      title: [],
      columns: [
        { header: "Members' dues", width: 42 },
        { header: "₹", width: 15, money: true },
        { header: "Owed, by age", width: 28 },
        { header: "₹", width: 15, money: true },
      ],
      rows: sideBySide(left, m.ages),
      footer: [[`Still owed on ${day} (${many(m.owing, "member")})`, m.owed, "Together", m.owed]],
      ...(m.most.length ? { notes: [`Owe the most: ${m.most.map((h) => `${h.name} – ${formatMoney(h.amount)}`).join("; ")}.`] } : {}),
    },
  };
}

function paymentsTable(f: MonthFigures): PaperLine {
  // Entries from before "Paid to" could be typed have the name in their notes.
  const payees = f.payments.some((p) => p.to);
  return {
    kind: "table",
    table: {
      sheet: "Payments",
      title: [],
      columns: [
        { header: "Voucher", width: 11 },
        { header: "Date", width: 13, nowrap: true },
        ...(payees ? [{ header: "Paid to", width: 26 }] : []),
        { header: "For", width: payees ? 36 : 62 },
        { header: "By", width: 17, nowrap: true },
        { header: "₹", width: 15, money: true },
      ],
      rows: f.payments.map((p) => [p.number, formatDate(p.date), ...(payees ? [p.to] : []), p.what, p.how, p.amount]),
      footer: [["Total", "", ...(payees ? [""] : []), many(f.payments.length, "payment"), "", paidIn(f)]],
      ...(f.cancelled.length ? { notes: [`Cancelled, not paid: ${f.cancelled.length === 1 ? "voucher" : "vouchers"} no. ${f.cancelled.join(", ")}.`] } : {}),
    },
  };
}

/** The first few by name, the rest by number, so that the line stays short. */
function inOneLine(list: HeadAmount[], most = 4): string {
  const rest = list.slice(most);
  return [...list.slice(0, most).map((h) => `${h.name} ${formatMoney(h.amount)}`), ...(rest.length ? [`${rest.length} more, ${formatMoney(sumOf(rest, (h) => h.amount))}`] : [])].join("; ");
}

function toKnow(f: MonthFigures): Array<[string, string]> {
  const { budget, deposits, unpaid } = f;
  return [
    ...(budget
      ? [
          [
            "Budget used so far",
            `${formatMoney(budget.spent)} of ${formatMoney(budget.total)} (${Math.round((budget.spent / budget.total) * 100)}%), with ${budget.gone} of 12 months gone${
              budget.ahead.length ? `\nMore than their share of the year: ${budget.ahead.map((h) => `${h.name} ${h.percent}%`).join(", ")}` : ""
            }${budget.unplanned.length ? `\nNot in the budget: ${inOneLine(budget.unplanned, 3)}` : ""}`,
          ] as [string, string],
        ]
      : []),
    ...(deposits
      ? [
          [
            `Deposits maturing in ${DAYS_AHEAD} days`,
            deposits
              .map((d) => `${[d.bank, d.number && `receipt no. ${d.number}`].filter(Boolean).join(", ")}: ${formatMoney(d.principal)} on ${formatDate(d.maturityDate)}${d.maturityDate <= f.end ? " – renew or close it" : ""}`)
              .join("\n") || "None",
          ] as [string, string],
        ]
      : []),
    ...(unpaid.length ? [["Still to be paid, as per the books", inOneLine(unpaid)] as [string, string]] : []),
    [unpaid.length ? "Other bills not paid yet" : "Bills not paid yet", ""],
  ];
}

const SIGN: PaperLine = { kind: "sign", places: ["Treasurer", "Secretary", "Chairman"] };

/** An A4 page less its margins, in mm, with a little to spare. */
const PAGE = 270;

const wrapped = (text: string, letters: number) => Math.max(1, Math.ceil(text.length / letters));
const total = <T>(list: T[], of: (item: T) => number) => list.reduce((sum, item) => sum + of(item), 0);

/** About how tall a part prints, with the space above it: tables are close-set on this page. */
function height(part: PaperLine): number {
  switch (part.kind) {
    case "table": {
      const { columns, rows, footer = [], notes = [] } = part.table;
      const lines = [columns.map((c) => c.header), ...rows, ...footer];
      const text = (cell: ExcelCell) => (typeof cell === "number" ? formatAmount(cell) : cell || "");
      const longest = columns.map((_, i) => Math.max(...lines.map((cells) => text(cells[i]).length)));
      // Columns are as wide as their longest text while that fits; a long note below them makes them share.
      const oneLine = !notes.length && total(longest, (n) => n) <= 95;
      const width = total(columns, (c) => c.width || 0);
      const letters = (i: number) => (oneLine ? longest[i] || 1 : (105 * (columns[i].width || 0)) / width);
      return 3.2 + total(lines, (cells) => 1 + 4.9 * Math.max(...cells.map((cell, i) => (typeof cell === "string" ? wrapped(cell, letters(i)) : 1)))) + total(notes, (note) => 1 + 4.7 * wrapped(note, 128));
    }
    case "facts":
      return 3.2 + total(part.rows, ([label, value]) => 1 + 5.6 * Math.max(wrapped(label, 36), total(value.split("\n"), (line) => wrapped(line, 65))));
    case "sign":
      return 26;
    default:
      return 3.2 + 5.6 * (part.kind === "text" ? wrapped(part.text, 80) : 1);
  }
}

/**
 * The report on one page. Where that is full, smaller heads go into "Other"
 * first; then the payments move to a page of their own, signed as well.
 */
export function monthReport(f: MonthFigures): Paper[] {
  const subtitle = `${f.label}${f.running ? `, up to ${formatDate(f.end)}` : ""} · FY ${f.yearLabel}`;
  const listed = f.payments.length > 0;
  const page = (heads: number, payments: boolean): PaperLine[] => [
    moneyTable(f),
    headsTable(f, heads),
    ...(f.members ? [membersTable(f, f.members)] : []),
    ...(payments ? [paymentsTable(f)] : []),
    { kind: "text", bold: true, text: listed ? `For the minutes: “${approval(f)}”${payments ? "" : " The list is on the next page."}` : approval(f) },
    { kind: "facts", rows: toKnow(f) },
    SIGN,
  ];
  const letterhead = 15 + 5.5 * wrapped(f.society.name, 48) + 3.8 * f.society.address.split("\n").length;
  const fits = (lines: PaperLine[]) => letterhead + total(lines, height) <= PAGE;
  const most = [6, 5, 4, 3];
  const whole = listed ? most.map((heads) => page(heads, true)).find(fits) : undefined;
  const short = most.map((heads) => page(heads, false));
  return [
    { society: f.society, title: "Month's report", subtitle, lines: whole || short.find(fits) || short[short.length - 1] },
    ...(listed && !whole ? [{ society: f.society, title: "Payments to approve", subtitle, lines: [paymentsTable(f), SIGN] }] : []),
  ];
}
