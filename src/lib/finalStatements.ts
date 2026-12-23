/**
 * The three year-end statements, set out the way a housing society's auditor
 * does: two sides next to each other, with last year's figures.
 *
 *   Receipt & Payment A/c     money received and paid, between the opening
 *                             and the closing cash and bank balances
 *   Income & Expenditure A/c  "To" and "By" lines; the excess of one side
 *                             makes both come to the same total
 *   Balance Sheet             with an inner column for amounts that add up
 *                             to one figure (opening, add, less)
 *
 * No figure is worked out anew here: they are those of accounts.ts and
 * reports.ts. Only their order and layout is decided, once, for the screen,
 * the print, Word and Excel.
 */
import {
  type AccountInfo,
  type AccountsResult,
  type AccountsTransaction,
  type ChartConfig,
  headAccount,
  headKey,
  isDebitNature,
} from "@/lib/accounts";
import {
  type BankYear,
  bankAccountsOf,
  bankBalances,
  bankIdOf,
  bankLedger,
  bankOpenings,
  bankTotal,
} from "@/lib/banks";
import { formatDate } from "@/lib/dateFormat";
import { formatMoneyShort } from "@/lib/format";
import {
  DEFAULT_PAID_VIA,
  type DemandHead,
  INTEREST_HEAD_NAME,
  type MemberStatement,
  countedIncomeHeads,
  getFinancialYearRange,
} from "@/lib/memberDues";
import { type HeadTotal, buildReceiptsPayments } from "@/lib/reports";
import type { ExcelCell, ExcelTable } from "@/lib/tableExcel";
import { expenseTypeOptions, incomeTypeOptions } from "@/lib/transactionHeads";

export interface StatementRow {
  label: string;
  /** Underlined: the title of a group, or an item that stands on its own. */
  heading?: boolean;
  /** Belongs to the line above it. */
  indent?: boolean;
  /** Last year's figure. */
  previous?: number;
  /** Balance sheet: one of the amounts that add up to `amount`. */
  inner?: number;
  amount?: number;
  /** The account whose ledger has the entries behind the line. */
  account?: string;
}

export interface StatementSide {
  title: string;
  rows: StatementRow[];
  total: number;
  /** Missing when last year's figures aren't known. */
  previousTotal?: number;
}

export type StatementId = "rp" | "ie" | "bs";

export interface Statement {
  id: StatementId;
  name: string;
  /** Name with the period, as printed on top. */
  title: string;
  /** Heading of the amounts, and of last year's (none: no such column). */
  current: string;
  previous?: string;
  /** Has the inner column. */
  inner?: boolean;
  left: StatementSide;
  right: StatementSide;
}

/**
 * Last year's income and expenditure, typed in when that year isn't kept in
 * the app (financialYears/{id}/lastYearFigures): headKey(kind, head) → amount.
 */
export type LastYearFigures = Record<string, number>;

export interface StatementsInput {
  accounts: AccountsResult;
  /** Last year's accounts, when that year is in the app. */
  previous?: { label: string; accounts: AccountsResult } | null;
  year: BankYear & { year: string; cashOpeningBalance?: number; lastYearFigures?: LastYearFigures | null };
  /** The year's entries that count (cancelled receipts left out). */
  transactions: AccountsTransaction[];
  statements: Map<string, MemberStatement>;
  demands: DemandHead[];
  chart: ChartConfig;
  /** For the number of shares issued. */
  members?: Array<{
    exitDate?: number | null;
    register?: { shares?: number | null; shareValue?: number | null } | null;
  }>;
}

/** To the paisa (and never "-0"). */
const round2 = (n: number) => Math.round(n * 100) / 100 || 0;
/** Zero shows as an empty cell. */
const orBlank = (n: number) => (Math.abs(n) > 0.004 ? round2(n) : undefined);
const sum = (rows: StatementRow[], key: "amount" | "previous") =>
  round2(rows.reduce((total, r) => total + (r[key] || 0), 0));

// ---- order of the heads ------------------------------------------------------

const DEPRECIATION = "exp:Depreciation";
const TRANSFER = "Transfer to ";
const positions = (options: Array<{ value: string }>) =>
  new Map(options.map((o, i) => [o.value.toLowerCase(), i + 1]));
const INCOME_ORDER = positions(incomeTypeOptions);
const EXPENSE_ORDER = positions(expenseTypeOptions);

/** Accounts that members are charged under. */
const chargedAccounts = (accounts?: AccountsResult | null) =>
  new Set((accounts?.postings || []).filter((p) => p.source === "charge").map((p) => p.ref));

/**
 * What members are charged comes first, then the heads in the order the
 * entry forms list them, then the society's own heads by name. Depreciation
 * and what is set aside for funds close the list.
 */
function headRank(account: string, charged: Set<string>): number {
  const name = account.slice(4);
  if (account.startsWith("inc:")) {
    if (name === INTEREST_HEAD_NAME) return 0.5;
    return charged.has(account) ? 0 : (INCOME_ORDER.get(name.trim().toLowerCase()) ?? 500);
  }
  if (name.startsWith(TRANSFER)) return 1000;
  if (account === DEPRECIATION) return 900;
  return EXPENSE_ORDER.get(name.trim().toLowerCase()) ?? 500;
}

const compareHeads = (charged: Set<string>) => (a: string, b: string) =>
  headRank(a, charged) - headRank(b, charged) || a.localeCompare(b);

// ---- receipt & payment -------------------------------------------------------

/** Entries the accounts count: a running year is shown as on today. */
export const entriesUpTo = <T extends { date: number }>(accounts: AccountsResult, entries: T[]): T[] =>
  accounts.yearOver ? entries : entries.filter((t) => t.date <= accounts.asOf);

function receiptPayment({ accounts, year, transactions, demands, chart }: StatementsInput): Statement {
  const entries = entriesUpTo(accounts, transactions);
  const openings = bankOpenings(year);
  const closings = bankBalances(entries, openings);
  const all = bankAccountsOf(chart, entries, openings);
  // Of several accounts, only those the year used.
  const banks = all.length > 1 ? all.filter((b) => openings[b.id] || entries.some((t) => bankIdOf(t) === b.id)) : all;
  const rp = buildReceiptsPayments(entries, { bank: bankTotal(openings), cash: year.cashOpeningBalance });
  const duesHeads = countedIncomeHeads(demands);
  const compare = compareHeads(new Set());

  const heads = (kind: "income" | "expense", list: HeadTotal[]): StatementRow[] => {
    const id = (head: string) => `${kind === "income" ? "inc" : "exp"}:${head}`;
    return [...list]
      .sort((a, b) => compare(id(a.head), id(b.head)))
      .map((h) => {
        const account = headAccount(chart, kind, h.head, duesHeads);
        return { label: h.head, amount: h.amount, account: accounts.balances.has(account) ? account : undefined };
      });
  };
  const balances = (title: string, bank: Record<string, number>, cash: number): StatementRow[] => [
    { label: title, heading: true },
    { label: "Cash in hand", indent: true, amount: cash, account: "cash" },
    ...banks.map((b) => ({ label: b.name, indent: true, amount: bank[b.id] || 0, account: bankLedger(b.id) })),
  ];
  const contra = (amount: number): StatementRow[] =>
    amount > 0.004 ? [{ label: "Contra entries not matched", amount, account: "contra" }] : [];

  const left = [
    ...balances("Opening balance", openings, rp.opening.cash),
    ...heads("income", rp.receipts),
    ...contra(rp.contraNet),
  ];
  const right = [
    ...heads("expense", rp.payments),
    ...contra(-rp.contraNet),
    ...balances("Closing balance", closings, rp.closing.cash),
  ];
  return {
    id: "rp",
    name: "Receipt & Payment A/c",
    title: `Receipt & Payment A/c ${year.year}${accounts.yearOver ? "" : ` (up to ${formatDate(accounts.asOf)})`}`,
    current: "Amount (₹)",
    left: { title: "Receipt", rows: left, total: sum(left, "amount") },
    right: { title: "Payment", rows: right, total: sum(right, "amount") },
  };
}

// ---- income & expenditure ----------------------------------------------------

interface Figures {
  income: Array<{ key: string; label: string; amount: number }>;
  expenditure: Array<{ key: string; label: string; amount: number }>;
}

/** The typed figures as statement lines. */
export function typedLastYear(figures: LastYearFigures | null | undefined): Figures {
  const out: Figures = { income: [], expenditure: [] };
  Object.entries(figures || {}).forEach(([key, value]) => {
    const [, kind, label] = decodeURIComponent(key).match(/^(income|expense):([\s\S]*)$/) || [];
    const amount = round2(Number(value) || 0);
    if (!label || !amount) return;
    if (kind === "income") out.income.push({ key: `inc:${label}`, label, amount });
    else out.expenditure.push({ key: `exp:${label}`, label, amount });
  });
  return out;
}

/** Last year's figures: from its own books when it is in the app, else as typed. */
function lastYearOf({ previous, year }: StatementsInput): Figures | null {
  const books = previous?.accounts;
  if (books && (books.income.length || books.expenditure.length)) return books;
  const typed = typedLastYear(year.lastYearFigures);
  return typed.income.length || typed.expenditure.length ? typed : null;
}

/** "2025-2026" → "2024-2025", "2025-26" → "2024-25". */
export function yearLabelBefore(label: string): string {
  const [, first, between, second] = label.match(/(\d{4})(\D+)(\d{2,4})/) || [];
  if (first) return `${Number(first) - 1}${between}${String(Number(second) - 1).padStart(second.length, "0")}`;
  const start = Number(label.match(/\d{4}/)?.[0]);
  return start ? `${start - 1}-${start}` : "Last year";
}

function incomeExpenditure(input: StatementsInput, start: number): Statement {
  const { accounts, previous, year } = input;
  const last = lastYearOf(input);
  const compare = compareHeads(new Set([...chargedAccounts(accounts), ...chargedAccounts(previous?.accounts)]));

  const linesOf = (side: "income" | "expenditure", word: "To" | "By"): StatementRow[] => {
    const now = new Map(accounts[side].map((l) => [l.key, l]));
    const before = new Map((last?.[side] || []).map((l) => [l.key, l]));
    const row = (key: string, strip = ""): StatementRow => ({
      label: `${word} ${(now.get(key) || before.get(key))?.label.slice(strip.length)}`,
      previous: before.get(key)?.amount,
      amount: now.get(key)?.amount,
      account: now.has(key) ? key : undefined,
    });
    const keys = Array.from(new Set([...now.keys(), ...before.keys()])).sort(compare);
    const setAside = keys.filter((k) => k.startsWith(`exp:${TRANSFER}`));
    return [
      ...keys.filter((k) => !setAside.includes(k)).map((k) => row(k)),
      ...(setAside.length ? [{ label: "To Provision", heading: true }] : []),
      ...setAside.map((k) => row(k, TRANSFER)),
    ];
  };

  const excess = accounts.surplus;
  const total = (list: Array<{ amount: number }>) => list.reduce((s, l) => s + l.amount, 0);
  const excessBefore = last ? round2(total(last.income) - total(last.expenditure)) : 0;
  const excessRow = (label: string, amount: number, before: number): StatementRow[] =>
    amount > 0.004 || before > 0.004
      ? [{ label, previous: orBlank(Math.max(before, 0)), amount: orBlank(Math.max(amount, 0)) }]
      : [];
  const left = [
    ...linesOf("expenditure", "To"),
    ...excessRow("To Excess of income over expenditure", excess, excessBefore),
  ];
  const right = [
    ...linesOf("income", "By"),
    ...excessRow("By Excess of expenditure over income", -excess, -excessBefore),
  ];
  const side = (title: string, rows: StatementRow[]): StatementSide => ({
    title,
    rows,
    total: sum(rows, "amount"),
    previousTotal: last ? sum(rows, "previous") : undefined,
  });
  return {
    id: "ie",
    name: "Income & Expenditure A/c",
    title: `Income & Expenditure A/c from ${formatDate(start)} to ${formatDate(accounts.asOf)}`,
    current: year.year,
    previous: previous?.label || yearLabelBefore(year.year),
    left: side("Expenditure", left),
    right: side("Income", right),
  };
}

// ---- balance sheet -----------------------------------------------------------

interface Item {
  label: string;
  account?: string;
  previous: number;
  amount: number;
  /** What changed the balance during the year. */
  steps: Array<{ label: string; amount: number }>;
}

/** An item by itself, with its workings: opening, add, less. */
function ownRows(item: Item): StatementRow[] {
  const row: StatementRow = { label: item.label, heading: true, previous: orBlank(item.previous), account: item.account };
  const { steps } = item;
  if (!steps.length || (steps.length === 1 && !item.previous)) return [{ ...row, amount: item.amount }];
  return [
    { ...row, inner: orBlank(item.previous) },
    ...steps.map((s, i) => ({
      label: s.label,
      indent: true,
      inner: s.amount,
      amount: i === steps.length - 1 ? item.amount : undefined,
    })),
  ];
}

/** Items under one heading, added up to one figure. */
function groupRows(title: string, items: Item[]): StatementRow[] {
  if (!items.length) return [];
  const total = round2(items.reduce((s, i) => s + i.amount, 0));
  return [
    { label: title, heading: true },
    ...items.map((item, i) => ({
      label: item.label,
      indent: true,
      previous: orBlank(item.previous),
      inner: items.length > 1 ? item.amount : undefined,
      amount: i === items.length - 1 ? total : undefined,
      account: item.account,
    })),
  ];
}

/** "100 shares of ₹50 each", when the share register agrees with the share capital. */
function sharesIssued(members: StatementsInput["members"], capital: number, asOf: number): string {
  let shares = 0;
  let value = 0;
  const faces = new Set<number>();
  (members || []).forEach((m) => {
    const held = Number(m.register?.shares) || 0;
    if (!held || (m.exitDate && m.exitDate <= asOf)) return;
    const worth = Number(m.register?.shareValue) || 0;
    shares += held;
    value += worth;
    faces.add(round2(worth / held));
  });
  if (!shares || faces.size !== 1 || Math.abs(value - capital) > 0.004) return "";
  return `${shares} shares of ${formatMoneyShort([...faces][0])} each`;
}

function balanceSheet({ accounts, statements, members }: StatementsInput, start: number): Statement {
  const itemOf = (id: string): Item => {
    const r = accounts.balances.get(id);
    const type = r?.info.type || "asset";
    const sign = isDebitNature(type) ? 1 : -1;
    let added = 0;
    let depreciation = 0;
    let less = 0;
    accounts.postings.forEach((p) => {
      const change = sign * p.lines.reduce((s, l) => (l.account === id ? s + l.amount : s), 0);
      if (change > 0) added += change;
      else if (p.lines.some((l) => l.account === DEPRECIATION && l.amount > 0)) depreciation -= change;
      else less -= change;
    });
    return {
      label: r?.info.name || id,
      account: id,
      previous: round2(sign * (r?.opening || 0)),
      amount: round2(sign * (r?.closing || 0)),
      steps: [
        { label: "Add: Current year", amount: round2(added) },
        { label: "Less: Depreciation", amount: round2(depreciation) },
        { label: type === "fund" ? "Less: Used" : "Less: Current year", amount: round2(less) },
      ].filter((s) => s.amount > 0.004),
    };
  };
  // Members are shown as dues and advances, the general fund with its workings.
  const listed = [...accounts.assets, ...accounts.liabilities].filter((l) => l.account && l.account !== "members");
  const group = (name: string) => listed.filter((l) => l.group === name).map((l) => itemOf(l.account as string));

  let openingDues = 0;
  let openingAdvances = 0;
  statements.forEach((st) => {
    const opening = Number(st.openingDue) || 0;
    if (opening > 0) openingDues += opening;
    else openingAdvances -= opening;
  });
  const { dues, advances, unlinked } = accounts.members;
  const membersItem = (label: string, previous: number, amount: number): Item[] =>
    previous > 0.004 || amount > 0.004
      ? [{ label, account: "members", previous: round2(previous), amount: round2(amount), steps: [] }]
      : [];

  // Accumulated surplus (+) or deficit (−): a deficit is an asset-side item.
  const before = accounts.openingGeneralFund;
  const result = accounts.surplus;
  const moved = -(accounts.balances.get("generalFund")?.closing || 0);
  const now = round2(before + result + moved);
  const generalFund = (side: 1 | -1): StatementRow[] => {
    const was = round2(side * before);
    const is = round2(side * now);
    if (was <= 0.004 && is <= 0.004) return [];
    const title: StatementRow = { label: "Income & Expenditure A/c", heading: true };
    if (is <= 0.004) return [title, { label: "As per last balance sheet", indent: true, previous: was }];
    const parts = [
      { label: "As per last balance sheet", amount: was },
      { label: `Current year ${result >= 0 ? "surplus" : "deficit"}`, amount: round2(side * result) },
      { label: "Adjustments", amount: round2(side * moved) },
    ].filter((p) => Math.abs(p.amount) > 0.004);
    // Start from an amount that is on this side, then add or take off the rest.
    parts.sort((a, b) => Number(b.amount > 0) - Number(a.amount > 0));
    return [
      title,
      ...parts.map((p, i) => ({
        label: i === 0 ? p.label : `${p.amount > 0 ? "Add" : "Less"}: ${p.label}`,
        indent: true,
        previous: p.label === "As per last balance sheet" ? orBlank(Math.max(was, 0)) : undefined,
        inner: parts.length > 1 ? Math.abs(p.amount) : undefined,
        amount: i === parts.length - 1 ? is : undefined,
      })),
    ];
  };

  const shares = sharesIssued(members, -(accounts.balances.get("shareCapital")?.closing || 0), accounts.asOf);
  const left = [
    ...group("Capital").flatMap(ownRows),
    ...(shares ? [{ label: shares, indent: true }] : []),
    ...group("Funds").flatMap(ownRows),
    ...group("Other liabilities").flatMap(ownRows),
    ...group("Deposits received").flatMap(ownRows),
    ...groupRows("Current liabilities & provision", [
      ...group("Current liabilities"),
      ...membersItem("Advances from members", openingAdvances, advances),
      ...membersItem("Receipts not linked to a member", 0, -unlinked),
    ]),
    ...generalFund(1),
  ];
  const right = [
    ...groupRows(
      "Cash & bank balance",
      group("Cash and bank").sort((a, b) => Number(b.account === "cash") - Number(a.account === "cash")),
    ),
    ...group("Fixed assets").flatMap(ownRows),
    ...group("Other assets").flatMap(ownRows),
    ...group("Investments").flatMap(ownRows),
    ...groupRows("Deposits & advances", group("Deposits and advances")),
    ...groupRows("Current assets", [
      ...membersItem("Members' dues", openingDues, dues),
      ...membersItem("Member debits not linked to a member", 0, unlinked),
      ...group("Current assets"),
    ]),
    ...group("Suspense").flatMap(ownRows),
    ...generalFund(-1),
  ];
  const side = (title: string, rows: StatementRow[]): StatementSide => ({
    title,
    rows,
    total: sum(rows, "amount"),
    previousTotal: sum(rows, "previous"),
  });
  return {
    id: "bs",
    name: "Balance Sheet",
    title: `Balance Sheet as on ${new Date(accounts.asOf).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}`,
    current: formatDate(accounts.asOf),
    previous: formatDate(start - 1),
    inner: true,
    left: side("Liabilities", left),
    right: side("Assets", right),
  };
}

/** The three statements of a year. */
export function buildFinalStatements(input: StatementsInput): Record<StatementId, Statement> {
  const start = getFinancialYearRange(input.year.year)?.start ?? input.accounts.asOf;
  return {
    rp: receiptPayment(input),
    ie: incomeExpenditure(input, start),
    bs: balanceSheet(input, start),
  };
}

/** Both sides row by row, as they stand next to each other. */
export const pairedRows = (s: Statement): Array<[StatementRow | undefined, StatementRow | undefined]> =>
  Array.from({ length: Math.max(s.left.rows.length, s.right.rows.length) }, (_, i) => [s.left.rows[i], s.right.rows[i]]);

export const SIGNATORIES = ["Chairman", "Secretary", "Treasurer"];

/** A statement for Word and Excel, laid out as on the screen. */
export function statementTable(s: Statement, society: string): ExcelTable {
  const sides = [s.left, s.right];
  const cells = (r?: StatementRow): ExcelCell[] => [
    ...(s.previous ? [r?.previous ?? null] : []),
    r ? `${r.indent ? "   " : ""}${r.label}` : "",
    ...(s.inner ? [r?.inner ?? null] : []),
    r?.amount ?? null,
  ];
  return {
    sheet: s.name.replace(" A/c", ""),
    title: [society, s.title],
    landscape: !!s.previous,
    columns: sides.flatMap((side) => [
      ...(s.previous ? [{ header: s.previous, money: true, width: 14 }] : []),
      { header: side.title, width: 34 },
      ...(s.inner ? [{ header: "", money: true, width: 14 }] : []),
      { header: s.current, money: true, width: 14 },
    ]),
    rows: pairedRows(s).map(([l, r]) => [...cells(l), ...cells(r)]),
    footer: [sides.flatMap((side) => cells({ label: "Total", previous: side.previousTotal, amount: side.total }))],
    notes: [`For ${society}`, "", SIGNATORIES.join(" ".repeat(24))],
  };
}

// ---- last year's figures -----------------------------------------------------

/** Heads last year's figures can be typed for, in the order of the statement. */
export interface LastYearHeads {
  expenditure: string[];
  income: string[];
  /** The income head for what members paid: the main charge of the society. */
  dues: string;
}

export function lastYearHeads({ accounts, year, demands, chart }: StatementsInput): LastYearHeads {
  const duesHeads = countedIncomeHeads(demands);
  const typed = typedLastYear(year.lastYearFigures);
  const charges = demands.map((h) => headAccount(chart, "demand", h.name, duesHeads)).filter((id) => id.startsWith("inc:"));
  if (!charges.length) charges.push(`inc:${DEFAULT_PAID_VIA}`);
  const list = (ids: string[], prefix: string) =>
    Array.from(new Set(ids.filter((id) => id.startsWith(prefix))))
      .sort(compareHeads(new Set([...chargedAccounts(accounts), ...charges])))
      .map((id) => id.slice(prefix.length));
  return {
    expenditure: list(
      [
        ...accounts.expenditure.map((l) => l.key),
        ...typed.expenditure.map((l) => l.key),
        ...expenseTypeOptions.map((o) => headAccount(chart, "expense", o.value, duesHeads)),
        DEPRECIATION,
        ...Object.values(chart.funds || {}).map((f) => `exp:${TRANSFER}${f.name}`),
      ],
      "exp:",
    ),
    income: list(
      [
        ...accounts.income.map((l) => l.key),
        ...typed.income.map((l) => l.key),
        ...charges,
        ...incomeTypeOptions.map((o) => headAccount(chart, "income", o.value, duesHeads)),
      ],
      "inc:",
    ),
    dues: charges[0].slice(4),
  };
}

/** What to save for the typed amounts (empty and zero ones are left out). */
export function lastYearFigures(expenditure: Record<string, number>, income: Record<string, number>): LastYearFigures | null {
  const out: LastYearFigures = {};
  const add = (kind: "expense" | "income", figures: Record<string, number>) =>
    Object.entries(figures).forEach(([name, amount]) => {
      const value = round2(Number(amount) || 0);
      if (name.trim() && value) out[headKey(kind, name.trim())] = value;
    });
  add("expense", expenditure);
  add("income", income);
  return Object.keys(out).length ? out : null;
}

// ---- ledgers -----------------------------------------------------------------

const LEDGER_ORDER = [
  "Income",
  "Expenditure",
  "Capital",
  "Funds",
  "Other liabilities",
  "Deposits received",
  "Current liabilities",
  "Fixed assets",
  "Other assets",
  "Investments",
  "Deposits and advances",
  "Current assets",
  "Members",
  "Suspense",
  "Cash and bank",
];

/** Every account with a balance or an entry, in the order of the statements. */
export function accountsToPrint(accounts: AccountsResult): AccountInfo[] {
  const compare = compareHeads(chargedAccounts(accounts));
  const place = new Map([...accounts.liabilities, ...accounts.assets].map((l, i) => [l.account, i]));
  return Array.from(accounts.balances.values())
    .filter((r) => r.opening || r.debit || r.credit)
    .map((r) => r.info)
    .sort(
      (a, b) =>
        LEDGER_ORDER.indexOf(a.group) - LEDGER_ORDER.indexOf(b.group) ||
        (a.type === "income" || a.type === "expense"
          ? compare(a.id, b.id)
          : (place.get(a.id) ?? 999) - (place.get(b.id) ?? 999) || a.name.localeCompare(b.name)),
    );
}
