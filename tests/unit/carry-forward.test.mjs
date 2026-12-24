// A new financial year: which years there are to add (src/lib/format.ts), and
// what it starts with (src/lib/carryForward.ts). Every name and amount is made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { closingGeneralFund, headKey, openingBookDifferences, openingDifferences } from "../../src/lib/accounts.ts";
import { assetRegister, ratesOf } from "../../src/lib/assets.ts";
import { carriedFromRecords, openingFields } from "../../src/lib/carryForward.ts";
import { FIRST_FINANCIAL_YEAR, financialYearChoices, nextFinancialYearLabel } from "../../src/lib/format.ts";
import { accountsOfYear, statementsOfYear } from "../../src/lib/yearBooks.ts";

const day = (s) => {
  const [d, m, y] = s.split("/").map(Number);
  return new Date(y, m - 1, d).getTime();
};
const NOW = day("23/12/2026");

describe("the years to add", () => {
  const on = new Date(2026, 11, 23);
  it("go from this financial year back to 1990-1991", () => {
    const all = financialYearChoices(["2019-2020", "FY 2024-25"], on);
    assert.equal(all[0].label, "2026-2027");
    assert.equal(all.at(-1).label, `${FIRST_FINANCIAL_YEAR}-${FIRST_FINANCIAL_YEAR + 1}`);
    assert.equal(all.length, 37);
    assert.ok(all.every((c, i) => i === 0 || c.label < all[i - 1].label), "newest first");
    assert.deepEqual(all.filter((c) => c.added).map((c) => c.label), ["2024-2025", "2019-2020"]);
    assert.equal(financialYearChoices([], new Date(2027, 2, 31))[0].label, "2026-2027", "the year ends on 31 March");
    assert.equal(financialYearChoices([], new Date(2027, 3, 1))[0].label, "2027-2028");
  });
  it("start with the one after the society's latest", () => {
    assert.equal(nextFinancialYearLabel(["2014-2015", "2015-2016"], on), "2016-2017");
    assert.equal(nextFinancialYearLabel([], on), "2026-2027");
    assert.equal(nextFinancialYearLabel(["2026-2027"], on), "2025-2026", "no year that hasn't begun");
    assert.equal(nextFinancialYearLabel(financialYearChoices([], on).map((c) => c.label), on), "");
  });
});

describe("what a new year starts with", () => {
  const chart = {
    funds: { sf: { name: "Sinking fund", kind: "sinking" } },
    heads: { [headKey("demand", "Sinking Fund")]: "fund:sf" },
    banks: { b2: { name: "Second Bank", createdAt: 1 }, empty: { name: "Third Bank", createdAt: 2 } },
    custom: {
      pump: { name: "Pump set", side: "asset", fixed: true, rate: 30, createdAt: 1 },
      land: { name: "Land & building", side: "asset", fixed: true, rate: null, createdAt: 2 },
    },
  };
  const head = (name, frequency, amount) => ({ name, frequency, mode: "same", amount, incomeHead: "Member Contribution A/C" });
  const pay = (id, memberId, date, amount, more = {}) => ({
    id, yearId: "one", date: day(date), amount, transactionType: "income", type: "credit", memberId, incomeType: "Member Contribution A/C", paymentMethod: "cash", receiptNumber: id, ...more,
  });
  const spend = (id, date, amount, expenseType, more = {}) => ({ id, yearId: "one", date: day(date), amount, transactionType: "expense", type: "debit", expenseType, paymentMethod: "bank", ...more });
  const members = [
    { id: "a", name: "Asha Demo", wing: "A", flatNumber: "1" },
    { id: "b", name: "Bharat Demo", wing: "A", flatNumber: "2" },
    { id: "c", name: "Chitra Demo", wing: "A", flatNumber: "3" },
  ];
  const year = {
    id: "one", year: "2023-2024", cashOpeningBalance: 100, bankOpeningBalance: 5000, bankOpenings: { b2: 700 },
    demands: { h1: { ...head("Maintenance", "yearly", 1200), order: 0 }, h2: { ...head("Sinking Fund", "yearly", 300), order: 1 } },
    memberDues: { a: { openingDue: 50 } },
    openingBalances: {
      o1: { account: "custom:pump", amount: 2001 },
      o2: { account: "custom:land", amount: 40000 },
      o3: { account: "shareCapital", amount: 750 },
      o4: { account: "fund:sf", amount: 3000 },
      o5: { account: "payables", amount: 400, head: "exp:Audit Fee & A/C Fee" },
    },
    depreciationRates: { "custom:pump": 25, "custom:land": 0 },
    journals: {
      depreciation: { date: day("31/03/2024"), narration: "Depreciation", lines: [{ account: "exp:Depreciation", debit: 500, credit: 0 }, { account: "custom:pump", debit: 0, credit: 500 }] },
      unpaid: { date: day("31/03/2024"), narration: "Water bill of March", reverseNextYear: true, lines: [{ account: "exp:Water Bill", debit: 260, credit: 0 }, { account: "payables", debit: 0, credit: 260 }] },
    },
  };
  const transactions = [
    pay("1", "a", "10/04/2023", 1550),
    pay("2", "b", "12/04/2023", 1000, { paymentMethod: "upi" }),
    pay("3", "c", "14/04/2023", 1810, { paymentMethod: "cheque", bankId: "b2" }),
    spend("4", "20/04/2023", 400, "Audit Fee & A/C Fee"),
    spend("5", "20/05/2023", 900, "Electric Bill", { bankId: "b2" }),
    spend("6", "21/05/2023", 150, "Printing & Stationary", { paymentMethod: "cash" }),
  ];
  const records = { chart, year, members, transactions, legacyOpening: {} };
  const booksOf = (y, entries) => {
    const people = statementsOfYear(y, members, entries);
    return accountsOfYear(y, entries, people, chart, NOW);
  };
  const last = booksOf(year, transactions);
  const carried = carriedFromRecords(records, "2024-2025", NOW);
  let n = 0;
  const fields = openingFields(carried, () => `k${++n}`);
  const next = { id: "two", year: "2024-2025", ...fields };

  it("carries cash, each bank account, the balance sheet's items, the members and the rates", () => {
    assert.equal(fields.cashOpeningBalance, 1500);
    assert.equal(fields.bankOpeningBalance, 5600);
    assert.deepEqual(fields.bankOpenings, { b2: 1610 }, "an account with nothing in it needs no line");
    const items = Object.values(fields.openingBalances).map((o) => [o.account, o.amount, o.head]);
    assert.deepEqual(items.sort(), [
      ["custom:land", 40000, null],
      ["custom:pump", 1501, null],
      ["fund:sf", 3900, null],
      ["payables", 260, "exp:Water Bill"],
      ["shareCapital", 750, null],
    ]);
    assert.deepEqual(fields.memberDues, {
      // What it is for comes along, for the balance sheet's lines.
      b: { openingDue: 500, openingInterest: null, openingParts: [{ name: "Maintenance", amount: 200 }, { name: "Sinking Fund", amount: 300 }] },
      c: { openingDue: -310, openingInterest: null },
    });
    assert.deepEqual(fields.depreciationRates, { "custom:pump": 25, "custom:land": 0 });
    // Its own, not last year's: income, expenditure, charges, adjustments.
    assert.deepEqual(Object.keys(fields).sort(), ["bankOpeningBalance", "bankOpenings", "cashOpeningBalance", "depreciationRates", "memberDues", "openingBalances"]);
  });

  it("starts exactly where last year's balance sheet ended", () => {
    const now = booksOf(next, []);
    assert.deepEqual(openingDifferences(last, next.openingBalances, chart), []);
    assert.deepEqual(openingBookDifferences(last, now, chart), []);
    assert.equal(now.openingGeneralFund, closingGeneralFund(last), "the Income & Expenditure A/c follows by itself");
    assert.deepEqual(assetRegister(now, chart, ratesOf(chart, next, year)).map((a) => [a.name, a.opening, a.rate, a.worked]), [
      ["Pump set", 1501, 25, 375],
      ["Land & building", 40000, 0, 0],
    ]);
  });

  it("says so when last year is corrected afterwards", () => {
    const corrected = booksOf({ ...year, journals: { unpaid: year.journals.unpaid } }, transactions.slice(0, 5));
    assert.deepEqual(openingDifferences(corrected, next.openingBalances, chart).map((d) => [d.name, d.opening, d.lastClosing]), [["Pump set", 1501, 2001]]);
    assert.deepEqual(openingBookDifferences(corrected, booksOf(next, []), chart).map((d) => [d.account, d.lastClosing]), [["cash", 1650]]);
  });

  it("leaves the members alone when nothing was charged to them", () => {
    const bare = carriedFromRecords({ ...records, year: { ...year, demands: undefined } }, "2024-2025", NOW);
    assert.equal(bare.members, null);
    assert.equal(openingFields(bare, () => `k${++n}`).memberDues, undefined);
  });

  it("starts empty after a year with nothing in it, or one whose dates can't be read", () => {
    const empty = carriedFromRecords({ chart: {}, year: { id: "e", year: "2023-2024" }, members: [], transactions: [], legacyOpening: {} }, "2024-2025", NOW);
    assert.deepEqual(openingFields(empty, () => "k"), {});
    assert.equal(carriedFromRecords({ ...records, year: { ...year, year: "Old books" } }, "2024-2025", NOW), null);
  });
});
