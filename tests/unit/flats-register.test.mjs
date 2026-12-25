// Every flat, month by month (src/lib/flatsRegister.ts): each member's old
// dues, bills by charge, interest, receipts and balance for a month or the
// whole year, against the member's account, the demand register and the list
// of members' dues of the year-end report. All names and amounts are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { flatsRegister, registerPaper, registerSheet, registerTable } from "../../src/lib/flatsRegister.ts";
import { buildDemandRegister, yearMonths } from "../../src/lib/reports.ts";
import { normaliseSociety } from "../../src/lib/society.ts";
import { memberDuesLines } from "../../src/lib/yearEndReport.ts";
import { statementsOfYear } from "../../src/lib/yearBooks.ts";

const at = (d, m, y = 2021) => new Date(y, m - 1, d).getTime();
const NOW = at(1, 6, 2023);
const received = (id, date, amount, memberId, more = {}) => ({
  id, yearId: "y", date, amount, transactionType: "income", type: "credit", incomeType: "Member Contribution A/C", paymentMethod: "bank", memberId, receiptNumber: id, ...more,
});
const flat = (id, name, flatNumber, more = {}) => ({ id, name, wing: "A", flatNumber, ...more });
const members = [
  flat("m1", "Asha Demo", "1"),
  flat("m2", "Bharat Demo", "2", { exitDate: at(10, 6), nextMemberId: "m4" }),
  flat("m4", "Dinesh Demo", "2", { joinDate: at(10, 6), previousMemberId: "m2", transferBalance: "carry" }),
  flat("m3", "Charu Demo", "3"),
];
const transactions = [
  received("11", at(5, 4), 1000, "m1"),
  // With three months of the yearly bill, as the flat is sold in June.
  received("12", at(6, 4), 1150, "m2"),
  received("13", at(7, 5), 500, "m1"),
  received("14", at(9, 5), 700, "m1", { paymentMethod: "cheque", chequeNumber: "301" }),
  received("back", at(20, 5), 700, "m1", { type: "debit", receiptNumber: "14", bounceOf: "14", paymentMethod: "cheque", chequeNumber: "301" }),
  { id: "ref", yearId: "y", date: at(25, 5), amount: 300, transactionType: "expense", type: "debit", expenseType: "Advance Return", paymentMethod: "bank", memberId: "m3" },
  received("15", at(8, 7), 2000, "m4"),
];
const year = {
  id: "y",
  year: "2021-2022",
  demands: {
    h1: { name: "Maintenance", frequency: "monthly", mode: "same", amount: 1000, order: 0 },
    h2: { name: "Sinking Fund", frequency: "yearly", mode: "same", amount: 600, order: 1 },
  },
  memberDues: {
    m1: { openingDue: 1500, writeOffs: { w1: { date: at(28, 5), lines: [{ account: "exp:Bad debts written off", amount: 200 }], meetingDate: at(20, 5), certificate: "1" } } },
    m3: { openingDue: -5000 },
  },
};
const society = normaliseSociety({ name: "Sample Society" });
const load = ({ year: more = {}, members: who = members, transactions: entries = transactions } = {}) => {
  const y = { ...year, ...more };
  return { society, yearLabel: y.year, members: who, statements: statementsOfYear(y, who, entries).statements };
};
const register = (month, data = {}, now = NOW) => flatsRegister(load(data), month, now);
const cents = (n) => Math.round(n * 100) / 100 || 0;
const sum = (lines, of) => cents(lines.reduce((s, l) => s + of(l), 0));
const billed = (l) => Object.values(l.charges).reduce((s, n) => s + n, 0) + l.interest;

describe("one month", () => {
  it("has a line for each member: old dues, bills, receipts, balance", () => {
    const { lines, heads, label } = register(at(1, 5));
    assert.equal(label, "May 2021");
    assert.deepEqual(heads, [{ id: "h1", name: "Maintenance" }], "only what is billed in the month");
    assert.deepEqual(lines, [
      { memberId: "m1", flat: "A - 1", name: "Asha Demo", opening: 2100, charges: { h1: 1000 }, interest: 0, total: 3100, received: 500, receipts: ["13", "14 (returned)"], paidBack: 0, waived: 200, moved: 0, closing: 2400 },
      { memberId: "m2", flat: "A - 2", name: "Bharat Demo", opening: 0, charges: { h1: 1000 }, interest: 0, total: 1000, received: 0, receipts: [], paidBack: 0, waived: 0, moved: 0, closing: 1000 },
      { memberId: "m3", flat: "A - 3", name: "Charu Demo", opening: -3400, charges: { h1: 1000 }, interest: 0, total: -2400, received: 0, receipts: [], paidBack: 300, waived: 0, moved: 0, closing: -2100 },
    ]);
  });
  it("opens with the balances of the month before, and the last one closes with the members' accounts", () => {
    const data = load();
    const months = yearMonths(year.year).map((m) => flatsRegister(data, m, NOW));
    assert.equal(months.length, 12);
    const balances = (r, key) => Object.fromEntries(r.lines.filter((l) => l[key]).map((l) => [l.name.replace(/ \(.*/, ""), l[key]]));
    months.slice(1).forEach((r, i) => assert.deepEqual(balances(r, "opening"), balances(months[i], "closing"), r.label));
    assert.deepEqual(balances(months[11], "closing"), Object.fromEntries([...data.statements.values()].filter((s) => s.closingDue).map((s) => [s.member.name, s.closingDue])));
  });
  it("comes to what the demand register has for the month", () => {
    const data = load({ year: { interest: { rate: 12, graceDays: 0 } } });
    const { rows } = buildDemandRegister([...data.statements.values()], year.year, NOW);
    rows.forEach((row) => {
      const { lines } = flatsRegister(data, row.month, NOW);
      assert.equal(sum(lines, billed), row.total);
      assert.equal(sum(lines, (l) => l.interest), row.interest);
      assert.equal(sum(lines, (l) => l.received), row.received);
      assert.equal(sum(lines, (l) => l.paidBack - l.waived + l.moved), cents(row.other || 0));
      assert.equal(sum(lines, (l) => l.closing), row.closing);
    });
    assert.ok(rows.some((r) => r.interest > 0));
  });
  it("still running goes up to today; one to come is not shown", () => {
    const { to, lines } = register(at(1, 5), {}, at(8, 5));
    assert.equal(to, at(8, 5));
    assert.deepEqual(lines[0].receipts, ["13"]);
    assert.equal(lines[0].closing, 2600);
    assert.equal(register(at(1, 6), {}, at(8, 5)), null);
  });
});

describe("the whole year", () => {
  it("is the members' dues of the year-end report, line by line", () => {
    const data = load();
    const { lines, label } = flatsRegister(data, "year", NOW);
    assert.equal(label, "FY 2021-2022");
    const report = memberDuesLines(members.map((m) => data.statements.get(m.id)), true);
    assert.deepEqual(
      lines.map((l) => [l.flat, l.opening, cents(billed(l)), cents(l.received - l.paidBack), l.waived, l.moved, l.closing]),
      report.map((l) => [l.flat, l.opening, l.charged, l.received, l.writtenOff, l.moved, l.closing]),
    );
    assert.deepEqual(lines[0].receipts, ["11", "13", "14 (returned)"]);
  });
  it("still running is as on today", () => {
    const data = load();
    const { lines } = flatsRegister(data, "year", at(12, 5));
    assert.deepEqual(lines.map((l) => l.closing), [1900, 1000, -2400]);
  });
});

describe("a flat sold in the year", () => {
  it("keeps a line for each member, with what went over to the buyer", () => {
    const { lines } = register(at(1, 6));
    const [seller, buyer] = lines.filter((l) => l.flat === "A - 2");
    assert.deepEqual([seller.name, seller.opening, seller.moved, seller.closing], ["Bharat Demo (till Jun 2021)", 1000, -2000, 0]);
    assert.deepEqual([buyer.name, buyer.opening, buyer.moved, buyer.closing], ["Dinesh Demo (from Jul 2021)", 0, 2000, 2000]);
    assert.ok(registerTable(register(at(1, 6))).columns.some((c) => c.header === "Moved with the flat"));
  });
  it("shows each of them only while there is something to show", () => {
    assert.deepEqual(register(at(1, 5)).lines.map((l) => l.name), ["Asha Demo", "Bharat Demo", "Charu Demo"]);
    assert.deepEqual(register(at(1, 7)).lines.map((l) => l.name), ["Asha Demo", "Dinesh Demo", "Charu Demo"]);
  });
});

describe("the table", () => {
  const header = (table) => table.columns.map((c) => c.header);
  it("has the receipt numbers beside the money, and columns only for what there was", () => {
    const table = registerTable(register(at(1, 5)));
    assert.deepEqual(header(table), ["Flat", "Member", "Old dues", "Maintenance", "Total to pay", "Received", "Receipt no.", "Advance paid back", "Written off", "Balance"]);
    assert.deepEqual(table.rows[1], ["A - 2", "Bharat Demo", null, 1000, 1000, null, "", null, null, 1000]);
    assert.deepEqual(table.footer, [["Total", "3 members", -1300, 3000, 1700, 500, "", 300, 200, 1300]]);
    assert.deepEqual(table.notes, [
      "On 31/05/2021, 2 members owed ₹3,400.00 and 1 member had paid ₹2,100.00 in advance (shown with a minus).",
      "Received: less the cheques that came back.",
      "A bill for several months is counted in full from its first day, also for the months still to come.",
    ]);
  });
  it("puts the smallest of many charges together, so that the lines still add up", () => {
    const demands = Object.fromEntries([1000, 50, 300, 20, 100, 70, 200, 10].map((amount, i) => [`h${i}`, { name: `Charge ${i}`, frequency: "monthly", mode: "same", amount, order: i }]));
    const table = registerTable(register(at(1, 4), { year: { demands } }));
    assert.deepEqual(header(table).slice(3, 10), ["Charge 0", "Charge 2", "Charge 4", "Charge 5", "Charge 6", "Other charges", "Total to pay"]);
    assert.deepEqual(table.rows[0].slice(2, 10), [1500, 1000, 300, 100, 70, 200, 80, 3250]);
    assert.ok(table.notes.includes("Other charges: Charge 1, Charge 3, Charge 7."));
    const six = registerTable(register(at(1, 4), { year: { demands: Object.fromEntries(Object.entries(demands).slice(0, 6)) } }));
    assert.deepEqual(header(six).slice(3, 9), [0, 1, 2, 3, 4, 5].map((i) => `Charge ${i}`));
  });
  it("never gets more columns than fit on the page", () => {
    const demands = Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((i) => [`h${i}`, { name: `Charge ${i}`, frequency: "monthly", mode: "same", amount: 100 * i, order: i }]));
    const table = registerTable(register("year", { year: { demands, interest: { rate: 12, graceDays: 0 } } }));
    assert.equal(table.columns.length, 16);
    table.rows.forEach((r) => assert.equal(r.length, 16));
    const amounts = (r) => r.map((n) => (typeof n === "number" ? n : 0));
    table.rows.forEach((r) => {
      const n = amounts(r);
      const total = header(table).indexOf("Total to pay");
      assert.equal(cents(n.slice(2, total).reduce((s, x) => s + x, 0)), n[total], r[1]);
      assert.equal(cents(n[total] - n[total + 1] + n[total + 3] - n[total + 4] + n[total + 5]), n[total + 6], r[1]);
    });
  });
  it("says when a bill is also for months to come", () => {
    const quarterly = { demands: { h1: { name: "Maintenance", frequency: "quarterly", mode: "same", amount: 3000 } } };
    const told = (month) => registerTable(register(month, { year: quarterly })).notes.some((n) => n.startsWith("A bill for several months"));
    assert.deepEqual([told(at(1, 4)), told(at(1, 5)), told(at(1, 6)), told("year")], [true, true, false, false]);
  });
  it("goes sideways on paper, and to Excel with its title", () => {
    const r = register(at(1, 5));
    const paper = registerPaper(r);
    assert.equal(paper.landscape, true);
    assert.equal(paper.subtitle, "May 2021 (01/05/2021 to 31/05/2021) · amounts in ₹");
    assert.deepEqual(registerSheet(r).title, ["Sample Society", "Every flat: billed and received", paper.subtitle]);
    assert.equal(registerSheet(r).sheet, "May 2021");
    assert.equal(registerSheet(register("year")).sheet, "2021-2022");
  });
});

describe("a year with little in it", () => {
  it("without charges shows the old dues and what was paid", () => {
    const { lines, heads } = register("year", { year: { demands: null } });
    assert.deepEqual(heads, []);
    assert.deepEqual([lines[0].opening, lines[0].total, lines[0].received, lines[0].waived, lines[0].closing], [1500, 1500, 1500, 200, -200]);
    const table = registerTable(register("year", { year: { demands: null } }));
    assert.equal(table.notes[0], "On 31/03/2022, nobody owed anything and 3 members had paid ₹8,050.00 in advance (shown with a minus).");
    assert.deepEqual(table.columns.map((c) => c.header).slice(2, 5), ["Old dues", "Total to pay", "Received"]);
  });
  it("without members has no lines, and one that can't be read has nothing", () => {
    assert.deepEqual(register("year", { members: [], transactions: [] }).lines, []);
    assert.equal(register("year", { year: { year: "old" } }), null);
    assert.equal(register("year", {}, at(31, 3)), null);
  });
});
