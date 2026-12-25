// What goes with the statements at the year's end: the members' shares and
// the bank reconciliation of the last day (src/lib/yearEndReport.ts,
// src/lib/bankYear.ts). Names and figures are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { reconciliationTable, reconciliationsOn } from "../../src/lib/bankYear.ts";
import { scheduleTables, sharesTable } from "../../src/lib/yearEndReport.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const START = at(1, 4, 2021);
const LAST = at(1, 4, 2022) - 1;
const heading = { society: "Sample Society", yearLabel: "2021-2022", start: START, asOf: LAST };
const books = (closing) => ({ balances: new Map([["shareCapital", { closing: -closing }]]), funds: [] });

describe("members and their shares", () => {
  const member = (id, name, flatNumber, register, more = {}) => ({ id, name, flatNumber, register, ...more });
  const members = [
    member("m2", "Bharat Demo", "10", { shares: 10, shareFrom: 11, shareTo: 20, shareValue: 500, shareCertificateNo: "2" }),
    member("m1", "Asha Demo", "2", { shares: 10, shareFrom: 1, shareTo: 10, shareValue: 500, shareCertificateNo: "1" }),
    member("m3", "Charu Demo", "3", null),
    member("m4", "Dinesh Demo", "4", { shares: 10, shareValue: 500 }, { exitDate: at(1, 6, 2021) }),
  ];
  it("lists who holds shares on the last day, flat by flat, with a total", () => {
    const t = sharesTable(members, books(1000), heading);
    assert.deepEqual(t.rows.map((r) => r[1]), ["Asha Demo", "Charu Demo", "Bharat Demo"]);
    assert.deepEqual(t.rows[0].slice(2), ["1", "1 – 10", "10", 500]);
    assert.deepEqual(t.footer, [["Total – 3 members", "", "", "", "20", 1000]]);
    assert.deepEqual(t.notes, ["Agrees with the share capital in the balance sheet.", "1 member has no shares in the registers."]);
  });
  it("says by how much the balance sheet differs", () => {
    assert.match(sharesTable(members, books(1750), heading).notes[0], /share capital of ₹1,750\.00: ₹750\.00 more than this list/);
  });
  it("isn't printed while the registers have no shares", () => {
    assert.equal(sharesTable(members.map((m) => ({ ...m, register: null })), books(1000), heading), null);
  });
});

describe("the bank reconciliation of the last day", () => {
  const entry = (id, day, amount, more) => ({ id, date: day, amount, paymentMethod: "cheque", transactionType: "income", type: "credit", ...more });
  const data = (year = {}) => ({
    year: { bankOpeningBalance: 1000, ...year },
    transactions: [
      entry("in", at(20, 3, 2022), 700, { memberName: "Asha Demo", chequeNumber: "111" }),
      entry("out", at(28, 3, 2022), 250, { transactionType: "expense", type: "debit", expenseType: "Water Bill", chequeNumber: "222" }),
      entry("cleared", at(5, 5, 2021), 460, { memberName: "Bharat Demo", clearedOn: at(7, 5, 2021) }),
    ],
    previousTransactions: [],
  });
  it("adds what isn't drawn yet, takes off what isn't credited yet, and compares with the passbook", () => {
    const [{ recon }] = reconciliationsOn(data({ brs: { "2022-03": { balance: 1460 } } }), {}, START, LAST);
    assert.equal(recon.booksBalance, 1910);
    assert.equal(recon.expectedStatement, 1460);
    assert.equal(recon.difference, 0);
    const t = reconciliationTable({ bank: { id: "main", name: "Bank" }, recon }, "Sample Society", false);
    assert.deepEqual(t.rows.map((r) => [r[1], r[3]]), [
      ["Balance as per the bank book", 1910],
      ["Add: paid by the society, not yet taken from the bank", null],
      ["Water Bill", 250],
      ["Together", 250],
      ["Less: deposited, not yet credited by the bank", null],
      ["Asha Demo", 700],
      ["Together", 700],
    ]);
    assert.deepEqual(t.footer.map((r) => r[3]), [1460, 1460, 0]);
    assert.equal(t.notes, undefined);
  });
  it("goes with the schedules only where it was compared", () => {
    const lists = (year) => scheduleTables({ accounts: books(0), chart: {}, fds: [], banks: reconciliationsOn(data(year), {}, START, LAST), ...heading }).map((t) => t.sheet);
    assert.deepEqual(lists({}), []);
    assert.deepEqual(lists({ brs: { "2022-03": { balance: 1460 } } }), ["BRS"]);
  });
  it("knows no balance of the bank in the middle of a month", () => {
    const [{ recon }] = reconciliationsOn(data({ brs: { "2022-03": { balance: 1460 } } }), {}, START, at(25, 3, 2022));
    assert.equal(recon.statementBalance, null);
    assert.match(reconciliationTable({ bank: { id: "main", name: "Bank" }, recon }, "S", false).notes[0], /isn't entered/);
  });
});
