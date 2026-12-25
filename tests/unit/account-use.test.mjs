// A fund or balance-sheet item can only be removed when no year uses it
// (src/lib/accountUse.ts). Every name and amount is made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { headKey } from "../../src/lib/accounts.ts";
import { accountUse, hasFigures, headsOfYear, whyKept } from "../../src/lib/accountUse.ts";

const chart = {
  funds: { sf: { name: "Sinking fund" }, lift: { name: "Lift fund" }, bad: { name: "Reserve for bad debts" } },
  custom: { land: { name: "Land & Building", side: "asset", fixed: true }, md: { name: "Member dues", side: "asset" }, spare: { name: "Old pump", side: "asset", fixed: true } },
  heads: { [headKey("demand", "Sinking Fund")]: "fund:sf", [headKey("expense", "Lift Repair")]: "fund:lift" },
};
const years = [
  { id: "b", year: "2026-2027", openingBalances: { o: { account: "custom:land", amount: 1 } } },
  { id: "a", year: "2025-2026", openingBalances: { o: { account: "custom:land", amount: 1 } }, journals: { j: { lines: [{ account: "exp:Repairs" }, { account: "fund:sf" }] } } },
  { id: "c", year: "2027-2028", memberDues: { m: { writeOffs: { w: { lines: [{ account: "fund:bad", amount: 5 }] } } } } },
];
const entries = [
  { yearId: "c", transactionType: "expense", expenseType: "Lift Repair" },
  { yearId: "a", transactionType: "income", incomeType: "Previous Year Member Dues", duesOf: "custom:md" },
];
const fds = [{ id: "f", number: "1984", bank: "Sample Bank", fundId: "sf" }];
const use = (account) => accountUse(account, { chart, years, entries, fds });

describe("removing a fund or balance-sheet item", () => {
  it("looks in every year: opening figures, adjustments, dues written off and entries", () => {
    assert.deepEqual(use("custom:land").years, ["2025-2026", "2026-2027"]);
    assert.deepEqual(use("fund:sf"), { years: ["2025-2026"], heads: ["Sinking Fund"], yearHeads: [], deposits: ["1984"] });
    assert.deepEqual(use("fund:bad").years, ["2027-2028"]);
    assert.deepEqual(use("fund:lift").years, ["2027-2028"], "an entry under a head that goes to it");
    assert.deepEqual(use("custom:md").years, ["2025-2026"], "money received for that one amount of dues");
  });
  it("a year that kept a head's earlier place uses that one", () => {
    const kept = years.map((y) => (y.id === "c" ? { ...y, headPlaces: { [headKey("expense", "Lift Repair")]: "fund:sf" } } : y));
    const of = (account) => accountUse(account, { chart, years: kept, entries, fds }).years;
    assert.deepEqual(of("fund:sf"), ["2025-2026", "2027-2028"]);
    assert.deepEqual(of("fund:lift"), []);
  });
  it("a year's own place counts too, where members were only billed under the head", () => {
    const key = headKey("demand", "Shed Contribution");
    const own = [{ id: "a", year: "2025-2026", headPlaces: { [key]: "fund:lift", [headKey("expense", "Pump")]: "custom:spare" } }, { id: "b", year: "2026-2027" }];
    const society = { ...chart, heads: { [key]: "fund:sf" } };
    const of = (account) => whyKept(account, accountUse(account, { chart: society, years: own, entries: [], fds: [] }), society);
    assert.match(of("fund:lift"), /^Lift fund can't be removed\.\n\nIn FY 2025-2026, “Shed Contribution” goes to it: choose another place .* of that year\.\n\nWithout it the balance sheet of that year would come out wrong/);
    assert.match(of("custom:spare"), /In FY 2025-2026, “Pump” goes to it/);
    assert.equal(of("fund:bad"), "");
    assert.deepEqual([headsOfYear("custom:spare", own[0]), headsOfYear("custom:spare", own[1])], [["Pump"], []]);
    assert.deepEqual([hasFigures("custom:land", years[0]), hasFigures("custom:spare", years[0])], [true, false]);
  });
  it("names the years, and says nothing when it can go", () => {
    assert.match(whyKept("custom:land", use("custom:land"), chart), /^Land & Building can't be removed\.\n\nIt has figures in FY 2025-2026 and FY 2026-2027 /);
    assert.match(whyKept("fund:sf", use("fund:sf"), chart), /“Sinking Fund” goes to it.*\n\nFixed deposit 1984 is kept for it/s);
    assert.equal(whyKept("custom:spare", use("custom:spare"), chart), "");
  });
});
