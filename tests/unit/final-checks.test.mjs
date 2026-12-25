// What the final accounts warn about, interest of a deposit counted in two
// years, and money taken straight out of the surplus (src/lib/accounts.ts,
// src/lib/finalStatements.ts). All names and amounts are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { accountChoices, buildAccounts, chartSnapshot, headKey } from "../../src/lib/accounts.ts";
import { buildFinalStatements } from "../../src/lib/finalStatements.ts";
import { sharesHeld } from "../../src/lib/registers.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const HEAD = "Member Contribution A/C";
const maintenance = { id: "h1", name: "Maintenance", frequency: "monthly", mode: "same", amount: 100, memberAmounts: {}, dueDate: null, incomeHead: HEAD, order: 0 };
const receipt = (id, incomeType, amount, more = {}) => ({
  id, date: at(10, 5, 2021), amount, transactionType: "income", type: "credit", incomeType, paymentMethod: "bank", memberName: "Asha Demo", receiptNumber: id, ...more,
});
const payment = (id, expenseType, amount, more = {}) => ({
  id, date: at(12, 5, 2021), amount, transactionType: "expense", type: "debit", expenseType, paymentMethod: "bank", ...more,
});
const statement = (rows = [], openingDue = 0, closingDue = 0) => ({ member: { id: "m1", name: "Asha Demo" }, openingDue, rows, closingDue, dueAsOfToday: closingDue, charges: [] });
const year = (more = {}) => ({
  yearStart: at(1, 4, 2021),
  yearEnd: at(1, 4, 2022),
  now: at(1, 6, 2023),
  bankOpening: 0,
  cashOpening: 0,
  transactions: [],
  statements: new Map(),
  demands: [maintenance],
  chart: {},
  opening: {},
  journals: {},
  ...more,
});
const texts = (r) => r.checks.map((c) => c.text);
const line = (list, label) => list.find((l) => l.label === label)?.amount;

describe("members paid, but nothing was charged to them", () => {
  const rows = [{ kind: "payment", debit: 0, credit: 2450, upcoming: false, transaction: { id: "t1" } }];
  const paid = year({ demands: [], transactions: [receipt("t1", HEAD, 2450)], statements: new Map([["m1", statement(rows, 0, -2450)]]) });
  it("says that none of it is income yet, and where the charges are entered", () => {
    const r = buildAccounts(paid);
    const check = r.checks.find((c) => c.text.includes("nothing is charged"));
    assert.match(check.text, /₹2,450\.00/);
    assert.equal(check.tone, "warning");
    assert.equal(check.page, "demands");
  });
  it("says nothing when they paid what they owed from last year", () => {
    const r = buildAccounts({ ...paid, statements: new Map([["m1", statement(rows, 2450, 0)]]) });
    assert.ok(!texts(r).some((t) => t.includes("nothing is charged")));
  });
});

describe("interest of a deposit that last year's accounts have already", () => {
  const due = { i1: { account: "accruedIncome", amount: 210, head: "inc:F.D.R. Interest" } };
  it("comes off the head it is received under, whichever that is", () => {
    const r = buildAccounts(year({ opening: due, transactions: [receipt("t1", "F.D. Interest Received", 362)] }));
    assert.equal(line(r.income, "F.D. Interest Received"), 152);
    assert.equal(line(r.income, "F.D.R. Interest"), undefined);
    assert.ok(!texts(r).some((t) => t.includes("comes to")), "nothing to put right");
    assert.equal(r.balances.get("accruedIncome").closing, 0);
  });
  it("comes off the interest that stayed in the deposit when it was renewed", () => {
    const renewal = { date: at(1, 10, 2021), narration: "", preset: "fd-renewal", lines: [{ account: "investments", debit: 862, credit: 0 }, { account: "inc:F.D. Interest on Renewal", debit: 0, credit: 862 }] };
    const r = buildAccounts(year({ opening: due, journals: { renewal } }));
    assert.equal(line(r.income, "F.D. Interest on Renewal"), 652);
    assert.equal(line(r.income, "F.D.R. Interest"), undefined);
    assert.ok(!texts(r).some((t) => t.includes("comes to")), "nothing to enter again");
    const locked = buildAccounts(year({ chart: { defaults: 3 }, opening: due, journals: { renewal } }));
    assert.equal(line(locked.income, "F.D.R. Interest"), -210);
  });
  it("comes off its own head first", () => {
    const r = buildAccounts(year({ opening: due, transactions: [receipt("t1", "F.D.R. Interest", 100), receipt("t2", "F.D. Interest Received", 300)] }));
    assert.equal(line(r.income, "F.D.R. Interest"), undefined);
    assert.equal(line(r.income, "F.D. Interest Received"), 190);
  });
  it("still shows when less than that came in, and says under which head to enter it", () => {
    const r = buildAccounts(year({ opening: due, transactions: [receipt("t1", "F.D. Interest Received", 65)] }));
    assert.equal(line(r.income, "F.D.R. Interest"), -145);
    assert.ok(texts(r).some((t) => t.includes("Enter the receipt under “F.D. Interest Received”")));
  });
  it("follows the interest into a fund it is kept in", () => {
    const chart = { funds: { sf: { name: "Sinking Fund", kind: "sinking" } }, heads: { [headKey("income", "F.D. Interest Received")]: "fund:sf" } };
    const r = buildAccounts(year({ chart, opening: due, transactions: [receipt("t1", "F.D. Interest Received", 362)] }));
    assert.equal(r.balances.get("fund:sf").closing, -152);
    assert.equal(r.totalIncome, 0);
  });
  it("prints in a locked year as it was audited", () => {
    const r = buildAccounts(year({ chart: { defaults: 3 }, opening: due, transactions: [receipt("t1", "F.D. Interest Received", 362)] }));
    assert.equal(line(r.income, "F.D.R. Interest"), -210);
    assert.equal(line(r.income, "F.D. Interest Received"), 362);
    assert.ok(chartSnapshot({}).defaults > 3);
  });
});

describe("amounts of last year that belong to no head", () => {
  it("are asked about: they would count again", () => {
    const opening = { a: { account: "accruedIncome", amount: 210 }, b: { account: "prepaid", amount: 360 }, c: { account: "incomeInAdvance", amount: 50 } };
    const [check, more] = buildAccounts(year({ opening })).checks.filter((c) => c.page === "last-year" && /isn't for/.test(c.text));
    assert.match(check.text, /₹210\.00 of interest and income accrued/);
    assert.match(check.text, /₹360\.00 of prepaid expenses/);
    assert.match(check.text, /₹50\.00 of income received in advance/);
    assert.equal(more, undefined, "one notice for all three");
  });
  it("aren't once an adjustment took them off", () => {
    const journals = { j: { date: at(31, 3, 2022), narration: "Received", lines: [{ account: "inc:Bank Interest", debit: 210, credit: 0 }, { account: "accruedIncome", debit: 0, credit: 210 }] } };
    const r = buildAccounts(year({ opening: { a: { account: "accruedIncome", amount: 210 } }, journals }));
    assert.ok(!texts(r).some((t) => /isn't for/.test(t)));
  });
});

describe("less than nothing", () => {
  it("a fund that paid more than it holds", () => {
    const chart = { funds: { shed: { name: "Shed Fund" } }, heads: { [headKey("expense", "Shed Repair")]: "fund:shed" } };
    const r = buildAccounts(year({ chart, opening: { a: { account: "fund:shed", amount: 210 } }, transactions: [payment("t1", "Shed Repair", 310)] }));
    const check = r.checks.find((c) => c.text.includes("Shed Fund"));
    assert.match(check.text, /₹100\.00 more was taken out of “Shed Fund” than it holds/);
    assert.equal(check.tone, "warning");
  });
  it("tax paid that was never taken off a payment", () => {
    const r = buildAccounts(year({ transactions: [payment("t1", "TDS Paid", 500)] }));
    assert.ok(texts(r).some((t) => t.includes("₹500.00 more TDS was paid than was taken off")));
  });
  it("a liability that was paid back twice", () => {
    const chart = { heads: { [headKey("expense", "Deposit Returned")]: "depositsReceived" } };
    const r = buildAccounts(year({ chart, transactions: [payment("t1", "Deposit Returned", 70)] }));
    assert.ok(texts(r).some((t) => t.includes("“Deposits received” comes to −₹70.00")));
  });
});

describe("money collected for a fund that counts as income", () => {
  const rows = [{ kind: "demand", headId: "h2", debit: 870, credit: 0, upcoming: false }];
  const charged = (more = {}) =>
    year({ demands: [{ ...maintenance, id: "h2", name: "Sinking Fund" }], statements: new Map([["m1", statement(rows, 0, 870)]]), chart: { funds: { sf: { name: "Sinking Fund", kind: "sinking" } } }, ...more });
  it("is pointed out, and left to the society", () => {
    const r = buildAccounts(charged());
    const check = r.checks.find((c) => c.page === "heads");
    assert.equal(check.tone, "info");
    assert.match(check.text, /₹870\.00 collected as “Sinking Fund” counts as this year's income/);
    assert.equal(line(r.income, "Sinking Fund"), 870, "no silent change");
  });
  it("isn't when it goes to the fund, or the year sets the amount aside", () => {
    const chart = { funds: { sf: { name: "Sinking Fund", kind: "sinking" } }, heads: { [headKey("demand", "Sinking Fund")]: "fund:sf" } };
    assert.ok(!buildAccounts(charged({ chart })).checks.some((c) => c.page === "heads"));
    const journals = { j: { date: at(31, 3, 2022), narration: "Provision", lines: [{ account: "exp:Transfer to Sinking Fund", debit: 870, credit: 0 }, { account: "fund:sf", debit: 0, credit: 870 }] } };
    assert.ok(!buildAccounts(charged({ journals })).checks.some((c) => c.page === "heads"));
  });
});

describe("a receipt that belongs to no member", () => {
  it("is named, so that it can be opened", () => {
    const r = buildAccounts(year({ transactions: [receipt("t9", HEAD, 240, { memberName: "Asha Dmo", receiptNumber: "17" })], statements: new Map([["m1", statement()]]) }));
    assert.deepEqual(r.members.notLinked.map((t) => t.id), ["t9"]);
    const check = r.checks.find((c) => c.page === "transactions");
    assert.match(check.text, /Receipt no\. 17 of 10\/05\/2021, ₹240\.00 \(Asha Dmo\)/);
  });
});

describe("taken straight out of the surplus", () => {
  const opening = { g: { account: "generalFund", amount: 500 }, b: { account: "investments", amount: 500 } };
  const toReserve = { date: at(31, 3, 2022), narration: "A quarter of the surplus", lines: [{ account: "generalFund", debit: 75, credit: 0 }, { account: "reserveFund", debit: 0, credit: 75 }] };
  const forgotten = { date: at(31, 3, 2022), narration: "Bill of an earlier year", lines: [{ account: "generalFund", debit: 40, credit: 0 }, { account: "exp:Electric Bill", debit: 0, credit: 40 }] };
  const input = year({
    opening,
    journals: { j1: toReserve, j2: forgotten },
    transactions: [receipt("t1", "Bank Interest", 300), payment("t2", "Electric Bill", 40)],
  });
  const accounts = buildAccounts(input);
  it("is no expense of the year", () => {
    assert.equal(accounts.surplus, 300);
    assert.equal(accounts.totalExpenditure, 0);
    assert.equal(accounts.balances.get("reserveFund").closing, -75);
    assert.equal(accounts.totalLiabilities, accounts.totalAssets);
  });
  it("stands in the balance sheet with what it was for", () => {
    const { bs } = buildFinalStatements({ accounts, previous: null, year: { year: "2021-2022" }, transactions: [], statements: new Map(), demands: [], chart: {}, rates: {}, members: [], fds: [] });
    const labels = bs.left.rows.map((r) => r.label);
    assert.ok(labels.includes("Less: To the Reserve Fund"), labels.join(" | "));
    assert.ok(labels.includes("Less: Expenses of earlier years"), labels.join(" | "));
    assert.equal(bs.left.rows.at(-1).amount, 685, "500 + 300 - 75 - 40");
  });
  it("goes by the head's own name when the head is set to be paid out of it", () => {
    const chart = { heads: { [headKey("expense", "Honorarium")]: "generalFund" } };
    const paid = buildAccounts(year({ opening, chart, transactions: [receipt("t1", "Bank Interest", 300), payment("t2", "Honorarium", 45)] }));
    assert.equal(paid.surplus, 300, "not an expense of the year");
    const { bs } = buildFinalStatements({ accounts: paid, previous: null, year: { year: "2021-2022" }, transactions: [], statements: new Map(), demands: [], chart, rates: {}, members: [], fds: [] });
    assert.ok(bs.left.rows.some((r) => r.label === "Less: Honorarium" && r.inner === 45), JSON.stringify(bs.left.rows));
    assert.equal(bs.left.total, bs.right.total);
  });
  it("can be chosen for an entry of the auditor's own", () => {
    assert.ok(!accountChoices({}).some((c) => c.id === "generalFund"));
    assert.ok(accountChoices({}, { surplus: true }).some((c) => c.id === "generalFund"));
  });
});

describe("the shares a balance sheet names", () => {
  const member = (shares, more = {}) => ({ id: `m${shares}`, name: "Asha Demo", register: { shares, shareValue: shares * 50 }, ...more });
  it("are those of the members on its date", () => {
    const members = [member(10), member(20, { exitDate: at(1, 1, 2022) }), member(30, { joinDate: at(1, 5, 2022) }), member(5, { joinDate: at(1, 5, 2021) })];
    assert.deepEqual(sharesHeld(members, at(31, 3, 2022)), { shares: 15, value: 750, face: 50 });
  });
  it("have no one value when it isn't the same for all", () => {
    assert.equal(sharesHeld([member(10), { ...member(4), register: { shares: 4, shareValue: 40 } }], at(31, 3, 2022)).face, null);
  });
});
