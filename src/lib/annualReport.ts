/**
 * The managing committee's yearly report to the general body, which goes
 * with the accounts (section 75(3) of the Act): the state of the society's
 * affairs, what is to go to the reserve fund, and what the meeting is asked
 * to decide. Written from the books and the society's records in sentences
 * and short tables; the Secretary changes the words in the Word file, and
 * the Chairman signs.
 *
 * A sentence is there only when its figures are, and each figure comes from
 * the function behind the page that shows it. Nobody who owes is named: the
 * report hangs on the notice board.
 */
import { type AccountsResult, type ChartConfig, type FixedDeposit, fdsHeldOn, isOwnReserveFund, isReserveAccount } from "@/lib/accounts";
import { assetRegister, ratesOf } from "@/lib/assets";
import { auditorDetails } from "@/lib/auditor";
import { bankOpenings, bankTotal } from "@/lib/banks";
import { financialYearLabel } from "@/lib/brs";
import { budgetRows } from "@/lib/budget";
import { formatDate } from "@/lib/dateFormat";
import { depositsHeld } from "@/lib/fdInterest";
import { entriesUpTo, lastYearExpenditure, lastYearIncome } from "@/lib/finalStatements";
import { formatMoney, yearLabelBefore } from "@/lib/format";
import { andList, meetingsHeld } from "@/lib/meetingPapers";
import { type MemberStatement, formatMemberLocation, isStatementRelevant, orderMembersByFlat, startOfDay } from "@/lib/memberDues";
import { membersContribution } from "@/lib/membersContribution";
import type { Paper, PaperLine } from "@/lib/paper";
import { admissionOf, isCurrent } from "@/lib/registers";
import { ageAll, buildReceiptsPayments } from "@/lib/reports";
import type { SocietyProfile } from "@/lib/society";
import { REMARK_STATES, type ReportWords, type SocietyRecords, agmOfAccounts, factNumber, factText, societyRecords, yearKey } from "@/lib/societyRecords";
import type { ExcelCell } from "@/lib/tableExcel";
import type { YearData, YearMember, YearTransaction } from "@/lib/useYearData";
import { fundsTable } from "@/lib/yearEndReport";

/** What the committee typed for its report of a year. */
export const reportWords = (chart: ChartConfig | null | undefined, yearLabel: string): ReportWords =>
  societyRecords(chart).report[yearKey(yearLabel)] || { work: "", plans: "", thanks: "", nil: false };

export interface AnnualReportInput {
  society: SocietyProfile;
  year: YearData;
  previousYear: YearData | null;
  /** For its budget. */
  nextYear: YearData | null;
  /** First day of the year, and the moment it ends. */
  start: number;
  end: number;
  now: number;
  accounts: AccountsResult;
  previous: { label: string; accounts: AccountsResult } | null;
  /** The setup of the year's accounts, and what a locked year kept. */
  chart: ChartConfig;
  members: YearMember[];
  statements: Map<string, MemberStatement>;
  previousStatements: Map<string, MemberStatement> | null;
  transactions: YearTransaction[];
  fds: FixedDeposit[];
  records: SocietyRecords;
  words: ReportWords;
}

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;
const some = (n: number) => Math.abs(n) > 0.004;
const sum = (list: Array<{ amount: number }>) => round2(list.reduce((s, l) => s + l.amount, 0));
const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
const counted = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** With its full stop, also after "& Co." */
const sentence = (words: string) => (words.endsWith(".") ? words : `${words}.`);
type Sentences = Array<string | 0 | false | null | undefined>;
const text = (...sentences: Sentences): PaperLine[] => {
  const all = sentences.filter(Boolean);
  return all.length ? [{ kind: "text", text: all.join(" ") }] : [];
};
const inYear = (x: AnnualReportInput, date: number | null | undefined) => !!date && date >= x.start && date <= x.accounts.asOf;
const asOf = (x: AnnualReportInput) => formatDate(x.accounts.asOf);
const nextLabel = (x: AnnualReportInput) => x.nextYear?.year || financialYearLabel(x.end);

// ---- the parts ----------------------------------------------------------------------

function members(x: AnnualReportInput): Sentences {
  const now = x.members.filter((m) => isCurrent(m, x.accounts.asOf)).length;
  if (!now) return [];
  const flats = factNumber(x.records.facts, "flats");
  const sold = [...new Set(x.members.filter((m) => m.previousMemberId && inYear(x, m.joinDate)).map(formatMemberLocation))];
  const joined = x.members.filter((m) => !m.previousMemberId && inYear(x, admissionOf(m))).length;
  return [
    `The society ${flats ? `has ${flats} flats and shops, and ` : ""}had ${counted(now, "member")} on ${asOf(x)}.`,
    sold.length > 0 && `${counted(sold.length, "flat")} changed hands in the year${sold.every(Boolean) ? `: ${andList(sold)}` : ""}.`,
    joined > 0 && `${counted(joined, "new member")} joined.`,
  ];
}

function dues(x: AnnualReportInput): Sentences {
  const { accounts, statements } = x;
  const { closingDues, openingDues, writtenOff } = membersContribution(accounts, statements).figures;
  if (![closingDues, openingDues, writtenOff].some(some)) return [];
  const relevant = orderMembersByFlat(x.members).flatMap((m) => {
    const s = statements.get(m.id);
    return s && isStatementRelevant(s, x.year.year) ? [s] : [];
  });
  const old = ageAll(relevant, x.year.year, accounts.asOf, x.previousStatements).filter((a) => a.overThreeMonths);
  const reminded = Object.values(x.year.reminders || {}).filter((marks) => Object.keys(marks || {}).length).length;
  return [
    some(closingDues)
      ? `Members owed ${formatMoney(closingDues)} on ${asOf(x)}${some(openingDues) ? `, against ${formatMoney(openingDues)} on ${formatDate(x.start)}` : ""}.`
      : `No member owed anything on ${asOf(x)}${some(openingDues) ? `; on ${formatDate(x.start)} members owed ${formatMoney(openingDues)}` : ""}.`,
    old.length > 0 && `Of this, ${formatMoney(old.reduce((s, a) => s + a.older, 0))} from ${counted(old.length, "member")} is older than three months.`,
    reminded > 0 && `The committee sent reminders to ${counted(reminded, "member")}.`,
    some(writtenOff) && `Dues of ${formatMoney(writtenOff)} were written off.`,
  ];
}

/** Last year's total income and expenditure, as printed beside this year's in the accounts. */
function lastTotals({ previous, year }: AnnualReportInput) {
  const [income, expenditure] = [lastYearIncome({ previous, year }), lastYearExpenditure({ previous, year })];
  return income.length || expenditure.length ? { income: sum(income), expenditure: sum(expenditure), expenses: expenditure } : null;
}

const resultOf = (surplus: number) => `${surplus < 0 ? "a deficit" : "a surplus"} of ${formatMoney(Math.abs(surplus))}`;
/** As many expenses as get a line of their own; repairs always do. */
const LARGEST = 5;
const loose = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

function result(x: AnnualReportInput): PaperLine[] {
  const { accounts } = x;
  const last = lastTotals(x);
  const lastSurplus = last && round2(last.income - last.expenditure);
  const largest = [...accounts.expenditure].sort((a, b) => b.amount - a.amount);
  const small = largest.filter((l, i) => i >= LARGEST && !/repair/i.test(l.label));
  // One left over gets its own name instead of "other".
  const others = small.length > 1 ? small : [];
  const named = largest
    .filter((l) => !others.includes(l))
    .map((l) => ({ name: l.label, now: l.amount, then: sum((last?.expenses || []).filter((e) => loose(e.label) === loose(l.label))) }));
  const lastOthers = round2((last?.expenditure || 0) - named.reduce((s, l) => s + l.then, 0));
  const row = (name: string, now: number, then: number | null): ExcelCell[] => [name, now, ...(last ? [then || null] : [])];
  const results = [accounts.surplus, lastSurplus ?? 0];
  const deficits = results.some((r) => r < 0) && results.every((r) => r <= 0);

  return [
    ...text(
      accounts.yearOver
        ? `The year closed with ${resultOf(accounts.surplus)}${lastSurplus === null ? "" : `; the year before closed with ${resultOf(lastSurplus)}`}.`
        : `Up to ${asOf(x)} there is ${resultOf(accounts.surplus)}.`,
    ),
    {
      kind: "table",
      table: {
        sheet: "Income and expenditure",
        title: [],
        columns: [
          { header: "Repairs and the largest expenses", width: 44 },
          { header: accounts.yearOver ? "This year (₹)" : `Up to ${asOf(x)} (₹)`, money: true, width: 20 },
          ...(last ? [{ header: "Last year (₹)", money: true, width: 20 }] : []),
        ],
        rows: [
          ...named.map((l) => row(l.name, l.now, l.then)),
          ...(others.length || some(lastOthers) ? [row("Other expenses", sum(others), lastOthers)] : []),
        ],
        footer: [
          row("Total expenditure", accounts.totalExpenditure, last && last.expenditure),
          row("Total income", accounts.totalIncome, last && last.income),
          deficits
            ? row("Deficit", Math.abs(accounts.surplus), lastSurplus && Math.abs(lastSurplus))
            : row(results.some((r) => r < 0) ? "Surplus, or deficit (–)" : "Surplus", accounts.surplus, lastSurplus),
        ],
      },
    },
  ];
}

function bankAndCash(x: AnnualReportInput): PaperLine[] {
  const rp = buildReceiptsPayments(entriesUpTo(x.accounts, x.transactions), { bank: bankTotal(bankOpenings(x.year)), cash: x.year.cashOpeningBalance });
  // Transfers between bank and cash entered on one side only count as in the account itself.
  const received = round2(rp.totalReceipts + Math.max(rp.contraNet, 0));
  const paid = round2(rp.totalPayments + Math.max(-rp.contraNet, 0));
  if (!some(received) && !some(paid)) return [];
  const total = ({ bank, cash }: { bank: number; cash: number }) => formatMoney(round2(bank + cash));
  return text(
    `The society had ${total(rp.opening)} in the bank and in cash on ${formatDate(x.start)}.`,
    `${formatMoney(received)} was received and ${formatMoney(paid)} was paid ${x.accounts.yearOver ? "in the year" : "since then"}, which left ${total(rp.closing)} on ${asOf(x)}${rp.closing.cash > 0.004 ? `, ${formatMoney(rp.closing.cash)} of it in cash` : ""}.`,
  );
}

function work(x: AnnualReportInput): PaperLine[] {
  const bought = assetRegister(x.accounts, x.chart, ratesOf(x.chart, x.year, x.previousYear || undefined)).filter((a) => a.added > 0.004);
  return [...text(x.words.work.trim()), ...text(bought.length > 0 && `Bought or added to in the year: ${andList(bought.map((a) => `${a.name} (${formatMoney(a.added)})`))}.`)];
}

/** The facts about the building are today's, so an older year's report can't use them. */
const factsApply = ({ now, end }: AnnualReportInput) => financialYearLabel(now) <= financialYearLabel(end);

function insurance(x: AnnualReportInput): PaperLine[] {
  if (!factsApply(x)) return [];
  const { facts } = x.records;
  const [insurer, policy, amount, until] = [factText(facts, "insurer"), factText(facts, "policyNo"), factNumber(facts, "insuredSum"), factNumber(facts, "insuredTill")];
  const done = [
    { key: "structuralOn", what: "the structural audit was done on" },
    { key: "fireOn", what: "the fire system was checked on" },
    { key: "liftOn", what: "the lift was inspected on" },
  ].flatMap(({ key, what }) => (factNumber(facts, key) ? [`${what} ${formatDate(factNumber(facts, key) as number)}`] : []));
  return text(
    (insurer || policy || amount) &&
      sentence(
        `The building ${until && until < x.accounts.asOf ? "was" : "is"} insured${insurer ? ` with ${insurer}` : ""}${policy ? ` (policy no. ${policy})` : ""}${amount ? ` for ${formatMoney(amount)}` : ""}${until ? ` until ${formatDate(until)}` : ""}`,
      ),
    done.length > 0 && `${capital(andList(done))}.`,
  );
}

function meetings(x: AnnualReportInput): PaperLine[] {
  const held = meetingsHeld({ meetings: x.records.meetings, start: x.start, end: x.end, now: x.accounts.asOf });
  const committee = held.filter((m) => m.kind === "committee").length;
  const general = held.filter((m) => m.kind === "agm" || m.kind === "sgm");
  return text(
    committee > 0 && `The committee met ${["", "once", "twice"][committee] || `${committee} times`} in the year.`,
    general.length > 0 &&
      `${general.length === 1 ? "A general meeting was" : "General meetings were"} held on ${andList(
        general.map((m) => `${formatDate(m.date)} (${[m.kind === "agm" ? "annual" : "special", m.present !== null && `${m.present} members present`].filter(Boolean).join(", ")})`),
      )}.`,
  );
}

/** As many open remarks as fit; the reply to the audit has them all. */
const OPEN_REMARKS = 8;
const remarksOf = (x: AnnualReportInput, year: string) => x.records.remarks.filter((r) => r.year === year && r.remark.trim());

function audit(x: AnnualReportInput): PaperLine[] {
  const label = x.year.year;
  const before = yearLabelBefore(label);
  const own = x.records.audits[yearKey(label)];
  const last = x.records.audits[yearKey(before)];
  const auditor = auditorDetails(x.year.auditor);
  const reportOn = own?.reportOn ?? auditor?.date;
  const by = [auditor?.name, auditor?.firm].filter(Boolean).join(", ");
  const grade = own?.grade.trim();
  const [remarks, lastRemarks] = [remarksOf(x, label), remarksOf(x, before)];
  const closed = remarks.filter((r) => r.state === "closed").length;
  const lastClosed = lastRemarks.length > 0 && lastRemarks.every((r) => r.state === "closed");
  const says = [
    grade && `puts the society in class ${grade}`,
    remarks.length > 0 &&
      `has ${counted(remarks.length, "remark")}${closed === remarks.length ? `, ${closed === 1 ? "which is" : "all"} put right` : closed ? `, ${closed} of them put right` : ""}`,
  ].filter((words): words is string => !!words);
  const open = x.records.remarks.filter((r) => r.year <= label && r.state !== "closed" && r.remark.trim());
  const several = new Set(open.map((r) => r.year)).size > 1;
  return [
    ...text(
      by && sentence(reportOn || grade ? `The accounts were audited by ${by}` : `The auditor of the year is ${by}`),
      says.length ? `The audit report${reportOn ? ` of ${formatDate(reportOn)}` : ""} ${andList(says)}.` : reportOn && `The audit report is dated ${formatDate(reportOn)}.`,
      last?.sentOn
        ? `The reply to the audit of FY ${before} (Form O) was sent on ${formatDate(last.sentOn)}${lastClosed ? ", and its remarks are put right" : ""}.`
        : lastClosed && `The remarks of the audit of FY ${before} are put right.`,
    ),
    ...(open.length
      ? [
          {
            kind: "table" as const,
            table: {
              sheet: "Remarks",
              title: [],
              columns: [
                ...(several ? [{ header: "Audit of", width: 12, nowrap: true }] : []),
                { header: "No.", width: 8, nowrap: true },
                { header: several ? "Remarks still to be dealt with" : `Remarks of the audit of FY ${open[0].year} still to be dealt with`, width: 52 },
                { header: "Now", width: 14 },
              ],
              rows: open
                .slice(0, OPEN_REMARKS)
                .map((r): ExcelCell[] => [...(several ? [r.year] : []), [r.part, r.number].filter(Boolean).join("-"), r.remark.trim(), REMARK_STATES[r.state]]),
            },
          },
          ...text(open.length > OPEN_REMARKS && `${open.length - OPEN_REMARKS} more are in the reply to the audit (Form O).`),
        ]
      : []),
  ];
}

function funds(x: AnnualReportInput): PaperLine[] {
  const table = fundsTable(x.accounts, { society: x.society.name, yearLabel: x.year.year, start: x.start, asOf: x.accounts.asOf });
  // Short heads, as on the page of the funds, so that a fund's name has room.
  const heads = ["Fund", "Opening (₹)", "Added (₹)", "Used (₹)", "Closing (₹)"];
  return table ? [{ kind: "table", table: { ...table, title: [], columns: table.columns.map((c, i) => ({ ...c, header: heads[i] })) } }] : [];
}

function deposits(x: AnnualReportInput): PaperLine[] {
  const held = fdsHeldOn(x.fds, x.accounts.asOf);
  if (!held.length) {
    // Taken over in the opening balances, without their receipts.
    const invested = x.accounts.balances.get("investments")?.closing || 0;
    return text(invested > 0.004 && `Fixed deposits and other investments were ${formatMoney(invested)} on ${asOf(x)}.`);
  }
  const banks = andList([...new Set(held.map((f) => f.bank.trim()).filter(Boolean))]);
  const putIn = formatMoney(held.reduce((s, f) => s + (Number(f.principal) || 0), 0));
  const inBooks = x.accounts.balances.get("investments")?.closing || 0;
  const { interest, rest } = depositsHeld(x.fds, { date: x.accounts.asOf, inBooks });
  // As the balance sheet beside it shows them.
  const grown = interest > 0.004 && !rest ? `: ${formatMoney(inBooks)} with the interest added to ${held.length > 1 ? "them" : "it"}` : "";
  return text(`On ${asOf(x)} the society had ${counted(held.length, "fixed deposit")}${banks ? ` with ${banks}` : ""}, ${putIn}${held.length > 1 ? " in all" : ""}${grown}.`);
}

/** What is left of the year's surplus for the meeting to decide on. */
export interface SurplusProposal {
  surplus: number;
  /** Of earlier years: + surplus carried forward, − a deficit, which comes off first. */
  earlier: number;
  /** The least for the reserve fund, one fourth, in whole rupees. */
  share: number;
  /** Set aside for the reserve fund in the year's accounts already. */
  taken: number;
  /** To be carried forward. */
  rest: number;
}

export function surplusProposal({ accounts, chart, end }: Pick<AnnualReportInput, "accounts" | "chart" | "end">): SurplusProposal {
  const isReserve = (account: string) => isReserveAccount(account) || (account.startsWith("fund:") && isOwnReserveFund(chart.funds?.[account.slice(5)]));
  /** As an expense, before the surplus was struck. */
  let charged = 0;
  /** Out of the surplus, on the last day; an earlier day's entry divides the surplus of the year before. */
  let appropriated = 0;
  accounts.postings.forEach((p) => {
    const credited = -p.lines.reduce((s, l) => (isReserve(l.account) ? s + l.amount : s), 0);
    const from = (test: (account: string) => boolean) => p.lines.some((l) => l.amount > 0 && test(l.account));
    if (credited <= 0.004) return;
    if (from((account) => account.startsWith("exp:"))) charged += credited;
    else if (p.date >= startOfDay(end - 1) && from((account) => account === "generalFund")) appropriated += credited;
  });
  const moved = accounts.balances.get("generalFund")?.closing || 0;
  const earlier = round2(accounts.openingGeneralFund - (moved - appropriated));
  const base = Math.max(round2(accounts.surplus + charged + Math.min(earlier, 0)), 0);
  const taken = round2(charged + appropriated);
  const share = Math.ceil(round2(base / 4));
  return { surplus: accounts.surplus, earlier, share, taken, rest: round2(base - Math.max(share, taken)) };
}

function surplusProposed(x: AnnualReportInput): PaperLine[] {
  const { accounts } = x;
  if (!accounts.yearOver || !some(accounts.surplus)) return [];
  const { surplus, earlier, share, taken, rest } = surplusProposal(x);
  if (surplus < 0)
    return text(
      earlier + surplus >= 0
        ? `The committee proposes to meet the deficit of ${formatMoney(-surplus)} from the surplus of earlier years, ${formatMoney(earlier)}.`
        : `The committee proposes to carry the deficit of ${formatMoney(-surplus)} forward.`,
    );
  const loss = Math.max(-earlier, 0);
  if (!share) return text(`The surplus of ${formatMoney(surplus)} goes against the deficit of ${formatMoney(loss)} from earlier years, so nothing is left to divide.`);
  const onward = rest > 0.004 ? `, and to carry the rest, ${formatMoney(rest)}, forward` : "";
  return text(
    loss > 0 && `${formatMoney(loss)} of the surplus of ${formatMoney(surplus)} makes good the deficit of earlier years.`,
    taken > 0 && `The accounts take ${formatMoney(taken)} to the reserve fund already.`,
    taken >= share
      ? `At least one fourth, ${formatMoney(share)}, has to go there (section 66). The committee proposes to confirm this${onward}.`
      : taken > 0
        ? `The committee proposes to add ${formatMoney(round2(share - taken))}, so that at least one fourth goes there (section 66)${onward}.`
        : `The committee proposes to take ${formatMoney(share)} to the reserve fund, where at least one fourth has to go (section 66)${onward}.`,
  );
}

function statementsOfTheAct({ words }: AnnualReportInput): PaperLine[] {
  return words.nil
    ? text(
        "There are no loans to committee members, their families or firms.",
        "No dividend, bonus or honorarium is proposed.",
        "The society's work did not change in the year.",
      )
    : [
        {
          kind: "facts",
          rows: [
            ["Loans to committee members, their families or firms", ""],
            ["Dividend, bonus or honorarium proposed", ""],
            ["Change in the society's work in the year", ""],
          ],
        },
      ];
}

/** Income and expenditure of next year's budget; null while none is entered. */
function nextBudget({ nextYear, chart }: AnnualReportInput) {
  const rows = nextYear?.budget?.lines ? budgetRows({ budget: nextYear.budget, actual: null, chart }) : [];
  const total = (type: "income" | "expense") => round2(rows.filter((r) => r.type === type).reduce((s, r) => s + (r.budget || 0), 0));
  const [income, expenditure] = [total("income"), total("expense")];
  return some(income) || some(expenditure) ? { income, expenditure, surplus: round2(income - expenditure) } : null;
}

function budget(x: AnnualReportInput): PaperLine[] {
  const next = nextBudget(x);
  return next
    ? text(
        `The budget has an income of ${formatMoney(next.income)} and an expenditure of ${formatMoney(next.expenditure)}${some(next.surplus) ? `, ${resultOf(next.surplus)}` : ""}.`,
      )
    : [];
}

function requests(x: AnnualReportInput): PaperLine[] {
  const { yearOver, surplus } = x.accounts;
  if (!yearOver) return [];
  const next = nextBudget(x);
  const items = [
    `accept this report and the accounts for FY ${x.year.year}`,
    `consider the audit report${remarksOf(x, x.year.year).length ? " and what was done on its remarks" : ""}`,
    some(surplus) && (surplus > 0 ? "decide the use of the surplus" : "decide how the deficit is met"),
    next && `pass the budget for FY ${nextLabel(x)}${next.surplus < -0.004 ? " and decide how its deficit is met" : ""}`,
    `appoint the auditor for FY ${nextLabel(x)} and fix the fee`,
  ].filter((item): item is string => !!item);
  return [{ kind: "list", numbered: true, items }];
}

/** The sections: parts that belong together share a heading, which names those that have something to say. */
function sections(x: AnnualReportInput): Array<Array<[names: string[], lines: PaperLine[]]>> {
  const [who, owed] = [members(x), dues(x)];
  return [
    [[[who.length ? "members" : "", owed.length ? "dues" : ""].filter(Boolean), text(...who, ...owed)]],
    [
      [["income", "expenditure"], result(x)],
      [["bank balance"], bankAndCash(x)],
    ],
    [
      [["work done"], work(x)],
      [["insurance", "safety"], insurance(x)],
    ],
    [
      [["meetings"], meetings(x)],
      [["audit"], audit(x)],
    ],
    [
      [["funds"], funds(x)],
      [["fixed deposits"], deposits(x)],
    ],
    [
      [[x.accounts.surplus < 0 ? "deficit of the year" : "use of the surplus"], surplusProposed(x)],
      [["loans", "dividend"], statementsOfTheAct(x)],
    ],
    [
      [["plans"], text(x.words.plans.trim())],
      [[`budget for FY ${nextLabel(x)}`], budget(x)],
    ],
    [[["the meeting is asked to"], requests(x)]],
  ];
}

export function annualReport(x: AnnualReportInput): Paper {
  const { yearOver } = x.accounts;
  const label = x.year.year;
  const agm = agmOfAccounts(x.records.meetings, x.end);
  const said = sections(x)
    .map((parts) => parts.filter(([, lines]) => lines.length))
    .filter((parts) => parts.length);
  return {
    society: x.society,
    title: "Committee's report",
    subtitle: yearOver ? `For the year ended ${asOf(x)}` : `FY ${label}, up to ${asOf(x)}`,
    lines: [
      ...text(
        yearOver
          ? `To the annual general meeting${agm ? ` on ${formatDate(agm.date)}` : ""}, with the accounts of FY ${label}`
          : `FY ${label} is not over yet: the figures below are those of the books up to ${asOf(x)}.`,
      ),
      ...said.flatMap((parts, i): PaperLine[] => [
        { kind: "heading", text: `${i + 1}. ${capital(andList(parts.flatMap(([names]) => names)))}` },
        ...parts.flatMap(([, lines]) => lines),
      ]),
      ...text(x.words.thanks.trim()),
      {
        kind: "sign",
        places: [
          { above: [], name: "Chairman", below: ["for the managing committee"] },
          { above: [], name: "Secretary", below: ["Date:"] },
        ],
      },
    ],
  };
}

/** What the report leaves out because it isn't entered: `path` is the page of the year (or of the next one) where it is. */
export function reportGaps(x: AnnualReportInput): Array<{ text: string; path: string; nextYear?: boolean }> {
  const { yearOver, asOf: now } = x.accounts;
  const { facts, meetings: all } = x.records;
  return [
    yearOver && !x.records.audits[yearKey(x.year.year)]?.grade && { text: `the class${remarksOf(x, x.year.year).length ? "" : " and the remarks"} of the audit`, path: "/audit?tab=remarks" },
    !meetingsHeld({ meetings: all, start: x.start, end: x.end, now }).length && { text: "the meetings of the year", path: "/meetings" },
    factsApply(x) && !factText(facts, "insurer") && !factText(facts, "policyNo") && { text: "the insurance of the building", path: "/audit?tab=questions" },
    yearOver && !nextBudget(x) && { text: `the budget for FY ${nextLabel(x)}`, path: "/budget", nextYear: true },
  ].filter((gap): gap is { text: string; path: string; nextYear?: boolean } => !!gap);
}
