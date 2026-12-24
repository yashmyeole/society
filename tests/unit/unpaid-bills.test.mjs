// Last year's outstanding liabilities and provisions (unpaidOfLastYear in
// src/lib/accounts.ts): paid, paid in part, paid for more, kept or written
// back, and what each does to the final accounts. Every name and amount is made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { OTHER_UNPAID, WRITTEN_BACK, WRITTEN_BACK_PRESET, accountLedger, buildAccounts, closingAsOpening, openingDifferences, unpaidOfLastYear } from "../../src/lib/accounts.ts";
import { buildFinalStatements } from "../../src/lib/finalStatements.ts";
import { buildTallyBooks } from "../../src/lib/tally.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const AUDIT = "Audit Fee & A/C Fee";
const CHART = { custom: { tank: { name: "Water tanker bill", side: "liability", group: "Current liabilities" }, loan: { name: "Loan", side: "liability" } } };
const OPENING = {
  audit: { account: "payables", amount: 700, head: `exp:${AUDIT}`, note: "Audit of last year" },
  tank: { account: "custom:tank", amount: 300 },
};
let n = 0;
const pay = (expenseType, amount, date = at(10, 6, 2020), more = {}) => ({ id: `p${++n}`, date, amount, expenseType, transactionType: "expense", type: "debit", paymentMethod: "bank", ...more });
const unpaidNow = (head, amount) => ({
  date: at(31, 3, 2021), narration: `${head} payable`, reverseNextYear: true, preset: "outstanding",
  lines: [{ account: `exp:${head}`, debit: amount, credit: 0 }, { account: "payables", debit: 0, credit: amount }],
});
const writtenBack = (account, amount, head) => ({
  date: at(31, 3, 2021), narration: "Not payable any more", preset: WRITTEN_BACK_PRESET,
  lines: [{ account, debit: amount, credit: 0, ...(head ? { head } : {}) }, { account: WRITTEN_BACK, debit: 0, credit: amount }],
});
const books = ({ transactions = [], journals = {}, opening = OPENING, chart = CHART, now = at(1, 5, 2026) } = {}) => {
  const year = { year: "2020-2021", bankOpeningBalance: 9000, openingBalances: opening, journals };
  const accounts = buildAccounts({ yearStart: at(1, 4, 2020), yearEnd: at(1, 4, 2021), now, bankOpening: 9000, cashOpening: 0, transactions, statements: new Map(), demands: [], chart, opening, journals });
  const statements = buildFinalStatements({ accounts, year, transactions, statements: new Map(), demands: [], chart });
  assert.equal(accounts.totalAssets, accounts.totalLiabilities, "the balance sheet agrees");
  for (const s of [statements.bs, statements.ie]) assert.equal(s.left.total, s.right.total, s.name);
  const row = (label) => {
    const r = statements.bs.left.rows.find((x) => x.label === label);
    return r && [r.previous ?? 0, r.inner ?? r.amount ?? 0];
  };
  const expense = (name) => accounts.expenditure.find((l) => l.label === name)?.amount ?? 0;
  const left = Object.fromEntries(accounts.unpaid.map((u) => [u.head, u.left]));
  return { accounts, statements, row, expense, left };
};

describe("last year's unpaid bill", () => {
  it("stays in the balance sheet under its name until it is paid, and is no expense of this year", () => {
    const b = books();
    assert.deepEqual(b.row(`${AUDIT} payable`), [700, 700]);
    assert.deepEqual(b.row("Water tanker bill"), [300, 300]);
    assert.deepEqual([b.expense(AUDIT), b.accounts.surplus], [0, 0], "not less than nothing");
    const text = b.accounts.checks.find((c) => c.text.startsWith("Still unpaid from last year"));
    assert.equal(text.tone, "info");
    assert.match(text.text, /Audit Fee & A\/C Fee ₹700\.00; Water tanker bill ₹300\.00/);
    assert.ok(!books({ now: at(1, 9, 2020) }).accounts.checks.some((c) => /unpaid/i.test(c.text)), "nothing to do while the year runs");
  });

  it("is cleared by its payment: the bank goes down, the expense doesn't go up", () => {
    const b = books({ transactions: [pay(AUDIT, 700), pay("Water tanker bill", 300)] });
    assert.deepEqual(b.row(`${AUDIT} payable`), [700, 0]);
    assert.deepEqual(b.row("Water tanker bill"), [300, 0]);
    assert.deepEqual([b.accounts.totalExpenditure, b.accounts.surplus], [0, 0]);
    assert.equal(b.accounts.balances.get("bank").closing, 8000);
    assert.deepEqual(b.statements.rp.right.rows.filter((r) => [AUDIT, "Water tanker bill"].includes(r.label)).map((r) => r.amount), [700, 300], "both are payments of this year");
    assert.ok(!b.accounts.checks.some((c) => /unpaid/i.test(c.text)));
    const ledger = accountLedger(b.accounts, "payables", CHART);
    assert.deepEqual([ledger.opening, ledger.rows.map((r) => [r.debit, r.others]), ledger.closing], [-700, [[700, ["Bank balance"]]], 0]);
  });

  it("paid for more than it was: only the rest is this year's expense", () => {
    const b = books({ transactions: [pay(AUDIT, 950), pay("Water tanker bill", 320)] });
    assert.deepEqual([b.expense(AUDIT), b.expense("Water tanker bill")], [250, 20]);
    assert.deepEqual(b.left, { [AUDIT]: 0, "Water tanker bill": 0 });
  });

  it("paid in part: the rest is still owed", () => {
    const b = books({ transactions: [pay(AUDIT, 450)] });
    assert.deepEqual([b.expense(AUDIT), b.left[AUDIT]], [0, 250]);
    assert.deepEqual(b.row(`${AUDIT} payable`), [700, 250]);
  });

  it("is cleared by the earliest payments, the tax held back included", () => {
    const b = books({ transactions: [pay(AUDIT, 500, at(1, 12, 2020)), pay(AUDIT, 360, at(1, 7, 2020), { tdsAmount: 40 })] });
    // 400 in July, then 300 of December's 500.
    assert.deepEqual([b.expense(AUDIT), b.left[AUDIT], b.accounts.balances.get("tdsPayable").closing], [200, 0, -40]);
    const december = b.accounts.postings.find((p) => p.date === at(1, 12, 2020));
    assert.deepEqual(december.lines, [{ account: "payables", amount: 300, head: `exp:${AUDIT}` }, { account: `exp:${AUDIT}`, amount: 200 }, { account: "bank", amount: -500 }]);
  });

  it("this year's own unpaid bill of the same kind comes on top", () => {
    const journals = { j: unpaidNow(AUDIT, 800) };
    const paid = books({ transactions: [pay(AUDIT, 700)], journals });
    assert.deepEqual([paid.row(`${AUDIT} payable`), paid.expense(AUDIT)], [[700, 800], 800]);
    assert.ok(!paid.accounts.checks.some((c) => /unpaid twice/.test(c.text)));
    const both = books({ journals });
    assert.deepEqual([both.row(`${AUDIT} payable`), both.expense(AUDIT)], [[700, 1500], 800]);
    assert.match(both.accounts.checks.find((c) => /unpaid twice/.test(c.text)).text, /₹700\.00 from last year and ₹800\.00 for this year/);
  });

  it("goes into the next year with its name, together with this year's", () => {
    const journals = { j: unpaidNow("Electric Bill", 120) };
    const b = books({ transactions: [pay(AUDIT, 450), pay("Water tanker bill", 100)], journals });
    const items = closingAsOpening(b.accounts, journals);
    assert.deepEqual(items.map((o) => [o.account, o.amount, o.head, o.note]).sort(), [
      ["custom:tank", 200, null, ""],
      ["payables", 120, "exp:Electric Bill", "Electric Bill payable"],
      ["payables", 250, `exp:${AUDIT}`, "Audit of last year"],
    ]);
    const opening = Object.fromEntries(items.map((o, i) => [`o${i}`, o]));
    assert.deepEqual(openingDifferences(b.accounts, opening, CHART), []);
    const next = books({ opening, transactions: [pay(AUDIT, 250), pay("Electric Bill", 120), pay("Water tanker bill", 200)] });
    assert.deepEqual([next.accounts.totalExpenditure, next.accounts.balances.get("payables").closing], [0, 0]);
  });
});

describe("an amount that needn't be paid any more", () => {
  it("is written back: out of the balance sheet, and income of this year", () => {
    const journals = { a: writtenBack("payables", 250, `exp:${AUDIT}`), b: writtenBack("custom:tank", 300) };
    const b = books({ transactions: [pay(AUDIT, 450)], journals });
    assert.deepEqual(b.left, { [AUDIT]: 0, "Water tanker bill": 0 });
    assert.deepEqual([b.row(`${AUDIT} payable`), b.row("Water tanker bill")], [[700, 0], [300, 0]]);
    assert.deepEqual(b.accounts.income.map((l) => [l.label, l.amount]), [["Liabilities written back", 550]]);
    assert.ok(!b.statements.bs.left.rows.some((r) => /written back/.test(r.label)));
    assert.deepEqual(closingAsOpening(b.accounts, journals), []);
  });

  it("a payment after that is this year's expense", () => {
    const b = books({ transactions: [pay(AUDIT, 700)], journals: { a: writtenBack("payables", 200, `exp:${AUDIT}`) } });
    assert.deepEqual([b.left[AUDIT], b.expense(AUDIT)], [0, 200]);
  });

  it("one figure for several bills can be written back too", () => {
    const b = books({ opening: { x: { account: "payables", amount: 90 }, y: { account: "payables", amount: 40, head: `exp:${AUDIT}` } }, journals: { a: writtenBack("payables", 90) } });
    assert.deepEqual(b.left, { [OTHER_UNPAID]: 0, [AUDIT]: 40 });
    assert.deepEqual(b.row(`${AUDIT} payable`), [40, 40]);
    assert.ok(!b.statements.bs.left.rows.some((r) => /written back/.test(r.label)));
  });
});

describe("one figure that isn't for any expense", () => {
  const opening = { x: { account: "payables", amount: 500 } };
  it("is paid under its own name, and the books ask what it was for", () => {
    const b = books({ opening });
    assert.match(b.accounts.checks.find((c) => c.tone === "warning").text, /₹500\.00 of last year's outstanding expenses isn't for any expense/);
    const paid = books({ opening, transactions: [pay(OTHER_UNPAID, 500)] });
    assert.deepEqual([paid.accounts.totalExpenditure, paid.left[OTHER_UNPAID], paid.accounts.balances.get("payables").closing], [0, 0, 0]);
    assert.equal(books({ opening, transactions: [pay("Salary", 500)] }).accounts.totalExpenditure, 500, "under another head nobody can know");
  });
});

describe("which amounts count", () => {
  const of = (opening, transactions = [], chart = CHART, journals = {}) => unpaidOfLastYear({ chart, opening, transactions, journals }).items;
  it("bills and provisions, not loans, deposits or tax", () => {
    const items = of({ ...OPENING, l: { account: "custom:loan", amount: 10 }, d: { account: "depositsReceived", amount: 10 }, t: { account: "tdsPayable", amount: 10 }, i: { account: "incomeInAdvance", amount: 10, head: "inc:Tower Rent" } });
    assert.deepEqual(items.map((u) => [u.head, u.own]), [[AUDIT, false], ["Water tanker bill", true]]);
  });
  it("a renamed one is still paid by what was entered under its old name", () => {
    const chart = { custom: { tank: { ...CHART.custom.tank, name: "Tanker bills", names: ["Water tanker bill"] } } };
    assert.deepEqual(of(OPENING, [pay("Water tanker bill", 100), pay("Tanker bills", 50)], chart).map((u) => [u.head, u.paid, u.left]), [[AUDIT, 0, 700], ["Tanker bills", 150, 150]]);
  });
  it("two amounts of one expense are one line", () => {
    const items = of({ a: { account: "payables", amount: 5, head: `exp:${AUDIT}` }, b: { account: "payables", amount: 6, head: `exp:${AUDIT}` } }, [pay(AUDIT, 7)]);
    assert.deepEqual(items.map((u) => [u.opening, u.paid, u.left]), [[11, 7, 4]]);
  });
  it("a head the society sends straight to the item keeps doing so", () => {
    const chart = { ...CHART, heads: { "expense%3AWater%20Bill": "custom:tank" } };
    const transactions = [pay("Water Bill", 120)];
    assert.deepEqual(of(OPENING, transactions, chart).map((u) => u.left), [700, 180]);
    assert.equal(books({ transactions, chart }).accounts.balances.get("custom:tank").closing, -180);
  });
  it("none in a year locked before: it keeps its audited figures", () => {
    const b = books({ chart: { ...CHART, defaults: 2 }, transactions: [pay(AUDIT, 450)] });
    assert.deepEqual([b.accounts.unpaid, b.expense(AUDIT), b.accounts.balances.get("payables").closing], [[], -250, 0]);
    assert.deepEqual(b.row(`${AUDIT} payable`), [700, 0]);
  });
});

it("Tally gets the payment against the outstanding amount", () => {
  const transactions = [pay(AUDIT, 950)];
  const { accounts } = books({ transactions });
  const tally = buildTallyBooks({ result: accounts, chart: CHART, demands: [], statements: new Map(), transactions, bankLedgers: {}, memberLedger: () => "", yearStart: at(1, 4, 2020) });
  const voucher = tally.vouchers.find((v) => v.type === "Payment");
  assert.deepEqual(voucher.lines.map((l) => [l.ledger, l.amount]), [["Outstanding expenses and creditors", 700], [AUDIT, 250], ["Bank balance", -950]]);
});
