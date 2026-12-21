// Add income in bulk: several months and/or members (src/lib/monthlyIncome.ts).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  dayInMonth,
  monthKey,
  monthsFrom,
  planEntries,
  receiptNumberAfter,
  rowProblems,
} from "../../src/lib/monthlyIncome.ts";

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
    const problems = rowProblems(rows, (n) => n.trim() === "7");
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
