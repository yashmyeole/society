// A new financial year: which years there are to add (src/lib/format.ts), and
// what it starts with (src/lib/carryForward.ts). Every name and amount is made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { accountInfo, closingAsOpening, closingGeneralFund, headKey, openingBookDifferences, openingDifferences } from "../../src/lib/accounts.ts";
import { assetRegister, ratesOf } from "../../src/lib/assets.ts";
import { TYPED_OPENINGS, carriedFromRecords, closesWithOpenings, notLinkedEntries, notLinkedText, openingAgainstClosing, openingFields, openingsApart, openingsTyped, openingsUnsure } from "../../src/lib/carryForward.ts";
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

  describe("a receipt linked to no member", () => {
    const entries = [...transactions, pay("7", undefined, "12/03/2024", 700, { memberName: "Old Owner" })];
    const books = booksOf(year, entries);
    const start = openingFields(carriedFromRecords({ ...records, transactions: entries }, "2024-2025", NOW), () => `n${++n}`);
    const after = { id: "two", year: "2024-2025", ...start };

    it("goes over on a line of its own, not as surplus", () => {
      assert.equal(books.members.unlinked, -700);
      assert.deepEqual(Object.values(start.openingBalances).filter((o) => o.account === "notLinked"), [
        { account: "notLinked", amount: 700, head: null, note: "" },
      ]);
      const now = booksOf(after, []);
      assert.equal(now.openingGeneralFund, closingGeneralFund(books));
      assert.deepEqual([...openingDifferences(books, start.openingBalances, chart), ...openingBookDifferences(books, now, chart)], []);
      assert.ok(now.liabilities.some((l) => l.label === "Receipts not linked to a member" && l.amount === 700));
    });
    it("stays on that line in the years after", () => {
      const now = booksOf({ ...after, demands: year.demands }, []);
      const third = closingAsOpening(now).filter((o) => o.account === "notLinked");
      assert.deepEqual(third.map((o) => o.amount), [700]);
    });
    it("is named, with its number, date, name and amount", () => {
      const found = notLinkedEntries(books, statementsOfYear(year, members, entries).statements, entries);
      assert.deepEqual(found.map((e) => [e.id, e.amount]), [["7", 700]]);
      assert.equal(notLinkedText(found), "receipt no. 7 of 12/03/2024, Old Owner, ₹700.00");
      assert.deepEqual(notLinkedEntries(last, statementsOfYear(year, members, transactions).statements, transactions), []);
    });
    it("money taken back from nobody in particular goes with the other receivables", () => {
      const back = booksOf(year, [...transactions, pay("8", undefined, "13/03/2024", 300, { type: "debit", memberName: "Old Owner" })]);
      assert.deepEqual(closingAsOpening(back).filter((o) => o.account === "otherReceivables").map((o) => o.amount), [300]);
    });
  });

  describe("last year's closing beside this year's opening", () => {
    it("agrees line by line when it was brought forward", () => {
      const rows = openingAgainstClosing(last, booksOf(next, []), chart);
      assert.ok(rows.every((r) => r.difference === 0), JSON.stringify(rows));
      assert.deepEqual(rows.map((r) => r.name), [
        "Share capital", "Sinking fund", "Outstanding expenses and creditors", "Pump set", "Land & building", "Members' dues less advances",
        "Main account", "Second Bank", "Cash in hand", "Income & Expenditure A/c",
      ].map((name) => (name === "Main account" ? accountInfo("bank", chart).name : name)));
      assert.ok(closesWithOpenings(rows));
    });
    it("shows what differs, the Income & Expenditure A/c with it", () => {
      const rows = openingAgainstClosing(last, booksOf({ ...next, cashOpeningBalance: 1300 }, []), chart).filter((r) => r.difference);
      assert.deepEqual(rows.map((r) => [r.account, r.closing, r.opening, r.difference]), [
        ["cash", 1500, 1300, -200],
        ["generalFund", closingGeneralFund(last), closingGeneralFund(last) - 200, -200],
      ]);
      assert.ok(!closesWithOpenings(rows));
    });
    it("counts members' dues once, whether listed or as one amount", () => {
      const own = { ...chart, custom: { ...chart.custom, md: { name: "Member dues", side: "asset", createdAt: 3 } } };
      const lump = { ...next, memberDues: undefined, openingBalances: { ...next.openingBalances, md: { account: "custom:md", amount: 190 } } };
      const now = accountsOfYear(lump, [], statementsOfYear(lump, members, []), own, NOW);
      assert.ok(closesWithOpenings(openingAgainstClosing(last, now, own)));
    });
    it("counts what members paid ahead once too: some of the one amount entered for a member is no difference", () => {
      const own = { ...chart, custom: { ...chart.custom, ad: { name: "Advances from members", side: "liability", createdAt: 3 } } };
      const [id] = Object.keys(next.memberDues);
      const start = (advance, due) =>
        accountsOfYear(
          { ...next, openingBalances: { ...next.openingBalances, ad: { account: "custom:ad", amount: advance } }, memberDues: { [id]: { openingDue: due } } },
          [],
          statementsOfYear({ ...next, memberDues: { [id]: { openingDue: due } } }, members, []),
          own,
          NOW,
        );
      const differ = (a, b) => openingAgainstClosing({ ...a, balances: new Map(Array.from(a.balances, ([k, r]) => [k, { ...r, closing: r.opening }])) }, b, own).filter((r) => Math.abs(r.difference) > 0.004 && r.account !== "generalFund").map((r) => [r.account, r.difference]);
      assert.deepEqual(differ(start(3000, 0), start(1000, -2000)), []);
      assert.deepEqual(differ(start(3000, 0), start(3000, -2000)), [["members", -2000]]);
    });
    it("isn't said to differ in Final accounts when a part of the one amount is in a member's own account", () => {
      const own = { ...chart, custom: { ...chart.custom, md: { name: "Member dues", side: "asset", createdAt: 3 } } };
      const [id, { openingDue }] = Object.entries(next.memberDues)[0];
      const start = (amount, more) => {
        const lump = { ...next, openingBalances: { ...next.openingBalances, md: { account: "custom:md", amount } }, memberDues: { ...next.memberDues, [id]: { openingDue: openingDue + more } } };
        return { opening: lump.openingBalances, books: accountsOfYear(lump, [], statementsOfYear(lump, members, []), own, NOW) };
      };
      const lastBooks = start(7000, 0).books;
      const owed = lastBooks.balances.get("members").closing;
      const differ = (amount, more) => {
        const now = start(amount, more);
        const { items, books } = openingsApart(lastBooks, now.books, now.opening, own);
        return [...items, ...books].map((d) => [d.account, d.opening, d.lastClosing]);
      };
      assert.deepEqual([differ(7000, 0), differ(6000, 1000)], [[], []]);
      assert.deepEqual(differ(7000, 1000), [["members", owed + 1000, owed]], "counted twice");
      assert.deepEqual(differ(5000, 0), [["custom:md", 5000, 7000]], "some of it is gone");
      assert.deepEqual(differ(6000, 900).map(([account]) => account), ["custom:md", "members"], "not all of it is there");
    });
    it("lets paise go: printed balance sheets are often in whole rupees", () => {
      const rows = openingAgainstClosing(last, booksOf({ ...next, cashOpeningBalance: 1500.4 }, []), chart);
      assert.ok(closesWithOpenings(rows));
    });
  });
});

describe("whether the opening figures were typed", () => {
  const older = { id: "one", year: "2023-2024", createdAt: 5 };
  const items = { a: { account: "shareCapital", amount: 750 } };
  const said = (year) => [openingsTyped(year), openingsUnsure(year, older)];
  it("can't be known when the older year was added after them, until the treasurer says it", () => {
    assert.deepEqual(said({ createdAt: 1, openingBalances: items }), [false, true]);
    assert.deepEqual(said({ createdAt: 1, cashOpeningBalance: 10 }), [false, true]);
    assert.deepEqual(said({ createdAt: 1, memberDues: { a: { openingDue: 5 } } }), [false, true]);
    assert.deepEqual(said({ createdAt: 1, openingBalances: items, openingFrom: TYPED_OPENINGS }), [true, false]);
    assert.deepEqual(said({ createdAt: 1, openingBalances: items, openingFrom: "one" }), [false, false]);
  });
  it("they weren't, when nothing is there or the year was added after the older one", () => {
    assert.deepEqual(said({ createdAt: 1 }), [false, false]);
    assert.deepEqual(said({ createdAt: 9, openingBalances: items }), [false, false], "a year added after it was filled in from it");
  });
  it("the Income & Expenditure A/c is only ever typed", () => {
    const typed = { ...items, surplusLast: { account: "generalFund", amount: 100 } };
    assert.deepEqual(said({ createdAt: 9, openingBalances: typed, openingFrom: "one" }), [true, false]);
  });
});
