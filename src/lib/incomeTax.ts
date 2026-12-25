/**
 * The working for the society's own income-tax return: a sheet for the
 * accountant who files it, not the return. What members pay is their own
 * money and not taxed; interest from banks and what outsiders pay is, and
 * interest from co-operative societies may be taken off again. So the income
 * of the year is sorted into these places, and every account and deposit is
 * listed with its interest and the tax the bank deducted.
 *
 * What the books don't say (is this a co-operative bank, who paid this
 * "other income") is proposed from the names and can be changed. The choices
 * are kept in societies/{id}/accounts/records/tax.
 */
import {
  type AccountsResult,
  type AccountsTransaction,
  type ChartConfig,
  FD_ACCRUAL_PRESET,
  type FixedDeposit,
  type Journal,
  type OpeningBalanceItem,
  type Posting,
  accountInfo,
  fdInterestBetween,
  fdsHeldOn,
  headKey,
  interestBuiltUp,
} from "@/lib/accounts";
import { type BankAccount, REMOVED_BANK, bankIdOf } from "@/lib/banks";
import { formatDate } from "@/lib/dateFormat";
import { interestInBooks } from "@/lib/fdClosing";
import { FD_RENEWAL_PRESET } from "@/lib/fdRenewal";
import { formatMoney, formatMoneyShort, monthName, plainWords } from "@/lib/format";
import { bankOfBooks } from "@/lib/lockedYear";
import { type DuesMember, INTEREST_HEAD_NAME, isIncomeFromMember } from "@/lib/memberDues";
import type { Paper, PaperLine } from "@/lib/paper";
import type { SocietyProfile } from "@/lib/society";
import type { ExcelCell, ExcelTable } from "@/lib/tableExcel";
import { type TdsEntry, tdsMonths } from "@/lib/tds";
import { FD_INTEREST_HEAD } from "@/lib/transactionHeads";

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;
const sum = (amounts: number[]) => round2(amounts.reduce((s, n) => s + n, 0));

// ---- the law, year by year --------------------------------------------------------
// Years are named by the one they start in: 2025 is 2025-2026.

const short = (year: number) => `${year}-${String(year + 1).slice(2)}`;

/** Names of the law's parts. Income up to 31/03/2026 stays under the old Act. */
const LAWS = [
  {
    from: 2026,
    act: "Income-tax Act, 2025",
    year: (y: number) => `tax year ${short(y)}`,
    filing: "section 263",
    deduction: "section 149",
    late: " (section 122)",
    certificate: "Form 131",
    statement: "Form 168 (old Form 26AS)",
  },
  {
    from: 0,
    act: "Income-tax Act, 1961",
    year: (y: number) => `assessment year ${short(y + 1)}`,
    filing: "section 139",
    deduction: "section 80P",
    late: "",
    certificate: "Form 16A",
    statement: "Form 26AS",
  },
];
export const taxLaw = (year: number) => LAWS.find((law) => year >= law.from) as (typeof LAWS)[number];

/** Rates for a co-operative society: [up to, %]. Above one crore a surcharge comes on top, which isn't worked out. */
const RATES = [{ from: 2024, to: 2026, slabs: [[10000, 10], [20000, 20], [10000000, 30]], cess: 4 }];

const ratesOf = (year: number) => RATES.find((r) => year >= r.from && year <= r.to);

/** Tax and cess in whole rupees; null for a year or an income the rates here aren't for. */
export function taxOn(income: number, year: number): { tax: number; cess: number } | null {
  const rates = ratesOf(year);
  if (!rates || income > rates.slabs[rates.slabs.length - 1][0]) return null;
  let from = 0;
  let tax = 0;
  rates.slabs.forEach(([upTo, percent]) => {
    tax += (Math.max(Math.min(income, upTo) - from, 0) * percent) / 100;
    from = upTo;
  });
  tax = Math.round(tax);
  return { tax, cess: Math.round((tax * rates.cess) / 100) };
}

/** Years whose last day for the return was moved. Otherwise 31 October, as co-operative law asks for an audit. */
const MOVED: Record<number, Date> = {
  2020: new Date(2022, 2, 15),
  2021: new Date(2022, 10, 7),
  2023: new Date(2024, 10, 15),
  2024: new Date(2025, 11, 10),
  2025: new Date(2026, 10, 21),
};
/** Null: a year before these, whose day was another one and moved as well. */
export const returnDue = (year: number): number | null => (year < 2020 ? null : (MOVED[year] ?? new Date(year + 1, 9, 31)).getTime());

/** Interest of a year above which a bank deducts tax. */
const bankTaxLimit = (year: number) => (year >= 2025 ? 50000 : 40000);
/** Tax left to pay from which it falls due in the year itself. */
const ADVANCE_TAX = 10000;

// ---- where an income belongs ---------------------------------------------------------

export type Place = "members" | "coop" | "banks" | "outsiders" | "open";
/** "bank": interest, which goes by the bank it comes from. */
export type HeadChoice = Place | "bank";
type Payer = "members" | "others";

export const PLACE_NAMES: Record<HeadChoice, string> = {
  members: "From members: not taxed",
  bank: "Interest, by the kind of bank",
  coop: "From co-operative banks and societies",
  banks: "Interest from other banks",
  outsiders: "Other income from outsiders",
  open: "To be decided",
};
const PLACES: Place[] = ["members", "coop", "banks", "outsiders", "open"];

/** societies/{id}/accounts/records/tax: what was chosen instead of the proposal. */
export interface TaxChoices {
  /** By headKey("income", …); with "~members" behind it, what members paid under that head. */
  heads?: Record<string, HeadChoice> | null;
  /** By the bank's name in plain words. */
  banks?: Record<string, "coop" | "other"> | null;
}

/** Words only: "The Sample Co-operative Bank Ltd." and "Sample Co-op. Bank" are the same. */
const plain = (text: string | null | undefined) =>
  plainWords(text)
    .replace(/\bco ?op(erative)?\b/g, "coop")
    .replace(/\b(the|ltd|limited)\b/g, "")
    .replace(/ +/g, " ")
    .trim();
const inWords = (text: string, words: string) => ` ${text} `.includes(` ${words} `);

/** Tried from the top, on the head's plain name. */
const HEAD_WORDS: Array<[HeadChoice, RegExp]> = [
  ["members", /\b(arrears?|late|delay(ed)?|overdue|dues|members?)\b/],
  ["open", /\bloans?\b/],
  // On a tax refund or on the electricity deposit: interest, but not from a bank.
  ["outsiders", /^(?=.*\binterest\b).*\b(tax|electric(ity)?|light|mseb|msedcl|security)\b/],
  ["bank", /\b(interest|f ?d( ?r)?)\b/],
  ["coop", /\bdividend\b/],
  ["outsiders", /\b(tower|mobile|antenna|hoardings?|banners?|adverti[a-z]*|scrap|raddi|atm|kiosk|stall|tender|hall|club ?house|terrace|rent|hire|lease|licen[cs]e|shooting)\b/],
  ["members", /\b(maintenance|contribution|sinking|repairs?|non occupancy|noc|transfer|entrance|service|society charges)\b/],
];
/** Where a head belongs by its name, when no member paid it. */
export const proposedPlace = (head: string): HeadChoice => HEAD_WORDS.find(([, words]) => words.test(plain(head)))?.[0] ?? "open";

/** Words a co-operative bank or credit society has in its name. */
const COOP_WORDS = /\b(coop|saha?kari|nagari|urban|pat ?sanstha|pat ?pedhi|credit society|dcc|district central)\b/;

// ---- the working -----------------------------------------------------------------------

export interface TaxBank {
  /** The choice is kept under it. */
  key: string;
  name: string;
  /** null: nobody knows, because its name is missing. */
  coop: boolean | null;
}

/** One account or deposit. */
export interface InterestRow {
  bank: TaxBank;
  /** Of the account or the receipt; "" when the interest names neither. */
  number: string;
  text: string;
  /** Before the tax the bank deducted. */
  received: number;
  /** Built up and not yet received, on the first and on the last day. */
  atStart: number;
  atEnd: number;
  /** For the year: received, and what more is built up at the end. */
  interest: number;
  tds: number;
  /** What the rate gives for the year, when the bank pays the interest of a deposit out. */
  expected: number;
}

export interface TaxHead {
  /** The choice is kept under it. */
  key: string;
  label: string;
  /** With what went into a fund. */
  amount: number;
  choice: HeadChoice;
  options: HeadChoice[];
}

export interface TaxWorking {
  /** The income of the Income & Expenditure A/c, place by place. Interest from two kinds of banks makes two lines. */
  lines: Array<{ label: string; place: Place; amount: number }>;
  totalIncome: number;
  /** What came from outside the members and was put straight into a fund: judged like the rest, but not in that account. */
  inFunds: Record<Place, number>;
  heads: TaxHead[];
  banks: TaxBank[];
  rows: InterestRow[];
  /** What the accounts have of the interest in `rows`. */
  booked: { income: number; funds: number };
  /** Tax deducted from the society's income: in the year by banks and by others, and what is still to come back of earlier years. */
  tds: { banks: number; others: number; earlier: number };
}

export interface IncomeTaxInput {
  society: SocietyProfile;
  /** "2025-2026" */
  year: string;
  /** Its first day, and the first day after it. */
  range: { start: number; end: number };
  accounts: AccountsResult;
  /** The year's entries that count. */
  transactions: AccountsTransaction[];
  members: DuesMember[];
  opening?: Record<string, OpeningBalanceItem> | null;
  journals?: Record<string, Omit<Journal, "id">> | null;
  chart: ChartConfig;
  deposits: FixedDeposit[];
  /** The accounts used in the year. */
  bankAccounts: BankAccount[];
  choices?: TaxChoices | null;
  /** Entries of the year after: the tax of March is paid in April. */
  later: TdsEntry[];
  now: number;
}

/** Newer entries and adjustments say which deposit they are about. */
interface DepositLink {
  fdId?: string | null;
  interestOfFdId?: string | null;
  endedFdId?: string | null;
}

const DATES = /\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\b(19|20)\d\d ?[-/–] ?\d{2,4}\b/g;
const ABOUT_DEPOSITS = /\b(f ?d( ?r)?|deposits?|investments)\b/;
/** One name is the other with a branch or a place behind it. */
const sameBank = (a: string, b: string) => `${a} `.startsWith(`${b} `) || `${b} `.startsWith(`${a} `);
const NO_NAME = "no name";
const NOT_NAMED = "not named";
const WITHOUT_NUMBER = "Entered without the account or receipt number";

const placeOf = (bank: TaxBank): Place => (bank.coop === null ? "open" : bank.coop ? "coop" : "banks");
const nothing = (): Record<Place, number> => ({ members: 0, coop: 0, banks: 0, outsiders: 0, open: 0 });
const addTo = <K>(map: Map<K, number>, key: K, amount: number) => map.set(key, round2((map.get(key) || 0) + amount));
const debit = (p: Posting, account: string) => sum(p.lines.map((l) => (l.account === account ? Math.max(l.amount, 0) : 0)));

/** An amount in parts by weight; what the rounding leaves goes to the last. */
function inParts<T>(amount: number, weights: Array<[T, number]>): Array<[T, number]> {
  const total = sum(weights.map(([, weight]) => weight));
  let rest = amount;
  return weights.map(([to, weight], i) => {
    const part = i === weights.length - 1 ? rest : round2((amount * weight) / total);
    rest = round2(rest - part);
    return [to, part];
  });
}

/** Every account and deposit of the year in a row of its own, and which of them a posting of interest is about. */
function interestRows({ society, range: { start }, accounts, transactions, opening, journals, chart, ...input }: IncomeTaxInput) {
  const until = accounts.asOf + 1;
  const entries = new Map(transactions.map((t) => [t.id, t]));
  const banks: TaxBank[] = [];
  const addBank = (key: string, name: string, coop: boolean | null): TaxBank => {
    const bank = { key, name, coop };
    banks.push(bank);
    return bank;
  };
  const bankCalled = (name: string): TaxBank => {
    const key = name === REMOVED_BANK ? "" : plain(name);
    if (!key) return banks.find((b) => b.key === NO_NAME) || addBank(NO_NAME, name || "Bank (name not entered)", null);
    const bank = banks.find((b) => sameBank(b.key, key)) || addBank(key, name, false);
    // The name without the branch stands for all.
    if (key.length < bank.key.length) Object.assign(bank, { key, name });
    if (COOP_WORDS.test(key)) bank.coop = true;
    return bank;
  };
  const unknownBank = () => banks.find((b) => b.key === NOT_NAMED) || addBank(NOT_NAMED, "Bank not named in the entry", null);

  const rows: InterestRow[] = [];
  const addRow = (bank: TaxBank, number: string, text: string): InterestRow => {
    const row = { bank, number, text, received: 0, atStart: 0, atEnd: 0, interest: 0, tds: 0, expected: 0 };
    rows.push(row);
    return row;
  };
  const details = bankOfBooks(chart, society);
  const accountRows = new Map(
    input.bankAccounts.map((a) => {
      // The only account has no name of its own: the society's details have it.
      const unnamed = a.name === "Bank";
      const number = a.number || (unnamed ? details.bankAccountNumber : "");
      return [a.id, addRow(bankCalled(unnamed ? details.bankName : a.name), number, `Bank account ${number}`.trim())];
    }),
  );
  const hasEnded = (f: FixedDeposit) => f.status === "closed" && (f.closedOn ?? 0) < until;
  const deposits = input.deposits
    .filter((f) => f.startDate < until && !(f.status === "closed" && (f.closedOn ?? 0) < start))
    .sort((a, b) => a.startDate - b.startDate)
    .map((f) => {
      const text = [
        `F.D. ${f.number || "(no number)"}: ${formatMoneyShort(f.principal)}${f.rate ? ` at ${f.rate}%` : ""}`,
        `${formatDate(f.startDate)} to ${formatDate(f.maturityDate)}`,
        hasEnded(f) && `ended ${formatDate(f.closedOn as number)}`,
      ];
      return { ...f, row: addRow(bankCalled(f.bank || ""), f.number || "", text.filter(Boolean).join(", ")) };
    });
  /** Deposits that keep their interest, with what their rate gives for the year. */
  const growing = new Map<InterestRow, number>();
  deposits.forEach((f) => {
    if (f.payout !== "cumulative") {
      const days = (Math.min(until, f.maturityDate, f.closedOn || until) - Math.max(start, f.startDate)) / 86400000;
      f.row.expected = round2((f.principal * (f.rate || 0) * Math.max(days, 0)) / 36500);
    } else if (!hasEnded(f)) growing.set(f.row, fdInterestBetween(f, start, until));
  });
  /** Interest that names neither receipt nor account. */
  const others = new Map<TaxBank, InterestRow>();
  const otherRow = (bank: TaxBank): InterestRow => {
    const row = others.get(bank) || addRow(bank, "", WITHOUT_NUMBER);
    others.set(bank, row);
    return row;
  };

  const textOf = (p: Posting): string => {
    const t = p.source === "entry" ? entries.get(p.ref) : undefined;
    const note = p.source === "opening-reversal" ? opening?.[p.ref]?.note : p.source === "journal" ? p.narration : "";
    return [t?.reason, t?.memberName, note].filter(Boolean).join(" ");
  };
  /** The deposit a posting is about: linked to it, or named by its number. */
  const depositNamed = (p: Posting) => {
    const link = (p.source === "journal" ? journals?.[p.ref] : p.source === "entry" ? entries.get(p.ref) : undefined) as DepositLink | undefined;
    const linked = deposits.find((f) => [link?.fdId, link?.interestOfFdId, link?.endedFdId].includes(f.id));
    if (linked) return linked;
    const all = plain(textOf(p));
    const withoutDates = plain(textOf(p).replace(DATES, " "));
    const named = deposits.filter((f) => {
      const number = plain(f.number);
      if (number.length > 3) return inWords(number.length > 4 ? all : withoutDates, number);
      // "12" alone may be anything; after the bank's name, "F.D." or "no." it is the receipt.
      return !!number && ["no", "nos", "number", "receipt", "fd", "f d", "fdr", "f d r", plain(f.bank)].some((before) => before && inWords(withoutDates, `${before} ${number}`));
    });
    const best = (list: typeof deposits) => list.find((f) => inWords(all, plain(f.bank))) || list[0];
    // A renewed deposit often keeps its number: the one that ran on that day.
    return best(named.filter((f) => f.startDate < p.date && !(f.status === "closed" && (f.closedOn ?? 0) < p.date))) || best(named);
  };
  const rowOf = (p: Posting): InterestRow => {
    const deposit = depositNamed(p);
    if (deposit) return deposit.row;
    const t = p.source === "entry" ? entries.get(p.ref) : undefined;
    const account = accountRows.get((t && bankIdOf(t)) || "");
    const text = plain(textOf(p));
    const bank = banks.find((b) => inWords(text, b.key)) || account?.bank;
    if (ABOUT_DEPOSITS.test([text, ...[p.head, ...p.lines.map((l) => l.account)].map(plain)].join(" "))) {
      const there = deposits.filter((f) => f.row.bank === bank);
      // Interest of a deposit may be paid into an account with another bank.
      const from = (there.length ? there : deposits).map((f) => f.row);
      if (from.length < 2) return from[0] || otherRow(bank || unknownBank());
      const row = otherRow(from.every((r) => r.bank === from[0].bank) ? from[0].bank : unknownBank());
      if (from.every((r) => growing.has(r))) growing.set(row, 0);
      return row;
    }
    if (account) return account;
    const there = Array.from(accountRows.values()).filter((r) => !bank || r.bank === bank);
    return there.length === 1 ? there[0] : otherRow(bank || unknownBank());
  };

  // Interest that stayed in the deposits is added to them, or stands as accrued income, often in one sum for all.
  const investments = accounts.balances.get("investments")?.opening ?? 0;
  const held = fdsHeldOn(input.deposits, start - 1);
  /** With a renewal the old deposit ended: there it was received. */
  const adds = (p: Posting) => p.source === "journal" && journals?.[p.ref]?.preset !== FD_RENEWAL_PRESET && debit(p, "investments") > 0;
  const addedInBooks = investments > sum(held.map((f) => f.principal)) + 1 || accounts.postings.some(adds);
  const yearsInterest = deposits.flatMap((f) => interestBuiltUp([f], { start, end: until }, chart).map(([account, amount]) => ({ account, weight: [f.row, amount] as [InterestRow, number] })));
  /** The rows an amount of interest belongs to. */
  const partsOf = (p: Posting, account: string, amount: number): Array<[InterestRow, number]> => {
    let weights: Array<[InterestRow, number]> = [];
    if (!depositNamed(p)) {
      if (adds(p)) {
        const own = yearsInterest.filter((y) => y.account === account);
        weights = (own.length ? own : yearsInterest).map((y) => y.weight);
      } else if (!addedInBooks && p.source === "opening-reversal") {
        weights = deposits.map((f) => [f.row, fdInterestBetween(f, f.startDate, start)]);
      } else if (!addedInBooks && debit(p, "accruedIncome")) {
        weights = deposits.filter((f) => growing.has(f.row)).map((f) => [f.row, fdInterestBetween(f, f.startDate, until)]);
      }
    }
    weights = weights.filter(([, weight]) => weight > 0);
    return weights.length ? inParts(amount, weights) : [[rowOf(p), amount]];
  };

  /** What the accounts have of a row's interest, by the way it came there. */
  type Way = "received" | "added" | "taxOnly" | "atStart" | "atEnd";
  const inBooks = new Map<InterestRow, Partial<Record<Way, number>>>();
  const book = (p: Posting, row: InterestRow, amount: number) => {
    const inDeposit = p.source === "journal" && growing.has(row);
    const way: Way =
      p.source === "opening-reversal" ? "atStart"
      : p.source === "journal" && debit(p, "accruedIncome") ? "atEnd"
      : inDeposit && adds(p) ? "added"
      : inDeposit && debit(p, "tdsReceivable") ? "taxOnly"
      : "received";
    const has = inBooks.get(row) || {};
    inBooks.set(row, { ...has, [way]: round2((has[way] || 0) + amount) });
  };
  const finish = (): InterestRow[] => {
    rows.forEach((row) => {
      const { received = 0, added = 0, taxOnly = 0, atStart = 0, atEnd = 0 } = inBooks.get(row) || {};
      const f = deposits.find((d) => d.row === row);
      const byRate = f ? fdInterestBetween(f, f.startDate, start) : 0;
      /** What earlier years counted and added to the deposit. */
      const counted = f && !atStart ? Math.min(interestInBooks(f, held, investments, start), round2(byRate * 1.5)) : 0;
      // What the accounts have as built up counts before what the rate gives.
      row.atStart = -atStart || counted || (atEnd && !added ? 0 : byRate);
      const ofYear = growing.get(row);
      if (ofYear === undefined) {
        row.atEnd = atEnd;
        // When a deposit ended, what earlier years had counted came back with it.
        row.received = round2(received + counted);
      } else {
        row.atEnd = round2(added || atEnd ? row.atStart + atStart + added + taxOnly + atEnd : (counted || byRate) + ofYear);
        row.received = received;
      }
      row.interest = round2(row.received + row.atEnd - row.atStart);
    });
    return rows
      .filter((r) => r !== others.get(r.bank) || r.received || r.atStart || r.atEnd || r.tds)
      .sort((a, b) => banks.indexOf(a.bank) - banks.indexOf(b.bank));
  };
  return { banks, rowOf, partsOf, book, finish };
}

export function incomeTaxWorking(input: IncomeTaxInput): TaxWorking {
  const { accounts, members, chart, journals } = input;
  const choices = { heads: input.choices?.heads || {}, banks: input.choices?.banks || {} };
  const entries = new Map(input.transactions.map((t) => [t.id, t]));
  const { banks, rowOf, partsOf, book, finish } = interestRows(input);

  // Who paid it, and where it belongs ---------------------------------------------------
  const payers = accounts.postings.map((p): Payer | null => {
    if (p.source === "charge" || p.source === "write-off") return "members";
    const t = p.source === "entry" ? entries.get(p.ref) : undefined;
    if (t?.transactionType !== "income") return null;
    return t.memberId || (t.memberName?.trim() && members.some((m) => isIncomeFromMember(t, m))) ? "members" : "others";
  });
  const paidBy = { members: new Set<string>(), others: new Set<string>() };
  accounts.postings.forEach((p, i) => p.lines.forEach((l) => payers[i] && paidBy[payers[i] as Payer].add(l.account)));
  /** An adjustment belongs to the members when nobody else pays under its head. */
  const usualPayer = (account: string): Payer => (paidBy.members.has(account) && !paidBy.others.has(account) ? "members" : "others");
  const keyOf = (head: string, payer: Payer) => `${headKey("income", head)}${payer === "members" ? "~members" : ""}`;
  const choiceOf = (head: string, payer: Payer): HeadChoice =>
    choices.heads[keyOf(head, payer)] || (payer === "members" ? "members" : proposedPlace(head));

  const isIncome = (account: string) => account.startsWith("inc:");
  const isInterest = (account: string) => isIncome(account) && usualPayer(account) === "others" && choiceOf(account.slice(4), "others") === "bank";
  /** An adjustment of what a bank paid, though it may never have been in the year's income: added to a fund, or tax alone. */
  const isFromBank = (p: Posting) =>
    p.lines.some((l) => isInterest(l.account)) ||
    (p.source === "journal" &&
      !p.lines.some((l) => isIncome(l.account)) &&
      debit(p, "tdsReceivable") + debit(p, "investments") + debit(p, "accruedIncome") > 0 &&
      ([FD_ACCRUAL_PRESET, FD_RENEWAL_PRESET, "tds-bank"].includes(journals?.[p.ref]?.preset || "") || /\binterest\b/i.test(p.narration)));

  // Posting by posting --------------------------------------------------------------------
  const heads = new Map<string, { name: string; payer: Payer; choice: HeadChoice; amount: number; toFunds: number; byBank: Map<TaxBank, number> }>();
  const inFunds = nothing();
  const fundsByBank = new Map<TaxBank, number>();
  const booked = { income: 0, funds: 0 };
  const tds = { banks: 0, others: 0, earlier: 0 };
  let cameBack = 0;

  accounts.postings.forEach((p, i) => {
    const fromBank = isFromBank(p);
    const taxed = sum(p.lines.map((l) => (l.account === "tdsReceivable" ? l.amount : 0)));
    // Taken off an income again, it corrects the tax of the year.
    const corrected = taxed < 0 && p.lines.some((l) => isIncome(l.account) && l.amount > 0);
    const deducted = p.source === "journal" && (fromBank || taxed > 0 || corrected) ? taxed : 0;
    if (taxed && !deducted) {
      // A refund that came in, or tax given up.
      cameBack = round2(cameBack - taxed);
    } else if (deducted && fromBank) {
      const row = rowOf(p);
      row.tds = round2(row.tds + deducted);
      tds.banks = round2(tds.banks + deducted);
    } else {
      // Who rents the terrace deducts tax too: that isn't on interest.
      tds.others = round2(tds.others + deducted);
    }
    p.lines.forEach((l) => {
      const toFund = accountInfo(l.account, chart).type === "fund";
      const name = isIncome(l.account) ? l.account.slice(4) : !toFund ? "" : p.source === "entry" ? (payers[i] && p.head) || "" : fromBank ? FD_INTEREST_HEAD : "";
      if (!name) return;
      const amount = -l.amount;
      const payer = payers[i] ?? (toFund ? "others" : usualPayer(l.account));
      const choice = choiceOf(name, payer);
      const { byBank = new Map<TaxBank, number>(), amount: before = 0, toFunds = 0 } = heads.get(keyOf(name, payer)) || {};
      // What members put into a fund is their own money: nothing to decide.
      if (!toFund || payer === "others") {
        heads.set(keyOf(name, payer), { name, payer, choice, byBank, amount: round2(before + (toFund ? 0 : amount)), toFunds: round2(toFunds + (toFund ? amount : 0)) });
      }
      if (choice !== "bank") {
        if (toFund && payer === "others") inFunds[choice] = round2(inFunds[choice] + amount);
        return;
      }
      booked[toFund ? "funds" : "income"] += amount;
      partsOf(p, l.account, amount).forEach(([row, part]) => {
        addTo(toFund ? fundsByBank : byBank, row.bank, part);
        book(p, row, part);
      });
    });
  });
  tds.earlier = Math.max(round2((accounts.balances.get("tdsReceivable")?.opening ?? 0) - cameBack), 0);
  const rows = finish();

  banks.forEach((b) => {
    const chosen = choices.banks[b.key] || Object.entries(choices.banks).find(([key]) => sameBank(key, b.key))?.[1];
    if (chosen) b.coop = chosen === "coop";
  });
  // When all banks are of one kind, it doesn't matter which one it was.
  const unknown = banks.find((b) => b.key === NOT_NAMED);
  const known = banks.filter((b) => b !== unknown);
  if (unknown?.coop === null && known.length && known.every((b) => b.coop === known[0].coop)) unknown.coop = known[0].coop;
  fundsByBank.forEach((amount, bank) => (inFunds[placeOf(bank)] = round2(inFunds[placeOf(bank)] + amount)));

  const list = Array.from(heads, ([key, h]) => ({ key, ...h }))
    .filter((h) => h.amount || h.toFunds)
    .sort((a, b) => a.name.localeCompare(b.name) || a.payer.localeCompare(b.payer));
  const labelOf = (h: (typeof list)[number]) => (list.some((x) => x.name === h.name && x !== h) ? `${h.name}, from ${h.payer}` : h.name);
  const lines = list.flatMap((h) => {
    const at = nothing();
    if (h.choice === "bank") h.byBank.forEach((amount, bank) => (at[placeOf(bank)] = round2(at[placeOf(bank)] + amount)));
    else at[h.choice] = h.amount;
    return PLACES.filter((place) => at[place]).map((place) => ({ label: labelOf(h), place, amount: at[place] }));
  });
  return {
    lines: PLACES.flatMap((place) => lines.filter((l) => l.place === place)),
    totalIncome: accounts.totalIncome,
    inFunds,
    heads: list.map((h) => ({
      key: h.key,
      label: `${labelOf(h)}${!h.toFunds ? "" : h.amount ? ` (${formatMoney(h.toFunds)} of it put into a fund)` : " (put into a fund)"}`,
      amount: round2(h.amount + h.toFunds),
      choice: h.choice,
      options: h.payer === "others" && proposedPlace(h.name) === "bank" ? ["bank", "members", "outsiders", "open"] : PLACES,
    })),
    banks: banks.filter((b) => rows.some((r) => r.bank === b)),
    rows,
    booked: { income: round2(booked.income), funds: round2(booked.funds) },
    tds,
  };
}

/** Interest listed for the year that the accounts don't have; minus: that they have too much. */
const notInAccounts = (w: TaxWorking) => {
  const apart = round2(sum(w.rows.map((r) => r.interest)) - w.booked.income - w.booked.funds);
  return Math.abs(apart) < 1 ? 0 : apart;
};

/** The tax of the year: first with the co-operative deduction, then without it; one case when there is nothing to deduct. */
export function taxEstimate(w: TaxWorking, year: number) {
  const of = (place: Place) => sum(w.lines.filter((l) => l.place === place).map((l) => l.amount));
  const coop = Math.max(round2(of("coop") + w.inFunds.coop), 0);
  const income = round2(of("coop") + of("banks") + of("outsiders") + w.inFunds.coop + w.inFunds.banks + w.inFunds.outsiders);
  const deducted = round2(w.tds.banks + w.tds.others);
  const cases = (coop ? [coop, 0] : [0]).map((deduction) => {
    const taxed = Math.max(round2(income - deduction), 0);
    const tax = taxOn(taxed, year);
    return { deduction, taxed, tax, toPay: tax && round2(tax.tax + tax.cess - deducted) };
  });
  return { coop, income, deducted, cases, open: round2(of("open") + w.inFunds.open) };
}

/** What the estimate doesn't count; "" when it has everything. */
function leftOut(w: TaxWorking, year: number): string {
  const { open } = taxEstimate(w, year);
  const apart = notInAccounts(w);
  const toFunds = w.inFunds.open;
  return [open && `${formatMoney(open)} still to be decided${toFunds ? ` (${toFunds === open ? "" : `${formatMoney(toFunds)} of it `}put into a fund)` : ""}`, apart > 0 && `${formatMoney(apart)} of interest in part 3 that isn't in the accounts`].filter(Boolean).join(" and ");
}

/**
 * Tax the society deducted from its vendors, month by month. What last year
 * left to be paid is settled first, and the tax of March is paid in the
 * April after.
 */
export function vendorTax({ range, accounts, transactions, later, now }: IncomeTaxInput) {
  const left = Math.max(-(accounts.balances.get("tdsPayable")?.opening ?? 0), 0);
  const before: TdsEntry = { id: "last-year", date: range.start - 1, amount: 0, transactionType: "expense", tdsAmount: left };
  return tdsMonths([before, ...(transactions as TdsEntry[]), ...later], now).filter((m) => m.month >= range.start && m.month < range.end);
}

// ---- the sheet --------------------------------------------------------------------------------

const TITLE = "Working for the income-tax return";
const startYear = (range: IncomeTaxInput["range"]) => new Date(range.start).getFullYear();
const subtitleOf = ({ year, range, accounts }: IncomeTaxInput) =>
  `FY ${year} (${taxLaw(startYear(range)).year(startYear(range))})${accounts.yearOver ? "" : `, up to ${formatDate(accounts.asOf)}`}`;

function incomeTable(w: TaxWorking): ExcelTable {
  return {
    sheet: "Income",
    title: [],
    columns: [
      { header: "1. Income of the year", width: 36 },
      { header: "As in the accounts", width: 34 },
      { header: "Amount (₹)", width: 16, money: true },
      { header: "Together (₹)", width: 16, money: true },
    ],
    rows: PLACES.flatMap((place) => {
      const lines = w.lines.filter((l) => l.place === place);
      return lines.map((l, i): ExcelCell[] => [i ? "" : PLACE_NAMES[place], l.label, l.amount, i === lines.length - 1 ? sum(lines.map((x) => x.amount)) : null]);
    }),
    footer: [["Total income as per Income & Expenditure A/c", "", null, w.totalIncome]],
    notes: w.lines.some((l) => l.place === "members" && l.label === INTEREST_HEAD_NAME)
      ? [`“${INTEREST_HEAD_NAME}” is taken as members' money. The law doesn't say so clearly: ask the accountant.`]
      : [],
  };
}

function taxTable(w: TaxWorking, year: number): ExcelTable {
  const law = taxLaw(year);
  const rates = ratesOf(year);
  const { coop, income, deducted, cases } = taxEstimate(w, year);
  const inFunds = round2(w.inFunds.coop + w.inFunds.banks + w.inFunds.outsiders);
  const apart = notInAccounts(w);
  const slabs = rates?.slabs.map(([upTo, percent], i, all) => `${percent}% ${i === all.length - 1 ? "on the rest" : `up to ${formatMoneyShort(upTo)}`}`).join(", ");
  const same = (label: string, amount: ExcelCell): ExcelCell[] => [label, ...cases.map(() => amount)];
  const left = leftOut(w, year);
  return {
    sheet: "Tax",
    title: [],
    columns: [
      { header: "2. The tax, as an estimate", width: 60 },
      ...(coop ? ["With deduction (₹)", "Without it (₹)"] : ["Amount (₹)"]).map((header) => ({ header, width: 18, money: true })),
    ],
    rows: [
      same("Income from outside the members (part 1)", round2(income - inFunds)),
      // Not in the total of part 1, but taxed like the rest.
      ...(inFunds ? [same("Add: such income put straight into a fund", inFunds)] : []),
      same("Less: expenses the accountant allows against it (to fill in)", null),
      ...(coop ? [[`Less: co-operative deduction (${law.deduction}), if the return is on time`, ...cases.map((c) => c.deduction || "–")]] : []),
      ["Income to be taxed", ...cases.map((c) => c.taxed)],
      [slabs ? `Tax: ${slabs}` : "Tax at the rates of the year (to fill in)", ...cases.map((c) => c.tax && c.tax.tax)],
      [rates ? `Add: cess, ${rates.cess}% of the tax` : "Add: cess (to fill in)", ...cases.map((c) => c.tax && c.tax.cess)],
      same("Less: tax deducted by banks and others (TDS)", deducted || "–"),
      same("Less: advance tax paid (to fill in)", null),
    ],
    footer: [["To pay (minus: refund)", ...cases.map((c) => c.toPay)]],
    notes: [
      `A co-operative society has no tax-free amount.${rates ? " Not used: the further deduction of up to ₹50,000 and the flat rate of 22%." : ""}`,
      ...(coop ? [`The deduction needs a return on time${law.late}, also when no tax is left. Whether co-operative banks count is argued.`] : []),
      ...(left ? [`Not counted: ${left}.`] : []),
      ...(apart < 0 ? [`${formatMoney(-apart)} of the interest counted here is more than part 3 has for this year.`] : []),
      ...(cases.some((c) => (c.toPay ?? 0) >= ADVANCE_TAX) ? [`Tax of ${formatMoneyShort(ADVANCE_TAX)} or more is due in the year itself, as advance tax.`] : []),
    ],
  };
}

function interestTable({ range, accounts }: IncomeTaxInput, w: TaxWorking): ExcelTable {
  const figures = ["received", "atStart", "atEnd", "interest", "tds"] as const;
  const apart = notInAccounts(w);
  const inAccounts = `${formatMoney(w.booked.income)} in the Income & Expenditure A/c${w.booked.funds ? ` and ${formatMoney(w.booked.funds)} put straight into a fund` : ""}`;
  return {
    sheet: "Interest",
    title: [],
    landscape: true,
    columns: [
      { header: "3. Interest, by bank (₹)", width: 26 },
      { header: "Kind", width: 8, nowrap: true },
      { header: "Account or deposit", width: 42 },
      { header: "Received", width: 14, money: true },
      { header: `Built up by ${formatDate(range.start - 1)}`, width: 14, money: true },
      { header: `Built up by ${formatDate(accounts.asOf)}`, width: 14, money: true },
      { header: "For the year", width: 14, money: true },
      { header: "TDS", width: 13, money: true },
      { header: "Bank's certificate", width: 14 },
      { header: "Difference", width: 13 },
    ],
    rows: w.rows.map((r, i) => {
      const first = r.bank !== w.rows[i - 1]?.bank;
      return [first ? r.bank.name : "", !first ? "" : r.bank.coop === null ? "?" : r.bank.coop ? "Co-op." : "Other", r.text, ...figures.map((key) => r[key] || "–"), null, null];
    }),
    footer: [["Total", "", "", ...figures.map((key) => sum(w.rows.map((r) => r[key])) || "–"), null, null]],
    notes: [
      "For the year = received (before tax) + built up at the end − built up at the start. Built up: as in the accounts, else worked out from the register of deposits.",
      apart
        ? `The accounts have ${inAccounts}: ${formatMoney(Math.abs(apart))} ${apart > 0 ? "less" : "more"}. Interest that builds up on a deposit may be missing there, or counted in another year.`
        : w.booked.income || w.booked.funds
          ? `It agrees with the accounts: ${inAccounts}.`
          : "The accounts have no interest in this year.",
      ...(w.tds.others ? [`Tax deducted by others than banks: ${formatMoney(w.tds.others)}.`] : []),
      ...(w.tds.earlier ? [`Tax deducted in earlier years and still to come back: ${formatMoney(w.tds.earlier)}.`] : []),
    ],
  };
}

function vendorTable(months: ReturnType<typeof vendorTax>, tan: string): ExcelTable {
  return {
    sheet: "TDS from vendors",
    title: [],
    columns: [
      { header: "Month", width: 20 },
      { header: "Deducted (₹)", width: 16, money: true },
      { header: "To be paid by", width: 16 },
      { header: "Paid (₹)", width: 16, money: true },
      { header: "Paid on", width: 16 },
    ],
    rows: months.map((m) => [monthName(m.month), m.deducted, formatDate(m.dueDate), m.paid || null, m.paidOn ? formatDate(m.paidOn) : ""]),
    footer: [["Total", sum(months.map((m) => m.deducted)), "", sum(months.map((m) => m.paid)), ""]],
    notes: [`TAN of the society: ${tan || "_".repeat(20)}`],
  };
}

/** The same in total, for the paper: "₹3,000.00, paid on …". */
function vendorText(months: ReturnType<typeof vendorTax>): string {
  const deducted = sum(months.map((m) => m.deducted));
  const paid = sum(months.map((m) => m.paid));
  const dates = Array.from(new Set(months.flatMap((m) => (m.paidOn ? [formatDate(m.paidOn)] : [])))).join(", ");
  if (!deducted) return "None in this year";
  if (!paid) return `${formatMoney(deducted)}, not paid yet`;
  return deducted > paid
    ? `${formatMoney(deducted)}: ${formatMoney(paid)} paid on ${dates}, ${formatMoney(round2(deducted - paid))} still to be paid`
    : `${formatMoney(deducted)}, paid on ${dates}`;
}

/** What the accountant asks for, three side by side. */
function papersTable(year: number, w: TaxWorking, fromVendors: boolean): ExcelTable {
  const law = taxLaw(year);
  const papers = [
    "Final accounts and audit report, with its date",
    "Bank statements up to the end of April",
    `Interest certificate and ${law.certificate} of each bank`,
    `${law.statement} and AIS`,
    "PAN of the society and of the signatory",
    "Cancelled cheque of the account for a refund",
    "Last year's return, notices, refund orders",
    `Challans of advance tax${fromVendors ? " and of vendors' tax" : ""}`,
    ...(w.lines.some((l) => l.place === "outsiders") ? ["Agreements and bills: tower, hoarding, hall"] : []),
  ];
  const height = Math.ceil(papers.length / 3);
  return {
    sheet: "Papers",
    title: [],
    landscape: true,
    columns: ["4. Papers for the accountant", "Paper", "Paper"].flatMap((header) => [{ header, width: 40 }, { header: "Given", width: 9 }]),
    rows: Array.from({ length: height }, (_, row) => [0, 1, 2].flatMap((column) => [papers[row + column * height] ?? "", null])),
  };
}

export function incomeTaxPapers(input: IncomeTaxInput, w: TaxWorking): Paper[] {
  const { society } = input;
  const year = startYear(input.range);
  const law = taxLaw(year);
  const due = returnDue(year);
  const usual = new Date(year + 1, 9, 31).getTime();
  const months = vendorTax(input);
  const left = leftOut(w, year);
  const table = (t: ExcelTable): PaperLine => ({ kind: "table", table: t });
  const blank = "_".repeat(16);
  const account = [society.bankName, society.bankAccountNumber].filter(Boolean).join(", ");
  const facts: Array<[string, string]> = [
    ["Return", `Form ITR-5, ${law.filing} of the ${law.act}`],
    [
      "Due date",
      due === null
        ? "Over. The accountant knows whether the return was filed."
        : `${formatDate(due)}${due === usual ? "" : ` (moved from ${formatDate(usual)})`}. May be extended: ask the accountant.`,
    ],
    months.length ? ["PAN and TAN of the society", `${society.pan || blank}, ${society.tan || blank}`] : ["PAN of the society", society.pan],
    ["Bank account for a refund", account && `${account}, IFSC ${society.ifsc || blank}`],
    ["Tax deducted from vendors", vendorText(months)],
  ];
  return [
    {
      society,
      title: TITLE,
      subtitle: subtitleOf(input),
      lines: [
        { kind: "text", small: true, text: "A working sheet for the accountant, made from the society's accounts. It is not a tax return and not advice." },
        { kind: "facts", rows: facts },
        table(incomeTable(w)),
        taxEstimate(w, year).income > 0
          ? table(taxTable(w, year))
          : {
              kind: "text",
              text: `2. The tax: the accounts show no income to be taxed from outside the members.${left ? ` Not counted: ${left}.` : ""} Ask the accountant whether a return is needed.`,
            },
      ],
    },
    {
      society,
      title: "",
      landscape: true,
      noHead: true,
      lines: [
        table(interestTable(input, w)),
        table(papersTable(year, w, months.length > 0)),
        { kind: "gap" },
        { kind: "fill", label: `${society.name || "The society"}, FY ${input.year}. Treasurer (signature and date)` },
      ],
    },
  ];
}

/** The same figures for Excel, a sheet for each part. */
export function incomeTaxTables(input: IncomeTaxInput, w: TaxWorking): ExcelTable[] {
  const months = vendorTax(input);
  const parts = [incomeTable(w), taxTable(w, startYear(input.range)), interestTable(input, w), ...(months.length ? [vendorTable(months, input.society.tan)] : [])];
  return parts.map((t) => ({ ...t, title: [input.society.name || "Society", TITLE, subtitleOf(input)] }));
}

export interface TaxGap {
  text: string;
  /** Where it is put right. */
  page?: "details" | "funds" | "adjustments" | "transactions";
}

/** What the sheet still lacks, and where to enter it. `canCorrect`: the year's books are open. */
export function taxGaps(input: IncomeTaxInput, w: TaxWorking, canCorrect: boolean): TaxGap[] {
  const { society, accounts, deposits, range, chart } = input;
  const { open } = taxEstimate(w, startYear(range));
  const limit = bankTaxLimit(startYear(range));
  const gaps: TaxGap[] = [];
  if (open) gaps.push({ text: `${formatMoney(open)} is still to be decided.` });
  if (deposits.some((f) => !plain(f.bank)) && w.banks.some((b) => b.key === NO_NAME && b.coop === null)) {
    gaps.push({ text: "A fixed deposit has no bank's name, so it can't be told whether that is a co-operative bank.", page: "funds" });
  }
  // The entry of the tax has the same amount as interest: that alone is put right in Adjustments.
  const hasInterest = (r: InterestRow) => r.received + Math.abs(r.atStart) + Math.abs(r.atEnd) - r.tds > 0.004;
  if (w.rows.some((r) => r.bank.key === NOT_NAMED && r.bank.coop === null && hasInterest(r))) {
    gaps.push({ text: "Some interest doesn't say which bank it is from. Write the bank or the receipt number in the notes of that entry.", page: "transactions" });
  }
  const missing = [!society.pan && "PAN", !society.bankName && "name of the bank", !society.bankAccountNumber && "bank account number", !society.ifsc && "IFSC of the bank"].filter(Boolean);
  if (missing.length) gaps.push({ text: `Not entered: ${missing.join(", ")}.`, page: "details" });
  if (!canCorrect || !accounts.yearOver) return gaps;

  // Tax entered before the form asked for the deposit names no bank.
  const unnamed = sum(w.rows.filter((r) => [NOT_NAMED, NO_NAME].includes(r.bank.key)).map((r) => r.tds));
  if (w.rows.some((r) => r.bank.key === NOT_NAMED && r.tds)) {
    gaps.push({ text: `${formatMoney(sum(w.rows.filter((r) => r.bank.key === NOT_NAMED).map((r) => r.tds)))} of tax doesn't say which F.D. it is from.`, page: "adjustments" });
  }
  const apart = notInAccounts(w);
  if (apart > 0 && interestBuiltUp(deposits, range, chart).length) {
    gaps.push({ text: `${formatMoney(apart)} of interest built up on deposits isn't in the accounts yet.`, page: "funds" });
  }
  // Interest that names no deposit may be theirs.
  const low = w.rows.some((r) => r.text === WITHOUT_NUMBER && hasInterest(r)) ? [] : w.rows.filter((r) => r.expected - r.interest > Math.max(r.expected / 2, 500));
  if (low.length) {
    const each = low.map((r) => `F.D. ${r.number || `with ${r.bank.name}`} (${formatMoney(r.interest)}, its rate gives about ${formatMoneyShort(Math.round(r.expected))})`);
    gaps.push({ text: `Little or no interest is entered for ${each.join(" and ")}. Look in the passbook.`, page: "transactions" });
  }
  if (!deposits.length && (accounts.balances.get("investments")?.closing ?? 0) > 0) {
    gaps.push({ text: "The fixed deposits aren't in the register, so they can't be listed one by one.", page: "funds" });
  }
  const untaxed = w.banks.filter((b) => {
    const mine = w.rows.filter((r) => r.bank === b);
    return sum(mine.map((r) => r.interest)) > limit && !mine.some((r) => r.tds);
  });
  if (untaxed.length && !unnamed) {
    gaps.push({
      text: `Interest from ${untaxed.map((b) => b.name).join(" and ")} is above ${formatMoneyShort(limit)}, so tax was probably deducted from it. The accounts have none.`,
      page: "adjustments",
    });
  }
  return gaps;
}
