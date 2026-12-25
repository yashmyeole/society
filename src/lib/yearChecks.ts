/**
 * What a year is checked for before its accounts are printed, given to the
 * auditor or locked: the committee's checks (reports.ts), the notices of the
 * final accounts (accounts.ts), and whether each figure of the balance sheet
 * agrees with the register or the paper behind it. Those are the questions
 * an audit starts with.
 *
 * "ok" lines are there on purpose: they say what was compared and agrees.
 */
import {
  type AccountsResult,
  type ChartConfig,
  balanceSheetTotal,
  canBeInterest,
  type FixedDeposit,
  depositsInBooks,
  fdsHeldOn,
  fdsOfBooks,
} from "@/lib/accounts";
import { type RatesOfYear, assetRegister } from "@/lib/assets";
import { auditPoints } from "@/lib/auditPoints";
import { bankAccountsOf, bankBalances, bankIdOf, bankOpenings, bankTotal, openingsFromLastYear } from "@/lib/banks";
import { type OtherYear, reconciliationsOn } from "@/lib/bankYear";
import { cashBalances, isBankMethod } from "@/lib/cash";
import { formatDate } from "@/lib/dateFormat";
import { enteredBefore } from "@/lib/entries";
import { CASH_PAYMENT_LIMIT } from "@/lib/entryDetails";
import { interestOfYear } from "@/lib/fdInterest";
import { formatMoney } from "@/lib/format";
import {
  type DemandHead,
  type InterestSettings,
  type MemberStatement,
  buildFlatStatements,
  getFinancialYearRange,
  isStatementRelevant,
  orderMembersByFlat,
} from "@/lib/memberDues";
import { type RegisterMember, isCurrent, sharesHeld } from "@/lib/registers";
import {
  type ComplianceCheck,
  type ReceiptCheck,
  ageAll,
  balancesByDay,
  buildChecks,
  buildDemandRegister,
  buildDuesControl,
  buildReceiptsPayments,
  type YearBeside,
  checkReceiptNumbers,
  lowestCashBalance,
  numbersInWords,
  yearAsOf,
} from "@/lib/reports";
import { type SocietyProfile, isMaharashtra } from "@/lib/society";
import type { YearData, YearMember, YearTransaction } from "@/lib/useYearData";
import { statementsOfYear } from "@/lib/yearBooks";

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;
const DAY = 86400000;
const same = (a: number, b: number) => Math.abs(a - b) < 0.005;

/** Kept in hand at the end of a day: rule 107C of the Maharashtra rules since 2014, and the model bye-laws. */
export const CASH_IN_HAND_LIMIT = 10000;
export const PETTY_CASH_LIMIT = 5000;

export interface YearChecksInput {
  society: SocietyProfile;
  year: YearData | null;
  previousYear: YearData | null;
  /** All of the society's years, for the interest they added to the deposits. */
  societyYears?: Array<Pick<YearData, "year" | "journals" | "openingBalances">>;
  members: YearMember[];
  /** Entries that count. */
  transactions: YearTransaction[];
  /** The same with the cancelled receipts. */
  yearEntries: YearTransaction[];
  previousTransactions: YearTransaction[];
  /** The years before, for cheques still on the way to the bank (useYearData). */
  earlierYears?: OtherYear[];
  /** The years beside this one, whose receipts can be of the same book. */
  numbersBeside?: { before: YearBeside | null; after: YearBeside | null };
  previousLegacyOpening?: Record<string, number>;
  demands: DemandHead[];
  interest: InterestSettings;
  statements: Map<string, MemberStatement>;
  fds: FixedDeposit[];
  /** The society's setup as it is now (useYearData). */
  chart?: ChartConfig | null;
}

/** The committee's statements of a year and its checks: what the page "Statements & checks" shows. */
export function reportsOfYear(data: YearChecksInput, chart: ChartConfig, accounts: AccountsResult | null, rates: RatesOfYear, now: number) {
  const yearLabel = data.year?.year;
  const asOf = yearAsOf(yearLabel, now);
  const openings = bankOpenings(data.year);
  // A running year is shown as on today, like its final accounts.
  const counted = countedUpTo(data, now);
  const banks = bankAccountsOf(chart, data.transactions, openings);
  const relevant: MemberStatement[] = orderMembersByFlat(data.members)
    .map((m) => data.statements.get(m.id))
    .filter((s): s is MemberStatement => !!s && isStatementRelevant(s, yearLabel));
  const dues = buildDuesControl({ statements: relevant, members: data.members, transactions: data.transactions, demands: data.demands, asOf });
  const receiptCheck = checkReceiptNumbers(data.yearEntries, "income", data.numbersBeside);
  const voucherCheck = checkReceiptNumbers(data.yearEntries, "expense", data.numbersBeside);
  const range = getFinancialYearRange(yearLabel);
  const ageing = ageAll(relevant, yearLabel, asOf, data.previousYear && statementsOfYear(data.previousYear, data.members, data.previousTransactions, data.previousLegacyOpening).statements);
  const checks = [
    ...buildChecks({
      society: data.society,
      interest: data.interest,
      statements: relevant,
      yearLabel,
      ageing,
      // The final accounts name these receipts; said once is enough.
      duesControl: accounts ? { ...dues, unallocated: [] } : dues,
      receiptCheck,
      chart,
      lowestCash: lowestCashBalance(counted, Number(data.year?.cashOpeningBalance) || 0),
      openingMismatch: openingMismatch(data, openings, banks),
      formatMoney,
      formatDate,
    }),
    ...flatsChargedTwice(relevant, now),
    ...datesOutside(data),
    ...enteredWrongly(data),
    ...voucherNumbers(voucherCheck),
    ...cashLimits(data, now),
    ...(accounts ? [...fromAccounts(accounts), ...agreements(data, chart, accounts, rates, now)] : []),
    ...(accounts && range
      ? auditPoints({
          ageing,
          accounts,
          chart,
          society: data.chart,
          members: data.members.filter((m) => isCurrent(m as RegisterMember, accounts.asOf)).length,
          payments: counted.filter((t) => t.transactionType === "expense"),
          yearStart: range.start,
        })
      : []),
  ];
  return {
    ...receiptsPaymentsOf(data, chart, now),
    dues,
    register: buildDemandRegister(relevant, yearLabel, now),
    receiptCheck,
    voucherCheck,
    checks,
  };
}

/** Two members with the same flat for the same months: a joint owner added as a member of their own, or a sale without "Transfer flat". */
function flatsChargedTwice(statements: MemberStatement[], now: number): ComplianceCheck[] {
  const twice = buildFlatStatements(statements, now).filter((f) => f.doubleCharged);
  if (!twice.length) return [];
  return [
    {
      id: "flat-twice",
      tone: "warning",
      title: `${twice.length === 1 ? "A flat is" : `${twice.length} flats are`} charged twice for the same months`,
      detail: `${twice.map((f) => `${f.location} (${f.owners.map((o) => o.member.name).join(", ")})`).join("; ")}. Joint owners belong in one record with both names. If the flat was sold, the seller needs a leaving date: see Members.`,
      link: { label: "Each member's account", path: "/ledger" },
    },
  ];
}

/** Cash and each bank account against what last year's books closed with. */
function openingMismatch(
  data: YearChecksInput,
  openings: Record<string, number>,
  banks: Array<{ id: string; name: string }>,
): Parameters<typeof buildChecks>[0]["openingMismatch"] {
  if (!data.previousYear) return null;
  const last = openingsFromLastYear(openings, bankBalances(data.previousTransactions, bankOpenings(data.previousYear)));
  const differ = [
    ...banks.filter((b) => b.id in last).map((b) => ({ name: b.name, opening: openings[b.id] || 0, closing: last[b.id] })),
    {
      name: "Cash",
      opening: Number(data.year?.cashOpeningBalance) || 0,
      closing: cashBalances(data.previousTransactions, { cash: data.previousYear.cashOpeningBalance }).cash,
    },
  ].filter((d) => !same(round2(d.opening), round2(d.closing)));
  return differ.length ? differ : null;
}

/** The entries up to today; all of them once the year is over. */
function countedUpTo({ year, transactions }: Pick<YearChecksInput, "year" | "transactions">, now: number): YearTransaction[] {
  const range = getFinancialYearRange(year?.year);
  return !range || now >= range.end ? transactions : transactions.filter((t) => !(t.date > now));
}

/** The receipts and payments account of the year (a running one up to today), or of one month of it. */
export function receiptsPaymentsOf(data: Pick<YearChecksInput, "year" | "transactions">, chart: ChartConfig, now: number, month?: { from: number; to: number }) {
  const counted = countedUpTo(data, now);
  const yearOpenings = bankOpenings(data.year);
  const before = month ? counted.filter((t) => t.date < month.from) : [];
  const entries = month ? counted.filter((t) => t.date >= month.from && t.date < month.to) : counted;
  const openings = bankBalances(before, yearOpenings);
  const closings = bankBalances(entries, openings);
  const banks = bankAccountsOf(chart, data.transactions, yearOpenings);
  const severalBanks = banks.length > 1;
  return {
    rp: buildReceiptsPayments(entries, {
      bank: bankTotal(openings),
      cash: cashBalances(before, { cash: Number(data.year?.cashOpeningBalance) || 0 }).cash,
    }),
    /** With several accounts: each one this year used. */
    rpBanks: severalBanks
      ? banks
          .filter((b) => yearOpenings[b.id] || counted.some((t) => bankIdOf(t) === b.id))
          .map((b) => ({ name: b.name, opening: openings[b.id] || 0, closing: closings[b.id] || 0 }))
      : [],
    severalBanks,
  };
}

/** An entry in a few words, so that it can be found in the list. */
export function entryInWords(t: YearTransaction): string {
  const income = t.transactionType === "income";
  const no = t.receiptNumber ? `${income ? "receipt" : "voucher"} no. ${t.receiptNumber}, ` : "";
  return `${no}${(income ? t.memberName || t.incomeType : t.expenseType) || "entry"}, ${formatMoney(Number(t.amount) || 0)}`;
}

const list = (items: string[], most = 3) =>
  `${items.slice(0, most).join("; ")}${items.length > most ? `; and ${items.length - most} more` : ""}`;

/** Every entry of a year counts in it, whatever its date says. */
function datesOutside({ year, transactions }: YearChecksInput): ComplianceCheck[] {
  const range = getFinancialYearRange(year?.year);
  if (!range) return [];
  const wrong = transactions.filter((t) => !(t.date >= range.start && t.date < range.end));
  if (!wrong.length) return [];
  return [
    {
      id: "dates",
      tone: "warning",
      title: `${wrong.length} ${wrong.length === 1 ? "entry isn't" : "entries aren't"} dated in this year`,
      detail: `${list(wrong.map((t) => `${t.date ? formatDate(t.date) : "no date"} (${entryInWords(t)})`))}. ${
        wrong.length === 1 ? "It counts" : "They count"
      } in FY ${year?.year} all the same. Correct the date, or delete the entry and enter it in the year it belongs to.`,
      link: { label: "Money in & out", path: "/transactions" },
    },
  ];
}

/** Entries without a head, and the same one entered twice. */
function enteredWrongly({ transactions }: YearChecksInput): ComplianceCheck[] {
  const out: ComplianceCheck[] = [];
  const link = { label: "Money in & out", path: "/transactions" };
  const inWords = (list_: YearTransaction[]) => list(list_.map((t) => `${formatDate(t.date)} (${entryInWords(t)})`));
  const headless = transactions.filter((t) => !(t.transactionType === "income" ? t.incomeType : t.expenseType)?.trim());
  if (headless.length) {
    out.push({
      id: "no-head",
      tone: "warning",
      title: `${headless.length} ${headless.length === 1 ? "entry has" : "entries have"} no head`,
      detail: `${inWords(headless)}. Choose what the money was for, so that it stands on the right line of the accounts.`,
      link,
    });
  }
  const number = (t: YearTransaction) => (t.receiptNumber || "").trim();
  const twice = transactions.filter((t, i) => {
    const twin = enteredBefore(t, transactions.slice(0, i));
    // Two numbers: two papers.
    return !!twin && !(number(t) && number(twin) && number(t) !== number(twin));
  });
  if (twice.length) {
    out.push({
      id: "twice",
      tone: "info",
      title: `${twice.length} ${twice.length === 1 ? "entry is" : "entries are"} in the books twice, perhaps by mistake`,
      detail: `${inWords(twice)}. Another entry has the same date, amount, head and name. If the money moved only once, delete one of them.`,
      link,
    });
  }
  return out;
}

/** The numbers of the payment vouchers, which the auditor compares with the bills. */
function voucherNumbers(check: ReceiptCheck): ComplianceCheck[] {
  const wrong = numbersInWords(check, "voucher");
  const without = check.withoutNumber.length;
  const link = { label: "See the vouchers", path: "/statements?tab=vouchers" };
  if (!wrong.length && !without) return [];
  const missing = `${without} payment${without === 1 ? " has" : "s have"} no voucher number`;
  return [
    {
      id: "vouchers",
      tone: wrong.length ? "warning" : "info",
      title: wrong.length ? "Voucher numbers need a look" : missing,
      detail: `${wrong.length ? `${wrong.join("; ")}. ${without ? `${missing}. ` : ""}` : ""}The auditor goes from the books to a voucher and its bill by this number.`,
      link,
    },
  ];
}

/** Cash kept in hand and paid out, against the Maharashtra rules. */
function cashLimits({ society, year, transactions }: YearChecksInput, now: number): ComplianceCheck[] {
  const range = getFinancialYearRange(year?.year);
  // Before 2014 the rules had another limit.
  if (!range || !isMaharashtra(society.state) || new Date(range.start).getFullYear() < 2014) return [];
  const cash = transactions.filter((t) => !isBankMethod(t.paymentMethod) && t.date >= range.start && t.date < range.end && t.date <= now);
  const out: ComplianceCheck[] = [];
  const over = balancesByDay(cash, Number(year?.cashOpeningBalance) || 0).filter((d) => d.balance > CASH_IN_HAND_LIMIT + 0.004);
  if (over.length) {
    const most = over.reduce((a, b) => (b.balance > a.balance ? b : a));
    out.push({
      id: "cash-limit",
      tone: "info",
      title: `Cash in hand was above ${formatMoney(CASH_IN_HAND_LIMIT)}`,
      detail: `The most was ${formatMoney(most.balance)} on ${formatDate(most.day)}. A housing society may keep ${formatMoney(
        CASH_IN_HAND_LIMIT,
      )} at the end of a day and puts the rest in the bank within three days (rule 107C); many bye-laws say ${formatMoney(PETTY_CASH_LIMIT)}.`,
      link: { label: "Cash book", path: "/cashbook" },
    });
  }
  const paid = cash.filter((t) => t.transactionType === "expense" && t.expenseType !== "Contra" && Number(t.amount) > CASH_PAYMENT_LIMIT);
  if (paid.length) {
    out.push({
      id: "cash-payments",
      tone: "info",
      title: `${paid.length} payment${paid.length === 1 ? "" : "s"} above ${formatMoney(CASH_PAYMENT_LIMIT)} in cash`,
      detail: `${list(paid.map((t) => `${formatDate(t.date)} (${entryInWords(t)})`))}. The model bye-laws ask for a crossed cheque above ${formatMoney(
        CASH_PAYMENT_LIMIT,
      )}, and auditors remark on it. A bank transfer is as good.`,
      link: { label: "Money in & out", path: "/transactions" },
    });
  }
  return out;
}

/** The notices the final accounts print above the statements. */
const fromAccounts = (accounts: AccountsResult): ComplianceCheck[] =>
  accounts.checks.map((c, i) => ({
    id: `accounts-${i}`,
    tone: c.tone,
    title: c.title,
    detail: c.text,
    link: { label: c.page ? "Put it right" : "Final accounts", path: c.page ? `/${c.page}` : "/accounts" },
  }));

/** The figures of the balance sheet against what stands behind them. */
function agreements(data: YearChecksInput, chart: ChartConfig, accounts: AccountsResult, rates: RatesOfYear, now: number): ComplianceCheck[] {
  const range = getFinancialYearRange(data.year?.year);
  if (!range) return [];
  const out: ComplianceCheck[] = [];
  const over = accounts.yearOver;
  const last = formatDate(Math.min(range.end - 1, now));

  // Both sides
  if (over && Math.abs(accounts.openingDifference) < 0.005 && balanceSheetTotal(accounts) > 0) {
    out.push({
      id: "sides",
      tone: "ok",
      title: "Both sides of the balance sheet agree",
      detail: `${formatMoney(balanceSheetTotal(accounts))} on ${last}.`,
    });
  }

  // Members
  if (data.statements.size && Math.abs(accounts.members.unlinked) < 0.005 && (accounts.members.dues || accounts.members.advances)) {
    out.push({
      id: "members",
      tone: "ok",
      title: "The members' accounts agree with the balance sheet",
      detail: `They owe ${formatMoney(accounts.members.dues)}${accounts.members.advances ? `, and paid ${formatMoney(accounts.members.advances)} in advance` : ""}.`,
    });
  }

  // Shares
  const capital = round2(-(accounts.balances.get("shareCapital")?.closing || 0));
  const held = chart.audited ? chart.audited.shares || { shares: 0, value: 0 } : sharesHeld(data.members as RegisterMember[], accounts.asOf);
  if (held.shares || capital) {
    const link = { label: "Registers", path: "/registers" };
    out.push(
      !held.shares
        ? {
            id: "shares",
            tone: "info",
            title: "The share register is empty",
            detail: `The balance sheet has share capital of ${formatMoney(capital)}. Enter each member's shares in Registers: the auditor compares the two, and the law asks for the register.`,
            link,
          }
        : same(held.value, capital)
          ? {
              id: "shares",
              tone: "ok",
              title: "Share capital agrees with the share register",
              detail: `${held.shares} shares, ${formatMoney(held.value)}.`,
            }
          : {
              id: "shares",
              tone: "warning",
              title: `Share capital and the share register differ by ${formatMoney(Math.abs(held.value - capital))}`,
              detail: `The balance sheet has ${formatMoney(capital)}, the shares of the members in the register come to ${formatMoney(held.value)}. A member's shares may be missing in Registers, or share money was entered under another head than “Shares Fee”.`,
              link,
            },
    );
  }

  // Fixed deposits
  const fds = fdsOfBooks(chart, data.fds);
  const inBooks = round2(accounts.balances.get("investments")?.closing || 0);
  const deposits = fdsHeldOn(fds, accounts.asOf);
  if (deposits.length || inBooks > 0.004) {
    const agreed = depositsInBooks(fds, accounts.asOf, inBooks);
    const link = { label: "Funds & F.D.s", path: "/funds" };
    out.push(
      !deposits.length
        ? {
            id: "deposits",
            tone: "info",
            title: "The register of fixed deposits is empty",
            detail: `The balance sheet has ${formatMoney(inBooks)} of investments. Enter each F.D. with its receipt number and dates: the balance sheet then lists them, and you are told when one matures.`,
            link,
          }
        : agreed && canBeInterest(deposits, accounts.asOf, agreed.rest)
          ? {
              id: "deposits",
              tone: "ok",
              title: "The fixed deposits agree with their register",
              detail: `${deposits.length} F.D.${deposits.length === 1 ? "" : "s"}, ${formatMoney(inBooks)}.`,
            }
          : {
              id: "deposits",
              tone: "warning",
              title: "The fixed deposits differ from their register",
              detail: `The balance sheet has ${formatMoney(inBooks)}, the F.D.s in the register were made for ${formatMoney(
                round2(deposits.reduce((s, f) => s + f.principal, 0)),
              )}. One may be missing in the register, or have ended without “Closed”, or its interest isn't entered.`,
              link,
            },
    );
  }

  if (over) out.push(...passbooks(data, chart, range), ...yearEndEntries(data, chart, accounts, rates, fds, range));
  return out;
}

/** Each bank account against its passbook on the last day, and the cheques that never reached the bank. */
function passbooks(data: YearChecksInput, chart: ChartConfig, range: { start: number; end: number }): ComplianceCheck[] {
  const asOf = range.end - 1;
  const openings = bankOpenings(data.year);
  const banks = reconciliationsOn(data, chart, range.start, asOf).map(({ bank, recon, compared }) => ({
    name: bank.name,
    recon,
    compared,
    lowest: balancesByDay(data.transactions.filter((t) => bankIdOf(t) === bank.id), openings[bank.id] || 0).reduce(
      (a, b) => (b.balance < a.balance ? b : a),
      { day: 0, balance: 0 },
    ),
  }));
  if (!banks.length) return [];
  const link = { label: "Bank check", path: "/bank" };
  const day = formatDate(asOf);
  const out: ComplianceCheck[] = [];
  const low = banks.filter((b) => b.lowest.balance < -0.004);
  if (low.length) {
    out.push({
      id: "bank-minus",
      tone: "warning",
      title: "The bank balance went below zero",
      detail: `${low.map((b) => `${b.name} ${formatMoney(b.lowest.balance)} on ${formatDate(b.lowest.day)}`).join("; ")}. Unless the bank allowed it, a deposit is missing, an entry has the wrong date, or it is in the wrong bank account.`,
      link: { label: "Cash book", path: "/cashbook" },
    });
  }
  const wrong = banks.filter((b) => b.recon.difference !== null && !same(b.recon.difference, 0));
  const open = banks.filter((b) => b.recon.difference === null);
  if (wrong.length) {
    out.push({
      id: "passbook",
      tone: "warning",
      title: `The bank balance differs from the passbook on ${day}`,
      detail: `${wrong.map((b) => `${b.name} by ${formatMoney(Math.abs(b.recon.difference || 0))}`).join("; ")}. An entry may be missing, such as bank charges or interest, or a cheque isn't marked as cleared.`,
      link,
    });
  }
  if (open.length) {
    out.push({
      id: "passbook-open",
      tone: "info",
      title: `Not compared with the passbook on ${day}`,
      detail: `${open.map((b) => b.name).join(", ")}. The auditor compares the balance sheet with the passbook or a certificate of the bank. Type the balance it shows on ${day} in Cash & bank → Bank check.`,
      link,
    });
  }
  if (!wrong.length && !open.length) {
    out.push({
      id: "passbook",
      tone: "ok",
      title: `The bank balance agrees with the passbook on ${day}`,
      detail:
        banks
          .map(({ name, recon }) => {
            const shown = recon.statementBalance ?? recon.expectedStatement;
            return `${name} ${formatMoney(shown)}${same(shown, recon.booksBalance) ? "" : ` (${formatMoney(recon.booksBalance)} in the books; Bank check lists the difference)`}`;
          })
          .join("; ") + ".",
    });
  }
  // Only where clearing is marked: otherwise every cheque would be on the list.
  const marked = data.transactions.some((t) => t.paymentMethod === "cheque" && typeof t.clearedOn === "number") || banks.some((b) => b.compared);
  const old = marked ? banks.flatMap((b) => [...b.recon.unpresented, ...b.recon.uncredited]).filter((i) => asOf - i.date > 92 * DAY) : [];
  if (old.length) {
    out.push({
      id: "old-cheques",
      tone: "warning",
      title: `${old.length} cheque${old.length === 1 ? "" : "s"} older than three months hadn't reached the bank`,
      detail: `${list(old.map((i) => `${formatDate(i.date)} (${i.particulars}${i.chequeNumber ? `, cheque ${i.chequeNumber}` : ""}, ${formatMoney(Math.abs(i.effect))})`))}. A bank takes a cheque for three months. Mark the ones that did clear; for the others, cancel the entry or give a new cheque.`,
      link,
    });
  }
  return out;
}

/** What is entered only once the year is over, and is easily forgotten. */
function yearEndEntries(
  data: YearChecksInput,
  chart: ChartConfig,
  accounts: AccountsResult,
  rates: RatesOfYear,
  fds: FixedDeposit[],
  range: { start: number; end: number },
): ComplianceCheck[] {
  const out: ComplianceCheck[] = [];
  const wearing = assetRegister(accounts, chart, rates).filter((a) => a.rate > 0 && a.worked > 0 && !a.depreciation);
  if (wearing.length) {
    out.push({
      id: "depreciation",
      tone: "warning",
      title: "Depreciation isn't entered",
      detail: `${list(wearing.map((a) => `${a.name} ${a.rate}%`), 5)}. Look at the amounts in Fixed assets and save them.`,
      link: { label: "Fixed assets", path: "/assets" },
    });
  }
  const builtUp = interestOfYear(fds, range, chart, data.year?.journals, data.societyYears).reduce((s, l) => (l.entered || l.atEnd === "all" ? s : s + l.amount), 0);
  if (builtUp > 0.004) {
    out.push({
      id: "fd-interest",
      tone: "info",
      title: "Interest that is growing in the fixed deposits",
      detail: `About ${formatMoney(round2(builtUp))} was earned in the year and isn't in the accounts. Add it in Funds & F.D.s, or leave it if your auditor counts interest only when the F.D. ends.`,
      link: { label: "Funds & F.D.s", path: "/funds" },
    });
  }
  const unpaid = accounts.postings.some((p) => p.source === "journal" && p.lines.some((l) => l.account === "payables" && l.amount < 0));
  if (!unpaid && accounts.totalExpenditure > 0) {
    out.push({
      id: "unpaid",
      tone: "info",
      title: `Nothing is entered as unpaid on ${formatDate(range.end - 1)}`,
      detail: "Bills of this year that were paid after its last day (electricity, water, the auditor's fee) are expenses of this year. Enter them in Adjustments, “Provisions of the year”.",
      link: { label: "Adjustments", path: "/adjustments" },
    });
  }
  return out;
}
