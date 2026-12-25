/**
 * "Do the books agree?": each figure of a year's accounts beside the list,
 * the book or the certificate that must come to the same, thirteen checks in
 * the order an auditor makes them. The figures are the ones the reports
 * print, and whether the registers agree is what the year's checks say
 * (yearChecks.ts), so that two pages never tell two things. Only two figures
 * can't come from the books: the cash counted on the last day, and what each
 * bank certifies.
 */
import {
  type AccountsResult,
  type ChartConfig,
  accountInfo,
  balanceSheetTotal,
  closingGeneralFund,
  fdsHeldOn,
  fdsOfBooks,
  hasBooks,
} from "@/lib/accounts";
import { assetRegister, ratesOf } from "@/lib/assets";
import { type AuditorDetails, auditorDetails } from "@/lib/auditor";
import { isBadDebts } from "@/lib/badDebts";
import { bankOpenings, bankTotal } from "@/lib/banks";
import { reconciliationsOn } from "@/lib/bankYear";
import { openingAgainstClosing } from "@/lib/carryForward";
import { formatDate } from "@/lib/dateFormat";
import { depositsHeld, interestAdded } from "@/lib/fdInterest";
import { buildFinalStatements, entriesUpTo, signaturePlaces } from "@/lib/finalStatements";
import { formatAmount, formatMoney } from "@/lib/format";
import { societyOfBooks } from "@/lib/lockedYear";
import { getFinancialYearRange } from "@/lib/memberDues";
import { duesInOneAmount } from "@/lib/membersContribution";
import type { Paper, PaperLine, PlaceToSign } from "@/lib/paper";
import { type RegisterMember, sharesHeld } from "@/lib/registers";
import { buildReceiptsPayments } from "@/lib/reports";
import { type Counts, societyRecords, yearKey } from "@/lib/societyRecords";
import type { ExcelCell } from "@/lib/tableExcel";
import { type YearChecksInput, reportsOfYear } from "@/lib/yearChecks";
import { memberDuesLines, membersOfYear } from "@/lib/yearEndReport";

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;
const same = (a: number, b: number) => Math.abs(a - b) < 0.005;
const total = <T>(list: T[], amount: (item: T) => number) => round2(list.reduce((sum, item) => sum + amount(item), 0));

/** What was counted and certified. `chart`: the society's own setup, which has its records (useYearData's `chart`). */
export const countsOf = (chart: ChartConfig | null | undefined, yearLabel: string | undefined): Counts =>
  societyRecords(chart).counts[yearKey(yearLabel)] || { cash: null, banks: {} };

/**
 * "type": a figure is still to be entered. "hand": the other figure is on a
 * paper only. "later": it is known on the year's last day. "none": there is
 * nothing to compare.
 */
export type AgreementState = "agrees" | "differs" | "type" | "hand" | "later" | "none";

export interface Figure {
  /** What it is, and where it comes from. */
  what: string;
  /** null: not known. */
  amount: number | null;
}

export interface Comparison {
  figure: Figure;
  mustEqual: Figure;
  difference: number | null;
  state: AgreementState;
  /** Its second figure is typed on this page: "cash" or the id of the bank account, and what to call it. */
  typed?: { key: string; name: string };
}

export interface Agreement {
  no: number;
  title: string;
  /** One, or several that are kept apart: each bank, dues and advances. */
  comparisons: Comparison[];
  state: AgreementState;
  /** What usually makes them differ, or what is still to be done. */
  why?: string;
  /** Where that is done: a page of the year. */
  link?: { label: string; path: string };
}

export interface AgreementInput {
  /** The year as useYearData loads it; its `chart` is the society's own and has the records. */
  data: YearChecksInput & { chart: ChartConfig };
  /** The heads setup of the year. */
  chart: ChartConfig;
  accounts: AccountsResult;
  /** The year before, where its books are in the app. */
  previous: AccountsResult | null;
  now: number;
}

const compare = (figure: Figure, mustEqual: Figure, more: Partial<Comparison> = {}): Comparison => {
  const difference = figure.amount === null || mustEqual.amount === null ? null : round2(figure.amount - mustEqual.amount);
  return { figure, mustEqual, difference, state: difference === null ? "none" : same(difference, 0) ? "agrees" : "differs", ...more };
};

/** What one check says as a whole: a difference first, then what is missing. */
const together = (comparisons: Comparison[]): AgreementState =>
  (["differs", "type", "agrees", "hand", "later"] as const).find((state) => comparisons.some((c) => c.state === state)) || "none";

/** What the society still has to pay, in the Balance Sheet: unpaid bills and its own items beside them. */
export const owingLines = (accounts: AccountsResult) =>
  accounts.liabilities.filter((l) => l.account === "payables" || (l.account?.startsWith("custom:") && l.group === "Current liabilities" && !isBadDebts(l.label)));

const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function agreementsOfYear({ data, chart, accounts, previous, now }: AgreementInput): Agreement[] {
  const range = getFinancialYearRange(data.year?.year);
  if (!data.year || !range) return [];
  const { year, previousYear } = data;
  const over = accounts.yearOver;
  const day = formatDate(range.end - 1);
  const counts = countsOf(data.chart, year.year);
  const rates = ratesOf(chart, year, previousYear);
  /** A locked year keeps the deposits it was printed with. */
  const fds = fdsOfBooks(chart, data.fds);
  const { bs } = buildFinalStatements({
    accounts,
    previous: previous ? { label: previousYear?.year || "", accounts: previous } : null,
    year,
    transactions: data.transactions,
    statements: data.statements,
    demands: data.demands,
    chart,
    rates,
    members: data.members,
    fds,
  });
  const { checks, dues: control } = reportsOfYear(data, chart, accounts, rates, now);
  /** Without the gap of an opening balance sheet that doesn't agree: that is a difference. */
  const trial = accounts.trial.filter((t) => t.info.id !== "openingDifference");
  const notYet = "Nothing is entered in this year yet.";
  /** The year's checks compare the registers of shares and deposits too: the same answer here. */
  const asChecked = (id: string): AgreementState => {
    if (!trial.length) return "none";
    const tone = checks.find((c) => c.id === id)?.tone;
    return tone === "ok" ? "agrees" : tone === "warning" ? "differs" : tone === "info" ? "type" : "none";
  };
  const balance = (account: string) => accounts.balances.get(account);
  const assets = (group: string) => accounts.assets.filter((l) => l.group === group);
  const inSheet = (name: string) => `${name}, Balance Sheet`;

  const list: Array<Omit<Agreement, "no" | "state">> = [];
  const add = (title: string, comparisons: Comparison[], why?: string, link?: [label: string, path: string]) =>
    list.push({ title, comparisons, ...(why ? { why } : {}), ...(link ? { link: { label: link[0], path: link[1] } } : {}) });

  // 1. The two sides of the trial balance
  const sides = compare(
    { what: "Trial balance, debit side", amount: trial.length ? total(trial, (t) => t.debit) : null },
    { what: "Trial balance, credit side", amount: trial.length ? total(trial, (t) => t.credit) : null },
  );
  if (sides.state !== "differs") add("Trial balance", [sides], trial.length ? undefined : notYet);
  else if (accounts.openingDifference)
    add("Trial balance", [sides], "Last year's balance sheet doesn't agree as it was entered: an amount is missing or wrong.", ["Last year's figures", "/last-year"]);
  else add("Trial balance", [sides], "An adjustment has debits and credits that differ.", ["Adjustments", "/adjustments"]);

  // 2. What the year starts with
  const opened = bs.right.previousTotal || 0;
  const opening: Figure = { what: "Opening balances, this year", amount: opened };
  const closing = { what: "Closing balances, last year" };
  const lastYear: [string, string] = ["Last year's figures", "/last-year"];
  if (previous && !previous.yearOver) add("Opening balances", [compare({ ...opening, amount: null }, { ...closing, amount: null }, { state: "later" })], "Last year isn't over yet.");
  else if (!hasBooks(previous)) {
    add(
      "Opening balances",
      [opened ? compare(opening, { ...closing, amount: null }, { state: "hand" }) : compare({ ...opening, amount: null }, { ...closing, amount: null })],
      !opened
        ? "No opening balances are entered."
        : `Last year isn't ${previousYear ? "entered in full" : "kept"} in this app: compare with its signed balance sheet.`,
      lastYear,
    );
  } else {
    const closed = balanceSheetTotal(previous);
    // A printed balance sheet is often in whole rupees: paise don't count here.
    const apart = openingAgainstClosing(previous, accounts, chart).filter((r) => Math.abs(r.difference) >= 1);
    const whole = compare(opening, { ...closing, amount: closed });
    const agree = Math.abs(whole.difference || 0) < 1;
    const forward = Object.keys(year.openingBalances || {}).length > 0;
    add(
      "Opening balances",
      [
        { ...whole, state: agree ? "agrees" : "differs" },
        ...(forward ? apart.slice(0, 5) : []).map((r) => compare({ what: `${r.name}, opening balance`, amount: r.opening }, { what: "Closing balance of last year", amount: r.closing })),
      ],
      apart.length
        ? forward
          ? `${apart.length > 5 ? `${apart.length - 5} more differ. ` : ""}Last year was corrected after this year was opened, or a figure was typed differently.`
          : "Last year's closing balances aren't brought forward into this year yet."
        : agree
          ? undefined
          : "Dues and advances of members were set off against each other in one of the two.",
      apart.length || !agree ? lastYear : undefined,
    );
  }

  // 3. Cash
  const cash = balance("cash");
  const cashUsed = !!cash && [cash.opening, cash.debit, cash.credit].some((n) => n);
  const inHand = compare(
    { what: `Cash book on ${day}`, amount: over && cashUsed ? cash.closing : null },
    { what: "Cash counted that day", amount: over && cashUsed ? counts.cash : null },
    !cashUsed ? {} : !over ? { state: "later" } : { typed: { key: "cash", name: "Cash counted" }, ...(counts.cash === null ? { state: "type" as const } : {}) },
  );
  add(
    "Cash in hand",
    [inHand],
    !cashUsed
      ? "No cash is entered in this year."
      : !over
        ? `Count the cash on ${day} and type it in here.`
        : inHand.state === "type"
          ? "Type in what was counted. The signed cash slip goes into the file."
          : inHand.state === "differs"
            ? "A cash entry may be missing, entered twice, or dated wrongly."
            : undefined,
    !cashUsed || !over || inHand.state === "agrees" ? undefined : inHand.state === "type" ? ["Count the cash", "/cashbook"] : ["Cash book", "/cashbook"],
  );

  // 4. Each bank account
  const banks = reconciliationsOn(data, chart, range.start, range.end - 1);
  const shouldShow = "Balance the bank should show";
  const atBanks = banks.map(({ bank, recon, seen }) => {
    const typed = counts.banks[bank.id] ?? null;
    const certified = typed !== null || !seen || seen.paper === "certificate";
    const paper = banks.length > 1 ? `${bank.name}: ${certified ? "certificate" : "from Bank check"}` : certified ? "Certificate of the bank" : "Bank statement, from Bank check";
    return compare(
      { what: shouldShow, amount: over ? recon.expectedStatement : null },
      { what: paper, amount: over ? (typed ?? recon.statementBalance) : null },
      !over
        ? { state: "later" }
        : {
            typed: { key: bank.id, name: `Certificate of ${banks.length > 1 ? bank.name : "the bank"}` },
            ...(typed === null && recon.statementBalance === null ? { state: "type" as const } : {}),
          },
    );
  });
  const banksState = together(atBanks);
  const onTheWay = banks.some(({ recon }) => !same(recon.booksBalance, recon.expectedStatement));
  /** Bank check has another balance for the day than the certificate typed here. */
  const otherwise = over
    ? banks.map(({ bank, recon }) => ({ name: bank.name, typed: counts.banks[bank.id], seen: recon.statementBalance })).filter((b) => b.typed !== undefined && b.seen !== null && !same(b.typed, b.seen))
    : [];
  add(
    "Bank balances",
    atBanks.length ? atBanks : [compare({ what: shouldShow, amount: null }, { what: "Certificate of the bank", amount: null })],
    !atBanks.length
      ? "No bank account is used in this year."
      : !over
        ? `Each bank certifies its balance on ${day}.`
        : otherwise.length
          ? banks.length === 1
            ? `In Bank check ${formatMoney(otherwise[0].seen as number)} is typed for the same day.`
            : `In Bank check, for the same day: ${otherwise.map((b) => `${b.name} ${formatMoney(b.seen as number)}`).join("; ")}.`
          : banksState === "differs"
            ? "An entry may be missing, such as bank charges or interest, or a cheque isn't marked as cleared."
            : banksState === "type"
              ? "Type in the balance on the bank's certificate. A letter that asks for it is ready to print."
              : onTheWay
                ? "Cheques still on their way to the bank are allowed for, as in Bank check."
                : undefined,
    !atBanks.length || !over || (banksState === "agrees" && !otherwise.length && !onTheWay) ? undefined : banksState === "type" ? ["Letter to the bank", "/papers/bank-letter"] : ["Bank check", "/bank"],
  );

  // 5. The Receipt & Payment A/c
  const money = assets("Cash and bank");
  const rp = buildReceiptsPayments(entriesUpTo(accounts, data.transactions), { bank: bankTotal(bankOpenings(year)), cash: year.cashOpeningBalance });
  const kept = compare(
    { what: "Receipt & Payment, closing", amount: money.length ? round2(rp.opening.bank + rp.opening.cash + rp.totalReceipts - rp.totalPayments) : null },
    { what: inSheet("Cash & bank"), amount: money.length ? total(money, (l) => l.amount) : null },
  );
  add(
    "Receipts and payments",
    [kept],
    kept.state === "none" ? "No money is entered in this year." : kept.state === "differs" ? "Money moved between cash and bank is entered only once." : undefined,
    kept.state === "differs" ? ["Money in & out", "/transactions"] : undefined,
  );

  // 6. What the members owe, and what they paid ahead: never set off against each other
  const flats = memberDuesLines(membersOfYear(data.statements.values(), year.year), over);
  const { dues, advances, unlinked } = accounts.members;
  const oneAmount = duesInOneAmount(accounts).left;
  const anyDues = flats.some((l) => [l.opening, l.charged, l.received, l.moved, l.closing].some((n) => !same(n, 0))) || !!oneAmount || !same(unlinked, 0);
  const owed = [
    compare(
      { what: "Dues, flat by flat", amount: anyDues ? round2(total(flats, (l) => Math.max(l.closing, 0)) + oneAmount) : null },
      { what: inSheet("Dues"), amount: anyDues ? round2(dues + oneAmount + Math.max(unlinked, 0)) : null },
    ),
    ...(anyDues
      ? [
          compare(
            { what: "Paid in advance, flat by flat", amount: total(flats, (l) => Math.max(-l.closing, 0)) },
            { what: inSheet("Advances"), amount: round2(advances + Math.max(-unlinked, 0)) },
          ),
        ]
      : []),
  ];
  add(
    "Members' dues",
    owed,
    !anyDues
      ? "Nothing is charged to the members in this year, and nobody owes anything."
      : together(owed) === "differs"
        ? "Money of members is in nobody's account: open the entry and choose the member."
        : oneAmount
          ? `${formatMoney(oneAmount)} of it is last year's dues in one amount, not by flat.`
          : undefined,
    together(owed) === "differs" ? ["Money in & out", "/transactions"] : undefined,
  );

  // 7. Shares
  const capital = round2(-(balance("shareCapital")?.closing || 0));
  const held = chart.audited ? chart.audited.shares || { shares: 0, value: 0 } : sharesHeld(data.members as RegisterMember[], accounts.asOf);
  const shares = asChecked("shares");
  add(
    "Share capital",
    [
      compare(
        { what: `Share register${held.shares ? `, ${counted(held.shares, "share", "shares")}` : ""}`, amount: held.shares ? held.value : null },
        { what: inSheet("Share capital"), amount: shares === "none" ? null : capital },
        { state: shares },
      ),
    ],
    shares === "none"
      ? trial.length
        ? "No shares and no share capital are entered."
        : notYet
      : shares === "type"
        ? "The share register is empty: enter each member's shares. The law asks for the register."
        : shares === "differs"
          ? "A member's shares may be missing in Registers, or share money was entered under another head than “Shares Fee”."
          : undefined,
    shares === "type" || shares === "differs" ? ["Registers", "/registers"] : undefined,
  );

  // 8. What the members were charged
  const charges = accounts.postings
    .filter((p) => p.source === "charge")
    .map((p) => ({ amount: p.lines.find((l) => l.account === "members")?.amount || 0, income: accountInfo(p.ref, chart).type === "income" }));
  const billed = round2(total(control.demandByHead, (h) => h.amount) + control.interest);
  const anyCharges = charges.length > 0 || !!billed;
  const asIncome = total(charges.filter((c) => c.income), (c) => c.amount);
  const elsewhere = total(charges.filter((c) => !c.income), (c) => c.amount);
  const charged = compare(
    { what: "Charged to the members", amount: anyCharges ? billed : null },
    { what: elsewhere ? "Income and funds it went to" : "Income from members", amount: anyCharges ? round2(asIncome + elsewhere) : null },
  );
  add(
    "Charged to members",
    [charged],
    charged.state === "none"
      ? "Nothing is charged to the members in this year."
      : charged.state === "differs"
        ? "A charge may be dated outside the year."
        : elsewhere
          ? `${formatMoney(asIncome)} is income, ${formatMoney(elsewhere)} went into funds.`
          : undefined,
    charged.state === "none" || charged.state === "differs" ? ["Charges & interest", "/demands"] : undefined,
  );

  // 9. Funds
  const funds = accounts.funds.filter((f) => [f.opening, f.added, f.used, f.closing].some((n) => !same(n, 0)));
  const those = funds.length === 1 ? funds[0].name : `${funds.length || "the"} funds`;
  const fundsNow = (account: string) => accounts.liabilities.find((l) => l.account === account)?.amount || 0;
  add(
    "Funds",
    [
      compare(
        {
          what: funds.length === 1 ? `Statement of ${those}` : `Statements of ${those}`,
          amount: funds.length ? total(funds, (f) => f.opening + f.added - f.used) : null,
        },
        {
          what: inSheet(funds.length ? those : "Funds"),
          amount: funds.length ? total(funds, (f) => fundsNow(f.account)) : null,
        },
      ),
    ],
    funds.length ? undefined : "The society has no funds yet.",
  );

  // 10. Fixed deposits
  const invested = round2(balance("investments")?.closing || 0);
  const receipts = fdsHeldOn(fds, accounts.asOf);
  const deposits = asChecked("deposits");
  const listed = depositsHeld(fds, { date: accounts.asOf, inBooks: invested, known: interestAdded(fds, year, data.societyYears || previousYear, chart) });
  add(
    "Fixed deposits",
    [
      compare(
        {
          what: `Fixed deposits${receipts.length ? `, ${counted(receipts.length, "receipt", "receipts")}${listed.interest > 0.004 ? ", with their interest" : ""}` : ""}`,
          amount: receipts.length ? total(listed.items, (i) => i.amount) : null,
        },
        { what: inSheet("Investments"), amount: deposits === "none" ? null : invested },
        { state: deposits },
      ),
    ],
    deposits === "none"
      ? receipts.length && !trial.length
        ? notYet
        : "The society has no fixed deposits."
      : deposits === "type"
        ? "The register of fixed deposits is empty: enter each F.D. with its receipt number and dates."
        : deposits === "differs"
          ? "An F.D. may be missing in the register, or have ended without “Closed”, or its interest isn't entered."
          : undefined,
    deposits === "type" || deposits === "differs" ? ["Funds & F.D.s", "/funds"] : undefined,
  );

  // 11. Fixed assets. What the year still has to lose is taken off the list, so that it shows here.
  const things = assetRegister(accounts, chart, rates);
  const wearing = over ? things.filter((a) => a.rate > 0 && a.worked > 0 && !a.depreciation) : [];
  const property = assets("Fixed assets");
  const anyThings = property.length > 0 || things.some((a) => a.opening || a.added || a.closing);
  const worth = compare(
    { what: `Assets${over ? ", after depreciation" : ""}`, amount: anyThings ? round2(total(things, (a) => a.closing) - total(wearing, (a) => a.worked)) : null },
    { what: inSheet("Fixed assets"), amount: anyThings ? total(property, (l) => l.amount) : null },
  );
  add(
    "Fixed assets",
    [worth],
    !anyThings
      ? "No fixed assets are entered."
      : wearing.length
        ? `Depreciation isn't entered: ${wearing.slice(0, 4).map((a) => `${a.name} ${a.rate}%`).join(", ")}${wearing.length > 4 ? ` and ${wearing.length - 4} more` : ""}.`
        : undefined,
    wearing.length ? ["Fixed assets", "/assets"] : undefined,
  );

  // 12. Unpaid bills: what each is for. An amount for nothing in particular has no bill behind it.
  const owing = owingLines(accounts);
  const general = accountInfo("payables", chart).name.toLowerCase();
  const bills = bs.left.rows
    .filter((r) => owing.some((l) => l.account === r.account) && !r.label.toLowerCase().endsWith(general))
    .map((r) => r.inner ?? r.amount ?? 0)
    .filter((n) => !same(n, 0));
  const payable = total(owing, (l) => l.amount);
  const anyOwing = !same(payable, 0) || bills.length > 0;
  const unpaid = compare(
    { what: `List of unpaid bills${bills.length ? `, ${counted(bills.length, "item", "items")}` : ""}`, amount: anyOwing ? total(bills, (n) => n) : null },
    { what: inSheet("Unpaid bills"), amount: anyOwing ? payable : null },
    anyOwing || over ? {} : { state: "later" },
  );
  const fromLastYear = accounts.unpaid.some((u) => u.account === "payables" && !u.for && u.left > 0.004);
  add(
    "Unpaid bills",
    [unpaid],
    unpaid.state === "differs"
      ? `${formatMoney(Math.abs(unpaid.difference || 0))} isn't for any expense: say what is unpaid.`
      : unpaid.state === "agrees"
        ? undefined
        : over
          ? `Nothing is entered as unpaid on ${day}. Bills of the year that were paid later belong in Adjustments.`
          : `Bills that are unpaid on ${day} are entered in Adjustments then.`,
    unpaid.state === "agrees" ? undefined : fromLastYear ? lastYear : ["Adjustments", "/adjustments"],
  );

  // 13. The year's result
  const result = hasBooks(accounts);
  const down = accounts.surplus < 0 ? -1 : 1;
  const [before, after] = [accounts.openingGeneralFund, closingGeneralFund(accounts)];
  /** Taken out besides: put into a fund, paid as an honorarium, or for an earlier year. */
  const moved = round2(balance("generalFund")?.closing || 0);
  add(
    "Surplus or deficit",
    [
      compare(
        { what: `${down < 0 ? "Deficit" : "Surplus"}, Income & Expenditure`, amount: result ? down * accounts.surplus : null },
        { what: "Change of its balance", amount: result ? round2(down * (after - before + moved)) : null },
      ),
    ],
    result
      ? `The balance went from ${formatMoney(before)} to ${formatMoney(after)}${moved ? `, with ${formatMoney(Math.abs(moved))} ${moved > 0 ? "taken out of it" : "put into it"}` : ""}.`
      : "No income or expense is entered in this year yet.",
  );

  return list.map((c, i) => ({ no: i + 1, ...c, state: together(c.comparisons) }));
}

/** Where the auditor signs a paper that isn't the audit report: the name, without the certificate's words. */
export const auditorPlace = (details: AuditorDetails | null): PlaceToSign => ({
  above: details?.firm ? [`For ${details.firm}`] : [],
  name: details?.name || "Auditor",
  below: details?.name ? ["Auditor"] : [],
});

const RESULTS: Record<Exclude<AgreementState, "differs">, string> = { agrees: "Agrees", type: "", hand: "", later: "Later", none: "None here" };

/** The thirteen checks on paper. What isn't typed stays empty, to be filled in by hand. */
export function agreementPaper(input: AgreementInput, checks: Agreement[] = agreementsOfYear(input)): Paper {
  const { data, chart, accounts } = input;
  const head = societyOfBooks(chart, data.society);
  const society = head.name || "the society";
  const differ = checks.filter((c) => c.state === "differs");
  // While the year runs, a difference is put right, not explained.
  const apart = accounts.yearOver ? differ : [];
  // One bank can differ while another's certificate is still missing: that comparison counts in both.
  const open = checks.filter((c) => c.comparisons.some((x) => x.state === "type" || x.state === "hand" || x.state === "later"));
  const found = [
    ...(differ.length ? [`${differ.length} of ${checks.length} comparisons ${differ.length === 1 ? "differs" : "differ"}`] : []),
    ...(open.length ? [`${open.length} of ${checks.length} still to be compared`] : []),
  ];
  if (!found.length) found.push(checks.some((c) => c.state === "agrees") ? "nothing differs" : "nothing to compare yet");
  const lines: PaperLine[] = [
    ...(accounts.yearOver ? [] : [{ kind: "text" as const, text: "The year isn't over yet. These are the figures so far; the comparison is made again on its last day." }]),
    {
      kind: "table",
      table: {
        sheet: "Agreement",
        title: [],
        columns: [
          { header: "No.", width: 5 },
          { header: "This figure", width: 32 },
          { header: "₹", width: 15, money: true },
          { header: "must equal", width: 32 },
          { header: "₹", width: 15, money: true },
          { header: "Difference", width: 16 },
        ],
        rows: checks.flatMap((c) =>
          c.comparisons.map((x, i): ExcelCell[] => [
            i ? "" : String(c.no),
            x.figure.what,
            x.figure.amount,
            x.mustEqual.what,
            x.mustEqual.amount,
            x.state === "differs" ? formatAmount(Math.abs(x.difference || 0)) : RESULTS[x.state],
          ]),
        ),
      },
    },
    ...(apart.length ? [{ kind: "heading" as const, text: "How the differences are explained" }] : []),
    ...apart.map((c) => ({ kind: "fill" as const, label: `No. ${c.no}, ${c.title.toLowerCase()}:` })),
    // The signatures can come on a page of their own: it says what is signed.
    { kind: "text", small: true, text: `Agreement of the books, financial year ${data.year?.year}: ${found.join(", ")}.` },
    { kind: "fill", label: "Compared on (date):" },
    { kind: "sign", places: [auditorPlace(auditorDetails(data.year?.auditor)), ...signaturePlaces(society, null).slice(1)] },
  ];
  return { society: head, title: "Agreement of the books", subtitle: `Financial year ${data.year?.year}, as on ${formatDate(accounts.asOf)}`, lines };
}
