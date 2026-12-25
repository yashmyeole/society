import { test } from "node:test";
import assert from "node:assert";
import * as b from "../../src/lib/budget.ts";
import * as r from "../../src/lib/registers.ts";

test("budget and statutory registers", () => {
  const d = (s) => { const [dd, mm, yy] = s.split("/").map(Number); return new Date(yy, mm - 1, dd).getTime(); };
  const eq = (x, e, m) => { assert.deepStrictEqual(x, e, m); }; const ok = (c, m) => { assert.ok(c, m); };

  // --- budget keys: Firebase keys can't hold . $ # [ ] /
  for (const id of ["inc:F.D.R. Interest", "exp:A.G.M. Expenses", "exp:Repair & Maintenance", "inc:Interest [late]/#$", "exp:Lift 50% share"]) {
    const k = b.budgetKey(id);
    ok(!/[.$#\[\]\/]/.test(k), `key safe: ${k}`);
    eq(b.budgetAccount(k), id, `round trip ${id}`);
  }

  // --- rows
  const line = (account, amount) => ({ key: account, label: account.slice(4), amount, group: "", account });
  const actual = { yearOver: false,
    income: [line("inc:Maintenance", 96000), line("inc:F.D.R. Interest", 12475)],
    expenditure: [line("exp:Electric Bill", 42540), line("exp:Sweeper Salary", 26000), { key: "x", label: "no account", amount: 5, group: "" }] };
  const previous = { income: [line("inc:Maintenance", 90000)], expenditure: [line("exp:Electric Bill", 40000), line("exp:Water Bill", 9000)] };
  const budget = { lines: { [b.budgetKey("inc:Maintenance")]: 100000, [b.budgetKey("exp:Electric Bill")]: 40000, [b.budgetKey("exp:Security")]: 60000, [b.budgetKey("fund:x")]: 5 } };
  const rows = b.budgetRows({ budget, actual, previous, extra: ["exp:Audit Fee"] });
  const by = Object.fromEntries(rows.map((x) => [x.account, x]));
  eq(rows.map((x) => x.type), ["income", "income", "expense", "expense", "expense", "expense", "expense"], "income first, then expenses");
  eq(rows.filter((x) => x.type === "income").map((x) => x.name), ["F.D.R. Interest", "Maintenance"], "sorted by name");
  eq(by["inc:Maintenance"], { account: "inc:Maintenance", name: "Maintenance", type: "income", lastYear: 90000, budget: 100000, actual: 96000 }, "maintenance row");
  eq(by["exp:Security"].actual, 0, "budget-only head has no actual");
  eq(by["exp:Security"].budget, 60000, "budget-only head kept");
  eq(by["exp:Water Bill"].budget, null, "last-year-only head has no budget");
  eq(by["exp:Water Bill"].lastYear, 9000, "last-year-only head kept");
  eq(by["exp:Audit Fee"], { account: "exp:Audit Fee", name: "Audit Fee", type: "expense", lastYear: 0, budget: null, actual: 0 }, "added head");
  ok(!by["fund:x"], "balance-sheet accounts are not budgeted");
  ok(!rows.some((x) => x.name === "no account"), "lines without an account skipped");
  eq(b.budgetRows({ budget: null, actual: null }), [], "nothing loaded");

  // --- fill from last year: +10%, rounded up to the next ₹100, no float overshoot
  const filled = b.fromLastYear([
    { account: "a", lastYear: 3000 }, { account: "b", lastYear: 1000 }, { account: "c", lastYear: 1234 },
    { account: "d", lastYear: 0 }, { account: "e", lastYear: 9000 },
  ], 10);
  eq(filled, { a: 3300, b: 1100, c: 1400, e: 9900 }, "fill +10%");
  eq(b.fromLastYear([{ account: "a", lastYear: 12345 }], 0), { a: 12400 }, "fill +0% rounds up");
  eq(b.fromLastYear([{ account: "a", lastYear: 12300 }], NaN), { a: 12300 }, "bad % treated as 0");

  // --- months gone
  const fy = d("01/04/2025");
  eq(b.monthsGone(fy, d("16/12/2025")), 8, "Apr–Nov gone on 16 Dec");
  eq(b.monthsGone(fy, d("01/04/2025")), 0, "none on day one");
  eq(b.monthsGone(fy, d("01/04/2026")), 12, "all at year end");
  eq(b.monthsGone(fy, d("01/06/2027")), 12, "capped at 12");
  eq(b.monthsGone(fy, d("01/01/2025")), 0, "not negative");

  // --- registers
  eq(r.checkRegister({ shareFrom: 11, shareTo: 15, shares: 5 }), "", "5 shares fine");
  ok(/before the first/.test(r.checkRegister({ shareFrom: 15, shareTo: 11 })), "reversed range");
  ok(/make 5 shares, not 10/.test(r.checkRegister({ shareFrom: 11, shareTo: 15, shares: 10 })), "count mismatch");
  eq(r.checkRegister({ nominees: [{ name: "A", share: 60 }, { name: "B", share: 40 }] }), "", "100% nominees");
  ok(/add up to 90%/.test(r.checkRegister({ nominees: [{ name: "A", share: 50 }, { name: "B", share: 40 }] })), "90% nominees");
  eq(r.checkRegister({ nominees: [{ name: "A", share: 50 }, { name: "B" }] }), "", "share left blank for one: not checked");
  eq(r.checkRegister({ nominees: [{ name: "A", share: 50 }] }), "", "single nominee: not checked");
  eq(r.checkRegister({ nominees: [{ name: "A", share: 50 }, { name: " ", share: 40 }] }), "", "blank nominee ignored");
  ok(/adult/.test(r.checkRegister({ ageAtAdmission: 12 })), "minor");
  eq(r.checkRegister({}), "", "empty register fine");

  const seller = { id: "S", name: "Seller", joinDate: d("01/04/2020"), exitDate: d("01/10/2025"), nextMemberId: "B", register: { shareFrom: 1, shareTo: 5 } };
  const buyer = { id: "B", name: "Buyer", joinDate: d("01/10/2025"), previousMemberId: "S", register: { shareFrom: 1, shareTo: 5 } };
  const other = { id: "O", name: "Other", joinDate: d("01/04/2020"), register: { shareFrom: 5, shareTo: 9 } };
  const clean = { id: "C", name: "Clean", register: { shareFrom: 10, shareTo: 14 } };
  const none = { id: "N", name: "None" };
  const ov = r.overlappingShares([seller, buyer, other, clean, none]);
  eq(ov.map(([a, x]) => `${a.id}-${x.id}`), ["S-O", "B-O"], "transfer not flagged; true overlaps flagged");
  eq(r.overlappingShares([seller, buyer, clean]), [], "no overlaps");

  eq(r.admissionOf({ ...buyer, register: { admissionDate: d("05/10/2025") } }), d("05/10/2025"), "recorded admission");
  eq(r.admissionOf(buyer), d("01/10/2025"), "falls back to join date");
  eq(r.admissionOf(none), null, "unknown admission");
  eq(r.isCurrent(seller, d("31/03/2026")), false, "seller gone by year end");
  eq(r.isCurrent(buyer, d("31/03/2026")), true, "buyer current");
  eq(r.isCurrent(buyer, d("30/09/2025")), false, "buyer not yet a member");
  eq(r.isCurrent(none, d("31/03/2026")), true, "no dates: current");
  eq(r.cessationReason(seller), "Transfer of flat", "transfer inferred");
  eq(r.cessationReason({ ...seller, register: { cessationReason: "Death" } }), "Death", "recorded reason wins");
  eq(r.cessationReason(buyer), "", "current member: no reason");
  eq(r.cessationReason({ id: "X", name: "X", exitDate: 5 }), "", "left, no buyer, nothing recorded");
  // chain of sales A → B → C: all hold the same certificate
  const ca = { id: "A", name: "A", nextMemberId: "B", register: { shareFrom: 20, shareTo: 24 } };
  const cb = { id: "B", name: "B", previousMemberId: "A", nextMemberId: "C", register: { shareFrom: 20, shareTo: 24 } };
  const cc = { id: "C", name: "C", previousMemberId: "B", register: { shareFrom: 20, shareTo: 24 } };
  eq(r.overlappingShares([cc, ca, cb]), [], "chain of sales not flagged");
  const loop1 = { id: "L1", name: "L1", nextMemberId: "L2", register: { shareFrom: 30, shareTo: 30 } };
  const loop2 = { id: "L2", name: "L2", nextMemberId: "L1", register: { shareFrom: 30, shareTo: 30 } };
  const stranger = { id: "Z", name: "Z", register: { shareFrom: 30, shareTo: 31 } };
  eq(r.overlappingShares([loop1, loop2, stranger]).map(([a, x]) => `${a.id}-${x.id}`), ["L1-Z", "L2-Z"], "a loop in bad data ends");
});

test("budget: last year's typed figures are used, before its books", () => {
  const typed = { [encodeURIComponent("income:Member Contribution A/C")]: 90000, [encodeURIComponent("expense:Festival exp")]: 7000, [encodeURIComponent("expense:electric bill")]: 40000 };
  const books = { postings: [{}], income: [], expenditure: [{ key: "exp:Water Bill", account: "exp:Water Bill", amount: 9000 }] };
  const lines = b.lastYearLines(typed, books);
  const actual = { income: [], expenditure: [{ key: "exp:Electric Bill", account: "exp:Electric Bill", label: "Electric Bill", amount: 100 }] };
  const rows = b.budgetRows({ actual, previous: lines });
  assert.deepStrictEqual(rows.map((x) => [x.name, x.lastYear]), [["Member Contribution A/C", 90000], ["Electric Bill", 40000], ["Festival exp", 7000]]);
  assert.deepStrictEqual(b.fromLastYear(rows, 0)["exp:Festival exp"], 7000);
  assert.equal(b.lastYearLines(null, null), null);
  assert.equal(b.lastYearLines({}, books), books);
});

test("budget: spending without a budget is told, a typed 0 is a budget", () => {
  const actual = { income: [], expenditure: [["exp:Building Repair", 120000], ["exp:CCTV", 500]].map(([account, amount]) => ({ key: account, account, label: account.slice(4), amount })) };
  const rows = b.budgetRows({ actual, budget: { lines: { [b.budgetKey("exp:CCTV")]: 0 } } });
  assert.deepStrictEqual(rows.map((x) => [x.name, x.budget, b.outsideBudget(x, true)]), [["Building Repair", null, true], ["CCTV", 0, false]]);
  assert.equal(b.outsideBudget(rows[0], false), false, "no budget made at all");
});
