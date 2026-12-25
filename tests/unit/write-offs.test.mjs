// Members' dues written off (src/lib/writeOffs.ts): out of the member's own
// ledger and out of the books, by the same amount. Names and amounts are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { buildAccounts, closingAsOpening } from "../../src/lib/accounts.ts";
import { BAD_DEBTS_FUND } from "../../src/lib/badDebts.ts";
import { buildFinalStatements } from "../../src/lib/finalStatements.ts";
import { formatMoney } from "../../src/lib/format.ts";
import { addDuesSummarySheet, addFlatSummarySheet, addMemberStatementSheet } from "../../src/lib/ledgerExcel.ts";
import { duesSummaryTable, flatSummaryTable, memberStatementTable } from "../../src/lib/ledgerWord.ts";
import { buildFlatStatements, buildYearStatements, membersCarriedForward } from "../../src/lib/memberDues.ts";
import { dueOn } from "../../src/lib/memberPortal.ts";
import { buildPublicStatement } from "../../src/lib/publicStatement.ts";
import { ageDues, buildBill, buildDemandRegister, buildDuesControl, duesByHead } from "../../src/lib/reports.ts";
import { buildTallyBooks } from "../../src/lib/tally.ts";
import { INTEREST_GIVEN_UP, WRITE_OFF_EXPENSE, badDebtReserve, balanceOn, generalReserve, mostToWriteOff, writeOffLines, writeOffProblem, writtenOffTooMuch } from "../../src/lib/writeOffs.ts";
import { membersContributionTable, membersDuesTable } from "../../src/lib/yearEndReport.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const NOW = at(1, 5, 2026);
const YEAR = "2020-2021";
const FUND = "fund:bd";
const CHART = { funds: { bd: { name: BAD_DEBTS_FUND, kind: "other" } } };
const MEMBERS = [
  { id: "a", name: "Member A", wing: "Z", flatNumber: "1" },
  { id: "b", name: "Member B", wing: "Z", flatNumber: "2" },
];
const MONTHLY = [{ id: "m", name: "Maintenance", frequency: "monthly", mode: "same", amount: 90, memberAmounts: {}, dueDate: null, incomeHead: "Member Contribution A/C", order: 0 }];
const INTEREST = { rate: 12, graceDays: 15, fromDate: null, applyTo: "dues-first", resolution: "" };

const writeOff = (date, lines) => ({ date, lines, meetingDate: at(9, 8, 2020), resolution: "4", certificate: "C-7", createdAt: 1, byEmail: "a@example.com" });
const outOf = (date, amount, account = WRITE_OFF_EXPENSE) => writeOff(date, [{ account, amount }]);
const paid = (id, date, amount, memberId = "a") => ({ id, date, amount, transactionType: "income", type: "credit", memberId, memberName: "", incomeType: "Member Contribution A/C", paymentMethod: "bank", receiptNumber: id });
const dues = (a, writeOffs, b = 0) => ({ a: { openingDue: a, ...(writeOffs ? { writeOffs } : {}) }, b: { openingDue: b } });
const statementsOf = ({ memberDues, demands = [], transactions = [], interest = null, members = MEMBERS, now = NOW }) =>
  buildYearStatements({ members, yearLabel: YEAR, demands, memberDues, transactions, interest, now });
const booksOf = ({ statements, demands = [], transactions = [], opening = {}, journals = {}, chart = CHART, now = NOW }) =>
  buildAccounts({ yearStart: at(1, 4, 2020), yearEnd: at(1, 4, 2021), now, bankOpening: 8000, cashOpening: 0, transactions, statements, demands, chart, opening, journals });
const holding = (amount) => ({ o1: { account: FUND, amount } });

describe("the member's own ledger", () => {
  const memberDues = dues(6100, { w: outOf(at(20, 8, 2020), 6000) });
  const st = statementsOf({ memberDues, demands: MONTHLY, transactions: [paid("r1", at(5, 9, 2020), 90)] }).get("a");
  const row = st.rows.find((r) => r.kind === "write-off");

  it("goes down from that day, and it isn't counted as paid", () => {
    assert.equal(balanceOn(st, at(19, 8, 2020)), 6100 + 5 * 90);
    assert.equal(balanceOn(st, at(20, 8, 2020)), 100 + 5 * 90);
    assert.equal(row.credit, 6000);
    assert.equal(st.writtenOff, 6000);
    assert.equal(st.netPaid, 90);
    assert.equal(st.closingDue, 6100 + 12 * 90 - 90 - 6000);
    assert.equal(row.particulars, "Dues written off (general body meeting 09/08/2020, resolution 4; auditor's certificate C-7)");
  });

  it("is owed again once it is undone, and rubbish is left out", () => {
    const before = statementsOf({ memberDues: dues(6100), demands: MONTHLY }).get("a");
    const undone = statementsOf({ memberDues: dues(6100, {}), demands: MONTHLY }).get("a");
    assert.deepEqual(undone.rows, before.rows);
    const odd = { x: outOf(null, 10), y: writeOff(at(1, 5, 2020), undefined), z: writeOff(at(1, 5, 2020), [{ account: "", amount: 5 }, { account: FUND, amount: -5 }]) };
    assert.equal(statementsOf({ memberDues: dues(6100, odd), demands: MONTHLY }).get("a").closingDue, before.closingDue);
  });

  it("carries into next year's opening dues", () => {
    const all = statementsOf({ memberDues: dues(6100, { w: outOf(at(31, 3, 2021), 6100) }, 250) });
    const next = membersCarriedForward(MEMBERS, "2021-2022", all);
    assert.equal(next.dues.a.openingDue, 0);
    assert.equal(next.dues.b.openingDue, 250);
  });

  it("shows in the flat's ledger too", () => {
    const flat = buildFlatStatements([...statementsOf({ memberDues, demands: MONTHLY }).values()], NOW)[0];
    assert.equal(flat.writtenOff, 6000);
    assert.equal(flat.closingDue, 6100 + 12 * 90 - 6000);
    assert.equal(flat.paymentTotal, 0);
  });

  it("is marked in the copy the member opens, which owes the same", () => {
    const society = { name: "Test Society", address: "", registrationNo: "", upiId: "", bankAccountName: "" };
    const copy = buildPublicStatement({ societyId: "s", yearId: "y", yearLabel: YEAR, society, paymentLines: [], statement: st, location: "Z - 1", by: "a@example.com", now: NOW });
    assert.deepEqual(copy.rows.filter((r) => r.w).map((r) => [r.d, r.cr]), [[at(20, 8, 2020), 6000]]);
    assert.equal(dueOn(copy, NOW), st.closingDue);
  });
});

describe("interest on what is written off", () => {
  const run = (writeOffs, extra = {}) => statementsOf({ memberDues: dues(7300, writeOffs), interest: INTEREST, ...extra }).get("a");
  const charged = (st) => st.rows.filter((r) => r.headId === "interest");

  it("stops: all of it given up in the middle of a month leaves nothing", () => {
    const plain = run();
    const on = at(17, 8, 2020);
    const st = run({ w: outOf(on, mostToWriteOff(plain, on)) });
    assert.equal(st.closingDue, 0);
    assert.equal(st.closingInterestDue, 0);
    assert.equal(charged(st).length, 4, "April to July only");
  });

  it("the last day's balance has the month's interest in it, and all of it goes", () => {
    const plain = run();
    const st = run({ w: outOf(at(31, 3, 2021), plain.closingDue) });
    assert.equal(st.interestTotal, plain.interestTotal);
    assert.equal(st.closingDue, 0);
  });

  it("written off today, on the last day of a month: that month's interest doesn't come tomorrow", () => {
    const today = at(31, 8, 2020);
    const now = today + 3600000;
    const most = mostToWriteOff(run(undefined, { now }), today);
    assert.equal(run({ w: outOf(today, most) }, { now }).dueAsOfToday, 0);
    assert.equal(run({ w: outOf(today, most) }, { now: at(2, 9, 2020) }).dueAsOfToday, 0);
    assert.equal(run({ w: outOf(today, most) }).closingDue, 0);
  });

  it("goes on for the part that is still owed", () => {
    const st = run({ w: outOf(at(30, 9, 2020), 3650) });
    const after = (x) => charged(x).filter((r) => r.date > at(1, 10, 2020)).reduce((s, r) => s + r.debit, 0);
    assert.ok(Math.abs(after(st) - after(run()) / 2) <= 1, `${after(st)} of ${after(run())}`);
  });

  it("new bills are charged as before", () => {
    const on = at(17, 8, 2020);
    const plain = run(undefined, { demands: MONTHLY });
    const st = run({ w: outOf(on, balanceOn(plain, on)) }, { demands: MONTHLY });
    assert.equal(balanceOn(st, on), 0);
    assert.equal(st.closingDue, 7 * 90 + charged(st).filter((r) => r.date > on).reduce((s, r) => s + r.debit, 0));
  });
});

describe("how much can be written off", () => {
  it("not what was paid later", () => {
    const st = statementsOf({ memberDues: dues(5000), transactions: [paid("r1", at(5, 9, 2020), 1200)] }).get("a");
    assert.equal(mostToWriteOff(st, at(20, 8, 2020)), 3800);
    assert.equal(mostToWriteOff(st, at(5, 9, 2020)), 3800);
    assert.equal(balanceOn(st, at(20, 8, 2020)), 5000);
    assert.equal(mostToWriteOff(statementsOf({ memberDues: dues(-300) }).get("a"), at(20, 8, 2020)), 0);
  });

  it("with interest and a later payment, never ends in an advance", () => {
    const input = { memberDues: dues(5000), interest: INTEREST, transactions: [paid("r1", at(5, 11, 2020), 1200)] };
    const on = at(20, 8, 2020);
    const most = mostToWriteOff(statementsOf(input).get("a"), on);
    assert.ok(most > 3600 && most < 5300, String(most));
    assert.ok(statementsOf({ ...input, memberDues: dues(5000, { w: outOf(on, most) }) }).get("a").closingDue >= 0);
  });

  it("too much is noticed when the interest that was in it is lowered or turned off", () => {
    const on = at(20, 8, 2020);
    const all = mostToWriteOff(statementsOf({ memberDues: dues(5000), interest: INTEREST }).get("a"), on);
    const memberDues = dues(5000, { w: outOf(on, all) });
    const found = (interest) => writtenOffTooMuch(statementsOf({ memberDues, interest }).values());
    assert.deepEqual(found(INTEREST), []);
    assert.deepEqual(found(null), [`Member A: ${formatMoney(all)} was written off, only ${formatMoney(5000)} is owed by then`]);
    assert.equal(found({ ...INTEREST, rate: 6 }).length, 1);
    const off = { w: { ...outOf(on, 200, INTEREST_GIVEN_UP), interestOnly: true } };
    assert.deepEqual(writtenOffTooMuch(statementsOf({ memberDues: dues(5000, off) }).values()), [], "interest let off is another question");
  });

  it("a seller who left still owing; with the flat's dues taken over, only the buyer's", () => {
    const pair = (transferBalance) => [
      { id: "a", name: "Seller", flatNumber: "1", exitDate: at(10, 7, 2020), nextMemberId: "b" },
      { id: "b", name: "Buyer", flatNumber: "1", joinDate: at(10, 7, 2020), previousMemberId: "a", transferBalance },
    ];
    const on = at(20, 8, 2020);
    const settle = statementsOf({ members: pair("settle"), memberDues: dues(5000) });
    assert.equal(mostToWriteOff(settle.get("a"), on), 5000);
    const after = statementsOf({ members: pair("settle"), memberDues: dues(5000, { w: outOf(on, 5000) }), interest: INTEREST });
    assert.ok(after.get("a").closingDue > 0, "the interest up to the sale is still owed");
    assert.equal(after.get("b").closingDue, 0);
    const carry = statementsOf({ members: pair("carry"), memberDues: dues(5000) });
    assert.equal(mostToWriteOff(carry.get("a"), on), 0);
    assert.equal(mostToWriteOff(carry.get("b"), on), 5000);
    // Written off before the sale, the buyer takes over what is left.
    const early = statementsOf({ members: pair("carry"), memberDues: dues(5000, { w: outOf(at(1, 6, 2020), 4000) }), interest: INTEREST });
    assert.equal(early.get("a").closingDue, 0);
    assert.ok(early.get("b").closingDue >= 1000 && early.get("b").closingDue < 1300);
  });
});

describe("the final accounts", () => {
  const amount = 5000;
  const lines = (reserve) => writeOffLines(amount, reserve, WRITE_OFF_EXPENSE);
  const run = (writeOffs, opening = holding(3400)) => {
    const statements = statementsOf({ memberDues: dues(6100, writeOffs, 700), demands: MONTHLY });
    return { statements, accounts: booksOf({ statements, demands: MONTHLY, opening }) };
  };

  it("take it out of the reserve first, the rest is this year's expenditure", () => {
    const before = run();
    const reserve = badDebtReserve(before.accounts, CHART);
    assert.deepEqual(reserve, { account: FUND, name: BAD_DEBTS_FUND, holds: 3400 });
    assert.deepEqual(lines(reserve), [{ account: FUND, amount: 3400 }, { account: WRITE_OFF_EXPENSE, amount: 1600 }]);
    const { accounts, statements } = run({ w: writeOff(at(20, 8, 2020), lines(reserve)) });
    assert.equal(accounts.members.unlinked, 0);
    assert.equal(accounts.members.dues, before.accounts.members.dues - amount);
    assert.equal(accounts.totalAssets, accounts.totalLiabilities);
    assert.equal(accounts.balances.get(FUND).closing, 0);
    assert.equal(accounts.expenditure.find((l) => l.account === WRITE_OFF_EXPENSE).amount, 1600);
    assert.equal(accounts.surplus, before.accounts.surplus - 1600);
    ["bank", "cash"].forEach((a) => assert.equal(accounts.balances.get(a).closing, before.accounts.balances.get(a).closing, a));
    assert.ok(!accounts.checks.some((c) => /linked|more was taken/i.test(c.text)));
    const printed = buildFinalStatements({ accounts, statements, year: { id: "y", year: YEAR }, transactions: [], demands: MONTHLY, chart: CHART });
    for (const s of Object.values(printed)) assert.equal(s.left.total, s.right.total, `${s.name} agrees`);
    assert.match(accounts.postings.find((p) => p.source === "write-off").narration, /^Dues written off – Z - 1 Member A$/);
  });

  it("leave next year what is left", () => {
    const { accounts } = run({ w: writeOff(at(20, 8, 2020), [{ account: FUND, amount: 700 }]) });
    assert.deepEqual(closingAsOpening(accounts).map((i) => [i.account, i.amount]), [[FUND, 2700]]);
  });

  it("all of it is expenditure when nothing is kept for bad debts", () => {
    const none = booksOf({ statements: statementsOf({ memberDues: dues(6100) }), chart: {} });
    assert.equal(badDebtReserve(none, {}), null);
    assert.deepEqual(lines(null), [{ account: WRITE_OFF_EXPENSE, amount }]);
  });

  it("or the Reserve Fund bears the rest", () => {
    const opening = { ...holding(3400), o2: { account: "reserveFund", amount: 2600 } };
    const general = generalReserve(run(undefined, opening).accounts, CHART);
    assert.equal(general.holds, 2600);
    const { accounts } = run({ w: writeOff(at(20, 8, 2020), writeOffLines(amount, { account: FUND, name: "", holds: 3400 }, general.account)) }, opening);
    assert.equal(accounts.balances.get("reserveFund").closing, -1000);
    assert.ok(!accounts.expenditure.some((l) => l.account === WRITE_OFF_EXPENSE));
    assert.equal(accounts.totalAssets, accounts.totalLiabilities);
  });

  it("say so when the reserve doesn't hold what was taken from it", () => {
    const { accounts } = run({ w: writeOff(at(20, 8, 2020), [{ account: FUND, amount: 4300 }]) });
    assert.ok(accounts.checks.some((c) => c.tone === "warning" && c.text.includes("₹900.00 more was taken out of")));
  });

  it("wait for the day in a year still running", () => {
    const now = at(1, 8, 2020);
    const statements = statementsOf({ memberDues: dues(6100, { w: outOf(at(20, 8, 2020), 6100) }), now });
    const accounts = booksOf({ statements, now });
    assert.equal(accounts.members.dues, 6100);
    assert.equal(accounts.members.unlinked, 0);
  });
});

describe("reports and files", () => {
  const transactions = [paid("r1", at(5, 9, 2020), 400)];
  const statements = statementsOf({ memberDues: dues(6100, { w: outOf(at(20, 8, 2020), 6000) }, 700), demands: MONTHLY, transactions });
  const list = [...statements.values()];
  const st = statements.get("a");
  const h = { society: "Test society", yearLabel: YEAR, start: at(1, 4, 2020), asOf: at(31, 3, 2021) };
  const asOf = at(1, 4, 2021) - 1;

  it("the arrears lists have only what is still owed", () => {
    assert.equal(ageDues(st, YEAR, asOf).total, st.closingDue);
    assert.equal(ageDues(st, YEAR, asOf).buckets.broughtForward, 0, "the old debt is what was given up");
    const heads = duesByHead(list, MONTHLY, true);
    assert.equal(heads.reduce((s, x) => s + x.amount, 0), list.reduce((s, x) => s + x.closingDue, 0));
    const bill = buildBill({ statement: st, billDate: at(1, 10, 2020), serial: 1, yearLabel: YEAR, demands: MONTHLY, interest: { ...INTEREST, rate: 0 }, now: NOW });
    assert.equal(bill.previousBalance, 100 + 6 * 90 - 400);
  });

  it("the dues accounts add up", () => {
    const control = buildDuesControl({ statements: list, members: MEMBERS, transactions, demands: MONTHLY, asOf });
    assert.equal(control.writtenOff, 6000);
    assert.equal(control.receipts, 400);
    assert.equal(control.transfersNet, 0);
    assert.equal(control.closingNet, control.closingArrears - control.closingAdvance);
    assert.equal(control.difference, 0);
    const register = buildDemandRegister(list, YEAR, NOW);
    assert.equal(register.rows.at(-1).closing, list.reduce((s, x) => s + x.closingDue, 0));
    assert.equal(register.rows.reduce((s, r) => s + r.received, 0), 400);
  });

  it("Print all: a column of its own, only when there is one", () => {
    const table = membersDuesTable(list, true, h);
    const col = table.columns.findIndex((c) => c.header.startsWith("Written off"));
    assert.equal(table.rows[0][col], 6000);
    assert.equal(table.footer[0][col], 6000);
    assert.equal(table.rows[0].length, table.columns.length);
    const without = membersDuesTable([...statementsOf({ memberDues: dues(6100), demands: MONTHLY }).values()], true, h);
    assert.ok(!without.columns.some((c) => c.header.startsWith("Written off")));
    const worked = membersContributionTable(list, true, h);
    assert.ok(worked.rows.some(([label, amount]) => label === "Add: Dues written off, which nobody paid" && amount === 6000));
    assert.ok(!worked.rows.some(([label]) => /other adjustments/i.test(label)));
  });

  it("the Word and Excel files", () => {
    const flats = buildFlatStatements(list, NOW);
    for (const table of [duesSummaryTable(list, "Test society", YEAR), flatSummaryTable(flats, "Test society", YEAR)]) {
      const col = table.columns.findIndex((c) => c.header.startsWith("Written off"));
      assert.equal(table.rows[0][col], 6000);
      [...table.rows, ...table.footer].forEach((r) => assert.equal(r.length, table.columns.length));
    }
    assert.ok(memberStatementTable(st, "Test society", YEAR).rows.some((r) => String(r[2]).startsWith("Dues written off") && r[4] === 6000));

    const book = new ExcelJS.Workbook();
    const input = { societyName: "Test society", yearLabel: YEAR };
    addMemberStatementSheet(book, { ...input, sheetName: "a", statement: st });
    addDuesSummarySheet(book, { ...input, statements: list });
    addFlatSummarySheet(book, { ...input, flats });
    for (const [name, closing] of [["Dues Summary", st.closingDue], ["Flat Summary", st.closingDue]]) {
      const sheet = book.getWorksheet(name);
      let head;
      sheet.eachRow((r) => (head = head || (r.values.includes("Written off (₹)") ? r : undefined)));
      const col = head.values.indexOf("Written off (₹)");
      assert.equal(head.getCell(col + 1).value, "Closing (₹)", name);
      const first = sheet.getRow(head.number + 1);
      assert.equal(first.getCell(col).value, 6000, name);
      assert.equal(first.getCell(col + 1).value, closing, name);
      const total = sheet.getRow(head.number + 1 + (name === "Dues Summary" ? list.length : flats.length));
      assert.equal(total.getCell(col).value, 6000, name);
    }
    const plain = new ExcelJS.Workbook();
    addDuesSummarySheet(plain, { ...input, statements: [...statementsOf({ memberDues: dues(6100), demands: MONTHLY }).values()] });
    plain.getWorksheet("Dues Summary").eachRow((r) => assert.ok(!r.values.includes("Written off (₹)")));
  });

  it("the Tally export: a journal against the member's own ledger", () => {
    const accounts = booksOf({ statements, demands: MONTHLY, transactions });
    const books = buildTallyBooks({
      result: accounts, chart: CHART, demands: MONTHLY, statements, transactions, bankLedgers: { bank: "Bank" },
      memberLedger: (s) => `${s.member.flatNumber} ${s.member.name}`, yearStart: at(1, 4, 2020),
    });
    const voucher = books.vouchers.find((v) => v.narration.startsWith("Dues written off"));
    assert.equal(voucher.type, "Journal");
    assert.deepEqual(voucher.lines, [{ ledger: "Bad debts written off", amount: 6000 }, { ledger: "1 Member A", amount: -6000 }]);
    assert.deepEqual(books.warnings, []);
    assert.ok(!books.ledgers.some((l) => /not linked/.test(l.name)));
  });
});

describe("what the form asks for", () => {
  const year = { most: 5000, start: at(1, 4, 2020), end: at(1, 4, 2021), now: NOW, label: `FY ${YEAR}` };
  const form = { date: at(20, 8, 2020), amount: 5000, meetingDate: at(9, 8, 2020), certificate: "C-7" };
  const says = (change, words, at = year) => assert.match(writeOffProblem({ ...form, ...change }, at), words);

  it("the general body, the auditor, a day of the year and an amount that is owed", () => {
    assert.equal(writeOffProblem(form, year), "");
    says({ meetingDate: null }, /general body meeting/);
    says({ meetingDate: NOW + 1 }, /in the future/);
    says({ certificate: "  " }, /auditor's certificate/);
    says({ date: null }, /within FY 2020-2021/);
    says({ date: at(1, 4, 2021) }, /within FY 2020-2021/);
    says({ date: at(20, 8, 2020) }, /in the future/, { ...year, now: at(10, 8, 2020) });
    says({ amount: 0 }, /Enter the amount/);
    says({ amount: 5000.01 }, /more than can be written off/);
  });
});
