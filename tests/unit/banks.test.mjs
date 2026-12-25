// Several bank accounts (src/lib/banks.ts): which account an entry belongs to,
// and that the accounts always add up to what one account showed before.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as banks from "../../src/lib/banks.ts";
import { buildAccounts } from "../../src/lib/accounts.ts";
import { bankItems, monthEnd, reconcile } from "../../src/lib/brs.ts";
import { cashBalances } from "../../src/lib/cash.ts";
import { buildChecks, buildReceiptsPayments } from "../../src/lib/reports.ts";
import { sheetName } from "../../src/lib/tableExcel.ts";
import { buildTallyBooks, tallyClosing } from "../../src/lib/tally.ts";

const day = (s) => {
  const [d, m, y] = s.split("/").map(Number);
  return new Date(y, m - 1, d).getTime();
};
const income = (id, date, amount, paymentMethod, more = {}) => ({
  id,
  date: day(date),
  amount,
  transactionType: "income",
  type: "credit",
  incomeType: "Donation",
  paymentMethod,
  ...more,
});
const expense = (id, date, amount, paymentMethod, more = {}) => ({
  id,
  date: day(date),
  amount,
  transactionType: "expense",
  type: "debit",
  expenseType: "Electric Bill",
  paymentMethod,
  ...more,
});

const SETUP = {
  banks: {
    b2: { name: "Second Bank – Repairs", number: "2222", createdAt: 20 },
    main: { name: "First Bank", number: "1111" },
    b1: { name: "Third Bank", createdAt: 10 },
  },
};

/** A year with two accounts and cash, money moving between all three. */
const ENTRIES = [
  income("i1", "05/04/2025", 5000, "upi"), // recorded before the second account was added
  income("i2", "06/04/2025", 3000, "cheque", { bankId: "b2", chequeNumber: "101" }),
  income("i3", "07/04/2025", 700, "cash"),
  expense("e1", "08/04/2025", 1200, "bank"),
  expense("e2", "09/04/2025", 400, "cheque", { bankId: "b2", chequeNumber: "201", tdsAmount: 40 }),
  expense("e3", "10/04/2025", 100, "cash", { bankId: "b2" }), // cash: a leftover account doesn't count
  // 2,000 from the first account to the second, entered twice as Contra.
  expense("c1", "11/04/2025", 2000, "bank", { expenseType: "Contra" }),
  income("c2", "11/04/2025", 2000, "bank", { incomeType: "Contra", bankId: "b2" }),
  // 300 drawn from the second account as cash.
  expense("c3", "12/04/2025", 300, "bank", { expenseType: "Contra", bankId: "b2" }),
  income("c4", "12/04/2025", 300, "cash", { incomeType: "Contra" }),
  // The cheque of i2 came back.
  income("r1", "15/04/2025", 3000, "cheque", { type: "debit", bankId: "b2", bounceOf: "i2" }),
];
const YEAR = { bankOpeningBalance: 10000, bankOpenings: { b2: 2500 }, cashOpeningBalance: 500 };

const accountsOf = (transactions, year, chart) =>
  buildAccounts({
    yearStart: day("01/04/2025"),
    yearEnd: day("01/04/2026"),
    now: day("01/05/2026"),
    bankOpening: year.bankOpeningBalance,
    bankOpenings: year.bankOpenings,
    cashOpening: year.cashOpeningBalance,
    transactions,
    statements: new Map(),
    demands: [],
    chart,
  });

describe("the list of bank accounts", () => {
  it("is just “Bank” until a second one is added", () => {
    const one = [{ id: "main", name: "Bank", number: "" }];
    assert.deepEqual(banks.bankAccounts(undefined), one);
    assert.deepEqual(banks.bankAccounts({}), one);
    // The first account's name stays stored when the others are removed again.
    assert.deepEqual(banks.bankAccounts({ banks: { main: { name: "First Bank", number: "1111" } } }), one);
  });

  it("has the first account first, then the others as they were added", () => {
    assert.deepEqual(banks.bankAccounts(SETUP), [
      { id: "main", name: "First Bank", number: "1111" },
      { id: "b1", name: "Third Bank", number: "" },
      { id: "b2", name: "Second Bank – Repairs", number: "2222" },
    ]);
  });

  it("still shows an account that is no longer in the setup but has money in it", () => {
    const setup = { banks: { main: { name: "First Bank" }, b1: { name: "Third Bank" } } };
    const list = banks.bankAccountsOf(setup, ENTRIES, { b9: 50, b8: 0 });
    assert.deepEqual(
      list.map((b) => [b.id, b.name]),
      [
        ["main", "First Bank"],
        ["b1", "Third Bank"],
        ["b9", "Bank account (removed)"],
        ["b2", "Bank account (removed)"],
      ],
    );
  });
});

describe("balances by account", () => {
  it("puts entries without an account in the first one, and cash in none", () => {
    assert.equal(banks.bankIdOf({ paymentMethod: "upi" }), "main");
    assert.equal(banks.bankIdOf({ paymentMethod: "cheque", bankId: null }), "main");
    assert.equal(banks.bankIdOf({ paymentMethod: "bank", bankId: "b2" }), "b2");
    assert.equal(banks.bankIdOf({ paymentMethod: "cash", bankId: "b2" }), null);
  });

  it("works out each account from its own opening balance and entries", () => {
    const balances = banks.bankBalances(ENTRIES, banks.bankOpenings(YEAR));
    // First: 10,000 + 5,000 − 1,200 − 2,000. Second: 2,500 + 3,000 − 400 + 2,000 − 300 − 3,000.
    assert.deepEqual(balances, { main: 11800, b2: 3800 });
    assert.deepEqual(banks.bankBalances([], banks.bankOpenings({})), { main: 0 });
  });

  it("always adds up to the one bank balance there was before", () => {
    // Entries of every kind, spread over the accounts by a fixed pattern.
    const methods = ["cash", "cheque", "upi", "bank"];
    const ids = [undefined, null, "main", "b1", "b2"];
    const entries = Array.from({ length: 400 }, (_, i) => ({
      amount: ((i * 7919) % 100000) / 100,
      transactionType: i % 3 ? "income" : "expense",
      type: i % 3 === 0 || i % 11 === 0 ? "debit" : "credit",
      paymentMethod: methods[(i * 5) % 4],
      bankId: ids[(i * 3) % 5],
    }));
    const openings = { main: 1234.56, b1: 0, b2: 78.9 };
    const total = banks.bankTotal(banks.bankBalances(entries, openings));
    assert.equal(total, cashBalances(entries, { bank: 1313.46 }).bank);
  });

  it("agrees with the receipts and payments account", () => {
    const openings = banks.bankOpenings(YEAR);
    const rp = buildReceiptsPayments(ENTRIES, { bank: banks.bankTotal(openings), cash: 500 });
    assert.equal(rp.opening.bank, 12500);
    assert.equal(rp.closing.bank, banks.bankTotal(banks.bankBalances(ENTRIES, openings)));
    assert.equal(rp.contraNet, 0, "transfers between two accounts pair up");
  });
});

describe("opening balances against last year's closing", () => {
  const check = (year, last) => banks.openingsFromLastYear(banks.bankOpenings(year), last);

  it("compares each account that was in last year's books", () => {
    const last = { main: 100, b2: 50 };
    assert.deepEqual(check({ bankOpeningBalance: 90, bankOpenings: { b2: 50 } }, last), last);
    // An account that hasn't been given its opening yet is compared too.
    assert.deepEqual(check({ bankOpeningBalance: 100 }, last), last);
  });

  it("leaves alone an account last year's books didn't have", () => {
    // Its opening balance was typed in: “Use last year's closing” must not clear it.
    assert.deepEqual(check({ bankOpeningBalance: 100, bankOpenings: { b2: 70 } }, { main: 100 }), { main: 100 });
  });

  it("accepts last year's one balance shared between this year's accounts", () => {
    assert.deepEqual(check({ bankOpeningBalance: 100, bankOpenings: { b2: 50 } }, { main: 150 }), {});
    // But not when some of it is missing.
    assert.deepEqual(check({ bankOpeningBalance: 100, bankOpenings: { b2: 40 } }, { main: 150 }), { main: 150 });
  });

  it("doesn't store a zero opening as an account of its own", () => {
    assert.deepEqual(banks.bankOpenings({ bankOpeningBalance: 5, bankOpenings: { b2: 0 } }), { main: 5 });
  });

  it("is named account by account in the checks", () => {
    const text = (openingMismatch) =>
      buildChecks({
        society: { name: "S", state: "", registrationNo: "", bankAccountNumber: "", upiId: "", gstin: "" },
        interest: undefined,
        statements: [],
        ageing: [],
        duesControl: { unallocated: [] },
        receiptCheck: { duplicates: [], gapCount: 0, gaps: [], withoutNumber: [], series: null },
        lowestCash: { balance: 0, date: null },
        openingMismatch,
        formatMoney: String,
        formatDate: String,
      }).find((c) => c.id === "opening" && c.tone === "warning")?.detail;
    assert.equal(text(null), undefined);
    const last = "If last year's books are right, correct this year's opening balance in Cash & bank → Cash book.";
    assert.equal(
      text([{ name: "First Bank", opening: 40, closing: 30 }, { name: "Cash", opening: 9, closing: 14 }]),
      `First Bank: this year starts with 40, but last year ended with 30. Cash: this year starts with 9, but last year ended with 14. ${last}`,
    );
  });
});

describe("removing an account", () => {
  it("is only for one nothing is recorded under", () => {
    assert.equal(banks.usesBank("b2", {}, ENTRIES), true, "entries");
    assert.equal(banks.usesBank("b1", {}, ENTRIES), false);
    assert.equal(banks.usesBank("b2", {}, [{ paymentMethod: "cash", bankId: "b2" }]), false, "a cash entry isn't its");
    assert.equal(banks.usesBank("b1", { bankOpenings: { b1: 10 } }, []), true, "opening balance");
    assert.equal(banks.usesBank("b1", { bankOpenings: { b1: 0 } }, []), false, "zero opening balance");
    assert.equal(banks.usesBank("b1", { brsBanks: { b1: { "2025-04": { balance: 1 } } } }, []), true, "bank check");
    assert.equal(banks.usesBank("b1", { brsOpening: { o1: { bankId: "b1" } } }, []), true, "uncleared cheque");
  });
});

describe("where an account's figures are kept", () => {
  it("leaves the first account's where they always were", () => {
    assert.equal(banks.bankOpeningPath("Y1", "main"), "financialYears/Y1/bankOpeningBalance");
    assert.equal(banks.bankOpeningPath("Y1", "b2"), "financialYears/Y1/bankOpenings/b2");
    assert.equal(banks.bankStatementsPath("Y1", "main"), "financialYears/Y1/brs");
    assert.equal(banks.bankStatementsPath("Y1", "b2"), "financialYears/Y1/brsBanks/b2");
    const year = { brs: { "2025-04": 1 }, brsBanks: { b2: { "2025-04": 2 } } };
    assert.deepEqual(banks.bankStatementsOf(year, "main"), { "2025-04": 1 });
    assert.deepEqual(banks.bankStatementsOf(year, "b2"), { "2025-04": 2 });
    assert.equal(banks.bankStatementsOf(year, "b1"), undefined);
  });
});

describe("the bank check, one account at a time", () => {
  const start = day("01/04/2025");
  const earlier = [
    expense("p1", "20/03/2025", 60, "cheque", { chequeNumber: "9" }),
    expense("p2", "21/03/2025", 70, "cheque", { chequeNumber: "10", bankId: "b2" }),
  ];
  const typed = [
    { id: "o1", date: day("01/03/2025"), particulars: "Old cheque", amount: 5, direction: "out" },
    { id: "o2", date: day("02/03/2025"), particulars: "Old deposit", amount: 6, direction: "in", bankId: "b2" },
  ];
  const ids = (bankId) => bankItems(ENTRIES, earlier, typed, start, bankId).map((i) => i.id);

  it("takes only that account's entries, earlier cheques and typed items", () => {
    // In date order: what was left from last year comes first.
    assert.deepEqual(ids("main"), ["o1", "p1", "i1", "e1", "c1"]);
    assert.deepEqual(ids("b2"), ["o2", "p2", "i2", "e2", "c2", "c3", "r1"]);
    assert.deepEqual(ids("b1"), []);
    assert.deepEqual(ids(undefined), ids("main"), "without an account: the first one");
  });

  it("reaches the same book balance as the bank book", () => {
    const openings = banks.bankOpenings(YEAR);
    const balances = banks.bankBalances(ENTRIES, openings);
    ["main", "b2"].forEach((id) => {
      const recon = reconcile({
        items: bankItems(ENTRIES, earlier, typed, start, id),
        openingBalance: openings[id],
        asOf: monthEnd(day("01/04/2025")),
        statementBalance: null,
      });
      assert.equal(recon.booksBalance, balances[id], id);
    });
  });
});

describe("final accounts", () => {
  const several = accountsOf(ENTRIES, YEAR, SETUP);
  /** The same books kept in one account. */
  const one = accountsOf(
    ENTRIES.map((t) => ({ ...t, bankId: null })),
    { bankOpeningBalance: 12500, cashOpeningBalance: 500 },
    {},
  );
  const closing = (result, account) => result.balances.get(account)?.closing ?? 0;

  it("keeps a ledger for each account", () => {
    assert.equal(closing(several, "bank"), 11800);
    assert.equal(closing(several, "bank:b2"), 3800);
    assert.equal(several.balances.has("bank:b1"), false, "an unused account stays out of the books");
    assert.equal(closing(several, "contra"), 0, "a transfer between accounts pairs up");
  });

  it("lists them by name in the balance sheet, in order, before the cash", () => {
    const lines = several.assets.map((l) => [l.label, l.amount]);
    assert.deepEqual(lines.slice(0, 3), [
      ["First Bank", 11800],
      ["Second Bank – Repairs", 3800],
      ["Cash in hand", 1400],
    ]);
  });

  it("changes nothing else: totals are those of one account", () => {
    ["totalIncome", "totalExpenditure", "surplus", "totalAssets", "totalLiabilities", "openingGeneralFund"].forEach(
      (key) => assert.equal(several[key], one[key], key),
    );
    assert.equal(closing(one, "bank"), closing(several, "bank") + closing(several, "bank:b2"));
    assert.equal(closing(one, "cash"), closing(several, "cash"));
    assert.equal(one.assets[0].label, "Bank balance", "one account keeps its old name");
  });

  it("asks about the right account when one goes below zero", () => {
    const wrong = accountsOf([expense("e9", "05/04/2025", 900, "upi", { bankId: "b1" })], YEAR, SETUP);
    const text = wrong.checks.map((c) => c.text).join("\n");
    assert.match(text, /Third Bank comes to .*wrong bank account/);
    const single = accountsOf([expense("e9", "05/04/2025", 90000, "upi")], { bankOpeningBalance: 0, cashOpeningBalance: 0 }, {});
    assert.match(single.checks.map((c) => c.text).join("\n"), /Bank balance comes to .*An opening balance is probably missing/);
  });

  it("goes to Tally as one bank ledger per account", () => {
    const books = buildTallyBooks({
      result: several,
      chart: SETUP,
      demands: [],
      statements: new Map(),
      transactions: ENTRIES,
      bankLedgers: { bank: "First Bank 1111" },
      memberLedger: () => "",
      yearStart: day("01/04/2025"),
    });
    const ledgers = books.ledgers.filter((l) => l.parent === "Bank Accounts").map((l) => l.name);
    assert.deepEqual(ledgers.sort(), ["First Bank 1111", "Second Bank – Repairs"]);
    const closings = tallyClosing(books);
    assert.equal(closings.get("First Bank 1111"), 11800);
    assert.equal(closings.get("Second Bank – Repairs"), 3800);
    // Money through any of the banks is a receipt or a payment, not a journal.
    assert.deepEqual([...new Set(books.vouchers.map((v) => v.type))].sort(), ["Payment", "Receipt"]);
  });
});

describe("Excel sheets named after an account", () => {
  it("fit Excel's rules", () => {
    const used = new Set();
    assert.equal(sheetName("Bank A/c: [1]?", used), "Bank A c   1  ");
    const long = "Co-operative Bank – Repairs and Maintenance fund";
    assert.equal(sheetName(long, used).length, 31);
    assert.notEqual(sheetName(long, used), long.slice(0, 31));
    assert.equal(sheetName("Summary", used), "Summary");
    assert.equal(sheetName("summary", used), "summary 2", "Excel ignores upper and lower case");
    const members = "Sample Cooperative Bank Member's Account";
    assert.equal(members[30], "'", "cut at 31 letters, it would end with an apostrophe");
    assert.equal(sheetName(members, used), "Sample Cooperative Bank Member");
  });
});
