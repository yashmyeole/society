// Add income → "Several months": one entry per month (src/lib/monthlyIncome.ts).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  dayInMonth,
  monthKey,
  monthsFrom,
  planMonths,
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
      date: "31/12/2025",
      receiptNumber: "101",
      amount: "500",
      sameAmount: true,
      edits: { "2026-01": { amount: "650", receiptNumber: "120" } },
    };
    assert.deepEqual(planMonths(input), [
      { month: "2025-12", date: "31/12/2025", receiptNumber: "101", amount: "500" },
      { month: "2026-01", date: "31/01/2026", receiptNumber: "120", amount: "500" },
      { month: "2026-02", date: "28/02/2026", receiptNumber: "103", amount: "500" },
    ]);
    assert.deepEqual(
      planMonths({ ...input, sameAmount: false }).map((r) => r.amount),
      ["500", "650", "500"],
    );
  });

  it("says what is wrong with a month before anything is saved", () => {
    const rows = [
      { month: "2025-04", date: "01/04/2025", receiptNumber: "7", amount: "500" },
      { month: "2025-05", date: "01/05/2025", receiptNumber: "8", amount: "" },
      { month: "2025-06", date: "01/06/2025", receiptNumber: " ", amount: "500" },
      { month: "2025-07", date: "01/07/2025", receiptNumber: "9", amount: "500" },
      { month: "2025-08", date: "01/08/2025", receiptNumber: "9", amount: "500" },
      { month: "2025-09", date: "01/09/2025", receiptNumber: "50", amount: "-5" },
    ];
    const problems = rowProblems(rows, (n) => n.trim() === "7");
    assert.match(problems["2025-04"], /already used/);
    assert.match(problems["2025-05"], /amount/);
    assert.match(problems["2025-06"], /receipt no/);
    assert.match(problems["2025-07"], /twice/);
    assert.match(problems["2025-08"], /twice/);
    assert.match(problems["2025-09"], /amount/);
    assert.deepEqual(rowProblems(rows.slice(3, 4), () => false), {});
  });
});
