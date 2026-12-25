// What a year is checked for before it is printed or locked
// (src/lib/yearChecks.ts). All names and amounts are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildAccounts } from "../../src/lib/accounts.ts";
import { activeEntries } from "../../src/lib/entries.ts";
import { buildYearStatements, normaliseInterest } from "../../src/lib/memberDues.ts";
import { normaliseSociety } from "../../src/lib/society.ts";
import { reportsOfYear, receiptsPaymentsOf } from "../../src/lib/yearChecks.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const receipt = (id, amount, more = {}) => ({
  id, yearId: "y", date: at(10, 5, 2021), amount, transactionType: "income", type: "credit", incomeType: "Bank Interest", paymentMethod: "bank", memberName: "Bank Interest", receiptNumber: "", ...more,
});
const payment = (id, amount, more = {}) => ({
  id, yearId: "y", date: at(12, 5, 2021), amount, transactionType: "expense", type: "debit", expenseType: "Electric Bill", paymentMethod: "bank", ...more,
});
const checksOf = ({ transactions: yearEntries = [], year = {}, chart = {}, members = [], statements = new Map(), fds = [], state = "Maharashtra", rates = {}, now = at(1, 6, 2023), opening = {}, journals = {} } = {}) => {
  // As on the pages: what is cancelled counts nowhere, but its number was used.
  const transactions = activeEntries(yearEntries);
  const data = {
    society: { ...normaliseSociety({ name: "Sample Society" }), state },
    year: { id: "y", year: "2021-2022", bankOpeningBalance: 0, cashOpeningBalance: 0, openingBalances: opening, journals, ...year },
    previousYear: null, members, transactions, yearEntries, previousTransactions: [], demands: [], interest: normaliseInterest(null), statements, fds,
  };
  const accounts = buildAccounts({
    yearStart: at(1, 4, 2021), yearEnd: at(1, 4, 2022), now, bankOpening: data.year.bankOpeningBalance, cashOpening: data.year.cashOpeningBalance,
    transactions, statements: new Map(), demands: [], chart, opening, journals,
  });
  const { checks } = reportsOfYear(data, chart, accounts, rates, now);
  return Object.fromEntries(checks.map((c) => [c.id, c]));
};

describe("dates", () => {
  it("names the entries that aren't dated in the year", () => {
    const { dates } = checksOf({ transactions: [receipt("a", 210, { date: at(10, 6, 1925), receiptNumber: "7" }), receipt("b", 40, { date: NaN }), receipt("c", 90)] });
    assert.equal(dates.tone, "warning");
    assert.match(dates.title, /^2 entries aren't dated in this year/);
    assert.match(dates.detail, /10\/06\/1925 \(receipt no\. 7, Bank Interest, ₹210\.00\); no date/);
  });
  it("says nothing about the first and the last day", () => {
    assert.equal(checksOf({ transactions: [receipt("a", 210, { date: at(1, 4, 2021) }), receipt("b", 40, { date: at(31, 3, 2022) })] }).dates, undefined);
  });
});

describe("flats", () => {
  it("names a flat that two members are charged for", () => {
    const owners = (more) => [{ id: "a", name: "Asha Demo", flatNumber: "1" }, { id: "b", name: "Bharat Demo", flatNumber: "1", ...more }];
    const demands = [{ id: "d", name: "Maintenance", amount: 100, frequency: "monthly", mode: "same", incomeHead: "Maintenance", memberAmounts: {} }];
    const check = (members) => checksOf({ members, statements: buildYearStatements({ members, yearLabel: "2021-2022", demands, transactions: [] }) })["flat-twice"];
    assert.match(check(owners()).detail, /1 \(Asha Demo, Bharat Demo\)/);
    assert.equal(check(owners({ flatNumber: "2" })), undefined);
  });
});

describe("cash and bank", () => {
  it("tells when a bank account went below zero, though it ended above", () => {
    const c = checksOf({ transactions: [payment("a", 300, { date: at(1, 5, 2021) }), receipt("b", 900, { date: at(9, 5, 2021) })] });
    assert.match(c["bank-minus"].detail, /Bank -₹300\.00 on 01\/05\/2021|Bank ₹-300\.00 on 01\/05\/2021|Bank −₹300\.00 on 01\/05\/2021/);
  });
  it("compares the last day with the passbook", () => {
    const transactions = [receipt("a", 900)];
    assert.equal(checksOf({ transactions })["passbook-open"].tone, "info");
    assert.equal(checksOf({ transactions, year: { brs: { "2022-03": { balance: 900 } } } }).passbook.tone, "ok");
    // The passbook's own figure is what it is compared with.
    const cheque = payment("b", 200, { paymentMethod: "cheque", date: at(28, 3, 2022), clearedOn: at(4, 4, 2022) });
    assert.match(checksOf({ transactions: [...transactions, cheque], year: { brs: { "2022-03": { balance: 900 } } } }).passbook.detail, /₹900\.00 \(₹700\.00 in the books; Bank check lists the difference\)\.$/);
    const wrong = checksOf({ transactions, year: { brs: { "2022-03": { balance: 835 } } } }).passbook;
    assert.equal(wrong.tone, "warning");
    assert.match(wrong.detail, /₹65\.00/);
  });
  it("asks about old cheques only where clearing is marked", () => {
    const old = payment("a", 70, { paymentMethod: "cheque", chequeNumber: "31" });
    assert.equal(checksOf({ transactions: [receipt("b", 900), old] })["old-cheques"], undefined);
    const c = checksOf({ transactions: [receipt("b", 900), old, payment("c", 10, { paymentMethod: "cheque", clearedOn: at(20, 5, 2021) })] })["old-cheques"];
    assert.match(c.title, /^1 cheque older/);
    assert.match(c.detail, /cheque 31/);
  });
  it("points at cash kept and paid above the limits, in Maharashtra", () => {
    const transactions = [receipt("a", 10400, { paymentMethod: "cash" }), payment("b", 1700, { paymentMethod: "cash" })];
    const c = checksOf({ transactions });
    assert.match(c["cash-limit"].detail, /₹10,400\.00 on 10\/05\/2021/);
    assert.match(c["cash-payments"].title, /^1 payment above ₹1,500\.00 in cash/);
    assert.equal(checksOf({ transactions, state: "Gujarat" })["cash-limit"], undefined);
  });
});

describe("the balance sheet against its registers", () => {
  const members = [{ id: "m", name: "Asha Demo", register: { shares: 10, shareValue: 500 } }];
  const capital = (amount) => ({ a: { account: "shareCapital", amount } });
  it("shares", () => {
    assert.equal(checksOf({ members, opening: capital(500) }).shares.tone, "ok");
    assert.match(checksOf({ members, opening: capital(700) }).shares.title, /differ by ₹200\.00/);
    assert.match(checksOf({ opening: capital(500) }).shares.title, /register is empty/);
    assert.equal(checksOf().shares, undefined);
  });
  it("shares and deposits of a locked year are the ones it was printed with", () => {
    const chart = { audited: { shares: { shares: 8, value: 400, face: 50 }, fds: null } };
    assert.equal(checksOf({ members, chart, opening: capital(400) }).shares.tone, "ok");
  });
  it("fixed deposits", () => {
    const fds = [{ id: "f", bank: "Sample Bank", number: "41", principal: 5000, rate: 7, startDate: at(1, 7, 2020), maturityDate: at(1, 7, 2024), payout: "payout", status: "active" }];
    const invested = (amount) => ({ a: { account: "investments", amount } });
    assert.equal(checksOf({ fds, opening: invested(5000) }).deposits.tone, "ok");
    assert.equal(checksOf({ fds, opening: invested(6000) }).deposits.tone, "warning");
    assert.match(checksOf({ opening: invested(5000) }).deposits.title, /register of fixed deposits is empty/);
  });
});

describe("what is entered when the year is over", () => {
  const chart = { custom: { p: { name: "Water Pump", type: "asset", group: "Fixed Assets", fixed: true, rate: 15 } } };
  const opening = { a: { account: "custom:p", amount: 800 } };
  it("depreciation, unpaid bills, interest of deposits", () => {
    const fds = [{ id: "f", bank: "Sample Bank", number: "41", principal: 5000, rate: 7, startDate: at(1, 7, 2020), maturityDate: at(1, 7, 2024), payout: "cumulative", status: "active" }];
    const c = checksOf({ chart, opening, rates: { "custom:p": 15 }, transactions: [payment("a", 65)], fds });
    assert.match(c.depreciation.detail, /Water Pump 15%/);
    assert.match(c.unpaid.title, /Nothing is entered as unpaid on 31\/03\/2022/);
    assert.match(c["fd-interest"].detail, /About ₹3\d\d\./);
  });
  it("isn't asked for before", () => {
    const c = checksOf({ chart, opening, rates: { "custom:p": 15 }, transactions: [payment("a", 65)], now: at(1, 1, 2022) });
    assert.deepEqual([c.depreciation, c.unpaid, c["passbook-open"]], [undefined, undefined, undefined]);
  });
  it("is done once it is entered", () => {
    const journals = {
      d: { date: at(31, 3, 2022), lines: [{ account: "exp:Depreciation", debit: 120, credit: 0 }, { account: "custom:p", debit: 0, credit: 120 }] },
      u: { date: at(31, 3, 2022), lines: [{ account: "exp:Electric Bill", debit: 30, credit: 0 }, { account: "payables", debit: 0, credit: 30 }], reverseNextYear: true },
    };
    const c = checksOf({ chart, opening, rates: { "custom:p": 15 }, transactions: [payment("a", 65)], journals });
    assert.deepEqual([c.depreciation, c.unpaid], [undefined, undefined]);
  });
});

describe("the notices of the final accounts", () => {
  it("are on the list, with the page where each is put right", () => {
    const all = Object.values(checksOf({ transactions: [payment("a", 90, { expenseType: "Contra" })] }));
    const contra = all.find((c) => c.title.startsWith("Money moved between cash and bank"));
    assert.equal(contra.tone, "warning");
    assert.equal(contra.link.path, "/transactions");
  });
});

describe("a running year", () => {
  const transactions = [
    receipt("a", 800, { paymentMethod: "cash", incomeType: "Member Contribution A/C", receiptNumber: "1" }),
    receipt("b", 800, { paymentMethod: "cash", incomeType: "Member Contribution A/C", receiptNumber: "2", date: at(10, 1, 2022) }),
    payment("c", 300, { date: at(3, 6, 2021), paymentMethod: "cash" }),
  ];
  const data = { year: { id: "y", year: "2021-2022", cashOpeningBalance: 50 }, transactions };
  it("counts what is dated up to today, as the final accounts do", () => {
    const { rp } = receiptsPaymentsOf(data, {}, at(25, 12, 2021));
    assert.deepEqual([rp.totalReceipts, rp.closing.cash], [800, 550]);
    assert.equal(receiptsPaymentsOf(data, {}, at(1, 5, 2022)).rp.closing.cash, 1350, "all of it once the year is over");
  });
  it("gives one month with what there was before it", () => {
    const { rp } = receiptsPaymentsOf(data, {}, at(25, 12, 2021), { from: at(1, 6, 2021), to: at(1, 7, 2021) });
    assert.deepEqual([rp.opening.cash, rp.totalReceipts, rp.totalPayments, rp.closing.cash], [850, 0, 300, 550]);
  });
});

describe("what was not tested", () => {
  it("has no green tick: a year without charges", () => {
    const c = checksOf({ transactions: [receipt("a", 90)] });
    assert.equal(c.gst, undefined);
    assert.equal(c.defaulters, undefined);
    assert.match(c.charges.detail, /dues and GST were not checked/);
  });
});

describe("entries that look wrong", () => {
  it("without a head, and entered twice", () => {
    const c = checksOf({ transactions: [payment("a", 777), payment("b", 777), payment("c", 450, { expenseType: "" }), payment("d", 60, { receiptNumber: "1" }), payment("e", 60, { receiptNumber: "2" })] });
    assert.match(c["no-head"].title, /^1 entry has no head/);
    assert.match(c.twice.title, /^1 entry is in the books twice/, "two vouchers are two payments");
    assert.match(c.twice.detail, /₹777\.00/);
  });
  it("payments without a voucher number, and numbers left out", () => {
    assert.match(checksOf({ transactions: [payment("a", 777)] }).vouchers.title, /^1 payment has no voucher number/);
    const c = checksOf({ transactions: [payment("a", 7, { receiptNumber: "1" }), payment("b", 8, { receiptNumber: "3" })] }).vouchers;
    assert.equal(c.tone, "warning");
    assert.match(c.detail, /1 voucher number missing \(2\)/);
  });
  it("a cancelled voucher isn't missing", () => {
    const cancelled = payment("b", 8, { receiptNumber: "2", cancelled: { at: at(13, 5, 2021), reason: "Wrong amount" } });
    assert.equal(checksOf({ transactions: [payment("a", 7, { receiptNumber: "1" }), cancelled, payment("c", 9, { receiptNumber: "3" })] }).vouchers, undefined);
  });
});
