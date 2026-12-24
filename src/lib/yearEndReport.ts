/**
 * What goes with the three statements in the year-end report: the list of
 * members' dues, each member's account, and the schedules an auditor asks
 * for (fixed assets and depreciation, fixed deposits, funds). Each is a
 * table, the same on paper, in Word and in Excel.
 *
 * Also the choices of the full report: which parts to print, and whether
 * every ledger and book starts on a new page.
 */
import { type AccountsResult, type ChartConfig, type FixedDeposit, accountInfo, fdValue, fdsHeldOn } from "@/lib/accounts";
import { type KindOfDues, contributionLines, type duesInOneAmount, earlierDues, signedLine } from "@/lib/membersContribution";
import { type RatesOfYear, assetRegister } from "@/lib/assets";
import { formatDate } from "@/lib/dateFormat";
import { formatAmount } from "@/lib/format";
import { memberStatementTable } from "@/lib/ledgerWord";
import { type MemberStatement, formatMemberLocation, isStatementRelevant } from "@/lib/memberDues";
import type { ExcelCell, ExcelTable } from "@/lib/tableExcel";

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;
const orNone = (n: number): number | null => (Math.abs(n) > 0.004 ? round2(n) : null);

// ---- the parts of the report ---------------------------------------------------

export type ReportPart = "statements" | "trial" | "schedules" | "dues" | "members" | "ledgers" | "books";

export const REPORT_PARTS: Array<{ id: ReportPart; label: string }> = [
  { id: "statements", label: "Receipt & Payment, Income & Expenditure, Balance Sheet" },
  { id: "trial", label: "Trial balance" },
  { id: "schedules", label: "Schedules: assets, deposits, funds" },
  { id: "dues", label: "Members' dues" },
  { id: "members", label: "Each member's account" },
  { id: "ledgers", label: "Account ledgers" },
  { id: "books", label: "Bank and cash books" },
];

export interface ReportOptions {
  parts: Record<ReportPart, boolean>;
  /** Every ledger, book and member's account starts on a new page. */
  newPages: boolean;
}

export const defaultReportOptions = (): ReportOptions => ({
  // Each member's account is a book of its own: only when asked for.
  parts: { statements: true, trial: true, schedules: true, dues: true, members: false, ledgers: true, books: true },
  newPages: true,
});

/** The choices as kept in the browser; anything unreadable gives the usual ones. */
export function readReportOptions(saved: string | null | undefined): ReportOptions {
  const options = defaultReportOptions();
  try {
    const value = JSON.parse(saved || "null") as Partial<ReportOptions> | null;
    if (!value || typeof value !== "object") return options;
    REPORT_PARTS.forEach(({ id }) => {
      const chosen = (value.parts as Record<string, unknown> | undefined)?.[id];
      if (typeof chosen === "boolean") options.parts[id] = chosen;
    });
    if (typeof value.newPages === "boolean") options.newPages = value.newPages;
  } catch {
    // A damaged value: the usual choices.
  }
  return options;
}

// ---- members ----------------------------------------------------------------------

/** "A - 2" before "A - 10", then by name. */
const byFlat = (a: MemberStatement, b: MemberStatement) =>
  formatMemberLocation(a.member).localeCompare(formatMemberLocation(b.member), "en", { numeric: true }) ||
  a.member.name.localeCompare(b.member.name);

/** The members the year's lists show, flat by flat. */
export const membersOfYear = (statements: Iterable<MemberStatement>, yearLabel: string): MemberStatement[] =>
  Array.from(statements)
    .filter((s) => isStatementRelevant(s, yearLabel))
    .sort(byFlat);

export interface MemberDuesLine {
  flat: string;
  name: string;
  /** + owed, − paid ahead. */
  opening: number;
  charged: number;
  /** Money received, less cheques returned and advances refunded. */
  received: number;
  /** Dues given up for good, which nobody paid. */
  writtenOff: number;
  /** Arrears or advance taken over or handed over with the flat. */
  moved: number;
  /** + owed, − paid ahead. */
  closing: number;
}

/**
 * One line per member: what was owed on the first day, what was charged and
 * received, and what is owed now. `wholeYear`: a finished year; otherwise
 * as on today, like the balance sheet.
 */
export function memberDuesLines(statements: MemberStatement[], wholeYear: boolean): MemberDuesLine[] {
  return statements.map((s) => {
    let charged = 0;
    let received = 0;
    let writtenOff = 0;
    let moved = 0;
    s.rows.forEach((r) => {
      if (!wholeYear && r.upcoming) return;
      if (r.kind === "demand") charged += r.debit - r.credit;
      else if (r.kind === "transfer-in" || r.kind === "transfer-out") moved += r.debit - r.credit;
      else if (r.kind === "write-off") writtenOff += r.credit;
      else received += r.credit - r.debit;
    });
    return {
      flat: formatMemberLocation(s.member),
      name: s.member.name,
      opening: round2(s.openingDue),
      charged: round2(charged),
      received: round2(received),
      writtenOff: round2(writtenOff),
      moved: round2(moved),
      closing: round2(wholeYear ? s.closingDue : s.dueAsOfToday),
    };
  });
}

interface Heading {
  society: string;
  yearLabel: string;
  /** First day of the year, and the day the figures are as on. */
  start: number;
  asOf: number;
}

/** The list of members' dues: its totals are the members' figures of the balance sheet. */
export function membersDuesTable(statements: MemberStatement[], wholeYear: boolean, h: Heading): ExcelTable {
  const lines = memberDuesLines(statements, wholeYear);
  const withMoved = lines.some((l) => Math.abs(l.moved) > 0.004);
  const withWrittenOff = lines.some((l) => l.writtenOff > 0.004);
  const sum = (pick: (l: MemberDuesLine) => number) => round2(lines.reduce((s, l) => s + pick(l), 0));
  const dues = (l: MemberDuesLine) => Math.max(l.closing, 0);
  const advance = (l: MemberDuesLine) => Math.max(-l.closing, 0);
  const cells = (l: MemberDuesLine): ExcelCell[] => [
    l.flat,
    l.name,
    orNone(l.opening),
    orNone(l.charged),
    orNone(l.received),
    ...(withWrittenOff ? [orNone(l.writtenOff)] : []),
    ...(withMoved ? [orNone(l.moved)] : []),
    orNone(dues(l)),
    orNone(advance(l)),
  ];
  return {
    sheet: "Members dues",
    title: [h.society, "Members' dues", `Financial year ${h.yearLabel} · as on ${formatDate(h.asOf)}`],
    columns: [
      { header: "Flat", width: 10, nowrap: true },
      { header: "Member", width: 28 },
      { header: `Due on ${formatDate(h.start)} (₹)`, money: true, width: 14 },
      { header: "Charged (₹)", money: true, width: 13 },
      { header: "Received (₹)", money: true, width: 13 },
      ...(withWrittenOff ? [{ header: "Written off (₹)", money: true, width: 13 }] : []),
      ...(withMoved ? [{ header: "Taken over with the flat (₹)", money: true, width: 14 }] : []),
      { header: `Due on ${formatDate(h.asOf)} (₹)`, money: true, width: 14 },
      { header: "Paid in advance (₹)", money: true, width: 14 },
    ],
    rows: lines.map(cells),
    footer: [
      [
        "",
        `Total – ${lines.length} member${lines.length === 1 ? "" : "s"}`,
        sum((l) => l.opening),
        sum((l) => l.charged),
        sum((l) => l.received),
        ...(withWrittenOff ? [sum((l) => l.writtenOff)] : []),
        ...(withMoved ? [sum((l) => l.moved)] : []),
        sum(dues),
        sum(advance),
      ],
    ],
    notes: [
      "An amount with a minus sign on the first day was paid in advance. The totals of the last two columns are “Members' dues” and “Advances from members” in the balance sheet.",
    ],
  };
}

/**
 * The members' contribution the way an auditor works it out for the Income
 * & Expenditure account, line by line as the account itself has it
 * (membersContribution.ts). It ends on what the members were charged, which
 * is what the books take as the year's income and additions to the funds.
 *
 * `charges`: under which heads they were charged (from the books).
 * `oneAmount`: last year's dues that aren't split by member.
 */
export function membersContributionTable(
  statements: MemberStatement[],
  wholeYear: boolean,
  h: Heading,
  charges: Array<{ name: string; amount: number }> = [],
  oneAmount?: ReturnType<typeof duesInOneAmount>,
): ExcelTable | null {
  const lines = memberDuesLines(statements, wholeYear);
  const sum = (pick: (l: MemberDuesLine) => number) => round2(lines.reduce((s, l) => s + pick(l), 0));
  const charged = sum((l) => l.charged);
  const received = round2(sum((l) => l.received) + (oneAmount?.received || 0));
  if (Math.abs(received) < 0.005 && Math.abs(charged) < 0.005) return null;
  const steps = contributionLines(
    {
      received,
      earlier: round2(earlierDues(statements, wholeYear).received + (oneAmount?.received || 0)),
      openingDues: round2(sum((l) => Math.max(l.opening, 0)) + (oneAmount?.opening || 0)),
      closingDues: round2(sum((l) => Math.max(l.closing, 0)) + (oneAmount?.left || 0)),
      openingAdvances: sum((l) => Math.max(-l.opening, 0)),
      closingAdvances: sum((l) => Math.max(-l.closing, 0)),
      writtenOff: sum((l) => l.writtenOff),
      moved: sum((l) => l.moved),
      adjusted: oneAmount?.adjusted,
    },
    formatDate(h.start - 1),
    formatDate(h.asOf),
  );
  // Never a table that doesn't add up.
  const rest = round2(charged - steps.reduce((s, l) => s + l.amount, 0));
  if (Math.abs(rest) > 0.004) steps.push(signedLine("Other adjustments", rest));
  const named = charges.filter((c) => Math.abs(c.amount) > 0.004);
  return {
    sheet: "Members contribution",
    title: [h.society, "Members' contribution for the year", `Financial year ${h.yearLabel} · as on ${formatDate(h.asOf)}`],
    columns: [
      { header: "Particulars", width: 46 },
      { header: "Amount (₹)", money: true, width: 16 },
    ],
    rows: steps.map((l): ExcelCell[] => [l.label, /^(Add|Less):/.test(l.label) ? Math.abs(l.amount) : l.amount]),
    footer: [["Charged to members for the year", charged]],
    notes: [
      ...(named.length
        ? [`Charged under: ${named.map((c) => `${c.name} ₹${formatAmount(c.amount)}`).join("; ")}.`]
        : []),
      ...(oneAmount && Math.abs(oneAmount.opening) > 0.004
        ? [
            `Last year's dues of ₹${formatAmount(oneAmount.opening)} (“${oneAmount.name}”) are one amount in the balance sheet and not in the list above, which has what each member owes.`,
          ]
        : []),
      "What is charged to the members is the year's income from them, whether or not it was received by the last day. Last year's dues were last year's income, so they are taken off again when they come in. Charges that build a fund are added to that fund in the balance sheet and are not income.",
    ],
  };
}

/** What members owe, kind by kind: how last year's figure became this year's. None when there is only one kind. */
export function duesKindsTable(kinds: KindOfDues[], h: Heading): ExcelTable | null {
  if (kinds.length < 2) return null;
  // More owed of last year's than there was (an adjustment): that was added.
  const gone = (k: KindOfDues) => Math.max(round2(k.opening - k.left), 0);
  const sum = (pick: (k: KindOfDues) => number) => round2(kinds.reduce((s, k) => s + pick(k), 0));
  const added = (k: KindOfDues) => round2(k.closing - k.opening + gone(k));
  return {
    sheet: "Dues by kind",
    title: [h.society, "Members' dues by kind", `Financial year ${h.yearLabel}`],
    columns: [
      { header: "Dues", width: 34 },
      { header: `As on ${formatDate(h.start - 1)} (₹)`, money: true, width: 15 },
      { header: "Of it, cleared this year (₹)", money: true, width: 15 },
      { header: "This year's, not paid yet (₹)", money: true, width: 15 },
      { header: `As on ${formatDate(h.asOf)} (₹)`, money: true, width: 15 },
    ],
    rows: kinds.map((k) => [k.name, orNone(k.opening), orNone(gone(k)), orNone(added(k)), k.closing]),
    footer: [["Total", sum((k) => k.opening), orNone(sum(gone)), orNone(sum(added)), sum((k) => k.closing)]],
    notes: ["Cleared: received or written off. What a member pays clears the oldest dues first, and charges of one date in the order of the charges."],
  };
}

/** Under which accounts the members were charged in the year, as the books have it. */
export const chargesToMembers = (accounts: AccountsResult, chart: ChartConfig): Array<{ name: string; amount: number }> =>
  accounts.postings
    .filter((p) => p.source === "charge")
    .map((p) => ({ name: accountInfo(p.ref || "", chart).name, amount: round2(p.lines.find((l) => l.account === "members")?.amount || 0) }));

/** Every member's own account for the year, one table each. */
export const memberAccountTables = (statements: MemberStatement[], h: Pick<Heading, "society" | "yearLabel">): ExcelTable[] =>
  statements.map((s) => memberStatementTable(s, h.society, h.yearLabel));

// ---- schedules ----------------------------------------------------------------------

/** Fixed assets: last year's value, what was bought and sold, the year's depreciation. */
export function assetsTable(accounts: AccountsResult, chart: ChartConfig, h: Heading, rates?: RatesOfYear): ExcelTable | null {
  const assets = assetRegister(accounts, chart, rates);
  if (!assets.length) return null;
  const withLess = assets.some((a) => a.less > 0.004);
  const sum = (pick: (a: (typeof assets)[number]) => number) => round2(assets.reduce((s, a) => s + pick(a), 0));
  return {
    sheet: "Fixed assets",
    title: [h.society, "Fixed assets and depreciation", `Financial year ${h.yearLabel}`],
    columns: [
      { header: "Asset", width: 30 },
      { header: "Rate", width: 8 },
      { header: `As on ${formatDate(h.start)} (₹)`, money: true, width: 15 },
      { header: "Added in the year (₹)", money: true, width: 15 },
      ...(withLess ? [{ header: "Sold or written off (₹)", money: true, width: 15 }] : []),
      { header: "Depreciation (₹)", money: true, width: 15 },
      { header: `As on ${formatDate(h.asOf)} (₹)`, money: true, width: 15 },
    ],
    rows: assets.map((a) => [
      a.name,
      a.rate ? `${a.rate}%` : "",
      orNone(a.opening),
      orNone(a.added),
      ...(withLess ? [orNone(a.less)] : []),
      orNone(a.depreciation),
      a.closing,
    ]),
    footer: [
      [
        "Total",
        "",
        sum((a) => a.opening),
        orNone(sum((a) => a.added)),
        ...(withLess ? [orNone(sum((a) => a.less))] : []),
        orNone(sum((a) => a.depreciation)),
        sum((a) => a.closing),
      ],
    ],
    notes: ["Depreciation is on the written-down value: the rate on last year's value plus what was added in the year."],
  };
}

/** The fixed deposits held on the last day, and whether the books hold the same. */
export function depositsTable(fds: FixedDeposit[], accounts: AccountsResult, h: Heading): ExcelTable | null {
  const held = fdsHeldOn(fds, h.asOf);
  if (!held.length) return null;
  const worth = (f: FixedDeposit) => (f.payout === "cumulative" ? fdValue(f, h.asOf) : round2(Number(f.principal) || 0));
  const cumulative = held.some((f) => f.payout === "cumulative");
  const principal = round2(held.reduce((s, f) => s + (Number(f.principal) || 0), 0));
  const value = round2(held.reduce((s, f) => s + worth(f), 0));
  const inBooks = round2(accounts.balances.get("investments")?.closing || 0);
  const agrees = Math.abs(inBooks - principal) < 1 || Math.abs(inBooks - value) < 1;
  return {
    sheet: "Fixed deposits",
    title: [h.society, "Fixed deposits", `As on ${formatDate(h.asOf)}`],
    columns: [
      { header: "Bank", width: 26 },
      { header: "Receipt no.", width: 14 },
      { header: "From", width: 11 },
      { header: "Matures on", width: 11 },
      { header: "Rate", width: 8 },
      { header: "Amount put in (₹)", money: true, width: 15 },
      ...(cumulative ? [{ header: "With interest added (₹)", money: true, width: 15 }] : []),
    ],
    rows: held.map((f) => [
      f.bank,
      f.number || "",
      formatDate(f.startDate),
      formatDate(f.maturityDate),
      f.rate ? `${f.rate}%` : "",
      round2(Number(f.principal) || 0),
      ...(cumulative ? [worth(f)] : []),
    ]),
    footer: [["Total", "", "", "", "", principal, ...(cumulative ? [value] : [])]],
    notes: [
      agrees
        ? "Agrees with the fixed deposits in the balance sheet."
        : `The balance sheet shows ${inBooks.toFixed(2)} as investments: the register of deposits and the books differ.`,
      ...(cumulative ? ["Interest added is worked out at the deposit's rate, compounded every quarter; the bank's certificate is final."] : []),
    ],
  };
}

/** The Reserve Fund and the other funds: opening, added, used, closing. */
export function fundsTable(accounts: AccountsResult, h: Heading): ExcelTable | null {
  const funds = accounts.funds.filter((f) => [f.opening, f.added, f.used, f.closing].some((n) => Math.abs(n) > 0.004));
  if (!funds.length) return null;
  const sum = (pick: (f: (typeof funds)[number]) => number) => round2(funds.reduce((s, f) => s + pick(f), 0));
  return {
    sheet: "Funds",
    title: [h.society, "Reserve fund and other funds", `Financial year ${h.yearLabel}`],
    columns: [
      { header: "Fund", width: 34 },
      { header: `As on ${formatDate(h.start)} (₹)`, money: true, width: 15 },
      { header: "Added in the year (₹)", money: true, width: 15 },
      { header: "Used in the year (₹)", money: true, width: 15 },
      { header: `As on ${formatDate(h.asOf)} (₹)`, money: true, width: 15 },
    ],
    rows: funds.map((f) => [f.name, orNone(f.opening), orNone(f.added), orNone(f.used), f.closing]),
    footer: [["Total", sum((f) => f.opening), orNone(sum((f) => f.added)), orNone(sum((f) => f.used)), sum((f) => f.closing)]],
  };
}

/** The schedules a year has something to show in. */
export function scheduleTables(
  input: { accounts: AccountsResult; chart: ChartConfig; fds: FixedDeposit[]; rates?: RatesOfYear } & Heading,
): ExcelTable[] {
  const { accounts, chart, fds, rates, ...h } = input;
  return [fundsTable(accounts, h), assetsTable(accounts, chart, h, rates), depositsTable(fds, accounts, h)].filter(
    (t): t is ExcelTable => t !== null,
  );
}

/** Text for the foot of every printed page: nothing that could end a quoted CSS value. */
export const pageFootText = (text: string) => text.replace(/["\\<>{}\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim();
