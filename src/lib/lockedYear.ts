/**
 * What a locked year keeps besides its own record, so that it prints the same
 * after the lock as before it (financialYears/{id}/chartSnapshot). Its final
 * accounts read from outside the year too: last year's column, the rates and
 * costs the assets came with, the interest and the cheques of earlier years,
 * the society's name, address and bank. All of that can change afterwards, so
 * what they were that day is kept in chartSnapshot/audited/outside.
 *
 * Years locked before this have none of it and go on reading today's records.
 */
import {
  type AccountsResult,
  type ChartConfig,
  type FixedDeposit,
  type Posting,
  type StatementLineOut,
  accountInfo,
  chartOfYear,
  chartSnapshot,
  closingGeneralFund,
  printsAsLocked,
} from "@/lib/accounts";
import { type AssetCosts, DEPRECIATION, type RatesOfYear, assetRegister, costsOf, movementOf, ratesOf } from "@/lib/assets";
import { type OtherYear, bankItemsOfYear, carriedOver } from "@/lib/bankYear";
import { bankAccountsOf, bankIdOf, bankOpenings, isBankLedger } from "@/lib/banks";
import type { BankEntry, OpeningItem } from "@/lib/brs";
import { closesWithOpenings, openingAgainstClosing, openingsTyped } from "@/lib/carryForward";
import { interestBefore } from "@/lib/fdInterest";
import { membersToLock } from "@/lib/lockedMembers";
import { type MemberStatement, getFinancialYearRange } from "@/lib/memberDues";
import { type RegisterMember, sharesHeld } from "@/lib/registers";
import type { SocietyProfile } from "@/lib/society";
import type { YearData, YearMember, YearTransaction } from "@/lib/useYearData";
import { accountsOfYear, statementsOfYear } from "@/lib/yearBooks";

/** chartSnapshot/audited/outside. The database leaves out what is empty: what is missing was nothing that day. */
export interface KeptOutside {
  /** The letterhead. */
  society?: Partial<Pick<SocietyProfile, (typeof LETTERHEAD)[number]>> | null;
  /** The bank of a society with one account, which has no name of its own in the setup. Missing: locked before this was kept. */
  bank?: Partial<Pick<SocietyProfile, (typeof BANK)[number]>> | null;
  /** Missing: no column of last year was printed. */
  lastYear?: KeptLastYear | null;
  rates?: RatesOfYear | null;
  /** Original cost of the assets on the first day; missing: the society doesn't keep it. */
  costs?: AssetCosts | null;
  /** What the books had added to each deposit before the first day. */
  interest?: Record<string, number> | null;
  /** Missing: too many to keep, in books nobody compared with the bank. */
  cheques?: KeptCheques | null;
}

/** Entries and typed items of earlier years that were still on the way to the bank on the first day. */
export interface KeptCheques {
  count: number;
  entries?: BankEntry[] | null;
  typed?: OpeningItem[] | null;
}

type Line = Pick<StatementLineOut, "key" | "label" | "amount">;

/** As much of last year's accounts as this year's papers print. */
export interface KeptLastYear {
  asOf: number;
  yearOver: boolean;
  surplus: number;
  totalAssets: number;
  /** The Income & Expenditure A/c on its last day. */
  generalFund: number;
  unlinked: number;
  income?: Line[];
  expenditure?: Line[];
  /** The accounts members were charged under. */
  charged?: string[];
  balances?: Array<{ account: string; opening: number; closing: number }>;
  /** What the year did to each fixed asset. */
  assets?: Array<{ account: string; added: number; depreciation: number; less: number }>;
}

const LETTERHEAD = ["name", "address", "registrationNo", "gstin"] as const;
const BANK = ["bankName", "bankAccountNumber"] as const;
/** More uncleared cheques of earlier years than this: nobody marks them, and the snapshot is to stay small. */
const MOST_CHEQUES = 150;

const outsideOf = (chart: ChartConfig | null | undefined): KeptOutside | null => chart?.audited?.outside || null;

const detailsOf = (society: Partial<SocietyProfile>, fields: ReadonlyArray<keyof SocietyProfile>) =>
  Object.fromEntries(fields.map((f) => [f, society[f] || ""]));

/** The society as a year's accounts are headed: a locked year keeps the name and address it was printed with. */
export function societyOfBooks<T extends SocietyProfile>(chart: ChartConfig, today: T): T {
  const kept = outsideOf(chart)?.society;
  return kept ? { ...today, ...detailsOf(kept, LETTERHEAD) } : today;
}

/**
 * The society with the bank that the year's only account was with: a locked
 * year keeps it when the society goes to another one. What wasn't entered on
 * the day of the lock can be added later, as long as the rest is still the
 * same: the number of another bank would be wrong beside its name. Not for
 * how to pay the society: that is always the bank of today.
 */
export function bankOfBooks<T extends Partial<Pick<SocietyProfile, (typeof BANK)[number]>>>(chart: ChartConfig | null | undefined, today: T): T {
  const kept = outsideOf(chart)?.bank;
  return kept && BANK.some((f) => kept[f] && kept[f] !== today[f]) ? { ...today, ...detailsOf(kept, BANK) } : today;
}

function keepLastYear(last: AccountsResult): KeptLastYear {
  const line = ({ key, label, amount }: StatementLineOut): Line => ({ key, label, amount });
  const rows = [...last.balances.values()].filter((r) => r.info.type !== "income" && r.info.type !== "expense");
  return {
    asOf: last.asOf,
    yearOver: last.yearOver,
    surplus: last.surplus,
    totalAssets: last.totalAssets,
    generalFund: closingGeneralFund(last),
    unlinked: last.members.unlinked,
    income: last.income.map(line),
    expenditure: last.expenditure.map(line),
    charged: [...new Set(last.postings.filter((p) => p.source === "charge").map((p) => p.ref))],
    balances: rows
      .filter((r) => r.opening || r.closing || isBankLedger(r.info.id))
      .map((r) => ({ account: r.info.id, opening: r.opening, closing: r.closing })),
    assets: rows
      .filter((r) => r.info.group === "Fixed assets")
      .map((r) => {
        const { added, depreciation, less } = movementOf(last, r.info.id);
        return { account: r.info.id, added, depreciation, less };
      })
      .filter((a) => a.added || a.depreciation || a.less),
  };
}

/** The other way round: accounts with what was kept, and nothing else in them. */
function lastYearFrom(kept: KeptLastYear, chart: ChartConfig): AccountsResult {
  const lines = (list: Line[] | undefined, group: string): StatementLineOut[] => (list || []).map((l) => ({ ...l, group }));
  const [income, expenditure] = [lines(kept.income, "Income"), lines(kept.expenditure, "Expenditure")];
  const total = (list: Line[]) => Math.round(list.reduce((s, l) => s + l.amount, 0) * 100) / 100;
  const posting = (source: Posting["source"], ref: string, changes: Array<[account: string, amount: number]>): Posting => ({
    date: kept.asOf,
    source,
    ref,
    narration: "",
    lines: changes.map(([account, amount]) => ({ account, amount })),
  });
  return {
    asOf: kept.asOf,
    yearOver: kept.yearOver,
    postings: [
      ...(kept.charged || []).map((account) => posting("charge", account, [])),
      ...(kept.assets || []).flatMap(({ account, added, depreciation, less }) => [
        posting("journal", "", [[account, added]]),
        posting("journal", "", [[DEPRECIATION, depreciation], [account, -depreciation]]),
        posting("journal", "", [[account, -less]]),
      ]),
    ],
    balances: new Map(
      (kept.balances || []).map(({ account, opening, closing }) => {
        const change = Math.round((closing - opening) * 100) / 100;
        return [account, { info: accountInfo(account, chart), opening, closing, debit: Math.max(change, 0), credit: Math.max(-change, 0) }];
      }),
    ),
    income,
    expenditure,
    totalIncome: total(income),
    totalExpenditure: total(expenditure),
    surplus: kept.surplus,
    liabilities: [{ key: "generalFund", label: "Income & expenditure account", amount: kept.generalFund, group: "Capital" }],
    assets: [],
    totalLiabilities: kept.totalAssets,
    totalAssets: kept.totalAssets,
    openingGeneralFund: Math.round((kept.generalFund - kept.surplus) * 100) / 100,
    openingDifference: 0,
    members: { dues: 0, advances: 0, booksNet: 0, statementsNet: 0, unlinked: kept.unlinked, notLinked: [] },
    unpaid: [],
    funds: [],
    trial: [],
    checks: [],
  };
}

/**
 * Last year's accounts as this year's papers have them beside its own. Null
 * while this year's opening figures were typed from the audited balance sheet
 * and the older year, added later, doesn't close with them: it isn't entered
 * in full yet, and its figures would be printed as if they were last year's.
 * A locked year keeps what it was printed with.
 */
export function lastYearShown({
  year,
  previousYear,
  books,
  statements,
  chart,
  now,
}: {
  year: YearData | null | undefined;
  previousYear: YearData | null | undefined;
  /** The books of the year before as they are now. */
  books: AccountsResult | null;
  /** This year's. */
  statements: Map<string, MemberStatement>;
  chart: ChartConfig;
  now: number;
}): AccountsResult | null {
  const kept = outsideOf(chart);
  if (kept) return kept.lastYear ? lastYearFrom(kept.lastYear, chart) : null;
  // Years locked under an older version always had the column.
  if (!books || !year || !previousYear || printsAsLocked(chart) || !openingsTyped(year)) return books;
  const opening = accountsOfYear(year, [], { statements, demands: [] }, chart, now);
  return opening && closesWithOpenings(openingAgainstClosing(books, opening, chart)) ? books : null;
}

/** The records a year is locked with, read afresh (loadYearToLock in useYearData.ts). */
export interface YearToLock {
  society: SocietyProfile;
  /** The society's setup of heads, funds and assets. */
  chart: ChartConfig;
  fds: Record<string, Omit<FixedDeposit, "id">> | null;
  members: YearMember[];
  year: YearData;
  transactions: YearTransaction[];
  legacyOpening: Record<string, number>;
  previousYear: YearData | null;
  previousTransactions: YearTransaction[];
  previousLegacyOpening: Record<string, number>;
  /** The years before without a gap, the latest first. */
  earlierYears: OtherYear[];
  /** All of the society's years, for the interest they added to the deposits. */
  societyYears: YearData[];
}

const ENTRY_FIELDS = [
  "id", "date", "amount", "transactionType", "type", "paymentMethod", "bankId", "clearedOn", "chequeNumber", "receiptNumber",
  "memberId", "memberName", "incomeType", "expenseType", "reason", "payee", "paymentRef", "bounceOf", "endedFdId",
] as const satisfies ReadonlyArray<keyof BankEntry>;

function keepCheques(data: YearToLock, chart: ChartConfig, start: number): KeptCheques | null {
  const own = new Set(Object.keys(data.year.brsOpening || {}));
  const entries = new Map<string, BankEntry>();
  const typed = new Map<string, OpeningItem>();
  bankAccountsOf(chart, data.transactions, bankOpenings(data.year)).forEach(({ id }) => {
    const carried = carriedOver(data, id);
    const items = bankItemsOfYear(data, start, id);
    // With the receipts of cheques that came back this year.
    const wanted = new Set(items.flatMap((i) => (i.source === "earlier" ? [i.id] : i.returnOf ? [i.returnOf] : [])));
    carried.entries.forEach((t) => {
      if (wanted.has(t.id) && bankIdOf(t) === id) entries.set(t.id, Object.fromEntries(ENTRY_FIELDS.map((f) => [f, t[f] ?? null])) as unknown as BankEntry);
    });
    carried.typed.forEach((o) => !own.has(o.id) && items.some((i) => i.source === "opening" && i.id === o.id) && typed.set(o.id, o));
  });
  const count = entries.size + typed.size;
  return count > MOST_CHEQUES ? null : { count, entries: [...entries.values()], typed: [...typed.values()] };
}

/** What is stored as chartSnapshot when a year is locked: its setup, and what its papers read from elsewhere. */
export function snapshotForLock(data: YearToLock, now: number): ChartConfig {
  const { year, previousYear, members, transactions } = data;
  const range = getFinancialYearRange(year.year);
  const setup = chartOfYear({ headPlaces: year.headPlaces }, data.chart);
  const books = statementsOfYear(year, members, transactions, data.legacyOpening);
  const accounts = accountsOfYear(year, transactions, books, setup, now);
  const audited: ChartConfig["audited"] = {
    fds: data.fds,
    shares: sharesHeld(members as RegisterMember[], (range?.end ?? now) - 1),
    members: membersToLock(members),
  };
  if (accounts && range) {
    const last = previousYear && statementsOfYear(previousYear, members, data.previousTransactions, data.previousLegacyOpening);
    const lastBooks = last && accountsOfYear(previousYear, data.previousTransactions, last, chartOfYear(previousYear, data.chart), now);
    const shown = lastYearShown({ year, previousYear, books: lastBooks, statements: books.statements, chart: setup, now });
    const rates = ratesOf(setup, year, previousYear);
    const fds = Object.entries(data.fds || {}).map(([id, f]) => ({ ...f, id }));
    audited.outside = {
      society: detailsOf(data.society, LETTERHEAD),
      bank: detailsOf(data.society, BANK),
      lastYear: shown && keepLastYear(shown),
      rates,
      costs: costsOf(accounts, assetRegister(accounts, setup, rates).map((a) => a.account), year, previousYear, shown),
      interest: Object.fromEntries(interestBefore(fds, year, data.societyYears, setup)),
      cheques: keepCheques(data, setup, range.start),
    };
  }
  return chartSnapshot(setup, audited);
}
