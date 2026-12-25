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

const day = (s) => { const [dd, mm, yy] = s.split("/").map(Number); return new Date(yy, mm - 1, dd).getTime(); };
const works = { id: "v1", name: "Demo Works", pan: "ABCFD1234C", kind: "other", nature: "contractor" };
const bill = (id, date, amount, tdsAmount = 0, more = {}) => ({ id, date: day(date), amount, tdsAmount, transactionType: "expense", vendorId: "v1", ...more });
const challan = (id, date, amount, reason = "") => ({ id, date: day(date), amount, transactionType: "expense", expenseType: "TDS Paid", reason });

test("TDS of March paid in April belongs to March, and next year keeps its own", () => {
  const start = day("01/04/2026");
  const last = [bill("a", "10/03/2026", 107800, 2200)];
  const now = [challan("p", "25/04/2026", 2200), bill("b", "15/07/2026", 117600, 2400)];
  const asOf = day("25/12/2026");
  const march = t.tdsMonths(last, asOf, undefined, { later: now });
  assert.deepStrictEqual(march.map((m) => [m.key, m.paid, m.paidOn, m.status, m.interest]), [["2026-03", 2200, day("25/04/2026"), "on-time", 0]]);

  const owed = t.tdsOwedAtStart({ opening: 2200, yearStart: start, previous: { entries: last, owed: [] } });
  assert.deepStrictEqual(owed, [{ date: day("10/03/2026"), amount: 2200 }]);
  const months = t.tdsMonths(now, asOf, undefined, { owed });
  assert.deepStrictEqual(
    months.map((m) => [m.key, !!m.earlier, m.deducted, m.paid, m.status, m.interest]),
    [["2026-03", true, 2200, 2200, "on-time", 0], ["2026-07", false, 2400, 0, "unpaid", 216]],
  );
  // The payment came before July's TDS: it can't be for it, even with nothing else owed.
  assert.equal(t.tdsMonths(now, asOf)[0].paid, 0);
});

test("TDS owed at the start of a year: as in its balance sheet, dated from last year's entries", () => {
  const start = day("01/04/2026");
  const entries = [bill("a", "10/06/2025", 98000, 2000), challan("p", "05/07/2025", 1500), bill("b", "10/03/2026", 49000, 1000)];
  assert.deepStrictEqual(t.tdsOwedAtStart({ opening: 1500, yearStart: start, previous: { entries, owed: [] } }), [
    { date: day("10/06/2025"), amount: 500 },
    { date: day("10/03/2026"), amount: 1000 },
  ]);
  // More than last year's entries explain: taken as March's.
  assert.deepStrictEqual(t.tdsOwedAtStart({ opening: 700, yearStart: start }), [{ date: day("31/03/2026"), amount: 700 }]);
  assert.deepStrictEqual(t.tdsOwedAtStart({ opening: 0, yearStart: start, previous: { entries, owed: [] } }), [], "paid off, says the balance sheet");
  assert.equal(t.tdsOwedAtStart({ opening: null, yearStart: start, previous: { entries, owed: [] } }).length, 2, "no opening figures at all");
});

test("TDS paid above what was held back is told, not used for later months", () => {
  const entries = [bill("a", "10/05/2025", 98000, 2000), challan("p", "20/07/2025", 2090), bill("b", "10/08/2025", 98000, 2000)];
  assert.equal(t.tdsPaidOver(entries), 90);
  assert.deepStrictEqual(t.tdsMonths(entries, day("01/09/2025")).map((m) => m.paid), [2000, 0]);
  assert.equal(t.tdsPaidOver([challan("p", "20/04/2025", 500)], [{ date: day("10/03/2025"), amount: 500 }]), 0);
});

test("TDS is not overdue on its last day", () => {
  const entries = [bill("a", "10/05/2025", 98000, 2000)];
  const on = (when) => t.tdsMonths(entries, when)[0];
  assert.equal(on(day("07/06/2025") + 15 * 3600e3).overdue, false);
  assert.equal(on(day("07/06/2025") + 15 * 3600e3).interest, 0);
  assert.equal(on(day("08/06/2025")).overdue, true);
  assert.equal(on(day("08/06/2025")).interest, 60);
});

test("TDS limits go by the year of the payment", () => {
  const pro = { id: "v1", name: "Demo Auditors", pan: "ABCFD1234C", kind: "other", nature: "professional" };
  const rent = { ...pro, nature: "rent-building" };
  const fy24 = day("01/04/2024"), fy25 = day("01/04/2025"), fy18 = day("01/04/2018");
  assert.equal(t.adviseTds(pro, 40000, day("10/09/2024"), [], fy24).amount, 4000);
  assert.equal(t.adviseTds(pro, 40000, day("10/09/2025"), [], fy25).applies, false);
  const months = Array.from({ length: 12 }, (_, i) => ({ ...bill(`r${i}`, "05/04/2024", 25000), date: new Date(2024, 3 + i, 5).getTime() }));
  assert.equal(t.vendorYear([rent], months, fy24)[0].expected, 30000, "3,00,000 a year was over 2,40,000");
  assert.equal(t.vendorYear([rent], months.map((m) => ({ ...m, date: new Date(new Date(m.date).setFullYear(new Date(m.date).getFullYear() + 1)).getTime() })), fy25)[0].expected, 0);
  const old = t.adviseTds(pro, 20000, day("10/09/2018"), [], fy18);
  assert.match(old.reason, /auditor/);
  assert.equal(t.vendorYear([pro], [bill("a", "10/09/2018", 90000)], fy18)[0].expected, 0, "nothing claimed for years with other rates");
});

test("GST shown apart in the bill carries no TDS and doesn't count towards the limits", () => {
  const fy = day("01/04/2025");
  assert.deepStrictEqual(t.workOutTds(works, { bill: 118000, gst: 18000 }, day("10/05/2025"), [], fy), { tds: 2000, paid: 116000 });
  assert.deepStrictEqual(t.workOutTds(works, { bill: 31860, gst: 4860 }, day("10/05/2025"), [], fy), { tds: 0, paid: 31860 });
  const year = t.vendorYear([works], [bill("a", "10/05/2025", 116000, 2000, { gstAmount: 18000 })], fy)[0];
  assert.deepStrictEqual([year.gross, year.expected], [118000, 2000]);
  const series = t.adviseTdsSeries(works, [{ key: "m", date: day("10/05/2025"), bill: 118000, gst: 18000 }], [], fy);
  assert.equal(series.m.tds, 2000);
});

test("bill, TDS and amount paid add up; rent paid twice in a month counts together", () => {
  const fy = day("01/04/2026");
  assert.deepStrictEqual(t.workOutTds(works, { bill: 120000 }, day("10/05/2026"), [], fy), { tds: 2400, paid: 117600 });
  assert.deepStrictEqual(t.workOutTds({ ...works, nature: "none" }, { bill: 40000 }, day("10/05/2026"), [], fy), { tds: 0, paid: 40000 });
  const rent = { ...works, nature: "rent-building" };
  assert.equal(t.adviseTds(rent, 30000, day("20/05/2026"), [bill("a", "05/05/2026", 30000)], fy).amount, 6000);
});

test("names of the forms and payment codes follow the Act of the year", () => {
  assert.deepStrictEqual(t.tdsPapers(day("01/04/2025")), { challan: "ITNS 281", statement: "Form 26Q", certificate: "Form 16A" });
  assert.deepStrictEqual(t.tdsPapers(day("01/04/2026")), { challan: "ITNS 281N", statement: "Form 140", certificate: "Form 131" });
  const code = (nature, kind = "other", y = "01/04/2026") => t.tdsRule(nature, kind, true, day(y)).code;
  assert.deepStrictEqual(
    [code("contractor", "individual"), code("contractor"), code("technical"), code("professional"), code("rent-building"), code("rent-plant")],
    ["1023", "1024", "1026", "1027", "1009", "1008"],
  );
  assert.equal(code("contractor", "other", "01/04/2025"), undefined);
});

test("the year's TDS list has quarter, bill, date paid and challan", () => {
  const entries = [
    bill("a", "10/05/2025", 116000, 2000, { gstAmount: 18000, tdsSection: "194C" }),
    challan("p", "05/06/2025", 2000, "Challan 00123"),
    bill("b", "10/03/2026", 98000, 2000, { vendorId: "gone", payee: "Demo Mason" }),
  ];
  const list = t.tdsList([works], entries, day("01/04/2025"));
  assert.deepStrictEqual(
    list.map((r) => [r.quarter, r.name, r.pan, r.section, r.bill, r.value, r.tds, r.paidOn, r.challan]),
    [
      ["Apr–Jun", "Demo Works", "ABCFD1234C", "194C", 118000, 100000, 2000, day("05/06/2025"), "Challan 00123"],
      ["Jan–Mar", "Demo Mason", "", "", 100000, 100000, 2000, null, ""],
    ],
  );
  assert.equal(t.tdsList([works], entries, day("01/04/2025"), { later: [challan("q", "20/04/2026", 2000, "Challan 9")] })[1].challan, "Challan 9");
});

test("payees without a vendor whose payments pass the limit over the year", () => {
  const pay = (i, expenseType, amount, payee) => ({ id: `x${i}`, date: new Date(2025, 3 + i, 5).getTime(), amount, transactionType: "expense", expenseType, payee });
  const entries = Array.from({ length: 12 }, (_, i) => [pay(i, "Security Guard Salary", 25000), pay(i, "Repair & Maintenance", 9000, "Demo Fixers"), pay(i, "Electric Bill", 20000)]).flat();
  assert.deepStrictEqual(t.payeesWithoutVendor(entries).map((p) => [p.name, p.total]), [["Security Guard Salary", 300000], ["Demo Fixers", 108000]]);
});

test("a year's months begin with what its opening balance sheet, or the years before, still owe", () => {
  // ₹600 every month, paid on the 6th of the next one; November 2026's isn't paid. The app began on 01/04/2025 with ₹600 owed.
  const month = (first, i) => new Date(first, 3 + i, 5);
  const entriesOf = (first, unpaid = null) =>
    Array.from({ length: 12 }, (_, i) => month(first, i)).filter((d) => d.getTime() <= day("25/12/2026")).flatMap((d, i) => [
      { id: `b${first}${i}`, date: d.getTime(), amount: 29400, tdsAmount: 600, transactionType: "expense" },
      ...(unpaid !== null && i - 1 === unpaid ? [] : [{ id: `p${first}${i}`, date: d.getTime() + 86400000, amount: 600, transactionType: "expense", expenseType: "TDS Paid" }]),
    ]);
  const first = { year: { year: "2025-2026", openingBalances: { o: { account: "tdsPayable", amount: 600 } } }, entries: entriesOf(2025) };
  const second = { year: { year: "2026-2027" }, entries: entriesOf(2026, 7) };
  const now = day("25/12/2026");
  const unpaid = (list) => list.filter((m) => m.paid + 0.004 < m.deducted).map((m) => m.key);
  for (const years of [[first, second], [second, first]]) {
    assert.deepStrictEqual(unpaid(t.tdsOfYear("2026-2027", years, now)), ["2026-11", "2026-12"]);
    assert.deepStrictEqual(unpaid(t.tdsOfYear("2025-2026", years, now)), [], "March's tax was paid in April");
    assert.deepStrictEqual(t.tdsOfYear("2025-2026", years, now)[0], { ...t.tdsOfYear("2025-2026", years, now)[0], key: "2025-03", earlier: true, paid: 600, status: "on-time" });
  }
  // A third year goes back through the second to the first.
  const third = { year: { year: "2027-2028" }, entries: [] };
  assert.deepStrictEqual(t.tdsAround("2027-2028", [third, second, first]).owed.map((o) => o.amount), [600, 600]);
  // Without the year before, only its own opening figures count; a year that isn't there has no months.
  assert.deepStrictEqual(t.tdsAround("2026-2027", [second]), { owed: [], later: [] });
  assert.deepStrictEqual(t.tdsOfYear("2024-2025", [first, second], now), []);
});
