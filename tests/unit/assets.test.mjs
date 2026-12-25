// Fixed assets: sold or scrapped, their original cost, and costs carried
// without depreciation (src/lib/assets.ts). All names and amounts are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildAccounts } from "../../src/lib/accounts.ts";
import { assetKind, neverWearsOut, soundsBought } from "../../src/lib/assetNames.ts";
import { SALE_LOSS, SALE_PROFIT, assetRegister, costAtEnd, costsOf, depreciationAt, saleJournal } from "../../src/lib/assets.ts";
import { assetsTable } from "../../src/lib/yearEndReport.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const CHART = {
  custom: {
    pump: { name: "Water pump", side: "asset", fixed: true, rate: 15, createdAt: 1 },
    repair: { name: "Building repair carried forward", side: "asset", fixed: true, rate: 0, createdAt: 2 },
  },
};
const pump = { account: "custom:pump", name: "Water pump" };
const books = (journals = {}, transactions = [], start = 2025, opening = { a: { account: "custom:pump", amount: 16205 }, b: { account: "custom:repair", amount: 50000 } }) =>
  buildAccounts({
    yearStart: at(1, 4, start), yearEnd: at(1, 4, start + 1), now: at(1, 6, 2027), bankOpening: 0, cashOpening: 0, statements: new Map(), demands: [], chart: CHART, opening, transactions, journals,
  });
const scrap = (amount) => [{ id: "t", date: at(1, 9, 2025), amount, transactionType: "income", type: "credit", incomeType: "Scrap Sale", paymentMethod: "bank" }];
const sale = (value, received) => ({ s: saleJournal({ asset: pump, value, received, head: received ? "inc:Scrap Sale" : "", date: at(1, 9, 2025) }) });
const result = (a) => [...a.income.map((l) => [l.key, l.amount]), ...a.expenditure.map((l) => [l.key, -l.amount])];

describe("an asset that is gone", () => {
  it("sold for less than its value: only the difference is a loss", () => {
    const a = books(sale(16205, 4000), scrap(4000));
    assert.deepEqual(result(a), [[SALE_LOSS, -12205]]);
    assert.equal(a.balances.get("custom:pump").closing, 0);
    assert.equal(a.balances.get("bank").closing, 4000);
    const line = assetRegister(a, CHART).find((l) => l.account === "custom:pump");
    assert.deepEqual([line.less, line.worked, line.closing], [16205, 0, 0]);
  });
  it("sold for more: a profit", () => {
    assert.deepEqual(result(books(sale(16205, 20000), scrap(20000))), [[SALE_PROFIT, 3795]]);
  });
  it("scrapped for nothing: its value is the loss", () => {
    assert.deepEqual(result(books(sale(16205, 0))), [[SALE_LOSS, -16205]]);
  });
  it("a part sold at its value: no loss and no profit, and the rest wears out", () => {
    const a = books(sale(6205, 6205), scrap(6205));
    assert.deepEqual(result(a), []);
    assert.equal(assetRegister(a, CHART)[0].worked, depreciationAt(15, { opening: 16205, added: 0, less: 6205 }));
  });
});

describe("a cost carried without depreciation", () => {
  it("may be listed, stays at its amount and says so in the schedule", () => {
    ["Building repair carried forward", "Water meter", "Land"].forEach((name) => assert.equal(neverWearsOut(name), null, name));
    const heading = { society: "Demo Society", yearLabel: "2025-2026", start: at(1, 4, 2025), asOf: at(1, 4, 2026) - 1 };
    const row = (more) => assetsTable(books(), CHART, heading, undefined, more).rows.find((r) => r[0].startsWith("Building"));
    assert.deepEqual(row({ saysNone: true }), ["Building repair carried forward", "None", 50000, null, null, 50000]);
    assert.equal(row()[1], "", "a locked year prints as it did");
  });
});

describe("original cost and depreciation so far", () => {
  const accounts = ["custom:pump", "custom:repair"];
  it("aren't kept unless a cost was entered", () => {
    assert.equal(costsOf(books(), accounts, {}, null, null), null);
  });
  it("go on from year to year, with what was bought and without what was sold", () => {
    assert.equal(costAtEnd(40000, { opening: 16205, added: 10000, less: 0 }), 50000);
    assert.equal(costAtEnd(40000, { opening: 20000, added: 0, less: 5000 }), 30000);
    const last = books(sale(16205, 0));
    const now = books({}, [], 2026, { b: { account: "custom:repair", amount: 50000 } });
    assert.deepEqual(costsOf(now, accounts, {}, { assetCosts: { "custom:pump": 40000, "custom:repair": 80000 } }, last), { "custom:pump": 0, "custom:repair": 80000 });
    assert.equal(costsOf(now, accounts, { lock: {} }, { assetCosts: { "custom:pump": 40000 } }, last), null, "a locked year prints as it did");
  });
  it("are printed only where they are known", () => {
    const heading = { society: "Demo Society", yearLabel: "2025-2026", start: at(1, 4, 2025), asOf: at(1, 4, 2026) - 1 };
    const table = assetsTable(books(), CHART, heading, undefined, { costs: { "custom:pump": 40000 } });
    assert.deepEqual(table.rows.map((r) => r.slice(-3)), [[16205, 40000, 23795], [50000, null, null]]);
    assert.ok([...table.rows, ...table.footer].every((r) => r.length === table.columns.length));
    assert.match(table.notes.at(-1), /where it is known/);
  });
});

describe("an expense that sounds like something bought", () => {
  it("knows the television, the fridge and the water cooler", () => {
    for (const name of ["TV", "T.V.", "Television for the office", "Fridge", "Refrigerator", "Water cooler", "Purchase of TV"]) {
      assert.deepEqual([assetKind(name), soundsBought(name)], ["plant", true], name);
    }
    for (const name of ["TV repairs", "Water cooler AMC", "Cable TV charges", "Water bill"]) assert.equal(soundsBought(name), false, name);
  });
  it("takes cable or dish TV for what it is, a subscription, and more than one television for things bought", () => {
    for (const name of ["Cable TV", "Cable T.V.", "Cable-TV", "Dish TV", "Cable TV for the cabin"]) assert.equal(soundsBought(name), false, name);
    for (const name of ["TVs", "T.V.s", "TV's", "2 LED TVs", "CCTVs", "DVRs"]) assert.deepEqual([assetKind(name), soundsBought(name)], ["plant", true], name);
  });
});
