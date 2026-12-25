// Last year's balance sheet typed on one form (src/lib/lastYearSheet.ts): it
// is saved as this year's opening balances, wherever each of them is kept.
// Every name and amount is made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { accountInfo, buildAccounts, closingAsOpening, headKey, openingDifferences } from "../../src/lib/accounts.ts";
import { READY_ASSETS } from "../../src/lib/assetNames.ts";
import { assetRegister, fixedAssets, maybeAssets, proposedRate, ratesOf, usualRateFor } from "../../src/lib/assets.ts";
import { bankAccounts, bankOpenings } from "../../src/lib/banks.ts";
import { buildFinalStatements } from "../../src/lib/finalStatements.ts";
import { SECTIONS, depositsTotal, isSurplusName, lastYearSheet, newItemProblem, listedDues, rateProblem, receiptsProblem, resultsApart, savedSurplus, sheetTotals, sheetUpdates, surplusAmount, surplusBalance, surplusTyped } from "../../src/lib/lastYearSheet.ts";
import { buildYearStatements, membersCarriedForward, membersOnFirstDay } from "../../src/lib/memberDues.ts";
import { buildTallyBooks } from "../../src/lib/tally.ts";
import { ledgerOf } from "../../src/components/LedgerTable.tsx";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const AUDIT = "exp:Audit Fee & A/C Fee";
const CHART = {
  funds: { sf: { name: "Sinking fund" } },
  custom: { pump: { name: "Motor pump", side: "asset", fixed: true, rate: 10 }, loan: { name: "Loan from the bank", side: "liability" } },
  banks: { main: { name: "First Bank" }, b1: { name: "Second Bank", createdAt: 1 } },
};
const YEAR = {
  year: "2020-2021",
  cashOpeningBalance: 300,
  bankOpeningBalance: 7000,
  openingBalances: {
    o1: { account: "shareCapital", amount: 5000 },
    o2: { account: "depositsPaid", amount: 900, note: "Water meter" },
    o3: { account: "depositsPaid", amount: 1100, note: "Electricity meter" },
    o4: { account: "payables", amount: 2500, head: AUDIT, note: "Audit of last year" },
  },
};
const sheetOf = (year = YEAR, chart = CHART) =>
  lastYearSheet({ chart, banks: bankAccounts(chart), openings: bankOpenings(year), cashOpening: year.cashOpeningBalance || 0, items: year.openingBalances });
const typedAs = (lines, changes = {}) => Object.fromEntries(lines.map((l) => [l.id, { amount: l.amount, head: l.head, ...changes[l.id] }]));
const save = (lines, changes, added = []) => {
  let n = 0;
  return sheetUpdates({ societyId: "s", yearId: "y", lines, typed: typedAs(lines, changes), added, newKey: () => `k${++n}`, now: 1 });
};
/** The database after `updates`, for the year and the society's accounts. */
const apply = (year, chart, updates) => {
  const root = structuredClone({ financialYears: { y: year }, societies: { s: { accounts: chart } } });
  Object.entries(updates).forEach(([path, value]) => {
    const keys = path.split("/");
    const last = keys.pop();
    const parent = keys.reduce((o, k) => (o[k] ??= {}), root);
    if (value === null) delete parent[last];
    else parent[last] = value;
  });
  return { year: root.financialYears.y, chart: root.societies.s.accounts };
};
const MEMBERS = new Map([
  ["a", { openingDue: 400, closingDue: 0, dueAsOfToday: 0, rows: [] }],
  ["b", { openingDue: -100, closingDue: 0, dueAsOfToday: 0, rows: [] }],
]);
const booksOf = (year, chart) => {
  const accounts = buildAccounts({
    yearStart: at(1, 4, 2020), yearEnd: at(1, 4, 2021), now: at(1, 5, 2026),
    bankOpening: year.bankOpeningBalance || 0, bankOpenings: year.bankOpenings, cashOpening: year.cashOpeningBalance || 0,
    transactions: [], statements: MEMBERS, demands: [], chart, opening: year.openingBalances, journals: {},
  });
  return { accounts, ...buildFinalStatements({ accounts, year, transactions: [], statements: MEMBERS, demands: [], chart }) };
};

describe("the form", () => {
  it("lists the lines of a balance sheet in the printed order, with what is saved", () => {
    const lines = sheetOf();
    const saved = lines.filter((l) => l.amount).map((l) => [l.side, l.label, l.note, l.amount]);
    assert.deepEqual(saved, [
      ["liabilities", "Share capital", "", 5000],
      ["liabilities", "A/c & audit fee", "Audit of last year", 2500],
      ["assets", "Cash in hand", "", 300],
      ["assets", "First Bank", "", 7000],
      ["assets", "Deposits paid (electricity, water …)", "Water meter", 900],
      ["assets", "Deposits paid (electricity, water …)", "Electricity meter", 1100],
    ]);
    const labels = lines.map((l) => l.label);
    for (const name of ["Reserve fund (general)", "Sinking fund", "Loan from the bank", "Second Bank", "Investments (fixed deposits)", "Motor pump"]) {
      assert.ok(labels.includes(name), `${name} can be entered`);
    }
    assert.ok(!labels.some((l) => /Contra|net of depreciation/.test(l)), "no transfers, no single figure beside the assets listed one by one");
    assert.equal(new Set(lines.map((l) => l.id)).size, lines.length, "every line has its own id");
  });

  it("offers one figure for all fixed assets while none is listed by itself", () => {
    assert.ok(sheetOf(YEAR, {}).some((l) => l.account === "fixedAssets"));
    const both = sheetOf({ ...YEAR, openingBalances: { x: { account: "fixedAssets", amount: 50 } } });
    assert.ok(both.some((l) => l.account === "fixedAssets" && l.amount === 50), "a figure that is saved is never hidden");
  });

  it("works out the Income & Expenditure A/c as the final accounts do, surplus or deficit", () => {
    const lines = sheetOf();
    const totals = sheetTotals(lines, { dues: 400, advances: 100 });
    assert.deepEqual(totals, { liabilities: 9700, assets: 9700, surplus: 2100, difference: 0 });
    assert.equal(booksOf(YEAR, CHART).accounts.openingGeneralFund, totals.surplus);

    const year = { ...YEAR, openingBalances: { ...YEAR.openingBalances, o1: { account: "shareCapital", amount: 9000 } } };
    const deficit = sheetTotals(sheetOf(year), { dues: 400, advances: 100 });
    assert.equal(deficit.surplus, -1900);
    assert.deepEqual([deficit.liabilities, deficit.assets], [11600, 11600]);
    assert.equal(booksOf(year, CHART).accounts.openingGeneralFund, -1900);
  });
});

describe("saving it", () => {
  it("writes nothing when nothing changed", () => {
    assert.deepEqual(save(sheetOf(), {}), { updates: {}, changed: [] });
  });

  it("writes only what changed, each in its own place, and keeps notes and heads", () => {
    const lines = sheetOf();
    const { updates, changed } = save(lines, {
      cash: { amount: 350 },
      bank: { amount: 7100.456 },
      "bank:b1": { amount: 80 },
      "item:o2": { amount: 950 },
      "item:o3": { amount: 0 },
      "item:o4": { amount: 2600 },
      "fund:sf": { amount: 12000 },
    });
    assert.deepEqual(updates, {
      "financialYears/y/cashOpeningBalance": 350,
      "financialYears/y/bankOpeningBalance": 7100.46,
      "financialYears/y/bankOpenings/b1": 80,
      "financialYears/y/openingBalances/o2": { account: "depositsPaid", amount: 950, head: null, note: "Water meter" },
      "financialYears/y/openingBalances/o3": null,
      "financialYears/y/openingBalances/o4": { account: "payables", amount: 2600, head: AUDIT, note: "Audit of last year" },
      "financialYears/y/openingBalances/k1": { account: "fund:sf", amount: 12000, head: null, note: "" },
    });
    assert.equal(changed.length, 7);
    assert.ok(changed.some((c) => c.name.endsWith("(Water meter)") && c.before === 900 && c.after === 950));
  });

  it("saves a change of what an outstanding amount is for", () => {
    const { updates } = save(sheetOf(), { "item:o4": { head: "exp:Water Bill" } });
    assert.deepEqual(updates, {
      "financialYears/y/openingBalances/o4": { account: "payables", amount: 2500, head: "exp:Water Bill", note: "Audit of last year" },
    });
  });

  it("adds funds, unpaid bills, assets and other items, which then stand in the balance sheet", () => {
    const { updates } = save(sheetOf(), {}, [
      { kind: "fund", name: " Repairs and maintenance fund ", head: "", amount: 4000 },
      { kind: "unpaid", name: "", head: "exp:Water Bill", amount: 600 },
      { kind: "owed", name: "Security deposit of the contractor", head: "", amount: 1000 },
      { kind: "asset", name: "Office cupboard", head: "", amount: 2000 },
      { kind: "owned", name: "Shares of the federation", head: "", amount: 500 },
      { kind: "fund", name: "Left empty", head: "", amount: 0 },
    ]);
    const { year, chart } = apply(YEAR, CHART, updates);
    assert.deepEqual(Object.values(chart.funds).map((f) => [f.name, f.kind]), [["Sinking fund", undefined], ["Repairs and maintenance fund", "repair"]]);
    assert.ok(Object.values(chart.custom).some((c) => c.name === "Office cupboard" && c.fixed && c.side === "asset"));

    const { accounts, bs } = booksOf(year, chart);
    const last = (side, label) => bs[side].rows.find((r) => r.label === label)?.previous;
    assert.equal(last("left", "Repairs and maintenance fund"), 4000);
    assert.equal(last("left", "Water Bill payable"), 600);
    assert.equal(last("left", "Security deposit of the contractor"), 1000);
    assert.equal(last("right", "Office cupboard"), 2000);
    assert.equal(last("right", "Shares of the federation"), 500);
    assert.equal(bs.left.previousTotal, bs.right.previousTotal, "the last-year column agrees on both sides");
    assert.equal(bs.left.previousTotal, sheetTotals(sheetOf(year, chart), { dues: 400, advances: 100 }).liabilities, "and is the total the form showed");
    // Known as last year's: paying it isn't this year's expense (unpaid-bills.test.mjs).
    assert.deepEqual(accounts.unpaid.map((u) => [u.head, u.left]), [["Audit Fee & A/C Fee", 2500], ["Water Bill", 600]]);
  });

  it("keeps the depreciation typed beside each fixed asset, which the year is then charged", () => {
    const lines = lastYearSheet({ chart: CHART, banks: [], openings: {}, cashOpening: 0, items: YEAR.openingBalances, rates: ratesOf(CHART, null) });
    assert.deepEqual(lines.filter((l) => l.rate !== undefined).map((l) => [l.label, l.rate]), [["Motor pump", 10]], "only things that wear out have one");
    const pump = lines.find((l) => l.label === "Motor pump").id;
    const added = [
      { kind: "asset", side: "assets", name: "Battery", head: "", amount: 8200, rate: 35 },
      { kind: "asset", side: "assets", name: "Terrace canopy", head: "", amount: 5600, rate: 12.5 },
    ];
    const { updates, changed } = save(lines, { [pump]: { amount: 6400, rate: 35 } }, added);
    assert.equal(updates["financialYears/y/depreciationRates/custom:pump"], 35, "with the year, so older years keep theirs");
    assert.ok(changed.some((c) => c.percent && c.before === 10 && c.after === 35));
    const { year, chart } = apply(YEAR, CHART, updates);
    const rates = ratesOf(chart, year);
    const { accounts } = booksOf(year, chart);
    assert.deepEqual(
      assetRegister(accounts, chart, rates).map((a) => [a.name, a.opening, a.rate, a.worked]).sort(),
      [["Battery", 8200, 35, 2870], ["Motor pump", 6400, 35, 2240], ["Terrace canopy", 5600, 12.5, 700]],
    );
    // Typed as it was: nothing to save.
    assert.deepEqual(save(lines, { [pump]: { rate: 10 } }), { updates: {}, changed: [] });
    assert.match(rateProblem(lines, typedAs(lines, { [pump]: { rate: 120 } }), []), /^Motor pump: .*between 0 and 100/);
    assert.match(rateProblem(lines, typedAs(lines), [{ ...added[0], rate: -5 }]), /^Battery: /);
    assert.equal(rateProblem(lines, typedAs(lines), added), "");
  });

  it("proposes the rate the society already uses for such a thing, else the usual one", () => {
    READY_ASSETS.forEach((name) => {
      assert.ok(usualRateFor(name, 2025) > 0, `${name} has a usual rate`);
      assert.equal(newItemProblem([{ kind: "asset", side: "assets", name, head: "", amount: 10 }], []), "", `${name} can be saved`);
    });
    const chart = { custom: { lift: { name: "Lift", side: "asset", fixed: true, rate: 35 } } };
    const assets = fixedAssets(chart);
    assert.equal(proposedRate("Battery", 2025, assets), 35);
    assert.equal(proposedRate("Cupboard", 2025, assets), 10, "another kind of thing");
    assert.equal(proposedRate("Battery", 2025, []), usualRateFor("Battery", 2025));
    assert.equal(proposedRate("Statue", 2025, assets), null, "the name doesn't say");
  });

  it("the cash and bank typed there open the cash book and the Receipt & Payment account", () => {
    const { year, chart } = apply({ year: "2020-2021" }, {}, save(sheetOf({ year: "2020-2021" }, {}), { cash: { amount: 120 }, bank: { amount: 4500 } }).updates);
    const { rp } = booksOf(year, chart);
    assert.deepEqual(rp.left.rows.slice(1, 3).map((r) => r.amount), [120, 4500]);
  });

  it("says what is wrong with an added item", () => {
    const lines = sheetOf();
    const item = (more) => [{ kind: "fund", name: "", head: "", amount: 100, ...more }];
    assert.match(newItemProblem(item({}), lines), /Write the name/);
    assert.match(newItemProblem(item({ name: "sinking  FUND" }), lines), /already in the list/);
    assert.match(newItemProblem(item({ name: "Reserve Fund" }), lines), /already in the list/);
    assert.match(newItemProblem(item({ kind: "unpaid" }), lines), /what the unpaid bill is for/);
    assert.match(newItemProblem([...item({ name: "Lift fund" }), ...item({ name: "Lift Fund" })], lines), /already in the list/);
    assert.equal(newItemProblem(item({ name: "Lift fund" }), lines), "");
    assert.equal(newItemProblem(item({ amount: 0 }), lines), "", "an empty line is simply left out");
  });
});

describe("what members owe, added as an item of its own", () => {
  const chart = { ...CHART, custom: { ...CHART.custom, dues: { name: "Member dues", side: "asset", fixed: true } } };
  it("is known in the sheet, and is no fixed asset", () => {
    const year = { ...YEAR, openingBalances: { ...YEAR.openingBalances, d: { account: "custom:dues", amount: 640 } } };
    const line = sheetOf(year, chart).find((l) => l.label === "Member dues");
    assert.deepEqual([line.dues, line.group, line.itemId, line.amount], [true, "Members' dues", "d", 640]);
    assert.ok(sheetOf().every((l) => !l.dues));
  });
  it("can't be added again, and money isn't saved as a fixed asset", () => {
    const add = (kind, name) => [{ kind, name, head: "", amount: 100 }];
    assert.match(newItemProblem(add("asset", "Members' dues"), sheetOf()), /has its own heading/);
    assert.match(newItemProblem(add("owned", "Maintenance arrears"), sheetOf()), /its own heading, Members' dues/);
    assert.equal(newItemProblem(add("asset", "Water meter deposit"), sheetOf()), "");
    const { updates } = save(sheetOf(), {}, [...add("asset", "Water meter deposit"), ...add("asset", "Water meter")]);
    const made = Object.values(updates).filter((v) => v?.name).map((v) => [v.name, !!v.fixed]);
    assert.deepEqual(made, [["Water meter deposit", false], ["Water meter", true]]);
  });
});

describe("a field added under a heading", () => {
  const item = (kind, name, amount, head = "") => ({ kind, name, head, amount });
  const added = [
    item("capital", "Share application money", 110),
    item("reserve", "Premium on nomination", 120),
    item("fund", "Cultural fund", 130),
    item("owed", "Deposit of the contractor", 140),
    item("unpaid", "Provision for painting", 150),
    item("unpaid", "", 160, "exp:Water Bill"),
    item("investment", "Shares of the federation", 170),
    item("deposit", "Gas meter deposit", 180),
    item("asset", "Office cupboard", 190),
    item("owned", "Stamps in hand", 200),
    item("current", "Insurance claim due", 210),
    item("dues", "Shed", 220),
  ];
  const { updates, changed } = save(sheetOf(), {}, added);
  const { year, chart } = apply(YEAR, CHART, updates);
  const under = Object.fromEntries(
    Object.values(SECTIONS).flat().map((s) => [s.title, sheetOf(year, chart).filter((l) => s.groups.includes(l.group) && l.amount).map((l) => [l.label, l.amount])]),
  );

  it("can be added under every heading of the form", () => {
    const kinds = Object.values(SECTIONS).flat().flatMap((s) => (s.adds || []).map((a) => a.kind));
    assert.deepEqual(kinds.filter((k) => k !== "bank" && k !== "receipt").sort(), [...new Set(added.map((a) => a.kind))].sort());
    assert.ok(sheetOf().every((l) => Object.values(SECTIONS).flat().some((s) => s.groups.includes(l.group))), "every line has its heading");
    assert.equal(changed.length, added.length);
  });

  it("stands under that heading when the form is opened again", () => {
    const has = (title, ...line) => assert.ok(under[title].some((l) => l[0] === line[0] && l[1] === line[1]), `${line[0]} under ${title}: ${JSON.stringify(under[title])}`);
    has("Share capital", "Share application money", 110);
    has("Reserve fund", "Reserve fund – Premium on nomination", 120);
    has("Other funds", "Cultural fund", 130);
    has("Deposits & other liabilities", "Deposit of the contractor", 140);
    has("Outstanding liabilities & provision", "Provision for painting", 150);
    has("Outstanding liabilities & provision", "Water Bill", 160);
    has("Investments", "Shares of the federation", 170);
    has("Deposits & advances", "Gas meter deposit", 180);
    has("Fixed assets", "Office cupboard", 190);
    has("Other assets", "Stamps in hand", 200);
    has("Current assets", "Insurance claim due", 210);
    has("Members' dues", "Shed dues", 220);
  });

  it("is printed under it too, and the sides agree", () => {
    const { bs } = booksOf(year, chart);
    const headingOf = (side, label) => {
      const at = bs[side].rows.findIndex((r) => r.label === label);
      assert.ok(at >= 0, `${label} is printed`);
      return bs[side].rows.slice(0, at + 1).findLast((r) => r.heading).label;
    };
    assert.equal(headingOf("left", "Share application money"), "Share capital");
    assert.equal(headingOf("left", "Premium on nomination"), "Reserve fund");
    assert.equal(headingOf("left", "Provision for painting"), "Outstanding liabilities & provision");
    assert.equal(headingOf("left", "Water Bill payable"), "Outstanding liabilities & provision");
    assert.equal(headingOf("right", "Gas meter deposit"), "Deposits & advances");
    assert.equal(headingOf("right", "Insurance claim due"), "Current assets");
    // These print as lines of their own.
    for (const [side, label] of [["left", "Cultural fund"], ["left", "Deposit of the contractor"], ["right", "Shares of the federation"], ["right", "Office cupboard"], ["right", "Stamps in hand"]]) {
      assert.equal(headingOf(side, label), label);
    }
    assert.equal(bs.left.total, bs.right.total);
    assert.equal(bs.left.previousTotal, bs.right.previousTotal);
    for (const side of ["left", "right"]) {
      assert.equal(bs[side].rows.reduce((s, r) => s + (r.previous || 0), 0), bs[side].previousTotal);
      assert.equal(bs[side].rows.reduce((s, r) => s + (r.amount || 0), 0), bs[side].total);
    }
  });

  it("opens the next year under the same heading", () => {
    const next = closingAsOpening(booksOf(year, chart).accounts);
    const of = (name) => next.find((o) => accountInfo(o.account, chart).name === name);
    for (const [name, group, amount] of [["Provision for painting", "Current liabilities", 150], ["Gas meter deposit", "Deposits and advances", 180], ["Reserve fund – Premium on nomination", "Reserve fund", 120]]) {
      assert.deepEqual([of(name).amount, accountInfo(of(name).account, chart).group], [amount, group]);
    }
  });

  it("isn't added twice, nor under a name that has its own line", () => {
    const lines = sheetOf(year, chart);
    const problem = (kind, name) => newItemProblem([item(kind, name, 5)], lines);
    assert.match(problem("reserve", "Reserve fund - premium on nomination"), /already in the list/);
    assert.match(problem("reserve", "Entrance fees"), /already in the list/);
    assert.match(problem("reserve", "Reserve Fund"), /already in the list/);
    assert.match(problem("unpaid", "Provision for painting"), /already in the list/);
    assert.match(problem("current", "Members' dues"), /has its own heading/);
    assert.equal(problem("unpaid", "Provision for the lift"), "");
    assert.match(newItemProblem([item("unpaid", "", 5)], lines), /or write its name/);
    assert.match(problem("unpaid", "Fixed deposit"), /Write a fuller name/, "its payment goes by the name, and that head is for deposits");
  });

  it("is offered in the words of the heading", () => {
    const { title, adds } = SECTIONS.liabilities.at(-1);
    assert.equal(adds[0].label, `Add ${title}`);
  });

  it("isn't offered for depreciation when it is money", () => {
    const { accounts } = booksOf(year, chart);
    assert.deepEqual(maybeAssets(accounts, chart).items.map((i) => i.name), ["Stamps in hand"]);
  });
});

describe("outstanding liabilities & provision", () => {
  const unpaid = (lines) => lines.filter((l) => l.account === "payables").map((l) => [l.label, l.head, l.amount, !!l.named]);

  it("has a line for the audit fee and one for the education fund, then the others", () => {
    assert.deepEqual(unpaid(sheetOf({ year: "2020-2021" })), [
      ["A/c & audit fee", AUDIT, 0, true],
      ["Education fund", "exp:Education Fund", 0, true],
      ["Other outstanding expenses", "", 0, false],
    ]);
    const year = { openingBalances: { a: { account: "payables", amount: 70, head: "exp:Water Bill" }, b: { account: "payables", amount: 30, head: "exp:Education Fund" }, c: { account: "payables", amount: 5 } } };
    assert.deepEqual(unpaid(sheetOf(year)), [
      ["A/c & audit fee", AUDIT, 0, true],
      ["Education fund", "exp:Education Fund", 30, true],
      ["Water Bill", "exp:Water Bill", 70, true],
      ["Other outstanding expenses", "", 5, false],
    ]);
  });

  it("saves each for its head, so it stands under its name and its payment isn't this year's expense", () => {
    const { updates } = save(sheetOf({ year: "2020-2021" }), { "payables:exp:Audit Fee & A/C Fee": { amount: 900 }, "payables:exp:Education Fund": { amount: 40 } });
    assert.deepEqual(Object.values(updates), [
      { account: "payables", amount: 900, head: AUDIT, note: "" },
      { account: "payables", amount: 40, head: "exp:Education Fund", note: "" },
    ]);
    const { year, chart } = apply({ year: "2020-2021" }, CHART, updates);
    const rows = booksOf(year, chart).bs.left.rows;
    const at = rows.findIndex((r) => r.label === "Outstanding liabilities & provision");
    assert.deepEqual(rows.slice(at + 1, at + 4).map((r) => [r.label, r.previous]), [["Audit Fee & A/C Fee payable", 900], ["Education Fund payable", 40], ["Advances from members", 100]]);
  });

  it("leaves the education fund out where the society keeps it as a fund", () => {
    const chart = { funds: { ed: { name: "Education and training fund" } }, heads: { [headKey("expense", "Education Fund")]: "fund:ed" } };
    assert.deepEqual(unpaid(sheetOf({ year: "2020-2021" }, chart)).map(([label]) => label), ["A/c & audit fee", "Other outstanding expenses"]);
  });
});

describe("the Income & Expenditure A/c, typed", () => {
  const members = { dues: 400, advances: 100 };
  const saveFund = (year, typed, chart = CHART, changes = {}) =>
    sheetUpdates({ societyId: "s", yearId: "y", lines: sheetOf(year, chart), typed: typedAs(sheetOf(year, chart), changes), surplus: { saved: savedSurplus(year.openingBalances), typed }, newKey: () => "k", now: 1 });

  it("is saved in its two printed lines and read back", () => {
    const { updates, changed } = saveFund(YEAR, { last: 2600, year: -500 });
    assert.deepEqual(updates, {
      "financialYears/y/openingBalances/surplusLast": { account: "generalFund", amount: 2600, head: null, note: "As per last balance sheet" },
      "financialYears/y/openingBalances/surplusYear": { account: "generalFund", amount: -500, head: null, note: "Current year deficit" },
    });
    assert.equal(changed.length, 2);
    const { year } = apply(YEAR, CHART, updates);
    assert.deepEqual(savedSurplus(year.openingBalances), { last: 2600, year: -500 });
    assert.equal(surplusBalance(savedSurplus(year.openingBalances)), 2100);
    assert.deepEqual(saveFund(year, { last: 2600, year: -500 }), { updates: {}, changed: [] }, "nothing is written again");
    assert.ok(!sheetOf(year).some((l) => l.account === "generalFund"), "and it isn't listed among the other lines");
    // Emptied, it is worked out again.
    const cleared = apply(year, CHART, saveFund(year, { last: null, year: null }).updates).year;
    assert.equal(surplusBalance(savedSurplus(cleared.openingBalances)), null);
    assert.equal(booksOf(cleared, CHART).accounts.openingGeneralFund, 2100);
  });

  it("agrees with the printed total: nothing else changes in the accounts", () => {
    const { year } = apply(YEAR, CHART, saveFund(YEAR, { last: 2600, year: -500 }).updates);
    const before = booksOf(YEAR, CHART);
    const after = booksOf(year, CHART);
    assert.equal(sheetTotals(sheetOf(year), members, 2100).difference, 0);
    assert.equal(after.accounts.openingDifference, 0);
    assert.deepEqual(after.bs, before.bs);
    assert.deepEqual(after.accounts.trial, before.accounts.trial);
    assert.deepEqual(after.accounts.checks, before.accounts.checks);
  });

  for (const [name, last, gap, side, other] of [
    ["the assets are more", 1700, 400, "left", "right"],
    ["the liabilities are more", 2350, -250, "right", "left"],
    ["it was a deficit", -300, 2400, "left", "right"],
  ]) {
    it(`shows the gap on its own line when ${name}`, () => {
      const { year } = apply(YEAR, CHART, saveFund(YEAR, { last, year: null }).updates);
      const totals = sheetTotals(sheetOf(year), members, last);
      assert.deepEqual([totals.surplus, totals.difference], [last, gap]);
      const { accounts, bs } = booksOf(year, CHART);
      assert.deepEqual([accounts.openingGeneralFund, accounts.openingDifference], [last, gap]);
      const line = bs[side].rows.find((r) => r.label === "Difference in opening balances");
      assert.deepEqual([line.previous, line.amount], [Math.abs(gap), Math.abs(gap)]);
      assert.ok(!bs[other].rows.some((r) => r.label === "Difference in opening balances"));
      assert.equal(bs.left.previousTotal, bs.right.previousTotal);
      assert.equal(bs.left.total, bs.right.total);
      assert.equal(accounts.totalLiabilities, accounts.totalAssets);
      const sum = (key) => Math.round(accounts.trial.reduce((s, r) => s + r[key], 0) * 100) / 100;
      assert.equal(sum("debit"), sum("credit"), "the trial balance agrees");
      assert.equal(accounts.checks.filter((c) => /two sides of last year's balance sheet/.test(c.text)).length, 1);
      assert.ok(!accounts.checks.some((c) => /Difference in opening balances comes to/.test(c.text)));
      // Tally gets it as a suspense ledger, and its opening balances still total zero.
      const books = buildTallyBooks({ result: accounts, chart: CHART, demands: [], statements: new Map(), transactions: [], bankLedgers: { bank: "Demo Bank" }, memberLedger: () => "", yearStart: at(1, 4, 2020) });
      assert.equal(books.ledgers.find((l) => l.name === "Difference in opening balances").parent, "Suspense A/c");
      assert.ok(Math.abs(books.ledgers.reduce((s, l) => s + l.opening, 0)) < 0.005);
    });
  }

  it("a gap that is never put right goes into the next year as a gap, not as surplus", () => {
    const { year } = apply(YEAR, CHART, saveFund(YEAR, { last: 1700, year: null }).updates);
    const { accounts } = booksOf(year, CHART);
    const items = closingAsOpening(accounts);
    assert.ok(!items.some((i) => i.account === "generalFund"));
    assert.equal(items.find((i) => i.account === "openingDifference").amount, -400);
    assert.deepEqual(openingDifferences(accounts, { ...items, surplusLast: { account: "generalFund", amount: 1 } }, CHART), []);
  });

  it("takes over an item the society had added for it", () => {
    for (const name of ["Income and Expenditure", "Incom And Expenditure", "Income & Expenditure A/c", "INCOME AND EXPENDITURE A/C"]) assert.ok(isSurplusName(name), name);
    for (const name of ["Income received in advance", "Other income", "Expenditure payable"]) assert.ok(!isSurplusName(name), name);
    const chart = { ...CHART, custom: { ...CHART.custom, ie: { name: "Income and Expenditure", side: "liability" } } };
    const year = { ...YEAR, openingBalances: { ...YEAR.openingBalances, mine: { account: "custom:ie", amount: 2100 } } };
    const own = sheetOf(year, chart).filter((l) => l.surplus);
    assert.deepEqual(own.map((l) => [l.label, l.amount]), [["Income and Expenditure", 2100]]);
    const { updates } = saveFund(year, { last: 2100, year: null }, chart, { [own[0].id]: { amount: 0 } });
    const moved = apply(year, chart, updates);
    assert.ok(!("mine" in moved.year.openingBalances));
    const { bs, accounts } = booksOf(moved.year, moved.chart);
    assert.equal(accounts.openingDifference, 0);
    assert.ok(!bs.left.rows.some((r) => r.label === "Income and Expenditure"));
    assert.equal(bs.left.rows.find((r) => r.label === "As per last balance sheet").previous, 2100);
    assert.match(newItemProblem([{ kind: "owed", name: "Income & Expenditure", head: "", amount: 5 }], sheetOf()), /its own lines/);
  });
});

describe("members' dues of last year", () => {
  const demands = [{ id: "h", name: "Maintenance", frequency: "monthly", mode: "same", amount: 100, memberAmounts: {}, dueDate: null, incomeHead: "Member Contribution A/C", order: 0 }];
  const members = [
    { id: "a", name: "Asha Demo", wing: "A", flatNumber: "1" },
    { id: "b", name: "Bharat Demo", wing: "A", flatNumber: "2", exitDate: at(10, 8, 2020), nextMemberId: "c" },
    { id: "c", name: "Charu Demo", wing: "A", flatNumber: "2", joinDate: at(10, 8, 2020), previousMemberId: "b" },
    { id: "d", name: "Dinesh Demo", wing: "A", flatNumber: "3", exitDate: at(1, 6, 2018) },
  ];

  it("asks for those who had a flat on the first day, not for a buyer of later in the year", () => {
    assert.deepEqual(membersOnFirstDay(members, "2020-2021").map((m) => m.id), ["a", "b"]);
    assert.deepEqual(membersOnFirstDay(members, "2021-2022").map((m) => m.id), ["a", "c"]);
  });

  it("brings forward what each account closed with", () => {
    const transactions = [
      { id: "t", date: at(5, 4, 2019), amount: 1500, transactionType: "income", type: "credit", incomeType: "Member Contribution A/C", paymentMethod: "cash", memberId: "a", memberName: "Asha Demo" },
      { id: "u", date: at(5, 4, 2019), amount: 500, transactionType: "income", type: "credit", incomeType: "Member Contribution A/C", paymentMethod: "cash", memberId: "b", memberName: "Bharat Demo" },
    ];
    const last = buildYearStatements({ members, yearLabel: "2019-2020", demands, transactions, now: at(1, 5, 2026) });
    const carried = membersCarriedForward(members, "2020-2021", last);
    assert.deepEqual(carried.dues.a, { openingDue: -300, openingInterest: null });
    assert.deepEqual(carried.dues.b, { openingDue: 700, openingInterest: null });
    assert.ok(!("d" in carried.dues), "left long ago with nothing pending");
    assert.deepEqual([carried.arrears, carried.advance, carried.interest], [700, 300, 0]);
  });
});

describe("the cash and bank ledgers", () => {
  it("are marked as money, so their columns read Received (Dr) and Paid (Cr)", () => {
    const { accounts } = booksOf(YEAR, CHART);
    assert.equal(ledgerOf(accounts, "cash", CHART).money, true);
    assert.equal(ledgerOf(accounts, "bank", CHART).money, true);
    assert.equal(ledgerOf(accounts, "bank:b1", CHART).money, true);
    assert.equal(ledgerOf(accounts, "members", CHART).money, false);
    assert.equal(ledgerOf(accounts, "shareCapital", CHART).money, false);
  });
});

describe("members' dues, one amount for each kind", () => {
  const add = (name, amount) => ({ kind: "dues", name, head: "", amount });
  it("are saved as items of their own, and printed as lines under one heading", () => {
    const { updates, changed } = save(sheetOf(), {}, [add("Maintenance", 640), add("Repair fund arrears", 260)]);
    assert.deepEqual(changed.map((c) => [c.name, c.after]), [["Maintenance dues", 640], ["Repair fund arrears", 260]]);
    const { year, chart } = apply(YEAR, CHART, updates);
    const lines = sheetOf(year, chart).filter((l) => l.dues);
    assert.deepEqual(lines.map((l) => [l.label, l.group, l.amount]), [["Maintenance dues", "Members' dues", 640], ["Repair fund arrears", "Members' dues", 260]]);
    const { bs, accounts } = booksOf(year, chart);
    const at = bs.right.rows.findIndex((r) => r.label === "Members' dues" && r.heading);
    // 400 is one member's own opening balance: it wasn't said what that is for.
    assert.deepEqual(bs.right.rows.slice(at, at + 4).map((r) => [r.label, r.previous ?? null]), [
      ["Members' dues", null], ["Earlier years", 400], ["Maintenance dues", 640], ["Repair fund arrears", 260],
    ]);
    assert.equal(bs.right.previousTotal, bs.left.previousTotal);
    assert.deepEqual(fixedAssets(chart, accounts).map((a) => a.name), ["Motor pump"], "no fixed assets");
  });
  it("keep what was entered for members out of them when the amount is typed again", () => {
    const chart = { custom: { d: { name: "Member dues", side: "asset", group: "Members' dues" } } };
    const saved = { account: "custom:d", amount: 4000, head: null, note: "", was: 7000, toMembers: 3000 };
    const typed = (amount) => save(sheetOf({ ...YEAR, openingBalances: { o9: saved } }, chart), { "item:o9": { amount } }).updates;
    assert.deepEqual(typed(4500), { "financialYears/y/openingBalances/o9": { ...saved, amount: 4500, was: 7500 } });
    assert.deepEqual(typed(0), { "financialYears/y/openingBalances/o9": { ...saved, amount: 0, was: 3000 } }, "nothing is left of it");
  });

  it("can't be entered twice, whatever words are around the name", () => {
    const { updates } = save(sheetOf(), {}, [add("Maintenance", 640)]);
    const { year, chart } = apply(YEAR, CHART, updates);
    assert.match(newItemProblem([add("Maintenance charges", 5)], sheetOf(year, chart)), /already in the list/);
    assert.match(newItemProblem([add("Lift", 5), add("Dues for the lift", 5)], sheetOf()), /already in the list/);
    assert.equal(newItemProblem([add("Building repair fund", 5), add("Building repair fund, extra", 5)], sheetOf()), "");
    assert.match(newItemProblem([add("", 5)], sheetOf()), /name/i);
  });
});

describe("fixed deposits by their receipts", () => {
  const LAST = at(31, 3, 2020);
  const receipt = (number, amount, more = {}) => ({ number, bank: "", start: "14/08/2019", maturity: "14/08/2020", amount, ...more });
  const held = [{ id: "f1", bank: "First Bank", number: "R-1", principal: 6100, rate: 0, startDate: at(2, 5, 2019), maturityDate: at(2, 5, 2020), payout: "cumulative", status: "active" }];

  it("go into the F.D. register, and their total into the investments", () => {
    const lines = sheetOf();
    const investments = lines.find((l) => l.account === "investments");
    const deposits = [receipt("R-2", 7400), receipt(" ", 5300, { bank: "Second Bank " }), { number: "", bank: "", start: "", maturity: "", amount: 0 }];
    const typed = typedAs(lines, { [investments.id]: { amount: depositsTotal({ typed: 0, auto: true, held: 0, added: 12700 }) } });
    let n = 0;
    const { updates, changed } = sheetUpdates({ societyId: "s", yearId: "y", lines, typed, deposits, newKey: () => `k${++n}`, now: 1 });
    const made = Object.entries(updates).filter(([path]) => path.startsWith("societies/s/fds/")).map(([, v]) => v);
    assert.deepEqual(made, [
      { bank: "", number: "R-2", principal: 7400, rate: 0, startDate: at(14, 8, 2019), maturityDate: at(14, 8, 2020), payout: "cumulative", fundId: null, note: "", status: "active", closedOn: null },
      { bank: "Second Bank", number: "", principal: 5300, rate: 0, startDate: at(14, 8, 2019), maturityDate: at(14, 8, 2020), payout: "cumulative", fundId: null, note: "", status: "active", closedOn: null },
    ]);
    assert.deepEqual(Object.values(updates).filter((v) => v?.account).map((v) => [v.account, v.amount]), [["investments", 12700]]);
    assert.ok(changed.some((c) => c.name === "F.D. receipt R-2"));
  });
  it("follow the total that was typed until they come to more", () => {
    assert.equal(depositsTotal({ typed: 0, auto: true, held: 6100, added: 7400 }), 13500);
    assert.equal(depositsTotal({ typed: 20000, auto: false, held: 6100, added: 7400 }), 20000);
    assert.equal(depositsTotal({ typed: 9000, auto: false, held: 6100, added: 7400 }), 13500);
    assert.equal(depositsTotal({ typed: 9000, auto: false, held: 6100, added: 0 }), 9000, "nothing was added here: what was typed stays");
  });
  it("say what is missing, in words", () => {
    const problem = (...list) => receiptsProblem(list, held, LAST);
    assert.equal(problem(receipt("R-2", 7400), receipt("R-3", 5300)), "");
    assert.match(problem(receipt("", 7400)), /its number, or the bank/);
    assert.match(problem(receipt("R-2", 0)), /Receipt no\. R-2: enter its amount/);
    assert.match(problem(receipt("R-2", 7400, { maturity: "" })), /both dates/);
    assert.match(problem(receipt("R-2", 7400, { maturity: "14/08/2019" })), /after the first/);
    assert.match(problem(receipt("r-1", 7400)), /already in the F\.D\. register/);
    assert.match(problem(receipt("R-2", 7400), receipt("R-2", 5300)), /already in the F\.D\. register/);
    assert.match(problem(receipt("R-2", 7400, { start: "01/04/2020", maturity: "01/04/2021" })), /begins after 31\/03\/2020.*“Add expense”/);
  });
});

describe("a deficit, typed without a sign", () => {
  it("is chosen beside the amount, and a minus typed all the same means a deficit", () => {
    assert.deepEqual(surplusTyped("500", false), { amount: "500", deficit: false });
    assert.deepEqual(surplusTyped("500", true), { amount: "500", deficit: true });
    assert.deepEqual(surplusTyped("-500", false), { amount: "500", deficit: true });
    assert.deepEqual(surplusTyped("-500.50", true), { amount: "500.50", deficit: true });
    assert.deepEqual(surplusTyped("", true), { amount: "", deficit: true });
  });
  it("is saved below zero; an empty box is not typed", () => {
    assert.equal(surplusAmount({ amount: "500", deficit: true }), -500);
    assert.equal(surplusAmount({ amount: "500", deficit: false }), 500);
    assert.equal(surplusAmount({ amount: " ", deficit: true }), null);
    assert.equal(surplusAmount({ amount: "0", deficit: true }), 0);
    assert.equal(surplusBalance({ last: surplusAmount(surplusTyped("10700", false)), year: surplusAmount(surplusTyped("-500", false)) }), 10200);
  });
});

describe("the same name on both sides", () => {
  const land = (kind) => ({ kind, name: "Land & Building", head: "", amount: 100 });
  it("is two items: the asset, and what the members gave for it", () => {
    assert.equal(newItemProblem([land("asset"), land("owed")], sheetOf()), "");
    const { updates } = save(sheetOf(), {}, [land("asset"), land("owed")]);
    const now = apply(YEAR, CHART, updates);
    const printed = booksOf(now.year, now.chart);
    const rows = [printed.bs.left, printed.bs.right].map((side) => side.rows.filter((r) => r.label.includes("Land & Building")).length);
    assert.deepEqual(rows, [1, 1]);
    const lines = sheetOf(now.year, now.chart);
    assert.equal(newItemProblem([land("asset")], lines).includes("already in the list"), true);
  });
  it("is still refused twice on one side", () => {
    assert.match(newItemProblem([land("asset"), land("owned")], sheetOf()), /Land & Building is already in the list/);
    assert.match(newItemProblem([land("owed"), land("unpaid")], sheetOf()), /Land & Building is already in the list/);
  });
});

describe("members' dues the members' list has already", () => {
  const list = listedDues([
    { opening: 4000, parts: [{ name: "Maintenance", amount: 4000 }] },
    { opening: 2500, parts: [{ name: "Maintenance dues", amount: 2000 }, { name: "Shed", amount: 500 }] },
    { opening: -100, parts: [] },
  ]);
  const dues = (name, amount = 6000) => ({ kind: "dues", name, head: "", amount });
  it("are known by kind", () => {
    assert.deepEqual(list.map((l) => [l.kind, l.name, l.amount]), [["maintenance", "Maintenance", 6000], ["shed", "Shed", 500]]);
    assert.deepEqual(listedDues([{ opening: 900, parts: [] }]), [{ kind: "", name: "", amount: 900 }]);
  });
  it("aren't added on top: the same kind, or a general amount beside any list", () => {
    assert.match(newItemProblem([dues("Maintenance")], sheetOf(), list), /members' list already has Maintenance dues: ₹6,000\.00/);
    assert.match(newItemProblem([dues("Members' dues")], sheetOf(), list), /members' list already has members' dues: ₹6,500\.00/);
    assert.equal(newItemProblem([dues("Water")], sheetOf(), list), "");
    assert.equal(newItemProblem([dues("Maintenance")], sheetOf()), "");
    assert.equal(newItemProblem([dues("Maintenance", 0)], sheetOf(), list), "", "nothing typed");
  });
  it("nor typed on a line that is there from before", () => {
    const chart = { ...CHART, custom: { ...CHART.custom, md: { name: "Member dues", side: "asset", createdAt: 9 } } };
    const lines = sheetOf(YEAR, chart);
    const line = lines.find((l) => l.dues);
    const typed = (amount) => ({ [line.id]: { amount, head: "" } });
    assert.match(newItemProblem([], lines, list, typed(6000)), /members' list already has members' dues: ₹6,500\.00/);
    assert.equal(newItemProblem([], lines, list, typed(0)), "");
    assert.equal(newItemProblem([], lines, [], typed(6000)), "");
  });
});

describe("last year's two typed statements", () => {
  const figures = { income: [{ amount: 60000 }], expenditure: [{ amount: 40000 }] };
  it("are compared: the result of the year against “Current year”", () => {
    assert.equal(resultsApart(figures, { last: 10000, year: 6200 }), 13800);
    assert.equal(resultsApart(figures, { last: 10000, year: 20000 }), 0);
    assert.equal(resultsApart(figures, { last: 10000, year: 20000.4 }), 0, "paise aside");
    assert.equal(resultsApart(figures, { last: null, year: -20000 }), 40000);
  });
  it("only when both are typed", () => {
    assert.equal(resultsApart(figures, { last: 10000, year: null }), null);
    assert.equal(resultsApart({ income: [], expenditure: [] }, { last: 1, year: 2 }), null);
  });
});
