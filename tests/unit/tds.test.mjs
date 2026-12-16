import { test } from "node:test";
import assert from "node:assert";
import * as t from "../../src/lib/tds.ts";

test("TDS: rates, limits, due dates and interest", () => {
  const d = (s) => { const [dd, mm, yy] = s.split("/").map(Number); return new Date(yy, mm - 1, dd).getTime(); };
  const eq = (x, e, m) => { assert.deepStrictEqual(x, e, m); }; const ok = (c, m) => { assert.ok(c, m); };
  const fy25 = d("01/04/2025"), fy26 = d("01/04/2026");
  eq(t.tdsRule("contractor", "individual", true, fy25).rate, 1, "194C individual 1%");
  eq(t.tdsRule("contractor", "other", true, fy25).rate, 2, "194C others 2%");
  eq(t.tdsRule("contractor", "other", false, fy25).rate, 20, "no PAN 20%");
  eq(t.tdsRule("professional", "other", true, fy25).rate, 10, "194J 10%");
  eq(t.tdsRule("professional", "other", true, fy25).yearly, 50000, "194J limit 50k");
  eq(t.tdsRule("technical", "other", true, fy25).rate, 2, "technical 2%");
  eq(t.tdsRule("rent-building", "other", true, fy25).monthly, 50000, "rent 50k a month");
  eq(t.tdsRule("contractor", "other", true, fy25).section, "194C", "old act label");
  ok(t.tdsRule("contractor", "other", true, fy26).section.startsWith("s.393"), "new act label");
  eq(t.tdsRule("none", "other", true, fy25), null, "no tds");
  eq(t.kindFromPan("ABCPK1234D"), "individual", "P = person");
  eq(t.kindFromPan("ABCHK1234D"), "individual", "H = HUF");
  eq(t.kindFromPan("ABCFK1234D"), "other", "F = firm");
  eq(t.kindFromPan("bad"), null, "invalid PAN");
  const v = { id: "v1", name: "Bhoir Works", pan: "ABCPB1234C", kind: "individual", nature: "contractor" };
  const e = (id, date, amount, tds = 0, vendorId = "v1") => ({ id, date: d(date), amount, transactionType: "expense", vendorId, tdsAmount: tds });
  // first bill 20k: no TDS
  let a = t.adviseTds(v, 20000, d("10/05/2025"), [], fy25);
  eq(a.applies, false, "20k no tds");
  // single bill over 30k: 1%
  a = t.adviseTds(v, 40000, d("10/05/2025"), [e("x", "01/05/2025", 20000)], fy25);
  eq(a.applies, true, "40k single bill"); eq(a.amount, 400, "1% of 40k (total 60k < 1L)");
  // crossing 1L aggregate: whole year's 1% less deducted
  a = t.adviseTds(v, 45000, d("10/06/2025"), [e("x", "01/05/2025", 20000), e("y", "10/05/2025", 39600, 400)], fy25);
  // total gross = 20000 + 40000 + 45000 = 105000 -> 1050 - 400 = 650
  eq(a.applies, true, "aggregate crossed"); eq(a.amount, 650, "catch-up TDS");
  // other vendors and later dates ignored
  a = t.adviseTds(v, 10000, d("10/05/2025"), [e("z", "01/05/2025", 95000, 0, "v2"), e("w", "20/05/2025", 95000)], fy25);
  eq(a.applies, false, "other vendor / later entries ignored");
  // professional: 50k per year
  const pro = { id: "p1", name: "CA", pan: "ABCFC1234C", kind: "other", nature: "professional" };
  eq(t.adviseTds(pro, 40000, d("10/05/2025"), [], fy25).applies, false, "audit fee 40k no TDS");
  eq(t.adviseTds(pro, 60000, d("10/05/2025"), [], fy25).amount, 6000, "audit fee 60k 10%");
  // rent monthly
  const rent = { id: "r1", name: "Owner", pan: "ABCPO1234C", kind: "individual", nature: "rent-building" };
  eq(t.adviseTds(rent, 50000, d("10/05/2025"), [], fy25).applies, false, "rent 50k exactly ok");
  eq(t.adviseTds(rent, 50001, d("10/05/2025"), [], fy25).amount, 5000, "rent over 50k 10%");
  // due dates
  eq(t.tdsDueDate(d("15/05/2025")), d("07/06/2025"), "7th next month");
  eq(t.tdsDueDate(d("10/03/2026")), d("30/04/2026"), "March -> 30 April");
  eq(t.tdsDueDate(d("20/12/2025")), d("07/01/2026"), "December -> 7 January");
  eq(t.monthsOrPart(d("20/05/2025"), d("08/06/2025")), 2, "calendar months");
  eq(t.monthsOrPart(d("10/05/2025"), d("30/05/2025")), 1, "same month");
  // month table
  const entries = [
    e("a", "10/04/2025", 99000, 1000),
    e("b", "15/05/2025", 49500, 500),
    { id: "p1", date: d("05/05/2025"), amount: 1000, transactionType: "expense", expenseType: "TDS Paid" },
    { id: "p2", date: d("20/06/2025"), amount: 500, transactionType: "expense", expenseType: "TDS Paid" },
  ];
  const m = t.tdsMonths(entries, d("16/12/2026"));
  eq(m.map((x) => [x.key, x.deducted, x.paid, x.status, x.interest]), [["2025-04", 1000, 1000, "on-time", 0], ["2025-05", 500, 500, "late", 15]], "months");
  // unpaid
  const m2 = t.tdsMonths([e("a", "10/04/2025", 99000, 1000)], d("10/06/2025"));
  eq(m2[0].status, "unpaid", "unpaid"); eq(m2[0].interest, 45, "1000 x 1.5% x 3 months (Apr, May, Jun)");
  eq(t.returnDueDates(fy25).map((q) => q.due), [d("31/07/2025"), d("31/10/2025"), d("31/01/2026"), d("31/05/2026")], "26Q due dates");
  const vy = t.vendorYear([v], [e("x", "01/05/2025", 20000), e("y", "10/05/2025", 39600, 400), e("z", "10/06/2025", 44350, 650)], fy25);
  eq([vy[0].gross, vy[0].deducted, vy[0].expected], [105000, 1050, 1050], "vendor year");
});
