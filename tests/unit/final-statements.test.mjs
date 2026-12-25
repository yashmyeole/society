// The year-end statements in the auditor's layout (src/lib/finalStatements.ts)
// and the monthly bank and cash books (src/lib/books.ts). Every name and
// amount is made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { accountLedger, buildAccounts, hasBooks, headKey } from "../../src/lib/accounts.ts";
import { bankAccountsOf, bankBalances, bankOpenings } from "../../src/lib/banks.ts";
import { bookOf, entryDetails, monthlyBooks } from "../../src/lib/books.ts";
import { cashBalances } from "../../src/lib/cash.ts";
import { documentXml } from "../../src/lib/docx.ts";
import {
  accountsToPrint,
  buildFinalStatements,
  lastYearFigures,
  lastYearHeads,
  pairedRows,
  shownFigures,
  statementTable,
  tiedLines,
} from "../../src/lib/finalStatements.ts";
import { yearLabelBefore } from "../../src/lib/format.ts";

const day = (s) => {
  const [d, m, y] = s.split("/").map(Number);
  return new Date(y, m - 1, d).getTime();
};
const income = (id, date, amount, incomeType, paymentMethod, more = {}) => ({
  id, date: day(date), amount, transactionType: "income", type: "credit", incomeType, paymentMethod, ...more,
});
const expense = (id, date, amount, expenseType, paymentMethod, more = {}) => ({
  id, date: day(date), amount, transactionType: "expense", type: "debit", expenseType, paymentMethod, ...more,
});
const DUES = "Member Contribution A/C";
const AUDIT = "Audit Fee & A/C Fee";

const CHART = {
  funds: { sf: { name: "Sinking fund" }, rf: { name: "Reserve fund" } },
  custom: {
    land: { name: "Land & building", side: "asset" },
    pump: { name: "Motor pump", side: "asset" },
    cup: { name: "Cupboard", side: "asset" },
    contrib: { name: "Members' contribution to land & building", side: "liability" },
  },
  banks: { main: { name: "First Bank" }, b1: { name: "Second Bank 22", createdAt: 1 }, b2: { name: "Third Bank", createdAt: 2 } },
};
const YEAR = { year: "2025-2026", bankOpeningBalance: 5000, bankOpenings: { b1: 2000, b2: 30000 }, cashOpeningBalance: 1500 };
const DEMANDS = [
  { id: "h1", name: "Maintenance", frequency: "monthly", mode: "same", amount: 0, memberAmounts: {}, dueDate: null, incomeHead: DUES, order: 0 },
];
const ENTRIES = [
  income("i1", "05/04/2025", 25400, DUES, "upi", { memberName: "Asha Demo", receiptNumber: "1" }),
  income("i2", "10/04/2025", 4000, DUES, "cash", { memberName: "Bharat Demo", receiptNumber: "2" }),
  income("i3", "12/06/2025", 20000, DUES, "cheque", { memberName: "Bharat Demo", receiptNumber: "3", bankId: "b1", chequeNumber: "501" }),
  expense("e1", "15/06/2025", 20000, "Repair & Maintenance", "cheque", { reason: "Painting" }),
  expense("e2", "30/06/2025", 18000, "Salary", "cheque", { bankId: "b1" }),
  expense("e3", "01/08/2025", 3000, "Electric Bill", "cash", { reason: "July" }),
  expense("e4", "02/08/2025", 9000, "Electric Bill", "bank", { bankId: "b2" }),
  expense("e5", "20/09/2025", 500, "Printing & Stationary", "cash"),
  expense("e6", "05/10/2025", 6000, AUDIT, "bank"),
  income("i4", "31/03/2026", 800, "Bank Interest", "bank", { bankId: "b2" }),
];
/** Asha owed 400 and has paid all; Bharat had paid 100 ahead and owes 900 now. */
const STATEMENTS = new Map([
  ["a", {
    openingDue: 400, closingDue: 0, dueAsOfToday: 0,
    rows: [
      { kind: "demand", headId: "h1", debit: 25000, credit: 0, upcoming: false },
      { key: "i1", kind: "payment", debit: 0, credit: 25400, upcoming: false },
    ],
  }],
  ["b", {
    openingDue: -100, closingDue: 900, dueAsOfToday: 900,
    rows: [
      { kind: "demand", headId: "h1", debit: 25000, credit: 0, upcoming: false },
      { key: "i2", kind: "payment", debit: 0, credit: 4000, upcoming: false },
      { key: "i3", kind: "payment", debit: 0, credit: 20000, upcoming: false },
    ],
  }],
]);
const OPENING = {
  o1: { account: "shareCapital", amount: 1000 },
  o2: { account: "fund:sf", amount: 40000 },
  o3: { account: "fund:rf", amount: 3000 },
  o4: { account: "custom:land", amount: 500000 },
  o5: { account: "custom:contrib", amount: 500000 },
  o6: { account: "custom:pump", amount: 6000 },
  o7: { account: "custom:cup", amount: 2000 },
  o8: { account: "payables", amount: 5000, head: `exp:${AUDIT}` },
};
const adjust = (narration, debit, credit, amount) => ({
  date: day("31/03/2026"), narration, lines: [{ account: debit, debit: amount, credit: 0 }, { account: credit, debit: 0, credit: amount }],
});
const JOURNALS = {
  j1: adjust("Depreciation on the pump", "exp:Depreciation", "custom:pump", 1800),
  j2: adjust("Depreciation on the cupboard", "exp:Depreciation", "custom:cup", 200),
  j3: adjust("Transfer to Sinking fund", "exp:Transfer to Sinking fund", "fund:sf", 1200),
  j4: adjust("Audit fee payable", `exp:${AUDIT}`, "payables", 5500),
};

function yearOf(more = {}) {
  const input = {
    year: YEAR, transactions: ENTRIES, statements: STATEMENTS, demands: DEMANDS, chart: CHART, opening: OPENING, journals: JOURNALS,
    now: day("23/12/2026"), ...more,
  };
  const start = Number(input.year.year.slice(0, 4));
  const accounts = buildAccounts({
    yearStart: new Date(start, 3, 1).getTime(),
    yearEnd: new Date(start + 1, 3, 1).getTime(),
    now: input.now,
    bankOpening: input.year.bankOpeningBalance || 0,
    bankOpenings: input.year.bankOpenings,
    cashOpening: input.year.cashOpeningBalance || 0,
    transactions: input.transactions,
    statements: input.statements,
    demands: input.demands,
    chart: input.chart,
    opening: input.opening,
    journals: input.journals,
  });
  return { accounts, ...buildFinalStatements({ ...input, accounts }), input: { ...input, accounts } };
}
/** [label, last year, inner, amount], with "·" for a line set in. */
const lines = (side) => side.rows.map((r) => [`${r.indent ? "·" : ""}${r.label}`, r.previous ?? null, r.inner ?? null, r.amount ?? null]);
const amounts = (side) => side.rows.map((r) => [`${r.indent ? "·" : ""}${r.label}`, r.amount ?? null]);
const agrees = (s, message) => {
  assert.equal(s.left.total, s.right.total, `${message || s.name}: both sides`);
  assert.equal(s.left.previousTotal, s.right.previousTotal, `${message || s.name}: last year`);
};

describe("receipt & payment", () => {
  it("lists every account's opening and closing balance and the heads in the usual order", () => {
    const { rp } = yearOf();
    assert.equal(rp.title, "Receipt & Payment A/c 2025-2026");
    assert.deepEqual(amounts(rp.left), [
      ["Opening balance", null],
      ["·Cash in hand", 1500],
      ["·First Bank", 5000],
      ["·Second Bank 22", 2000],
      ["·Third Bank", 30000],
      [DUES, 49400],
      ["Bank Interest", 800],
    ]);
    assert.deepEqual(amounts(rp.right), [
      ["Repair & Maintenance", 20000],
      ["Salary", 18000],
      ["Electric Bill", 12000],
      ["Printing & Stationary", 500],
      [AUDIT, 6000],
      ["Closing balance", null],
      ["·Cash in hand", 2000],
      ["·First Bank", 4400],
      ["·Second Bank 22", 4000],
      ["·Third Bank", 21800],
    ]);
    assert.equal(rp.left.total, 88700);
    agrees(rp);
    assert.equal(rp.previous, undefined, "no column for last year");
    assert.equal(rp.left.rows.find((r) => r.label === DUES).account, "members", "opens the members' ledger");
    assert.equal(rp.right.rows.find((r) => r.label === "Salary").account, "exp:Salary");
  });

  it("shows one account as the bank, and leaves out accounts not used this year", () => {
    const one = yearOf({ chart: { ...CHART, banks: {} }, year: { ...YEAR, bankOpenings: {} }, transactions: ENTRIES.filter((t) => !t.bankId) });
    assert.deepEqual(amounts(one.rp.left).slice(0, 3), [["Opening balance", null], ["·Cash in hand", 1500], ["·Bank", 5000]]);
    agrees(one.rp);
    const unused = yearOf({ chart: { ...CHART, banks: { ...CHART.banks, b3: { name: "Closed Bank", createdAt: 3 } } } });
    assert.ok(!lines(unused.rp.left).some(([label]) => label.includes("Closed Bank")));
  });

  it("keeps both sides equal when a transfer has only one half", () => {
    const s = yearOf({ transactions: [...ENTRIES, expense("c", "01/01/2026", 700, "Contra", "bank")] }).rp;
    assert.deepEqual(amounts(s.right).find(([l]) => l.startsWith("Contra")), ["Contra entries not matched", 700]);
    agrees(s);
  });
});

describe("income & expenditure", () => {
  const typed = lastYearFigures(
    { "Repair & Maintenance": 15000, "Miscellaneous Expenses": 500, Depreciation: 2100, "Transfer to Sinking fund": 1200, "Salary ": 17000, "Water Bill": 0 },
    { Maintenance: 30000, "Bank Interest": 750 },
  );

  it("sets last year's typed figures beside this year's and balances with the excess", () => {
    const { ie } = yearOf({ year: { ...YEAR, lastYearFigures: typed } });
    assert.equal(ie.title, "Income & Expenditure A/c from 01/04/2025 to 31/03/2026");
    assert.deepEqual([ie.previous, ie.current], ["2024-2025", "2025-2026"]);
    const rows = (side) => side.rows.map((r) => [r.label, r.previous ?? null, r.amount ?? null]);
    assert.equal(ie.inner, true, "a column for the members' working");
    assert.deepEqual(rows(ie.left), [
      ["To Repair & Maintenance", 15000, 20000],
      ["To Salary", 17000, 18000],
      ["To Electric Bill", null, 12000],
      ["To Printing & Stationary", null, 500],
      ["To Miscellaneous Expenses", 500, null],
      [`To ${AUDIT}`, null, 6500],
      ["To Depreciation", 2100, 2000],
      ["To Provision", null, null],
      ["To Sinking fund", 1200, 1200],
    ]);
    // Received 49,400, last year's 400 in it: set right for what was owed and paid ahead at both ends.
    assert.deepEqual(lines(ie.right), [
      ["By Maintenance", 30000, null, null],
      ["·Received from members", null, 49000, null],
      ["·Previous year's dues received", null, 400, null],
      ["·Add: Dues on 31/03/2026", null, 900, null],
      ["·Add: Paid in advance last year", null, 100, null],
      ["·Less: Dues on 31/03/2025", null, 400, 50000],
      ["By Bank Interest", 750, null, 800],
      ["By Excess of expenditure over income", 5050, null, 9400],
    ]);
    assert.deepEqual([ie.left.total, ie.left.previousTotal], [60200, 35800]);
    agrees(ie);
    // Nothing recorded this year: no ledger to open.
    assert.equal(ie.left.rows.find((r) => r.label === "To Miscellaneous Expenses").account, undefined);
  });

  it("puts a surplus on the expenditure side, and each year's excess on its own side", () => {
    const { ie } = yearOf({ transactions: ENTRIES.filter((t) => t.id !== "e1"), year: { ...YEAR, lastYearFigures: typed } });
    assert.deepEqual(ie.left.rows.at(-1), { label: "To Excess of income over expenditure", previous: undefined, amount: 10600 });
    assert.deepEqual(ie.right.rows.at(-1), { label: "By Excess of expenditure over income", previous: 5050, amount: undefined });
    agrees(ie);
  });

  it("keeps the column for last year empty when nothing is known, and uses that year's books when they are there", () => {
    const none = yearOf().ie;
    assert.equal(none.previous, "2024-2025");
    assert.equal(none.left.previousTotal, undefined);
    assert.ok(none.left.rows.every((r) => r.previous === undefined));

    const before = yearOf({
      year: { year: "2024-2025", bankOpeningBalance: 9000 }, statements: new Map(), opening: {}, journals: {},
      transactions: [expense("p", "05/05/2024", 700, "Salary", "bank"), income("q", "06/05/2024", 100, "Scrap Sale", "bank")],
    }).accounts;
    const { ie } = yearOf({ previous: { label: "2024-2025", accounts: before } });
    assert.equal(ie.left.rows.find((r) => r.label === "To Salary").previous, 700, "from that year's books");
    assert.deepEqual(ie.right.rows.filter((r) => !r.indent).map((r) => r.label), ["By Maintenance", "By Bank Interest", "By Scrap Sale", "By Excess of expenditure over income"]);
    assert.equal(ie.left.previousTotal, 700);
    agrees(ie);
  });

  it("takes last year's figures as typed from its printed account, even when that year is partly in the app", () => {
    // Only two entries of 2024-25 were put in the app; the printed account says more.
    const before = yearOf({
      year: { year: "2024-2025", bankOpeningBalance: 9000 }, statements: new Map(), opening: {}, journals: {},
      transactions: [expense("p", "05/05/2024", 700, "Salary", "bank"), income("q", "06/05/2024", 100, "Scrap Sale", "bank")],
    }).accounts;
    const previous = { label: "2024-2025", accounts: before };
    const both = yearOf({ year: { ...YEAR, lastYearFigures: typed }, previous });
    assert.equal(both.ie.left.rows.find((r) => r.label === "To Salary").previous, 17000, "as typed, not the 700 entered here");
    assert.ok(!both.ie.right.rows.some((r) => r.label === "By Scrap Sale"), "nothing is mixed in from the books");
    assert.deepEqual(both.ie.left.previousTotal, yearOf({ year: { ...YEAR, lastYearFigures: typed } }).ie.left.previousTotal);
    agrees(both.ie);
    // The heads of that year's books are offered for typing too.
    assert.ok(lastYearHeads(both.input).income.includes("Scrap Sale"));
    // A year that was only created has no books: the typed figures, or nothing.
    const empty = yearOf({ year: { year: "2024-2025" }, statements: new Map(), opening: {}, journals: {}, transactions: [], demands: [] }).accounts;
    assert.equal(hasBooks(empty), false);
    assert.equal(hasBooks(before), true);
    assert.equal(hasBooks(null), false);
    assert.equal(yearOf({ previous: { label: "2024-2025", accounts: empty } }).ie.left.previousTotal, undefined);
  });

  it("offers every income and expense head for last year's figures", () => {
    const heads = lastYearHeads(yearOf({ year: { ...YEAR, lastYearFigures: lastYearFigures({ "Terrace A/c." : 5 }, {}) } }).input);
    assert.deepEqual([heads.income[0], heads.dues], ["Maintenance", "Maintenance"]);
    assert.ok(!heads.income.includes(DUES), "members' dues are not income");
    assert.ok(!heads.income.includes("Shares Fee"), "share capital is not income");
    assert.ok(!heads.expenditure.includes("Fixed Deposit"), "a deposit is not spent");
    assert.ok(heads.expenditure.includes("Terrace A/c."), "a head of its own");
    assert.deepEqual(heads.expenditure.slice(-3), ["Depreciation", "Transfer to Reserve fund", "Transfer to Sinking fund"]);
    const noCharges = lastYearHeads(yearOf({ demands: [], statements: new Map() }).input);
    assert.deepEqual([noCharges.income[0], noCharges.dues], [DUES, DUES], "as printed, when nothing is charged in the app");
    assert.equal(lastYearFigures({ Salary: 0 }, {}), null, "nothing typed, nothing kept");
    assert.ok(Object.keys(lastYearFigures({ "A.G.M. Expenses/2": 5 }, {})).every((k) => !/[.#$/[\]]/.test(k)), "names are safe as database keys");
  });

  it("names the year before in the same style", () => {
    assert.equal(yearLabelBefore("2025-2026"), "2024-2025");
    assert.equal(yearLabelBefore("2025-26"), "2024-25");
    assert.equal(yearLabelBefore("FY 2000 - 01"), "1999 - 00");
  });
});

describe("balance sheet", () => {
  it("shows opening, additions and depreciation, and an accumulated deficit among the assets", () => {
    const { bs } = yearOf();
    assert.equal(bs.title, "Balance Sheet as on 31 March 2026");
    assert.deepEqual([bs.previous, bs.current], ["31/03/2025", "31/03/2026"]);
    assert.deepEqual(lines(bs.left), [
      ["Share capital", null, null, null],
      ["·Issued and paid up", 1000, null, 1000],
      ["Reserve fund", 3000, null, 3000],
      ["Sinking fund", 40000, 40000, null],
      ["·Add: Current year", null, 1200, 41200],
      ["Members' contribution to land & building", 500000, null, 500000],
      ["Outstanding liabilities & provision", null, null, null],
      [`·${AUDIT} payable`, 5000, 5500, null],
      ["·Advances from members", 100, 0, 5500],
    ]);
    assert.deepEqual(lines(bs.right), [
      ["Cash & bank balance", null, null, null],
      ["·Cash in hand", 1500, 2000, null],
      ["·First Bank", 5000, 4400, null],
      ["·Second Bank 22", 2000, 4000, null],
      ["·Third Bank", 30000, 21800, 32200],
      ["Cupboard", 2000, 2000, null],
      ["·Less: Depreciation", null, 200, 1800],
      ["Land & building", 500000, null, 500000],
      ["Motor pump", 6000, 6000, null],
      ["·Less: Depreciation", null, 1800, 4200],
      ["Members' dues", 400, 400, null],
      ["·Less: Received this year", null, 400, null],
      ["·Add: This year's dues", null, 900, 900],
      ["Income & Expenditure A/c", null, null, null],
      ["·As per last balance sheet", 2200, 2200, null],
      ["·Add: Current year deficit", null, 9400, 11600],
    ]);
    assert.deepEqual([bs.left.total, bs.left.previousTotal], [550700, 549100]);
    agrees(bs);
  });

  it("moves the income & expenditure account to the side its balance is on", () => {
    // 11,800 more income: a deficit of 2,200 becomes a surplus of 200.
    const extra = income("x", "01/02/2026", 11800, "Other Income", "bank");
    const up = yearOf({ transactions: [...ENTRIES, extra] }).bs;
    assert.deepEqual(lines(up.left).slice(-3), [
      ["Income & Expenditure A/c", null, null, null],
      ["·Current year surplus", null, 2400, null],
      ["·Less: As per last balance sheet", null, 2200, 200],
    ]);
    assert.deepEqual(lines(up.right).slice(-2), [["Income & Expenditure A/c", null, null, null], ["·As per last balance sheet", 2200, null, null]]);
    agrees(up);

    // An accumulated surplus of 7,800 is used up by a deficit of 9,400.
    const down = yearOf({ year: { ...YEAR, cashOpeningBalance: 11500 } }).bs;
    assert.deepEqual(lines(down.left).slice(-2), [["Income & Expenditure A/c", null, null, null], ["·As per last balance sheet", 7800, null, null]]);
    assert.deepEqual(lines(down.right).slice(-3), [
      ["Income & Expenditure A/c", null, null, null],
      ["·Current year deficit", null, 9400, null],
      ["·Less: As per last balance sheet", null, 7800, 1600],
    ]);
    agrees(down);

    // A surplus on top of a surplus.
    const both = yearOf({ year: { ...YEAR, cashOpeningBalance: 11500 }, transactions: [...ENTRIES, extra] }).bs;
    assert.deepEqual(lines(both.left).slice(-2), [["·As per last balance sheet", 7800, 7800, null], ["·Add: Current year surplus", null, 2400, 10200]]);
    agrees(both);
  });

  it("agrees in the society's first year, with nothing brought forward", () => {
    const { bs, ie, rp } = yearOf({ year: { year: "2025-2026" }, opening: {}, journals: {}, statements: new Map() });
    [bs, ie, rp].forEach((s) => agrees(s, `first year ${s.name}`));
    assert.equal(bs.left.previousTotal, 0);
    assert.ok(lines(bs.left).some(([label]) => label === "·Receipts not linked to a member"));
  });

  it("tells the number of shares only when the share register agrees", () => {
    const members = [
      { register: { shares: 10, shareValue: 500 } },
      { register: { shares: 10, shareValue: 500 } },
      { exitDate: day("01/05/2025"), register: { shares: 10, shareValue: 500 } },
      { register: null },
    ];
    const issued = (more) => yearOf(more).bs.left.rows.slice(0, 3).map((r) => [r.label, r.amount ?? null]);
    assert.deepEqual(issued({ members }), [["Share capital", null], ["Issued and paid up: 20 shares of ₹50 each", 1000], ["Reserve fund", 3000]]);
    assert.deepEqual(issued({ members: members.slice(1) })[1], ["Issued and paid up", 1000], "the register holds less than the books");
    // What the bye-laws allow to be issued stands above it, with no amount.
    const capital = { shares: 500, shareValue: 50 };
    assert.deepEqual(issued({ members, chart: { ...CHART, capital } }), [
      ["Share capital", null],
      ["Authorised: 500 shares of ₹50 each", null],
      ["Issued and paid up: 20 shares of ₹50 each", 1000],
    ]);
    agrees(yearOf({ members, chart: { ...CHART, capital } }).bs);
    const none = yearOf({ chart: { ...CHART, capital }, opening: {}, journals: {} }).bs.left.rows.slice(0, 2);
    assert.deepEqual(none, [{ label: "Share capital", heading: true }, { label: "Authorised: 500 shares of ₹50 each", indent: true }]);
  });

  it("shows the Reserve Fund by what built it, and never as income", () => {
    const fees = [
      income("f1", "02/02/2026", 100, "Entrance Fee", "cash", { memberName: "Asha Demo" }),
      income("f2", "03/02/2026", 25000, "Transfer Fee", "bank", { memberName: "Bharat Demo" }),
    ];
    const opening = { ...OPENING, o9: { account: "reserve:Entrance Fee", amount: 900 } };
    const { bs, ie, rp, accounts } = yearOf({ transactions: [...ENTRIES, ...fees], opening });
    assert.deepEqual(lines(bs.left).slice(2, 7), [
      ["Reserve fund", null, null, null],
      ["·General", 3000, 3000, null],
      ["·Entrance Fee", 900, 900, null],
      ["·Add: Current year", null, 100, null],
      ["·Transfer Fee", null, 25000, 29000],
    ]);
    assert.ok(!ie.right.rows.some((r) => /Entrance|Transfer/.test(r.label)), "not in income & expenditure");
    assert.deepEqual(amounts(rp.left).filter(([label]) => /Entrance|Transfer/.test(label)), [["Transfer Fee", 25000], ["Entrance Fee", 100]], "received all the same");
    assert.equal(bs.left.rows.find((r) => r.label === "Transfer Fee").account, "reserve:Transfer Fee", "opens its ledger");
    assert.equal(accounts.surplus, yearOf({ opening }).accounts.surplus, "the result of the year is the same without them");
    [bs, ie, rp].forEach((s) => agrees(s));

    // Only fees, nothing general: the heading and the head under it.
    const rest = Object.fromEntries(Object.entries(OPENING).filter(([key]) => key !== "o3"));
    const only = yearOf({ transactions: [...ENTRIES, fees[0]], opening: rest, chart: { ...CHART, funds: { sf: CHART.funds.sf } } }).bs;
    assert.deepEqual(lines(only.left).slice(2, 4), [["Reserve fund", null, null, null], ["·Entrance Fee", null, null, 100]]);
    agrees(only);
  });

  it("takes what came in off last year's dues and adds this year's, by the charge they are for", () => {
    const demands = [...DEMANDS, { ...DEMANDS[0], id: "h2", name: "Shed contribution", frequency: "one-time", order: 1 }];
    const charge = (headId, debit) => ({ kind: "demand", headId, debit, credit: 0, upcoming: false });
    const paid = (credit) => ({ kind: "payment", debit: 0, credit, upcoming: false });
    const statements = new Map([
      ["a", { openingDue: 400, closingDue: 0, dueAsOfToday: 0, rows: [charge("h1", 25000), paid(25400)] }],
      ["b", { openingDue: -100, closingDue: 900, dueAsOfToday: 900, rows: [charge("h1", 24000), charge("h2", 1000), paid(24000)] }],
      ["c", { openingDue: 300, closingDue: 800, dueAsOfToday: 800, rows: [charge("h1", 500)] }],
    ]);
    const { bs } = yearOf({ statements, demands });
    const at = bs.right.rows.findIndex((r) => r.label === "Members' dues");
    assert.deepEqual(lines(bs.right).slice(at, at + 4), [
      ["Members' dues", 700, 700, null],
      ["·Less: Received this year", null, 400, null],
      ["·Add: Maintenance, this year", null, 500, null],
      ["·Add: Shed contribution, this year", null, 900, 1700],
    ]);
    agrees(bs);
    // Nothing was owed when the year began: only the charges.
    const fresh = yearOf({ demands, statements: new Map([["b", { ...statements.get("b"), openingDue: 0, closingDue: 1000, dueAsOfToday: 1000 }]]) }).bs;
    const from = fresh.right.rows.findIndex((r) => r.label === "Members' dues");
    assert.deepEqual(lines(fresh.right).slice(from, from + 2), [["Members' dues", null, null, 1000], ["Income & Expenditure A/c", null, null, null]]);
    // One charge only: one line.
    const single = yearOf({ statements: new Map([["b", { openingDue: 0, closingDue: 900, dueAsOfToday: 900, rows: [charge("h1", 900)] }]]) }).bs;
    assert.deepEqual(lines(single.right).find(([label]) => label === "Members' dues"), ["Members' dues", null, null, 900]);
  });

  it("names the rate of the depreciation when it is what was charged", () => {
    const chart = { ...CHART, custom: { ...CHART.custom, pump: { ...CHART.custom.pump, fixed: true, rate: 30 }, cup: { ...CHART.custom.cup, fixed: true, rate: 15 } } };
    const labels = yearOf({ chart }).bs.right.rows.filter((r) => r.label.startsWith("Less: Depreciation")).map((r) => [r.label, r.inner]);
    assert.deepEqual(labels, [["Less: Depreciation", 200], ["Less: Depreciation @ 30%", 1800]], "the cupboard was charged another figure than its rate");
    // Bought in the year: added before the depreciation.
    const bought = { ...JOURNALS, j5: adjust("New pump", "custom:pump", "exp:Repair & Maintenance", 4000), j1: adjust("Depreciation", "exp:Depreciation", "custom:pump", 3000) };
    const { bs, ie } = yearOf({ chart, journals: bought });
    const at = bs.right.rows.findIndex((r) => r.label === "Motor pump");
    assert.deepEqual(lines(bs.right).slice(at, at + 3), [
      ["Motor pump", 6000, 6000, null],
      ["·Add: Current year", null, 4000, null],
      ["·Less: Depreciation @ 30%", null, 3000, 7000],
    ]);
    assert.equal(ie.left.rows.find((r) => r.label === "To Repair & Maintenance").amount, 16000, "what was bought isn't spent");
    assert.equal(ie.left.rows.find((r) => r.label === "To Depreciation").amount, 3200);
    agrees(bs);
  });

  it("lists the fixed deposits when the register comes to what the books hold", () => {
    const fd = (id, principal, more = {}) => ({
      id, bank: "First Bank", number: id, principal, rate: 7, startDate: day("01/07/2025"), maturityDate: day("01/07/2026"), payout: "payout", status: "active", ...more,
    });
    const placed = [expense("d1", "01/07/2025", 20000, "Fixed Deposit", "bank", { bankId: "b2" })];
    const opening = { ...OPENING, o9: { account: "investments", amount: 10000 } };
    const fds = [fd("102", 20000), fd("101", 10000, { startDate: day("01/01/2025") }), fd("099", 5000, { status: "closed", closedOn: day("01/03/2025"), startDate: day("01/01/2024") })];
    const { bs } = yearOf({ transactions: [...ENTRIES, ...placed], opening, fds });
    const name = "Investments (fixed deposits)";
    const printed = (sheet, count) => {
      const at = sheet.right.rows.findIndex((r) => r.label === name);
      return lines(sheet.right).slice(at, at + count);
    };
    // Each by its receipt number and its two dates, last year's amount beside this year's.
    assert.deepEqual(printed(bs, 3), [
      [name, null, null, null],
      ["·Receipt no. 101, 01/01/2025 to 01/07/2026", 10000, 10000, null],
      ["·Receipt no. 102, 01/07/2025 to 01/07/2026", null, 20000, 30000],
    ]);
    agrees(bs);
    // One isn't in the register yet: the rest of the books' figure has a line of its own.
    const some = yearOf({ transactions: [...ENTRIES, ...placed], opening, fds: [fds[0]] }).bs;
    assert.deepEqual(printed(some, 3), [
      [name, 10000, null, null],
      ["·Receipt no. 102, 01/07/2025 to 01/07/2026", null, 20000, null],
      ["·Other deposits and interest added", null, 10000, 30000],
    ]);
    agrees(some);
    // What the books added to a growing one is interest, and is called so.
    const grown = fd("101", 10000, { startDate: day("01/01/2025"), payout: "cumulative" });
    const interest = { j: { date: day("31/03/2026"), lines: [{ account: "investments", debit: 700, credit: 0 }, { account: "inc:F.D. Interest Received", debit: 0, credit: 700 }] } };
    const withInterest = yearOf({ transactions: [...ENTRIES, ...placed], opening, fds: [grown, fds[0]], journals: interest }).bs;
    assert.deepEqual(printed(withInterest, 4).at(-1), ["·Interest added to these deposits", null, 700, 30700]);
    // The register has more than the books: their one figure, with what changed it.
    const more = yearOf({ transactions: [...ENTRIES, ...placed], opening, fds: [...fds, fd("103", 45000)] }).bs;
    assert.deepEqual(printed(more, 2), [
      [name, 10000, 10000, null],
      ["·Add: Current year", null, 20000, 30000],
    ]);
    // None is listed: one figure too.
    assert.deepEqual(printed(yearOf({ opening, fds: [] }).bs, 1), [[name, 10000, null, 10000]]);
  });

  it("adds up, last year too, when the bank's interest differs from the register's by paise", () => {
    const grown = { id: "g", bank: "First Bank", number: "77", principal: 10000, rate: 7, startDate: day("01/04/2024"), maturityDate: day("01/04/2027"), payout: "cumulative", status: "active" };
    // The register works out 10,718.59; the bank's certificate said 10,719.
    const opening = { ...OPENING, o9: { account: "investments", amount: 10719 } };
    const { bs } = yearOf({ opening, fds: [grown], journals: { ...JOURNALS, j9: adjust("Interest", "investments", "inc:F.D. Interest", 770) } });
    const line = bs.right.rows.find((r) => r.label.startsWith("Receipt no. 77"));
    assert.deepEqual([line.previous, line.amount], [10719, 11489]);
    assert.equal(bs.left.previousTotal, bs.right.previousTotal);
    agrees(bs);
    const locked = yearOf({ opening, fds: [grown], chart: { ...CHART, defaults: 3 } }).bs;
    assert.ok(Math.abs(locked.left.previousTotal - locked.right.previousTotal) > 0.004, "locked before: as it was printed");
  });

  it("puts the number of shares beside the closing amount when some were added in the year", () => {
    const members = [{ register: { shares: 10, shareValue: 500 } }, { register: { shares: 10, shareValue: 500 } }, { register: { shares: 10, shareValue: 500 } }];
    const more = { members, transactions: [...ENTRIES, { ...expense("s1", "05/08/2025", 0, "x", "bank"), amount: 500, transactionType: "income", type: "credit", incomeType: "Shares Fee", expenseType: undefined }] };
    const issued = (chart) => lines(yearOf({ ...more, chart }).bs.left).slice(1, 3);
    assert.deepEqual(issued(CHART), [["·Issued and paid up", 1000, 1000, null], ["·Add: Current year (now 30 shares of ₹50 each)", null, 500, 1500]]);
    assert.equal(issued({ ...CHART, defaults: 3 })[0][0], "·Issued and paid up: 30 shares of ₹50 each");
  });

  it("keeps last year's amount of a deposit that ended, and names the bank without a number", () => {
    const deposit = (id, number, principal, from, to, more = {}) => ({
      id, bank: "First Bank", number, principal, rate: 0, startDate: day(from), maturityDate: day(to), payout: "cumulative", status: "active", ...more,
    });
    const transactions = [
      ...ENTRIES,
      { ...expense("d2", "05/08/2025", 0, "x", "bank"), id: "c1", amount: 7700, transactionType: "income", type: "credit", incomeType: "F.D. Closed", expenseType: undefined, memberId: "", bankId: "b2" },
      expense("d3", "06/08/2025", 9400, "Fixed Deposit", "bank", { bankId: "b2" }),
    ];
    const fds = [
      deposit("a", "A-7", 7700, "05/08/2024", "05/08/2025", { status: "closed", closedOn: day("05/08/2025") }),
      deposit("b", "", 9400, "06/08/2025", "06/08/2026"),
    ];
    const { bs } = yearOf({ transactions, opening: { ...OPENING, o9: { account: "investments", amount: 7700 } }, fds });
    const at = bs.right.rows.findIndex((r) => r.label === "Investments (fixed deposits)");
    assert.deepEqual(lines(bs.right).slice(at, at + 3), [
      ["Investments (fixed deposits)", null, null, null],
      ["·Receipt no. A-7, 05/08/2024 to 05/08/2025", 7700, null, null],
      ["·First Bank, 06/08/2025 to 06/08/2026", null, 9400, 9400],
    ]);
    agrees(bs);
  });

  it("names what is outstanding, prepaid and receivable", () => {
    const journals = {
      ...JOURNALS,
      j6: adjust("Insurance for next year", "prepaid", "exp:Insurance", 700),
      j7: adjust("Interest on the deposit up to March", "accruedIncome", "inc:F.D.R. Interest", 450),
      j8: adjust("Electricity bill of March", "exp:Electric Bill", "payables", 1300),
    };
    const { bs } = yearOf({ journals });
    assert.deepEqual(lines(bs.left).slice(-4), [
      ["Outstanding liabilities & provision", null, null, null],
      [`·${AUDIT} payable`, 5000, 5500, null],
      ["·Electric Bill payable", null, 1300, null],
      ["·Advances from members", 100, 0, 6800],
    ]);
    const at = bs.right.rows.findIndex((r) => r.label === "Current assets");
    assert.deepEqual(lines(bs.right).slice(at, at + 3), [
      ["Current assets", null, null, null],
      ["·F.D.R. Interest receivable", null, 450, null],
      ["·Prepaid Insurance", null, 700, 1150],
    ]);
    agrees(bs);
    // A head that says "Received" is still to be received here.
    const received = { ...JOURNALS, j7: adjust("Interest on the deposit up to March", "accruedIncome", "inc:F.D. Interest Received", 450) };
    const named = (more) => yearOf({ journals: received, ...more }).bs.right.rows.find((r) => / receivable$/.test(r.label)).label;
    assert.equal(named(), "F.D. Interest receivable");
  });
});

describe("a year still running", () => {
  it("stops all three statements at today", () => {
    const now = day("01/07/2025");
    const { rp, ie, bs } = yearOf({ now });
    assert.equal(rp.title, "Receipt & Payment A/c 2025-2026 (up to 01/07/2025)");
    assert.equal(ie.title, "Income & Expenditure A/c from 01/04/2025 to 01/07/2025");
    assert.equal(bs.current, "01/07/2025");
    assert.ok(!lines(rp.right).some(([label]) => label === "Electric Bill"), "a later payment is not in yet");
    assert.equal(lines(rp.right).find(([label]) => label === "·First Bank")[3], 10400);
    [rp, ie, bs].forEach((s) => agrees(s));
  });
});

describe("Word and Excel", () => {
  it("have the same columns, lines and totals as the page", () => {
    const { rp, ie, bs } = yearOf();
    const table = statementTable(bs, { name: "Sample Society" });
    assert.deepEqual(table.columns.map((c) => c.header), ["31/03/2025", "Liabilities", "", "31/03/2026", "31/03/2025", "Assets", "", "31/03/2026"]);
    assert.equal(table.rows.length, pairedRows(bs).length);
    assert.deepEqual(table.rows[1], [1000, "   Issued and paid up", null, 1000, 1500, "   Cash in hand", 2000, null]);
    assert.deepEqual(table.rows[2], [3000, "Reserve fund", null, 3000, 5000, "   First Bank", 4400, null]);
    assert.deepEqual(table.signatures.map((x) => x.name), ["Auditor", "Chairman", "Secretary", "Treasurer"], "a place for each signature");
    assert.deepEqual(table.signatures.map((x) => x.above), [[], [], ["For Sample Society"], []]);
    assert.deepEqual(table.footer, [[549100, "Total", null, 550700, 549100, "Total", null, 550700]]);
    assert.deepEqual(statementTable(rp, { name: "S" }).columns.map((c) => c.header), ["Receipt", "Amount (₹)", "Payment", "Amount (₹)"]);
    assert.deepEqual([rp, ie, bs].map((s) => !!statementTable(s, { name: "S" }).landscape), [false, true, true]);
    // In Word: the first upright, the other two sideways.
    const xml = documentXml([rp, ie, bs].map((s) => statementTable(s, { name: "Sample Society" })));
    assert.deepEqual([...xml.matchAll(/<w:pgSz[^>]*>/g)].map((m) => m[0].includes("landscape")), [false, true, true]);
    [ie, rp].forEach((s) => assert.ok(statementTable(s, { name: "S" }).rows.every((r) => r.length === statementTable(s, { name: "S" }).columns.length)));
  });
});

describe("ledgers to print", () => {
  it("has every account with a balance or an entry, in the order of the statements", () => {
    const { accounts } = yearOf();
    const list = accountsToPrint(accounts);
    assert.deepEqual(list.map((a) => a.name), [
      "Maintenance", "Bank Interest",
      "Repair & Maintenance", "Salary", "Electric Bill", "Printing & Stationary", AUDIT, "Depreciation", "Transfer to Sinking fund",
      "Share capital", "Reserve fund", "Sinking fund", "Members' contribution to land & building", "Outstanding expenses and creditors",
      "Cupboard", "Land & building", "Motor pump", "Members (dues and advances)",
      "First Bank", "Second Bank 22", "Third Bank", "Cash in hand",
    ]);
    const idle = yearOf({ year: { year: "2025-2026" }, transactions: [], statements: new Map(), opening: {}, journals: {} }).accounts;
    assert.deepEqual(accountsToPrint(idle), [], "nothing for empty books");
  });
});

describe("monthly bank and cash books", () => {
  const openings = bankOpenings(YEAR);
  const banks = bankAccountsOf(CHART, ENTRIES, openings);
  const months = monthlyBooks({ entries: ENTRIES, banks, openings, cashOpening: 1500, start: day("01/04/2025"), end: day("31/03/2026") });

  it("has all twelve months, each opening with the closing of the one before", () => {
    assert.deepEqual(months.map((m) => m.month), [
      "2025-04", "2025-05", "2025-06", "2025-07", "2025-08", "2025-09", "2025-10", "2025-11", "2025-12", "2026-01", "2026-02", "2026-03",
    ]);
    const books = months.map((m) => [...m.banks.map((b) => b.book), m.cash]);
    books.forEach((list, i) => list.forEach((b, j) => i && assert.equal(b.opening, books[i - 1][j].closing, `month ${i + 1}, book ${j + 1}`)));
    const april = months[0];
    assert.deepEqual([april.cash.opening, april.cash.income, april.cash.expense, april.cash.closing], [1500, 4000, 0, 5500]);
    const june = months[2].banks[1].book;
    assert.deepEqual([june.opening, june.balances, june.closing], [2000, [22000, 4000], 4000]);
    assert.deepEqual(months[1].banks[0].book.entries, [], "a month without entries keeps its balance");
    assert.equal(months[1].banks[0].book.closing, 30400);
  });

  it("closes with the balances of the accounts, and holds every entry once", () => {
    const last = months.at(-1);
    assert.deepEqual(Object.fromEntries(last.banks.map((b) => [b.bank.id, b.book.closing])), bankBalances(ENTRIES, openings));
    assert.equal(last.cash.closing, cashBalances(ENTRIES, { cash: 1500 }).cash);
    const { accounts } = yearOf();
    last.banks.forEach((b) => assert.equal(b.book.closing, accountLedger(accounts, b.bank.id === "main" ? "bank" : `bank:${b.bank.id}`, CHART).closing));
    const ids = months.flatMap((m) => [...m.banks.flatMap((b) => b.book.entries), ...m.cash.entries]).map((t) => t.id);
    assert.deepEqual(ids.sort(), ENTRIES.map((t) => t.id).sort());
  });

  it("keeps an entry dated outside the year, in its own month", () => {
    const stray = expense("s", "20/05/2026", 50, "Conveyance", "cash");
    const more = monthlyBooks({ entries: [...ENTRIES, stray], banks, openings, cashOpening: 1500, start: day("01/04/2025"), end: day("31/03/2026") });
    assert.deepEqual(more.slice(-2).map((m) => m.month), ["2026-03", "2026-05"]);
    assert.equal(more.at(-1).cash.closing, 1950);
  });

  it("takes a returned cheque off again and names the entries", () => {
    const back = income("r", "02/04/2025", 100.1, DUES, "cheque", { type: "debit", memberName: "Asha Demo" });
    const book = bookOf([income("i", "01/04/2025", 100.1, DUES, "cheque"), back], 0.2);
    assert.deepEqual([book.income, book.expense, book.closing, book.balances], [100.1, 100.1, 0.2, [100.3, 0.2]]);
    assert.equal(entryDetails(back), "Asha Demo (receipt reversed)");
  });

  it("names the head of a payment, and of a receipt that isn't a member's contribution", () => {
    assert.equal(entryDetails(ENTRIES[3]), "Repair & Maintenance – Painting", "the head, then what was typed about it");
    assert.equal(entryDetails(ENTRIES[4]), "Salary", "the head alone when nothing was typed");
    assert.equal(entryDetails(expense("x", "01/03/2026", 1, "Salary", "cash", { reason: " Mar 2026 " })), "Salary – Mar 2026");
    assert.equal(entryDetails(expense("x", "01/03/2026", 1, "Salary", "cash", { reason: "Salary of the watchman" })), "Salary of the watchman", "not said twice");
    assert.equal(entryDetails(expense("x", "01/03/2026", 1, "", "cash", { reason: "Tea" })), "Tea");
    assert.equal(entryDetails(ENTRIES[0]), "Asha Demo", "a member's contribution: the name is enough");
    assert.equal(entryDetails(income("x", "01/03/2026", 1, "Advance A/C", "cash", { memberName: "Asha Demo" })), "Asha Demo");
    assert.equal(entryDetails(income("x", "01/03/2026", 1, "Entrance Fee", "cash", { memberName: "Asha Demo" })), "Asha Demo – Entrance Fee");
    assert.equal(entryDetails(income("x", "01/03/2026", 1, "Bank Interest", "bank", { memberName: "Bank Interest" })), "Bank Interest", "the form stores the head as the name");
    assert.equal(entryDetails(income("x", "01/03/2026", 1, "Bank Interest", "bank")), "Bank Interest");
    assert.equal(
      entryDetails(income("x", "01/03/2026", 1, "Transfer Fee", "cheque", { memberName: "Asha Demo", type: "debit" })),
      "Asha Demo – Transfer Fee (receipt reversed)",
    );
  });
});

it("last year's figures are kept under the same keys as the heads", () => {
  assert.deepEqual(lastYearFigures({ Salary: 5 }, { Donation: 6 }), { [headKey("expense", "Salary")]: 5, [headKey("income", "Donation")]: 6 });
});

describe("what a line shows for this year", () => {
  it("leaves this year empty on a line kept for last year's figure, but never where a total stands", () => {
    // Payable last year, paid this year: nothing owed now.
    assert.deepEqual(shownFigures({ label: "Electric Bill payable", previous: 1500, inner: 0 }), { inner: undefined, amount: undefined });
    assert.deepEqual(shownFigures({ label: "Deposit refunded", previous: 5000, amount: 0 }), { inner: undefined, amount: undefined });
    // The last line of a group carries its total: the figures stay, so the rule under the column has one to stand under.
    assert.deepEqual(shownFigures({ label: "Water Bill payable", previous: 900, inner: 0, amount: 8000 }), { inner: 0, amount: 8000 });
    // A line of this year alone, and one with money on it, are shown as they are.
    assert.deepEqual(shownFigures({ label: "New this year", amount: 0 }), { inner: undefined, amount: 0 });
    assert.deepEqual(shownFigures({ label: "Audit fee payable", previous: 7500, inner: 8000 }), { inner: 8000, amount: undefined });
    assert.deepEqual(shownFigures(undefined), {});
  });
});

describe("where a printed statement may turn the page", () => {
  const title = (label) => ({ label, heading: true });
  const line = (label, more = {}) => ({ label, indent: true, inner: 100, ...more });
  // The longest run of lines that must stay on one page (the last line always goes with the one above it).
  const longest = (rows, { next, prev }) => {
    let run = 1;
    let most = 1;
    for (let i = 1; i < rows.length; i++) {
      run = next[i - 1] || prev[i] || i === rows.length - 1 ? run + 1 : 1;
      most = Math.max(most, run);
    }
    return most;
  };

  it("keeps a group's title with its first line and its total with the line above", () => {
    const rows = [
      [title("Reserve fund"), title("Cash & bank balance")],
      [line("General"), line("Cash in hand")],
      [line("Entrance Fee", { amount: 300 }), line("Demo Bank", { amount: 900 })],
      [{ label: "Sinking Fund", heading: true, amount: 500 }, { label: "Deposits", heading: true, amount: 50 }],
      [{ label: "Shed Fund", heading: true, amount: 200 }, undefined],
    ];
    const ties = tiedLines(rows);
    assert.deepEqual(ties.next, [true, false, false, false, false], "only a title without a figure holds the next line");
    assert.deepEqual(ties.prev, [false, false, true, false, false], "the line with the group's total holds on to the one above");
    assert.equal(longest(rows, ties), 3);
  });

  it("leaves the page a place to turn at least every dozen lines, however the two sides' groups overlap", () => {
    // Blocks of two lines on both sides, one line apart: every line would hold the next.
    const rows = Array.from({ length: 60 }, (_, i) =>
      i % 2 ? [title(`Fund ${i}`), line("Less: Depreciation", { amount: 90 })] : [line("Add: Current year", { amount: 90 }), title(`Asset ${i}`)],
    );
    const ties = tiedLines(rows);
    assert.equal(longest(rows, ties), 12);
    // One long group with its total at the foot: the last lines stay with it, not all of them.
    const long = [[title("Fixed deposits"), undefined], ...Array.from({ length: 30 }, (_, i) => [line(`FD no. ${i}`, i === 29 ? { amount: 3000 } : {}), undefined])];
    const one = tiedLines(long);
    assert.equal(one.next[0], true);
    assert.equal(one.prev[30], true);
    assert.ok(longest(long, one) <= 3);
    assert.deepEqual(tiedLines([]), { next: [], prev: [] });
  });
});
