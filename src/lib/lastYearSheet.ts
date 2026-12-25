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
 *   Members             each member's own opening balance (memberDues.ts): only shown here,
 *                       or one amount for each kind of dues, items of the society's own
 *   Fixed deposits      their total among the openingBalances; each receipt in the
 *                       F.D. register, societies/{id}/fds, for its number and dates
 *   Everything else     financialYears/{id}/openingBalances
 *   Income & Expenditure A/c: typed in its two printed lines (SURPLUS_ITEMS,
 *   among the openingBalances); left empty, it is what makes the two sides equal
 */
import {
  ACCRUAL_ACCOUNTS,
  type ChartConfig,
  type FixedDeposit,
  type FundDef,
  MEMBERS_DUES_GROUP,
  OTHER_UNPAID,
  type OpeningBalanceItem,
  accountChoices,
  accountInfo,
  fdsHeldOn,
  headAccount,
  isDebitNature,
  reserveAccount,
} from "@/lib/accounts";
import { neverWearsOut } from "@/lib/assetNames";
import type { RatesOfYear } from "@/lib/assets";
import { BAD_DEBTS_FUND } from "@/lib/badDebts";
import { type BankAccount, bankLedger, bankOpeningPath } from "@/lib/banks";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { type DuesPart, duesKind, duesName } from "@/lib/duesKinds";
import { formatMoney } from "@/lib/format";
import { type NewDeposit, isBlankDeposit, newDepositProblem, newDepositRecord } from "@/lib/newDeposit";
import { typedAgain } from "@/lib/openingDues";
import { isDuesInOneAmount } from "@/lib/previousDues";
import { expenseTypeOptions } from "@/lib/transactionHeads";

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
  /** The line of one head (PROVISIONS, or an unpaid bill saved for it): what it is for needn't be asked. */
  named?: boolean;
  /** An item the society added for its Income & Expenditure A/c, before that could be typed. */
  surplus?: boolean;
  /** What members owed, as one amount: the members' list can take its place. */
  dues?: boolean;
  /** Fixed assets: depreciation in % a year (0: none). */
  rate?: number;
  /** As saved now. */
  amount: number;
  /** Members' dues as one amount: how much of it was entered member by member. */
  toMembers?: number;
}

/** "Outstanding liabilities & provision" as auditors print it: unpaid amounts with a line of their own. */
export const PROVISIONS: Array<{ label: string; head: string }> = [
  { label: "A/c & audit fee", head: "Audit Fee & A/C Fee" },
  { label: "Education fund", head: "Education Fund" },
];

/** The society's own name for the Income & Expenditure A/c, "Incom and …" too. */
export const isSurplusName = (name: string) => /^\s*income?\s*(&|and|\/)?\s*exp/i.test(name);

/** What can be added under a heading; `bank` is added with its own form (BankAccountDialog), `receipt` is a fixed deposit (NewDeposit). */
export type NewItemKind = "capital" | "reserve" | "fund" | "owed" | "unpaid" | "investment" | "deposit" | "asset" | "owned" | "dues" | "current";

/** A heading of the printed balance sheet, with what stands under it (accounts.ts: AccountInfo.group). */
export interface SheetSection {
  title: string;
  groups: string[];
  adds?: Array<{ kind: NewItemKind | "bank" | "receipt"; label: string }>;
}

/** In the printed order. */
export const SECTIONS: Record<SheetSide, SheetSection[]> = {
  liabilities: [
    { title: "Share capital", groups: ["Capital"], adds: [{ kind: "capital", label: "Add to share capital" }] },
    { title: "Reserve fund", groups: ["Reserve fund"], adds: [{ kind: "reserve", label: "Add to reserve fund" }] },
    { title: "Other funds", groups: ["Funds"], adds: [{ kind: "fund", label: "Add a fund" }] },
    {
      title: "Deposits & other liabilities",
      groups: ["Other liabilities", "Deposits received"],
      adds: [{ kind: "owed", label: "Add a deposit or liability" }],
    },
    {
      title: "Outstanding liabilities & provision",
      groups: ["Current liabilities"],
      adds: [{ kind: "unpaid", label: "Add Outstanding liabilities & provision" }],
    },
  ],
  assets: [
    { title: "Cash & bank balance", groups: ["Cash and bank"], adds: [{ kind: "bank", label: "Add a bank account" }] },
    { title: "Investments", groups: ["Investments"], adds: [{ kind: "receipt", label: "Add an F.D. receipt" }, { kind: "investment", label: "Add another investment" }] },
    { title: "Deposits & advances", groups: ["Deposits and advances"], adds: [{ kind: "deposit", label: "Add a deposit or advance" }] },
    { title: "Fixed assets", groups: ["Fixed assets"], adds: [{ kind: "asset", label: "Add a fixed asset" }] },
    { title: "Other assets", groups: ["Other assets"], adds: [{ kind: "owned", label: "Add another asset" }] },
    { title: "Members' dues", groups: [MEMBERS_DUES_GROUP], adds: [{ kind: "dues", label: "Add members' dues" }] },
    { title: "Current assets", groups: ["Current assets"], adds: [{ kind: "current", label: "Add a current asset" }] },
    { title: "Suspense", groups: ["Suspense"] },
  ],
};

const GROUPS: Record<SheetSide, string[]> = {
  liabilities: SECTIONS.liabilities.flatMap((s) => s.groups),
  assets: SECTIONS.assets.flatMap((s) => s.groups),
};

/** The heading an item of the society's own is kept with (CustomAccountDef.group); the others need none. */
const OWN_GROUP: Partial<Record<NewItemKind, string>> = {
  capital: "Capital",
  unpaid: "Current liabilities",
  investment: "Investments",
  deposit: "Deposits and advances",
  dues: MEMBERS_DUES_GROUP,
  current: "Current assets",
};
const OWNED: NewItemKind[] = ["investment", "deposit", "asset", "owned", "dues", "current"];

const isAccrual = (account: string) => (ACCRUAL_ACCOUNTS as readonly string[]).includes(account);

/** Every line the balance sheet can have, liabilities first, with what is saved for it now. */
export function lastYearSheet({
  chart,
  banks,
  openings,
  cashOpening,
  items,
  rates = {},
}: {
  chart: ChartConfig;
  banks: BankAccount[];
  /** Opening balance of each bank account (banks.ts). */
  openings: Record<string, number>;
  cashOpening: number;
  items: Record<string, OpeningBalanceItem> | null | undefined;
  /** Depreciation of the year in % (assets.ts: ratesOf). */
  rates?: RatesOfYear;
}): SheetLine[] {
  const saved = new Map<string, Array<[string, OpeningBalanceItem]>>();
  Object.entries(items || {}).forEach((entry) => {
    const { account } = entry[1];
    if (account) saved.set(account, [...(saved.get(account) || []), entry]);
  });
  const choices = accountChoices(chart).map((c) => c.id);
  const ownAssets = choices.some((id) => id.startsWith("custom:") && accountInfo(id, chart).group === "Fixed assets");
  // Its two lines are read by savedSurplus.
  saved.delete("generalFund");
  const provisions = PROVISIONS.map((p) => ({ ...p, head: `exp:${p.head}`, own: headAccount(chart, "expense", p.head, []) === `exp:${p.head}` }));
  const accounts = Array.from(new Set([...choices, ...saved.keys()])).filter(
    (id) =>
      saved.has(id) ||
      // Not lines of a printed balance sheet: transfers under way, receipts of last year linked to
      // no member, and the one figure for all assets once they are listed one by one.
      (id !== "contra" && id !== "notLinked" && !(id === "fixedAssets" && ownAssets)),
  );

  const lineOf = (account: string, item?: [string, OpeningBalanceItem], provision?: (typeof provisions)[number]): SheetLine => {
    const info = accountInfo(account, chart);
    // An unpaid bill goes by the name of its expense.
    const bill = account === "payables" && item?.[1].head ? accountInfo(item[1].head, chart).name : "";
    return {
      id: item ? `item:${item[0]}` : provision ? `${account}:${provision.head}` : account,
      side: isDebitNature(info.type) ? "assets" : "liabilities",
      group: info.group,
      label: provision?.label || bill || (account === "payables" ? OTHER_UNPAID : info.name),
      note: item?.[1].note || "",
      account,
      itemId: item?.[0],
      accrual: isAccrual(account),
      head: item?.[1].head || provision?.head || "",
      ...(provision || bill ? { named: true } : {}),
      ...(/^(custom|fund):/.test(account) && isSurplusName(info.name) ? { surplus: true } : {}),
      ...(isDuesInOneAmount(info) ? { dues: true } : {}),
      ...(info.group === "Fixed assets" ? { rate: rates[account] || 0 } : {}),
      amount: round2(Number(item?.[1].amount) || 0),
      ...(item?.[1].toMembers ? { toMembers: item[1].toMembers } : {}),
    };
  };
  /** Unpaid amounts: the audit fee and the education fund by name, then the others. */
  const unpaid = (): SheetLine[] => {
    const items = saved.get("payables") || [];
    const provisionOf = (item: [string, OpeningBalanceItem]) => provisions.find((p) => p.head === item[1].head);
    const others = items.filter((item) => !provisionOf(item));
    return [
      ...provisions.flatMap((p) => {
        const own = items.filter((item) => provisionOf(item) === p);
        return own.length ? own.map((item) => lineOf("payables", item, p)) : p.own ? [lineOf("payables", undefined, p)] : [];
      }),
      ...(others.length ? others : [undefined]).map((item) => lineOf("payables", item)),
    ];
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
    ...accounts.flatMap((account) =>
      account === "payables" ? unpaid() : (saved.get(account) || [undefined]).map((item) => lineOf(account, item)),
    ),
  ];
  // The other lines keep the order of the accounts within their group.
  const place = (l: SheetLine) => (l.side === "assets" ? 100 : 0) + GROUPS[l.side].indexOf(l.group);
  return lines.map((line, i) => ({ line, i })).sort((a, b) => place(a.line) - place(b.line) || a.i - b.i).map(({ line }) => line);
}

// ---- the Income & Expenditure A/c ----------------------------------------------

/**
 * Its two printed lines, + surplus and − deficit: the balance "as per last
 * balance sheet", and the result of the year added to it or taken off.
 * Both null: not typed, worked out.
 */
export interface Surplus {
  last: number | null;
  year: number | null;
}

/** Where they are kept in openingBalances, each with the account "generalFund". */
export const SURPLUS_ITEMS: Record<keyof Surplus, string> = { last: "surplusLast", year: "surplusYear" };

export function savedSurplus(items: Record<string, OpeningBalanceItem> | null | undefined): Surplus {
  const of = (part: keyof Surplus) => {
    const item = items?.[SURPLUS_ITEMS[part]];
    return item ? round2(Number(item.amount) || 0) : null;
  };
  return { last: of("last"), year: of("year") };
}

/** The balance the two lines come to; null when it isn't typed. */
export const surplusBalance = ({ last, year }: Surplus): number | null =>
  last === null && year === null ? null : round2((last || 0) + (year || 0));

/** One of its lines as the form holds it: the amount without a sign, and whether it is a deficit. */
export interface SurplusEntry {
  amount: string;
  deficit: boolean;
}
/** What was typed in the amount box: a minus typed all the same means a deficit. */
export const surplusTyped = (amount: string, deficit: boolean): SurplusEntry =>
  /^\s*[-−]/.test(amount) ? { amount: amount.replace(/^\s*[-−]\s*/, ""), deficit: true } : { amount, deficit };
export const surplusAmount = ({ amount, deficit }: SurplusEntry): number | null =>
  amount.trim() === "" ? null : Math.abs(Number(amount) || 0) * (deficit ? -1 : 1) || 0;

/**
 * Last year's two typed statements against each other: what the result of
 * its income and expenditure and the “Current year” of its balance sheet
 * are apart by. 0: they agree (paise aside); null: not both are typed.
 */
export function resultsApart(
  figures: { income: Array<{ amount: number }>; expenditure: Array<{ amount: number }> },
  surplus: Surplus,
): number | null {
  if (surplus.year === null || !(figures.income.length + figures.expenditure.length)) return null;
  const total = (list: Array<{ amount: number }>) => list.reduce((s, l) => s + l.amount, 0);
  const apart = round2(Math.abs(total(figures.income) - total(figures.expenditure) - surplus.year));
  return apart < 1 ? 0 : apart;
}

// ---- items the balance sheet has and the app doesn't yet ----------------------

export interface NewItem {
  kind: NewItemKind;
  name: string;
  /** An unpaid bill: the expense head it is for ("exp:…"); without one it is an item of its own, with a name. */
  head: string;
  amount: number;
  /** A fixed asset: depreciation in % a year. */
  rate?: number;
}

/** The Reserve Fund is built in: entrance fees, transfer fees and donations fill it. */
export const STANDARD_FUNDS: Array<{ name: string; kind: NonNullable<FundDef["kind"]> }> = [
  { name: "Sinking fund", kind: "sinking" },
  { name: "Repairs and maintenance fund", kind: "repair" },
  { name: "Major repairs fund", kind: "other" },
  { name: "Education and training fund", kind: "other" },
  { name: BAD_DEBTS_FUND, kind: "other" },
];

const same = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, " ") === b.trim().toLowerCase().replace(/\s+/g, " ");
const RESERVE_FUND = /^(statutory\s+)?reserve\s+fund$/i;
/** Its account, from the name typed: "Reserve fund – Premium" is the part "Premium". */
const reservePart = (name: string) => reserveAccount(name.trim().replace(/^reserve\s+fund\s*[-–:]\s*/i, ""));

const goodRate = (rate: number | undefined) => rate === undefined || (rate >= 0 && rate <= 100);

/** What is wrong with the depreciation typed for the assets, in words; "" when it can be saved. */
export function rateProblem(lines: SheetLine[], typed: Record<string, TypedLine>, added: NewItem[]): string {
  const wrong = lines.find((l) => !goodRate(typed[l.id]?.rate))?.label || added.find((a) => !goodRate(a.rate))?.name.trim();
  return wrong === undefined ? "" : `${wrong || "The new asset"}: enter the depreciation as a percentage between 0 and 100.`;
}

/** What the members' list says is owed, by kind; an empty kind when it wasn't said for what. */
export interface ListedDues {
  kind: string;
  name: string;
  amount: number;
}
export function listedDues(members: Array<{ opening: number; parts: DuesPart[] }>): ListedDues[] {
  const totals = new Map<string, ListedDues>();
  members.forEach((m) => {
    if (!(m.opening > 0)) return;
    (m.parts.length ? m.parts : [{ name: "", amount: m.opening }]).forEach((p) => {
      const kind = duesKind(p.name);
      const total = totals.get(kind) || { kind, name: p.name, amount: 0 };
      totals.set(kind, { ...total, amount: round2(total.amount + p.amount) });
    });
  });
  return Array.from(totals.values());
}

/** Why dues of that name can't be typed as one amount: the members' list has them; "" when it hasn't. */
export function duesListedAlready(name: string, listed: ListedDues[]): string {
  if (!name.trim() || !listed.length) return "";
  const kind = duesKind(name);
  const same = kind ? listed.filter((l) => l.kind === kind) : listed;
  if (!same.length) return "";
  return `The members' list already has ${kind ? duesName(same[0].name) : "members' dues"}: ${formatMoney(same.reduce((s, l) => s + l.amount, 0))}. Typed here as well, it would be counted twice. If the figure is wrong, change it in the list.`;
}

/** What is wrong with the added items, in words; "" when they can be saved. `listed`: what the members' list has. */
export function newItemProblem(added: NewItem[], lines: SheetLine[], listed: ListedDues[] = [], typed: Record<string, TypedLine> = {}): string {
  const twice = [
    ...lines.filter((l) => l.dues && round2(typed[l.id]?.amount || 0) > l.amount).map((l) => l.label),
    ...added.filter((a) => a.kind === "dues" && a.amount).map((a) => a.name),
  ]
    .map((name) => duesListedAlready(name, listed))
    .find(Boolean);
  if (twice) return twice;
  const named: Array<{ side: SheetSide; name: string }> = [];
  const dues: string[] = [];
  for (const item of added) {
    const name = item.name.trim();
    if (item.kind === "unpaid" && (item.head || !name)) {
      if (item.amount && !item.head) return "Choose what the unpaid bill is for, or write its name.";
      continue;
    }
    if (!name) {
      if (item.amount) return "Write the name of each item you added.";
      continue;
    }
    if (isSurplusName(name)) return "The Income & Expenditure A/c has its own lines below: enter it there.";
    if (item.kind === "dues") {
      const kind = duesKind(name);
      if (lines.some((l) => l.dues && duesKind(l.label) === kind) || dues.includes(kind)) {
        return `${duesName(name)} is already in the list: enter its amount there.`;
      }
      dues.push(kind);
      continue;
    }
    if (OWNED.includes(item.kind) && neverWearsOut(name) === "members") {
      return `What members owe has its own heading, Members' dues: add “${name}” there.`;
    }
    // Its payment is entered under its name: that can't be a head with an account of its own ("Fixed Deposit").
    if (item.kind === "unpaid" && expenseTypeOptions.some((o) => same(o.value, name))) {
      return `“${name}” is a head for other payments too. Write a fuller name, e.g. “${name}, unpaid bill”.`;
    }
    const reserve = item.kind === "reserve" ? reservePart(name) : "";
    // The same name can stand on the other side: a building, and what the members gave for it.
    const side: SheetSide = OWNED.includes(item.kind) ? "assets" : "liabilities";
    const taken =
      lines.some((l) => l.side === side && (same(l.label, name) || (reserve && same(l.account, reserve)))) ||
      named.some((n) => n.side === side && same(n.name, name)) ||
      ((item.kind === "fund" || item.kind === "reserve") && RESERVE_FUND.test(name));
    if (taken) return `${name} is already in the list: enter its amount there.`;
    named.push({ side, name });
  }
  return "";
}

// ---- fixed deposits, receipt by receipt ----------------------------------------

/** What is wrong with the receipts typed, in words; "" when they can be saved. `lastDay`: the balance sheet's date. */
export function receiptsProblem(added: NewDeposit[], fds: FixedDeposit[], lastDay: number): string {
  const numbers = fdsHeldOn(fds, lastDay).map((f) => f.number);
  for (const d of added) {
    if (isBlankDeposit(d)) continue;
    const problem = newDepositProblem(d, numbers);
    if (problem) return problem;
    if ((parseDDMMYYYY(d.start) as number) > lastDay) {
      return `Receipt no. ${d.number.trim() || d.bank.trim()} begins after ${formatDate(lastDay)}, so it isn't in this balance sheet. Enter it as money paid, in “Add expense” under “Fixed Deposit”.`;
    }
    numbers.push(d.number.trim());
  }
  return "";
}

/**
 * The investments in fixed deposits, from the receipts and the total typed.
 * `auto`: nothing else was typed, so it is what the receipts come to; a
 * typed total stays until they come to more.
 */
export const depositsTotal = ({ typed, auto, held, added }: { typed: number; auto: boolean; held: number; added: number }): number =>
  round2(auto ? held + added : added > 0 ? Math.max(typed, held + added) : typed);

// ---- totals ------------------------------------------------------------------

export interface SheetTotals {
  /** What each side comes to, the Income & Expenditure A/c included. */
  liabilities: number;
  assets: number;
  /** The Income & Expenditure A/c: + surplus (a liability), − deficit (an asset). */
  surplus: number;
  /** As typed, it leaves the sides apart by this: + the liabilities are short, − the assets. */
  difference: number;
}

/** `typed`: the balance of the Income & Expenditure A/c, or null to work it out as what makes the sides equal. */
export function sheetTotals(
  amounts: Array<{ side: SheetSide; amount: number }>,
  members: { dues: number; advances: number },
  typed: number | null = null,
): SheetTotals {
  const of = (side: SheetSide) => amounts.reduce((s, a) => (a.side === side ? s + a.amount : s), 0);
  const liabilities = round2(of("liabilities") + members.advances);
  const assets = round2(of("assets") + members.dues);
  const surplus = typed ?? round2(assets - liabilities);
  const sides = { liabilities: round2(liabilities + Math.max(surplus, 0)), assets: round2(assets + Math.max(-surplus, 0)) };
  return { ...sides, surplus, difference: round2(sides.assets - sides.liabilities) };
}

// ---- saving --------------------------------------------------------------------

export interface TypedLine {
  amount: number;
  head: string;
  /** Fixed assets: depreciation in % a year. */
  rate?: number;
}

export interface SheetChange {
  name: string;
  before: number;
  after: number;
  /** A rate, not an amount. */
  percent?: boolean;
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
  deposits = [],
  surplus,
  newKey,
  now = Date.now(),
}: {
  societyId: string;
  yearId: string;
  lines: SheetLine[];
  /** Line id → what the form holds. A line that isn't there stays as it is. */
  typed: Record<string, TypedLine>;
  added?: NewItem[];
  /** Their total is with the line of the investments. */
  deposits?: NewDeposit[];
  /** The Income & Expenditure A/c: as saved, and as the form holds it. */
  surplus?: { saved: Surplus; typed: Surplus };
  newKey: (path: string) => string;
  now?: number;
}): { updates: Record<string, unknown>; changed: SheetChange[] } {
  const updates: Record<string, unknown> = {};
  const changed: SheetChange[] = [];
  const itemsPath = `financialYears/${yearId}/openingBalances`;
  const create = (item: OpeningBalanceItem) => (updates[`${itemsPath}/${newKey(itemsPath)}`] = item);

  lines.forEach((line) => {
    const entry = typed[line.id];
    if (!entry) return;
    const amount = round2(entry.amount);
    const head = line.accrual ? entry.head : line.head;
    // The rate belongs to this year and those after it, like one typed on the Assets page.
    if (line.rate !== undefined && entry.rate !== undefined && entry.rate !== line.rate) {
      updates[`financialYears/${yearId}/depreciationRates/${line.account}`] = entry.rate;
      changed.push({ name: `${line.label}: depreciation`, before: line.rate, after: entry.rate, percent: true });
    }
    if (!differ(amount, line.amount) && (head === line.head || !amount)) return;
    changed.push({ name: line.note ? `${line.label} (${line.note})` : line.label, before: line.amount, after: amount });
    if (line.bankId) updates[bankOpeningPath(yearId, line.bankId)] = amount;
    else if (line.account === "cash") updates[`financialYears/${yearId}/cashOpeningBalance`] = amount;
    else if (!line.itemId) create({ account: line.account, amount, head: head || null, note: "" });
    else updates[`${itemsPath}/${line.itemId}`] = amount || line.toMembers ? typedAgain({ account: line.account, amount, head: head || null, note: line.note }, line) : null;
  });

  (Object.keys(SURPLUS_ITEMS) as Array<keyof Surplus>).forEach((part) => {
    if (!surplus) return;
    const before = surplus.saved[part];
    const typedAmount = surplus.typed[part];
    const after = typedAmount === null ? null : round2(typedAmount);
    if (before === after || (before !== null && after !== null && !differ(before, after))) return;
    const name = part === "last" ? "As per last balance sheet" : `Current year ${(after ?? before ?? 0) < 0 ? "deficit" : "surplus"}`;
    changed.push({ name: `Income & Expenditure A/c: ${name.charAt(0).toLowerCase()}${name.slice(1)}`, before: before || 0, after: after || 0 });
    updates[`${itemsPath}/${SURPLUS_ITEMS[part]}`] = after === null ? null : { account: "generalFund", amount: after, head: null, note: name };
  });

  deposits.forEach((d) => {
    if (isBlankDeposit(d)) return;
    const path = `societies/${societyId}/fds`;
    changed.push({ name: `F.D. receipt ${d.number.trim() || d.bank.trim()}`, before: 0, after: round2(d.amount) });
    updates[`${path}/${newKey(path)}`] = newDepositRecord(d);
  });

  added.forEach((item) => {
    const amount = round2(item.amount);
    const name = item.kind === "dues" && item.name.trim() ? duesName(item.name) : item.name.trim();
    if (!amount) return;
    const unpaid = item.kind === "unpaid" && !!item.head;
    changed.push({ name: unpaid ? `${item.head.slice(4)} not yet paid` : item.kind === "reserve" ? `Reserve fund – ${reservePart(name).slice(8)}` : name, before: 0, after: amount });
    if (unpaid) {
      create({ account: "payables", amount, head: item.head, note: "" });
      return;
    }
    // A part of the Reserve Fund is its name: nothing to set up.
    if (item.kind === "reserve") {
      create({ account: reservePart(name), amount, head: null, note: "" });
      return;
    }
    const group = OWN_GROUP[item.kind];
    const place = item.kind === "fund" ? "funds" : "custom";
    const path = `societies/${societyId}/accounts/${place}`;
    const id = newKey(path);
    updates[`${path}/${id}`] =
      item.kind === "fund"
        ? { name, kind: STANDARD_FUNDS.find((f) => same(f.name, name))?.kind || "other", createdAt: now }
        : {
            name,
            side: OWNED.includes(item.kind) ? "asset" : "liability",
            ...(item.kind === "asset" && !neverWearsOut(name) ? { fixed: true, ...(item.rate ? { rate: item.rate } : {}) } : {}),
            ...(group ? { group } : {}),
            createdAt: now,
          };
    create({ account: `${item.kind === "fund" ? "fund" : "custom"}:${id}`, amount, head: null, note: "" });
  });
  return { updates, changed };
}
