// The bank check: cheques that take long, come back or were entered late,
// months that are settled, and the bank's file (src/lib/brs.ts,
// src/lib/bankYear.ts). All names and figures are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as brs from "../../src/lib/brs.ts";
import { bankItemsOfYear, reconciliationTable, reconciliationsOn, settledDays, yearsWithoutGap } from "../../src/lib/bankYear.ts";
import { bookOf, entryNumber } from "../../src/lib/books.ts";
import { countedCash } from "../../src/lib/cash.ts";
import { buildAccounts } from "../../src/lib/accounts.ts";
import { buildYearStatements } from "../../src/lib/memberDues.ts";
import { chequesToReturn, returnEntries } from "../../src/lib/returnedCheque.ts";
import { lastReceiptNumber } from "../../src/lib/reports.ts";

const at = (s) => {
  const [d, m, y] = s.split("/").map(Number);
  return new Date(y, m - 1, d).getTime();
};
const end = (s) => at(s) + 86400000 - 1;
const receipt = (id, date, amount, more = {}) => ({
  id, date: at(date), amount, transactionType: "income", type: "credit", paymentMethod: "cheque", memberName: "Asha Demo", receiptNumber: id, ...more,
});
const payment = (id, date, amount, more = {}) => ({
  id, date: at(date), amount, transactionType: "expense", type: "debit", paymentMethod: "cheque", expenseType: "Electric Bill", ...more,
});
const START = at("01/04/2026");
const recon = (entries, asOf, { earlier = [], typed = [], opening = 0, balance = null } = {}) =>
  brs.reconcile({ items: brs.bankItems(entries, earlier, typed, START), openingBalance: opening, asOf: end(asOf), statementBalance: balance });

describe("a cheque the bank returned", () => {
  const pair = [
    receipt("105", "28/10/2026", 2400, { chequeNumber: "000123", bounced: { on: at("10/11/2026"), reversalId: "x" } }),
    receipt("x", "10/11/2026", 2400, { type: "debit", receiptNumber: "105", chequeNumber: "000123", bounceOf: "105" }),
  ];

  it("is on the way until the day it comes back, and nowhere after it", () => {
    assert.deepEqual(recon(pair, "31/10/2026").uncredited.map((i) => i.id), ["105"]);
    const november = recon(pair, "30/11/2026");
    assert.deepEqual([november.unpresented, november.uncredited, november.expectedStatement], [[], [], 0]);
    assert.deepEqual(november.returned.map(brs.returnedWords), ["Asha Demo (receipt 105) · received 28/10/2026, returned 10/11/2026"]);
    assert.deepEqual(recon(pair, "31/12/2026").returned, []);
  });

  it("doesn't put the balance out when only one of the two was marked", () => {
    const credited = [{ ...pair[0], clearedOn: at("30/10/2026") }, pair[1]];
    assert.equal(recon(credited, "31/10/2026").expectedStatement, 2400);
    assert.equal(recon(credited, "30/11/2026").expectedStatement, 0);
    assert.equal(recon([pair[0], { ...pair[1], clearedOn: at("10/11/2026") }], "30/11/2026").expectedStatement, 0);
    assert.equal(recon([pair[0], { ...pair[1], clearedOn: 0 }], "30/11/2026").expectedStatement, 0);
  });

  it("is found by its number when the return was typed by hand", () => {
    const typed = [pair[0], { ...pair[1], bounceOf: undefined, receiptNumber: "106" }];
    const november = recon(typed, "30/11/2026");
    assert.deepEqual([november.unpresented, november.uncredited, november.returned.length], [[], [], 1]);
    // Another amount, or no number: two entries that have nothing to do with each other.
    assert.equal(recon([pair[0], { ...typed[1], amount: 2000 }], "30/11/2026").returned.length, 0);
    assert.equal(recon([{ ...pair[0], chequeNumber: "" }, { ...typed[1], chequeNumber: "" }], "30/11/2026").uncredited.length, 1);
  });

  it("can be one of last year's: this year takes it back", () => {
    const old = receipt("90", "28/03/2026", 5000, { yearId: "last" });
    const back = receipt("b", "03/04/2026", 5000, { type: "debit", receiptNumber: "90", bounceOf: "90" });
    const april = recon([back], "30/04/2026", { earlier: [old], opening: 5000 });
    assert.deepEqual([april.booksBalance, april.expectedStatement, april.uncredited.length, april.unpresented.length], [0, 0, 0, 0]);
    assert.equal(april.returned[0].receipt.id, "90");
    // Credited in March, taken off again in April.
    const credited = recon([back], "30/04/2026", { earlier: [{ ...old, clearedOn: at("30/03/2026") }], opening: 5000 });
    assert.deepEqual([credited.expectedStatement, credited.returned[0].receipt], [0, undefined]);
  });

  it("is one line on the paper of its month", () => {
    const rows = reconciliationTable({ bank: { id: "main", name: "Bank" }, recon: recon(pair, "30/11/2026") }, "Sample Society", false).rows;
    assert.deepEqual(rows.slice(-1)[0], ["", "Asha Demo (receipt 105) · received 28/10/2026, returned 10/11/2026: ₹2,400.00", "000123", null]);
  });
});

describe("money the bank had before the day of its entry", () => {
  it("is shown as entered later, not as missing", () => {
    const r = recon([receipt("7", "01/05/2026", 2400, { paymentMethod: "upi", clearedOn: at("30/04/2026") })], "30/04/2026", { balance: 2400 });
    assert.deepEqual([r.booksBalance, r.enteredLaterTotal, r.expectedStatement, r.difference], [0, 2400, 2400, 0]);
    assert.deepEqual(r.enteredLater.map((i) => i.id), ["7"]);
    const may = recon([receipt("7", "01/05/2026", 2400, { paymentMethod: "upi", clearedOn: at("30/04/2026") })], "31/05/2026");
    assert.deepEqual([may.enteredLater, may.expectedStatement], [[], 2400]);
  });
});

describe("cheques of earlier years", () => {
  const year = (label, more = {}) => ({ year: label, bankOpeningBalance: 0, ...more });
  const compared = { brs: { "2026-04": { balance: 1 } } };
  const old = payment("p1", "20/02/2026", 11750);
  const data = (between, more = {}) => ({
    year: year("2027-2028", more),
    transactions: [],
    previousTransactions: [],
    earlierYears: [
      { year: year("2026-2027", between), entries: [] },
      { year: year("2025-2026", { brsOpening: { o1: { date: at("10/03/2025"), particulars: "Old cheque", amount: 3000, direction: "out" } } }), entries: [old] },
    ],
  });
  const ids = (d) => bankItemsOfYear(d, at("01/04/2027"), "main").map((i) => i.id);

  it("stay on the list until they clear, typed ones too", () => {
    assert.deepEqual(ids(data(compared)), ["o1", "p1"]);
  });
  it("don't all come back from years nobody compared with the bank", () => {
    assert.deepEqual(ids(data({})), []);
  });
  it("count once when they were typed again, and end with the year they were passed in", () => {
    const again = { brsOpening: { n1: { date: at("20/02/2026"), particulars: "Electric bill", amount: 11750, direction: "out" } } };
    assert.deepEqual(ids(data(compared, again)), ["o1", "n1"]);
    const passed = { ...compared, brsOpening: { o1: { date: at("10/03/2025"), particulars: "Old cheque", amount: 3000, direction: "out", clearedOn: at("05/05/2026") } } };
    assert.deepEqual(ids(data(passed)), ["p1"]);
  });
  describe("typed ones that look alike", () => {
    const cheque = (particulars, chequeNumber, more = {}) => ({ date: at("28/03/2025"), particulars, chequeNumber, amount: 2700, direction: "in", ...more });
    /** Next year, after one with these typed items. */
    const after = (typed, own = {}) =>
      ids({
        year: year("2027-2028", { brsOpening: own }),
        transactions: [],
        previousTransactions: [],
        earlierYears: [{ year: year("2026-2027", { ...compared, brsOpening: typed }), entries: [] }],
      });
    const passed = { clearedOn: at("03/05/2026") };

    it("don't stand for each other in the year they were typed", () => {
      assert.deepEqual(after({ a: cheque("Asha Demo", "110011", passed), b: cheque("Bharat Demo", "220022") }), ["b"]);
      assert.deepEqual(after({ a: cheque("Asha Demo", "", passed), b: cheque("Bharat Demo", "") }), ["b"], "without a number too");
    });
    it("are told apart by their numbers when one is typed again or marked later", () => {
      const both = { a: cheque("Asha Demo", "110011"), b: cheque("Bharat Demo", "220022") };
      assert.deepEqual(after(both, { a: cheque("Asha Demo", "110011", { clearedOn: at("03/05/2027") }) }), ["a", "b"]);
      assert.deepEqual(after(both, { n: cheque("Bharat", "0220022", { date: at("29/03/2025") }) }), ["a", "n"]);
      assert.equal(after(both, { n: cheque("Bharat", "") }).length, 2, "one typed again stands for one");
      assert.deepEqual(after(both, { n: cheque("Someone", ""), m: cheque("Asha", "110011") }), ["m", "n"], "the number goes before the day");
    });
  });
  it("leave a year locked before as it was printed", () => {
    assert.deepEqual(ids(data(compared, { lock: { lockedAt: 1 }, chartSnapshot: { defaults: 3 } })), []);
    assert.deepEqual(ids(data(compared, { lock: { lockedAt: 1 }, chartSnapshot: { defaults: 4 } })), ["o1", "p1"]);
  });
  it("are looked for only in years that follow each other", () => {
    const of = (label) => ({ year: { year: label } });
    assert.deepEqual(yearsWithoutGap([of("2026-2027"), of("2025-2026"), of("2023-2024")], at("01/04/2027")).map((y) => y.year.year), ["2026-2027", "2025-2026"]);
  });
  it("reach the checks of the year too", () => {
    const [{ recon: r }] = reconciliationsOn({ ...data(compared), transactions: [payment("n", "05/05/2027", 100, { clearedOn: at("06/05/2027") })] }, {}, at("01/04/2027"), end("31/03/2028"));
    assert.equal(r.unpresentedTotal, 14750);
  });
});

describe("months that are settled", () => {
  const cheque = payment("p1", "28/04/2026", 3000);
  const upi = receipt("7", "10/04/2026", 5000, { paymentMethod: "upi" });
  const last = { year: { year: "2025-2026", lock: { lockedAt: 1 } }, entries: [payment("p0", "20/02/2026", 11750)] };
  const now = (brsOf) => ({ year: { year: "2026-2027", bankOpeningBalance: -11750, brs: brsOf }, entries: [cheque, upi] });
  // April: books −11,750 + 5,000 − 3,000, both cheques on the way.
  const settled = settledDays([last, now({ "2026-04": { balance: 5000 }, "2026-05": { balance: 999 } })], "main");

  it("are those that agree with the bank, and all of a locked year", () => {
    assert.equal(settled.length, 13);
    assert.ok(settled.includes(end("30/04/2026")) && settled.includes(end("31/03/2026")) && !settled.includes(end("31/05/2026")));
  });
  it("are not changed by a bank date", () => {
    const [p0, , p1] = brs.bankItems(now({}).entries, last.entries, [], START);
    assert.equal(brs.settledDayChanged(p0, at("20/02/2026"), settled), end("28/02/2026"));
    assert.equal(brs.settledDayChanged(p1, at("28/04/2026"), settled), end("30/04/2026"));
    assert.equal(brs.settledDayChanged(p1, at("04/05/2026"), settled), null);
    assert.equal(brs.earliestBankDate(p1, settled), at("01/05/2026"));
    assert.equal(brs.earliestBankDate(p0, []), at("20/02/2026"));
  });
  it("nor by taking an entry back that was in the bank", () => {
    const item = brs.bankItems([upi], [], [], START)[0];
    assert.equal(brs.settledDayChanged(item, null, settled), end("30/04/2026"));
    assert.equal(brs.settledDayChanged(item, at("12/04/2026"), settled), null);
  });
});

describe("the bank's file", () => {
  const line = (row, date, credit, more = {}) => ({ row, date: at(date), description: "", reference: "", debit: 0, credit, balance: null, ...more });
  const items = (list) => brs.bankItems(list, [], [], START);

  it("keeps next month's dues apart from this month's", () => {
    const april = receipt("74", "17/04/2026", 2400, { paymentMethod: "upi" });
    const may = receipt("80", "12/05/2026", 2400, { paymentMethod: "upi" });
    const { matches, unmatchedLines } = brs.matchStatement([line(1, "10/05/2026", 2400), line(2, "12/05/2026", 2400)], items([april, may]));
    assert.deepEqual(matches.map((m) => [m.item.id, m.line.row]), [["80", 2]]);
    assert.deepEqual(unmatchedLines.map((l) => l.row), [1]);
  });
  it("leaves an entry with the statement it was in", () => {
    const passed = receipt("74", "17/04/2026", 2400, { clearedOn: at("20/04/2026") });
    assert.equal(brs.matchStatement([line(1, "10/05/2026", 2400)], items([passed])).matches.length, 0);
    // Marked by a guess within the month of the file: the file knows the day.
    const guessed = receipt("75", "02/05/2026", 2400, { clearedOn: at("31/05/2026") });
    assert.deepEqual(brs.matchStatement([line(1, "10/05/2026", 2400)], items([guessed])).matches.map((m) => m.item.id), ["75"]);
  });
  it("never moves an entry out of a settled month", () => {
    const upi = receipt("74", "29/04/2026", 2400, { paymentMethod: "upi" });
    assert.equal(brs.matchStatement([line(1, "02/05/2026", 2400)], items([upi])).matches.length, 1);
    assert.equal(brs.matchStatement([line(1, "02/05/2026", 2400)], items([upi]), [end("30/04/2026")]).matches.length, 0);
  });
  it("gives the balance of its last month, and of a month without a line", () => {
    const from = at("01/04/2025");
    const to = at("01/04/2026");
    const lines = [line(1, "30/12/2025", 100, { balance: 1100 }), line(2, "05/02/2026", 50, { balance: 1150 }), line(3, "31/03/2026", 20, { balance: 1170 })];
    assert.deepEqual(brs.statementBalances(lines, from, to).map((b) => [b.key, b.balance, b.whole]), [
      ["2025-12", 1100, true], ["2026-01", 1100, true], ["2026-02", 1150, true], ["2026-03", 1170, true],
    ]);
    const short = brs.statementBalances([line(1, "28/05/2026", 100, { balance: 900 })], START, at("01/04/2027"));
    assert.deepEqual(short.map((b) => [b.key, b.date, b.whole]), [["2026-05", at("28/05/2026"), false]]);
    assert.deepEqual(brs.statementBalances(lines, START, at("01/04/2027")), [], "another year");
  });
  it("reads Cr and Dr however they are printed", () => {
    assert.deepEqual(
      ["62,400.00Cr", "500.00Dr", "2400.00 (Cr)", "2,644.60(Dr)", "2,644.60 (Dr.)", "1,234.00 CR.", "(500)", "₹ 12.50"].map(brs.parseAmount),
      [62400, -500, 2400, -2644.6, -2644.6, 1234, -500, 12.5],
    );
    const { lines, error } = brs.readStatement([["Date", "Particulars", "Dr Amount", "Cr Amount", "Balance"], ["05/04/2026", "UPI", "", "2,400.00", "62,400.00Cr"], ["06/04/2026", "CHG", "17.70", "", "62,382.30Cr"]]);
    assert.equal(error, undefined);
    assert.deepEqual(lines.map((l) => [l.debit, l.credit, l.balance]), [[0, 2400, 62400], [17.7, 0, 62382.3]]);
    const one = brs.readStatement([["Date", "Remarks", "Amount", "Balance"], ["05/04/2026", "UPI", "2400.00 (Cr)", "2,400.00 (Cr)"], ["06/04/2026", "CHG", "17.70 (Dr)", "2,382.30 (Cr)"]]);
    assert.deepEqual(one.lines.map((l) => [l.debit, l.credit, l.balance]), [[0, 2400, 2400], [17.7, 0, 2382.3]]);
  });
  it("says when its balances can't be read", () => {
    const rows = (balance) => [["Date", "Remarks", "Debit", "Credit", "Balance"], ["05/04/2026", "UPI", "", "10.00", balance]];
    assert.equal(brs.readStatement(rows("see passbook")).balancesUnread, true);
    assert.equal(brs.readStatement(rows("10.00")).balancesUnread, undefined);
  });
});

describe("one line of the bank for several entries", () => {
  const line = (row, date, credit, description, more = {}) => ({ row, date: at(date), description, reference: "", debit: 0, credit, balance: null, ...more });
  const out = (row, date, debit, description) => line(row, date, 0, description, { debit });
  const items = (list, earlier = []) => brs.bankItems(list, earlier, [], START);
  const pairs = (lines, list, settled) => brs.matchStatement(lines, list, settled).matches.map((m) => [m.line.row, ...m.items.map((i) => i.id)]);
  const months = ["301", "302", "303"].map((id) => receipt(id, "10/06/2026", 700, { memberName: "Charu Demo", chequeNumber: "881001" }));
  const other = receipt("51", "05/06/2026", 2100, { memberName: "Bharat Demo", chequeNumber: "100223" });

  it("is a cheque for three months, not another member's cheque of the same amount", () => {
    const { matches, unmatchedLines } = brs.matchStatement([line(1, "12/06/2026", 2100, "CHQ DEP 881001")], items([other, ...months]));
    assert.deepEqual(matches.map((m) => [m.items.map((i) => i.id), m.byCheque]), [[["301", "302", "303"], true]]);
    assert.deepEqual(unmatchedLines, []);
    // Each cheque has its own line.
    assert.deepEqual(pairs([line(1, "12/06/2026", 2100, "CHQ DEP 881001"), line(2, "12/06/2026", 2100, "CLG")], items([other, ...months])), [[1, "301", "302", "303"], [2, "51"]]);
  });
  it("is found by the amount and the day when the bank prints no number", () => {
    assert.deepEqual(pairs([line(1, "12/06/2026", 2100, "BY CLG")], items(months)), [[1, "301", "302", "303"]]);
    assert.deepEqual(pairs([line(1, "12/06/2026", 700, "BY CLG")], items(months)), [], "never one of the three alone");
  });
  it("is a cheque whose receipts were each written in their own month, before and after it", () => {
    const spread = ["10/05/2026", "10/06/2026", "10/07/2026"].map((date, i) => ({ ...months[i], date: at(date) }));
    assert.deepEqual(pairs([line(1, "12/06/2026", 2100, "CHQ DEP 881001")], items(spread)), [[1, "301", "302", "303"]]);
    assert.deepEqual(pairs([line(1, "12/06/2026", 2100, "BY CLG")], items(spread)), [], "only its number says so");
  });
  it("is one UPI payment with one reference, or of one member on one day without it", () => {
    const upi = (more) => months.map((t) => ({ ...t, paymentMethod: "upi", chequeNumber: "", ...more }));
    assert.deepEqual(pairs([line(1, "11/06/2026", 2100, "UPI/CR/612345678901/CHARU")], items(upi({ paymentRef: "612345678901" }))), [[1, "301", "302", "303"]]);
    assert.deepEqual(pairs([line(1, "11/06/2026", 2100, "UPI")], items(upi())), [[1, "301", "302", "303"]]);
    const each = upi().map((t, i) => ({ ...t, memberName: `Member ${i}` }));
    assert.deepEqual(pairs([line(1, "11/06/2026", 2100, "UPI")], items(each)), [], "three members paid three times");
    assert.equal(pairs([1, 2, 3].map((row) => line(row, "10/06/2026", 700, "UPI")), items(upi())).length, 3, "three payments of one member");
  });
  it("is one cheque for three salaries, and never the money that came in with the same number", () => {
    const salaries = ["a", "b", "c"].map((id) => payment(id, "01/06/2026", 4500, { expenseType: "Salary", chequeNumber: "000456" }));
    const same = receipt("9", "01/06/2026", 100, { chequeNumber: "456" });
    assert.deepEqual(pairs([out(1, "04/06/2026", 13500, "CHQ PAID 000456")], items([same, ...salaries])), [[1, "a", "b", "c"]]);
  });
  it("is one voucher with several heads", () => {
    const parts = ["a", "b"].map((id) => payment(id, "01/06/2026", 450, { expenseType: `Head ${id}`, payee: "Demo Works", receiptNumber: "12", paymentMethod: "bank" }));
    assert.deepEqual(pairs([out(1, "02/06/2026", 900, "NEFT")], items(parts)), [[1, "a", "b"]]);
  });
  it("is a fixed deposit that ended, with its interest, or less the interest the bank took back", () => {
    const fd = (id, amount, more) => receipt(id, "15/06/2026", amount, { paymentMethod: "bank", receiptNumber: "", endedFdId: "f1", ...more });
    assert.deepEqual(pairs([line(1, "15/06/2026", 43210, "FD CLOSURE")], items([fd("p", 40000), fd("i", 3210)])), [[1, "p", "i"]]);
    assert.deepEqual(pairs([line(1, "15/06/2026", 39600, "FD CLOSURE")], items([fd("p", 40000), fd("i", 400, { type: "debit" })])), [[1, "p", "i"]]);
    assert.deepEqual(pairs([line(1, "15/06/2026", 40000, "FD"), line(2, "15/06/2026", 3210, "FD INT")], items([fd("p", 40000), fd("i", 3210)])), [[1, "p"], [2, "i"]]);
  });
  it("is the return of a cheque for several months, and the same cheque paid in again", () => {
    const back = months.map((t) => ({ ...t, id: `x${t.id}`, type: "debit", date: at("16/06/2026"), bounceOf: t.id, bounceGroup: "g" }));
    const again = months.map((t) => ({ ...t, id: `n${t.id}`, date: at("20/06/2026"), receiptNumber: `4${t.id}` }));
    const lines = [line(1, "12/06/2026", 2100, "CHQ DEP 881001"), out(2, "16/06/2026", 2100, "CHQ RTN 881001"), line(3, "22/06/2026", 2100, "CHQ DEP 881001")];
    assert.deepEqual(pairs(lines, items([...months, ...back, ...again])), [
      [1, "301", "302", "303"],
      [2, "x301", "x302", "x303"],
      [3, "n301", "n302", "n303"],
    ]);
  });
  it("needs all of them: not when one was in another statement, or would change a month that agrees", () => {
    const passed = [{ ...months[0], clearedOn: at("05/05/2026") }, ...months.slice(1)];
    assert.deepEqual(pairs([line(1, "12/06/2026", 2100, "CHQ DEP 881001")], items(passed)), []);
    const early = [{ ...months[0], date: at("28/05/2026"), paymentMethod: "upi" }, ...months.slice(1)];
    assert.deepEqual(pairs([line(1, "12/06/2026", 2100, "CHQ DEP 881001")], items(early)), [[1, "301", "302", "303"]]);
    assert.deepEqual(pairs([line(1, "12/06/2026", 2100, "CHQ DEP 881001")], items(early), [end("31/05/2026")]), []);
  });

  describe("with the number of an entry of another amount", () => {
    const read = (lines, list) => brs.matchStatement(lines, items(list));
    it("is not paired with another entry, and says what the books have", () => {
      const { matches, unmatchedLines, sameNumber } = read([line(1, "12/06/2026", 2050, "CHQ DEP 881001")], [{ ...other, amount: 2050 }, ...months]);
      assert.deepEqual([matches, unmatchedLines], [[], []]);
      assert.deepEqual(sameNumber.map((s) => [s.line.row, s.items.map((i) => i.id)]), [[1, ["301", "302", "303"]]]);
      const words = brs.sameNumberWords(sameNumber[0]);
      assert.match(words, /^Cheque 881001 is in the books already, with another amount: ₹2,100\.00/);
      assert.match(words, /receipt 301.*receipt 303/);
      assert.match(words, /don't enter it again/i);
    });
    it("says so too when the amount is right but the day is not", () => {
      const late = months.map((t) => ({ ...t, date: at("10/11/2026") }));
      const { sameNumber } = read([line(1, "12/06/2026", 2100, "CHQ DEP 881001")], late);
      assert.match(brs.sameNumberWords(sameNumber[0]), /with this amount.*10\/11\/2026/);
    });
    it("leaves the bank's charges for that cheque alone", () => {
      const charges = payment("c", "16/06/2026", 118, { paymentMethod: "bank", expenseType: "Bank Charges", reason: "" });
      const { matches } = read([out(1, "16/06/2026", 118, "CHQ RTN CHGS 881001")], [...months, charges]);
      assert.deepEqual(matches.map((m) => m.item.id), ["c"]);
      const none = read([out(1, "16/06/2026", 118, "CHQ RTN CHGS 881001")], months);
      assert.deepEqual([none.unmatchedLines.length, none.sameNumber.length], [1, 0]);
    });
    it("doesn't take the year in a date for a number", () => {
      const cheque = receipt("7", "01/06/2026", 300, { chequeNumber: "002026" });
      const { matches } = read([line(1, "12/06/2026", 2100, "DEP 12/06/2026")], [cheque, other]);
      assert.deepEqual(matches.map((m) => m.item.id), ["51"]);
    });
  });
});

describe("the books", () => {
  it("count notes and coins", () => {
    assert.equal(countedCash({ "note-500": "4", "coin-5": "3", "note-20": "", "coin-1": "-2", "note-10": "1.9" }), 2025);
  });
  it("have money received before payments of the same day", () => {
    const cash = { paymentMethod: "cash" };
    const book = bookOf([payment("a", "01/07/2026", 5000, cash), receipt("b", "01/07/2026", 9000, cash), payment("c", "02/07/2026", 100, cash)], 700);
    assert.deepEqual(book.entries.map((t) => t.id), ["b", "a", "c"]);
    assert.deepEqual(book.balances, [9700, 4700, 4600]);
  });
  it("mark a voucher's number as one", () => {
    assert.deepEqual(
      [{ transactionType: "expense", receiptNumber: "12" }, { transactionType: "expense", receiptNumber: "V-12" }, { transactionType: "income", receiptNumber: "12" }, { transactionType: "expense" }].map(entryNumber),
      ["Vr. 12", "V-12", "12", ""],
    );
  });
  it("don't take a returned cheque's receipt number for the year's last", () => {
    const back = receipt("146", "03/04/2026", 5000, { type: "debit", bounceOf: "old" });
    assert.deepEqual(lastReceiptNumber([receipt("112", "05/04/2026", 100), back]), { last: "112", next: "113" });
  });
});

describe("last year's cheque that comes back this year", () => {
  const DUES = "Member Contribution A/C";
  const asha = { id: "m1", name: "Asha Demo", wing: "A", flatNumber: "101", contactNumber: "" };
  const old = { ...receipt("112", "28/03/2026", 5000), yearId: "last", memberId: "m1", incomeType: DUES, chequeNumber: "000321", bankId: "b1" };
  let n = 0;
  const entries = returnEntries({
    receipts: [old],
    date: at("03/04/2026"),
    charges: 118,
    owner: { societyId: "s", yearId: "now", userId: "u" },
    now: 1,
    newId: () => `n${++n}`,
  });
  const list = Object.entries(entries).map(([id, t]) => ({ ...t, id }));

  it("is taken back this year under the same member, head and bank account, with the bank's charges", () => {
    assert.deepEqual(list.map((t) => [t.transactionType, t.type, t.amount, t.incomeType || t.expenseType, t.bankId, t.yearId, t.bounceOf]), [
      ["income", "debit", 5000, DUES, "b1", "now", "112"],
      ["expense", "debit", 118, "Bank Charges", "b1", "now", undefined],
    ]);
    assert.equal(list[0].returnChargesId, list[1].id, "so that they can go with it when it is taken back");
    assert.deepEqual(chequesToReturn([old]).map((t) => t.id), ["112"]);
    assert.deepEqual(chequesToReturn([old, ...list]), [], "it can't come back twice");
  });

  it("is known in last year's own page, also when the return was typed by hand", () => {
    const kept = { ...old, id: "113", receiptNumber: "113", chequeNumber: "000322" };
    const later = brs.returnedLater([old, kept], list);
    assert.deepEqual([...later], [["112", { on: at("03/04/2026"), label: "2026-2027" }]]);
    const typed = { ...list[0], bounceOf: undefined, memberId: "", receiptNumber: "" };
    assert.deepEqual([...brs.returnedLater([old, kept], [typed]).keys()], ["112"]);
    assert.equal(brs.returnedLater([old], [{ ...list[0], cancelled: { at: 1 } }]).size, 0);
    // Taken back in its own year: that is on the receipt itself.
    const own = { ...list[0], id: "own", date: at("30/03/2026") };
    assert.equal(brs.returnedLater([old, own], []).size, 0);
  });
  it("is looked for only in the years in which it can have come back", () => {
    const [last, now, next] = ["2025-2026", "2026-2027", "2027-2028"].map((year) => ({ id: year, year }));
    const ids = (entries) => brs.yearsWithReturns(entries, [next, now, last], last.year).map((y) => y.id);
    assert.deepEqual(ids([{ ...old, clearedOn: at("30/03/2026") }]), ["2026-2027"], "credited: only the next one");
    assert.deepEqual(ids([old]), ["2026-2027", "2027-2028"], "still on the way");
    assert.deepEqual(ids([{ ...old, paymentMethod: "upi" }, { ...old, bounced: { on: 1 } }, { ...old, cancelled: { at: 1 } }]), []);
    assert.deepEqual(brs.yearsWithReturns([old], [last], last.year), []);
  });

  it("is due again from the member, and no income of this year is touched", () => {
    const input = { members: [asha], yearLabel: "2026-2027", demands: [], memberDues: {}, transactions: list, interest: null };
    const statements = buildYearStatements(input);
    assert.equal(statements.get("m1").closingDue, 5000);
    const books = buildAccounts({
      yearStart: START, yearEnd: at("01/04/2027"), now: at("01/05/2027"), bankOpening: 0, bankOpenings: { b1: 5000 }, cashOpening: 0,
      transactions: list, statements, demands: [], chart: {},
    });
    const closing = (id) => books.balances.get(id)?.closing;
    assert.deepEqual([closing("bank:b1"), closing("members"), books.totalIncome, books.totalExpenditure], [-118, 5000, 0, 118]);
  });
});
