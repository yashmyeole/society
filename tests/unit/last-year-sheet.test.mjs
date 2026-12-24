// Last year's balance sheet typed on one form (src/lib/lastYearSheet.ts): it
// is saved as this year's opening balances, wherever each of them is kept.
// Every name and amount is made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildAccounts } from "../../src/lib/accounts.ts";
import { bankAccounts, bankOpenings } from "../../src/lib/banks.ts";
import { buildFinalStatements } from "../../src/lib/finalStatements.ts";
import { lastYearSheet, newItemProblem, sheetTotals, sheetUpdates } from "../../src/lib/lastYearSheet.ts";
import { buildYearStatements, membersCarriedForward, membersOnFirstDay } from "../../src/lib/memberDues.ts";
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
      ["liabilities", "Outstanding expenses and creditors", "Audit of last year", 2500],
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
    assert.deepEqual(totals, { liabilities: 7600, assets: 9700, surplus: 2100, total: 9700 });
    assert.equal(booksOf(YEAR, CHART).accounts.openingGeneralFund, totals.surplus);

    const year = { ...YEAR, openingBalances: { ...YEAR.openingBalances, o1: { account: "shareCapital", amount: 9000 } } };
    const deficit = sheetTotals(sheetOf(year), { dues: 400, advances: 100 });
    assert.equal(deficit.surplus, -1900);
    assert.equal(deficit.total, 11600);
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
    assert.equal(bs.left.previousTotal, sheetTotals(sheetOf(year, chart), { dues: 400, advances: 100 }).total, "and is the total the form showed");
    // Paying last year's bill this year isn't this year's expense.
    assert.ok(accounts.postings.some((p) => p.source === "opening-reversal" && p.lines.some((l) => l.account === "exp:Water Bill" && l.amount === -600)));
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
