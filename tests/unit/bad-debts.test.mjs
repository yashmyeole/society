// Bad and doubtful debts (src/lib/badDebts.ts): a line of its own on the
// expenditure side, kept in a reserve among the funds, while the members' dues
// stay in full. Every name and amount is made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildAccounts, closingAsOpening, headKey } from "../../src/lib/accounts.ts";
import { BAD_DEBTS, BAD_DEBTS_FUND, BAD_DEBTS_WRITTEN_OFF, isBadDebtProvision, isBadDebts } from "../../src/lib/badDebts.ts";
import { ownExpenseNames } from "../../src/lib/expenseNames.ts";
import { buildFinalStatements, lastYearExpenditure, lastYearHeads } from "../../src/lib/finalStatements.ts";
import { STANDARD_FUNDS } from "../../src/lib/lastYearSheet.ts";
import { buildYearStatements } from "../../src/lib/memberDues.ts";
import { keptAlready, missingProvisions, provisionLabel, provisionPlaces, provisionRows, provisionUpdates, usualPlace } from "../../src/lib/provisions.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const NEW_RESERVE = `new:${BAD_DEBTS_FUND}`;
const WITH_RESERVE = { funds: { sf: { name: "Sinking fund", kind: "sinking" }, bd: { name: BAD_DEBTS_FUND, kind: "other" } } };
const pay = (expenseType, amount) => ({ id: expenseType, date: at(10, 6, 2020), amount, expenseType, transactionType: "expense", type: "debit", paymentMethod: "bank" });

/** A society two of whose members owe 700 and 200 from before. */
const books = ({ start = 2020, transactions = [], journals = {}, opening = {}, chart = {}, figures = {} } = {}) => {
  const lastYearFigures = Object.fromEntries(Object.entries(figures).map(([name, amount]) => [headKey("expense", name), amount]));
  const year = { id: "y", year: `${start}-${start + 1}`, bankOpeningBalance: 9000, openingBalances: opening, journals, lastYearFigures, memberDues: { a: { openingDue: 700 }, b: { openingDue: 200 } } };
  const now = at(1, 5, 2026);
  const members = [{ id: "a", name: "Member A", flatNumber: "1" }, { id: "b", name: "Member B", flatNumber: "2" }];
  const statements = buildYearStatements({ members, transactions, demands: [], yearLabel: year.year, memberDues: year.memberDues, now });
  const accounts = buildAccounts({ yearStart: at(1, 4, start), yearEnd: at(1, 4, start + 1), now, bankOpening: 9000, cashOpening: 0, transactions, statements, demands: [], chart, opening, journals });
  const input = { accounts, year, transactions, statements, demands: [], chart };
  const printed = buildFinalStatements(input);
  for (const s of Object.values(printed)) assert.equal(s.left.total, s.right.total, `${s.name} agrees`);
  const rows = provisionRows({ chart, journals, lastYear: lastYearExpenditure(input), opening });
  return { accounts, input, printed, rows, mine: rows.find((r) => isBadDebtProvision(r.name)) };
};
/** The form saved with this amount for bad debts. */
const provide = (b, amount) => {
  let k = 0;
  const { chart } = b.input;
  const { updates } = provisionUpdates({
    societyId: "s", yearId: "y", date: at(31, 3, 2021), chart, journals: b.input.year.journals,
    rows: b.rows.map((r) => (r === b.mine ? { ...r, amount } : r)), newKey: () => `k${++k}`, byEmail: "a@example.com", now: 5,
  });
  const out = { journals: { ...b.input.year.journals }, chart: { ...chart, funds: { ...chart.funds } } };
  Object.entries(updates).forEach(([path, value]) => {
    (path.includes("/funds/") ? out.chart.funds : out.journals)[path.split("/").pop()] = value;
  });
  return out;
};

describe("which names mean bad and doubtful debts", () => {
  it("knows them however they are spelt", () => {
    ["Bad debts", "Provision for Bad & Doubtful Debts", "Bad and Doubtful debt reserve", "Reserve for doubtful dues", "R.D.D.", "RBDD", "B.D.D.R.", BAD_DEBTS, BAD_DEBTS_FUND, BAD_DEBTS_WRITTEN_OFF].forEach((name) =>
      assert.ok(isBadDebts(name), name),
    );
    ["Debt recovery charges", "Bad weather repairs", "BDD Chawl donation", "Members' dues", "D.D. charges", "Badminton court", "", undefined].forEach((name) =>
      assert.ok(!isBadDebts(name), String(name)),
    );
  });

  it("tells what is set aside from what was given up", () => {
    assert.ok(isBadDebtProvision("Bad & doubtful debts"));
    assert.ok(isBadDebtProvision("Bad debts written off or provision made for bad debts"), "the form's own words");
    assert.ok(!isBadDebtProvision(BAD_DEBTS_WRITTEN_OFF));
    assert.ok(!isBadDebtProvision("Doubtful debts write-off"));
  });
});

describe("a provision for bad and doubtful debts", () => {
  it("is a line of the form by itself, and sets up its reserve when it is saved", () => {
    const b = books();
    assert.deepEqual([b.mine.name, b.mine.amount, b.mine.place], [BAD_DEBTS, 0, NEW_RESERVE]);
    assert.equal(provisionLabel(BAD_DEBTS), "Bad and doubtful debts");
    const { chart, journals } = provide(b, 250);
    assert.deepEqual(chart.funds, { k1: { name: BAD_DEBTS_FUND, kind: "other", createdAt: 5 } });
    const [journal] = Object.values(journals);
    assert.deepEqual(journal.lines, [{ account: `exp:${BAD_DEBTS}`, debit: 250, credit: 0 }, { account: "fund:k1", debit: 0, credit: 250 }]);
    assert.deepEqual([journal.date, journal.narration, journal.reverseNextYear], [at(31, 3, 2021), "Provision for bad and doubtful debts for the year", false]);
  });

  it("is expenditure just before depreciation; the dues stay in full and no money moves", () => {
    const { chart, journals } = provide(books(), 250);
    journals.dep = { date: at(31, 3, 2021), narration: "", lines: [{ account: "exp:Depreciation", debit: 30, credit: 0 }, { account: "fixedAssets", debit: 0, credit: 30 }] };
    journals.sink = { date: at(31, 3, 2021), narration: "", lines: [{ account: "exp:Transfer to Sinking fund", debit: 40, credit: 0 }, { account: "fund:sf", debit: 0, credit: 40 }] };
    chart.funds.sf = { name: "Sinking fund", kind: "sinking" };
    const opening = { f: { account: "fixedAssets", amount: 300 } };
    const { printed, accounts } = books({ chart, journals, opening, transactions: [pay("Salary", 100), pay("Festival exp", 65)] });
    assert.deepEqual(printed.ie.left.rows.map((r) => r.label), ["To Salary", "To Festival exp", `To ${BAD_DEBTS}`, "To Depreciation", "To Provision", "To Sinking fund"]);
    assert.equal(accounts.surplus, -485);
    assert.equal(accounts.balances.get("bank").closing, 9000 - 165);
    assert.ok(![...printed.rp.left.rows, ...printed.rp.right.rows].some((r) => isBadDebts(r.label)));
    assert.equal(printed.bs.right.rows.find((r) => r.label === "Members' dues").amount, 900);
    const labels = printed.bs.left.rows.map((r) => r.label);
    assert.equal(printed.bs.left.rows.find((r) => r.label === BAD_DEBTS_FUND).amount, 250);
    assert.ok(labels.indexOf("Sinking fund") < labels.indexOf(BAD_DEBTS_FUND) && labels.indexOf(BAD_DEBTS_FUND) < labels.indexOf("Income & Expenditure A/c"));
  });

  it("stands on last year's line when that had another name", () => {
    const figures = { "Bad & Doubtful debts": 90, Salary: 10 };
    const b = books({ figures });
    assert.deepEqual([b.mine.name, b.mine.lastYear], ["Bad & Doubtful debts", 90]);
    assert.equal(b.rows.filter((r) => isBadDebts(r.name)).length, 1);
    const { printed } = books({ figures, ...provide(b, 250) });
    assert.deepEqual(printed.ie.left.rows.filter((r) => isBadDebts(r.label)).map((r) => [r.label, r.previous, r.amount]), [["To Bad & Doubtful debts", 90, 250]]);
  });

  it("goes on into next year, which adds only what is needed above it", () => {
    const first = books(provide(books(), 250));
    assert.equal(keptAlready(first.mine, first.accounts), 0, "its own amount isn't counted as kept before");
    const items = closingAsOpening(first.accounts, first.input.year.journals);
    assert.deepEqual(items.filter((o) => /^(fund|payables)/.test(o.account)).map((o) => [o.account, o.amount]), [["fund:k1", 250]]);
    const opening = Object.fromEntries(items.map((o, i) => [`o${i}`, o]));
    const second = books({ start: 2021, chart: first.input.chart, opening });
    assert.equal(second.accounts.totalExpenditure, 0, "last year's provision is no expense again");
    assert.deepEqual([second.mine.place, keptAlready(second.mine, second.accounts)], ["fund:k1", 250]);
    const more = books({ start: 2021, opening, ...provide(second, 130) });
    assert.equal(keptAlready(more.mine, more.accounts), 250);
    const at0 = more.printed.bs.left.rows.findIndex((r) => r.label === BAD_DEBTS_FUND);
    assert.deepEqual(more.printed.bs.left.rows.slice(at0, at0 + 2).map((r) => [r.label, r.previous, r.inner, r.amount]), [
      [BAD_DEBTS_FUND, 250, 250, undefined],
      ["Add: Current year", undefined, 130, 380],
    ]);
  });

  it("is asked for when last year had one, but a debt written off is not", () => {
    const missing = (b) => missingProvisions({ chart: b.input.chart, journals: b.input.year.journals, lastYear: lastYearExpenditure(b.input) }, b.accounts).map((r) => r.name);
    const figures = { "Bad and doubtful debts": 90, [BAD_DEBTS_WRITTEN_OFF]: 40 };
    assert.deepEqual(missing(books({ figures })), ["Bad and doubtful debts"]);
    assert.deepEqual(missing(books({ figures, ...provide(books({ figures }), 20) })), []);
    assert.deepEqual(missing(books({ figures, chart: WITH_RESERVE, opening: { b: { account: "fund:bd", amount: 90 } } })), [], "nor when the reserve still holds it");
  });
});

describe("a debt written off", () => {
  it("is taken out of the reserve first, and only the rest is an expense", () => {
    const opening = { r: { account: "otherReceivables", amount: 500 }, b: { account: "fund:bd", amount: 300 } };
    const journals = {
      w: { date: at(1, 9, 2020), narration: "Advance to a contractor given up", preset: "free", lines: [
        { account: "fund:bd", debit: 300, credit: 0 }, { account: `exp:${BAD_DEBTS_WRITTEN_OFF}`, debit: 200, credit: 0 }, { account: "otherReceivables", debit: 0, credit: 500 },
      ] },
    };
    const { accounts, printed } = books({ chart: WITH_RESERVE, opening, journals });
    assert.deepEqual(accounts.expenditure.map((l) => [l.label, l.amount]), [[BAD_DEBTS_WRITTEN_OFF, 200]]);
    assert.equal(accounts.balances.get("fund:bd").closing, 0);
    assert.ok(printed.bs.left.rows.some((r) => r.label === "Less: Used" && r.inner === 300));
  });
});

describe("where it is offered", () => {
  it("among last year's expenditure, once, before depreciation", () => {
    const heads = (more) => lastYearHeads(books(more).input).expenditure;
    const plain = heads({ chart: WITH_RESERVE });
    assert.equal(plain.indexOf("Depreciation"), plain.indexOf(BAD_DEBTS) + 1);
    assert.deepEqual(plain.filter(isBadDebts), [BAD_DEBTS], "not a second time as a transfer to its fund");
    assert.ok(plain.includes("Transfer to Sinking fund"));
  });

  it("never in Add expense, where only money paid is entered", () => {
    const lastYear = [{ label: "Bad & doubtful debts" }, { label: BAD_DEBTS_WRITTEN_OFF }, { label: "Festival exp" }];
    assert.deepEqual(ownExpenseNames({ chart: {}, lastYear, used: [] }), ["Festival exp"]);
  });

  it("with the reserve the society has, under any name, and never as a bill to be paid", () => {
    assert.ok(STANDARD_FUNDS.some((f) => f.name === BAD_DEBTS_FUND));
    assert.equal(usualPlace(BAD_DEBTS, { funds: { x: { name: "Reserve for doubtful debts" } } }), "fund:x");
    const places = (name, chart, now = usualPlace(name, chart)) => provisionPlaces(name, chart, usualPlace(name, chart), now);
    assert.deepEqual(places(BAD_DEBTS, {}).map((g) => g.title), ["Kept in a fund"]);
    assert.ok(places(BAD_DEBTS, {})[0].places.some((p) => p.place === NEW_RESERVE));
    assert.ok(!places("Water Bill", {}).some((g) => g.places.some((p) => p.place === NEW_RESERVE)), "no other provision goes there");
    assert.ok(places(BAD_DEBTS, {}, "payables|exp:Bad debts").some((g) => g.places.some((p) => p.place === "payables|exp:Bad debts")), "where it was saved is among the choices");
  });

  it("as an item of the balance sheet the society added itself", () => {
    ["Current liabilities", undefined].forEach((group) => {
      const chart = { custom: { c: { name: "Reserve for bad debts", side: "liability", ...(group ? { group } : {}) } } };
      const opening = { o: { account: "custom:c", amount: 65 } };
      const b = books({ chart, opening });
      assert.deepEqual([b.mine.place, keptAlready(b.mine, b.accounts)], ["custom:c", 65]);
      assert.deepEqual(b.accounts.unpaid, [], "nobody is paid for it");
      assert.ok(!b.accounts.checks.some((c) => /Still unpaid/.test(c.text)));
      assert.ok(provisionPlaces(BAD_DEBTS, chart, "custom:c", "custom:c").some((g) => g.places.some((p) => p.place === "custom:c")));
      const after = books({ opening, ...provide(b, 40) });
      assert.equal(after.accounts.balances.get("custom:c").closing, -105);
      assert.deepEqual([after.mine.amount, after.mine.place], [40, "custom:c"], "read back into the form");
    });
  });
});
