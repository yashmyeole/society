// The month's report for the committee (src/lib/monthReport.ts): the money as
// in the cash book and Bank check, the dues as in Pending dues, the payments
// to approve with the sentence for the minutes, the budget, deposits and
// unpaid bills as on the month's last day, and what goes on a second page.
// All names and amounts are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { approval, banksNotCompared, largest, monthFigures, monthReport, monthsBegun } from "../../src/lib/monthReport.ts";
import { budgetKey } from "../../src/lib/budget.ts";
import { ageAll } from "../../src/lib/reports.ts";
import { normaliseSociety } from "../../src/lib/society.ts";
import { accountsOfYear, statementsOfYear } from "../../src/lib/yearBooks.ts";

const at = (d, m, y = 2021) => new Date(y, m - 1, d).getTime();
const NOW = at(1, 6, 2023);
const entry = (id, date, amount, more) => ({ id, yearId: "y", date, amount, paymentMethod: "bank", clearedOn: date, ...more });
const received = (id, date, amount, memberId, more = {}) =>
  entry(id, date, amount, { transactionType: "income", type: "credit", incomeType: "Member Contribution A/C", memberId, receiptNumber: id, ...more });
const paid = (id, date, amount, expenseType, more = {}) => entry(id, date, amount, { transactionType: "expense", type: "debit", expenseType, ...more });

const members = ["Asha Demo", "Bharat Demo", "Charu Demo", "Dinesh Demo"].map((name, i) => ({ id: `m${i + 1}`, name, wing: "A", flatNumber: String(i + 1) }));
const cheque = (chequeNumber) => ({ paymentMethod: "cheque", chequeNumber });
const transactions = [
  received("1", at(5, 4), 1600, "m2", cheque("101")),
  paid("a", at(8, 4), 400, "Electric Bill", { receiptNumber: "1" }),
  received("2", at(3, 5), 1000, "m1", cheque("102")),
  paid("b", at(4, 5), 700, "Contra", cheque("201")),
  entry("c", at(4, 5), 700, { transactionType: "income", type: "credit", incomeType: "Contra", memberName: "Contra", paymentMethod: "cash" }),
  received("back", at(6, 5), 1000, "m1", { ...cheque("102"), type: "debit", receiptNumber: "2", bounceOf: "2" }),
  paid("d", at(7, 5), 500, "Salary", { paymentMethod: "cash", receiptNumber: "3", payee: "Charu Demo", reason: "Salary of April" }),
  paid("e", at(7, 5), 1200, "Repairs", { ...cheque("202"), clearedOn: null, receiptNumber: "2", vendorId: "v1", reason: "water pump" }),
  entry("f", at(20, 5), 45, { transactionType: "income", type: "credit", incomeType: "Bank Interest", memberName: "Bank Interest", bankId: "second" }),
  paid("g", at(25, 5), 2250, "Audit Fees", { tdsAmount: 250, receiptNumber: "4", bankId: "second", payee: "Asha Demo" }),
  received("3", at(28, 5), 1000, "m2", { paymentMethod: "cash" }),
  paid("h", at(9, 6), 90, "Stationery", { paymentMethod: "cash" }),
];
const year = {
  id: "y",
  year: "2021-2022",
  bankOpeningBalance: 10000,
  bankOpenings: { second: 3000 },
  cashOpeningBalance: 500,
  demands: {
    h1: { name: "Maintenance", frequency: "monthly", mode: "same", amount: 1000 },
    h2: { name: "Sinking Fund", frequency: "yearly", mode: "same", amount: 600, incomeHead: "Sinking Fund" },
  },
  memberDues: { m1: { openingDue: 1500 }, m3: { openingDue: -2000 }, m4: { openingDue: -5000 } },
};
const chart = { banks: { main: { name: "First Sample Bank" }, second: { name: "Second Demo Bank" } } };
const society = normaliseSociety({ name: "Sample Society", bankName: "First Sample Bank" });
/** What the page passes on: the year as it is loaded. */
const load = ({ year: more = {}, members: who = members, transactions: entries = transactions, ...rest } = {}) => {
  const y = { ...year, ...more };
  const active = entries.filter((t) => !t.cancelled);
  return {
    society, year: y, members: who, transactions: active, yearEntries: entries, previousTransactions: [], chart, fds: [],
    vendors: [{ id: "v1", name: "Second Demo Works" }], lastYear: null, ...statementsOfYear(y, who, active), ...rest,
  };
};
const may = (data = {}, now = NOW, month = "2021-05") => monthFigures(load(data), month, now);
const tables = (figures) => monthReport(figures).flatMap((paper) => paper.lines.filter((l) => l.kind === "table").map((l) => l.table));
const facts = (figures) => Object.fromEntries(monthReport(figures)[0].lines.find((l) => l.kind === "facts").rows);

describe("the months to choose from", () => {
  it("are those that have begun; the last one that is over is proposed", () => {
    assert.deepEqual(monthsBegun("2021-2022", at(20, 6)), { months: ["2021-04", "2021-05", "2021-06"], proposed: "2021-05" });
    assert.equal(monthsBegun("2021-2022", NOW).months.length, 12);
    assert.equal(monthsBegun("2021-2022", NOW).proposed, "2022-03");
    assert.deepEqual(monthsBegun("2021-2022", at(3, 4)), { months: ["2021-04"], proposed: "2021-04" });
    assert.deepEqual(monthsBegun("2021-2022", at(31, 3)), { months: [], proposed: "" });
    assert.deepEqual(monthsBegun(undefined, NOW).months, []);
  });
});

describe("the money", () => {
  it("is the cash book's and each bank book's, and adds up", () => {
    const { money } = may();
    assert.deepEqual(money.map((m) => [m.name, m.opening, m.received, m.paid, m.closing]), [
      ["Cash in hand", 500, 1700, 500, 1700],
      ["First Sample Bank", 11200, 1000, 2900, 9300],
      ["Second Demo Bank", 3000, 45, 2250, 795],
    ]);
    const [first] = tables(may());
    assert.deepEqual(first.footer[0].slice(0, 5), ["Together", 14700, 2745, 5650, 11795]);
  });
  it("opens each month with what the month before closed with", () => {
    const [april, june] = [may({}, NOW, "2021-04"), may({}, NOW, "2021-06")];
    assert.deepEqual(april.money.map((m) => m.closing), may().money.map((m) => m.opening));
    assert.deepEqual(june.money.map((m) => m.opening), may().money.map((m) => m.closing));
  });
  it("by head comes to the same totals, with the money that only moved and the returned cheque named", () => {
    const [, heads] = tables(may());
    assert.deepEqual(heads.rows, [
      ["Members' contribution", 2000, "Audit Fees", 2250],
      ["Bank Interest", 45, "Repairs", 1200],
      ["Moved between cash and bank", 700, "Salary", 500],
      ["", null, "Moved between cash and bank", 700],
      ["", null, "Receipts taken back (cheque returned)", 1000],
    ]);
    assert.deepEqual(heads.footer, [["Total received", 2745, "Total paid", 5650]]);
  });
  it("names the largest heads and puts the rest in one line", () => {
    const heads = [90, 70, 50, 30, 20, 10, 5].map((amount, i) => ({ name: `Head ${i}`, amount }));
    assert.equal(largest(heads.slice(1), 6).length, 6);
    assert.deepEqual(largest(heads, 6).slice(4), [{ name: "Head 4", amount: 20 }, { name: "Other (2 heads)", amount: 15 }]);
  });
});

describe("the bank's own balance", () => {
  it("stands beside the books when it was typed, with the cheques on the way", () => {
    const f = may({ year: { brs: { "2021-05": { balance: 10500 } }, brsBanks: { second: { "2021-05": { balance: 700 } } } } });
    const [money] = tables(f);
    assert.deepEqual(money.rows.map((r) => r[5]), ["—", 10500, 700]);
    assert.deepEqual(money.notes, [
      "First Sample Bank: the bank and our books agree, allowing for ₹1,200.00 paid by us and not drawn yet.",
      "Second Demo Bank: a difference of ₹95.00 isn't explained yet.",
    ]);
    assert.deepEqual(banksNotCompared(f), []);
  });
  it("leaves room to write it in when it wasn't, and says for which account", () => {
    const f = may({ year: { brs: { "2021-05": { balance: 10500 } } } });
    assert.deepEqual(tables(f)[0].rows.map((r) => r[5]), ["—", 10500, null]);
    assert.deepEqual(banksNotCompared(f), ["Second Demo Bank"]);
  });
  it("isn't asked for before the month is over", () => {
    const f = may({}, at(15, 5));
    assert.equal(tables(f)[0].columns.length, 5);
    assert.deepEqual(banksNotCompared(f), []);
    assert.equal(monthReport(f)[0].subtitle, "May 2021, up to 15/05/2021 · FY 2021-2022");
  });
});

describe("members' dues", () => {
  it("are what Pending dues has for that day", () => {
    const data = load();
    const { members: m } = may();
    const ageing = ageAll([...data.statements.values()], "2021-2022", at(1, 6) - 1);
    assert.equal(m.owed, ageing.reduce((s, a) => s + a.total, 0));
    // Of the yearly 600, only the 100 of April and May are owed by then.
    assert.deepEqual([m.billed, m.collected, m.owed, m.owing, m.later, m.advances, m.inAdvance], [4000, 1000, 3700, 2, 1000, 2400, 1]);
    assert.deepEqual(m.most, [{ name: "A - 1", amount: 3600 }, { name: "A - 3", amount: 100 }]);
    assert.deepEqual(m.ages.map((a) => [a.name, a.amount]), [
      ["From before, date not known", 1500], ["Up to 1 month", 1150], ["1–3 months", 1050], ["3–6 months", 0], ["Over 6 months", 0],
    ]);
    const table = tables(may())[2];
    assert.deepEqual(table.footer, [["Still owed on 31/05/2021 (2 members)", 3700, "Together", 3700]]);
    assert.match(table.notes[0], /^Owe the most: A - 1 – ₹3,600\.00; A - 3 – ₹100\.00\.$/);
    assert.doesNotMatch(JSON.stringify(table), /Demo/, "only flats, as the report may hang on the notice board");
  });
  it("have the interest of the month, which is posted on its last day", () => {
    const interest = { interest: { rate: 12, graceDays: 15 } };
    const { members: m } = may({ year: interest });
    const s = load({ year: interest }).statements.get("m1");
    const upTo = s.rows.filter((r) => r.date <= at(31, 5)).reduce((sum, r) => sum + r.debit - r.credit, 1500);
    assert.ok(m.billed > 4000 && m.interest > 0);
    assert.equal(m.most[0].amount, upTo);
  });
  it("count a bill for several months only as far as they have begun", () => {
    const { members: m } = may({ year: { demands: { h: { name: "Maintenance", frequency: "quarterly", mode: "same", amount: 3000 } }, memberDues: {} }, transactions: [] });
    assert.deepEqual([m.billed, m.owed, m.later], [0, 8000, 4000]);
  });
  it("have the months still to come also of a member who owes nothing else", () => {
    const { members: m } = may({ transactions: [received("1", at(5, 4), 1050, "m2")] }, NOW, "2021-04");
    assert.deepEqual([m.owed, m.owing, m.later, m.advances], [2550, 1, 1100, 3800]);
  });
  it("show a seller and a buyer of one flat apart", () => {
    const sold = [
      { ...members[0], exitDate: at(10, 5), nextMemberId: "m9" },
      { id: "m9", name: "Dinesh Demo", wing: "A", flatNumber: "1", joinDate: at(11, 5), previousMemberId: "m1", transferBalance: "settle" },
    ];
    const { most } = may({ members: sold, transactions: [] }).members;
    assert.deepEqual(most.map((x) => x.name), ["A - 1 (former member)"]);
    assert.deepEqual(may({ members: sold, transactions: [] }, NOW, "2021-06").members.most.map((x) => x.name), ["A - 1 (former member)", "A - 1"]);
  });
  it("aren't printed for a society that charges nothing here", () => {
    const f = may({ year: { demands: null, memberDues: {} }, transactions: [] });
    assert.equal(f.members, null);
    assert.equal(tables(f).length, 2);
  });
});

describe("the payments to approve", () => {
  it("are listed day by day with number, payee, purpose and amount, without money that only moved", () => {
    const { payments } = may();
    assert.deepEqual(payments.map((p) => [p.number, p.to, p.what, p.how, p.amount]), [
      ["3", "Charu Demo", "Salary of April", "Cash", 500],
      ["2", "Second Demo Works", "Repairs – water pump", "Cheque 202", 1200],
      ["4", "Asha Demo", "Audit Fees (after TDS of ₹250.00)", "Bank transfer", 2250],
    ]);
    assert.equal(approval(may()), "Payments of ₹3,950.00 made in May 2021 by vouchers no. 2 to no. 4 (3 payments) are approved.");
  });
  it("are approved as listed while a voucher number is missing, by one number when there is one", () => {
    assert.equal(approval(may({}, NOW, "2021-04")), "Payments of ₹400.00 made in April 2021 by voucher no. 1 (1 payment) are approved.");
    assert.equal(approval(may({}, NOW, "2021-06")), "Payments of ₹90.00 made in June 2021 (1 payment, as per the list) are approved.");
    assert.equal(approval(may({}, NOW, "2021-07")), "No payments were made in July 2021.");
  });
  it("name a cancelled voucher, so that no number is missing", () => {
    const f = may({ transactions: [...transactions, paid("x", at(9, 5), 10, "Repairs", { receiptNumber: "5", cancelled: { at: 1 } })] });
    assert.equal(f.payments.length, 3);
    assert.deepEqual(tables(f)[3].notes, ["Cancelled, not paid: voucher no. 5."]);
  });
  it("go on a second page, signed too, when there are too many", () => {
    assert.equal(monthReport(may()).length, 1);
    const more = Array.from({ length: 30 }, (_, i) => paid(`p${i}`, at(10, 5), 10, "Repairs", { receiptNumber: String(i + 10) }));
    const [first, second, ...none] = monthReport(may({ transactions: [...transactions, ...more] }));
    assert.equal(none.length, 0);
    assert.deepEqual(second.lines.map((l) => l.kind), ["table", "sign"]);
    assert.equal(second.lines[0].table.rows.length, 33);
    assert.equal(first.lines.filter((l) => l.kind === "table").length, 3);
    assert.match(first.lines.find((l) => l.kind === "text").text, /no\. 2 to no\. 39 \(33 payments\) are approved\.” The list is on the next page\.$/);
  });
  it("make room for themselves on the one page by putting smaller heads together", () => {
    const heads = ["Water", "Lift", "Garden", "Pump", "Paint", "Phone", "Wages"].map((name, i) => paid(`p${i}`, at(10, 6), 100 - i, name));
    const [only, ...none] = monthReport(may({ transactions: [...transactions, ...heads] }, NOW, "2021-06"));
    assert.equal(none.length, 0);
    const [money, table, , list] = only.lines.filter((l) => l.kind === "table").map((l) => l.table);
    assert.equal(list.rows.length, 8);
    assert.deepEqual(table.rows.map((r) => r[2]), ["Water", "Lift", "Garden", "Other (5 heads)"]);
    assert.equal(table.footer[0][3], money.footer[0][3]);
  });
  it("have no column for the payee while none was typed", () => {
    const headers = (f) => tables(f)[3].columns.map((c) => c.header);
    assert.deepEqual(headers(may()), ["Voucher", "Date", "Paid to", "For", "By", "₹"]);
    assert.deepEqual(headers(may({}, NOW, "2021-06")), ["Voucher", "Date", "For", "By", "₹"]);
  });
});

describe("budget, deposits and unpaid bills", () => {
  const budget = { lines: { [budgetKey("exp:Repairs")]: 6000, [budgetKey("exp:Salary")]: 6000, [budgetKey("inc:Bank Interest")]: 100 } };
  const provision = { date: at(31, 3, 2022), narration: "", lines: [{ account: "exp:Audit Fees", debit: 900, credit: 0 }, { account: "payables", debit: 0, credit: 900 }] };

  it("says how much of the budget is used by then, and which heads are ahead of the year", () => {
    const f = may({ year: { budget, journals: { j: provision } } });
    // Repairs 1,200, Salary 500, the electric bill of April 400, the audit with its tax 2,500.
    assert.deepEqual(f.budget, {
      total: 12000, spent: 4600, gone: 2, ahead: [{ name: "Repairs", percent: 20 }],
      unplanned: [{ name: "Audit Fees", amount: 2500 }, { name: "Electric Bill", amount: 400 }],
    });
    assert.equal(facts(f)["Budget used so far"], "₹4,600.00 of ₹12,000.00 (38%), with 2 of 12 months gone\nMore than their share of the year: Repairs 20%\nNot in the budget: Audit Fees ₹2,500.00; Electric Bill ₹400.00");
    assert.equal(may().budget, null);
  });
  it("comes to the final accounts of the year in March", () => {
    const data = load({ year: { budget, journals: { j: provision } } });
    const books = accountsOfYear(data.year, data.transactions, data, chart, NOW);
    assert.equal(monthFigures(data, "2022-03", NOW).budget.spent, books.totalExpenditure);
  });
  it("names the deposits that mature within 60 days, and those that should have been closed", () => {
    const deposit = (number, maturityDate, more = {}) => ({ id: number, bank: "First Sample Bank", number, principal: 5000, rate: 7, startDate: at(1, 1), maturityDate, payout: "cumulative", status: "active", ...more });
    const fds = [
      deposit("later", at(31, 7)), deposit("soon", at(30, 7)), deposit("over", at(20, 5)),
      deposit("closed", at(20, 5), { status: "closed", closedOn: at(21, 5) }), deposit("then", at(5, 6), { status: "closed", closedOn: at(5, 6) }),
    ];
    const f = may({ fds });
    assert.deepEqual(f.deposits.map((d) => d.number), ["over", "then", "soon"]);
    const line = facts(f)["Deposits maturing in 60 days"].split("\n");
    assert.equal(line[0], "First Sample Bank, receipt no. over: ₹5,000.00 on 20/05/2021 – renew or close it");
    assert.equal(line[2], "First Sample Bank, receipt no. soon: ₹5,000.00 on 30/07/2021");
    assert.equal(facts(may({ fds: [deposit("later", at(31, 7))] }))["Deposits maturing in 60 days"], "None");
    assert.equal(may().deposits, null);
  });
  it("lists what the books know to be unpaid, and leaves a line for the rest", () => {
    const openingBalances = { o: { account: "payables", head: "exp:Water Bill", amount: 800 } };
    const f = may({ year: { openingBalances, journals: { j: provision } } });
    assert.deepEqual(f.unpaid, [{ name: "Water Bill (last year's)", amount: 800 }, { name: "Tax deducted (TDS), to pay to the government", amount: 250 }]);
    const shown = facts(f);
    assert.equal(shown["Still to be paid, as per the books"], "Water Bill (last year's) ₹800.00; Tax deducted (TDS), to pay to the government ₹250.00");
    assert.equal(shown["Other bills not paid yet"], "");
    const march = monthFigures(load({ year: { openingBalances, journals: { j: provision } } }), "2022-03", NOW).unpaid;
    assert.deepEqual(march.map((u) => [u.name, u.amount]).slice(0, 2), [["Water Bill (last year's)", 800], ["Audit Fees", 900]]);
  });
  it("has nothing but that line for a society without any of it", () => {
    const f = may({ year: { demands: null, memberDues: {}, bankOpeningBalance: 0, bankOpenings: null, cashOpeningBalance: 0 }, members: [], transactions: [], chart: {}, vendors: [] });
    assert.deepEqual(facts(f), { "Bills not paid yet": "" });
    assert.deepEqual(f.money.map((m) => [m.opening, m.closing]), [[0, 0], [0, 0]]);
  });
});
