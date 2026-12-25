// Deleting a year and putting it back (src/lib/yearRecord.ts). Every name and amount is made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { prepareUpdates } from "../../src/lib/updatePaths.ts";
import { keptYear, namesYear, putBackUpdates, yearContents } from "../../src/lib/yearRecord.ts";

const YEAR = {
  year: "2025-2026", societyId: "s", userId: "u", createdAt: 1,
  cashOpeningBalance: 700, bankOpeningBalance: 52000, bankOpenings: { b1: 1000 },
  openingBalances: { a: { account: "shareCapital", amount: 2500 }, b: { account: "fund:sf", amount: 45000 } },
  memberDues: { m1: { openingDue: 4000 }, m2: { openingDue: 0 }, m3: { openingDue: -200 } },
  demands: { h1: { name: "Maintenance", frequency: "monthly", mode: "same", amount: 500, order: 0 } },
  journals: { j: { date: 1, narration: "Audit fee", lines: [{ account: "exp:Audit Fee & A/C Fee", debit: 10, credit: 0 }, { account: "payables", debit: 0, credit: 10 }] } },
  statementLinks: { m1: { token: "made-up" } },
};
const ENTRIES = [
  { transactionType: "income", type: "credit", amount: 900 },
  { transactionType: "income", type: "credit", amount: 100, cancelled: { at: 1 } },
  { transactionType: "expense", type: "debit", amount: 250, expenseType: "Electric Bill" },
];

describe("a year that is deleted", () => {
  it("says what it holds", () => {
    assert.deepEqual(yearContents(YEAR, ENTRIES), [
      "3 entries (1 cancelled): received ₹900.00, paid ₹250.00",
      "Opening figures: cash ₹700.00, bank ₹53,000.00, 2 other balances",
      "Opening dues of 2 members",
      "Charges to members: Maintenance",
      "1 adjustment",
      "Also: statement links of members",
    ]);
    assert.deepEqual(yearContents({ year: "2025-2026" }, []), []);
  });
  it("has to be named by who deletes it", () => {
    for (const typed of ["2025-2026", " FY 2025-2026", "fy 2025-26", "2025 - 2026"]) assert.ok(namesYear(typed, "2025-2026"), typed);
    for (const typed of ["", "FY", "2025", "2024-2025", "2026-2027"]) assert.ok(!namesYear(typed, "2025-2026"), typed);
  });
  it("comes back from the log under the same id, without the links that were switched off", () => {
    const kept = keptYear({ action: "delete", entity: "year", entityId: "y1", before: YEAR });
    assert.equal(kept.label, "2025-2026");
    const { statementLinks, ...rest } = YEAR;
    assert.ok(statementLinks);
    assert.deepEqual(prepareUpdates(putBackUpdates(kept)), { "financialYears/y1": rest });
  });
  it("can't come back where only its name was kept", () => {
    assert.equal(keptYear({ action: "delete", entity: "year", entityId: "y1", before: { year: "2025-2026" } }), null);
    assert.equal(keptYear({ action: "delete", entity: "year", entityId: "y1", before: { note: "Too large to keep in the log" } }), null);
    assert.equal(keptYear({ action: "delete", entity: "member", entityId: "m1", before: YEAR }), null);
  });
});
