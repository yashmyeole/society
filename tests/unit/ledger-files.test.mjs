// The Word and Excel files of members' accounts (ledgerWord.ts,
// ledgerExcel.ts): what is due today in a year that isn't over, and money
// that isn't dues. Every name and amount is made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { addDuesSummarySheet, addFlatStatementSheet, addFlatSummarySheet, addMemberStatementSheet } from "../../src/lib/ledgerExcel.ts";
import { duesSummaryTable, flatStatementTable, flatSummaryTable, memberStatementTable } from "../../src/lib/ledgerWord.ts";
import { buildFlatStatements, buildYearStatements } from "../../src/lib/memberDues.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const YEAR = "2021-2022";
const NOW = at(20, 12, 2021);
const members = [
  { id: "a", name: "Asha Demo", wing: "A", flatNumber: "1" },
  { id: "b", name: "Bharat Demo", wing: "A", flatNumber: "2" },
];
const demands = [{ id: "m", name: "Maintenance", frequency: "monthly", mode: "same", amount: 700, memberAmounts: {}, dueDate: null, incomeHead: "Member Contribution A/C", order: 0 }];
const receipt = (id, memberId, date, amount, more = {}) => ({
  id, memberId, date, amount, transactionType: "income", type: "credit", incomeType: "Member Contribution A/C", receiptNumber: id, paymentMethod: "cheque", ...more,
});
const fee = receipt("9", "a", at(10, 12, 2021), 25000, { incomeType: "Transfer Fee" });
const transactions = [
  receipt("1", "a", at(5, 12, 2021), 6300), // nine months: all that is due so far
  receipt("2", "b", at(5, 4, 2021), 700),
  fee,
  { ...fee, id: "9b", type: "debit", date: at(15, 12, 2021), bounceOf: "9" },
];
const list = [...buildYearStatements({ members, yearLabel: YEAR, demands, transactions, now: NOW }).values()];
const flats = buildFlatStatements(list, NOW);
const input = { societyName: "Test society", yearLabel: YEAR };
const sheetRows = (sheet) => {
  const rows = [];
  sheet.eachRow((r) => rows.push(r.values.slice(1)));
  return rows;
};

describe("a year that isn't over", () => {
  it("lists what is due today apart from the bills to come, with the date", () => {
    for (const table of [duesSummaryTable(list, "Test society", YEAR, NOW), flatSummaryTable(flats, "Test society", YEAR, NOW)]) {
      const at = table.columns.findIndex((c) => c.header.startsWith("Due today"));
      assert.equal(table.columns[at + 1].header, "On 31/03/2022, with bills to come (₹)");
      assert.match(table.title[2], /as on 20\/12\/2021/);
      assert.deepEqual(table.rows.map((r) => r.slice(at)), [[0, 2100], [5600, 7700]]);
      assert.deepEqual(table.footer[1].slice(at), [5600, 9800]);
      [...table.rows, ...table.footer].forEach((r) => assert.equal(r.length, table.columns.length));
    }
    const book = new ExcelJS.Workbook();
    addDuesSummarySheet(book, { ...input, statements: list, now: NOW });
    addFlatSummarySheet(book, { ...input, flats, now: NOW });
    for (const name of ["Dues Summary", "Flat Summary"]) {
      const rows = sheetRows(book.getWorksheet(name));
      const head = rows.find((r) => r.includes("Due today (₹)"));
      const at = head.indexOf("Due today (₹)");
      const first = rows[rows.indexOf(head) + 1];
      assert.deepEqual(first.slice(at, at + 3), [0, "Nil", 2100], name);
      assert.deepEqual(rows.find((r) => r[1] === "Total dues receivable").slice(at, at + 4), [5600, "Due", 9800, "Due"], name);
    }
    assert.match(memberStatementTable(list[0], "Test society", YEAR, NOW).notes[0], /^Balance today, 20\/12\/2021: Nil\./);
  });
  it("has the closing balance alone once it is over", () => {
    const table = duesSummaryTable(list, "Test society", YEAR, at(1, 4, 2022));
    assert.ok(!table.columns.some((c) => c.header.startsWith("Due today")));
    assert.equal(table.title[2], "Financial year 2021-2022");
  });
});

describe("a returned cheque that wasn't for dues", () => {
  it("is money taken back, not received a second time", () => {
    const both = "10/12/2021 Received – Transfer Fee 25,000.00; 15/12/2021 Cheque returned – Transfer Fee -25,000.00.";
    for (const table of [memberStatementTable(list[0], "Test society", YEAR, NOW), flatStatementTable(flats[0], "Test society", YEAR, NOW)]) {
      assert.ok(table.notes.some((n) => n.endsWith(both)), table.notes.join("\n"));
    }
    const book = new ExcelJS.Workbook();
    addMemberStatementSheet(book, { ...input, sheetName: "a", statement: list[0], now: NOW });
    addFlatStatementSheet(book, { ...input, sheetName: "f", flat: flats[0] });
    for (const name of ["a", "f"]) {
      const amounts = sheetRows(book.getWorksheet(name)).flatMap((r) => (r.some((c) => /Transfer Fee$/.test(String(c))) ? [r.at(-1)] : []));
      assert.deepEqual(amounts, [25000, -25000], name);
    }
  });
});
