// The year-end statements in the auditor's layout (src/lib/finalStatements.ts)
// and the monthly bank and cash books (src/lib/books.ts). Every name and
// amount is made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { accountLedger, buildAccounts, headKey } from "../../src/lib/accounts.ts";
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
  statementTable,
  yearLabelBefore,
} from "../../src/lib/finalStatements.ts";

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
  ["a", { openingDue: 400, closingDue: 0, dueAsOfToday: 0, rows: [{ kind: "demand", headId: "h1", debit: 25000, credit: 0, upcoming: false }] }],
  ["b", { openingDue: -100, closingDue: 900, dueAsOfToday: 900, rows: [{ kind: "demand", headId: "h1", debit: 25000, credit: 0, upcoming: false }] }],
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
    assert.deepEqual(rows(ie.right), [
      ["By Maintenance", 30000, 50000],
      ["By Bank Interest", 750, 800],
      ["By Excess of expenditure over income", 5050, 9400],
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
      transactions: [expense("p", "05/05/2024", 700, "Salary", "bank"), income("q", "06/05/2024", 100, "Donation", "bank")],
    }).accounts;
    const { ie } = yearOf({ year: { ...YEAR, lastYearFigures: typed }, previous: { label: "2024-2025", accounts: before } });
    assert.equal(ie.left.rows.find((r) => r.label === "To Salary").previous, 700, "from the books, not as typed");
    assert.deepEqual(ie.right.rows.map((r) => r.label), ["By Maintenance", "By Bank Interest", "By Donation", "By Excess of expenditure over income"]);
    assert.equal(ie.left.previousTotal, 700);
    agrees(ie);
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
      ["Share capital", 1000, null, 1000],
      ["Reserve fund", 3000, null, 3000],
      ["Sinking fund", 40000, 40000, null],
      ["·Add: Current year", null, 1200, 41200],
      ["Members' contribution to land & building", 500000, null, 500000],
      ["Current liabilities & provision", null, null, null],
      ["·Outstanding expenses and creditors", 5000, 5500, null],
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
      ["Current assets", null, null, null],
      ["·Members' dues", 400, null, 900],
      ["Income & Expenditure A/c", null, null, null],
      ["·As per last balance sheet", 2200, 2200, null],
      ["·Add: Current year deficit", null, 9400, 11600],
    ]);
    assert.deepEqual([bs.left.total, bs.left.previousTotal], [550700, 549100]);
    agrees(bs);
  });

  it("moves the income & expenditure account to the side its balance is on", () => {
    // 11,800 more income: a deficit of 2,200 becomes a surplus of 200.
    const extra = income("x", "01/02/2026", 11800, "Donation", "bank");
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
    assert.deepEqual(yearOf({ members }).bs.left.rows[1], { label: "20 shares of ₹50 each", indent: true });
    assert.equal(yearOf({ members: members.slice(1) }).bs.left.rows[1].label, "Reserve fund");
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
    const table = statementTable(bs, "Sample Society");
    assert.deepEqual(table.columns.map((c) => c.header), ["31/03/2025", "Liabilities", "", "31/03/2026", "31/03/2025", "Assets", "", "31/03/2026"]);
    assert.equal(table.rows.length, pairedRows(bs).length);
    assert.deepEqual(table.rows[1], [3000, "Reserve fund", null, 3000, 1500, "   Cash in hand", 2000, null]);
    assert.deepEqual(table.footer, [[549100, "Total", null, 550700, 549100, "Total", null, 550700]]);
    assert.deepEqual(statementTable(rp, "S").columns.map((c) => c.header), ["Receipt", "Amount (₹)", "Payment", "Amount (₹)"]);
    assert.deepEqual([rp, ie, bs].map((s) => !!statementTable(s, "S").landscape), [false, true, true]);
    // In Word: the first upright, the other two sideways.
    const xml = documentXml([rp, ie, bs].map((s) => statementTable(s, "Sample Society")));
    assert.deepEqual([...xml.matchAll(/<w:pgSz[^>]*>/g)].map((m) => m[0].includes("landscape")), [false, true, true]);
    [ie, rp].forEach((s) => assert.ok(statementTable(s, "S").rows.every((r) => r.length === statementTable(s, "S").columns.length)));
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
    assert.equal(entryDetails(ENTRIES[3]), "Painting");
    assert.equal(entryDetails(ENTRIES[4]), "Salary", "the head when no reason is given");
  });
});

it("last year's figures are kept under the same keys as the heads", () => {
  assert.deepEqual(lastYearFigures({ Salary: 5 }, { Donation: 6 }), { [headKey("expense", "Salary")]: 5, [headKey("income", "Donation")]: 6 });
});
