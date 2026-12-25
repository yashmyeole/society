/**
 * Final accounts from the books: every entry, member charge, opening
 * balance and year-end adjustment becomes a double entry (debits = credits),
 * and the Income & Expenditure account, Balance Sheet and Trial Balance are
 * read off the account balances.
 *
 * Accounts:
 *   inc:<head>   income head (Income & Expenditure)
 *   exp:<head>   expense head (Income & Expenditure)
 *   fund:<id>    a fund (sinking, repairs …)
 *   reserve:<head>  the part of the Reserve Fund built by a head (entrance fees, transfer fees …)
 *   custom:<id>  an asset or liability the society adds; a fixed asset has a depreciation rate
 *   bank         the bank account; bank:<id> for each one added (banks.ts)
 *   cash, members, investments, … see SYSTEM_ACCOUNTS
 *
 * Where a head goes is set per society (Year-end & setup → Income & expense heads); by default every
 * head is income or expenditure under its own name, except the heads that
 * move money between balance-sheet items (member dues, shares, fixed
 * deposits, deposits, contra) and the heads the bye-laws send to the Reserve
 * Fund (entrance fees, transfer fees, premium on transfer, donations).
 */
import {
  type BankAccountDef,
  REMOVED_BANK,
  bankAccounts,
  bankIdOf,
  bankLedger,
  isBankLedger,
  openingsFromLastYear,
} from "@/lib/banks";
import { neverWearsOut } from "@/lib/assetNames";
import type { LockedMembers } from "@/lib/lockedMembers";
import type { KeptOutside } from "@/lib/lockedYear";
import { formatDate } from "@/lib/dateFormat";
import { isBadDebts } from "@/lib/badDebts";
import { movedOut, paidFor, withoutOtherSide } from "@/lib/entries";
import { FD_INTEREST_HEAD, FD_INTEREST_HEADS, PREVIOUS_DUES_HEAD, expenseTypeOptions, incomeTypeOptions } from "@/lib/transactionHeads";
import {
  ADVANCE_REFUND_EXPENSE_TYPE,
  INTEREST_HEAD_ID,
  INTEREST_HEAD_NAME,
  type DemandHead,
  type DuesTransaction,
  type MemberStatement,
  DUES_INCOME_TYPES,
  amountsInLedgers,
  countedIncomeHeads,
  duesPartOf,
  isDuesReceipt,
  entriesInLedgers,
  formatMemberLocation,
  normaliseReceipt,
  returnsOfEarlierYears,
} from "@/lib/memberDues";
import { isDuesInOneAmount, previousDuesReceived } from "@/lib/previousDues";

export type AccountType = "asset" | "liability" | "fund" | "income" | "expense" | "equity";

export interface AccountInfo {
  id: string;
  name: string;
  type: AccountType;
  group: string;
}

export const SYSTEM_ACCOUNTS: Record<string, Omit<AccountInfo, "id">> = {
  fixedAssets: { name: "Fixed assets (net of depreciation)", type: "asset", group: "Fixed assets" },
  investments: { name: "Investments (fixed deposits)", type: "asset", group: "Investments" },
  depositsPaid: { name: "Deposits paid (electricity, water …)", type: "asset", group: "Deposits and advances" },
  otherReceivables: { name: "Advances paid and other receivables", type: "asset", group: "Deposits and advances" },
  accruedIncome: { name: "Interest and income accrued", type: "asset", group: "Current assets" },
  prepaid: { name: "Prepaid expenses", type: "asset", group: "Current assets" },
  tdsReceivable: { name: "TDS deducted by the bank (receivable)", type: "asset", group: "Current assets" },
  members: { name: "Members (dues and advances)", type: "asset", group: "Members" },
  bank: { name: "Bank balance", type: "asset", group: "Cash and bank" },
  cash: { name: "Cash in hand", type: "asset", group: "Cash and bank" },
  contra: { name: "Transfers between cash and bank (contra)", type: "asset", group: "Suspense" },
  shareCapital: { name: "Share capital", type: "liability", group: "Capital" },
  reserveFund: { name: "Reserve fund (general)", type: "fund", group: "Reserve fund" },
  depositsReceived: { name: "Deposits received", type: "liability", group: "Deposits received" },
  payables: { name: "Outstanding expenses and creditors", type: "liability", group: "Current liabilities" },
  tdsPayable: { name: "TDS payable to the government", type: "liability", group: "Current liabilities" },
  incomeInAdvance: { name: "Income received in advance", type: "liability", group: "Current liabilities" },
  // Brought forward only: what came in last year and is in no member's ledger (notLinkedForward).
  notLinked: { name: "Receipts not linked to a member", type: "liability", group: "Current liabilities" },
  generalFund: { name: "Income & expenditure account", type: "equity", group: "Capital" },
  // Not entered: what the two sides of last year's balance sheet differ by (see openingGeneralFund).
  openingDifference: { name: "Difference in opening balances", type: "asset", group: "Suspense" },
};

/** Accounts whose opening items can be for one head: what is paid or received of them then doesn't count again. */
export const ACCRUAL_ACCOUNTS = ["payables", "prepaid", "accruedIncome", "incomeInAdvance"] as const;

export interface FundDef {
  name: string;
  kind?: "sinking" | "repair" | "reserve" | "other";
  note?: string;
  createdAt?: number;
}

/** A fund the society set up itself as its reserve fund: it stands with the Reserve Fund's other parts. */
export const isOwnReserveFund = (fund: FundDef | null | undefined): boolean =>
  !!fund && (fund.kind === "reserve" || /^(statutory\s+)?reserve\s+fund$/i.test((fund.name || "").trim()));

export interface CustomAccountDef {
  name: string;
  side: "asset" | "liability";
  /** A fixed asset (pump, furniture, CCTV …): shown with its depreciation. */
  fixed?: boolean | null;
  /** Depreciation, % a year on the written-down value. */
  rate?: number | null;
  /** The heading of the balance sheet it stands under, one of OWN_GROUPS. Missing: "Other assets" or "Other liabilities". */
  group?: string | null;
  /** Names it had before: payments of an unpaid amount entered under one of them still count as its payments. */
  names?: string[] | null;
  note?: string;
  createdAt?: number;
}

/** What members owe, entered as one amount: each kind of dues can be an item of the society's own (duesKinds.ts). */
export const MEMBERS_DUES_GROUP = "Members' dues";

/** Headings an item of the society's own can be added under, besides the usual one. */
export const OWN_GROUPS: Record<CustomAccountDef["side"], string[]> = {
  liability: ["Capital", "Current liabilities"],
  asset: ["Investments", "Deposits and advances", "Current assets", MEMBERS_DUES_GROUP],
};

const customGroup = (c: CustomAccountDef | undefined): string => {
  if (isFixedAsset(c)) return "Fixed assets";
  const side = c?.side === "liability" ? "liability" : "asset";
  // Its name says it, wherever it was added ("Member dues").
  if (side === "asset" && neverWearsOut(c?.name) === "members") return MEMBERS_DUES_GROUP;
  return c?.group && OWN_GROUPS[side].includes(c.group) ? c.group : side === "liability" ? "Other liabilities" : "Other assets";
};

/** Depreciated on the Assets page. An item whose name says it is money ("Member dues") never is. */
export const isFixedAsset = (item: CustomAccountDef | null | undefined): boolean =>
  !!item?.fixed && item.side !== "liability" && !neverWearsOut(item.name);

/** societies/{id}/accounts/capital: what the bye-laws allow the society to issue. */
export interface AuthorisedCapital {
  shares?: number | null;
  /** Face value of a share (₹). */
  shareValue?: number | null;
}

/** societies/{id}/accounts */
export interface ChartConfig {
  /** headKey(kind, name) → account id, or "ie" (income/expenditure under its own name). */
  heads?: Record<string, string>;
  funds?: Record<string, FundDef>;
  custom?: Record<string, CustomAccountDef>;
  /** Only when the society has more than one bank account (see banks.ts). */
  banks?: Record<string, BankAccountDef>;
  capital?: AuthorisedCapital | null;
  /**
   * Which defaults the books follow. Missing: today's. A year locked under
   * older ones keeps its audited figures. 1: before the Reserve Fund heads.
   * 2: last year's unpaid bills were taken off their expense on the first
   * day; since 3 they stay in the balance sheet until paid (unpaidOfLastYear).
   * Since 4 the interest on deposits last year's accounts have already comes
   * off the head it is received under, not only off its own.
   */
  defaults?: number;
  /** Not part of the setup: meetings, the auditor's remarks and other papers (societyRecords.ts). */
  records?: unknown;
  /** In a locked year only: the deposits, shares and members its accounts were printed with (lockedMembers.ts), and what they read from outside the year (lockedYear.ts). */
  audited?: { fds?: Record<string, Omit<FixedDeposit, "id">> | null; shares?: SharesHeld | null; members?: LockedMembers | null; outside?: KeptOutside | null } | null;
}

/** As the share register has them on a day (registers.ts). */
export interface SharesHeld {
  shares: number;
  value: number;
  /** null: not the same for all. The database leaves it out then. */
  face?: number | null;
}

/** Today's defaults; stored with the setup a locked year keeps. */
export const CHART_DEFAULTS = 4;

const NO_SETUP: ChartConfig = {};
/** The same object for the same setup, so pages don't work the books out again on every draw. */
const earlierDefaults = new WeakMap<ChartConfig, ChartConfig>();

/** Likewise for an open year with places of its own for some heads. */
const withHeadPlaces = new WeakMap<object, { society: ChartConfig; chart: ChartConfig }>();
function openChart(society: ChartConfig, places: Record<string, string> | null | undefined): ChartConfig {
  if (!places || !Object.keys(places).length) return society;
  const made = withHeadPlaces.get(places);
  if (made?.society === society) return made.chart;
  const chart = { ...society, heads: { ...society.heads, ...places } };
  withHeadPlaces.set(places, { society, chart });
  return chart;
}

/**
 * The setup a year's books use: frozen with the lock, else the society's,
 * with the places heads had in that year before they were changed from a
 * later year on (headPlaces, see ownHeads.ts: headChange).
 */
export function chartOfYear(
  year: { lock?: unknown; chartSnapshot?: ChartConfig | null; headPlaces?: Record<string, string> | null } | null | undefined,
  society: ChartConfig | null | undefined,
): ChartConfig {
  if (!year?.lock) return openChart(society || NO_SETUP, year?.headPlaces);
  const frozen = year.chartSnapshot || society || NO_SETUP;
  if (year.chartSnapshot?.defaults !== undefined) return frozen;
  // Locked before the Reserve Fund heads existed: as it was audited.
  let chart = earlierDefaults.get(frozen);
  if (!chart) {
    chart = { ...frozen, defaults: 1 };
    earlierDefaults.set(frozen, chart);
  }
  return chart;
}

/** A year locked before these defaults: its statements and ledgers print word for word as they did. */
export const printsAsLocked = (chart: ChartConfig | null | undefined): boolean => (chart?.defaults ?? CHART_DEFAULTS) < 4;

/** What is stored with a lock (see chartOfYear): the setup of the books, not the papers kept beside it. */
export const chartSnapshot = (society: ChartConfig | null | undefined, audited?: ChartConfig["audited"]): ChartConfig => {
  const setup = { ...(society || {}) };
  delete setup.records;
  return { ...setup, defaults: CHART_DEFAULTS, ...(audited ? { audited } : {}) };
};

/** financialYears/{id}/openingBalances/{itemId} */
export interface OpeningBalanceItem {
  account: string;
  /** In the account's own direction (an asset's debit, a liability's credit). */
  amount: number;
  /** Accruals: the income/expense head it belongs to (unpaidOfLastYear; the others are reversed on day one). */
  head?: string | null;
  note?: string;
  /** Members' dues as one amount, of which part was entered member by member: what it was, and that part (openingDues.ts). */
  was?: number | null;
  toMembers?: number | null;
}

export interface JournalLine {
  account: string;
  debit: number;
  credit: number;
  /**
   * Outstanding expenses: the expense ("exp:…") whose unpaid amount this is,
   * when the other line has another name ("Provision Audit Fee") or none.
   */
  head?: string | null;
}

/** financialYears/{id}/journals/{id} */
export interface Journal {
  id: string;
  date: number;
  narration: string;
  lines: JournalLine[];
  preset?: string;
  /** Outstanding / prepaid / accrued items: carried into next year with their head, so they don't count again. */
  reverseNextYear?: boolean;
  /** Interest or TDS of one fixed deposit: which (societies/{id}/fds). */
  fdId?: string | null;
  createdAt?: number;
  byEmail?: string;
}

export type HeadKind = "income" | "expense" | "demand";

/** Database-safe key for a head ("." and "/" are not allowed in keys). */
export const headKey = (kind: HeadKind, name: string) =>
  encodeURIComponent(`${kind}:${name}`).replace(/\./g, "%2E");

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;

export const FD_HEADS = { placed: "Fixed Deposit", closed: "F.D. Closed" };
export const TDS_PAID_HEAD = "TDS Paid";
/** Money a member pays for shares: share capital, not income. */
export const SHARES_HEAD = "Shares Fee";
const isFdInterest = (name?: string) => FD_INTEREST_HEADS.includes(name || "");
const isSharesHead = (name: string) => name.trim().toLowerCase() === SHARES_HEAD.toLowerCase();

/**
 * Where a head goes when it builds the Reserve Fund: its own line there
 * (reserve:<head>), like "ie" for income and expenditure.
 */
export const RESERVE = "reserve";
const RESERVE_PREFIX = "reserve:";
/**
 * The bye-law's heads in one spelling each: a charge billed as "Transfer fee"
 * and money received under "Transfer Fee" are one line of the Reserve Fund.
 */
const RESERVE_NAMES: Array<[RegExp, string]> = [
  [/^entrance fees?$/i, "Entrance Fee"],
  [/^transfer fees?$/i, "Transfer Fee"],
  [/^(transfer premium|premium on transfer)$/i, "Transfer Premium"],
  [/^donations?$/i, "Donation"],
];
export const reserveAccount = (head: string) => {
  const name = head.trim();
  return `${RESERVE_PREFIX}${RESERVE_NAMES.find(([like]) => like.test(name))?.[1] || name || "Other receipts"}`;
};
export const isReserveAccount = (account: string) => account === "reserveFund" || account.startsWith(RESERVE_PREFIX);

/**
 * Receipts the model bye-laws (no. 12) credit to the Reserve Fund and not to
 * the year's income: entrance fees, transfer fees, the premium on a
 * transfer, and donations that aren't for a particular purpose.
 */
const RESERVE_HEADS = /^(entrance fees?|transfer fees?|transfer premium|premium on transfer|donations?)$/i;
/** The order the bye-law names them in. */
const RESERVE_ORDER = [/^entrance/i, /^transfer fee/i, /premium/i, /^donation/i];
export const isReserveHead = (name: string) => RESERVE_HEADS.test(name.trim());

/** What a fund is for, however it is written: "Sinking Fund A/c", "Contribution to sinking fund", "Major Repair Fund". */
const fundWords = (name: string): string => {
  const [, words = ""] = name.toLowerCase().match(/\b(sinking|(?:major )?repairs?|education|training|welfare|election)\b(?=.*\bfund\b)/) || [];
  return words.replace(/^major /, "").replace(/s$/, "");
};

/** Default account of a head. */
export function defaultHeadAccount(kind: HeadKind, name: string, chart?: ChartConfig | null): string {
  const reserve = (chart?.defaults ?? CHART_DEFAULTS) >= 2 && isReserveHead(name);
  if (kind === "income") {
    if (name === FD_HEADS.closed) return "investments";
    if (name === "Contra") return "contra";
    if (isSharesHead(name)) return "shareCapital";
    return reserve ? RESERVE : "ie";
  }
  if (kind === "expense") {
    if (name === ADVANCE_REFUND_EXPENSE_TYPE) return "members";
    if (name === FD_HEADS.placed) return "investments";
    if (name === "Electric Deposit") return "depositsPaid";
    if (name === "Contra") return "contra";
    if (name === TDS_PAID_HEAD) return "tdsPayable";
    return "ie";
  }
  // Charged to members as a demand first: still share capital, or the Reserve Fund.
  if (isSharesHead(name)) return "shareCapital";
  return reserve ? RESERVE : "ie";
}

/** Heads whose account is fixed because the member ledger depends on it. */
export function isFixedHead(kind: HeadKind, name: string, duesHeads: string[]): boolean {
  if (kind === "income") return !name || duesHeads.includes(name);
  if (kind === "expense") return name === ADVANCE_REFUND_EXPENSE_TYPE;
  return false;
}

export function headAccount(
  chart: ChartConfig | undefined,
  kind: HeadKind,
  name: string,
  duesHeads: string[],
): string {
  if (isFixedHead(kind, name, duesHeads)) return "members";
  const set = chart?.heads?.[headKey(kind, name)] || defaultHeadAccount(kind, name, chart);
  if (set === "ie") return kind === "expense" ? `exp:${name || "Other expenses"}` : `inc:${name || "Other income"}`;
  if (set === RESERVE) return reserveAccount(name);
  return set;
}

export function accountInfo(id: string, chart?: ChartConfig): AccountInfo {
  if (id.startsWith("inc:")) return { id, name: id.slice(4), type: "income", group: "Income" };
  if (id.startsWith("exp:")) return { id, name: id.slice(4), type: "expense", group: "Expenditure" };
  if (id.startsWith(RESERVE_PREFIX)) {
    return { id, name: `Reserve fund – ${id.slice(RESERVE_PREFIX.length)}`, type: "fund", group: "Reserve fund" };
  }
  if (id.startsWith("fund:")) {
    const f = chart?.funds?.[id.slice(5)];
    return { id, name: f?.name || "Fund (removed)", type: "fund", group: isOwnReserveFund(f) ? "Reserve fund" : "Funds" };
  }
  if (id.startsWith("custom:")) {
    const c = chart?.custom?.[id.slice(7)];
    return {
      id,
      name: c?.name || "Account (removed)",
      type: c?.side === "liability" ? "liability" : "asset",
      group: customGroup(c),
    };
  }
  if (isBankLedger(id)) {
    const banks = bankAccounts(chart);
    const bank = banks.find((b) => bankLedger(b.id) === id);
    const info = { id, ...SYSTEM_ACCOUNTS.bank };
    if (!bank) return { ...info, name: REMOVED_BANK };
    return banks.length > 1 ? { ...info, name: bank.name } : info;
  }
  const s = SYSTEM_ACCOUNTS[id];
  // The name it had when the year was printed.
  if (id === "contra" && printsAsLocked(chart)) return { id, ...s, name: "Contra (cash ↔ bank transfers)" };
  return s ? { id, ...s } : { id, name: id, type: "asset", group: "Other assets" };
}

/** Assets and expenses grow with debits; the rest with credits. */
export const isDebitNature = (type: AccountType) => type === "asset" || type === "expense";

/** The parts of the Reserve Fund: the usual heads, and any other head the society sends there. */
export function reserveAccounts(chart?: ChartConfig | null, heads: string[] = []): string[] {
  const names = new Set<string>();
  [...incomeTypeOptions.map((o) => o.value), ...heads].forEach((name) => {
    if (name && headAccount(chart || undefined, "income", name, []) === reserveAccount(name)) names.add(name.trim());
  });
  Object.entries(chart?.heads || {}).forEach(([key, target]) => {
    const [, name] = decodeURIComponent(key).match(/^(?:income|demand):([\s\S]+)$/) || [];
    if (name && target === RESERVE) names.add(name.trim());
  });
  return Array.from(new Set(Array.from(names).map(reserveAccount)));
}

/** Every account a head, adjustment or opening item can use. */
export function accountChoices(chart?: ChartConfig, opts: { members?: boolean; surplus?: boolean } = {}): AccountInfo[] {
  const list: AccountInfo[] = [];
  // A society with a reserve fund of its own keeps to that one.
  const ownReserve = Object.values(chart?.funds || {}).some(isOwnReserveFund);
  Object.keys(SYSTEM_ACCOUNTS).forEach((id) => {
    if (id === "openingDifference" || id === "bank" || id === "cash") return;
    if (id === "generalFund" && !opts.surplus) return;
    if (id === "members" && !opts.members) return;
    if (id === "reserveFund") {
      if (!ownReserve) list.push(accountInfo(id, chart));
      reserveAccounts(chart).forEach((account) => list.push(accountInfo(account, chart)));
      return;
    }
    list.push(accountInfo(id, chart));
  });
  Object.keys(chart?.funds || {}).forEach((id) => list.push(accountInfo(`fund:${id}`, chart)));
  Object.keys(chart?.custom || {}).forEach((id) => list.push(accountInfo(`custom:${id}`, chart)));
  return list;
}

// ---------------------------------------------------------------------------
// Last year's unpaid bills and provisions
// ---------------------------------------------------------------------------

/** Outstanding expenses that aren't for one expense: what their payment is entered under. */
export const OTHER_UNPAID = "Other outstanding expenses";
/** Where an amount goes that needn't be paid any more. */
export const WRITTEN_BACK = "inc:Liabilities written back";
/** The adjustment that does it (Journal.preset). */
export const WRITTEN_BACK_PRESET = "written-back";

/** An outstanding amount of last year's balance sheet, and what became of it this year. */
export interface UnpaidItem {
  /** "Expense head" its payment is entered under: the expense it is for, or its own name. */
  head: string;
  /** Not one of the usual expense heads: "Add expense" has to offer it. */
  own: boolean;
  /** "payables", or an item of the society's own under "Outstanding liabilities & provision". */
  account: string;
  /** Its part of "payables": the expense account it is for. */
  for: string | null;
  note: string;
  opening: number;
  paid: number;
  /** Taken off by an adjustment: it needn't be paid. */
  writtenBack: number;
  left: number;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Last year's outstanding amounts stay in the balance sheet until paid (see ChartConfig.defaults). */
const staysUntilPaid = (chart: ChartConfig | undefined, item: OpeningBalanceItem) =>
  (chart?.defaults ?? CHART_DEFAULTS) >= 3 && item.account === "payables" && !!item.head?.startsWith("exp:") && Number(item.amount) > 0;

/**
 * What last year left unpaid, and which of this year's payments clear it.
 * Paying it is no expense of this year: it was last year's. So the payments
 * entered under its head clear it first, the earliest one first; only what is
 * paid above it is this year's expense. What isn't paid stays owed.
 */
export function unpaidOfLastYear<T extends AccountsTransaction>({
  chart,
  opening,
  journals,
  transactions,
}: {
  chart?: ChartConfig;
  opening?: Record<string, OpeningBalanceItem> | null;
  journals?: Record<string, Omit<Journal, "id">> | null;
  transactions: T[];
}): { items: UnpaidItem[]; cleared: Map<T, Array<{ item: UnpaidItem; amount: number }>> } {
  const cleared = new Map<T, Array<{ item: UnpaidItem; amount: number }>>();
  if ((chart?.defaults ?? CHART_DEFAULTS) < 3) return { items: [], cleared };
  const items = new Map<string, UnpaidItem & { names: string[] }>();
  Object.values(opening || {}).forEach((o) => {
    const amount = round2(Number(o.amount) || 0);
    if (!o.account || !(amount > 0)) return;
    const forHead = staysUntilPaid(chart, o) ? (o.head as string) : null;
    const custom = o.account.startsWith("custom:") ? chart?.custom?.[o.account.slice(7)] : undefined;
    // A reserve for bad debts can stand there too, but nobody is paid for it.
    const own = custom?.side === "liability" && customGroup(custom) === "Current liabilities" && !isBadDebts(custom.name);
    if (!forHead && !own && !(o.account === "payables" && !o.head)) return;
    const key = own ? o.account : `payables|${forHead || ""}`;
    const head = own ? custom.name.trim() : forHead ? forHead.slice(4) : OTHER_UNPAID;
    const item = items.get(key) || {
      head,
      names: [head, ...(own ? custom.names || [] : [])],
      own: !forHead || !expenseTypeOptions.some((o) => o.value === head),
      account: o.account,
      for: forHead,
      note: "",
      opening: 0,
      paid: 0,
      writtenBack: 0,
      left: 0,
    };
    item.opening = round2(item.opening + amount);
    item.note = item.note || o.note || "";
    items.set(key, item);
  });
  if (!items.size) return { items: [], cleared };

  Object.values(journals || {}).forEach((j) => {
    const lines = j.lines || [];
    const others = new Set(lines.filter((l) => l.account !== "payables").map((l) => l.account));
    lines.forEach((l) => {
      const amount = round2((Number(l.debit) || 0) - (Number(l.credit) || 0));
      if (!(amount > 0)) return;
      const item =
        l.account === "payables"
          ? items.get(`payables|${l.head || (others.size === 1 && items.has(`payables|${[...others][0]}`) ? [...others][0] : "")}`)
          : items.get(l.account);
      if (item) item.writtenBack = round2(item.writtenBack + amount);
    });
  });
  const left = (item: UnpaidItem) => round2(item.opening - item.writtenBack - item.paid);

  transactions
    .filter((t) => t.transactionType !== "income")
    .sort((a, b) => a.date - b.date)
    .forEach((t) => {
      const head = t.expenseType || "Other expenses";
      let rest = round2((Number(t.amount) || 0) + Math.max(Number(t.tdsAmount) || 0, 0));
      items.forEach((item) => {
        const amount = Math.min(rest, left(item));
        if (!(amount > 0) || !item.names.some((name) => sameName(name, head))) return;
        item.paid = round2(item.paid + amount);
        rest = round2(rest - amount);
        cleared.set(t, [...(cleared.get(t) || []), { item, amount }]);
      });
      // A head the society sends straight to the liability itself.
      const account = headAccount(chart, "expense", head, []);
      const direct = rest ? items.get(account === "payables" ? "payables|" : account) : undefined;
      if (direct) direct.paid = round2(direct.paid + rest);
    });
  items.forEach((item) => (item.left = left(item)));
  return { items: Array.from(items.values()), cleared };
}

// ---------------------------------------------------------------------------
// Postings
// ---------------------------------------------------------------------------

export interface PostingLine {
  account: string;
  /** + debit, − credit. */
  amount: number;
  /** Outstanding expenses: the expense the amount was for. */
  head?: string;
}

export type PostingSource = "entry" | "charge" | "opening-reversal" | "journal" | "write-off";

export interface Posting {
  date: number;
  source: PostingSource;
  ref: string;
  narration: string;
  /** Entries: the income or expense head they were recorded under. */
  head?: string;
  /** Write-offs: whose dues. */
  memberId?: string;
  /** Money received that was given or taken back, such as a returned cheque: of a receipt of this year, or an earlier one. */
  takenBack?: "year" | "earlier";
  lines: PostingLine[];
}

export interface AccountsTransaction extends DuesTransaction {
  tdsAmount?: number | null;
  /** Entered when a fixed deposit ended (fdClosing.ts): which. */
  endedFdId?: string | null;
  /** Interest the bank paid out: of which fixed deposit, when it was said. */
  interestOfFdId?: string | null;
}

export interface AccountsInput {
  yearStart: number;
  yearEnd: number;
  /** Today; a year still running is shown as on today. */
  now: number;
  bankOpening: number;
  /** Opening balances of the bank accounts added later (account id → amount). */
  bankOpenings?: Record<string, number> | null;
  cashOpening: number;
  /** Counted entries of the year (cancelled receipts left out). */
  transactions: AccountsTransaction[];
  statements: Map<string, MemberStatement>;
  demands: DemandHead[];
  chart?: ChartConfig;
  opening?: Record<string, OpeningBalanceItem>;
  journals?: Record<string, Omit<Journal, "id">>;
}

export interface BalanceRow {
  info: AccountInfo;
  opening: number;
  debit: number;
  credit: number;
  /** Debit-positive. */
  closing: number;
}

export interface StatementLineOut {
  key: string;
  label: string;
  amount: number;
  group: string;
  account?: string;
  note?: string;
}

export interface AccountsResult {
  asOf: number;
  yearOver: boolean;
  postings: Posting[];
  balances: Map<string, BalanceRow>;
  income: StatementLineOut[];
  expenditure: StatementLineOut[];
  totalIncome: number;
  totalExpenditure: number;
  /** + surplus, − deficit. */
  surplus: number;
  liabilities: StatementLineOut[];
  assets: StatementLineOut[];
  totalLiabilities: number;
  totalAssets: number;
  /**
   * Balance of the Income & Expenditure account on the first day (+ surplus):
   * as typed from last year's balance sheet, else what makes its sides equal.
   */
  openingGeneralFund: number;
  /** As typed, it leaves the opening balances apart by this: + the liabilities are short, − the assets. */
  openingDifference: number;
  members: {
    dues: number;
    advances: number;
    booksNet: number;
    statementsNet: number;
    unlinked: number;
    /** The entries `unlinked` comes from: members' money that is in nobody's account. */
    notLinked: AccountsTransaction[];
  };
  /** Last year's unpaid bills and provisions, and what became of them. */
  unpaid: UnpaidItem[];
  /** The Reserve Fund's parts, then the society's funds. `account`: its ledger. */
  funds: Array<{
    id: string;
    account: string;
    name: string;
    opening: number;
    added: number;
    used: number;
    /** Of `used`: a receipt of an earlier year that was taken back, such as a returned cheque. Nothing was spent. One of this year isn't in `added` either. */
    takenBack?: number;
    closing: number;
  }>;
  trial: Array<{ info: AccountInfo; debit: number; credit: number }>;
  checks: AccountsCheck[];
}

/** Something to put right, or to look at, before the accounts are printed. */
export interface AccountsCheck {
  tone: "warning" | "info";
  /** In a few words, for a list. */
  title: string;
  text: string;
  /** The page of the year where it is done. */
  page?: "demands" | "transactions" | "last-year" | "adjustments" | "heads" | "vendors";
}

/** Heads whose receipts are members' dues, whoever paid them; a year locked under older rules keeps those (keepsOldDues). */
export const duesHeadsOf = (demands: DemandHead[], chart?: ChartConfig | null): string[] =>
  countedIncomeHeads(demands, (chart?.defaults ?? CHART_DEFAULTS) < 4);

/** Account a member charge goes to (by the demand head that raised it). */
export function chargeAccountOf(demands: DemandHead[], chart?: ChartConfig) {
  const duesHeads = duesHeadsOf(demands, chart);
  const headName = new Map(demands.map((h) => [h.id, h.name]));
  return (headId?: string) => {
    const name = headId === INTEREST_HEAD_ID ? INTEREST_HEAD_NAME : headName.get(headId || "") || "Maintenance";
    return headAccount(chart, "demand", name, duesHeads);
  };
}

/** " · Vr. 12", from a ledger to the voucher and its bill. */
const voucherNo = (typed?: string): string => {
  const number = String(typed ?? "").trim();
  return number && ` · ${/^v/i.test(number) ? "" : "Vr. "}${number}`;
};

export function buildAccounts(input: AccountsInput): AccountsResult {
  const { chart, demands } = input;
  const yearOver = input.now >= input.yearEnd;
  // A year that hasn't begun has its first day, not a day before it.
  const asOf = yearOver ? input.yearEnd - 1 : Math.max(input.now, input.yearStart);
  const duesHeads = duesHeadsOf(demands, chart);
  const postings: Posting[] = [];
  const opening = new Map<string, number>();
  const addOpening = (account: string, amount: number) =>
    opening.set(account, round2((opening.get(account) || 0) + amount));

  const counted = yearOver ? input.transactions : input.transactions.filter((t) => t.date <= input.now);

  // Opening balances -----------------------------------------------------------
  // Interest on deposits comes in under one of several heads: what last year
  // counted already comes off the one it was received under.
  const interestReceived = new Map<string, number>();
  if ((chart?.defaults ?? CHART_DEFAULTS) >= 4) {
    counted.forEach((t) => {
      if (t.transactionType !== "income" || !isFdInterest(t.incomeType)) return;
      const account = headAccount(chart, "income", t.incomeType || "", duesHeads);
      interestReceived.set(account, round2((interestReceived.get(account) || 0) + (t.type === "debit" ? -1 : 1) * (Number(t.amount) || 0)));
    });
    // Interest that was added to a deposit came in too, though not as money: with a renewal, or at the end of the year.
    const under = new Set(FD_INTEREST_HEADS.map((h) => headAccount(chart, "income", h, duesHeads)));
    Object.values(input.journals || {}).forEach((j) => {
      if (!(j.lines || []).some((l) => l.account === "investments" && Number(l.debit) > 0)) return;
      (j.lines || []).forEach((l) => {
        const amount = (Number(l.credit) || 0) - (Number(l.debit) || 0);
        if (under.has(l.account)) interestReceived.set(l.account, round2((interestReceived.get(l.account) || 0) + amount));
      });
    });
  }
  const turnedAround = (head: string, amount: number): PostingLine[] => {
    if (!isFdInterest(head.replace(/^inc:/, "")) || !(amount > 0)) return [{ account: head, amount }];
    const lines: PostingLine[] = [];
    let rest = amount;
    [head, ...Array.from(interestReceived.keys()).filter((a) => a !== head)].forEach((account) => {
      const part = round2(Math.min(rest, Math.max(interestReceived.get(account) || 0, 0)));
      if (!part) return;
      lines.push({ account, amount: part });
      interestReceived.set(account, round2((interestReceived.get(account) || 0) - part));
      rest = round2(rest - part);
    });
    if (rest) {
      const own = lines.find((l) => l.account === head);
      if (own) own.amount = round2(own.amount + rest);
      else lines.push({ account: head, amount: rest });
    }
    return lines;
  };
  addOpening("bank", Number(input.bankOpening) || 0);
  Object.entries(input.bankOpenings || {}).forEach(([id, amount]) => {
    if (Number(amount)) addOpening(bankLedger(id), Number(amount));
  });
  addOpening("cash", Number(input.cashOpening) || 0);
  let membersOpening = 0;
  input.statements.forEach((st) => (membersOpening += Number(st.openingDue) || 0));
  addOpening("members", round2(membersOpening));
  let typedFund: number | null = null;
  Object.entries(input.opening || {}).forEach(([id, item]) => {
    const amount = Number(item.amount) || 0;
    if (item.account === "generalFund") {
      typedFund = round2((typedFund ?? 0) + amount);
      return;
    }
    if (!item.account || !amount) return;
    const info = accountInfo(item.account, chart);
    addOpening(item.account, isDebitNature(info.type) ? amount : -amount);
    if (item.head && (ACCRUAL_ACCOUNTS as readonly string[]).includes(item.account) && !staysUntilPaid(chart, item)) {
      // Last year's accrual turns around on the first day, so this year's
      // payment or receipt of it doesn't count again. (An unpaid bill stays
      // owed until it is paid instead.)
      const sign = isDebitNature(info.type) ? 1 : -1;
      postings.push({
        date: input.yearStart,
        source: "opening-reversal",
        ref: id,
        narration: `Last year's ${info.name.toLowerCase()} turned around – ${accountInfo(item.head, chart).name}`,
        lines: [
          ...turnedAround(item.head, sign * amount),
          { account: item.account, amount: -sign * amount },
        ],
      });
    }
  });

  // The Income & Expenditure account balances the opening balance sheet. When
  // it was typed from the printed copy and the sides then differ, a figure is
  // missing or wrong: the gap stands on its own line, never inside the surplus.
  let openingNet = 0;
  opening.forEach((amount) => (openingNet += amount));
  const openingGeneralFund = typedFund ?? round2(openingNet);
  if (Math.abs(openingNet - openingGeneralFund) > 0.004) addOpening("openingDifference", openingGeneralFund - openingNet);
  const openingDifference = round2(-(opening.get("openingDifference") || 0)) || 0;

  // Entries --------------------------------------------------------------------
  const { items: unpaid, cleared } = unpaidOfLastYear({ chart, opening: input.opening, journals: input.journals, transactions: counted });
  const inLedgers = entriesInLedgers(input.statements.values());
  const ledgerAmounts = amountsInLedgers(input.statements.values());
  const everyone = Array.from(input.statements.values(), (s) => s.member);
  const duesPart = (t: AccountsTransaction) => duesPartOf(t, duesHeads, ledgerAmounts, everyone);
  const earlierReturns = returnsOfEarlierYears(counted);
  /** Whether a receipt that was taken back came in this year: marked on the entry, or by its number and amount. */
  const takenBackOf = (t: AccountsTransaction): Posting["takenBack"] => {
    if (t.bounceOf) return earlierReturns.has(t) ? "earlier" : "year";
    const number = normaliseReceipt(t.receiptNumber);
    const inYear = (r: AccountsTransaction) =>
      r.transactionType === "income" && r.type !== "debit" && r.date <= t.date && normaliseReceipt(r.receiptNumber) === number && Number(r.amount) === Number(t.amount);
    return number && counted.some(inYear) ? "year" : "earlier";
  };
  const forPreviousDues = previousDuesReceived({
    transactions: counted,
    inLedgers,
    opening,
    journals: input.journals,
    statements: input.statements,
    chart,
    duesHeads,
  });
  counted.forEach((t) => {
    const amount = round2(Number(t.amount) || 0);
    if (!amount) return;
    const bankId = bankIdOf(t);
    const money = bankId ? bankLedger(bankId) : "cash";
    if (t.transactionType === "income") {
      const dues = round2(duesPart(t));
      // What was paid above a charge stays where the head belongs.
      const parts: PostingLine[] = [
        { account: "members", amount: dues },
        { account: headAccount(chart, "income", t.incomeType || "", DUES_INCOME_TYPES), amount: round2(amount - dues) },
      ].filter((l) => l.amount);
      const reversal = t.type === "debit";
      // A receipt of last year's dues: against them, and anything above them as income.
      const towards = forPreviousDues.get(t) || parts;
      postings.push({
        date: t.date,
        source: "entry",
        ref: t.id,
        narration: `${reversal ? "Reversal" : "Receipt"}${t.receiptNumber ? ` ${t.receiptNumber}` : ""} – ${
          t.memberName || t.incomeType || "income"
        }`,
        head: t.incomeType || "",
        ...(reversal && !printsAsLocked(chart) ? { takenBack: takenBackOf(t) } : {}),
        lines: reversal
          ? [...towards, { account: money, amount: -amount }]
          : [{ account: money, amount }, ...towards.map((l) => ({ ...l, amount: -l.amount }))],
      });
    } else {
      const account = headAccount(chart, "expense", t.expenseType || "", duesHeads);
      const tds = round2(Number(t.tdsAmount) || 0);
      const forLastYear = cleared.get(t) || [];
      const rest = round2(amount + (tds > 0 ? tds : 0) - forLastYear.reduce((sum, c) => sum + c.amount, 0));
      const lines: PostingLine[] = [
        ...forLastYear.map((c) => ({ account: c.item.account, amount: c.amount, ...(c.item.for ? { head: c.item.for } : {}) })),
        ...(rest || !forLastYear.length ? [{ account, amount: rest }] : []),
        { account: money, amount: -amount },
      ];
      if (tds > 0) lines.push({ account: "tdsPayable", amount: -tds });
      postings.push({
        date: t.date,
        source: "entry",
        ref: t.id,
        narration: `${t.expenseType || "Payment"}${paidFor(t) ? ` – ${paidFor(t)}` : ""}${printsAsLocked(chart) ? "" : voucherNo(t.receiptNumber)}`,
        head: t.expenseType || "",
        lines,
      });
    }
  });

  // Member charges -----------------------------------------------------------------
  const chargeAccount = chargeAccountOf(demands, chart);
  const charged = new Map<string, number>();
  input.statements.forEach((st) => {
    st.rows.forEach((r) => {
      if (r.kind !== "demand" || !r.debit) return;
      if (!yearOver && r.upcoming) return;
      const account = chargeAccount(r.headId);
      charged.set(account, round2((charged.get(account) || 0) + r.debit));
    });
  });
  // Entered once, on the last day (today in a running year), like the
  // auditor's year-end entry: through the year the members' account then shows
  // what it received, all on the credit side, and ends on what is owed or paid
  // ahead. On the first day it would show everyone owing the whole year.
  charged.forEach((amount, account) => {
    postings.push({
      date: asOf,
      source: "charge",
      ref: account,
      narration: `Charged to members ${yearOver ? "for the year" : "so far"} – ${accountInfo(account, chart).name}`,
      lines: [
        { account: "members", amount },
        { account, amount: -amount },
      ],
    });
  });

  // Members' dues written off, as in their own ledgers: neither cash nor bank -------
  input.statements.forEach((st, memberId) => {
    st.rows.forEach((r) => {
      if (r.kind !== "write-off" || !r.writeOff || !r.credit || r.date === null) return;
      if (!yearOver && r.upcoming) return;
      postings.push({
        date: r.date,
        source: "write-off",
        ref: r.writeOff.id,
        memberId,
        narration: `${r.writeOff.interestOnly ? "Interest on dues taken off" : "Dues written off"} – ${[formatMemberLocation(st.member), st.member.name].filter(Boolean).join(" ")}`,
        lines: [...r.writeOff.lines.map((l) => ({ account: l.account, amount: round2(Number(l.amount)) })), { account: "members", amount: -r.credit }],
      });
    });
  });

  // Adjustments ----------------------------------------------------------------------
  Object.entries(input.journals || {}).forEach(([id, j]) => {
    const lines: PostingLine[] = [];
    (j.lines || []).forEach((l) => {
      const amount = round2((Number(l.debit) || 0) - (Number(l.credit) || 0));
      if (l.account && amount) lines.push({ account: l.account, amount, ...(l.head ? { head: l.head } : {}) });
    });
    if (!lines.length) return;
    postings.push({ date: Number(j.date) || input.yearEnd - 1, source: "journal", ref: id, narration: j.narration || "Adjustment", lines });
  });
  postings.sort((a, b) => a.date - b.date);

  // Balances -------------------------------------------------------------------------
  const balances = new Map<string, BalanceRow>();
  const row = (account: string) => {
    let r = balances.get(account);
    if (!r) {
      r = { info: accountInfo(account, chart), opening: 0, debit: 0, credit: 0, closing: 0 };
      balances.set(account, r);
    }
    return r;
  };
  opening.forEach((amount, account) => {
    const r = row(account);
    r.opening = amount;
  });
  let unbalanced = 0;
  postings.forEach((p) => {
    let sum = 0;
    p.lines.forEach((l) => {
      const r = row(l.account);
      if (l.amount > 0) r.debit = round2(r.debit + l.amount);
      else r.credit = round2(r.credit - l.amount);
      sum += l.amount;
    });
    if (Math.abs(sum) > 0.005) unbalanced += sum;
  });
  balances.forEach((r) => (r.closing = round2(r.opening + r.debit - r.credit)));

  // Income & expenditure -----------------------------------------------------------------
  const income: StatementLineOut[] = [];
  const expenditure: StatementLineOut[] = [];
  balances.forEach((r, account) => {
    if (r.info.type === "income" && Math.abs(r.closing) > 0.004) {
      income.push({ key: account, label: r.info.name, amount: round2(-r.closing), group: "Income", account });
    }
    if (r.info.type === "expense" && Math.abs(r.closing) > 0.004) {
      expenditure.push({ key: account, label: r.info.name, amount: round2(r.closing), group: "Expenditure", account });
    }
  });
  const byLabel = (a: StatementLineOut, b: StatementLineOut) => a.label.localeCompare(b.label);
  income.sort(byLabel);
  expenditure.sort(byLabel);
  const totalIncome = round2(income.reduce((s, l) => s + l.amount, 0));
  const totalExpenditure = round2(expenditure.reduce((s, l) => s + l.amount, 0));
  const surplus = round2(totalIncome - totalExpenditure);

  // Members ------------------------------------------------------------------------------------
  let dues = 0;
  let advances = 0;
  let statementsNet = 0;
  input.statements.forEach((st) => {
    const closing = yearOver ? st.closingDue : st.dueAsOfToday;
    statementsNet += closing;
    if (closing > 0) dues += closing;
    else advances -= closing;
  });
  const booksNet = round2(balances.get("members")?.closing || 0);
  const unlinked = round2(booksNet - statementsNet);
  const notLinked = counted.filter(
    (t) =>
      Number(t.amount) &&
      !inLedgers.has(t.id) &&
      (t.transactionType === "income" ? duesPart(t) > 0 : headAccount(chart, "expense", t.expenseType || "", duesHeads) === "members"),
  );

  // Balance sheet -----------------------------------------------------------------------------------
  const liabilities: StatementLineOut[] = [];
  const assets: StatementLineOut[] = [];
  const order = Object.keys(SYSTEM_ACCOUNTS);
  const banks = bankAccounts(chart).map((b) => bankLedger(b.id));
  const reserveAt = order.indexOf("reserveFund");
  const rank = (id: string) => {
    // The Reserve Fund's parts together: general first, then in the order of the bye-law.
    if (id.startsWith(RESERVE_PREFIX)) {
      const at = RESERVE_ORDER.findIndex((name) => name.test(id.slice(RESERVE_PREFIX.length)));
      return reserveAt + 0.2 + (at < 0 ? RESERVE_ORDER.length : at) / 100;
    }
    // Then the other funds: sinking, repairs, the rest.
    if (id.startsWith("fund:")) {
      const fund = chart?.funds?.[id.slice(5)];
      if (isOwnReserveFund(fund)) return reserveAt + 0.1;
      return reserveAt + 0.5 + (fund?.kind === "sinking" ? 0 : fund?.kind === "repair" ? 0.01 : 0.02);
    }
    // Bank accounts together, in the order they were added.
    if (id.startsWith("bank:")) return order.indexOf("bank") + (banks.includes(id) ? banks.indexOf(id) / 1000 : 0.5);
    if (id.startsWith("custom:")) return 100;
    const i = order.indexOf(id);
    return i < 0 ? 200 : i;
  };
  // The society's own funds and accounts in the order they were added, like the list of assets.
  const added = (id: string) =>
    (id.startsWith("fund:") ? chart?.funds?.[id.slice(5)]?.createdAt : id.startsWith("custom:") ? chart?.custom?.[id.slice(7)]?.createdAt : undefined) ??
    Number.MAX_SAFE_INTEGER;
  const inOrder = (a: string, b: string) => rank(a) - rank(b) || added(a) - added(b);
  Array.from(balances.entries())
    .filter(([, r]) => r.info.type !== "income" && r.info.type !== "expense")
    .sort((a, b) => inOrder(a[0], b[0]) || a[1].info.name.localeCompare(b[1].info.name))
    .forEach(([account, r]) => {
      if (account === "members" || account === "generalFund") return;
      if (Math.abs(r.closing) < 0.005 && Math.abs(r.opening) < 0.005) return;
      const line = { key: account, label: r.info.name, group: r.info.group, account };
      // The gap between the sides stands on the side that is short.
      if (account === "openingDifference" && r.closing < 0) liabilities.push({ ...line, amount: -r.closing });
      else if (isDebitNature(r.info.type)) assets.push({ ...line, amount: r.closing });
      else liabilities.push({ ...line, amount: round2(-r.closing) });
    });
  const membersAt = assets.findIndex((l) => l.group === "Cash and bank");
  const memberLines: StatementLineOut[] = [];
  if (dues > 0.004) {
    memberLines.push({ key: "membersDues", label: "Members' dues (arrears)", amount: round2(dues), group: "Members", account: "members" });
  }
  assets.splice(membersAt < 0 ? assets.length : membersAt, 0, ...memberLines);
  if (unlinked > 0.004) {
    assets.splice(membersAt < 0 ? assets.length : membersAt + memberLines.length, 0, {
      key: "membersUnlinked",
      label: "Member debits not linked to a member",
      amount: unlinked,
      group: "Members",
      account: "members",
    });
  }
  if (advances > 0.004) {
    liabilities.push({ key: "membersAdvance", label: "Advances from members", amount: round2(advances), group: "Members", account: "members" });
  }
  if (unlinked < -0.004) {
    liabilities.push({
      key: "membersUnlinked",
      label: "Receipts not linked to a member",
      amount: round2(-unlinked),
      group: "Members",
      account: "members",
      note: "Dues receipts whose member name doesn't match a member. Link them in Transactions.",
    });
  }
  // Accumulated surplus: last year's balance + this year's result (less
  // anything an adjustment took straight out of it).
  const generalFundMoved = balances.get("generalFund")?.closing || 0;
  liabilities.push({
    key: "generalFund",
    label: "Income & expenditure account",
    amount: round2(openingGeneralFund + surplus - generalFundMoved),
    group: "Capital",
    note: `Opening ${formatSigned(openingGeneralFund)}, ${surplus >= 0 ? "add surplus" : "less deficit"} ${formatSigned(Math.abs(surplus))}`,
  });
  const totalLiabilities = round2(liabilities.reduce((s, l) => s + l.amount, 0));
  const totalAssets = round2(assets.reduce((s, l) => s + l.amount, 0));

  // Funds ------------------------------------------------------------------------------------
  const fundLine = (id: string, account: string, name: string) => {
    const r = balances.get(account);
    const back = (when: Posting["takenBack"]) =>
      Math.max(round2(postings.reduce((sum, p) => (p.takenBack === when ? p.lines.reduce((s, l) => (l.account === account ? s + l.amount : s), sum) : sum), 0)), 0);
    // A cheque of the year that came back is as if it had not come in.
    const cameBack = Math.min(back("year"), r?.credit || 0);
    const earlier = back("earlier");
    return {
      id,
      account,
      name,
      opening: round2(-(r?.opening || 0)),
      added: round2((r?.credit || 0) - cameBack),
      used: round2((r?.debit || 0) - cameBack),
      ...(earlier > 0 ? { takenBack: earlier } : {}),
      closing: round2(-(r?.closing || 0)),
    };
  };
  const funds = [
    ...Array.from(balances.keys())
      .filter(isReserveAccount)
      .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
      .map((account) => fundLine(account, account, accountInfo(account, chart).name)),
    ...Object.entries(chart?.funds || {})
      .sort(([a], [b]) => inOrder(`fund:${a}`, `fund:${b}`))
      .map(([id, f]) => fundLine(id, `fund:${id}`, f.name)),
  ];

  // Trial balance -------------------------------------------------------------------------------
  const trial = Array.from(balances.values())
    .filter((r) => Math.abs(r.closing) > 0.004)
    .sort((a, b) => a.info.group.localeCompare(b.info.group) || a.info.name.localeCompare(b.info.name))
    .map((r) => ({ info: r.info, debit: r.closing > 0 ? r.closing : 0, credit: r.closing < 0 ? -r.closing : 0 }));
  if (Math.abs(openingGeneralFund) > 0.004) {
    trial.push({
      info: { ...accountInfo("generalFund", chart), name: "Income & expenditure account (opening)" },
      debit: openingGeneralFund < 0 ? -openingGeneralFund : 0,
      credit: openingGeneralFund > 0 ? openingGeneralFund : 0,
    });
  }

  // Checks -------------------------------------------------------------------------------------
  const checks: AccountsResult["checks"] = [];
  if (Math.abs(openingDifference) > 0.004) {
    checks.push({
      tone: "warning",
      title: "Last year's balance sheet doesn't agree",
      text: `The two sides of last year's balance sheet don't agree: its ${openingDifference > 0 ? "assets" : "liabilities"} are ${formatSigned(
        Math.abs(openingDifference),
      )} more. An amount is missing or wrong in “Last year's figures”; until it is put right, the balance sheet shows this as “Difference in opening balances”.`,
      page: "last-year",
    });
  }
  // Members' money is income through what they are charged. Without charges it is only an advance.
  const paidByMembers = round2(
    counted.reduce((sum, t) => (t.transactionType === "income" && isDuesReceipt(t, duesHeads) ? sum + (t.type === "debit" ? -1 : 1) * duesPart(t) : sum), 0),
  );
  if (!charged.size && paidByMembers > Math.max(membersOpening, 0) + 0.004) {
    checks.push({
      tone: "warning",
      title: "Nothing is charged to the members",
      text: `Members paid ${formatSigned(paidByMembers)} this year, but nothing is charged to them, so none of it counts as income: the balance sheet has it as an advance. Enter what they have to pay (maintenance and so on) in Bills → Charges & interest.`,
      page: "demands",
    });
  }
  const contra = balances.get("contra")?.closing || 0;
  if (Math.abs(contra) > 0.004) {
    const single = withoutOtherSide(counted);
    const named = single.slice(0, 3).map((t) => {
      const cash = !bankIdOf(t);
      return `${formatSigned(Number(t.amount))} of ${formatDate(t.date)}, ${
        movedOut(t) ? `taken out of ${cash ? "cash" : "the bank"}` : `put into ${cash ? "cash" : "the bank"}`
      }`;
    });
    checks.push({
      tone: "warning",
      title: "Money moved between cash and bank is entered only once",
      text: named.length
        ? `${named.join("; ")}${single.length > named.length ? `; and ${single.length - named.length} more` : ""}: the other side is missing. Enter it under Contra, with the same date and amount: ${
            single.every(movedOut) ? "in Add income, where it was put in" : single.some(movedOut) ? "in Add income where it was put in, in Add expense where it came from" : "in Add expense, where it came from"
          }.`
        : `${formatSigned(Math.abs(contra))} was ${contra > 0 ? "taken out of" : "put into"} cash or bank without its other side. Look at the Contra entries: the two sides of a transfer have the same amount.`,
      page: "transactions",
    });
  }
  balances.forEach((r, account) => {
    if (["cash", "members", "contra", "openingDifference"].includes(account) || r.closing > -0.005) return;
    if (r.info.type !== "asset") return;
    checks.push({
      tone: "warning",
      title: `${r.info.name} is less than nothing`,
      text:
        account === "investments"
          ? `Investments come to ${formatSigned(r.closing)}: more was received from closed FDs than put into FDs. Enter the FDs held on the first day as investments in “Last year's figures”, and enter the interest under “${FD_INTEREST_HEAD}”, not “F.D. Closed”.`
          : isBankLedger(account) && banks.length > 1
            ? `${r.info.name} comes to ${formatSigned(r.closing)}. Its opening balance may be missing (Cash & bank), or an entry may be in the wrong bank account.`
            : `${r.info.name} comes to ${formatSigned(r.closing)}. An opening balance is probably missing (Last year's figures).`,
      page: "last-year",
    });
  });
  // The same on the other side: more paid back, or taken out, than there was.
  balances.forEach((r, account) => {
    if (r.info.type !== "liability" || r.closing < 0.005) return;
    checks.push({
      tone: "warning",
      ...(account === "tdsPayable"
        ? {
            title: "More TDS paid than taken off",
            text: `${formatSigned(r.closing)} more TDS was paid than was taken off payments. Enter the TDS in the payment it was taken off (Add expense, TDS), or, if it was last year's, as an unpaid amount in “Last year's figures”. If it is interest or a late fee, enter that part as an expense of its own, not under “TDS Paid”.`,
            page: "transactions" as const,
          }
        : {
            title: `${r.info.name} is less than nothing`,
            text: `“${r.info.name}” comes to ${formatSigned(-r.closing)}: more was paid back than the society owed. An opening balance is probably missing (Last year's figures).`,
            page: "last-year" as const,
          }),
    });
  });
  funds.forEach((f) => {
    if (f.closing > -0.005) return;
    checks.push({
      tone: "warning",
      title: `${f.name} is less than nothing`,
      text: `${formatSigned(-f.closing)} more was taken out of “${f.name}” than it holds. ${
        isBadDebts(f.name)
          ? "Enter that amount as a provision for bad and doubtful debts in Adjustments, or undo the write-off in the member's ledger and enter it again."
          : "What a fund can't bear is an expense of the year: in Adjustments, meet less from the fund, or enter what it held on the first day in “Last year's figures”."
      }`,
      page: "adjustments",
    });
  });
  // Collected for a fund the society has, but counted as income, and the year sets nothing aside for it.
  const setAside = new Set(
    postings.flatMap((p) => (p.source === "journal" ? p.lines.filter((l) => l.amount < 0 && accountInfo(l.account, chart).type === "fund").map((l) => l.account) : [])),
  );
  income.forEach((l) => {
    const words = fundWords(l.label);
    const fund = words && Object.entries(chart?.funds || {}).find(([, f]) => fundWords(f.name) === words);
    if (!fund || l.amount < 0.005 || setAside.has(`fund:${fund[0]}`)) return;
    checks.push({
      tone: "info",
      title: `“${l.label}” is counted as income, not in the fund`,
      text: `${formatSigned(l.amount)} collected as “${l.label}” counts as this year's income. Money collected for a fund belongs to the fund: choose “${fund[1].name}” beside it in Income & expense heads. If your auditor shows it as income, leave it.`,
      page: "heads",
    });
  });
  // A head that comes to less than nothing: usually last year's outstanding
  // amount, turned around on the first day and not settled under the head since.
  balances.forEach((r, account) => {
    const expense = r.info.type === "expense";
    if (!expense && r.info.type !== "income") return;
    const amount = expense ? r.closing : -r.closing;
    if (amount > -0.005) return;
    const turned = postings
      .filter((p) => p.source === "opening-reversal")
      .reduce((sum, p) => sum + p.lines.filter((l) => l.account === account).reduce((x, l) => x + l.amount, 0), 0);
    const broughtIn = round2(expense ? -turned : turned);
    /** What it is entered under now. */
    const under = isFdInterest(r.info.name) ? FD_INTEREST_HEAD : r.info.name;
    const shows = `“${r.info.name}” comes to ${formatSigned(amount)} ${yearOver ? "for the year" : "so far"}.`;
    checks.push(
      broughtIn > 0.004
        ? {
            tone: yearOver ? "warning" : "info",
            title: `${r.info.name} is less than nothing`,
            text: `${shows} Last year's ${expense ? "unpaid" : "not yet received"} ${formatSigned(broughtIn)} was brought into this year, and less than that ${
              yearOver ? "was" : "has been"
            } ${expense ? "paid" : "received"} ${under === r.info.name ? "under this head" : "as interest on deposits"}. Enter the ${expense ? "payment" : "receipt"} under “${under}”; if it is still ${
              expense ? "unpaid" : "not received"
            } on the last day, add it again in Adjustments.`,
          }
        : {
            tone: "warning",
            title: `${r.info.name} is less than nothing`,
            text: `${shows} More was taken off this head (a refund, a reversed entry or an adjustment) than was entered under it. Check its ledger.`,
          },
    );
  });
  // Last year's unpaid amounts: what is still to be done about them.
  const owed = unpaid.filter((u) => u.left > 0.004);
  const notSplit = owed.find((u) => u.account === "payables" && !u.for);
  if (notSplit) {
    checks.push({
      tone: "warning",
      title: "Last year's unpaid expenses: what were they for?",
      text: `${formatSigned(notSplit.left)} of last year's outstanding expenses isn't for any expense. Choose what it was for in “Last year's figures”, or enter its payment under “${OTHER_UNPAID}”; under another head the payment would count as this year's expense. Until it is paid it stays in the balance sheet.`,
      page: "last-year",
    });
  }
  // The others turn around on the first day by the head they are for. Without one nothing takes them off.
  const forNoHead = (["accruedIncome", "prepaid", "incomeInAdvance"] as const).flatMap((account) => {
    const typed = Object.values(input.opening || {}).reduce((sum, o) => (o.account === account && !o.head ? sum + (Number(o.amount) || 0) : sum), 0);
    const r = balances.get(account);
    const left = Math.min(typed, isDebitNature(accountInfo(account, chart).type) ? r?.closing || 0 : -(r?.closing || 0));
    return left > 0.004 ? [`${formatSigned(left)} of ${accountInfo(account, chart).name.toLowerCase()}`] : [];
  });
  if (forNoHead.length) {
    checks.push({
      tone: "warning",
      title: "Amounts of last year: what were they for?",
      text: `${forNoHead.join(", ")} in last year's balance sheet isn't for any income or expense. Choose what it was for in “Last year's figures”: otherwise it counts again this year, and stays in the balance sheet.`,
      page: "last-year",
    });
  }
  const named = owed.filter((u) => u !== notSplit);
  if (yearOver && named.length) {
    checks.push({
      tone: "info",
      title: "Still unpaid from last year",
      text: `Still unpaid from last year: ${named
        .map((u) => `${u.head} ${formatSigned(u.left)}`)
        .join("; ")}. It stays in the balance sheet and goes on into next year. If it was paid, enter the payment in “Add expense”; if it needn't be paid any more, press “Not payable” in “Last year's figures”.`,
    });
  }
  owed.forEach((u) => {
    if (u === notSplit) return;
    /** This year's unpaid amount of the same kind in an adjustment. */
    const again = (p: Posting) => {
      const isFor = p.lines.some((l) => l.account === u.for && l.amount > 0);
      return p.lines.reduce((x, l) => (l.account === u.account && l.amount < 0 && (!u.for || (l.head ? l.head === u.for : isFor)) ? x - l.amount : x), 0);
    };
    const now = postings.filter((p) => p.source === "journal").reduce((sum, p) => sum + again(p), 0);
    if (now < 0.005) return;
    checks.push({
      tone: "info",
      title: `“${u.head}” is unpaid for two years`,
      text: `“${u.head}” is unpaid twice: ${formatSigned(u.left)} from last year and ${formatSigned(now)} for this year (Adjustments). That is right when neither bill was paid. If it is the same bill, delete the adjustment: last year's amount stays in the balance sheet by itself.`,
    });
  });
  // Last year's dues entered as one amount: nothing takes them off but money entered for them.
  const toCome = yearOver ? Array.from(balances.values()).filter((r) => isDuesInOneAmount(r.info) && r.opening > 0.004 && r.closing > 0.004) : [];
  if (toCome.length) {
    checks.push({
      tone: "info",
      title: "Last year's dues still to come in",
      text: `${toCome.map((r) => `${formatSigned(r.closing)} of last year's “${r.info.name}”`).join(", ")} ${toCome.length > 1 ? "are" : "is"} still to come in. If it was received this year, enter it in “Add income” under “${PREVIOUS_DUES_HEAD}”: it is then taken off here and shown with the year's income.`,
    });
  }
  const notInLastYear = income.find((l) => l.key === `inc:${PREVIOUS_DUES_HEAD}`)?.amount || 0;
  if (notInLastYear > 0.004) {
    checks.push({
      tone: "info",
      title: "Last year's dues that its balance sheet doesn't have",
      text: `${formatSigned(notInLastYear)} received under “${PREVIOUS_DUES_HEAD}” isn't in last year's balance sheet as members' dues, so it is counted as this year's income. If it should be there, enter it in “Last year's figures”.`,
    });
  }
  const cash = balances.get("cash")?.closing || 0;
  if (cash < -0.004) {
    checks.push({
      tone: "warning",
      title: "Cash in hand is less than nothing",
      text: `Cash in hand is negative (${formatSigned(cash)}). Some cash entries are missing or recorded as cash by mistake.`,
      page: "transactions",
    });
  }
  if (Math.abs(unlinked) > 0.004) {
    const named = notLinked.slice(0, 3).map(
      (t) =>
        `${t.transactionType === "expense" ? "Payment" : t.receiptNumber ? `Receipt no. ${t.receiptNumber}` : "Receipt"} of ${formatDate(t.date)}, ${formatSigned(
          Number(t.amount) || 0,
        )}${t.memberName && t.transactionType === "income" ? ` (${t.memberName})` : ""}`,
    );
    checks.push({
      tone: "warning",
      title: "Members' money in no member's account",
      text: named.length
        ? `${named.join("; ")}${notLinked.length > named.length ? `; and ${notLinked.length - named.length} more` : ""}: ${
            notLinked.length > 1 ? "these are" : "this is"
          } members' money, but in no member's account. Open the ${notLinked.length > 1 ? "entries" : "entry"} and choose the member. Until then the balance sheet has ${formatSigned(Math.abs(unlinked))} on a line of its own.`
        : `${formatSigned(Math.abs(unlinked))} of member ${unlinked < 0 ? "receipts" : "debits"} isn't in any member's account. It is shown separately in the balance sheet.`,
      page: "transactions",
    });
  }
  const tdsPayable = -(balances.get("tdsPayable")?.closing || 0);
  if (tdsPayable > 0.004) {
    checks.push({ tone: "warning", title: "TDS to be paid to the government", text: yearOver
        ? `TDS of ${formatSigned(tdsPayable)} was still owed to the government on the last day of the year. “Vendors & TDS” shows if it has been paid since.`
        : `TDS of ${formatSigned(tdsPayable)} deducted from payments hasn't been paid to the government yet.`, page: "vendors" });
  }
  if (Math.abs(unbalanced) > 0.004) {
    checks.push({
      tone: "warning",
      title: "An adjustment doesn't balance",
      text: `Adjustments don't balance by ${formatSigned(Math.abs(unbalanced))}. Fix the adjustment whose debits and credits differ.`,
      page: "adjustments",
    });
  }
  if (!Object.keys(input.opening || {}).length) {
    checks.push({
      tone: "info",
      title: "Last year's balance sheet isn't entered",
      text: "No opening balances entered besides cash, bank and members. Enter last year's balance sheet figures (funds, deposits, investments, assets) in “Last year's figures”.",
      page: "last-year",
    });
  }

  return {
    asOf,
    yearOver,
    postings,
    balances,
    income,
    expenditure,
    totalIncome,
    totalExpenditure,
    surplus,
    liabilities,
    assets,
    totalLiabilities,
    totalAssets,
    openingGeneralFund,
    openingDifference,
    members: { dues: round2(dues), advances: round2(advances), booksNet, statementsNet: round2(statementsNet), unlinked, notLinked },
    unpaid,
    funds,
    trial,
    checks,
  };
}

/**
 * Money of members that no member's ledger has: it can't be brought forward
 * with the members' dues, so it goes over on a line of its own. Left out, it
 * would turn into surplus.
 */
export function notLinkedForward(previous: AccountsResult): { account: string; amount: number } | null {
  const { unlinked } = previous.members;
  if (Math.abs(unlinked) < 0.005) return null;
  return { account: unlinked < 0 ? "notLinked" : "otherReceivables", amount: round2(Math.abs(unlinked)) };
}

/**
 * Last year's closing balance sheet as this year's opening items. Cash, bank
 * and members aren't among them: they come from the cash book and the
 * members' ledgers. Outstanding, prepaid and accrued amounts are listed by
 * the adjustment that made them, so none counts again next year; and what
 * was already unpaid when the year began, by the expense it was for.
 */
export function closingAsOpening(
  previous: AccountsResult,
  journals?: Record<string, Omit<Journal, "id">> | null,
): OpeningBalanceItem[] {
  const items: OpeningBalanceItem[] = [];
  const skip = new Set(["cash", "members", "contra", "generalFund"]);
  previous.balances.forEach((row, account) => {
    if (skip.has(account) || isBankLedger(account)) return;
    if (row.info.type === "income" || row.info.type === "expense") return;
    const natural = isDebitNature(row.info.type) ? row.closing : -row.closing;
    if (Math.abs(natural) < 0.005) return;
    let rest = natural;
    previous.unpaid.forEach((u) => {
      if (u.account !== account || !u.for || !(u.left > 0.004)) return;
      items.push({ account, amount: u.left, head: u.for, note: u.note || "From an earlier year" });
      rest = round2(rest - u.left);
    });
    if ((ACCRUAL_ACCOUNTS as readonly string[]).includes(account)) {
      Object.values(journals || {}).forEach((j) => {
        if (!j.reverseNextYear) return;
        const lines = j.lines || [];
        const other = lines.find((l) => l.account.startsWith("inc:") || l.account.startsWith("exp:"));
        lines
          .filter((l) => l.account === account)
          .forEach((l) => {
            const amount = isDebitNature(row.info.type)
              ? (Number(l.debit) || 0) - (Number(l.credit) || 0)
              : (Number(l.credit) || 0) - (Number(l.debit) || 0);
            if (Math.abs(amount) < 0.005) return;
            items.push({ account, amount: round2(amount), head: l.head || other?.account || null, note: j.narration || "" });
            rest -= amount;
          });
      });
    }
    if (Math.abs(rest) >= 0.005) items.push({ account, amount: round2(rest), head: null, note: "" });
  });
  const notLinked = notLinkedForward(previous);
  if (notLinked) items.push({ ...notLinked, head: null, note: "" });
  return items;
}

/** Accounts whose opening balance isn't what last year's books closed with. */
export function openingDifferences(
  previous: AccountsResult,
  opening: Record<string, OpeningBalanceItem> | null | undefined,
  chart?: ChartConfig,
): Array<{ account: string; name: string; opening: number; lastClosing: number }> {
  const sum = (items: OpeningBalanceItem[]) => {
    const totals = new Map<string, number>();
    items.forEach((o) => o.account && totals.set(o.account, round2((totals.get(o.account) || 0) + (Number(o.amount) || 0))));
    return totals;
  };
  const last = sum(closingAsOpening(previous));
  // The Income & Expenditure account is compared by itself (closingGeneralFund).
  const now = sum(Object.values(opening || {}).filter((o) => o.account !== "generalFund"));
  return Array.from(new Set([...last.keys(), ...now.keys()]))
    .map((account) => ({
      account,
      name: accountInfo(account, chart).name,
      opening: now.get(account) || 0,
      lastClosing: last.get(account) || 0,
    }))
    .filter((d) => Math.abs(d.opening - d.lastClosing) > 0.004);
}

/**
 * Cash, each bank account and the members (dues less advances): what this
 * year started with against what last year's books closed with. They aren't
 * opening balance items (see openingDifferences) but come from the cash
 * book and the members' ledgers. While one of them differs, the balance of
 * the Income & Expenditure account brought forward isn't last year's.
 */
export function openingBookDifferences(
  previous: AccountsResult,
  current: AccountsResult,
  chart?: ChartConfig,
): Array<{ account: string; name: string; opening: number; lastClosing: number }> {
  const fromBooks = (account: string) => account === "cash" || account === "members" || isBankLedger(account);
  const accounts = new Set([...previous.balances.keys(), ...current.balances.keys()].filter(fromBooks));
  // As the cash book has it: last year kept as one bank account, and this
  // year's openings share its closing between several, is no difference.
  const lastBanks: Record<string, number> = { bank: 0 };
  previous.balances.forEach((b, account) => {
    if (isBankLedger(account)) lastBanks[account] = b.closing;
  });
  const nowBanks: Record<string, number> = { bank: 0 };
  current.balances.forEach((b, account) => {
    if (isBankLedger(account) && (account === "bank" || Math.abs(b.opening) > 0.004)) nowBanks[account] = b.opening;
  });
  const shared = !Object.keys(openingsFromLastYear(nowBanks, lastBanks)).length;
  return Array.from(accounts)
    .filter((account) => !(shared && isBankLedger(account)))
    .map((account) => ({
      account,
      name: account === "members" ? "Members' dues less advances" : accountInfo(account, chart).name,
      opening: current.balances.get(account)?.opening || 0,
      // What no member's ledger has comes as an item of its own (closingAsOpening).
      lastClosing: round2((previous.balances.get(account)?.closing || 0) - (account === "members" ? previous.members.unlinked : 0)),
    }))
    .filter((d) => Math.abs(d.opening - d.lastClosing) > 0.004);
}

/**
 * A year's books are kept in the app: it has income or expenditure of its
 * own. A year that was only created, or holds nothing but opening figures,
 * has no closing balances to bring forward and no figures to compare with.
 */
export const hasBooks = (result: AccountsResult | null | undefined): result is AccountsResult =>
  !!result && result.income.length + result.expenditure.length > 0;

/** The balance of the Income & Expenditure account a year closed with (as in its balance sheet). */
export const closingGeneralFund = (result: AccountsResult): number =>
  result.liabilities.find((l) => l.key === "generalFund")?.amount || 0;

/** The total printed on both sides of the balance sheet: a deficit stands on the assets' side there. */
export const balanceSheetTotal = (result: AccountsResult): number => round2(result.totalAssets + Math.max(-closingGeneralFund(result), 0));

function formatSigned(n: number) {
  const value = Math.round(n * 100) / 100;
  return `${value < 0 ? "−" : ""}₹${Math.abs(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Postings that touch `account`, with the running balance (debit-positive). */
export function accountLedger(result: AccountsResult, account: string, chart?: ChartConfig) {
  const r = result.balances.get(account);
  const asPrinted = printsAsLocked(chart);
  let balance = r?.opening || 0;
  const rows = result.postings
    .filter((p) => p.lines.some((l) => l.account === account))
    .map((p) => {
      const amount = round2(p.lines.filter((l) => l.account === account).reduce((s, l) => s + l.amount, 0));
      balance = round2(balance + amount);
      // Only the other side of the entry: the depreciation of several assets stands in each one's ledger without the rest.
      const facing = asPrinted ? [] : p.lines.filter((l) => l.account !== account && l.amount * amount < 0);
      const others = Array.from(new Set((facing.length ? facing : p.lines.filter((l) => l.account !== account)).map((l) => accountInfo(l.account, chart).name)));
      return { posting: p, debit: amount > 0 ? amount : 0, credit: amount < 0 ? -amount : 0, balance, others };
    });
  return { opening: r?.opening || 0, rows, closing: r?.closing || 0 };
}

// ---------------------------------------------------------------------------
// Fixed deposits
// ---------------------------------------------------------------------------

/** societies/{id}/fds/{id} */
export interface FixedDeposit {
  id: string;
  bank: string;
  number: string;
  principal: number;
  /** % a year. */
  rate: number;
  startDate: number;
  maturityDate: number;
  /** cumulative: interest added to the deposit; payout: paid out to the bank account. */
  payout: "cumulative" | "payout";
  /** The fund it is held for; RESERVE_FUND: the Reserve Fund, whose deposits' interest is the year's income. */
  fundId?: string | null;
  status: "active" | "closed";
  closedOn?: number | null;
  /** What was entered when it ended or was renewed, to be taken out again if that was a mistake (fdReopen.ts). */
  closedWith?: {
    yearId: string;
    entries?: string[] | null;
    journals?: string[] | null;
    renewedAs?: string | null;
    /** Its interest that was in the books by then: the rest was entered with its end. */
    counted?: number | null;
  } | null;
  note?: string;
}

/** A deposit's `fundId` when it is held for the Reserve Fund. */
export const RESERVE_FUND = "reserve";

const DAY = 86400000;

/** Value of a cumulative deposit on `date` (quarterly compounding, simple interest for part of a quarter). */
export function fdValue(fd: Pick<FixedDeposit, "principal" | "rate" | "startDate" | "maturityDate">, date: number): number {
  const end = Math.min(date, fd.maturityDate);
  if (end <= fd.startDate) return round2(fd.principal);
  const days = (end - fd.startDate) / DAY;
  const quarters = Math.floor(days / 91.25);
  const rest = days - quarters * 91.25;
  const compounded = fd.principal * Math.pow(1 + fd.rate / 400, quarters);
  return round2(compounded * (1 + (fd.rate / 100) * (rest / 365)));
}

/** The register of deposits as it is kept, the first to mature first. */
export const fixedDeposits = (records: Record<string, Omit<FixedDeposit, "id">> | null | undefined): FixedDeposit[] =>
  Object.entries(records || {})
    .map(([id, f]) => ({
      ...f,
      id,
      principal: Number(f.principal) || 0,
      rate: Number(f.rate) || 0,
      payout: f.payout === "payout" ? ("payout" as const) : ("cumulative" as const),
      status: f.status === "closed" ? ("closed" as const) : ("active" as const),
    }))
    .sort((a, b) => a.maturityDate - b.maturityDate);

/** The deposits a year's papers go by: a locked year keeps those it was locked with. */
export const fdsOfBooks = (chart: ChartConfig, today: FixedDeposit[]): FixedDeposit[] => (chart.audited ? fixedDeposits(chart.audited.fds) : today);

/** The deposits the society held on a date. */
export const fdsHeldOn = (fds: FixedDeposit[], date: number): FixedDeposit[] =>
  fds
    .filter((f) => f.startDate <= date && !(f.status === "closed" && (f.closedOn ?? 0) <= date))
    .sort((a, b) => a.startDate - b.startDate);

/** A deposit by its receipt, as balance sheets print it: "Receipt no. 12, 01/04/2020 to 01/04/2021". */
export const depositLabel = (fd: Pick<FixedDeposit, "number" | "bank" | "startDate" | "maturityDate">): string =>
  `${fd.number ? `Receipt no. ${fd.number}` : fd.bank || "Fixed deposit"}, ${formatDate(fd.startDate)} to ${formatDate(fd.maturityDate)}`;

export interface DepositsInBooks {
  items: Array<{ fd: FixedDeposit; amount: number }>;
  /** What the books have beyond the listed deposits. */
  rest: number;
}

/**
 * The deposits held on a date one by one, out of what the books hold as
 * investments: at the amount put in, or with the interest added so far,
 * whichever comes to the books' figure. The books may hold more (`rest`:
 * deposits not listed yet, interest added at another rate); null when there
 * is nothing to list, or the list comes to more than the books.
 */
export function depositsInBooks(fds: FixedDeposit[], date: number, inBooks: number): DepositsInBooks | null {
  const held = fdsHeldOn(fds, date);
  if (!held.length) return null;
  const at = (withInterest: boolean) =>
    held.map((fd) => ({ fd, amount: withInterest && fd.payout === "cumulative" ? fdValue(fd, date) : round2(Number(fd.principal) || 0) }));
  const total = (items: DepositsInBooks["items"]) => items.reduce((s, i) => s + i.amount, 0);
  const same = [at(false), at(true)].find((items) => Math.abs(total(items) - inBooks) < 1);
  if (same) return { items: same, rest: 0 };
  const rest = round2(inBooks - total(at(false)));
  return rest > 0 ? { items: at(false), rest } : null;
}

/**
 * Whether what the books hold beyond the amounts put into these deposits can
 * be interest they added to them: not less than nothing, and not more than
 * the deposits can have earned by that day (with some room, as banks count a
 * little differently; without a rate, at 10%).
 */
export function canBeInterest(held: FixedDeposit[], date: number, more: number): boolean {
  if (more < 0) return false;
  const earned = held.reduce(
    (sum, f) => (f.payout === "cumulative" ? sum + fdValue({ ...f, rate: f.rate || 10 }, date) - (Number(f.principal) || 0) : sum),
    0,
  );
  return more <= earned * 1.2 + 1;
}

/**
 * What the year's growing deposits earned, one by one: the account it goes to
 * (the year's income, or the fund a deposit is held for) and the amount. A
 * deposit that ended or was renewed in the year had its interest entered then.
 */
export function depositInterest(
  fds: FixedDeposit[],
  year: { start: number; end: number },
  chart?: ChartConfig,
): Array<{ fd: FixedDeposit; account: string; amount: number }> {
  return fds.flatMap((fd) => {
    if (fd.status === "closed" && (fd.closedOn || 0) < year.end) return [];
    const amount = fdInterestBetween(fd, year.start, year.end);
    if (!(amount > 0)) return [];
    const account = fd.fundId && chart?.funds?.[fd.fundId] ? `fund:${fd.fundId}` : headAccount(chart, "income", FD_INTEREST_HEAD, []);
    return [{ fd, account, amount }];
  });
}

/** The same, added up for each account. */
export function interestBuiltUp(fds: FixedDeposit[], year: { start: number; end: number }, chart?: ChartConfig): Array<[string, number]> {
  const to = new Map<string, number>();
  depositInterest(fds, year, chart).forEach(({ account, amount }) => to.set(account, round2((to.get(account) || 0) + amount)));
  return Array.from(to.entries());
}

/** The adjustment that adds it. */
export const FD_ACCRUAL_PRESET = "fd-interest";

/** Interest that built up on a cumulative deposit between two dates. */
export function fdInterestBetween(fd: FixedDeposit, from: number, to: number): number {
  if (fd.payout !== "cumulative") return 0;
  const a = Math.max(from, fd.startDate);
  const b = Math.min(to, fd.maturityDate);
  if (b <= a) return 0;
  return round2(fdValue(fd, b) - fdValue(fd, a));
}
