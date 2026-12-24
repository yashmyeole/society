/**
 * This year's provisions: what the year has to bear though it isn't paid by
 * its last day (audit fee, education fund …), and what it sets aside for a
 * fund (sinking fund). Each one is an adjustment of its own on the last day:
 *
 *   the expense, or the provision by its printed name   Dr
 *     To Outstanding liabilities & provision     it will be paid to someone
 *     To the fund                                it is kept for later
 *
 * Its line in the Income & Expenditure A/c keeps the name last year's printed
 * account has, so both years stand in one row. What is still to be paid is
 * kept under the expense head its payment will be entered under next year:
 * that payment then clears it (accounts.ts: unpaidOfLastYear).
 */
import {
  type AccountsResult,
  type ChartConfig,
  type Journal,
  type JournalLine,
  type OpeningBalanceItem,
  accountInfo,
  headAccount,
  isOwnReserveFund,
} from "@/lib/accounts";
import { DEPRECIATION } from "@/lib/assets";
import { BAD_DEBTS, BAD_DEBTS_FUND, isBadDebtProvision, isBadDebts } from "@/lib/badDebts";
import { STANDARD_FUNDS } from "@/lib/lastYearSheet";
import { expenseTypeOptions } from "@/lib/transactionHeads";

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;
const tidy = (s: string) => s.trim().replace(/\s+/g, " ");
const same = (a: string, b: string) => tidy(a).toLowerCase() === tidy(b).toLowerCase();

/** The adjustment that holds one (Journal.preset). */
export const PROVISION_PRESET = "provision";
/** Heads the final accounts print under "To Provision", by the fund's name. */
const TRANSFER = "Transfer to ";
const AUDIT = "Audit Fee & A/C Fee";
const EDUCATION = "Education Fund";

type StoredJournal = Omit<Journal, "id">;
type Journals = Record<string, StoredJournal> | null | undefined;

/**
 * Where a provision stands in the balance sheet:
 *   payables|exp:<head>   still to be paid, under that expense head
 *   custom:<id>           an item of the society's own under "Outstanding liabilities & provision"
 *   fund:<id>, reserveFund   a fund
 *   new:<name>            a fund that isn't there yet
 */
export type Place = string;
const TO_PAY = "payables|";
export const NEW_FUND = "new:";
export const toPayUnder = (head: string): Place => `${TO_PAY}exp:${tidy(head)}`;
/** The expense head its payment is entered under; "" for a fund, and for a reserve for bad debts of the society's own. */
export const paidUnder = (place: Place, chart?: ChartConfig): string => {
  if (place.startsWith(TO_PAY)) return place.slice(TO_PAY.length + 4);
  const name = place.startsWith("custom:") ? accountInfo(place, chart).name : "";
  return isBadDebts(name) ? "" : name;
};

export interface ProvisionRow {
  /** The adjustment that holds it; "" when it isn't entered. */
  id: string;
  /** Its line in the Income & Expenditure A/c. */
  name: string;
  amount: number;
  /** The same line in last year's account. */
  lastYear: number;
  place: Place;
}

/** "Provision for audit fee" → "audit fee". */
const plain = (name: string) =>
  tidy(name)
    .replace(/^transfer to\s+/i, "")
    .replace(/^(provision|prov\.?|outstanding|unpaid)(\s+(for|of))?[\s:–-]+/i, "")
    .replace(/[\s(–-]+(provision|prov\.?|payable|outstanding|unpaid)\)?$/i, "");
/** As it is shown: "Transfer to Sinking fund" is the sinking fund's provision. */
export const provisionLabel = (name: string) =>
  name === BAD_DEBTS ? "Bad and doubtful debts" : name.startsWith(TRANSFER) ? name.slice(TRANSFER.length) : name;

/** Heads that have a place of their own in the balance sheet, or a page of their own. */
const NOT_EXPENSES = ["Contra", "Fixed Deposit", "Advance Return", "Electric Deposit", "TDS Paid"];
/** The expense heads a provision can be for. */
export const provisionHeads = (chart: ChartConfig): string[] =>
  expenseTypeOptions
    .map((o) => o.value)
    .filter((name) => !NOT_EXPENSES.includes(name) && headAccount(chart, "expense", name, []) === `exp:${name}`);

/** The society's own items under "Outstanding liabilities & provision", and a reserve for bad debts under another heading. */
const ownItems = (chart: ChartConfig): string[] =>
  Object.keys(chart.custom || {})
    .map((id) => `custom:${id}`)
    .filter((account) => {
      const info = accountInfo(account, chart);
      return info.type === "liability" && (info.group === "Current liabilities" || isBadDebts(info.name));
    });

const fundLike = (chart: ChartConfig, test: (name: string, kind?: string) => boolean): Place | undefined => {
  const found = Object.entries(chart.funds || {}).find(([, f]) => test(f.name || "", f.kind));
  return found && `fund:${found[0]}`;
};

/** The place a provision most likely has, from its name. The form shows it, and it can be changed there. */
export function usualPlace(name: string, chart: ChartConfig, opening?: Record<string, OpeningBalanceItem> | null): Place {
  const own = ownItems(chart).find((account) => same(accountInfo(account, chart).name, name));
  if (own) return own;
  const what = plain(name);
  const fund = fundLike(chart, (n) => same(n, what));
  if (fund) return fund;
  if (isBadDebtProvision(what)) {
    return fundLike(chart, isBadDebts) || ownItems(chart).find((account) => isBadDebts(accountInfo(account, chart).name)) || `${NEW_FUND}${BAD_DEBTS_FUND}`;
  }
  if (/sinking/i.test(what)) return fundLike(chart, (n, kind) => kind === "sinking" || /sinking/i.test(n)) || `${NEW_FUND}${STANDARD_FUNDS[0].name}`;
  if (/reserve fund/i.test(what)) return fundLike(chart, (n) => isOwnReserveFund({ name: n })) || "reserveFund";
  if (/repair.*fund|fund.*repair/i.test(what)) {
    const major = /major/i.test(what);
    return (
      fundLike(chart, (n) => /repair/i.test(n) && /major/i.test(n) === major) ||
      `${NEW_FUND}${STANDARD_FUNDS[major ? 2 : 1].name}`
    );
  }
  /** Where the payments of a usual head go: the society may have sent them straight to a fund or liability. */
  const placeOf = (head: string): Place => {
    const account = headAccount(chart, "expense", head, []);
    return account.startsWith("fund:") || account === "reserveFund" || ownItems(chart).includes(account) ? account : toPayUnder(head);
  };
  if (/education/i.test(what)) {
    const owed = Object.values(opening || {}).some((o) => o.account === "payables" && o.head === `exp:${EDUCATION}`);
    return (!owed && fundLike(chart, (n) => /education/i.test(n))) || placeOf(EDUCATION);
  }
  if (/audit|account(s|ing|ant)?('s)?\s+(fee|charge|writ)|\ba\/?c\.?\s+(fee|charge|writ)/i.test(what)) return placeOf(AUDIT);
  const usual = provisionHeads(chart).find((head) => same(head, what));
  return toPayUnder(usual || name);
}

export interface PlaceGroup {
  title: string;
  places: Array<{ place: Place; label: string }>;
}

/** Everywhere a provision can stand. `now` is where it stands. */
export function provisionPlaces(name: string, chart: ChartConfig, usual: Place, now: Place): PlaceGroup[] {
  // Nobody is paid for a bad debt; every other provision has nothing to do with its reserve.
  const badDebt = isBadDebtProvision(name);
  const toPay = Array.from(new Set([usual, now, ...(name.trim() && !badDebt ? [toPayUnder(name)] : [])])).filter((p) => p.startsWith(TO_PAY));
  const own = ownItems(chart).map((place) => ({ place, name: accountInfo(place, chart).name, reserve: isBadDebts(accountInfo(place, chart).name) }));
  const funds = Object.entries(chart.funds || {});
  const hasReserve = funds.some(([, f]) => isOwnReserveFund(f));
  return [
    {
      title: "Still to be paid: Outstanding liabilities & provision",
      places: [
        ...toPay.map((place) => ({ place, label: `To be paid as “${paidUnder(place)}”` })),
        ...own.filter((o) => !o.reserve && (!badDebt || o.place === now)).map((o) => ({ place: o.place, label: `To be paid as “${o.name}”` })),
      ],
    },
    {
      title: "Kept in a fund",
      places: [
        ...funds.map(([id, f]) => ({ place: `fund:${id}`, label: f.name })),
        ...(hasReserve ? [] : [{ place: "reserveFund", label: accountInfo("reserveFund", chart).name }]),
        ...own.filter((o) => o.reserve && (badDebt || o.place === now)).map((o) => ({ place: o.place, label: o.name })),
        ...STANDARD_FUNDS.filter((s) =>
          s.name === BAD_DEBTS_FUND
            ? badDebt && !funds.some(([, f]) => isBadDebts(f.name))
            : !funds.some(([, f]) => same(f.name, s.name) || (f.kind === s.kind && s.kind !== "other")),
        ).map((s) => ({ place: `${NEW_FUND}${s.name}`, label: `${s.name} (new)` })),
      ],
    },
  ].filter((group) => group.places.length);
}

/** An adjustment read as a provision: one expense against what is owed or a fund. null when it is something else. */
export function provisionOf(journal: StoredJournal | null | undefined, chart: ChartConfig): Pick<ProvisionRow, "name" | "amount" | "place"> | null {
  const lines = (journal?.lines || []).filter((l) => l.account && (Number(l.debit) || Number(l.credit)));
  const expense = lines.find((l) => l.account.startsWith("exp:") && Number(l.debit) > 0);
  const kept = lines.find((l) => Number(l.credit) > 0);
  if (lines.length !== 2 || !expense || !kept || expense.account === DEPRECIATION) return null;
  const isPlace =
    kept.account === "payables" || accountInfo(kept.account, chart).type === "fund" || ownItems(chart).includes(kept.account);
  if (!isPlace) return null;
  return {
    name: expense.account.slice(4),
    amount: round2(Number(expense.debit)),
    place: kept.account === "payables" ? `${TO_PAY}${kept.head || expense.account}` : kept.account,
  };
}

const WAS_PROVISION = /\bprov(ision)?\b|^transfer to /i;
/** Last year's lines that were provisions by their name. */
export const isProvisionName = (name: string) => WAS_PROVISION.test(name) || isBadDebtProvision(name);
/** … and those that usually are one: nobody has billed them yet when the year ends. */
const USUALLY = /audit|education|sinking/i;

/**
 * The lines of the form: last year's provisions with this year's amount, the
 * others entered this year, then the audit fee, education fund, sinking fund
 * and bad debts when they are not among them.
 */
export function provisionRows({
  chart,
  journals,
  lastYear,
  opening,
}: {
  chart: ChartConfig;
  journals: Journals;
  /** Last year's expenditure, in the order of the statement (finalStatements.ts: lastYearExpenditure). */
  lastYear: Array<{ label: string; amount: number }>;
  opening?: Record<string, OpeningBalanceItem> | null;
}): ProvisionRow[] {
  const entered = Object.entries(journals || {})
    .sort(([, a], [, b]) => (a.createdAt || 0) - (b.createdAt || 0))
    .flatMap(([id, j]) => {
      const p = provisionOf(j, chart);
      return p ? [{ ...p, id, lastYear: 0 }] : [];
    });
  const rows: ProvisionRow[] = [];
  const empty = (name: string, was = 0): ProvisionRow => ({ id: "", name, amount: 0, lastYear: was, place: usualPlace(name, chart, opening) });
  lastYear.forEach(({ label, amount }) => {
    const mine = entered.filter((r) => same(r.name, label));
    if (mine.length) rows.push(...mine.map((r, i) => ({ ...r, lastYear: i ? 0 : amount })));
    else if (isProvisionName(label) || USUALLY.test(label)) rows.push(empty(label, amount));
  });
  rows.push(...entered.filter((r) => !rows.some((x) => x.id === r.id)));
  const heads = provisionHeads(chart);
  if (heads.includes(AUDIT) && !rows.some((r) => /audit/i.test(r.name))) rows.push(empty(AUDIT));
  if (heads.includes(EDUCATION) && !rows.some((r) => /education/i.test(r.name))) rows.push(empty(EDUCATION));
  if (!rows.some((r) => /sinking/i.test(r.name))) {
    const place = usualPlace("Sinking fund", chart);
    rows.push(empty(`${TRANSFER}${place.startsWith(NEW_FUND) ? place.slice(NEW_FUND.length) : accountInfo(place, chart).name}`));
  }
  if (!rows.some((r) => isBadDebtProvision(r.name))) rows.push(empty(BAD_DEBTS));
  return rows;
}

/** What a fund holds without this provision: a reserve for bad debts is only made up to what is needed. */
export function keptAlready(row: ProvisionRow, accounts: AccountsResult): number {
  const moved = accounts.postings
    .filter((p) => !row.id || p.ref !== row.id)
    .reduce((total, p) => total + p.lines.reduce((x, l) => (l.account === row.place ? x + l.amount : x), 0), 0);
  return round2(-((accounts.balances.get(row.place)?.opening || 0) + moved));
}

/**
 * What this year has for it already, so that nothing counts twice: paid as
 * an expense (last year's unpaid amount isn't in it), or come into the fund
 * from the members.
 */
export function alreadyThisYear(row: ProvisionRow, accounts: AccountsResult, chart: ChartConfig): number {
  const under = paidUnder(row.place, chart);
  const isMine = under
    ? (account: string) => account === `exp:${tidy(row.name)}` || account === `exp:${under}`
    : (account: string) => account === row.place;
  const sum = accounts.postings
    .filter((p) => p.source === "entry" || p.source === "charge")
    .reduce((total, p) => total + p.lines.reduce((x, l) => (isMine(l.account) && (under || l.amount < 0) ? x + l.amount : x), 0), 0);
  return round2(under ? sum : -sum);
}

/** Last year's provisions, by their name, that this year has nothing for yet. */
export function missingProvisions(input: Parameters<typeof provisionRows>[0], accounts: AccountsResult): ProvisionRow[] {
  const rows = provisionRows(input);
  return rows.filter(
    (row) =>
      !row.id &&
      row.lastYear > 0 &&
      isProvisionName(row.name) &&
      // The reserve for bad debts goes on from year to year: it may well be enough.
      !(isBadDebtProvision(row.name) && keptAlready(row, accounts) > 0.004) &&
      // Entered under another name than last year's.
      !rows.some((other) => other.id && !other.lastYear && other.place === row.place) &&
      !accounts.expenditure.some((l) => same(l.label, row.name)) &&
      (paidUnder(row.place, input.chart) !== "" || !alreadyThisYear(row, accounts, input.chart)),
  );
}

/** What is wrong with the rows, in words; "" when they can be saved. */
export function provisionProblem(rows: ProvisionRow[]): string {
  const added: string[] = [];
  for (const [i, row] of rows.entries()) {
    const name = tidy(row.name);
    if (row.amount < 0) return "A provision can't be less than nothing.";
    if (row.id || !row.amount) continue;
    if (!name) return "Choose what each provision is for, or write its name.";
    if (/^depreciation\b/i.test(name)) return "Depreciation is worked out in “Assets & depreciation”: enter it there.";
    if (NOT_EXPENSES.some((head) => same(head, name))) return `“${name}” is a head for other payments. Write a fuller name.`;
    if (rows.some((other, at) => at !== i && (other.id || other.lastYear) && same(other.name, name)) || added.some((n) => same(n, name))) {
      return `“${provisionLabel(name)}” is in the list already: enter its amount there.`;
    }
    added.push(name);
  }
  return "";
}

const linesOf = (name: string, amount: number, place: Place): JournalLine[] => [
  { account: `exp:${name}`, debit: amount, credit: 0 },
  place.startsWith(TO_PAY)
    ? { account: "payables", debit: 0, credit: amount, head: place.slice(TO_PAY.length) }
    : { account: place, debit: 0, credit: amount },
];
const narrationOf = (name: string) =>
  /\bprov(ision)?\b/i.test(name) ? `${name} for the year` : `Provision for the year – ${provisionLabel(name)}`;

/** What to write: only the rows that were changed. An emptied one is taken out. */
export function provisionUpdates({
  societyId,
  yearId,
  date,
  chart,
  journals,
  rows,
  newKey,
  byEmail,
  now = Date.now(),
}: {
  societyId: string;
  yearId: string;
  /** The last day of the year. */
  date: number;
  chart: ChartConfig;
  journals: Journals;
  rows: ProvisionRow[];
  newKey: (path: string) => string;
  byEmail: string;
  now?: number;
}): { updates: Record<string, unknown>; changed: Array<{ name: string; before: number; after: number }> } {
  const updates: Record<string, unknown> = {};
  const changed: Array<{ name: string; before: number; after: number }> = [];
  const path = `financialYears/${yearId}/journals`;
  const made = new Map<string, Place>();
  /** The fund, set up when it isn't there yet. */
  const settle = (place: Place): Place => {
    if (!place.startsWith(NEW_FUND)) return place;
    const name = place.slice(NEW_FUND.length);
    const done = made.get(name);
    if (done) return done;
    const funds = `societies/${societyId}/accounts/funds`;
    const id = newKey(funds);
    updates[`${funds}/${id}`] = { name, kind: STANDARD_FUNDS.find((f) => f.name === name)?.kind || "other", createdAt: now };
    made.set(name, `fund:${id}`);
    return `fund:${id}`;
  };

  rows.forEach((row, i) => {
    const amount = round2(row.amount);
    const journal = row.id ? journals?.[row.id] : undefined;
    const before = provisionOf(journal, chart);
    const name = before?.name || tidy(row.name);
    if (before && before.amount === amount && before.place === row.place) return;
    if (!before && !amount) return;
    changed.push({ name: provisionLabel(name), before: before?.amount || 0, after: amount });
    if (!amount) {
      updates[`${path}/${row.id}`] = null;
      return;
    }
    const place = settle(row.place);
    const moved = !before || before.place !== place;
    updates[`${path}/${before ? row.id : newKey(path)}`] = {
      date: journal?.date || date,
      createdAt: journal?.createdAt || now + i,
      narration: (!moved && journal?.narration) || narrationOf(name),
      preset: (!moved && journal?.preset) || PROVISION_PRESET,
      // Carried into next year with its head (closingAsOpening).
      reverseNextYear: moved ? place.startsWith(TO_PAY) : !!journal?.reverseNextYear,
      lines: linesOf(name, amount, place),
      byEmail,
    };
  });
  return { updates, changed };
}
