// Income and expenses in bulk: several months (and members, for income) (src/lib/bulkEntries.ts).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  alreadyEntered,
  dayInMonth,
  monthKey,
  monthsFrom,
  notesForMonth,
  planEntries,
  receiptNumberAfter,
  rowProblems,
} from "../../src/lib/bulkEntries.ts";
import { adviseTdsSeries } from "../../src/lib/tds.ts";

const FY = ["2025-04", "2025-05", "2025-06", "2025-07", "2025-08", "2025-09", "2025-10", "2025-11", "2025-12", "2026-01", "2026-02", "2026-03"];

describe("several months of income", () => {
  it("lists the months from one to another within the year", () => {
    assert.deepEqual(monthsFrom("2025-12", "2026-02", FY), ["2025-12", "2026-01", "2026-02"]);
    assert.deepEqual(monthsFrom("2025-06", "2025-06", FY), ["2025-06"]);
    assert.deepEqual(monthsFrom("2025-06", "2025-05", FY), []);
    assert.deepEqual(monthsFrom("2024-06", "2025-05", FY), []);
    assert.equal(monthKey(new Date(2026, 0, 31).getTime()), "2026-01");
  });

  it("dates every month on the same day, or the month's last day", () => {
    assert.equal(dayInMonth("2025-06", 5), "05/06/2025");
    assert.equal(dayInMonth("2026-02", 31), "28/02/2026");
    assert.equal(dayInMonth("2025-04", 31), "30/04/2025");
  });

  it("numbers the receipts on from the first, keeping prefix and zeros", () => {
    assert.equal(receiptNumberAfter("R-099", 0), "R-099");
    assert.equal(receiptNumberAfter("R-099", 2), "R-101");
    assert.equal(receiptNumberAfter(" 45 ", 1), "46");
    assert.equal(receiptNumberAfter("ABC", 1), "");
  });

  it("plans the same amount, or each month's own, with changes made by hand", () => {
    const input = {
      months: ["2025-12", "2026-01", "2026-02"],
      memberIds: [""],
      date: "31/12/2025",
      receiptNumber: "101",
      amount: "500",
      sameAmount: true,
      chequeNumber: "",
      edits: { "2026-01|": { amount: "650", receiptNumber: "120" } },
    };
    assert.deepEqual(
      planEntries(input).map(({ month, date, receiptNumber, amount }) => ({ month, date, receiptNumber, amount })),
      [
        { month: "2025-12", date: "31/12/2025", receiptNumber: "101", amount: "500" },
        { month: "2026-01", date: "31/01/2026", receiptNumber: "120", amount: "500" },
        { month: "2026-02", date: "28/02/2026", receiptNumber: "103", amount: "500" },
      ],
    );
    assert.deepEqual(
      planEntries({ ...input, sameAmount: false }).map((r) => r.amount),
      ["500", "650", "500"],
    );
  });

  it("several members: one entry each, month by month, numbers in that order", () => {
    const rows = planEntries({
      months: ["2025-04", "2025-05"],
      memberIds: ["M1", "M2", "M3"],
      date: "10/04/2025",
      receiptNumber: "R-07",
      amount: "500",
      sameAmount: true,
      chequeNumber: "",
      edits: { "2025-05|M2": { chequeNumber: "004512" } },
    });
    assert.deepEqual(
      rows.map((r) => `${r.month} ${r.memberId} ${r.date} ${r.receiptNumber} ${r.amount} ${r.chequeNumber}`.trim()),
      [
        "2025-04 M1 10/04/2025 R-07 500",
        "2025-04 M2 10/04/2025 R-08 500",
        "2025-04 M3 10/04/2025 R-09 500",
        "2025-05 M1 10/05/2025 R-10 500",
        "2025-05 M2 10/05/2025 R-11 500 004512",
        "2025-05 M3 10/05/2025 R-12 500",
      ],
    );
    // One month (the date's), several members: every entry on that date.
    const one = planEntries({ months: ["2025-04"], memberIds: ["A", "B"], date: "10/04/2025", receiptNumber: "5", amount: "1", sameAmount: true, chequeNumber: "", edits: {} });
    assert.deepEqual(one.map((r) => [r.date, r.receiptNumber]), [["10/04/2025", "5"], ["10/04/2025", "6"]]);
  });

  it("says what is wrong with an entry before anything is saved", () => {
    const row = (key, receiptNumber, amount, chequeNumber = "") => ({ key, month: key, memberId: "", date: "", receiptNumber, amount, chequeNumber });
    const rows = [
      row("a", "7", "500"),
      row("b", "8", ""),
      row("c", " ", "500"),
      row("d", "9", "500"),
      row("e", "9", "500"),
      row("f", "50", "-5"),
    ];
    const problems = rowProblems(rows, (n) => (n.trim() === "7" ? "this year" : ""));
    assert.match(problems.a, /already used/);
    assert.match(problems.b, /amount/);
    assert.match(problems.c, /receipt no/);
    assert.match(problems.d, /twice/);
    assert.match(problems.e, /twice/);
    assert.match(problems.f, /amount/);
    assert.deepEqual(rowProblems([row("g", "60", "1")], () => false), {});
    assert.match(rowProblems([row("g", "60", "1")], () => false, { needCheque: true }).g, /cheque/);
    assert.deepEqual(rowProblems([row("g", "60", "1", "123")], () => false, { needCheque: true }), {});
  });
});

describe("several months of an expense", () => {
  const d = (s) => { const [dd, mm, yy] = s.split("/").map(Number); return new Date(yy, mm - 1, dd).getTime(); };
  const row = (key, receiptNumber, amount) => ({ key, month: key, memberId: "", date: "", receiptNumber, amount, chequeNumber: "" });

  it("voucher numbers are optional, but not twice or used before", () => {
    const opts = { needNumber: false, numberLabel: "Voucher no." };
    assert.deepEqual(rowProblems([row("a", "", "100"), row("b", " ", "100")], () => false, opts), {});
    const p = rowProblems([row("a", "V-1", "100"), row("b", "v-1", "100"), row("c", "V-9", "100")], (n) => (n === "V-9" ? "in FY 2026-2027" : ""), opts);
    assert.match(p.a, /^Voucher no\. V-1 is used twice/);
    assert.equal(p.c, "Voucher no. V-9 is already used in FY 2026-2027.");
  });

  it("finds a month's salary or bill that is already entered", () => {
    const entries = [
      { id: "1", date: d("05/05/2025"), amount: 9000, transactionType: "expense", expenseType: "Salary", vendorId: "w1" },
      { id: "2", date: d("05/06/2025"), amount: 9000, transactionType: "expense", expenseType: "Salary", vendorId: "w2" },
      { id: "3", date: d("05/07/2025"), amount: 9000, transactionType: "expense", expenseType: "Salary", cancelled: { at: 1 } },
      { id: "4", date: d("05/05/2025"), amount: 900, transactionType: "expense", expenseType: "Electricity" },
      { id: "5", date: d("05/05/2025"), amount: 9000, transactionType: "income", expenseType: "Salary" },
    ];
    assert.deepEqual(alreadyEntered(entries, "2025-05", "Salary").map((t) => t.id), ["1"]);
    assert.deepEqual(alreadyEntered(entries, "2025-06", "Salary", "w1"), []);
    assert.deepEqual(alreadyEntered(entries, "2025-06", "Salary").map((t) => t.id), ["2"]);
    assert.deepEqual(alreadyEntered(entries, "2025-07", "Salary"), [], "cancelled entries don't count");
  });

  it("a month left out is neither numbered nor checked", () => {
    const rows = planEntries({
      months: ["2025-04", "2025-05", "2025-06"],
      memberIds: [""],
      date: "07/04/2025",
      receiptNumber: "V-10",
      amount: "",
      sameAmount: true,
      chequeNumber: "",
      edits: { "2025-05|": { skip: true } },
    });
    assert.deepEqual(rows.map((r) => [r.month, r.receiptNumber, r.skipped]), [
      ["2025-04", "V-10", false],
      ["2025-05", "", true],
      ["2025-06", "V-11", false],
    ]);
    // Amounts are missing, but only the months kept are reported.
    assert.deepEqual(Object.keys(rowProblems(rows, () => false, { needNumber: false })), ["2025-04|", "2025-06|"]);
  });

  it("months paid together are all dated the day they were paid", () => {
    const rows = planEntries({
      months: ["2025-04", "2025-05", "2025-06"],
      memberIds: [""],
      date: "10/06/2025",
      oneDate: true,
      receiptNumber: "",
      amount: "2000",
      sameAmount: true,
      chequeNumber: "100500",
      edits: {},
    });
    assert.deepEqual(rows.map((r) => [r.month, r.date, r.chequeNumber]), [
      ["2025-04", "10/06/2025", "100500"],
      ["2025-05", "10/06/2025", "100500"],
      ["2025-06", "10/06/2025", "100500"],
    ]);
  });

  it("adds the month to each entry's notes", () => {
    assert.equal(notesForMonth(" Watchman salary ", "2025-05"), "Watchman salary – May 2025");
    assert.equal(notesForMonth("", "2026-01"), "Jan 2026");
  });

  it("works out TDS month by month as the year's payments add up", () => {
    const fy = d("01/04/2025");
    const agency = { id: "s1", name: "Guard Services", pan: "ABCPG1234K", kind: "individual", nature: "contractor" };
    const months = ["04", "05", "06", "07", "08", "09"];
    const bills = months.map((m) => ({ key: m, date: d(`07/${m}/2025`), bill: 25000 }));
    const plan = adviseTdsSeries(agency, bills, [], fy);
    // ₹1,00,000 by July is within the limit; August crosses it: 1% on the
    // whole ₹1,25,000; September 1% on its own bill.
    assert.deepEqual(months.map((m) => plan[m].tds), [0, 0, 0, 0, 1250, 250]);
    assert.equal(plan["08"].advice.applies, true);
    // TDS changed by hand in August (none deducted): September catches up.
    const byHand = adviseTdsSeries(agency, bills.map((b) => (b.key === "08" ? { ...b, tds: 0 } : b)), [], fy);
    assert.deepEqual([byHand["08"].tds, byHand["09"].tds], [0, 1500]);
    // Payments already entered count too.
    const earlier = [{ id: "x", date: d("20/04/2025"), amount: 80000, transactionType: "expense", vendorId: "s1", tdsAmount: 0 }];
    const withEarlier = adviseTdsSeries(agency, bills.slice(0, 2), earlier, fy);
    assert.deepEqual([withEarlier["04"].tds, withEarlier["05"].tds], [0, 1300]);
  });
});
