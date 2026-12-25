// The property register (propertyRegister.ts): land and building in the
// official Form X-1, a page each, with values from the books and the rest
// from the facts about the society, and the list of furniture and equipment
// for the yearly check, which agrees with the balance sheet. All made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ratesOf } from "../../src/lib/assets.ts";
import { papersXml } from "../../src/lib/paper.ts";
import { assetsOfYear, factsMissing, propertyPapers, thingsTyped } from "../../src/lib/propertyRegister.ts";
import { normaliseSociety } from "../../src/lib/society.ts";
import { accountsOfYear, statementsOfYear } from "../../src/lib/yearBooks.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const payment = (id, date, amount, expenseType, more = {}) => ({ id, yearId: "y", date, amount, transactionType: "expense", type: "debit", expenseType, paymentMethod: "bank", ...more });
const journal = (debit, credit, amount, more = {}) => ({ date: at(31, 3, 2022), narration: "", createdAt: 1, lines: [{ account: debit, debit: amount, credit: 0 }, { account: credit, debit: 0, credit: amount }], ...more });
const asset = (name, rate, createdAt) => ({ name, side: "asset", fixed: true, rate, createdAt });

const chart = { custom: { land: asset("Land & Building", 0, 1), pump: asset("Water Pump", 10, 2), furn: asset("Furniture & Fixture", 10, 3), old: asset("Bought next year", 10, 4) } };
const openingBalances = { a: { account: "custom:land", amount: 90000 }, b: { account: "custom:pump", amount: 400 }, c: { account: "custom:furn", amount: 1000 } };
const facts = {
  village: "Demo Nagar", taluka: "Demo Taluka", district: "Demo District", survey: "45/2", land: "850 sq. metres", landPrice: 23000, seller: "The builder", constructionCost: 67000,
  title: "society", titleNo: "D/55", titleOn: at(2, 3, 1995), completed: "1991", flats: 14, building: "1 building, 2 wings", insurer: "Demo Insurance", insuredSum: 500000, insuredTill: at(9, 3, 2023),
};

/** The papers of FY 2021-2022. */
function papers({ chart: setup = chart, facts: known = facts, year = { openingBalances }, transactions = [], vendors = [], now = at(1, 6, 2022), previous = null } = {}) {
  const book = (y, entries) => accountsOfYear(y, entries, statementsOfYear(y, [], entries), setup, now);
  const y = { id: "y", year: "2021-2022", bankOpeningBalance: 0, cashOpeningBalance: 0, ...year };
  const accounts = book(y, transactions);
  const all = propertyPapers({
    society: normaliseSociety({ name: "Sample Society" }),
    yearLabel: y.year,
    start: at(1, 4, 2021),
    accounts,
    previous: previous && { label: "2020-2021", accounts: book({ id: "p", year: "2020-2021", ...previous }, []) },
    assets: assetsOfYear(accounts, setup, ratesOf(setup, y)),
    facts: known,
    transactions,
    vendors,
  });
  return { accounts, x1: all.slice(0, -1), list: all.at(-1), all };
}
const rowsOf = (paper) => new Map(paper.lines.filter((l) => l.kind === "facts").flatMap((l) => l.rows));
const tableOf = (paper) => paper.lines.find((l) => l.kind === "table")?.table;

describe("Form X-1", () => {
  it("has the official columns, from the books and the facts", () => {
    const { x1 } = papers({ transactions: [payment("t", at(5, 9, 2021), 1482, "Property Tax")] });
    assert.equal(x1.length, 1);
    assert.equal(x1[0].subtitle, "Land & Building, FY 2021-2022");
    const rows = rowsOf(x1[0]);
    assert.deepEqual([...rows.keys()].join(" ").match(/\(\d+\)/g).map((n) => Number(n.slice(1, -1))), [1, 2, 3, 4, 7, 5, 6, 8, 9, 10, 11, 12, 16, 17, 18, 19, 20]);
    assert.equal(rows.get("(4), (7) Survey and city survey number"), "45/2");
    assert.equal(rows.get("(8) Taxes"), "Property Tax ₹1,482.00 in FY 2021-2022");
    assert.equal(rows.get("(9) Price of the land"), "₹23,000.00");
    assert.equal(rows.get("(12) Bought or completed"), "deed dated 02/03/1995; completed in 1991");
    assert.equal(rows.get("(16) Insured"), "with Demo Insurance, for ₹5,00,000.00, until 09/03/2023");
    assert.equal(rows.get("(20) Remarks"), "1 building, 2 wings, 14 flats and shops. The conveyance is in the society's name, deed no. D/55 dated 02/03/1995.");
    assert.deepEqual(tableOf(x1[0]).rows, [["2021-2022", 90000, null, null, 90000]]);
  });
  it("leaves a line for what nobody has entered, and says what that is", () => {
    const rows = rowsOf(papers({ facts: { village: "Demo Nagar" } }).x1[0]);
    assert.equal(rows.get("(1) Village or town"), "Demo Nagar");
    for (const label of ["(2) Taluka", "(6) Land revenue or N.A. tax", "(9) Price of the land", "(12) Bought or completed", "(16) Insured", "(20) Remarks"]) assert.equal(rows.get(label), "", label);
    assert.deepEqual(factsMissing({ ...facts, taluka: null, landPrice: null }), ["taluka", "price of the land"]);
    assert.deepEqual(factsMissing({ ...facts, landPrice: null, leaseRent: 100 }), []);
  });
  it("gives land and building a page each when the books have both", () => {
    const setup = { custom: { b: asset("Building", 5, 1), l: asset("Land", 0, 2) } };
    const year = { openingBalances: { a: { account: "custom:b", amount: 1000 }, b: { account: "custom:l", amount: 500 } } };
    const [building, land] = papers({ chart: setup, year }).x1.map(rowsOf);
    assert.equal(building.get("(5) Area"), "as for Land");
    assert.equal(building.get("(12) Bought or completed"), "completed in 1991");
    assert.deepEqual([land.get("(5) Area"), land.get("(11) Cost of construction"), land.get("(16) Insured")], ["850 sq. metres", "–", "–"]);
  });
  it("has a page from the facts alone when the books have no land or building", () => {
    const { x1 } = papers({ chart: {}, year: {}, facts: { ...facts, title: "applied" } });
    const rows = rowsOf(x1[0]);
    assert.match(rows.get("(13)–(15) Value in the books"), /^None/);
    assert.match(rows.get("(20) Remarks"), /Deemed conveyance is applied for\.$/);
    assert.equal(tableOf(x1[0]), undefined);
  });
  it("has last year's line when that year is in the app, and a loan of the society", () => {
    const setup = { custom: { b: asset("Building", 5, 1), l: { name: "Bank loan", side: "liability" } } };
    const { x1 } = papers({
      chart: setup,
      previous: { openingBalances: { a: { account: "custom:b", amount: 1000 } }, journals: { depreciation: journal("exp:Depreciation", "custom:b", 50, { date: at(31, 3, 2021) }) } },
      year: { openingBalances: { a: { account: "custom:b", amount: 950 }, l: { account: "custom:l", amount: 300 } }, journals: { depreciation: journal("exp:Depreciation", "custom:b", 47) } },
    });
    assert.deepEqual(tableOf(x1[0]).rows, [["2020-2021", 1000, null, 50, 950], ["2021-2022", 950, null, 47, 903]]);
    assert.equal(rowsOf(x1[0]).get("(17) Loans or charges on it"), "Bank loan ₹300.00");
  });
});

describe("furniture and equipment", () => {
  const cell = (list, name, header) => {
    const { columns, rows, footer } = tableOf(list);
    return [...rows, ...footer].find((r) => r[1] === name)[columns.findIndex((c) => c.header.startsWith(header))];
  };
  it("agrees with the balance sheet", () => {
    const { list, accounts } = papers({ year: { openingBalances, journals: { depreciation: journal("exp:Depreciation", "custom:pump", 40) } } });
    assert.deepEqual([cell(list, "Water Pump", "Depreciation"), cell(list, "Water Pump", "Value on 31/03/2022"), cell(list, "Water Pump", "Rate")], [40, 360, "10%"]);
    assert.equal(cell(list, "Total in the books", "Value on 31/03/2022"), 1360);
    assert.equal(accounts.assets.filter((l) => l.group === "Fixed assets").reduce((s, l) => s + l.amount, 0), 91360);
    assert.equal(tableOf(list).notes[0], "With land and building (₹90,000.00) the fixed assets of the balance sheet come to ₹91,360.00.");
  });
  it("has room to write in every line, and some lines more", () => {
    const { columns, rows, footer } = tableOf(papers().list);
    assert.ok(columns.some((c) => c.header.startsWith("Seen\u00A0on")));
    [...rows, ...footer].forEach((r) => assert.equal(r.length, columns.length));
    assert.deepEqual(rows.map((r) => r[1]), ["Water Pump", "Furniture & Fixture", "", "", "", "", ""]);
    assert.ok(!columns.some((c) => /Sold/.test(c.header)));
  });
  it("has what was typed: beside its line in the books, or on a line of its own", () => {
    const things = "water pump 2 HP, 1, pump room\n\n Chairs , 20, office\nCupboard";
    assert.deepEqual(thingsTyped({ things }), [{ name: "water pump 2 HP", details: "1, pump room" }, { name: "Chairs", details: "20, office" }, { name: "Cupboard", details: "" }]);
    const { list } = papers({ facts: { things } });
    assert.deepEqual(tableOf(list).rows.slice(0, 4).map((r) => r.slice(0, 3)), [[1, "Water Pump", "water pump 2 HP, 1, pump room"], [2, "Furniture & Fixture", ""], [3, "Chairs", "20, office"], [4, "Cupboard", ""]]);
    assert.ok(tableOf(list).notes.some((n) => /^Without a value/.test(n)));
  });
  it("says when a thing was bought and from whom, as its payment does", () => {
    const transactions = [payment("t1", at(12, 6, 2021), 700, "Repairs", { vendorId: "v" }), payment("t2", at(20, 6, 2021), 90, "Repairs"), payment("t3", at(1, 8, 2021), 300, "Chairs", { payee: "Demo Furniture" })];
    const journals = { j: journal("custom:pump", "exp:Repairs", 700), k: journal("custom:furn", "exp:Chairs", 250) };
    const { list } = papers({ year: { openingBalances, journals }, transactions, vendors: [{ id: "v", name: "Demo Pumps" }] });
    assert.equal(cell(list, "Water Pump", "How many"), "bought 12/06/2021 from Demo Pumps");
    // Only a part of a payment: it can't be said which day it was.
    assert.equal(cell(list, "Furniture & Fixture", "How many"), "bought in the year");
    assert.equal(cell(list, "Water Pump", "Bought"), 700);
  });
  it("names no day and no seller when more than one payment, or none, has the amount", () => {
    const named = (transactions, amount) => cell(papers({ year: { openingBalances, journals: { j: journal("custom:pump", "exp:Repairs", amount) } }, transactions }).list, "Water Pump", "How many");
    const [plumber, pump] = [payment("t1", at(5, 5, 2021), 5000, "Repairs", { payee: "Demo Plumber" }), payment("t2", at(10, 9, 2021), 5000, "Repairs", { payee: "Demo Pumps" })];
    assert.equal(named([pump], 5000), "bought 10/09/2021 from Demo Pumps");
    assert.equal(named([plumber, pump], 5000), "bought in the year");
    assert.equal(named([plumber, pump], 10000), "bought in the year", "paid in two parts");
  });
  it("shows what was sold only in a year in which something was", () => {
    const { list } = papers({ year: { openingBalances, journals: { j: journal("exp:Loss on sale", "custom:pump", 400) } } });
    assert.deepEqual([cell(list, "Water Pump", "Sold"), cell(list, "Water Pump", "Value on 31/03/2022")], [400, 0]);
  });
  it("says that the depreciation is still to come, or that there is none", () => {
    assert.ok(tableOf(papers().list).notes.includes("No depreciation is charged in the year's accounts."));
    const running = papers({ now: at(9, 8, 2021) });
    assert.ok(tableOf(running.list).notes.includes("The year's depreciation is worked out after its last day."));
    assert.equal(running.list.subtitle, "As on 09/08/2021");
    assert.equal(tableOf(running.x1[0]).rows[0][0], "2021-2022, up to 09/08/2021");
  });
});

describe("a society with nothing entered", () => {
  it("still gets both papers to fill in by hand", () => {
    const { all, list } = papers({ chart: {}, facts: {}, year: {} });
    assert.deepEqual(all.map((p) => p.title), ["Property register: Form X-1 (rule 65)", "Furniture and equipment"]);
    assert.equal(tableOf(list).footer, undefined);
    assert.deepEqual(tableOf(list).notes, ["The books have no furniture or equipment."]);
    assert.ok(!/undefined|NaN|null/.test(papersXml(all)));
  });
});
