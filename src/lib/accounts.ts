/**
 * Final accounts from the books: every entry, member charge, opening
 * balance and year-end adjustment becomes a double entry (debits = credits),
 * and the Income & Expenditure account, Balance Sheet and Trial Balance are
 * read off the account balances.
 *
 * Accounts:
 *   inc:<head>   income head (Income & Expenditure)
 *   exp:<head>   expense head (Income & Expenditure)
 *   fund:<id>    a fund (sinking, repairs, reserve …)
 *   custom:<id>  an asset or liability the society adds
 *   bank         the bank account; bank:<id> for each one added (banks.ts)
 *   cash, members, investments, … see SYSTEM_ACCOUNTS
 *
 * Where a head goes is set per society (Accounts → Setup); by default every
 * head is income or expenditure under its own name, except the heads that
 * move money between balance-sheet items (member dues, shares, fixed
 * deposits, deposits, contra).
 */
import {
  type BankAccountDef,
  REMOVED_BANK,
  bankAccounts,
  bankIdOf,
  bankLedger,
  isBankLedger,
} from "@/lib/banks";
import {
  ADVANCE_REFUND_EXPENSE_TYPE,
  INTEREST_HEAD_ID,
  INTEREST_HEAD_NAME,
  type DemandHead,
  type DuesTransaction,
  type MemberStatement,
  countedIncomeHeads,
  isDuesReceipt,
} from "@/lib/memberDues";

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
  contra: { name: "Contra (cash ↔ bank transfers)", type: "asset", group: "Suspense" },
  shareCapital: { name: "Share capital", type: "liability", group: "Capital" },
  depositsReceived: { name: "Deposits received", type: "liability", group: "Deposits received" },
  payables: { name: "Outstanding expenses and creditors", type: "liability", group: "Current liabilities" },
  tdsPayable: { name: "TDS payable to the government", type: "liability", group: "Current liabilities" },
  incomeInAdvance: { name: "Income received in advance", type: "liability", group: "Current liabilities" },
  generalFund: { name: "Income & expenditure account", type: "equity", group: "Capital" },
};

/** Accounts whose opening items can reverse themselves on the first day. */
export const ACCRUAL_ACCOUNTS = ["payables", "prepaid", "accruedIncome", "incomeInAdvance"] as const;

export interface FundDef {
  name: string;
  kind?: "sinking" | "repair" | "reserve" | "other";
  note?: string;
  createdAt?: number;
}

export interface CustomAccountDef {
  name: string;
  side: "asset" | "liability";
  note?: string;
  createdAt?: number;
}

/** societies/{id}/accounts */
export interface ChartConfig {
  /** headKey(kind, name) → account id, or "ie" (income/expenditure under its own name). */
  heads?: Record<string, string>;
  funds?: Record<string, FundDef>;
  custom?: Record<string, CustomAccountDef>;
  /** Only when the society has more than one bank account (see banks.ts). */
  banks?: Record<string, BankAccountDef>;
}

/** The setup a year's books use: frozen with the lock, else the society's. */
export function chartOfYear(
  year: { lock?: unknown; chartSnapshot?: ChartConfig | null } | null | undefined,
  society: ChartConfig | null | undefined,
): ChartConfig {
  return (year?.lock && year.chartSnapshot) || society || {};
}

/** financialYears/{id}/openingBalances/{itemId} */
export interface OpeningBalanceItem {
  account: string;
  /** In the account's own direction (an asset's debit, a liability's credit). */
  amount: number;
  /** Accruals: the income/expense head it belongs to (reversed on day one). */
  head?: string | null;
  note?: string;
}

export interface JournalLine {
  account: string;
  debit: number;
  credit: number;
}

/** financialYears/{id}/journals/{id} */
export interface Journal {
  id: string;
  date: number;
  narration: string;
  lines: JournalLine[];
  preset?: string;
  /** Outstanding / prepaid / accrued items: reversed at the start of next year. */
  reverseNextYear?: boolean;
  createdAt?: number;
  byEmail?: string;
}

export type HeadKind = "income" | "expense" | "demand";

/** Database-safe key for a head ("." and "/" are not allowed in keys). */
export const headKey = (kind: HeadKind, name: string) =>
  encodeURIComponent(`${kind}:${name}`).replace(/\./g, "%2E");

const round2 = (n: number) => Math.round(n * 100) / 100;

export const FD_HEADS = { placed: "Fixed Deposit", closed: "F.D. Closed" };
export const TDS_PAID_HEAD = "TDS Paid";
/** Money a member pays for shares: share capital, not income. */
export const SHARES_HEAD = "Shares Fee";
const isSharesHead = (name: string) => name.trim().toLowerCase() === SHARES_HEAD.toLowerCase();

/** Default account of a head. */
export function defaultHeadAccount(kind: HeadKind, name: string): string {
  if (kind === "income") {
    if (name === FD_HEADS.closed) return "investments";
    if (name === "Contra") return "contra";
    if (isSharesHead(name)) return "shareCapital";
    return "ie";
  }
  if (kind === "expense") {
    if (name === ADVANCE_REFUND_EXPENSE_TYPE) return "members";
    if (name === FD_HEADS.placed) return "investments";
    if (name === "Electric Deposit") return "depositsPaid";
    if (name === "Contra") return "contra";
    if (name === TDS_PAID_HEAD) return "tdsPayable";
    return "ie";
  }
  // Charged to members as a demand first: still share capital.
  return isSharesHead(name) ? "shareCapital" : "ie";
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
  const set = chart?.heads?.[headKey(kind, name)] || defaultHeadAccount(kind, name);
  if (set === "ie") return kind === "expense" ? `exp:${name || "Other expenses"}` : `inc:${name || "Other income"}`;
  return set;
}

export function accountInfo(id: string, chart?: ChartConfig): AccountInfo {
  if (id.startsWith("inc:")) return { id, name: id.slice(4), type: "income", group: "Income" };
  if (id.startsWith("exp:")) return { id, name: id.slice(4), type: "expense", group: "Expenditure" };
  if (id.startsWith("fund:")) {
    const f = chart?.funds?.[id.slice(5)];
    return { id, name: f?.name || "Fund (removed)", type: "fund", group: "Funds" };
  }
  if (id.startsWith("custom:")) {
    const c = chart?.custom?.[id.slice(7)];
    return {
      id,
      name: c?.name || "Account (removed)",
      type: c?.side === "liability" ? "liability" : "asset",
      group: c?.side === "liability" ? "Other liabilities" : "Other assets",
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
  return s ? { id, ...s } : { id, name: id, type: "asset", group: "Other assets" };
}

/** Assets and expenses grow with debits; the rest with credits. */
export const isDebitNature = (type: AccountType) => type === "asset" || type === "expense";

/** Every account a head, adjustment or opening item can use. */
export function accountChoices(chart?: ChartConfig, opts: { members?: boolean } = {}): AccountInfo[] {
  const list: AccountInfo[] = [];
  Object.keys(SYSTEM_ACCOUNTS).forEach((id) => {
    if (id === "generalFund" || id === "bank" || id === "cash") return;
    if (id === "members" && !opts.members) return;
    list.push(accountInfo(id, chart));
  });
  Object.keys(chart?.funds || {}).forEach((id) => list.push(accountInfo(`fund:${id}`, chart)));
  Object.keys(chart?.custom || {}).forEach((id) => list.push(accountInfo(`custom:${id}`, chart)));
  return list;
}

// ---------------------------------------------------------------------------
// Postings
// ---------------------------------------------------------------------------

export interface PostingLine {
  account: string;
  /** + debit, − credit. */
  amount: number;
}

export type PostingSource = "entry" | "charge" | "opening-reversal" | "journal";

export interface Posting {
  date: number;
  source: PostingSource;
  ref: string;
  narration: string;
  lines: PostingLine[];
}

export interface AccountsTransaction extends DuesTransaction {
  tdsAmount?: number | null;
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
  openingGeneralFund: number;
  members: { dues: number; advances: number; booksNet: number; statementsNet: number; unlinked: number };
  funds: Array<{ id: string; name: string; opening: number; added: number; used: number; closing: number }>;
  trial: Array<{ info: AccountInfo; debit: number; credit: number }>;
  checks: Array<{ tone: "warning" | "info"; text: string }>;
}

/** Account a member charge goes to (by the demand head that raised it). */
export function chargeAccountOf(demands: DemandHead[], chart?: ChartConfig) {
  const duesHeads = countedIncomeHeads(demands);
  const headName = new Map(demands.map((h) => [h.id, h.name]));
  return (headId?: string) => {
    const name = headId === INTEREST_HEAD_ID ? INTEREST_HEAD_NAME : headName.get(headId || "") || "Maintenance";
    return headAccount(chart, "demand", name, duesHeads);
  };
}

export function buildAccounts(input: AccountsInput): AccountsResult {
  const { chart, demands } = input;
  const yearOver = input.now >= input.yearEnd;
  const asOf = yearOver ? input.yearEnd - 1 : input.now;
  const duesHeads = countedIncomeHeads(demands);
  const postings: Posting[] = [];
  const opening = new Map<string, number>();
  const addOpening = (account: string, amount: number) =>
    opening.set(account, round2((opening.get(account) || 0) + amount));

  // Opening balances -----------------------------------------------------------
  addOpening("bank", Number(input.bankOpening) || 0);
  Object.entries(input.bankOpenings || {}).forEach(([id, amount]) => {
    if (Number(amount)) addOpening(bankLedger(id), Number(amount));
  });
  addOpening("cash", Number(input.cashOpening) || 0);
  let membersOpening = 0;
  input.statements.forEach((st) => (membersOpening += Number(st.openingDue) || 0));
  addOpening("members", round2(membersOpening));
  Object.entries(input.opening || {}).forEach(([id, item]) => {
    const amount = Number(item.amount) || 0;
    if (!item.account || !amount) return;
    const info = accountInfo(item.account, chart);
    addOpening(item.account, isDebitNature(info.type) ? amount : -amount);
    if (item.head && (ACCRUAL_ACCOUNTS as readonly string[]).includes(item.account)) {
      // Last year's accrual turns around on the first day, so this year's
      // payment or receipt of it doesn't count again.
      const sign = isDebitNature(info.type) ? 1 : -1;
      postings.push({
        date: input.yearStart,
        source: "opening-reversal",
        ref: id,
        narration: `Last year's ${info.name.toLowerCase()} turned around – ${accountInfo(item.head, chart).name}`,
        lines: [
          { account: item.head, amount: sign * amount },
          { account: item.account, amount: -sign * amount },
        ],
      });
    }
  });

  // Entries --------------------------------------------------------------------
  input.transactions.forEach((t) => {
    if (!yearOver && t.date > input.now) return;
    const amount = round2(Number(t.amount) || 0);
    if (!amount) return;
    const bankId = bankIdOf(t);
    const money = bankId ? bankLedger(bankId) : "cash";
    if (t.transactionType === "income") {
      const account = isDuesReceipt(t, duesHeads)
        ? "members"
        : headAccount(chart, "income", t.incomeType || "", duesHeads);
      const reversal = t.type === "debit";
      postings.push({
        date: t.date,
        source: "entry",
        ref: t.id,
        narration: `${reversal ? "Reversal" : "Receipt"}${t.receiptNumber ? ` ${t.receiptNumber}` : ""} – ${
          t.memberName || t.incomeType || "income"
        }`,
        lines: reversal
          ? [
              { account, amount },
              { account: money, amount: -amount },
            ]
          : [
              { account: money, amount },
              { account, amount: -amount },
            ],
      });
    } else {
      const account = headAccount(chart, "expense", t.expenseType || "", duesHeads);
      const tds = round2(Number(t.tdsAmount) || 0);
      const lines: PostingLine[] = [
        { account, amount: round2(amount + (tds > 0 ? tds : 0)) },
        { account: money, amount: -amount },
      ];
      if (tds > 0) lines.push({ account: "tdsPayable", amount: -tds });
      postings.push({
        date: t.date,
        source: "entry",
        ref: t.id,
        narration: `${t.expenseType || "Payment"}${t.reason ? ` – ${t.reason}` : ""}`,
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
  charged.forEach((amount, account) => {
    postings.push({
      date: input.yearStart,
      source: "charge",
      ref: account,
      narration: `Charged to members – ${accountInfo(account, chart).name}`,
      lines: [
        { account: "members", amount },
        { account, amount: -amount },
      ],
    });
  });

  // Adjustments ----------------------------------------------------------------------
  Object.entries(input.journals || {}).forEach(([id, j]) => {
    const lines: PostingLine[] = [];
    (j.lines || []).forEach((l) => {
      const amount = round2((Number(l.debit) || 0) - (Number(l.credit) || 0));
      if (l.account && amount) lines.push({ account: l.account, amount });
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

  // Opening general fund balances the opening balance sheet.
  let openingNet = 0;
  opening.forEach((amount) => (openingNet += amount));
  const openingGeneralFund = round2(openingNet);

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

  // Balance sheet -----------------------------------------------------------------------------------
  const liabilities: StatementLineOut[] = [];
  const assets: StatementLineOut[] = [];
  const order = Object.keys(SYSTEM_ACCOUNTS);
  const banks = bankAccounts(chart).map((b) => bankLedger(b.id));
  const rank = (id: string) => {
    if (id.startsWith("fund:")) return order.indexOf("shareCapital") + 0.5;
    // Bank accounts together, in the order they were added.
    if (id.startsWith("bank:")) return order.indexOf("bank") + (banks.includes(id) ? banks.indexOf(id) / 1000 : 0.5);
    if (id.startsWith("custom:")) return 100;
    const i = order.indexOf(id);
    return i < 0 ? 200 : i;
  };
  Array.from(balances.entries())
    .filter(([, r]) => r.info.type !== "income" && r.info.type !== "expense")
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[1].info.name.localeCompare(b[1].info.name))
    .forEach(([account, r]) => {
      if (account === "members" || account === "generalFund") return;
      if (Math.abs(r.closing) < 0.005 && Math.abs(r.opening) < 0.005) return;
      const line = { key: account, label: r.info.name, group: r.info.group, account };
      if (isDebitNature(r.info.type)) assets.push({ ...line, amount: r.closing });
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
  const funds = Object.entries(chart?.funds || {}).map(([id, f]) => {
    const r = balances.get(`fund:${id}`);
    return {
      id,
      name: f.name,
      opening: round2(-(r?.opening || 0)),
      added: round2(r?.credit || 0),
      used: round2(r?.debit || 0),
      closing: round2(-(r?.closing || 0)),
    };
  });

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
  const contra = balances.get("contra")?.closing || 0;
  if (Math.abs(contra) > 0.004) {
    checks.push({
      tone: "warning",
      text: `Contra entries don't pair up: ${formatSigned(Math.abs(contra))} ${
        contra > 0 ? "taken out of cash or bank" : "put into cash or bank"
      } without its other half. Each transfer needs both entries (out of one, into the other).`,
    });
  }
  balances.forEach((r, account) => {
    if (["cash", "members", "contra"].includes(account) || r.closing > -0.005) return;
    if (r.info.type !== "asset") return;
    checks.push({
      tone: "warning",
      text:
        account === "investments"
          ? `Investments come to ${formatSigned(r.closing)}: more was received from closed FDs than put into FDs. Enter the FDs held on the first day as the opening balance of investments (Setup), and enter FD interest under “F.D.R. Interest”, not “F.D. Closed”.`
          : isBankLedger(account) && banks.length > 1
            ? `${r.info.name} comes to ${formatSigned(r.closing)}. Its opening balance may be missing (Cash & bank), or an entry may be in the wrong bank account.`
            : `${r.info.name} comes to ${formatSigned(r.closing)}. An opening balance is probably missing (Setup).`,
    });
  });
  const cash = balances.get("cash")?.closing || 0;
  if (cash < -0.004) checks.push({ tone: "warning", text: `Cash in hand is negative (${formatSigned(cash)}). Some cash entries are missing or recorded as cash by mistake.` });
  if (Math.abs(unlinked) > 0.004) {
    checks.push({
      tone: "info",
      text: `${formatSigned(Math.abs(unlinked))} of member ${unlinked < 0 ? "receipts" : "debits"} isn't linked to any member (name not matching a member). It is shown separately in the balance sheet.`,
    });
  }
  const tdsPayable = -(balances.get("tdsPayable")?.closing || 0);
  if (tdsPayable > 0.004) {
    checks.push({ tone: "warning", text: `TDS of ${formatSigned(tdsPayable)} deducted from payments hasn't been paid to the government yet.` });
  }
  if (Math.abs(unbalanced) > 0.004) {
    checks.push({ tone: "warning", text: `Adjustments don't balance by ${formatSigned(Math.abs(unbalanced))}. Fix the adjustment whose debits and credits differ.` });
  }
  if (!Object.keys(input.opening || {}).length) {
    checks.push({
      tone: "info",
      text: "No opening balances entered besides cash, bank and members. Enter last year's balance sheet figures (funds, deposits, investments, assets) in Accounts → Setup.",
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
    members: { dues: round2(dues), advances: round2(advances), booksNet, statementsNet: round2(statementsNet), unlinked },
    funds,
    trial,
    checks,
  };
}

function formatSigned(n: number) {
  const value = Math.round(n * 100) / 100;
  return `${value < 0 ? "−" : ""}₹${Math.abs(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Postings that touch `account`, with the running balance (debit-positive). */
export function accountLedger(result: AccountsResult, account: string, chart?: ChartConfig) {
  const r = result.balances.get(account);
  let balance = r?.opening || 0;
  const rows = result.postings
    .filter((p) => p.lines.some((l) => l.account === account))
    .map((p) => {
      const amount = round2(p.lines.filter((l) => l.account === account).reduce((s, l) => s + l.amount, 0));
      balance = round2(balance + amount);
      const others = Array.from(new Set(p.lines.filter((l) => l.account !== account).map((l) => accountInfo(l.account, chart).name)));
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
  fundId?: string | null;
  status: "active" | "closed";
  closedOn?: number | null;
  note?: string;
}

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

/** Interest that built up on a cumulative deposit between two dates. */
export function fdInterestBetween(fd: FixedDeposit, from: number, to: number): number {
  if (fd.payout !== "cumulative") return 0;
  const a = Math.max(from, fd.startDate);
  const b = Math.min(to, fd.maturityDate);
  if (b <= a) return 0;
  return round2(fdValue(fd, b) - fdValue(fd, a));
}
