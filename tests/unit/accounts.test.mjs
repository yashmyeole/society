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
  // payables: opening 1200 credit, reversed day 1, + 450 outstanding -> -450
  eq(bal("payables"), -450, "payables");
  // expense: Lift Maintenance: -1200 (reversal) + 1200 paid = 0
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
  eq(r.funds, [{ id: "sf", name: "Sinking fund", opening: 20000, added: 1200, used: 0, closing: 21200 }], "funds");
  ok(r.checks.some((c) => c.text.includes("isn't linked")), "unlinked check");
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
  assert.deepEqual(r.income.map((l) => [l.label, l.amount]), [["Entrance Fee", 100]], "not in income");
  assert.equal(r.liabilities.find((l) => l.key === "shareCapital").amount, 1500, "in the balance sheet");
  assert.equal(r.totalAssets, r.totalLiabilities, "balance sheet agrees");

  // The society can count it as income instead (Accounts → Setup).
  const chart = { heads: { [a.headKey("income", "Shares Fee")]: "ie" } };
  assert.equal(a.buildAccounts({ ...base, chart }).totalIncome, 600);

  // Charged as a demand first: the charge is share capital, the receipt settles the dues.
  const demands = [{ id: "s", name: "Shares fee", frequency: "one-time", mode: "same", amount: 500, memberAmounts: {}, dueDate: null, incomeHead: "Shares Fee", order: 0 }];
  const statements = new Map([["A", { openingDue: 0, closingDue: 0, dueAsOfToday: 0, rows: [
    { kind: "demand", headId: "s", debit: 500, credit: 0, upcoming: false },
    { kind: "payment", debit: 0, credit: 500, upcoming: false },
  ] }]]);
  const c = a.buildAccounts({ ...base, demands, statements });
  assert.equal(c.balances.get("shareCapital").closing, -1500, "counted once");
  assert.equal(c.balances.get("members").closing, 0, "dues settled");
});
