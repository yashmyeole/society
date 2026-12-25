// The society's own expense names in "Add expense" (src/lib/expenseNames.ts),
// and the line a payment under one of them gets. Every name and amount is made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { accountLedger, buildAccounts, headKey, unpaidOfLastYear } from "../../src/lib/accounts.ts";
import { accountsOfRecords, ownExpenseNames, unpaidElsewhere } from "../../src/lib/expenseNames.ts";
import { buildFinalStatements, lastYearExpenditure, statementTable } from "../../src/lib/finalStatements.ts";
import { expenseTypeOptions } from "../../src/lib/transactionHeads.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const figures = (lines) => Object.fromEntries(Object.entries(lines).map(([name, amount]) => [headKey("expense", name), amount]));
let n = 0;
const pay = (expenseType, amount, date = at(10, 6, 2020), more = {}) => ({ id: `t${++n}`, date, amount, expenseType, transactionType: "expense", type: "debit", paymentMethod: "bank", ...more });
const books = ({ transactions = [], typed = {}, opening = {}, chart = {}, previous = null } = {}) => {
  const year = { year: "2020-2021", bankOpeningBalance: 9000, openingBalances: opening, lastYearFigures: figures(typed) };
  const accounts = buildAccounts({ yearStart: at(1, 4, 2020), yearEnd: at(1, 4, 2021), now: at(1, 5, 2026), bankOpening: 9000, cashOpening: 0, transactions, statements: new Map(), demands: [], chart, opening, journals: {} });
  const statements = buildFinalStatements({ accounts, previous, year, transactions, statements: new Map(), demands: [], chart });
  for (const s of Object.values(statements)) assert.equal(s.left.total, s.right.total, `${s.name} agrees`);
  return { year, accounts, statements };
};
const names = (typed, used = [], chart = {}) => ownExpenseNames({ chart, lastYear: lastYearExpenditure({ year: { year: "2020-2021", lastYearFigures: figures(typed) }, previous: null }), used });

describe("the names offered beside the usual heads", () => {
  it("are last year's own, by name, and not the usual ones in other capitals", () => {
    assert.deepEqual(names({ "Travelling exp": 90, "Repair & Maintenance": 900, "repair &  maintenance": 10, "Festival exp": 40 }), ["Festival exp", "Travelling exp"]);
    assert.deepEqual(names({}), []);
  });

  it("leave out provisions, depreciation and the surplus", () => {
    assert.deepEqual(names({ "Provision Audit Fee": 10, "Prov. for lift bill": 5, "Transfer to Sinking fund": 20, Depreciation: 30, "Depreciation on pump": 3, "Excess of income over expenditure": 7, "Festival exp": 40 }), ["Festival exp"]);
  });

  it("have a name whose payments the society books somewhere else after the year's expenses, also when nothing was paid yet", () => {
    const chart = { funds: { f: { name: "Festival fund" } }, heads: { [headKey("expense", "Festival exp")]: "fund:f", [headKey("expense", "Electric Bill")]: "fund:f", [headKey("income", "Hall rent")]: "fund:f" } };
    assert.deepEqual(names({ "Festival exp": 40, "Travelling exp": 90 }, [], chart), ["Travelling exp", "Festival exp"]);
    assert.deepEqual(names({}, ["festival exp"], chart), ["Festival exp"], "once");
  });

  it("have this year's own names besides, each once", () => {
    assert.deepEqual(names({ "Festival exp": 40 }, ["festival exp", "Salary", "", "Lift painting bill", "Lift painting bill"]), ["Festival exp", "Lift painting bill"]);
    const all = [...names({ "Festival exp": 40, salary: 3 }), ...expenseTypeOptions.map((o) => o.value)].map((x) => x.toLowerCase());
    assert.equal(new Set(all).size, all.length, "nothing twice in the list");
  });

  it("come from last year's own books when nothing was typed", () => {
    const records = {
      chart: {},
      year: { id: "a", year: "2019-2020", bankOpeningBalance: 5000 },
      members: [],
      transactions: [pay("Festival exp", 40, at(5, 9, 2019)), pay("Salary", 300, at(5, 9, 2019))],
      legacyOpening: {},
    };
    const accounts = accountsOfRecords(records, at(1, 5, 2026));
    const previous = { label: "2019-2020", accounts };
    const lastYear = lastYearExpenditure({ year: { year: "2020-2021" }, previous });
    assert.deepEqual(ownExpenseNames({ chart: {}, lastYear, used: [] }), ["Festival exp"]);
    const { statements } = books({ previous, transactions: [pay("Festival exp", 55)] });
    assert.deepEqual(statements.ie.left.rows.filter((r) => /Festival/.test(r.label)).map((r) => [r.label, r.previous, r.amount]), [["To Festival exp", 40, 55]]);
    assert.equal(accountsOfRecords({ ...records, year: { id: "a", year: "Old books" } }), null);
  });
});

describe("a payment under one of them", () => {
  const typed = { "Travelling exp": 90, "Festival exp": 40, "Repair & Maintenance": 900 };

  it("prints beside last year's figure, and in the other reports by its name", () => {
    const { accounts, statements } = books({ typed, transactions: [pay("Travelling exp", 75), pay("Travelling exp", 25), pay("Repair & Maintenance", 500)] });
    const row = (label) => statements.ie.left.rows.filter((r) => r.label === label).map((r) => [r.previous, r.amount]);
    assert.deepEqual(row("To Travelling exp"), [[90, 100]]);
    assert.deepEqual(row("To Festival exp"), [[40, undefined]]);
    assert.deepEqual(statements.rp.right.rows.filter((r) => r.label === "Travelling exp").map((r) => r.amount), [100]);
    assert.equal(accountLedger(accounts, "exp:Travelling exp").closing, 100);
    // The table behind the Excel and Word files.
    const cells = JSON.stringify(statementTable(statements.ie, { name: "Sample Society" }));
    assert.match(cells, /To Travelling exp/);
  });

  it("is one line with last year's when only the capitals differ", () => {
    const { statements } = books({ typed: { "repair & maintenance": 900, "REPAIR &  MAINTENANCE": 50, "Festival exp": 40 }, transactions: [pay("Repair & Maintenance", 500)] });
    assert.deepEqual(statements.ie.left.rows.filter((r) => /repair/i.test(r.label)).map((r) => [r.label, r.previous, r.amount]), [["To Repair & Maintenance", 950, 500]]);
    assert.equal(statements.ie.left.previousTotal, 990, "last year's total stays");
  });
});

describe("an amount last year left unpaid under the usual head", () => {
  const opening = { a: { account: "payables", amount: 610, head: "exp:Audit Fee & A/C Fee" }, l: { account: "payables", amount: 30, head: "exp:Lift painting bill" } };
  const owed = (transactions = []) => unpaidOfLastYear({ chart: {}, opening, journals: {}, transactions }).items;

  it("is pointed to, so that its payment doesn't count as an expense again", () => {
    assert.deepEqual(unpaidElsewhere("Audit fee", owed(), {}), { head: "Audit Fee & A/C Fee", left: 610 });
    assert.equal(unpaidElsewhere("Audit fee", owed([pay("Audit Fee & A/C Fee", 610)]), {}), null, "paid by now");
    ["Audit Fee & A/C Fee", "Travelling exp", "Lift painting bill", "Salary", ""].forEach((name) => assert.equal(unpaidElsewhere(name, owed(), {}), null, name));
  });
});
