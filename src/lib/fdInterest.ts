/**
 * The interest of a year on the society's fixed deposits, deposit by deposit:
 * what their rates give, what the accounts have of it already, and what is
 * still to be entered. Every rupee is to count once, before tax, in the year
 * it belongs to. Also the two lists the auditor asks for: what is kept in
 * deposits for each fund, and the register of investments.
 */
import {
  type AccountsResult,
  type AccountsTransaction,
  type ChartConfig,
  FD_ACCRUAL_PRESET,
  type FixedDeposit,
  type Journal,
  type OpeningBalanceItem,
  RESERVE_FUND,
  canBeInterest,
  depositInterest,
  depositsInBooks,
  fdInterestBetween,
  fdValue,
  fdsHeldOn,
  isOwnReserveFund,
  isReserveAccount,
} from "@/lib/accounts";
import { formatDate } from "@/lib/dateFormat";
import { FD_RENEWAL_PRESET } from "@/lib/fdRenewal";
import { getFinancialYearRange } from "@/lib/memberDues";
import type { ExcelTable } from "@/lib/tableExcel";
import { FD_INTEREST_HEADS } from "@/lib/transactionHeads";

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;
const DAY = 86400000;
const putInto = (held: FixedDeposit[]) => held.reduce((s, f) => s + (Number(f.principal) || 0), 0);

type StoredJournal = Omit<Journal, "id">;
type Journals = Record<string, StoredJournal> | null | undefined;

/** Tax the bank took off interest; its other line says where the interest stands (TDS_PRESET entries). */
export const TDS_PRESET = "tds-bank";

/** An adjustment's debits less its credits on one account. */
const onAccount = (j: StoredJournal, account: string) =>
  round2((j.lines || []).reduce((s, l) => (l.account === account ? s + (Number(l.debit) || 0) - (Number(l.credit) || 0) : s), 0));

/**
 * Interest added to deposits by an adjustment, however it was made: with its
 * own form, or as debit and credit lines. Not a renewal, whose deposit ended.
 */
const addsInterest = (j: StoredJournal): boolean =>
  j.preset !== FD_RENEWAL_PRESET &&
  onAccount(j, "investments") > 0 &&
  (j.preset === FD_ACCRUAL_PRESET ||
    (j.lines || []).some((l) => Number(l.credit) > 0 && l.account.startsWith("inc:") && [...FD_INTEREST_HEADS, "Bank Interest"].includes(l.account.slice(4))));

/**
 * The entry of the button that the Funds page had before: one for all the
 * year's growing deposits, often corrected to the bank's figure afterwards.
 */
const FOR_ALL = /^Interest built up on cumulative fixed deposits\b/i;

/** What the year's adjustments added to each deposit they name, less the tax taken off it. */
export function interestByDeposit(journals: Journals): Map<string, number> {
  const out = new Map<string, number>();
  Object.values(journals || {}).forEach((j) => {
    if (!j.fdId || j.preset === FD_RENEWAL_PRESET) return;
    out.set(j.fdId, round2((out.get(j.fdId) || 0) + onAccount(j, "investments")));
  });
  return out;
}

/** Interest the year's entries added to deposits without naming one. */
export const interestWithoutName = (journals: Journals): number =>
  round2(Object.values(journals || {}).reduce((s, j) => (!j.fdId && addsInterest(j) ? s + onAccount(j, "investments") : s), 0));

/** A year with its adjustments and what it began with. */
export interface YearOfDeposits {
  start: number;
  end: number;
  journals: Journals;
  openingBalances?: Record<string, OpeningBalanceItem> | null;
}

/** What a year's entries added to each growing deposit; null: no interest is entered there at all. */
function addedIn(fds: FixedDeposit[], year: YearOfDeposits, chart?: ChartConfig): Map<string, number> | null {
  const lines = interestOfYear(fds, year, chart, year.journals);
  const named = interestByDeposit(year.journals);
  if (!named.size && !lines.some((l) => l.entered)) return null;
  return new Map(
    fds.map((f) => {
      const own = named.get(f.id) || 0;
      const line = lines.find((l) => l.fd.id === f.id);
      // Only its tax may name it, when the interest was entered for all in one amount.
      return [f.id, own > 0 || !line?.entered ? own : round2(own + line.amount)];
    }),
  );
}

/**
 * What the books had added to each growing deposit when a year began, as far
 * as it can be told: year by year the entries that name it, or its part of
 * those that name none, and what its rate gives for the time that isn't in the
 * app. What a year began with says how much of that the books really had.
 */
export function interestAtStart(
  fds: FixedDeposit[],
  { year, earlier = [], chart }: { year: Omit<YearOfDeposits, "journals">; /** The years before it that are in the app. */ earlier?: YearOfDeposits[]; chart?: ChartConfig },
): Map<string, number> {
  const sums = new Map(fds.filter((f) => f.payout === "cumulative").map((f) => [f.id, 0]));
  const add = (f: FixedDeposit, amount: number) => sums.has(f.id) && sums.set(f.id, round2((sums.get(f.id) || 0) + amount));
  let from = 0;
  const begin = (y: Omit<YearOfDeposits, "journals">) => {
    fds.forEach((f) => add(f, fdInterestBetween(f, from, y.start)));
    from = Math.max(from, y.start);
    const began = Object.values(y.openingBalances || {}).reduce((s, o) => (o.account === "investments" ? s + (Number(o.amount) || 0) : s), 0);
    if (!(began > 0)) return;
    const held = fdsHeldOn(fds, y.start - 1);
    const more = round2(began - putInto(held));
    if (Math.abs(more) < 1) held.forEach((f) => sums.has(f.id) && sums.set(f.id, 0));
    else if (canBeInterest(held, y.start, more)) {
      const amounts = depositsAtBooks(held, { inBooks: began, date: y.start, known: sums });
      held.forEach((f) => sums.has(f.id) && sums.set(f.id, round2((amounts.get(f.id) || 0) - f.principal)));
    }
  };
  earlier
    .filter((y) => y.start < year.start)
    .sort((a, b) => a.start - b.start)
    .forEach((y) => {
      begin(y);
      const added = addedIn(fds, y, chart);
      fds.forEach((f) => add(f, added?.get(f.id) || 0));
      // Nothing entered there at all: perhaps its figures were only typed from the printed accounts, so by the rate.
      if (added) from = y.end;
    });
  begin(year);
  return sums;
}

/** What the books have added to each growing deposit by a year: until it began, and by its own entries. */
export function interestPerDeposit(
  fds: FixedDeposit[],
  { year, earlier, chart, before }: {
    year: YearOfDeposits;
    earlier?: YearOfDeposits[];
    chart?: ChartConfig;
    /** interestAtStart, as a locked year keeps it (lockedYear.ts). */
    before?: Record<string, number> | null;
  },
): Map<string, number> {
  const atStart = interestAtStart(fds, { year, earlier, chart });
  const added = addedIn(fds, year, chart);
  return new Map(Array.from(atStart, ([id, n]) => [id, Math.max(round2((before?.[id] ?? n) + (added?.get(id) || 0)), 0)]));
}

/**
 * The interest of each deposit held that the books have already, which is
 * left out when it ends or is renewed: what they hold beyond the amounts put
 * in. When that can't be interest (a deposit isn't listed yet), only what the
 * entries say that name the deposit.
 */
export function interestCounted(
  held: FixedDeposit[],
  { date, inBooks, known, named = new Map() }: { date: number; inBooks: number; /** interestPerDeposit. */ known: Map<string, number>; named?: Map<string, number> },
): Map<string, number> {
  const more = round2(inBooks - putInto(held));
  const amounts = depositsAtBooks(held, { inBooks, date, known });
  const byName = Math.abs(more) >= 1 && !canBeInterest(held, date, more);
  return new Map(
    held
      .filter((f) => f.payout === "cumulative")
      .map((f) => [
        f.id,
        byName ? Math.max(Math.min(named.get(f.id) || 0, round2(inBooks - f.principal)), 0) : more < 1 ? 0 : round2((amounts.get(f.id) || 0) - f.principal),
      ]),
  );
}

/** The deposits whose amounts together come nearest to `amount`; one by one when there are very many. */
function nearest<T extends { amount: number }>(items: T[], amount: number): T[] {
  if (items.length > 14) {
    let rest = amount;
    return items.filter((i) => {
      if (rest < i.amount / 2) return false;
      rest -= i.amount;
      return true;
    });
  }
  let best: T[] = [];
  let apart = Math.abs(amount);
  for (let set = 1; set < 1 << items.length; set++) {
    const chosen = items.filter((_, i) => set & (1 << i));
    const gap = Math.abs(chosen.reduce((s, i) => s + i.amount, 0) - amount);
    if (gap < apart - 0.004) [best, apart] = [chosen, gap];
  }
  return best;
}

export interface DepositInterest {
  fd: FixedDeposit;
  /** The year's income, or the fund the deposit is held for. */
  account: string;
  /** What its rate gives for the year. */
  amount: number;
  /** The accounts have it, at this or the bank's own figure. */
  entered: boolean;
  /** The deposit ended in a later year and this was entered then, with all the rest ("perhaps": it wasn't kept how much). */
  atEnd?: "all" | "perhaps";
}

/**
 * The growing deposits of a year with their interest, and whether it is in
 * the accounts. An entry that names its deposit is that deposit's, whatever
 * the bank's figure; one that names none is given to the deposits whose
 * interest comes nearest to it.
 */
export function interestOfYear(
  fds: FixedDeposit[],
  year: { start: number; end: number },
  chart: ChartConfig | undefined,
  journals: Journals,
  /** The society's years: what those after this one added before the deposit ended. */
  years?: BooksOfYear[] | null,
): DepositInterest[] {
  const later = datesOf(years).filter((y) => y.start >= year.end);
  const atEnd = (fd: FixedDeposit, amount: number): DepositInterest["atEnd"] => {
    if (fd.status !== "closed") return undefined;
    const counted = fd.closedWith?.counted;
    if (typeof counted !== "number") return "perhaps";
    const since = later.reduce((s, y) => (y.start <= (fd.closedOn || 0) ? s + (addedIn(fds, y, chart)?.get(fd.id) || 0) : s), 0);
    return counted - since < fdInterestBetween(fd, fd.startDate, year.start) + amount / 2 ? "all" : undefined;
  };
  const lines: DepositInterest[] = depositInterest(fds, year, chart).map((l) => ({ ...l, entered: false, atEnd: atEnd(l.fd, l.amount) }));
  const place = (account: string) => (account.startsWith("fund:") ? account : "");
  const unnamed = new Map<string, number>();
  Object.values(journals || {}).forEach((j) => {
    if (!addsInterest(j)) return;
    const own = j.fdId && lines.find((l) => l.fd.id === j.fdId);
    if (own) own.entered = true;
    if (j.fdId) return;
    if (FOR_ALL.test(j.narration || "")) {
      lines.forEach((l) => (l.entered = true));
      return;
    }
    (j.lines || []).forEach((l) => {
      const amount = (Number(l.credit) || 0) - (Number(l.debit) || 0);
      if (l.account !== "investments" && amount) unnamed.set(place(l.account), round2((unnamed.get(place(l.account)) || 0) + amount));
    });
  });
  unnamed.forEach((amount, to) => {
    const open = lines.filter((l) => !l.entered && l.atEnd !== "all");
    const same = open.filter((l) => place(l.account) === to);
    nearest(same.length ? same : open, amount).forEach((l) => (l.entered = true));
  });
  return lines;
}

/** Growing deposits held in the year that have no rate, so nothing can be worked out for them. */
export const withoutRate = (fds: FixedDeposit[]): FixedDeposit[] => fds.filter((f) => f.status === "active" && f.payout === "cumulative" && !f.rate);

/** Two entries for each deposit: its interest before tax, and the tax the bank took off. */
export function interestJournals(
  rows: Array<{ fd: FixedDeposit; account: string; interest: number; tds: number }>,
  date: number,
  byEmail = "",
  now = Date.now(),
): StoredJournal[] {
  return rows.flatMap(({ fd, account, interest, tds }) => {
    const which = depositName(fd);
    const entry = (narration: string, preset: string, debit: string, credit: string, amount: number) => ({
      date,
      narration,
      preset,
      fdId: fd.id,
      reverseNextYear: false,
      lines: [
        { account: debit, debit: round2(amount), credit: 0 },
        { account: credit, debit: 0, credit: round2(amount) },
      ],
      createdAt: now,
      byEmail,
    });
    return [
      ...(interest > 0 ? [entry(`Interest added to F.D. ${which}`, FD_ACCRUAL_PRESET, "investments", account, interest)] : []),
      ...(tds > 0 ? [entry(`TDS deducted by the bank on the interest of F.D. ${which}`, TDS_PRESET, "tdsReceivable", "investments", tds)] : []),
    ];
  });
}

/** "Sample Bank 2207". */
export const depositName = (fd: Pick<FixedDeposit, "bank" | "number">) => [fd.bank, fd.number].filter(Boolean).join(" ").trim();

/**
 * What the books hold for each deposit: the amount put in and the interest
 * they added, shared out by what each earned. Without interest when the
 * books' figure can't be these deposits.
 */
export function depositsAtBooks(
  held: FixedDeposit[],
  { inBooks, date, known }: { inBooks: number; date: number; /** interestPerDeposit. */ known: Map<string, number> },
): Map<string, number> {
  const out = new Map(held.map((f) => [f.id, round2(Number(f.principal) || 0)]));
  const more = round2(inBooks - held.reduce((s, f) => s + (Number(f.principal) || 0), 0));
  if (more < 0.005 || !canBeInterest(held, date, more)) return out;
  const growing = held.filter((f) => f.payout === "cumulative");
  let shares = growing.map((f) => known.get(f.id) || 0);
  if (!shares.some((n) => n > 0)) shares = growing.map((f) => Math.max(fdValue({ ...f, rate: f.rate || 10 }, date) - f.principal, 0));
  const total = shares.reduce((s, n) => s + n, 0);
  if (!total) return out;
  let rest = more;
  const lastOne = shares.reduce((at, n, i) => (n > 0 ? i : at), 0);
  growing.forEach((f, i) => {
    const last = i === lastOne;
    const part = last ? rest : shares[i] > 0 ? round2((more * shares[i]) / total) : 0;
    rest = round2(rest - part);
    out.set(f.id, round2((out.get(f.id) || 0) + part));
  });
  return out;
}

interface BooksOfYear {
  year?: string;
  journals?: Journals;
  openingBalances?: Record<string, OpeningBalanceItem> | null;
}
/** Years with their dates; one whose name can't be read is left out. */
const datesOf = (years?: BooksOfYear[] | null): YearOfDeposits[] =>
  (years || []).flatMap((y) => {
    const range = getFinancialYearRange(y.year);
    return range ? [{ ...range, journals: y.journals, openingBalances: y.openingBalances }] : [];
  });

/** What the books have added to each deposit by a year, out of that year and those before it (interestPerDeposit). `years`: all of the society, or the one before. */
export function interestAdded(fds: FixedDeposit[], year: BooksOfYear, years: BooksOfYear[] | BooksOfYear | null | undefined, chart?: ChartConfig): Map<string, number> {
  const [now = { start: 0, end: 0, journals: year.journals }] = datesOf([year]);
  return interestPerDeposit(fds, { year: now, earlier: datesOf(Array.isArray(years) ? years : years && [years]), chart, before: chart?.audited?.outside?.interest });
}

/** What they had added when the year began, to be kept when it is locked (lockedYear.ts). */
export const interestBefore = (fds: FixedDeposit[], year: BooksOfYear, years: BooksOfYear[], chart?: ChartConfig): Map<string, number> =>
  new Map(datesOf([year]).flatMap((now) => [...interestAtStart(fds, { year: now, earlier: datesOf(years), chart })]));

/** interestCounted for a year of the society: what “Closed” and “Renew” start from. */
export function countedInterest(
  fds: FixedDeposit[],
  { date, inBooks, year, years, chart }: { date: number; inBooks: number; year: BooksOfYear; years?: BooksOfYear[] | null; chart?: ChartConfig },
): Map<string, number> {
  const start = getFinancialYearRange(year.year)?.start ?? 0;
  const named = new Map<string, number>();
  [...datesOf(years).filter((y) => y.start < start), year].forEach((y) => interestByDeposit(y.journals).forEach((n, id) => named.set(id, round2((named.get(id) || 0) + n))));
  return interestCounted(fdsHeldOn(fds, date), { date, inBooks, known: interestAdded(fds, year, years, chart), named });
}

export interface DepositsHeld {
  /** With the interest the books added to them. */
  items: Array<{ fd: FixedDeposit; amount: number }>;
  /** … and how much of it is interest. */
  interest: number;
  /** What the books have beyond these (less than nothing: these are more). */
  rest: number;
}

/** The deposits held on a day at what the books hold for each, and what that doesn't explain. `known`: interestAdded. */
export function depositsHeld(fds: FixedDeposit[], { date, inBooks, known = new Map() }: { date: number; inBooks: number; known?: Map<string, number> }): DepositsHeld {
  const held = fdsHeldOn(fds, date);
  const listed = depositsInBooks(fds, date, inBooks);
  const amounts = depositsAtBooks(held, { inBooks, date, known });
  const items = listed && !listed.rest ? listed.items : held.map((fd) => ({ fd, amount: amounts.get(fd.id) || 0 }));
  const total = round2(items.reduce((s, i) => s + i.amount, 0));
  return {
    items,
    interest: round2(total - held.reduce((s, f) => s + (Number(f.principal) || 0), 0)),
    rest: Math.abs(inBooks - total) < 1 ? 0 : round2(inBooks - total),
  };
}

export interface FundInDeposits {
  name: string;
  /** The fund's balance. */
  balance: number;
  /** Kept for it in fixed deposits. */
  deposits: number;
  /** Less than nothing: more is kept in deposits than the fund has. */
  short: number;
}

/** Each fund beside the deposits held for it; none while no deposit is marked with a fund. */
export function fundsInDeposits(funds: AccountsResult["funds"], held: FixedDeposit[], amounts: Map<string, number>, chart: ChartConfig): FundInDeposits[] {
  if (!held.some((f) => f.fundId)) return [];
  const isReserve = (id: string) => id === RESERVE_FUND || isOwnReserveFund(chart.funds?.[id]);
  const kept = (is: (id: string) => boolean) => round2(held.reduce((s, f) => (f.fundId && is(f.fundId) ? s + (amounts.get(f.id) || 0) : s), 0));
  const row = (name: string, balance: number, deposits: number) => ({ name, balance: round2(balance), deposits, short: round2(balance - deposits) });
  const reserve = funds.filter((f) => isReserveAccount(f.account) || isReserve(f.id));
  const rows = [
    row("Reserve Fund", reserve.reduce((s, f) => s + f.closing, 0), kept(isReserve)),
    ...funds.filter((f) => !reserve.includes(f)).map((f) => row(f.name, f.closing, kept((id) => id === f.id))),
  ];
  return rows.filter((r) => Math.abs(r.balance) > 0.004 || r.deposits > 0.004);
}

/** Interest (before tax) and TDS of the year for each deposit, as far as the entries name it. `other`: entries that name none. */
export function depositEarnings(
  journals: Journals,
  transactions: AccountsTransaction[],
): { of: Map<string, { interest: number; tds: number }>; other: { interest: number; tds: number } } {
  const of = new Map<string, { interest: number; tds: number }>();
  const other = { interest: 0, tds: 0 };
  const add = (id: string | null | undefined, interest: number, tds: number) => {
    const to = id ? of.get(id) || { interest: 0, tds: 0 } : other;
    to.interest = round2(to.interest + interest);
    to.tds = round2(to.tds + tds);
    if (id) of.set(id, to);
  };
  Object.values(journals || {}).forEach((j) => {
    const tds = onAccount(j, "tdsReceivable");
    const added = onAccount(j, "investments");
    if (j.preset === FD_RENEWAL_PRESET || addsInterest(j)) add(j.fdId, added + tds, tds);
    // Taken off interest that was entered in full, or on top of what was entered after tax.
    else if (j.preset === TDS_PRESET) add(j.fdId, added < 0 ? 0 : tds, tds);
  });
  transactions.forEach((t) => {
    if (t.transactionType !== "income" || !FD_INTEREST_HEADS.includes(t.incomeType || "")) return;
    add(t.endedFdId || t.interestOfFdId, (t.type === "debit" ? -1 : 1) * (Number(t.amount) || 0), 0);
  });
  return { of, other };
}

const orNone = (n: number) => (Math.abs(n) > 0.004 ? n : null);

/** The deposits of a year: held on its last day (or today), made or ended in it. The register has those of all years. */
export const depositsOfYear = (fds: FixedDeposit[], year: { start: number; end: number }): FixedDeposit[] =>
  fds.filter((f) => f.startDate < year.end && !(f.status === "closed" && (f.closedOn || 0) < year.start));

/** The register of investments of a year: every deposit held in it, with its interest and what became of it. */
export function investmentRegister(
  ofYear: FixedDeposit[],
  {
    society,
    yearLabel,
    asOf,
    amounts,
    journals,
    transactions,
    fundName,
  }: {
    society: string;
    yearLabel: string;
    asOf: number;
    /** What the books hold for each (depositsAtBooks). */
    amounts: Map<string, number>;
    journals: Journals;
    transactions: AccountsTransaction[];
    fundName: (id?: string | null) => string;
  },
): ExcelTable {
  const { of, other } = depositEarnings(journals, transactions);
  const sum = (pick: (f: FixedDeposit) => number) => round2(ofYear.reduce((s, f) => s + pick(f), 0));
  const became = (f: FixedDeposit) => {
    const next = f.closedWith?.renewedAs && ofYear.find((n) => n.id === f.closedWith?.renewedAs);
    if (!f.closedOn || f.status !== "closed" || f.closedOn > asOf) return "Held";
    return next ? `Renewed ${formatDate(f.closedOn)}${next.number ? ` as no. ${next.number}` : ""}` : `Ended ${formatDate(f.closedOn)}`;
  };
  return {
    sheet: "Investment register",
    title: [society, "Register of investments (fixed deposits)", `Financial year ${yearLabel}, as on ${formatDate(asOf)}`],
    columns: [
      { header: "Receipt no.", width: 13 },
      { header: "Bank", width: 20 },
      { header: "Date", width: 11 },
      { header: "Period", width: 11 },
      { header: "Rate", width: 8 },
      { header: "Amount (₹)", width: 14, money: true },
      { header: "Due date", width: 11 },
      { header: "Interest", width: 11 },
      { header: "Held for", width: 15 },
      { header: "Interest of the year, before tax (₹)", width: 14, money: true },
      { header: "TDS (₹)", width: 12, money: true },
      { header: "In the books (₹)", width: 14, money: true },
      { header: "Held, renewed or ended", width: 17 },
    ],
    rows: [
      ...ofYear.map((f) => [
        f.number || "",
        f.bank || "",
        formatDate(f.startDate),
        periodOf(f),
        f.rate ? `${f.rate}%` : "",
        round2(f.principal),
        formatDate(f.maturityDate),
        f.payout === "cumulative" ? "Added to it" : "Paid out",
        fundName(f.fundId),
        orNone(of.get(f.id)?.interest || 0),
        orNone(of.get(f.id)?.tds || 0),
        amounts.has(f.id) ? (amounts.get(f.id) as number) : null,
        became(f),
      ]),
      ...(orNone(other.interest) || orNone(other.tds)
        ? [["", "Entered without naming the F.D.", "", "", "", null, "", "", "", orNone(other.interest), orNone(other.tds), null, ""]]
        : []),
    ],
    footer: [
      [
        "Total",
        "",
        "",
        "",
        "",
        null,
        "",
        "",
        "",
        orNone(round2(sum((f) => of.get(f.id)?.interest || 0) + other.interest)),
        orNone(round2(sum((f) => of.get(f.id)?.tds || 0) + other.tds)),
        sum((f) => amounts.get(f.id) || 0),
        "",
      ],
    ],
    notes: ["“In the books” is the amount put in and the interest added to it so far. Interest earned but not yet received isn't in this list."],
  };
}

/** "12 months", or the days when it isn't whole months. */
export function periodOf(fd: Pick<FixedDeposit, "startDate" | "maturityDate">): string {
  const from = new Date(fd.startDate);
  const months = Math.round((fd.maturityDate - fd.startDate) / (30.4375 * DAY));
  const to = new Date(from.getFullYear(), from.getMonth() + months, from.getDate()).getTime();
  // Receipts end on the same day of the month, or the day before.
  if (months > 0 && Math.abs(to - fd.maturityDate) <= DAY) return `${months} month${months === 1 ? "" : "s"}`;
  return `${Math.round((fd.maturityDate - fd.startDate) / DAY)} days`;
}
