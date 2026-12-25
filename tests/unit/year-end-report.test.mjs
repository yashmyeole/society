// What goes with the year-end statements: fixed assets and their
// depreciation (src/lib/assets.ts), members' dues by charge
// (src/lib/reports.ts), and the schedules and lists of the full report
// (src/lib/yearEndReport.ts). Every name and amount is made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildAccounts, headKey } from "../../src/lib/accounts.ts";
import {
  DEPRECIATION,
  DEPRECIATION_JOURNAL,
  assetRegister,
  depreciationAt,
  depreciationByHand,
  depreciationJournal,
  depreciationSaved,
  fixedAssets,
  maybeAssets,
  movementOf,
  notAssets,
  purchasesInExpenses,
  rateCharged,
  ratesChangedSince,
  ratesOf,
  usualRateFor,
  usualRates,
} from "../../src/lib/assets.ts";
import { neverWearsOut } from "../../src/lib/assetNames.ts";
import { buildYearStatements, findPreviousYear } from "../../src/lib/memberDues.ts";
import { duesByHead } from "../../src/lib/reports.ts";
import {
  REPORT_PARTS,
  assetsTable,
  chargesToMembers,
  defaultReportOptions,
  depositsTable,
  fundsTable,
  memberAccountTables,
  memberDuesLines,
  membersContributionTable,
  membersDuesTable,
  membersOfYear,
  pageFootText,
  readReportOptions,
  scheduleTables,
} from "../../src/lib/yearEndReport.ts";

const day = (s) => {
  const [d, m, y] = s.split("/").map(Number);
  return new Date(y, m - 1, d).getTime();
};
const START = day("01/04/2025");
const END = day("01/04/2026");
const NOW = day("23/12/2026");
const HEADING = { society: "Sample Garden Society", yearLabel: "2025-2026", start: START, asOf: END - 1 };
const adjust = (narration, debit, credit, amount, more = {}) => ({
  date: day("31/03/2026"), narration, lines: [{ account: debit, debit: amount, credit: 0 }, { account: credit, debit: 0, credit: amount }], ...more,
});

const CHART = {
  funds: { sf: { name: "Sinking fund", kind: "sinking" } },
  heads: { [headKey("demand", "Sinking Fund")]: "fund:sf" },
  custom: {
    shed: { name: "Terrace shed", side: "asset", fixed: true, rate: 10, createdAt: 2 },
    pump: { name: "Pump set", side: "asset", fixed: true, rate: 30, createdAt: 1 },
    land: { name: "Land & building", side: "asset", fixed: true, rate: 0, createdAt: 3 },
    loan: { name: "Loan from members", side: "liability", createdAt: 4 },
    meter: { name: "Deposit for the water meter", side: "asset", createdAt: 5 },
  },
};
const OPENING = {
  o1: { account: "custom:pump", amount: 2001 },
  o2: { account: "custom:shed", amount: 50000 },
  o3: { account: "custom:land", amount: 400000 },
  o4: { account: "fund:sf", amount: 30000 },
  o5: { account: "reserve:Entrance Fee", amount: 900 },
};
const books = (journals = {}, more = {}) =>
  buildAccounts({
    yearStart: START, yearEnd: END, now: NOW, bankOpening: 90000, cashOpening: 2000, statements: new Map(), demands: [], chart: CHART, opening: OPENING,
    transactions: [
      { id: "e1", date: day("10/06/2025"), amount: 500, transactionType: "expense", type: "debit", expenseType: "Repair & Maintenance", paymentMethod: "cash", reason: "Spare pump" },
      { id: "i1", date: day("11/06/2025"), amount: 100, transactionType: "income", type: "credit", incomeType: "Entrance Fee", paymentMethod: "cash", memberName: "Asha Demo" },
    ],
    journals,
    ...more,
  });
const BOUGHT = adjust("Spare pump bought", "custom:pump", "exp:Repair & Maintenance", 500, { preset: "asset-bought" });

describe("depreciation", () => {
  it("leaves the asset at a whole rupee, half a rupee going to the asset", () => {
    const on = (rate, opening, added = 0, less = 0) => depreciationAt(rate, { opening, added, less });
    assert.equal(on(10, 50000), 5000);
    assert.equal(on(30, 2001, 500), 750, "the full rate on what was added in the year too");
    assert.equal(on(10, 1005), 100, "100.50: the asset keeps 905");
    assert.equal(on(30, 1005), 301, "301.50: the asset keeps 704");
    assert.equal(on(10, 1000.5), 100.5, "paise go with the depreciation");
    assert.equal(on(10, 5000, 0, 1000), 400, "not on what was sold");
    assert.equal(on(0, 5000), 0);
    assert.equal(on(10, 0), 0);
    assert.equal(on(10, 500, 0, 800), 0, "nothing left to depreciate");
    assert.equal(on(100, 1234), 1234);
    assert.equal(on(150, 1234), 1234, "never more than the asset");
    assert.equal(on(12.5, 800), 100);
  });

  it("offers the usual rates of the year it is for", () => {
    const rates = (start) => usualRates(start).map((r) => r.rate);
    assert.deepEqual(rates(2025), [5, 10, 15, 30, 40]);
    assert.deepEqual(rates(2016), [5, 10, 15, 30, 60, 80], "computers and solar equipment were higher before April 2017");
    assert.deepEqual(rates(1995), [5, 10, 25, 30, 60, 100], "and so was machinery before April 2005");
    assert.equal(usualRateFor("Water pump", 2025), 15);
    assert.equal(usualRateFor("Office computer", 2012), 60);
    assert.equal(usualRateFor("Furniture & Fixture", 2012), 10);
    assert.equal(usualRateFor("Land & building", 2025), null, "its own auditor's choice");
    assert.equal(usualRateFor("Statue", 2025), null, "the name doesn't say");
  });

  it("never lists money as a thing that wears out", () => {
    const yes = ["Water pump", "Land & building", "Lift", "Water meter", "Cash counting machine", "Bank counter", "Deep freezer", "Old society office", "CCTV & Camera", "Fan", "Conveyance deed"];
    const no = {
      members: ["Member dues", "Members' Dues", "Maintenance dues", "Dues from members", "Arrears", "Member outstanding"],
      money: ["Water meter deposit", "Lift fund", "Fixed Deposit", "F.D.R.", "FDs", "Shares of the federation", "Cash in hand", "Bank balance", "Prepaid insurance", "TDS receivable", "Advance to the plumber", "Interest accrued", "Sundry debtors", "Income and Expenditure"],
    };
    assert.deepEqual(yes.filter((name) => neverWearsOut(name)), []);
    Object.entries(no).forEach(([kind, names]) => assert.deepEqual(names.map((n) => [n, neverWearsOut(n)]), names.map((n) => [n, kind])));

    // Added as a fixed asset by mistake: out of the list and out of its heading, still in the balance sheet.
    const chart = { custom: { ...CHART.custom, dues: { name: "Member dues", side: "asset", fixed: true, rate: 10, createdAt: 9 } } };
    const accounts = books({}, { chart, opening: { ...OPENING, d: { account: "custom:dues", amount: 640 } } });
    assert.ok(!assetRegister(accounts, chart).some((a) => a.name === "Member dues"));
    assert.deepEqual(notAssets(accounts, chart), [{ name: "Member dues", kind: "members" }]);
    assert.deepEqual(accounts.assets.filter((l) => l.label === "Member dues").map((l) => [l.group, l.amount]), [["Members' dues", 640]]);
    assert.deepEqual(notAssets(books(), chart), [], "nothing to say once it holds nothing");
  });

  it("keeps each year's own rates and passes them on", () => {
    const of = (year, previous) => ratesOf(CHART, year, previous);
    assert.deepEqual(of(), { "custom:shed": 10, "custom:pump": 30, "custom:land": 0 });
    const before = { depreciationRates: { "custom:pump": 25, "custom:shed": 0, "custom:gone": 40 } };
    assert.deepEqual(of(null, before), { "custom:shed": 0, "custom:pump": 25, "custom:land": 0 }, "as the year before had them, nil too");
    assert.deepEqual(of({ depreciationRates: { "custom:pump": 15, fixedAssets: 12.5 } }, before), { "custom:shed": 0, "custom:pump": 15, "custom:land": 0, fixedAssets: 12.5 });
    const accounts = books();
    assert.deepEqual(assetRegister(accounts, CHART, of(null, before)).map((a) => [a.name, a.rate, a.worked]), [["Pump set", 25, 500], ["Terrace shed", 0, 0], ["Land & building", 0, 0]]);
    // Corrected in last year's books after this year was started: said, not changed by itself.
    assert.deepEqual(ratesChangedSince(CHART, { depreciationRates: { "custom:pump": 15, "custom:shed": 0 } }, before), [{ account: "custom:pump", name: "Pump set", now: 15, last: 25 }]);
    assert.deepEqual(ratesChangedSince(CHART, null, before), [], "a year without its own follows last year's");
    // The one figure of older books can have a rate too.
    const lump = books({}, { opening: { o1: { account: "fixedAssets", amount: 7000 } }, chart: {} });
    assert.deepEqual(assetRegister(lump, {}, { fixedAssets: 10 }).map((a) => [a.rate, a.worked]), [[10, 700]]);
  });

  it("asks about other things that may wear out, not about money or upkeep", () => {
    const chart = {
      custom: {
        ...CHART.custom,
        inverter: { name: "Inverter", side: "asset", createdAt: 6 },
        nil: { name: "Old gate", side: "asset", createdAt: 7 },
        repairs: { name: "Building repairs", side: "asset", createdAt: 8 },
      },
    };
    const opening = { ...OPENING, a: { account: "custom:inverter", amount: 900 }, b: { account: "custom:repairs", amount: 800 }, c: { account: "custom:meter", amount: 700 } };
    const paid = (id, expenseType, amount) => ({ id, date: day("10/06/2025"), amount, transactionType: "expense", type: "debit", expenseType, paymentMethod: "cash", reason: "" });
    const accounts = books({}, { chart, opening, transactions: [paid("1", "CCTV & Camera", 1200), paid("2", "Lift Maintenance", 300), paid("3", "Pump Operator Salary", 400), paid("4", "Pump set", 500)] });
    const found = maybeAssets(accounts, chart);
    assert.deepEqual(found.items, [{ account: "custom:inverter", name: "Inverter", amount: 900 }]);
    assert.deepEqual(found.payments, [{ key: "exp:CCTV & Camera", head: "CCTV & Camera", amount: 1200 }], "a head with an asset's own name is asked about by itself");
  });

  it("knows the fixed assets and how each one moved in the year", () => {
    assert.deepEqual(fixedAssets(CHART), [
      { account: "custom:pump", name: "Pump set", rate: 30 },
      { account: "custom:shed", name: "Terrace shed", rate: 10 },
      { account: "custom:land", name: "Land & building", rate: 0 },
    ]);
    assert.deepEqual(fixedAssets(null), []);

    const before = assetRegister(books({ b: BOUGHT }), CHART);
    assert.deepEqual(before.map((a) => [a.name, a.opening, a.added, a.depreciation, a.closing, a.worked]), [
      ["Pump set", 2001, 500, 0, 2501, 750],
      ["Terrace shed", 50000, 0, 0, 50000, 5000],
      ["Land & building", 400000, 0, 0, 400000, 0],
    ]);

    const journal = depreciationJournal(before.map((a) => ({ account: a.account, name: a.name, rate: a.rate, amount: a.worked })), END - 1, "2025-2026");
    assert.deepEqual(journal.lines, [
      { account: DEPRECIATION, debit: 5750, credit: 0 },
      { account: "custom:pump", debit: 0, credit: 750 },
      { account: "custom:shed", debit: 0, credit: 5000 },
    ]);
    assert.equal(journal.narration, "Depreciation for 2025-2026: Pump set @ 30%, Terrace shed @ 10%");
    assert.equal(journal.reverseNextYear, false, "it does not turn around next year");
    assert.equal(depreciationJournal([{ account: "custom:land", name: "Land", rate: 0, amount: 0 }], END - 1, "2025-2026"), null, "nothing to charge");

    const accounts = books({ b: BOUGHT, [DEPRECIATION_JOURNAL]: journal });
    const after = assetRegister(accounts, CHART);
    assert.deepEqual(after.map((a) => [a.depreciation, a.closing, rateCharged(a)]), [[750, 1751, " @ 30%"], [5000, 45000, " @ 10%"], [0, 400000, ""]]);
    assert.equal(accounts.expenditure.find((l) => l.key === DEPRECIATION).amount, 5750, "one line in income & expenditure");
    assert.equal(accounts.expenditure.find((l) => l.label === "Repair & Maintenance"), undefined, "the pump isn't an expense of the year");
    assert.equal(accounts.balances.get("cash").closing, 2000 - 500 + 100, "depreciation takes no money");
    assert.equal(accounts.totalAssets, accounts.totalLiabilities);
    assert.deepEqual(movementOf(accounts, "fund:sf"), { opening: 30000, added: 0, depreciation: 0, less: 0, closing: 30000 });

    // The auditor's own figure instead of the rate's.
    const own = assetRegister(books({ b: BOUGHT, x: adjust("Depreciation as audited", DEPRECIATION, "custom:pump", 700) }), CHART)[0];
    assert.deepEqual([own.depreciation, own.worked, rateCharged(own)], [700, 750, ""]);
  });

  it("tells what was saved here from what was entered by hand in Adjustments", () => {
    const journals = {
      [DEPRECIATION_JOURNAL]: { lines: [{ account: DEPRECIATION, debit: 5750, credit: 0 }, { account: "custom:pump", debit: 0, credit: 750 }, { account: "custom:shed", debit: 0, credit: 5000 }] },
      x: adjust("By hand", DEPRECIATION, "custom:shed", 120),
      y: adjust("Something else", "exp:Salary", "payables", 900),
    };
    assert.deepEqual([...depreciationSaved(journals)], [["custom:pump", 750], ["custom:shed", 5000]]);
    assert.deepEqual([...depreciationByHand(journals)], [["custom:shed", 120]]);
    assert.deepEqual([...depreciationSaved(null)], []);
  });

  it("asks about money spent under an expense head that has a fixed asset's name", () => {
    const paid = { id: "e2", date: day("12/08/2025"), amount: 1200, transactionType: "expense", type: "debit", expenseType: "pump  set", paymentMethod: "cash", reason: "New motor" };
    const withPayment = (journals = {}) => books(journals, { transactions: [paid] });
    assert.deepEqual(purchasesInExpenses(books(), CHART), [], "a repair head is no asset's name");
    assert.deepEqual(purchasesInExpenses(withPayment(), CHART), [{ account: "custom:pump", name: "Pump set", key: "exp:pump  set", head: "pump  set", amount: 1200 }]);
    // Part of it was the asset, the rest a repair: the rest is still asked about.
    assert.deepEqual(
      purchasesInExpenses(withPayment({ b: adjust("Motor bought", "custom:pump", "exp:pump  set", 1000, { preset: "asset-bought" }) }), CHART).map((p) => p.amount),
      [200],
    );
    assert.deepEqual(purchasesInExpenses(withPayment({ b: adjust("Motor bought", "custom:pump", "exp:pump  set", 1200, { preset: "asset-bought" }) }), CHART), []);
    assert.deepEqual(purchasesInExpenses(withPayment(), null), [], "no assets, nothing to ask");
  });

  it("counts older books' single figure of fixed assets as one asset with no rate", () => {
    const accounts = books({}, { opening: { o1: { account: "fixedAssets", amount: 7000 } }, chart: {} });
    assert.deepEqual(assetRegister(accounts, {}).map((a) => [a.account, a.rate, a.opening, a.worked]), [["fixedAssets", 0, 7000, 0]]);
  });
});

describe("members' dues", () => {
  const head = (id, name, frequency, amount, order) => ({ id, name, frequency, amount, mode: "same", memberAmounts: {}, dueDate: null, incomeHead: "Member Contribution A/C", order });
  const demands = [head("mnt", "Maintenance", "monthly", 1000, 0), head("sf", "Sinking Fund", "yearly", 1200, 1)];
  const pay = (id, memberId, date, amount) => ({ id, date: day(date), amount, transactionType: "income", type: "credit", memberId, incomeType: "Member Contribution A/C", paymentMethod: "upi", receiptNumber: id });
  const members = [
    { id: "b", name: "Bharat Demo", wing: "A", flatNumber: "10" },
    { id: "a", name: "Asha Demo", wing: "A", flatNumber: "2" },
    { id: "c", name: "Chitra Demo", wing: "B", flatNumber: "1" },
    { id: "gone", name: "Left Before", wing: "B", flatNumber: "3", exitDate: day("01/01/2024") },
  ];
  const transactions = [pay("1", "a", "10/04/2025", 13200), pay("2", "b", "25/04/2025", 1500), pay("3", "c", "01/05/2025", 14000)];
  const statements = buildYearStatements({ members, yearLabel: "2025-2026", demands, transactions, memberDues: { b: { openingDue: 300 }, c: { openingDue: -200 } }, now: NOW });
  const shown = membersOfYear(statements.values(), "2025-2026");

  it("lists the members of the year flat by flat", () => {
    assert.deepEqual(shown.map((s) => s.member.name), ["Asha Demo", "Bharat Demo", "Chitra Demo"], "A - 2 before A - 10; who left earlier is not there");
  });

  it("gives each member one line that adds up, and totals that are the balance sheet's", () => {
    assert.deepEqual(memberDuesLines(shown, true), [
      { flat: "A - 2", name: "Asha Demo", opening: 0, charged: 13200, received: 13200, writtenOff: 0, moved: 0, closing: 0, older: 0 },
      { flat: "A - 10", name: "Bharat Demo", opening: 300, charged: 13200, received: 1500, writtenOff: 0, moved: 0, closing: 12000, older: 0 },
      { flat: "B - 1", name: "Chitra Demo", opening: -200, charged: 13200, received: 14000, writtenOff: 0, moved: 0, closing: -1000, older: 0 },
    ]);
    memberDuesLines(shown, true).forEach((l) => assert.equal(l.opening + l.charged - l.received + l.moved, l.closing, l.name));

    const table = membersDuesTable(shown, true, HEADING);
    assert.deepEqual(table.columns.map((c) => c.header), [
      "Flat", "Member", "Due on 01/04/2025 (₹)", "Paid in advance on 01/04/2025 (₹)", "Charged (₹)", "Received (₹)", "Due on 31/03/2026 (₹)",
      "Paid in advance on 31/03/2026 (₹)",
    ]);
    assert.deepEqual(table.rows, [
      ["A - 2", "Asha Demo", null, null, 13200, 13200, null, null],
      ["A - 10", "Bharat Demo", 300, null, 13200, 1500, 12000, null],
      ["B - 1", "Chitra Demo", null, 200, 13200, 14000, null, 1000],
    ]);
    assert.deepEqual(table.footer, [["", "Total – 3 members", 300, 200, 39600, 28700, 12000, 1000]]);
    assert.ok(table.rows.every((r) => r.length === table.columns.length));

    const accounts = buildAccounts({ yearStart: START, yearEnd: END, now: NOW, bankOpening: 0, cashOpening: 0, transactions, statements, demands, chart: {} });
    assert.deepEqual([accounts.members.dues, accounts.members.advances], [12000, 1000], "the same figures as the balance sheet");
  });

  it("says how much of the dues is from before the year, and has a line for last year's dues that aren't split by member", () => {
    const owing = buildYearStatements({ members, yearLabel: "2025-2026", demands: [], transactions: [], memberDues: { a: { openingDue: 90 }, b: { openingDue: 300 } }, now: NOW });
    const list = membersOfYear(owing.values(), "2025-2026");
    const table = membersDuesTable(list, true, HEADING);
    const older = table.columns.findIndex((c) => c.header === "Of it, from before 01/04/2025 (₹)");
    assert.deepEqual([table.footer[0][older - 1], table.footer[0][older]], [390, 390]);
    assert.ok(!membersDuesTable(shown, true, HEADING).columns.some((c) => c.header.startsWith("Of it")), "nobody owes older dues: no column");

    const one = { accounts: ["custom:d"], items: [], name: "Members' dues", opening: 700, received: 230, writtenOff: 0, left: 470, adjusted: 0 };
    const withLine = membersDuesTable(list, true, HEADING, one);
    assert.deepEqual(withLine.rows.at(-1), ["", "Last year's dues, not by member (Members' dues)", 700, null, 230, 470, 470, null]);
    assert.deepEqual(withLine.footer, [["", `Total – ${list.length} members`, 1090, 0, 230, 860, 860, 0]]);
    assert.deepEqual(membersDuesTable(list, true, HEADING, { ...one, opening: 0, received: 0, left: 0 }).rows, table.rows, "all of it was cleared before: no line");
  });

  it("works the year's contribution out from the money received, as an auditor does", () => {
    const sinking = { funds: { sf: { name: "Sinking fund", kind: "sinking" } }, heads: { [headKey("demand", "Sinking Fund")]: "fund:sf" } };
    const accounts = buildAccounts({ yearStart: START, yearEnd: END, now: NOW, bankOpening: 0, cashOpening: 0, transactions, statements, demands, chart: sinking });
    const charges = chargesToMembers(accounts, sinking);
    assert.deepEqual(charges, [{ name: "Maintenance", amount: 36000 }, { name: "Sinking fund", amount: 3600 }], "as the books have them");

    const table = membersContributionTable(shown, true, HEADING, [...charges, { name: "Nothing", amount: 0 }]);
    assert.deepEqual(table.title.slice(0, 2), ["Sample Garden Society", "Members' contribution for the year"]);
    assert.deepEqual(table.rows, [
      ["Received from members", 28400],
      ["Previous year's dues received", 300],
      ["Add: Dues on 31/03/2026", 12000],
      ["Add: Paid in advance last year", 200],
      ["Less: Dues on 31/03/2025", 300],
      ["Less: Paid in advance for next year", 1000],
    ]);
    assert.deepEqual(table.footer, [["Charged to members for the year", 39600]]);
    assert.equal(28400 + 300 + 12000 + 200 - 300 - 1000, 39600, "the lines add up to the total");
    const dues = membersDuesTable(shown, true, HEADING);
    assert.equal(table.footer[0][1], dues.footer[0][dues.columns.findIndex((c) => c.header === "Charged (₹)")], "the “Charged” total of the list of dues");
    assert.equal(table.notes[0], "Charged under: Maintenance ₹36,000.00; Sinking fund ₹3,600.00.");

    // Nothing owed or paid ahead on either day: only the money received.
    const paid = membersContributionTable(shown.slice(0, 1), true, HEADING);
    assert.deepEqual([paid.rows, paid.footer], [[["Received from members", 13200]], [["Charged to members for the year", 13200]]]);
    assert.equal(paid.notes.length, 1, "no “charged under” without the books");
    assert.equal(membersContributionTable([], true, HEADING), null, "no members, no table");
  });

  it("keeps the working whole when a flat changed hands", () => {
    // Sold on 1 October with the arrears: six months of ₹1,000 unpaid go with the flat.
    const sold = [
      { id: "old", name: "Old Demo", wing: "C", flatNumber: "1", exitDate: day("01/10/2025"), nextMemberId: "new" },
      { id: "new", name: "New Demo", wing: "C", flatNumber: "1", joinDate: day("01/10/2025"), previousMemberId: "old", transferBalance: "carry" },
    ];
    const both = buildYearStatements({ members: sold, yearLabel: "2025-2026", demands: demands.slice(0, 1), transactions: [pay("9", "new", "05/10/2025", 2000)], now: NOW });
    const all = membersOfYear(both.values(), "2025-2026");
    const lines = memberDuesLines(all, true);
    assert.deepEqual(lines.map((l) => [l.name, l.charged, l.moved, l.closing]), [["New Demo", 6000, 6000, 10000], ["Old Demo", 6000, -6000, 0]]);

    const total = (t) => t.rows.reduce((sum, [label, amount]) => sum + (label.startsWith("Less") ? -amount : amount), 0);
    const whole = membersContributionTable(all, true, HEADING);
    assert.deepEqual(whole.rows, [["Received from members", 2000], ["Add: Dues on 31/03/2026", 10000]], "handed over and taken over cancel out");
    assert.equal(total(whole), whole.footer[0][1]);
    // Only the buyer in a list: what came with the flat is a line of its own, and it still adds up.
    const buyer = membersContributionTable(all.filter((s) => s.member.id === "new"), true, HEADING);
    assert.deepEqual(buyer.rows, [
      ["Received from members", 2000],
      ["Add: Dues on 31/03/2026", 10000],
      ["Less: Dues and advances taken over with a flat", 6000],
    ]);
    assert.deepEqual([total(buyer), buyer.footer[0][1]], [6000, 6000]);
  });

  it("says which charge the dues are for, the oldest settled first", () => {
    // Bharat: 300 from earlier years and 1,500 paid: the 300, then April's maintenance and 200 of the sinking fund.
    assert.deepEqual(duesByHead(shown, demands, true), [
      { headId: "mnt", name: "Maintenance", amount: 11000 },
      { headId: "sf", name: "Sinking Fund", amount: 1000 },
    ]);
    const unpaid = buildYearStatements({ members: members.slice(0, 1), yearLabel: "2025-2026", demands, transactions: [], memberDues: { b: { openingDue: 300 } }, now: NOW });
    assert.deepEqual(duesByHead(unpaid.values(), demands, true).map((h) => [h.name, h.amount]), [["Earlier years", 300], ["Maintenance", 12000], ["Sinking Fund", 1200]]);
    assert.deepEqual(duesByHead([], demands, true), []);
  });

  it("keeps arrears taken over with a flat under the charges they are for", () => {
    // Sold on 1 October: ₹300 from before the year and six months of maintenance and sinking fund unpaid go with the flat.
    const sold = [
      { id: "old", name: "Old Demo", wing: "C", flatNumber: "1", exitDate: day("01/10/2025"), nextMemberId: "new" },
      { id: "new", name: "New Demo", wing: "C", flatNumber: "1", joinDate: day("01/10/2025"), previousMemberId: "old", transferBalance: "carry" },
    ];
    const statementsOf = (transactions) =>
      buildYearStatements({ members: sold, yearLabel: "2025-2026", demands, transactions, memberDues: { old: { openingDue: 300 } }, now: NOW });
    const byName = (list) => Object.fromEntries(list.map((h) => [h.name, h.amount]));
    const unpaid = statementsOf([]);
    assert.equal(unpaid.get("new").closingDue, 300 + 12 * 1100);
    assert.deepEqual(byName(duesByHead(unpaid.values(), demands, true)), { "Earlier years": 300, Maintenance: 12000, "Sinking Fund": 1200 });
    // The buyer pays ₹2,000: the ₹300, then the seller's April maintenance, the seller's half of the year's sinking fund and 100 of May.
    const partPaid = statementsOf([pay("9", "new", "05/10/2025", 2000)]);
    const parts = duesByHead(partPaid.values(), demands, true);
    assert.deepEqual(byName(parts), { Maintenance: 10900, "Sinking Fund": 600 });
    assert.equal(parts.reduce((sum, h) => sum + h.amount, 0), partPaid.get("new").closingDue);
    // Without the seller's account in the list the arrears can't be told apart: they are named as what they are.
    const alone = duesByHead([partPaid.get("new")], demands, true);
    assert.equal(alone[0].name, "Taken over with a flat");
    assert.equal(alone.reduce((sum, h) => sum + h.amount, 0), partPaid.get("new").closingDue);
  });

  it("has every member's own account, one table each", () => {
    const tables = memberAccountTables(shown, HEADING);
    assert.equal(tables.length, 3);
    assert.equal(tables[1].title[1], "Member's account – Bharat Demo (A - 10)");
    assert.deepEqual(tables[1].footer[0].slice(-2), [12000, "Due"]);
  });

  it("stops at today in a year still running", () => {
    const now = day("15/06/2025");
    const running = buildYearStatements({ members: members.slice(0, 1), yearLabel: "2025-2026", demands, transactions: [], now });
    const [line] = memberDuesLines(membersOfYear(running.values(), "2025-2026"), false);
    assert.deepEqual([line.charged, line.closing], [4200, 4200], "April, May and June, and the year's sinking fund");
  });
});

describe("schedules", () => {
  const journal = depreciationJournal(
    assetRegister(books({ b: BOUGHT }), CHART).map((a) => ({ account: a.account, name: a.name, rate: a.rate, amount: a.worked })), END - 1, "2025-2026",
  );
  const accounts = books({ b: BOUGHT, [DEPRECIATION_JOURNAL]: journal, t: adjust("Transfer to Sinking fund", "exp:Transfer to Sinking fund", "fund:sf", 1200) });

  it("shows the fixed assets with what was added and the depreciation", () => {
    const table = assetsTable(accounts, CHART, HEADING);
    assert.deepEqual(table.title, ["Sample Garden Society", "Fixed assets and depreciation", "Financial year 2025-2026"]);
    assert.deepEqual(table.rows, [
      ["Pump set", "30%", 2001, 500, 750, 1751],
      ["Terrace shed", "10%", 50000, null, 5000, 45000],
      ["Land & building", "", 400000, null, null, 400000],
    ]);
    assert.deepEqual(table.footer, [["Total", "", 452001, 500, 5750, 446751]]);
    assert.equal(assetsTable(books({}, { chart: {}, opening: {} }), {}, HEADING), null, "no assets, no schedule");
  });

  it("shows the Reserve Fund's parts and the other funds", () => {
    const table = fundsTable(accounts, HEADING);
    assert.deepEqual(table.rows, [
      ["Reserve fund – Entrance Fee", 900, 100, null, 1000],
      ["Sinking fund", 30000, 1200, null, 31200],
    ]);
    assert.deepEqual(table.footer, [["Total", 30900, 1300, null, 32200]]);
  });

  it("lists the deposits held on the last day and says whether the books agree", () => {
    const fd = (number, principal, more = {}) => ({
      id: number, bank: "First Bank", number, principal, rate: 8, startDate: day("01/10/2025"), maturityDate: day("01/10/2026"), payout: "payout", status: "active", ...more,
    });
    const fds = [fd("12", 40000), fd("11", 25000, { startDate: day("01/05/2025"), payout: "cumulative" }), fd("09", 9000, { startDate: day("01/05/2026") })];
    const withFds = books({}, { opening: { ...OPENING, o9: { account: "investments", amount: 65000 } } });
    const table = depositsTable(fds, withFds, HEADING);
    assert.deepEqual(table.rows.map((r) => [r[1], r[2], r[5]]), [["11", "01/05/2025", 25000], ["12", "01/10/2025", 40000]], "not one placed after the year");
    assert.equal(table.columns.at(-1).header, "With interest added (₹)");
    assert.ok(table.rows[0][6] > 25000 && table.rows[1][6] === 40000, "only a cumulative deposit grows");
    assert.equal(table.footer[0][5], 65000);
    assert.equal(table.notes[0], "Agrees with the fixed deposits in the balance sheet.");
    assert.match(depositsTable(fds, accounts, HEADING).notes[0], /differ/);
    // The bank's own interest is in the books: shown as they have it; a year locked before prints as it did.
    const bankFigure = books({}, { opening: { ...OPENING, o9: { account: "investments", amount: 66700 } } });
    const own = depositsTable(fds, bankFigure, HEADING, new Map());
    assert.deepEqual([own.rows.map((r) => r[6]), own.footer[0][6], own.notes[0]], [[26700, 40000], 66700, "Agrees with the fixed deposits in the balance sheet."]);
    assert.match(own.notes[1], /what the accounts have added/);
    assert.match(depositsTable(fds, bankFigure, HEADING).notes[0], /differ/);
    const schedule = (chart) => scheduleTables({ accounts: bankFigure, chart: { ...CHART, ...chart }, fds, fdInterest: new Map(), ...HEADING }).find((t) => t.sheet === "Fixed deposits").notes[0];
    assert.match(schedule({}), /^Agrees/);
    assert.match(schedule({ defaults: 3 }), /differ/);
    assert.equal(depositsTable([], accounts, HEADING), null);

    assert.deepEqual(scheduleTables({ accounts: withFds, chart: CHART, fds, ...HEADING }).map((t) => t.sheet), ["Funds", "Fixed assets", "Fixed deposits"]);
    assert.deepEqual(scheduleTables({ accounts: books({}, { chart: {}, opening: {}, transactions: [] }), chart: {}, fds: [], ...HEADING }), []);
  });
});

describe("the choices of the full report", () => {
  it("prints everything but the auditor's lists and each member's account, every book on a new page", () => {
    const usual = defaultReportOptions();
    assert.deepEqual(Object.keys(usual.parts), REPORT_PARTS.map((p) => p.id));
    assert.deepEqual(REPORT_PARTS.filter((p) => !usual.parts[p.id]).map((p) => p.id), ["audit", "members"]);
    assert.equal(usual.newPages, true);
  });

  it("keeps what was chosen and survives a damaged value", () => {
    const saved = JSON.stringify({ parts: { members: true, books: false, other: true, trial: "yes" }, newPages: false });
    const read = readReportOptions(saved);
    assert.deepEqual([read.parts.members, read.parts.books, read.parts.trial, read.newPages], [true, false, true, false]);
    assert.equal("other" in read.parts, false);
    [null, "", "{", "[]", "7", '"x"'].forEach((bad) => assert.deepEqual(readReportOptions(bad), defaultReportOptions(), String(bad)));
  });

  it("makes a society's name safe for the foot of the page", () => {
    assert.equal(pageFootText('  The "Garden" \\ Society\n{Ltd.} <b>  '), "The Garden Society Ltd. b");
  });
});

describe("the year before", () => {
  const years = [
    { id: "y25", year: "2025-2026", createdAt: 1 },
    { id: "y10", year: "2010-2011", createdAt: 5 },
    { id: "y11", year: "2011-12", createdAt: 6 },
    { id: "y26", year: "2026-2027", createdAt: 2 },
  ];
  const before = (id, options) => findPreviousYear(years, years.find((y) => y.id === id), options)?.id;

  it("is the year whose label is one earlier, whenever it was entered", () => {
    assert.equal(before("y26"), "y25");
    assert.equal(before("y11"), "y10");
  });

  it("is none when that year isn't in the app, however many others are", () => {
    assert.equal(before("y10"), undefined, "an old year entered last: the newer years are not its last year");
    assert.equal(before("y25"), undefined);
  });

  it("can be the year entered before it, to copy the charges from", () => {
    assert.equal(before("y10", { nearest: true }), "y26");
    assert.equal(before("y26", { nearest: true }), "y25", "last year first, when it is there");
  });

  it("falls back to the order of entry only when the label can't be read", () => {
    const odd = [{ id: "a", year: "First year", createdAt: 1 }, { id: "b", year: "Second year", createdAt: 2 }];
    assert.equal(findPreviousYear(odd, odd[1])?.id, "a");
    assert.equal(findPreviousYear(odd, odd[0]), undefined);
  });
});
