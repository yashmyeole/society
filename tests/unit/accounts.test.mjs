import { test } from "node:test";
import assert from "node:assert";
import * as a from "../../src/lib/accounts.ts";

test("accounts engine: postings, balances and final accounts", () => {
  const d = (s) => { const [dd, mm, yy] = s.split("/").map(Number); return new Date(yy, mm - 1, dd).getTime(); };
  const eq = (x, e, m) => { assert.deepStrictEqual(x, e, m); }; const ok = (c, m) => { assert.ok(c, m); };
  const yearStart = d("01/04/2025"), yearEnd = d("01/04/2026");
  const demands = [{ id: "h1", name: "Maintenance", frequency: "monthly", mode: "same", amount: 1000, memberAmounts: {}, dueDate: null, incomeHead: "Member Contribution A/C", order: 0 },
                   { id: "h2", name: "Sinking Fund", frequency: "yearly", mode: "same", amount: 600, memberAmounts: {}, dueDate: null, incomeHead: "Member Contribution A/C", order: 1 }];
  // two members: A opening due 500; charged 12000 maint + 600 sinking + 50 interest; paid 12000 -> closing 1150
  // B opening advance -200; charged 12000 + 600; paid 13000 -> closing -600 (advance)
  const rowsA = [
    { kind: "demand", headId: "h1", debit: 12000, credit: 0, upcoming: false },
    { kind: "demand", headId: "h2", debit: 600, credit: 0, upcoming: false },
    { kind: "demand", headId: "interest", debit: 50, credit: 0, upcoming: false },
    { kind: "payment", debit: 0, credit: 12000, upcoming: false },
  ];
  const rowsB = [
    { kind: "demand", headId: "h1", debit: 12000, credit: 0, upcoming: false },
    { kind: "demand", headId: "h2", debit: 600, credit: 0, upcoming: false },
    { kind: "payment", debit: 0, credit: 13000, upcoming: false },
  ];
  const statements = new Map([
    ["A", { openingDue: 500, rows: rowsA, closingDue: 1150, dueAsOfToday: 1150 }],
    ["B", { openingDue: -200, rows: rowsB, closingDue: -600, dueAsOfToday: -600 }],
  ]);
  const tx = [
    { id: "t1", date: d("10/05/2025"), amount: 12000, transactionType: "income", type: "credit", incomeType: "Member Contribution A/C", paymentMethod: "upi", memberName: "A" },
    { id: "t2", date: d("10/05/2025"), amount: 13000, transactionType: "income", type: "credit", incomeType: "Member Contribution A/C", paymentMethod: "cheque", memberName: "B" },
    { id: "t3", date: d("11/05/2025"), amount: 700, transactionType: "income", type: "credit", incomeType: "Member Contribution A/C", paymentMethod: "cash", memberName: "Unknown person" }, // unlinked
    { id: "t4", date: d("01/06/2025"), amount: 5000, transactionType: "expense", expenseType: "Electric Bill", paymentMethod: "bank" },
    { id: "t5", date: d("01/06/2025"), amount: 9000, transactionType: "expense", expenseType: "Repair & Maintenance", paymentMethod: "cheque", tdsAmount: 1000 }, // gross 10000
    { id: "t6", date: d("05/06/2025"), amount: 10000, transactionType: "expense", expenseType: "Fixed Deposit", paymentMethod: "bank" },
    { id: "t7", date: d("06/06/2025"), amount: 300, transactionType: "income", type: "credit", incomeType: "Bank Interest", paymentMethod: "bank" },
    { id: "t8", date: d("07/06/2025"), amount: 2000, transactionType: "expense", expenseType: "Contra", paymentMethod: "bank" }, // withdraw
    { id: "t9", date: d("07/06/2025"), amount: 2000, transactionType: "income", type: "credit", incomeType: "Contra", paymentMethod: "cash" },
    { id: "t10", date: d("08/06/2025"), amount: 1200, transactionType: "expense", expenseType: "Lift Maintenance", paymentMethod: "cash" }, // last year's outstanding bill paid
    { id: "t11", date: d("09/06/2025"), amount: 1000, transactionType: "expense", expenseType: "TDS Paid", paymentMethod: "bank" },
    { id: "t12", date: d("10/06/2025"), amount: 100, transactionType: "expense", expenseType: "Advance Return", paymentMethod: "cash", reason: "B" },
  ];
  // statements consistent with t12? B's statement would include refund 100 -> closing -500. Adjust:
  statements.get("B").rows.push({ kind: "refund", debit: 100, credit: 0, upcoming: false });
  statements.get("B").closingDue = -500; statements.get("B").dueAsOfToday = -500;
  const chart = { heads: { [a.headKey("demand", "Sinking Fund")]: "fund:sf" }, funds: { sf: { name: "Sinking fund" } } };
  const opening = {
    o1: { account: "fund:sf", amount: 20000 },
    o2: { account: "investments", amount: 50000 },
    o3: { account: "payables", amount: 1200, head: "exp:Lift Maintenance" },
    o4: { account: "shareCapital", amount: 1000 },
  };
  const journals = {
    j1: { date: d("31/03/2026"), narration: "Electricity bill for March outstanding", lines: [{ account: "exp:Electric Bill", debit: 450, credit: 0 }, { account: "payables", debit: 0, credit: 450 }] },
    j2: { date: d("31/03/2026"), narration: "FD interest accrued", lines: [{ account: "investments", debit: 800, credit: 0 }, { account: "inc:F.D.R. Interest", debit: 0, credit: 800 }] },
  };
  const r = a.buildAccounts({ yearStart, yearEnd, now: d("16/12/2026"), bankOpening: 30000, cashOpening: 1000, transactions: tx, statements, demands, chart, opening, journals });
  const bal = (id) => r.balances.get(id)?.closing ?? 0;
  // bank: 30000 + 12000 + 13000 - 5000 - 9000 - 10000 + 300 - 2000 - 1000 = 28300
  eq(bal("bank"), 28300, "bank");
  // cash: 1000 + 700 + 2000 - 1200 - 100 = 2400
  eq(bal("cash"), 2400, "cash");
  eq(bal("contra"), 0, "contra nets");
  eq(bal("investments"), 60800, "investments 50000 + 10000 + 800");
  eq(bal("tdsPayable"), 0, "tds deducted 1000 then paid 1000");
  // payables: opening 1200 credit, paid, + 450 outstanding -> -450
  eq(bal("payables"), -450, "payables");
  // expense: Lift Maintenance: the 1200 paid was last year's = 0
  eq(bal("exp:Lift Maintenance"), 0, "lift last year's bill not counted twice");
  eq(bal("exp:Repair & Maintenance"), 10000, "repairs gross of TDS");
  eq(bal("exp:Electric Bill"), 5450, "electricity incl. outstanding");
  eq(bal("fund:sf"), -21200, "sinking fund 20000 + 600 + 600");
  eq(bal("inc:Maintenance"), -24000, "maintenance income");
  eq(bal("inc:Interest on arrears"), -50, "interest income");
  // members books: 300 opening + 24000 + 1200 + 50 - 12000 - 13000 - 700 + 100 = -50; statements net 1150 - 500 = 650; unlinked = -700
  eq(r.members.booksNet, -50, "members books");
  eq(r.members.statementsNet, 650, "statements net");
  eq(r.members.unlinked, -700, "unlinked receipts");
  eq(r.members.dues, 1150, "dues"); eq(r.members.advances, 500, "advances");
  // I&E: income 24000 + 50 + 300 + 800 = 25150; expense 5450 + 10000 + 0 = 15450; surplus 9700
  eq(r.totalIncome, 25150, "income"); eq(r.totalExpenditure, 15450, "expenditure"); eq(r.surplus, 9700, "surplus");
  // opening GF = 30000 + 1000 + 300 + 50000 - 20000 - 1200 - 1000 = 59100
  eq(r.openingGeneralFund, 59100, "opening general fund");
  eq(r.totalAssets, r.totalLiabilities, "balance sheet tallies");
  const gf = r.liabilities.find((l) => l.key === "generalFund").amount;
  eq(gf, 68800, "GF closing = 59100 + 9700");
  const tb = r.trial.reduce((s, t) => [s[0] + t.debit, s[1] + t.credit], [0, 0]).map((x) => Math.round(x * 100) / 100);
  eq(tb[0], tb[1], "trial balance tallies");
  eq(r.funds, [{ id: "sf", account: "fund:sf", name: "Sinking fund", opening: 20000, added: 1200, used: 0, closing: 21200 }], "funds");
  ok(r.checks.some((c) => c.text.includes("₹700.00 (Unknown person)")), "unlinked check");
  ok(!r.checks.some((c) => c.text.includes("Contra")), "no contra warning");
  // ledger
  const led = a.accountLedger(r, "payables", chart);
  eq(led.opening, -1200, "ledger opening"); eq(led.closing, -450, "ledger closing"); eq(led.rows.length, 2, "ledger rows");
  // in-progress year: upcoming rows excluded and future entries excluded
  const stNow = new Map([["A", { openingDue: 0, rows: [{ kind: "demand", headId: "h1", debit: 1000, credit: 0, upcoming: false }, { kind: "demand", headId: "h1", debit: 1000, credit: 0, upcoming: true }], closingDue: 2000, dueAsOfToday: 1000 }]]);
  const r2 = a.buildAccounts({ yearStart: d("01/04/2026"), yearEnd: d("01/04/2027"), now: d("16/12/2026"), bankOpening: 0, cashOpening: 0, transactions: [{ id: "f", date: d("20/12/2026"), amount: 5, transactionType: "expense", expenseType: "X", paymentMethod: "cash" }], statements: stNow, demands, chart: {} });
  eq(r2.totalIncome, 1000, "only charges so far"); eq(r2.totalExpenditure, 0, "future entry left out");
  eq(r2.members.unlinked, 0, "consistent members"); eq(r2.totalAssets, r2.totalLiabilities, "tallies mid-year");
  // unbalanced journal flagged
  const r3 = a.buildAccounts({ yearStart, yearEnd, now: d("16/12/2026"), bankOpening: 0, cashOpening: 0, transactions: [], statements: new Map(), demands, journals: { x: { date: d("31/03/2026"), narration: "bad", lines: [{ account: "exp:A", debit: 10, credit: 0 }, { account: "payables", debit: 0, credit: 5 }] } } });
  ok(r3.checks.some((c) => c.text.includes("don't balance")), "unbalanced flagged");
  // FD value
  const fd = { principal: 100000, rate: 7, startDate: d("01/04/2025"), maturityDate: d("01/04/2026"), payout: "cumulative" };
  const v = a.fdValue(fd, d("01/04/2026"));
  ok(v > 107180 && v < 107200, "1 year at 7% quarterly ~ 107186: " + v);
  eq(a.fdInterestBetween({ ...fd, payout: "payout" }, yearStart, yearEnd), 0, "payout FD has no accrual");
  eq(a.headKey("income", "F.D. Closed").includes("."), false, "key has no dot");
});

test("Shares Fee: a member's money for shares is share capital, not income", () => {
  const d = (s) => { const [dd, mm, yy] = s.split("/").map(Number); return new Date(yy, mm - 1, dd).getTime(); };
  const receipt = (id, incomeType, amount) => ({ id, date: d("10/05/2025"), amount, transactionType: "income", type: "credit", incomeType, paymentMethod: "cash", memberId: "A", memberName: "A" });
  const base = {
    yearStart: d("01/04/2025"), yearEnd: d("01/04/2026"), now: d("16/12/2026"), bankOpening: 0, cashOpening: 1000,
    statements: new Map(), demands: [], opening: { o1: { account: "shareCapital", amount: 1000 } },
    transactions: [receipt("t1", "Shares Fee", 500), receipt("t2", "Entrance Fee", 100)],
  };
  const r = a.buildAccounts(base);
  assert.equal(r.balances.get("shareCapital").closing, -1500, "1000 before + 500 received");
  assert.deepEqual(r.income, [], "neither the shares nor the entrance fee is income");
  assert.equal(r.liabilities.find((l) => l.key === "shareCapital").amount, 1500, "in the balance sheet");
  assert.equal(r.totalAssets, r.totalLiabilities, "balance sheet agrees");

  // The society can count it as income instead (Accounts → Setup).
  const chart = { heads: { [a.headKey("income", "Shares Fee")]: "ie" } };
  assert.deepEqual(a.buildAccounts({ ...base, chart }).income.map((l) => [l.label, l.amount]), [["Shares Fee", 500]]);

  // Charged as a demand first: the charge is share capital, the receipt settles the dues.
  const demands = [{ id: "s", name: "Shares fee", frequency: "one-time", mode: "same", amount: 500, memberAmounts: {}, dueDate: null, incomeHead: "Shares Fee", order: 0 }];
  const statements = new Map([["A", { openingDue: 0, closingDue: 0, dueAsOfToday: 0, rows: [
    { kind: "demand", headId: "s", debit: 500, credit: 0, upcoming: false },
    { key: "t1", kind: "payment", debit: 0, credit: 500, upcoming: false },
  ] }]]);
  const c = a.buildAccounts({ ...base, demands, statements });
  assert.equal(c.balances.get("shareCapital").closing, -1500, "counted once");
  assert.equal(c.balances.get("members").closing, 0, "dues settled");
});

test("the Reserve Fund: entrance fees, transfer fees and donations aren't income", async (t) => {
  const d = (s) => { const [dd, mm, yy] = s.split("/").map(Number); return new Date(yy, mm - 1, dd).getTime(); };
  const receipt = (id, incomeType, amount) => ({ id, date: d("10/05/2025"), amount, transactionType: "income", type: "credit", incomeType, paymentMethod: "cash", memberName: "Asha Demo" });
  const base = {
    yearStart: d("01/04/2025"), yearEnd: d("01/04/2026"), now: d("16/12/2026"), bankOpening: 0, cashOpening: 5000,
    statements: new Map(), demands: [],
    opening: { o1: { account: "reserveFund", amount: 4000 }, o2: { account: "reserve:Entrance Fee", amount: 900 } },
    transactions: [
      receipt("t1", "Entrance Fee", 100), receipt("t2", "Transfer Fee", 25000), receipt("t3", "Donation", 1100),
      receipt("t4", "Bank Interest", 60),
      { id: "t5", date: d("11/05/2025"), amount: 500, transactionType: "expense", expenseType: "Donation", paymentMethod: "cash" },
    ],
  };

  await t.test("each goes to its own part of the fund, and the year's income is the rest", () => {
    const r = a.buildAccounts(base);
    assert.deepEqual(r.income.map((l) => [l.label, l.amount]), [["Bank Interest", 60]]);
    assert.deepEqual(r.expenditure.map((l) => [l.label, l.amount]), [["Donation", 500]], "a donation the society gives is still an expense");
    assert.equal(r.surplus, -440);
    assert.deepEqual(
      r.funds.map((f) => [f.account, f.name, f.opening, f.added, f.closing]),
      [
        ["reserveFund", "Reserve fund (general)", 4000, 0, 4000],
        ["reserve:Entrance Fee", "Reserve fund – Entrance Fee", 900, 100, 1000],
        ["reserve:Transfer Fee", "Reserve fund – Transfer Fee", 0, 25000, 25000],
        ["reserve:Donation", "Reserve fund – Donation", 0, 1100, 1100],
      ],
      "general first, then in the order of the bye-law",
    );
    assert.equal(r.totalAssets, r.totalLiabilities, "the balance sheet agrees");
    assert.equal(r.totalAssets, 5000 + 100 + 25000 + 1100 + 60 - 500, "the money is in cash all the same");
    assert.equal(a.accountInfo("reserve:Transfer Fee").group, "Reserve fund");
    // One spelling for the bye-law's heads: a charge billed as "Transfer fees" joins the receipts under "Transfer Fee".
    assert.equal(a.headAccount({}, "demand", "transfer fees", []), "reserve:Transfer Fee");
    assert.equal(a.headAccount({}, "income", "Premium on transfer", []), "reserve:Transfer Premium");
    assert.equal(a.reserveAccount(" Donations "), "reserve:Donation");
    assert.equal(a.reserveAccount("Building repair gift"), "reserve:Building repair gift", "a head of the society's own keeps its name");
    assert.equal(new Set(a.reserveAccounts({}, ["Transfer fee", "Transfer Fee", "ENTRANCE FEES"])).size, a.reserveAccounts({}, ["Transfer fee", "Transfer Fee", "ENTRANCE FEES"]).length, "listed once each");
    assert.equal(a.accountLedger(r, "reserve:Entrance Fee").closing, -1000);
  });

  await t.test("a head can be sent back to income, or to the fund", () => {
    const chart = { heads: { [a.headKey("income", "Donation")]: "ie", [a.headKey("income", "Scrap Sale")]: a.RESERVE } };
    const r = a.buildAccounts({ ...base, chart, transactions: [...base.transactions, receipt("t6", "Scrap Sale", 300)] });
    assert.deepEqual(r.income.map((l) => l.label), ["Donation", "Bank Interest"].sort((x, y) => r.income.findIndex((l) => l.label === x) - r.income.findIndex((l) => l.label === y)));
    assert.equal(r.totalIncome, 1160);
    assert.equal(r.balances.get("reserve:Scrap Sale").closing, -300);
    assert.equal(r.balances.get("reserve:Donation"), undefined);
  });

  await t.test("charged to the members first, it is still the fund's", () => {
    const demands = [{ id: "tf", name: "Transfer fee", frequency: "one-time", mode: "same", amount: 25000, memberAmounts: {}, dueDate: null, incomeHead: "Transfer Fee", order: 0 }];
    const statements = new Map([["A", { openingDue: 0, closingDue: 25000, dueAsOfToday: 25000, rows: [{ kind: "demand", headId: "tf", debit: 25000, credit: 0, upcoming: false }] }]]);
    const r = a.buildAccounts({ ...base, demands, statements, transactions: [] });
    assert.equal(r.balances.get("reserve:Transfer Fee").closing, -25000, "the line the receipts under “Transfer Fee” go to, however the charge is spelt");
    assert.equal(r.balances.has("reserve:Transfer fee"), false);
    assert.equal(r.totalIncome, 0);
    assert.equal(r.members.dues, 25000);
    assert.equal(r.totalAssets, r.totalLiabilities);
  });

  await t.test("a year locked before this keeps its audited figures", () => {
    const society = { heads: {} };
    assert.equal(a.chartOfYear({ lock: null }, society), society, "an open year follows the society's setup");
    const old = a.chartOfYear({ lock: { at: 1 }, chartSnapshot: { heads: {} } }, society);
    assert.equal(old.defaults, 1);
    assert.equal(a.chartOfYear({ lock: { at: 1 } }, society).defaults, 1, "locked with no setup kept");
    assert.equal(a.chartOfYear({ lock: { at: 1 } }, society), a.chartOfYear({ lock: { at: 1 } }, society), "the same object each time");
    const r = a.buildAccounts({ ...base, chart: old, opening: {} });
    assert.deepEqual(r.income.map((l) => l.label).sort(), ["Bank Interest", "Donation", "Entrance Fee", "Transfer Fee"]);
    assert.deepEqual(r.funds, []);

    const locked = a.chartSnapshot(society);
    assert.equal(locked.defaults, a.CHART_DEFAULTS);
    assert.equal(a.chartOfYear({ lock: { at: 1 }, chartSnapshot: locked }, {}), locked, "locked now: as it is today");
    assert.equal(a.defaultHeadAccount("income", "Entrance Fees", locked), a.RESERVE);
    assert.equal(a.defaultHeadAccount("income", "Entrance Fees", old), "ie");
    assert.equal(a.defaultHeadAccount("expense", "Donation"), "ie");
    assert.equal(a.defaultHeadAccount("income", "Donation for the temple"), "ie", "given for a purpose: not the Reserve Fund's by default");
  });

  await t.test("the choices for a head offer the fund's parts", () => {
    const ids = a.accountChoices({}).map((c) => c.id);
    ["reserveFund", "reserve:Entrance Fee", "reserve:Transfer Fee", "reserve:Donation"].forEach((id) => assert.ok(ids.includes(id), id));
    const own = a.accountChoices({ funds: { rf: { name: "Statutory reserve", kind: "reserve" } } }).map((c) => c.id);
    assert.ok(!own.includes("reserveFund") && own.includes("fund:rf"), "a society with its own reserve fund keeps to it");
  });
});

test("bringing last year's balance sheet forward", () => {
  const d = (s) => { const [dd, mm, yy] = s.split("/").map(Number); return new Date(yy, mm - 1, dd).getTime(); };
  const journals = {
    j1: { date: d("31/03/2026"), narration: "Audit fee for the year", reverseNextYear: true, lines: [{ account: "exp:Audit Fee & A/C Fee", debit: 2500, credit: 0 }, { account: "payables", debit: 0, credit: 2500 }] },
  };
  const last = a.buildAccounts({
    yearStart: d("01/04/2025"), yearEnd: d("01/04/2026"), now: d("16/12/2026"), bankOpening: 40000, cashOpening: 1000,
    statements: new Map(), demands: [], journals,
    chart: { custom: { pump: { name: "Water pump", side: "asset", fixed: true, rate: 30 } } },
    opening: { o1: { account: "custom:pump", amount: 10000 }, o2: { account: "shareCapital", amount: 6000 } },
    transactions: [{ id: "t1", date: d("10/05/2025"), amount: 100, transactionType: "income", type: "credit", incomeType: "Entrance Fee", paymentMethod: "cash", memberName: "Asha Demo" }],
  });
  const items = a.closingAsOpening(last, journals);
  assert.deepEqual(
    items.map((o) => [o.account, o.amount, o.head]).sort((x, y) => x[0].localeCompare(y[0])),
    [
      ["custom:pump", 10000, null],
      ["payables", 2500, "exp:Audit Fee & A/C Fee"],
      ["reserve:Entrance Fee", 100, null],
      ["shareCapital", 6000, null],
    ],
    "cash, bank and members come from their own books; the surplus is the balancing figure",
  );

  const opening = Object.fromEntries(items.map((o, i) => [`o${i}`, o]));
  assert.deepEqual(a.openingDifferences(last, opening), []);
  opening.o0 = { ...opening.o0, amount: opening.o0.amount + 50 };
  delete opening.o1;
  const differ = a.openingDifferences(last, opening, { custom: { pump: { name: "Water pump", side: "asset" } } });
  assert.equal(differ.length, 2);
  differ.forEach((x) => assert.notEqual(x.opening, x.lastClosing));
  assert.ok(differ.every((x) => x.name), "each with the account's name");

  // Cash, bank and members come from their own books: the next year must start where this one ended.
  const next = (bankOpening, cashOpening, statements = new Map()) =>
    a.buildAccounts({
      yearStart: d("01/04/2026"), yearEnd: d("01/04/2027"), now: d("16/12/2026"), bankOpening, cashOpening, statements, demands: [], journals: {},
      chart: { custom: { pump: { name: "Water pump", side: "asset", fixed: true, rate: 30 } } },
      opening: Object.fromEntries(items.map((o, i) => [`o${i}`, o])), transactions: [],
    });
  assert.equal(a.closingGeneralFund(last), 42500, "45,000 brought forward (bank, cash and pump less shares) less the audit fee; the entrance fee is in the Reserve Fund");
  const tied = next(40000, 1100);
  assert.deepEqual(a.openingBookDifferences(last, tied), []);
  assert.equal(tied.openingGeneralFund, a.closingGeneralFund(last), "then the balance brought forward is last year's");
  const off = next(40000, 900, new Map([["m", { openingDue: 300, rows: [] }]]));
  assert.deepEqual(a.openingBookDifferences(last, off), [
    { account: "cash", name: "Cash in hand", opening: 900, lastClosing: 1100 },
    { account: "members", name: "Members' dues less advances", opening: 300, lastClosing: 0 },
  ]);
  assert.notEqual(off.openingGeneralFund, a.closingGeneralFund(last));

  // Kept as one bank account last year, shared between two from this year on: the same money, so nothing differs.
  const twoBanks = (main, second) =>
    a.buildAccounts({
      yearStart: d("01/04/2026"), yearEnd: d("01/04/2027"), now: d("16/12/2026"), bankOpening: main, bankOpenings: { b1: second }, cashOpening: 1100,
      statements: new Map(), demands: [], journals: {}, transactions: [],
      chart: { custom: { pump: { name: "Water pump", side: "asset", fixed: true, rate: 30 } }, banks: { b1: { name: "Second Demo Bank", createdAt: 1 } } },
      opening: Object.fromEntries(items.map((o, i) => [`o${i}`, o])),
    });
  const split = twoBanks(25000, 15000);
  assert.deepEqual(a.openingBookDifferences(last, split), []);
  assert.equal(split.openingGeneralFund, a.closingGeneralFund(last));
  assert.deepEqual(
    a.openingBookDifferences(last, twoBanks(25000, 14000)).map((x) => [x.account, x.opening, x.lastClosing]).sort(),
    [["bank", 25000, 40000], ["bank:b1", 14000, 0]],
    "not the same money: each account is named",
  );

  // Last year's unpaid audit fee stays in the balance sheet until it is paid (unpaid-bills.test.mjs) …
  const about = (result) => result.checks.filter((c) => c.text.includes("Audit Fee & A/C Fee"));
  const fee = (result) => result.expenditure.find((l) => l.label === "Audit Fee & A/C Fee")?.amount;
  assert.equal(fee(tied), undefined);
  assert.equal(tied.balances.get("payables").closing, -2500);
  assert.deepEqual(about(tied), [], "the year is still running: nothing to say yet");
  // … but not in a year locked before that: there it was taken off the head on the first day, and it keeps its audited figures.
  const year = (transactions, now) =>
    a.buildAccounts({
      yearStart: d("01/04/2026"), yearEnd: d("01/04/2027"), now, bankOpening: 40000, cashOpening: 1100, statements: new Map(), demands: [], journals: {},
      chart: { defaults: 2, custom: { pump: { name: "Water pump", side: "asset", fixed: true, rate: 30 } } },
      opening: Object.fromEntries(items.map((o, i) => [`o${i}`, o])), transactions,
    });
  const locked = year([], d("16/12/2026"));
  assert.deepEqual([fee(locked), locked.balances.get("payables").closing, locked.unpaid], [-2500, 0, []]);
  assert.deepEqual(about(locked).map((c) => c.tone), ["info"]);
  assert.match(about(locked)[0].text, /comes to −₹2,500\.00 so far\. Last year's unpaid ₹2,500\.00 was brought into this year/);
  assert.deepEqual(about(year([], d("16/12/2027"))).map((c) => c.tone), ["warning"], "still unpaid when the year is over");
  const paid = year([{ id: "p1", date: d("10/06/2026"), amount: 2500, transactionType: "expense", type: "debit", expenseType: "Audit Fee & A/C Fee", paymentMethod: "cheque" }], d("16/12/2026"));
  assert.deepEqual([about(paid), fee(paid)], [[], undefined], "paid under the head: it evens out");
});

test("the fixed deposits held on a day", () => {
  const d = (s) => { const [dd, mm, yy] = s.split("/").map(Number); return new Date(yy, mm - 1, dd).getTime(); };
  const fd = (id, start, more = {}) => ({ id, bank: "Demo Bank", principal: 1000, rate: 7, startDate: d(start), maturityDate: d("01/01/2030"), payout: "payout", status: "active", ...more });
  const fds = [
    fd("later", "01/06/2026"),
    fd("b", "01/01/2026"),
    fd("a", "01/01/2025"),
    fd("closedBefore", "01/01/2024", { status: "closed", closedOn: d("01/02/2026") }),
    fd("closedAfter", "01/02/2024", { status: "closed", closedOn: d("01/05/2026") }),
  ];
  assert.deepEqual(a.fdsHeldOn(fds, d("31/03/2026")).map((f) => f.id), ["closedAfter", "a", "b"]);
});
