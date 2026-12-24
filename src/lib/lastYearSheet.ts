/**
 * Last year's balance sheet, typed once from its printed copy.
 *
 * Its closing figures are what this year's books start with, so they are
 * saved as this year's opening balances and nowhere else: each in the place
 * the rest of the app already reads it from. The "last year" column of the
 * balance sheet, the cash book, the opening balances of the Receipt &
 * Payment account and the ledgers can then never disagree.
 *
 *   Cash in hand        financialYears/{id}/cashOpeningBalance
 *   Bank accounts       financialYears/{id}/bankOpeningBalance, bankOpenings (banks.ts)
 *   Members             each member's own opening balance (memberDues.ts): only shown here
 *   Everything else     financialYears/{id}/openingBalances
 *   Income & Expenditure A/c: what makes the two sides equal, worked out
 */
import {
  ACCRUAL_ACCOUNTS,
  type ChartConfig,
  type FundDef,
  type OpeningBalanceItem,
  accountChoices,
  accountInfo,
  isDebitNature,
} from "@/lib/accounts";
import { type BankAccount, bankLedger, bankOpeningPath } from "@/lib/banks";

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;
const differ = (a: number, b: number) => Math.abs(a - b) > 0.004;

export type SheetSide = "liabilities" | "assets";

export interface SheetLine {
  /** Unique in the list: the account, or the saved item when an account has several. */
  id: string;
  side: SheetSide;
  group: string;
  label: string;
  /** What the saved item says about itself, e.g. "Water meter deposit". */
  note: string;
  account: string;
  /** Cash and bank: kept with the cash book. */
  bankId?: string;
  /** The saved opening balance, when there is one. */
  itemId?: string;
  /** Outstanding, prepaid …: can name the head it is for. */
  accrual: boolean;
  head: string;
  /** As saved now. */
  amount: number;
}

/** The order of the printed balance sheet. */
const GROUPS: Record<SheetSide, string[]> = {
  liabilities: ["Capital", "Reserve fund", "Funds", "Other liabilities", "Deposits received", "Current liabilities"],
  assets: ["Cash and bank", "Investments", "Deposits and advances", "Fixed assets", "Other assets", "Current assets", "Suspense"],
};

const isAccrual = (account: string) => (ACCRUAL_ACCOUNTS as readonly string[]).includes(account);

/** Every line the balance sheet can have, liabilities first, with what is saved for it now. */
export function lastYearSheet({
  chart,
  banks,
  openings,
  cashOpening,
  items,
}: {
  chart: ChartConfig;
  banks: BankAccount[];
  /** Opening balance of each bank account (banks.ts). */
  openings: Record<string, number>;
  cashOpening: number;
  items: Record<string, OpeningBalanceItem> | null | undefined;
}): SheetLine[] {
  const saved = new Map<string, Array<[string, OpeningBalanceItem]>>();
  Object.entries(items || {}).forEach((entry) => {
    const { account } = entry[1];
    if (account) saved.set(account, [...(saved.get(account) || []), entry]);
  });
  const choices = accountChoices(chart).map((c) => c.id);
  const ownAssets = choices.some((id) => id.startsWith("custom:") && accountInfo(id, chart).group === "Fixed assets");
  const accounts = Array.from(new Set([...choices, ...saved.keys()])).filter(
    (id) =>
      saved.has(id) ||
      // Not lines of a printed balance sheet: transfers under way, and the one figure for all
      // assets once they are listed one by one.
      (id !== "contra" && !(id === "fixedAssets" && ownAssets)),
  );

  const lineOf = (account: string, item?: [string, OpeningBalanceItem]): SheetLine => {
    const info = accountInfo(account, chart);
    return {
      id: item ? `item:${item[0]}` : account,
      side: isDebitNature(info.type) ? "assets" : "liabilities",
      group: info.group,
      label: info.name,
      note: item?.[1].note || "",
      account,
      itemId: item?.[0],
      accrual: isAccrual(account),
      head: item?.[1].head || "",
      amount: round2(Number(item?.[1].amount) || 0),
    };
  };
  const money = (account: string, label: string, amount: number, bankId?: string): SheetLine => ({
    id: account,
    side: "assets",
    group: "Cash and bank",
    label,
    note: "",
    account,
    bankId,
    accrual: false,
    head: "",
    amount: round2(amount),
  });

  const lines = [
    money("cash", "Cash in hand", cashOpening),
    ...banks.map((b) => money(bankLedger(b.id), banks.length > 1 ? b.name : "Bank balance", openings[b.id] || 0, b.id)),
    ...accounts.flatMap((account) => (saved.get(account) || [undefined]).map((item) => lineOf(account, item))),
  ];
  // The other lines keep the order of the accounts within their group.
  const place = (l: SheetLine) => (l.side === "assets" ? 100 : 0) + GROUPS[l.side].indexOf(l.group);
  return lines.map((line, i) => ({ line, i })).sort((a, b) => place(a.line) - place(b.line) || a.i - b.i).map(({ line }) => line);
}

// ---- items the balance sheet has and the app doesn't yet ----------------------

export type NewItemKind = "fund" | "unpaid" | "owed" | "asset" | "owned";

/** What can be added to each side, in the words of someone reading a balance sheet. */
export const NEW_ITEMS: Record<SheetSide, Array<{ kind: NewItemKind; label: string }>> = {
  liabilities: [
    { kind: "fund", label: "A fund" },
    { kind: "unpaid", label: "A bill not yet paid" },
    { kind: "owed", label: "Something else the society owed" },
  ],
  assets: [
    { kind: "asset", label: "A fixed asset (pump, furniture, CCTV …)" },
    { kind: "owned", label: "Something else the society owned" },
  ],
};

export interface NewItem {
  kind: NewItemKind;
  name: string;
  /** An unpaid bill: the expense head it is for ("exp:…"). */
  head: string;
  amount: number;
}

/** The Reserve Fund is built in: entrance fees, transfer fees and donations fill it. */
export const STANDARD_FUNDS: Array<{ name: string; kind: NonNullable<FundDef["kind"]> }> = [
  { name: "Sinking fund", kind: "sinking" },
  { name: "Repairs and maintenance fund", kind: "repair" },
  { name: "Major repairs fund", kind: "other" },
  { name: "Education and training fund", kind: "other" },
];

const same = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, " ") === b.trim().toLowerCase().replace(/\s+/g, " ");
const RESERVE_FUND = /^(statutory\s+)?reserve\s+fund$/i;

/** What is wrong with the added items, in words; "" when they can be saved. */
export function newItemProblem(added: NewItem[], lines: SheetLine[]): string {
  const named: string[] = [];
  for (const item of added) {
    const name = item.name.trim();
    if (item.kind === "unpaid") {
      if (item.amount && !item.head) return "Choose what the unpaid bill is for.";
      continue;
    }
    if (!name) {
      if (item.amount) return "Write the name of each item you added.";
      continue;
    }
    const taken = lines.some((l) => same(l.label, name)) || named.some((n) => same(n, name)) || (item.kind === "fund" && RESERVE_FUND.test(name));
    if (taken) return `${name} is already in the list: enter its amount there.`;
    named.push(name);
  }
  return "";
}

// ---- totals ------------------------------------------------------------------

export interface SheetTotals {
  liabilities: number;
  assets: number;
  /** The Income & Expenditure A/c: + surplus (a liability), − deficit (an asset). */
  surplus: number;
  /** What both sides come to. */
  total: number;
}

export function sheetTotals(amounts: Array<{ side: SheetSide; amount: number }>, members: { dues: number; advances: number }): SheetTotals {
  const of = (side: SheetSide) => amounts.reduce((s, a) => (a.side === side ? s + a.amount : s), 0);
  const liabilities = round2(of("liabilities") + members.advances);
  const assets = round2(of("assets") + members.dues);
  const surplus = round2(assets - liabilities);
  return { liabilities, assets, surplus, total: Math.max(liabilities, assets) };
}

// ---- saving --------------------------------------------------------------------

export interface TypedLine {
  amount: number;
  head: string;
}

/**
 * What to write: only the lines that were changed, so an item keeps its note
 * and nothing the form doesn't show is touched. `changed` is for the activity log.
 */
export function sheetUpdates({
  societyId,
  yearId,
  lines,
  typed,
  added = [],
  newKey,
  now = Date.now(),
}: {
  societyId: string;
  yearId: string;
  lines: SheetLine[];
  /** Line id → what the form holds. A line that isn't there stays as it is. */
  typed: Record<string, TypedLine>;
  added?: NewItem[];
  newKey: (path: string) => string;
  now?: number;
}): { updates: Record<string, unknown>; changed: Array<{ name: string; before: number; after: number }> } {
  const updates: Record<string, unknown> = {};
  const changed: Array<{ name: string; before: number; after: number }> = [];
  const itemsPath = `financialYears/${yearId}/openingBalances`;
  const create = (item: OpeningBalanceItem) => (updates[`${itemsPath}/${newKey(itemsPath)}`] = item);

  lines.forEach((line) => {
    const entry = typed[line.id];
    if (!entry) return;
    const amount = round2(entry.amount);
    const head = line.accrual ? entry.head : line.head;
    if (!differ(amount, line.amount) && (head === line.head || !amount)) return;
    changed.push({ name: line.note ? `${line.label} (${line.note})` : line.label, before: line.amount, after: amount });
    if (line.bankId) updates[bankOpeningPath(yearId, line.bankId)] = amount;
    else if (line.account === "cash") updates[`financialYears/${yearId}/cashOpeningBalance`] = amount;
    else if (!line.itemId) create({ account: line.account, amount, head: head || null, note: "" });
    else updates[`${itemsPath}/${line.itemId}`] = amount ? { account: line.account, amount, head: head || null, note: line.note } : null;
  });

  added.forEach((item) => {
    const amount = round2(item.amount);
    const name = item.name.trim();
    if (!amount) return;
    changed.push({ name: item.kind === "unpaid" ? `${item.head.slice(4)} not yet paid` : name, before: 0, after: amount });
    if (item.kind === "unpaid") {
      create({ account: "payables", amount, head: item.head, note: "" });
      return;
    }
    const place = item.kind === "fund" ? "funds" : "custom";
    const path = `societies/${societyId}/accounts/${place}`;
    const id = newKey(path);
    updates[`${path}/${id}`] =
      item.kind === "fund"
        ? { name, kind: STANDARD_FUNDS.find((f) => same(f.name, name))?.kind || "other", createdAt: now }
        : { name, side: item.kind === "owed" ? "liability" : "asset", ...(item.kind === "asset" ? { fixed: true } : {}), createdAt: now };
    create({ account: `${item.kind === "fund" ? "fund" : "custom"}:${id}`, amount, head: null, note: "" });
  });
  return { updates, changed };
}
