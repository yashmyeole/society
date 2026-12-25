import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import * as acc from "../../src/lib/accounts.ts";
import * as md from "../../src/lib/memberDues.ts";
import * as tally from "../../src/lib/tally.ts";

test("Tally export balances and agrees with the accounts", () => {
  const d = (s) => { const [dd, mm, yy] = s.split("/").map(Number); return new Date(yy, mm - 1, dd).getTime(); };
  const eq = (x, e, m) => { assert.deepStrictEqual(x, e, m); }; const ok = (c, m) => { assert.ok(c, m); };
  const near = (a, b, m) => { assert.ok(Math.abs(a - b) < 0.006, `${m}: ${a} vs ${b}`); };

  const yearLabel = "2025-2026";
  const range = md.getFinancialYearRange(yearLabel);
  const members = [
    { id: "A", name: "Asha Patil", wing: "A", flatNumber: "101" },
    { id: "B", name: "Bharat Rao", wing: "A", flatNumber: "102" },
    { id: "C", name: "Chitra Shah", wing: "A", flatNumber: "103", exitDate: d("01/10/2025"), nextMemberId: "D" },
    { id: "D", name: "Dev Mehta & Co", wing: "A", flatNumber: "103", joinDate: d("01/10/2025"), previousMemberId: "C", transferBalance: "carry" },
  ];
  const demands = [
    { id: "h1", name: "Maintenance", frequency: "monthly", mode: "same", amount: 1000, memberAmounts: {}, dueDate: null, incomeHead: "Member Contribution A/C", order: 0 },
    { id: "h2", name: "Sinking Fund", frequency: "yearly", mode: "same", amount: 600, memberAmounts: {}, dueDate: null, incomeHead: "Member Contribution A/C", order: 1 },
  ];
  const memberDues = { A: { openingDue: 500 }, B: { openingDue: -200 }, C: { openingDue: 300 } };
  const tx = [
    { id: "t1", date: d("10/05/2025"), amount: 6000, transactionType: "income", type: "credit", incomeType: "Member Contribution A/C", paymentMethod: "upi", memberId: "A", memberName: "Asha Patil", receiptNumber: "101" },
    { id: "t2", date: d("12/05/2025"), amount: 13000, transactionType: "income", type: "credit", incomeType: "Member Contribution A/C", paymentMethod: "cheque", chequeNumber: "555", memberId: "B", memberName: "Bharat Rao", receiptNumber: "102" },
    { id: "t3", date: d("15/05/2025"), amount: 700, transactionType: "income", type: "credit", incomeType: "Member Contribution A/C", paymentMethod: "cash", memberName: "Somebody else", receiptNumber: "103" },
    { id: "t4", date: d("20/05/2025"), amount: 2000, transactionType: "income", type: "credit", incomeType: "Member Contribution A/C", paymentMethod: "cash", memberId: "C", memberName: "Chitra Shah", receiptNumber: "104" },
    { id: "t5", date: d("10/11/2025"), amount: 4000, transactionType: "income", type: "credit", incomeType: "Member Contribution A/C", paymentMethod: "upi", memberId: "D", memberName: "Dev Mehta & Co", receiptNumber: "105" },
    { id: "t6", date: d("01/06/2025"), amount: 5000, transactionType: "expense", type: "debit", expenseType: "Electric Bill", paymentMethod: "bank" },
    { id: "t7", date: d("05/06/2025"), amount: 9000, transactionType: "expense", type: "debit", expenseType: "Repair & Maintenance", paymentMethod: "cheque", chequeNumber: "777", receiptNumber: "14", tdsAmount: 1000, reason: "Painting <wing A> & \"lobby\"" },
    { id: "t8", date: d("07/07/2025"), amount: 1000, transactionType: "expense", type: "debit", expenseType: "TDS Paid", paymentMethod: "bank" },
    { id: "t9", date: d("20/12/2025"), amount: 300, transactionType: "expense", type: "debit", expenseType: "Advance Return", paymentMethod: "cash", reason: "Bharat Rao" },
    { id: "t10", date: d("02/01/2026"), amount: 3000, transactionType: "expense", type: "debit", expenseType: "Contra", paymentMethod: "bank" },
    { id: "t11", date: d("02/01/2026"), amount: 3000, transactionType: "income", type: "credit", incomeType: "Contra", paymentMethod: "cash", receiptNumber: "" },
    { id: "t12", date: d("15/01/2026"), amount: 50000, transactionType: "expense", type: "debit", expenseType: "Fixed Deposit", paymentMethod: "bank" },
    { id: "t13", date: d("20/01/2026"), amount: 2000, transactionType: "income", type: "debit", incomeType: "Member Contribution A/C", paymentMethod: "cheque", memberId: "B", memberName: "Bharat Rao", receiptNumber: "102", bounceOf: "t2", reason: "Cheque 555 returned unpaid" },
  ];
  const statements = md.buildYearStatements({ members, yearLabel, demands, memberDues, legacyOpeningByName: {}, transactions: tx, interest: undefined, now: d("16/12/2026") });
  const chart = { funds: { sf: { name: "Sinking Fund" } }, heads: {} };
  const result = acc.buildAccounts({
    yearStart: range.start, yearEnd: range.end, now: d("16/12/2026"),
    bankOpening: 100000, cashOpening: 2000, transactions: tx, statements, demands, chart,
    opening: { o1: { account: "prepaid", amount: 1200, head: "exp:Insurance" }, o2: { account: "fund:sf", amount: 40000 } },
    journals: { j1: { date: d("31/03/2026"), narration: "Interest accrued on FD", lines: [{ account: "accruedIncome", debit: 800, credit: 0 }, { account: "inc:Interest on FD", debit: 0, credit: 800 }] } },
  });
  const books = tally.buildTallyBooks({
    result, chart, demands, statements, transactions: tx, bankLedgers: { bank: "SBI Current A/c 1234" },
    memberLedger: (st) => `${st.member.wing}-${st.member.flatNumber} ${st.member.name}`, yearStart: range.start,
  });
  // 1 every voucher balances, opening balances total zero
  books.vouchers.forEach((v) => near(v.lines.reduce((s, l) => s + l.amount, 0), 0, `voucher ${v.narration}`));
  near(books.ledgers.reduce((s, l) => s + l.opening, 0), 0, "openings total zero");
  // 2 non-member ledgers equal the app's balances
  const closing = tally.tallyClosing(books);
  const nameOf = new Map(); books.ledgers.forEach((l) => nameOf.set(l.name, l));
  result.balances.forEach((row, account) => {
    if (account === "members" || account === "generalFund") return;
    const ledgerName = books.ledgerNames.get(account);
    near(closing.get(ledgerName) || 0, row.closing, `closing of ${ledgerName}`);
  });
  // 3 member ledgers equal the statements; unlinked receipt separate
  statements.forEach((st, id) => near(closing.get(books.ledgerNames.get(`member:${id}`)) || 0, st.closingDue, `member ${st.member.name}`));
  eq([books.ledgerNames.get("fund:sf"), books.ledgerNames.get("inc:Sinking Fund")], ["Sinking Fund", "Sinking Fund (income)"], "clear names on a clash");
  near(closing.get("Members – not linked to a flat"), -700, "unlinked receipt");
  ok(books.warnings.some((w) => w.includes("1 dues receipt not linked")), "unlinked warning");
  // 4 voucher kinds
  const types = books.vouchers.reduce((m, v) => ((m[v.type] = (m[v.type] || 0) + 1), m), {});
  ok(types.Receipt >= 5 && types.Payment >= 5 && types.Journal >= 3, `types ${JSON.stringify(types)}`);
  ok(books.vouchers.some((v) => v.narration.startsWith("Flat transferred")), "transfer journal");
  ok(books.vouchers.some((v) => v.type === "Receipt" && v.number === "101" && v.party === "A-101 Asha Patil"), "receipt number and party");
  ok(books.vouchers.some((v) => v.type === "Payment" && v.number === "14" && v.narration.includes("Painting")), "voucher number of a payment");
  ok(books.vouchers.some((v) => v.type === "Payment" && v.party === "A-102 Bharat Rao"), "refund to B");
  ok(books.vouchers.every((v) => v.date >= range.start && v.date < range.end), "dates inside the year");
  // 5 the general fund balances the trial
  near(closing.get("General Fund (Income & Expenditure A/c)") || 0, -(result.openingGeneralFund), "general fund opening");
  // 6 XML is well formed and amounts have the Tally signs
  // Both files must be well-formed XML (checked with xmllint where it is installed).
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tally-"));
  try {
    fs.writeFileSync(`${dir}/masters.xml`, tally.tallyMastersXml(books));
    fs.writeFileSync(`${dir}/vouchers.xml`, tally.tallyVouchersXml(books));
    let xmllint = true;
    try {
      execFileSync("xmllint", ["--version"], { stdio: "ignore" });
    } catch {
      xmllint = false;
    }
    if (xmllint) execFileSync("xmllint", ["--noout", `${dir}/masters.xml`, `${dir}/vouchers.xml`], { stdio: "pipe" });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const vx = tally.tallyVouchersXml(books);
  ok(vx.includes("Painting &lt;wing A&gt; &amp; &quot;lobby&quot;"), "escaped narration");
  ok(vx.includes("Dev Mehta &amp; Co"), "escaped ledger name");
  const blocks = vx.split("<ALLLEDGERENTRIES.LIST>").slice(1);
  ok(blocks.every((b) => (/<ISDEEMEDPOSITIVE>Yes/.test(b) ? /<AMOUNT>-/.test(b) : !/<AMOUNT>-/.test(b))), "debits negative with ISDEEMEDPOSITIVE Yes");
});

test("Tally gets the Reserve Fund and the society's fixed assets in their groups", () => {
  const d = (s) => { const [dd, mm, yy] = s.split("/").map(Number); return new Date(yy, mm - 1, dd).getTime(); };
  const range = md.getFinancialYearRange("2025-2026");
  const chart = { custom: { pump: { name: "Pump set", side: "asset", fixed: true, rate: 30 }, meter: { name: "Meter deposit", side: "asset" } } };
  const tx = [
    { id: "t1", date: d("10/05/2025"), amount: 100, transactionType: "income", type: "credit", incomeType: "Entrance Fee", paymentMethod: "cash", memberName: "Asha Demo", receiptNumber: "1" },
    { id: "t2", date: d("11/05/2025"), amount: 25000, transactionType: "income", type: "credit", incomeType: "Transfer Fee", paymentMethod: "cheque", memberName: "Bharat Demo", receiptNumber: "2" },
  ];
  const result = acc.buildAccounts({
    yearStart: range.start, yearEnd: range.end, now: d("16/12/2026"), bankOpening: 50000, cashOpening: 1000, transactions: tx, statements: new Map(), demands: [], chart,
    opening: { o1: { account: "custom:pump", amount: 10000 }, o2: { account: "custom:meter", amount: 500 }, o3: { account: "reserveFund", amount: 4000 }, o4: { account: "reserve:Entrance Fee", amount: 900 } },
    journals: { dep: { date: d("31/03/2026"), narration: "Depreciation for the year", lines: [{ account: "exp:Depreciation", debit: 3000, credit: 0 }, { account: "custom:pump", debit: 0, credit: 3000 }] } },
  });
  const books = tally.buildTallyBooks({ result, chart, demands: [], statements: new Map(), transactions: tx, bankLedgers: { bank: "Demo Bank A/c" }, memberLedger: (st) => st.member.name, yearStart: range.start });
  const ledger = (account) => books.ledgers.find((l) => l.name === books.ledgerNames.get(account));
  assert.deepStrictEqual(
    ["custom:pump", "custom:meter", "reserveFund", "reserve:Entrance Fee", "reserve:Transfer Fee", "exp:Depreciation"].map((account) => [ledger(account).name, ledger(account).parent]),
    [
      ["Pump set", "Fixed Assets"],
      ["Meter deposit", "Current Assets"],
      ["Reserve fund (general)", "Reserves & Surplus"],
      ["Reserve fund – Entrance Fee", "Reserves & Surplus"],
      ["Reserve fund – Transfer Fee", "Reserves & Surplus"],
      ["Depreciation", "Indirect Expenses"],
    ],
  );
  books.vouchers.forEach((v) => assert.ok(Math.abs(v.lines.reduce((s, l) => s + l.amount, 0)) < 0.006, v.narration));
  const closing = tally.tallyClosing(books);
  assert.deepStrictEqual([closing.get("Pump set"), closing.get("Reserve fund – Entrance Fee"), closing.get("Reserve fund – Transfer Fee")], [7000, -1000, -25000]);
});

test("an asset named like an expense head gets a ledger name that says which is which", () => {
  const d = (s) => { const [dd, mm, yy] = s.split("/").map(Number); return new Date(yy, mm - 1, dd).getTime(); };
  const range = md.getFinancialYearRange("2025-2026");
  const chart = { custom: { pump: { name: "Pump set", side: "asset", fixed: true, rate: 30 } } };
  const tx = [{ id: "t1", date: d("10/05/2025"), amount: 700, transactionType: "expense", type: "debit", expenseType: "Pump set", paymentMethod: "cash", reason: "Repair" }];
  const result = acc.buildAccounts({
    yearStart: range.start, yearEnd: range.end, now: d("16/12/2026"), bankOpening: 50000, cashOpening: 1000, transactions: tx, statements: new Map(), demands: [], chart,
    opening: { o1: { account: "custom:pump", amount: 10000 } },
  });
  const books = tally.buildTallyBooks({ result, chart, demands: [], statements: new Map(), transactions: tx, bankLedgers: { bank: "Demo Bank A/c" }, memberLedger: (st) => st.member.name, yearStart: range.start });
  const names = ["custom:pump", "exp:Pump set"].map((account) => books.ledgerNames.get(account)).sort();
  assert.deepStrictEqual(names.map((n) => n.replace(/ \((asset|expense)\)$/, "")), ["Pump set", "Pump set"]);
  assert.strictEqual(new Set(names).size, 2);
  assert.ok(names.some((n) => /\((asset|expense)\)$/.test(n)) && !names.some((n) => /\(\d+\)$/.test(n)), names.join(" | "));
  const parents = Object.fromEntries(books.ledgers.filter((l) => names.includes(l.name)).map((l) => [l.parent, l.name]));
  assert.deepStrictEqual(Object.keys(parents).sort(), ["Fixed Assets", "Indirect Expenses"]);
});
