/**
 * The three year-end statements, set out the way a housing society's auditor
 * does: two sides next to each other, with last year's figures.
 *
 *   Receipt & Payment A/c     money received and paid, between the opening
 *                             and the closing cash and bank balances
 *   Income & Expenditure A/c  "To" and "By" lines; the excess of one side
 *                             makes both come to the same total. What
 *                             members paid is set right for their dues
 *                             of last year and this (membersContribution.ts)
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
  type FixedDeposit,
  MEMBERS_DUES_GROUP,
  WRITTEN_BACK,
  accountInfo,
  canBeInterest,
  depositLabel,
  depositsInBooks,
  duesHeadsOf,
  hasBooks,
  headAccount,
  headKey,
  isDebitNature,
  printsAsLocked,
} from "@/lib/accounts";
import { DEPRECIATION, type RatesOfYear, assetRegister, movementOf, rateCharged } from "@/lib/assets";
import { type AuditorDetails, auditorLines } from "@/lib/auditor";
import {
  type BankYear,
  bankAccountsOf,
  bankBalances,
  bankIdOf,
  bankLedger,
  bankOpenings,
  bankTotal,
} from "@/lib/banks";
import { BAD_DEBTS, isBadDebts } from "@/lib/badDebts";
import { formatDate } from "@/lib/dateFormat";
import { formatMoneyShort, yearLabelBefore } from "@/lib/format";
import {
  DEFAULT_PAID_VIA,
  type DemandHead,
  INTEREST_HEAD_NAME,
  type MemberStatement,
  getFinancialYearRange,
} from "@/lib/memberDues";
import { type WorkingLine, contributionLines, duesByKind, duesInOneAmount, earlierDues, membersContribution, signedLine } from "@/lib/membersContribution";
import { isDuesInOneAmount } from "@/lib/previousDues";
import { sharesHeld } from "@/lib/registers";
import { type HeadTotal, buildReceiptsPayments } from "@/lib/reports";
import type { SocietyProfile } from "@/lib/society";
import type { ExcelCell, ExcelTable } from "@/lib/tableExcel";
import { PREVIOUS_DUES_HEAD, expenseTypeOptions, incomeTypeOptions } from "@/lib/transactionHeads";

export interface StatementRow {
  label: string;
  /** Underlined: the title of a group, or an item that stands on its own. */
  heading?: boolean;
  /** Belongs to the line above it. */
  indent?: boolean;
  /** Last year's figure. */
  previous?: number;
  /** One of the amounts that add up to `amount`. */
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
  /** Depreciation rates of the year (ratesOf in assets.ts); the assets' own when left out. */
  rates?: RatesOfYear;
  /** For the number of shares issued. */
  members?: Array<{
    joinDate?: number | null;
    exitDate?: number | null;
    register?: { shares?: number | null; shareValue?: number | null } | null;
  }>;
  /** The register of fixed deposits: listed in the balance sheet when it agrees with the books. */
  fds?: FixedDeposit[];
}

/** To the paisa (and never "-0"). */
const round2 = (n: number) => Math.round(n * 100) / 100 || 0;
/** Zero shows as an empty cell. */
const orBlank = (n: number) => (Math.abs(n) > 0.004 ? round2(n) : undefined);
const sum = (rows: StatementRow[], key: "amount" | "previous") =>
  round2(rows.reduce((total, r) => total + (r[key] || 0), 0));

// ---- order of the heads ------------------------------------------------------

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
 * entry forms list them, then the society's own heads by name. Bad debts,
 * depreciation and what is set aside for funds close the list.
 */
function headRank(account: string, charged: Set<string>): number {
  const name = account.slice(4);
  if (account.startsWith("inc:")) {
    if (name === INTEREST_HEAD_NAME) return 0.5;
    return charged.has(account) ? 0 : (INCOME_ORDER.get(name.trim().toLowerCase()) ?? 500);
  }
  if (name.startsWith(TRANSFER)) return 1000;
  if (account === DEPRECIATION) return 900;
  if (isBadDebts(name)) return 850;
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
  const duesHeads = duesHeadsOf(demands, chart);
  const compare = compareHeads(new Set());

  const heads = (kind: "income" | "expense", list: HeadTotal[]): StatementRow[] => {
    const id = (head: string) => `${kind === "income" ? "inc" : "exp"}:${head}`;
    return [...list]
      .sort((a, b) => compare(id(a.head), id(b.head)))
      .map((h) => {
        const own = headAccount(chart, kind, h.head, duesHeads);
        // Last year's dues: with the members, when the year's income has nothing of them.
        const account = h.head === PREVIOUS_DUES_HEAD && !accounts.balances.has(own) ? "members" : own;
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

/**
 * Last year's figures. As typed from its printed account when they were:
 * that is the audited account, and the year may be only partly entered
 * here. Otherwise from its own books, when it is kept in the app.
 */
function lastYearOf({ previous, year }: Pick<StatementsInput, "previous" | "year">): Figures | null {
  const typed = typedLastYear(year.lastYearFigures);
  if (typed.income.length || typed.expenditure.length) return typed;
  return hasBooks(previous?.accounts) ? previous.accounts : null;
}

const lastYearSide = (input: Pick<StatementsInput, "previous" | "year">, side: "income" | "expenditure"): Array<{ label: string; amount: number }> => {
  const compare = compareHeads(new Set());
  return [...(lastYearOf(input)?.[side] || [])].sort((a, b) => compare(a.key, b.key)).map(({ label, amount }) => ({ label, amount }));
};

/** Last year's expenditure in the order of the statement, for the form of this year's provisions (provisions.ts). */
export const lastYearExpenditure = (input: Pick<StatementsInput, "previous" | "year">) => lastYearSide(input, "expenditure");
/** Last year's income in the order of the statement, for the names of "Add income" (ownHeads.ts). */
export const lastYearIncome = (input: Pick<StatementsInput, "previous" | "year">) => lastYearSide(input, "income");

const loose = (key: string) => key.trim().replace(/\s+/g, " ").toLowerCase();

function incomeExpenditure(input: StatementsInput, start: number): Statement {
  const { accounts, previous, year } = input;
  const last = lastYearOf(input);
  const compare = compareHeads(new Set([...chargedAccounts(accounts), ...chargedAccounts(previous?.accounts)]));

  const linesOf = (side: "income" | "expenditure", word: "To" | "By"): StatementRow[] => {
    const now = new Map(accounts[side].map((l) => [l.key, l]));
    // A name typed in other capitals than this year's is the same line.
    const spelling = new Map([...now.keys()].map((key) => [loose(key), key]));
    const before = new Map<string, { label: string; amount: number }>();
    (last?.[side] || []).forEach((l) => {
      const key = now.has(l.key) ? l.key : (spelling.get(loose(l.key)) ?? l.key);
      before.set(key, { label: l.label, amount: round2((before.get(key)?.amount || 0) + l.amount) });
    });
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

  /**
   * What members were charged, worked out from what they paid: last year's
   * dues that came in are shown, and taken off again as last year's income.
   * Only where the two differ; otherwise the one line says it all.
   */
  const incomeLines = (): StatementRow[] => {
    const lines = linesOf("income", "By");
    const { figures, to, differs } = membersContribution(accounts, input.statements);
    const heads = lines.filter((l) => l.account && l.amount !== undefined && to.has(l.account));
    if (!differs || !heads.length) return lines;
    const names = Array.from(to.keys()).filter((id) => !id.startsWith("inc:")).map((id) => accounts.balances.get(id)?.info.name || id);
    const toFunds = Array.from(to).reduce((s, [id, amount]) => (id.startsWith("inc:") ? s : s + amount), 0);
    const working: WorkingLine[] = contributionLines(figures, formatDate(start - 1), formatDate(accounts.asOf));
    if (Math.abs(toFunds) > 0.004) working.push(signedLine(names.length > 1 ? "Charged for the funds" : `Charged for ${names[0]}`, -toFunds));
    // Something else was entered under the same head.
    const total = round2(heads.reduce((s, l) => s + (l.amount || 0), 0));
    const rest = round2(total - working.reduce((s, l) => s + l.amount, 0));
    if (Math.abs(rest) > 0.004) working.push(signedLine("Other entries under this head", rest));
    if (working.length < 2) return lines;
    const rows = working.map((l): StatementRow => ({ label: l.label, indent: true, inner: /^(Add|Less):/.test(l.label) ? Math.abs(l.amount) : l.amount }));
    if (heads.length === 1) {
      rows[rows.length - 1].amount = heads[0].amount;
      return lines.flatMap((l) => (l === heads[0] ? [{ ...l, heading: true, amount: undefined }, ...rows] : [l]));
    }
    // Charged under several heads: one working, then each head's own amount.
    return [
      { label: "By Members' contribution", heading: true, account: "members" },
      ...rows,
      ...heads.map((l) => ({ ...l, label: l.label.slice(3), indent: true })),
      ...lines.filter((l) => !heads.includes(l)),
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
    ...incomeLines(),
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
    inner: right.some((r) => r.inner !== undefined),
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

/** One figure says it all: nothing changed it, or it is new this year. */
const isPlain = (item: Item) => !item.steps.length || (item.steps.length === 1 && !item.previous);

/** An item by itself, with its workings: opening, add, less. */
function ownRows(item: Item, first: Partial<StatementRow> = { heading: true }): StatementRow[] {
  const row: StatementRow = { label: item.label, previous: orBlank(item.previous), account: item.account, ...first };
  if (isPlain(item)) return [{ ...row, amount: item.amount }];
  return [
    { ...row, inner: orBlank(item.previous) },
    ...item.steps.map((s, i) => ({
      label: s.label,
      indent: true,
      inner: s.amount,
      amount: i === item.steps.length - 1 ? item.amount : undefined,
    })),
  ];
}

/**
 * Items under one heading, added up to one figure. `workings`: each with
 * what the year added to it and took off (the inner column still adds up to
 * the figure).
 */
function groupRows(title: string, items: Item[], workings = false, heading: Partial<StatementRow> = {}): StatementRow[] {
  if (!items.length) return [];
  const total = round2(items.reduce((s, i) => s + i.amount, 0));
  const rows = items.flatMap((item): StatementRow[] => {
    const plain = !workings || isPlain(item);
    return [
      {
        label: item.label,
        indent: true,
        previous: orBlank(item.previous),
        inner: plain ? item.amount : orBlank(item.previous),
        account: item.account,
      },
      ...(plain ? [] : item.steps.map((s) => ({ label: s.label, indent: true, inner: s.amount }))),
    ];
  });
  // A single figure needs no inner column.
  if (rows.length === 1) rows[0].inner = undefined;
  rows[rows.length - 1].amount = total;
  return [{ label: title, heading: true, ...heading }, ...rows];
}

/** The shares the register holds, when it agrees with the share capital. A locked year has them as they were printed. */
function sharesIssued({ members, chart, accounts }: StatementsInput, capital: number): string {
  const { shares, value, face } = chart.audited ? chart.audited.shares || { shares: 0, value: 0, face: null } : sharesHeld(members || [], accounts.asOf, chart.defaults !== undefined);
  if (!shares || face == null || Math.abs(value - capital) > 0.004) return "";
  return `${shares} shares of ${formatMoneyShort(face)} each`;
}

/** What an outstanding, prepaid or accrued amount is for: the head of the adjustment that made it. */
const ACCRUAL_LABELS: Record<string, (head: string) => string> = {
  payables: (head) => (/^prov(ision)?\b/i.test(head) ? head : `${head} payable`),
  prepaid: (head) => `Prepaid ${head}`,
  accruedIncome: (head) => `${head} receivable`,
  incomeInAdvance: (head) => `${head} received in advance`,
};

function balanceSheet(input: StatementsInput, start: number): Statement {
  const { accounts, statements, chart, demands, fds, rates: yearRates } = input;
  const rates = new Map(assetRegister(accounts, chart, yearRates).map((a) => [a.account, rateCharged(a)]));
  const itemOf = (id: string): Item => {
    const r = accounts.balances.get(id);
    const m = movementOf(accounts, id);
    const back = accounts.funds.find((f) => f.account === id)?.takenBack || 0;
    return {
      label: r?.info.name || id,
      account: id,
      previous: m.opening,
      amount: m.closing,
      steps: [
        { label: "Add: Current year", amount: m.added },
        { label: `Less: Depreciation${rates.get(id) || ""}`, amount: m.depreciation },
        { label: r?.info.type !== "fund" ? "Less: Current year" : !back ? "Less: Used" : back > m.less - 0.005 ? "Less: Taken back" : "Less: Used or taken back", amount: m.less },
      ].filter((s) => s.amount > 0.004),
    };
  };

  /** An outstanding, prepaid or accrued account, by the head each amount is for. */
  const byHead = (id: string): Item[] => {
    const r = accounts.balances.get(id);
    const label = ACCRUAL_LABELS[id];
    if (!r || !label) return [itemOf(id)];
    // "F.D. Interest Received" is still to be received here.
    const name = (head: string) => label(id === "accruedIncome" && !printsAsLocked(chart) ? head.replace(/\s+received$/i, "") || head : head);
    const sign = isDebitNature(r.info.type) ? 1 : -1;
    const heads = new Map<string, { previous: number; amount: number }>();
    const add = (head: string, change: number, previous = 0) => {
      const h = heads.get(head) || { previous: 0, amount: 0 };
      heads.set(head, { previous: round2(h.previous + previous), amount: round2(h.amount + change) });
    };
    accounts.unpaid.forEach((u) => u.account === id && u.for && add(u.for, 0, u.opening));
    accounts.postings.forEach((p) => {
      const lines = p.lines.filter((l) => l.account === id);
      // Last year's bill paid, or not payable any more.
      lines.forEach((l) => l.head && add(l.head, sign * l.amount));
      const change = sign * lines.reduce((s, l) => (l.head ? s : s + l.amount), 0);
      const others = new Set(p.lines.filter((l) => l.account !== id).map((l) => l.account));
      const [head] = [...others];
      // Paid or received, or several heads at once: not for one head.
      if (!change || others.size !== 1 || !/^(inc|exp):/.test(head) || head === WRITTEN_BACK) return;
      // Last year's amount turns around on the first day.
      add(head, change, p.source === "opening-reversal" ? -change : 0);
    });
    const items: Item[] = Array.from(heads, ([head, h]) => ({
      label: name(head.slice(4)),
      account: id,
      previous: h.previous,
      amount: round2(h.previous + h.amount),
      steps: [],
    })).filter((i) => Math.abs(i.previous) > 0.004 || Math.abs(i.amount) > 0.004);
    if (!items.length) return [itemOf(id)];
    const rest = {
      previous: round2(sign * r.opening - items.reduce((s, i) => s + i.previous, 0)),
      amount: round2(sign * r.closing - items.reduce((s, i) => s + i.amount, 0)),
    };
    if (Math.abs(rest.previous) > 0.004 || Math.abs(rest.amount) > 0.004) {
      items.push({ label: `Other ${r.info.name.charAt(0).toLowerCase()}${r.info.name.slice(1)}`, account: id, ...rest, steps: [] });
    }
    return items;
  };

  // Members are shown as dues and advances, the general fund with its workings.
  const isOneAmount = (id: string) => {
    const info = accounts.balances.get(id)?.info;
    return !!info && isDuesInOneAmount(info);
  };
  const listed = [...accounts.assets, ...accounts.liabilities].filter(
    (l) => l.account && l.account !== "members" && l.account !== "openingDifference" && !isOneAmount(l.account),
  );
  const group = (name: string) =>
    listed.filter((l) => l.group === name).flatMap((l) => (ACCRUAL_LABELS[l.account as string] ? byHead : (id: string) => [itemOf(id)])(l.account as string));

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

  // What members owe. Each kind of dues on its own line with last year's figure, as auditors
  // print it; dues that aren't split up with their workings instead: last year's, what came
  // in of them, and this year's by the charge it is for.
  const membersDues = (): StatementRow[] => {
    const lump = duesInOneAmount(accounts);
    const own = earlierDues(statements.values(), accounts.yearOver);
    const [item] = membersItem("Members' dues", openingDues + lump.opening, dues + lump.left);
    if (!item) return [];
    const kinds = duesByKind(accounts, statements, demands);
    // Only when every line is an amount owed and together they are the figures of the books.
    const agrees =
      kinds.every((k) => k.opening > -0.004 && k.closing > -0.004) &&
      Math.abs(kinds.reduce((s, k) => s + k.opening, 0) - item.previous) < 0.01 &&
      Math.abs(kinds.reduce((s, k) => s + k.closing, 0) - item.amount) < 0.01;
    if (agrees && kinds.length > 1 && (!item.previous || kinds.some((k) => k.named && k.opening > 0.004))) {
      return [
        { label: item.label, heading: true, account: "members" },
        ...kinds.map((k, i) => ({
          label: k.name,
          indent: true,
          previous: orBlank(k.opening),
          inner: k.closing || i === kinds.length - 1 ? k.closing : undefined,
          amount: i === kinds.length - 1 ? item.amount : undefined,
          account: k.account,
        })),
      ];
    }
    // One amount that nothing was added to: its own ledger has the entries.
    if (lump.accounts.length === 1 && !(openingDues > 0.004) && !(dues > 0.004)) item.account = lump.accounts[0];
    if (item.previous > 0.004) {
      const thisYear = round2(item.amount - own.left - lump.left);
      const charge = (key: string) => demands.find((h) => h.id === key)?.name;
      const heads = agrees ? kinds.map((k) => ({ name: charge(k.key) || k.name, amount: round2(k.closing - k.left) })).filter((h) => h.amount > 0.004) : [];
      const named = Math.abs(heads.reduce((s, h) => s + h.amount, 0) - thisYear) < 0.01;
      item.steps = [
        { label: "Less: Received this year", amount: round2(own.received + lump.received) },
        { label: "Less: Written off", amount: own.writtenOff },
        { label: `${lump.adjusted < 0 ? "Less" : "Add"}: Adjustments`, amount: Math.abs(lump.adjusted) },
        ...(named && heads.length > 1
          ? heads.map((h) => ({ label: `Add: ${h.name}, this year`, amount: h.amount }))
          : [{ label: "Add: This year's dues", amount: thisYear }]),
      ].filter((s) => Math.abs(s.amount) > 0.004);
    }
    return ownRows(item);
  };

  // Share capital: what may be issued (no amount), then what members hold.
  const shareCapital = (): StatementRow[] => {
    const items = group("Capital");
    const issued = items.find((i) => i.account === "shareCapital");
    const others = items.filter((i) => i !== issued);
    const allowed = Number(chart.capital?.shares) || 0;
    const face = Number(chart.capital?.shareValue) || 0;
    if (!items.length && !(allowed > 0 && face > 0)) return [];
    const held = issued ? sharesIssued(input, issued.amount) : "";
    // Shares were added or returned in the year: the number belongs beside the closing amount, not the opening one.
    const heldNow = !!held && !!issued && !isPlain(issued) && !printsAsLocked(chart);
    if (issued && heldNow) {
      const last = issued.steps[issued.steps.length - 1];
      last.label = `${last.label} (now ${held})`;
    }
    return [
      { label: "Share capital", heading: true },
      ...(allowed > 0 && face > 0
        ? [{ label: `Authorised: ${allowed} shares of ${formatMoneyShort(face)} each`, indent: true }]
        : []),
      ...(issued ? ownRows({ ...issued, label: `Issued and paid up${held && !heldNow ? `: ${held}` : ""}` }, { indent: true }) : []),
      ...others.flatMap((item) => ownRows(item, { indent: true })),
    ];
  };

  // The Reserve Fund by what built it: entrance fees, transfer fees … The
  // part no head built (the share of the surplus, what was brought forward
  // as one figure) is "General"; alone, it is simply the Reserve Fund.
  const reserveFund = (): StatementRow[] => {
    const items = group("Reserve fund").map((item) => {
      const own = item.account?.startsWith("reserve:") ? item.account.slice(8) : "";
      return { ...item, label: own || (/^(statutory\s+)?reserve\s+fund\b/i.test(item.label) ? "General" : item.label) };
    });
    if (items.length === 1 && items[0].label === "General") return ownRows({ ...items[0], label: "Reserve fund" });
    return groupRows("Reserve fund", items, true);
  };

  const investments = (): StatementRow[] => {
    const items = group("Investments");
    const deposits = items.find((i) => i.account === "investments");
    return [...(deposits ? fixedDeposits(deposits) : []), ...items.filter((i) => i !== deposits).flatMap((item) => ownRows(item))];
  };
  /**
   * The register works out the interest that grew in a deposit; the books
   * have the bank's own figure, which can differ by paise. The lines add up
   * to the books: the last growing deposit takes the difference.
   */
  const inFull = (listed: ReturnType<typeof depositsInBooks>, inBooks: number): typeof listed => {
    if (!listed || printsAsLocked(chart)) return listed;
    const gap = round2(inBooks - listed.rest - listed.items.reduce((sum, i) => sum + i.amount, 0));
    if (!gap) return listed;
    const at = Math.max(listed.items.findLastIndex((i) => i.fd.payout === "cumulative"), 0);
    return { ...listed, items: listed.items.map((i, k) => (k === at ? { ...i, amount: round2(i.amount + gap) } : i)) };
  };
  /**
   * Each deposit by its receipt number and term, as auditors list them, with
   * last year's amount and this year's: Form N asks for the nature of each
   * investment. The bank and the rate are in the schedule of deposits. One
   * figure when the register comes to more than the books hold.
   */
  const fixedDeposits = (item: Item): StatementRow[] => {
    const now = inFull(depositsInBooks(fds || [], accounts.asOf, item.amount), item.amount);
    const before = inFull(depositsInBooks(fds || [], start - 1, item.previous), item.previous);
    if (!now && !(before && item.amount < 0.005)) return ownRows({ ...item, label: "Investments (fixed deposits)" });
    const was = new Map(before?.items.map((i) => [i.fd.id, i.amount]));
    const held = new Set(now?.items.map((i) => i.fd.id));
    // Those that ended in the year first: they only have last year's amount.
    const ended = (before?.items || []).filter((i) => !held.has(i.fd.id)).map((i) => ({ label: depositLabel(i.fd), previous: i.amount, amount: 0 }));
    const lines = [
      ...ended,
      ...(now?.items || []).map((i) => ({ label: depositLabel(i.fd), previous: was.get(i.fd.id) || 0, amount: i.amount })),
    ];
    const rest = { previous: before?.rest || 0, amount: now?.rest || 0 };
    const onlyInterest = (of: typeof now, day: number) => !of?.rest || canBeInterest(of.items.map((i) => i.fd), day, of.rest);
    if (rest.previous || rest.amount)
      lines.push({
        label: !printsAsLocked(chart) && onlyInterest(now, accounts.asOf) && onlyInterest(before, start - 1) ? "Interest added to these deposits" : "Other deposits and interest added",
        ...rest,
      });
    return [
      {
        label: "Investments (fixed deposits)",
        heading: true,
        // Not known by receipt.
        previous: before ? undefined : orBlank(item.previous),
        account: item.account,
      },
      ...lines.map((l, i) => ({
        label: l.label,
        indent: true,
        previous: orBlank(l.previous),
        inner: lines.length > 1 && (l.amount || (i === lines.length - 1 && item.amount)) ? l.amount : undefined,
        amount: i === lines.length - 1 ? item.amount : undefined,
      })),
    ];
  };

  // Accumulated surplus (+) or deficit (−): a deficit is an asset-side item.
  const before = accounts.openingGeneralFund;
  const result = accounts.surplus;
  // Taken out of it or added by adjustments: to a fund, or for an earlier year.
  const moved = new Map<string, number>();
  accounts.postings.forEach((p) => {
    const amount = -p.lines.reduce((s, l) => (l.account === "generalFund" ? s + l.amount : s), 0);
    if (!amount) return;
    const others = Array.from(new Set(p.lines.map((l) => l.account).filter((a) => a !== "generalFund"))).map((a) => accountInfo(a, chart));
    const all = (type: AccountInfo["type"]) => others.length > 0 && others.every((o) => o.type === type);
    const kind = all("fund")
      ? `To ${others.map((o) => (/^reserve fund\b/i.test(o.name) ? "the Reserve Fund" : o.name)).join(", ")}`
      : all("expense")
        ? "Expenses of earlier years"
        : all("income")
          ? "Income of earlier years"
          : "Adjustments";
    // A payment the general body allowed out of the surplus, an honorarium say: under its own head.
    const label = (p.source === "entry" && p.head) || kind;
    moved.set(label, round2((moved.get(label) || 0) + amount));
  });
  const now = round2(before + result + Array.from(moved.values()).reduce((s, n) => s + n, 0));
  const generalFund = (side: 1 | -1): StatementRow[] => {
    const was = round2(side * before);
    const is = round2(side * now);
    if (was <= 0.004 && is <= 0.004) return [];
    const title: StatementRow = { label: "Income & Expenditure A/c", heading: true };
    if (is <= 0.004) return [title, { label: "As per last balance sheet", indent: true, previous: was }];
    const parts = [
      { label: "As per last balance sheet", amount: was },
      { label: `Current year ${result >= 0 ? "surplus" : "deficit"}`, amount: round2(side * result) },
      ...Array.from(moved, ([label, amount]) => ({ label, amount: round2(side * amount) })),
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

  // Last year's balance sheet as typed doesn't agree: the gap, on the side that is short.
  const openingGap = (side: 1 | -1): StatementRow[] => {
    const gap = accounts.balances.get("openingDifference");
    const amount = round2(-side * (gap?.closing || 0));
    if (!gap || amount <= 0.004) return [];
    return ownRows({ label: gap.info.name, account: gap.info.id, previous: round2(-side * gap.opening), amount, steps: [] });
  };

  // In the order of the statutory form: capital, reserve and other funds,
  // deposits, current liabilities; cash and bank, investments, deposits,
  // fixed assets, what is still to come in.
  const left = [
    ...shareCapital(),
    ...reserveFund(),
    ...group("Funds").flatMap((item) => ownRows(item)),
    ...group("Other liabilities").flatMap((item) => ownRows(item)),
    ...group("Deposits received").flatMap((item) => ownRows(item)),
    ...groupRows("Outstanding liabilities & provision", [
      ...group("Current liabilities"),
      ...membersItem("Advances from members", openingAdvances, advances),
      ...membersItem("Receipts not linked to a member", 0, -unlinked),
    ]),
    ...generalFund(1),
    ...openingGap(1),
  ];
  const right = [
    ...groupRows(
      "Cash & bank balance",
      group("Cash and bank").sort((a, b) => Number(b.account === "cash") - Number(a.account === "cash")),
    ),
    ...investments(),
    ...groupRows("Deposits & advances", group("Deposits and advances")),
    ...group("Fixed assets").flatMap((item) => ownRows(item)),
    ...group("Other assets").flatMap((item) => ownRows(item)),
    ...membersDues(),
    ...groupRows("Current assets", [
      ...membersItem("Member debits not linked to a member", 0, unlinked),
      ...group("Current assets"),
    ]),
    ...group("Suspense").flatMap((item) => ownRows(item)),
    ...generalFund(-1),
    ...openingGap(-1),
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

/**
 * This year's figures of a line, as they are shown. A line that is only
 * there for last year's figure (an amount that was payable then and is paid
 * now) shows nothing for this year, not "0.00"; unless it carries a group's
 * total, where the rule under the column needs a figure to stand under.
 */
export function shownFigures(row: StatementRow | undefined): { inner?: number; amount?: number } {
  if (!row) return {};
  const closes = row.inner !== undefined && row.amount !== undefined;
  const shown = (n?: number) => (!closes && row.previous !== undefined && n !== undefined && Math.abs(n) < 0.005 ? undefined : n);
  return { inner: shown(row.inner), amount: shown(row.amount) };
}

/** Both sides row by row, as they stand next to each other. */
export const pairedRows = (s: Statement): Array<[StatementRow | undefined, StatementRow | undefined]> =>
  Array.from({ length: Math.max(s.left.rows.length, s.right.rows.length) }, (_, i) => [s.left.rows[i], s.right.rows[i]]);

/** On paper: how many lines in a row may be kept on one page for the sake of a group's total. */
const TIED = 8;
/** … and for any reason. Then the page may turn, so that never much more than a third of a sheet stays empty. */
const LONGEST_TIED = 12;

/**
 * Where the paper may not turn the page between the lines of a statement.
 * `next[i]`: line i stays with the one after it (the title of a group with
 * its first line). `prev[i]`: line i stays with the one before it (the line
 * that carries a group's total). The two sides' groups overlap, so this could
 * tie a whole statement into one piece, and a long one would then find no
 * good place for the page to end; so the ties stop after TIED lines for a
 * total's sake and LONGEST_TIED for a title's. Counted from the foot upwards:
 * the lines just above the grand total (the Income & Expenditure account's
 * own, mostly) are the ones that must stay whole.
 */
export function tiedLines(rows: Array<[StatementRow | undefined, StatementRow | undefined]>): { next: boolean[]; prev: boolean[] } {
  const isTitle = (r?: StatementRow) => !!r?.heading && r.amount === undefined;
  const hasTotal = (r?: StatementRow) => !!r && !r.heading && r.inner !== undefined && r.amount !== undefined;
  const next = rows.map((pair) => pair.some(isTitle));
  const prev = rows.map(() => false);
  let tied = 1;
  for (let i = rows.length - 1; i > 0; i--) {
    if (tied >= LONGEST_TIED) next[i - 1] = false;
    const byTitle = next[i - 1];
    const byTotal = tied < TIED && rows[i].some(hasTotal);
    // The last line goes with the one above it in any case (globals.css).
    const last = i === rows.length - 1;
    prev[i] = byTotal && !byTitle;
    tied = byTitle || byTotal || last ? tied + 1 : 1;
  }
  return { next, prev };
}

export const SIGNATORIES = ["Chairman", "Secretary", "Treasurer"];

/** The society's address and registration number in one line, under its name. */
export const societyLine = (society: Partial<Pick<SocietyProfile, "address" | "registrationNo">>): string =>
  [(society.address || "").replace(/[\s,]*\n\s*/g, ", "), society.registrationNo && `Regd. No. ${society.registrationNo}`].filter(Boolean).join(" · ");

/** A statement for Word and Excel, laid out as on the screen. The auditor signs on the left. */
export function statementTable(
  s: Statement,
  { name: society, auditor = null, ...details }: { name: string; auditor?: AuditorDetails | null } & Parameters<typeof societyLine>[0],
): ExcelTable {
  const sides = [s.left, s.right];
  const cells = (r?: StatementRow): ExcelCell[] => [
    ...(s.previous ? [r?.previous ?? null] : []),
    r ? `${r.indent ? "   " : ""}${r.label}` : "",
    ...(s.inner ? [shownFigures(r).inner ?? null] : []),
    shownFigures(r).amount ?? null,
  ];
  return {
    sheet: s.name.replace(" A/c", ""),
    title: [society, societyLine(details), s.title].filter(Boolean),
    landscape: !!s.previous,
    columns: sides.flatMap((side) => [
      ...(s.previous ? [{ header: s.previous, money: true, width: 14 }] : []),
      { header: side.title, width: 34 },
      ...(s.inner ? [{ header: "", money: true, width: 14 }] : []),
      { header: s.current, money: true, width: 14 },
    ]),
    rows: pairedRows(s).map(([l, r]) => [...cells(l), ...cells(r)]),
    footer: [sides.flatMap((side) => cells({ label: "Total", previous: side.previousTotal, amount: side.total }))],
    signatures: signaturePlaces(society, auditor),
  };
}

/** Who signs a year's accounts: the auditor on the left, then the office bearers. */
export const signaturePlaces = (society: string, auditor: AuditorDetails | null): NonNullable<ExcelTable["signatures"]> => [
  auditorLines(auditor),
  // The society's name stands over the posts, once.
  ...SIGNATORIES.map((name, i) => ({ above: i === 1 ? [`For ${society}`] : [], name, below: [] })),
];

// ---- last year's figures -----------------------------------------------------

/** Heads last year's figures can be typed for, in the order of the statement. */
export interface LastYearHeads {
  expenditure: string[];
  income: string[];
  /** The income head for what members paid: the main charge of the society. */
  dues: string;
}

export function lastYearHeads({ accounts, previous, year, demands, chart }: StatementsInput): LastYearHeads {
  const duesHeads = duesHeadsOf(demands, chart);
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
        ...(previous?.accounts.expenditure || []).map((l) => l.key),
        ...typed.expenditure.map((l) => l.key),
        ...expenseTypeOptions.map((o) => headAccount(chart, "expense", o.value, duesHeads)),
        `exp:${BAD_DEBTS}`,
        DEPRECIATION,
        // What is added to the reserve for bad debts has the line above.
        ...Object.values(chart.funds || {}).filter((f) => !isBadDebts(f.name)).map((f) => `exp:${TRANSFER}${f.name}`),
      ],
      "exp:",
    ),
    income: list(
      [
        ...accounts.income.map((l) => l.key),
        ...(previous?.accounts.income || []).map((l) => l.key),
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
  "Reserve fund",
  "Funds",
  "Other liabilities",
  "Deposits received",
  "Current liabilities",
  "Investments",
  "Deposits and advances",
  "Fixed assets",
  "Other assets",
  MEMBERS_DUES_GROUP,
  "Members",
  "Current assets",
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
