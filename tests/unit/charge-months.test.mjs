// Charges that change during the year: raised, lowered, started or stopped
// from a month on. Months already billed keep what they were charged, in the
// ledger, the bills, the interest and the accounts. Names and amounts are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { chargePeriods, chargesToCopy, earlierAmounts, firstMonthChanged, firstUnbilled, monthsToChange, savedMeanwhile, whenCharged } from "../../src/lib/charges.ts";
import { buildAccounts } from "../../src/lib/accounts.ts";
import { INTEREST_HEAD_ID, buildYearStatements, demandHeadRecord, hasAnyDemand, monthKey, normaliseDemands } from "../../src/lib/memberDues.ts";
import { buildDemandRegister, buildMonthBills, monthlyChargeByMember, yearMonths } from "../../src/lib/reports.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const YEAR = "2026-2027";
const NOW = at(25, 12, 2026);
const DUES = "Member Contribution A/C";
const asha = { id: "a", name: "Asha Demo", wing: "A", flatNumber: "1" };
const bharat = { id: "b", name: "Bharat Demo", wing: "A", flatNumber: "2" };
const head = (more = {}) => ({ id: "m", name: "Maintenance", frequency: "monthly", mode: "same", amount: 800, memberAmounts: {}, dueDate: null, incomeHead: DUES, order: 0, ...more });
const amounts = (amount, memberAmounts = {}, mode = "same") => ({ mode, amount, memberAmounts });
const year = (demands, more = {}) => buildYearStatements({ members: [asha, bharat], yearLabel: YEAR, demands, transactions: [], now: NOW, ...more });
const charged = (st) => st.rows.filter((r) => r.kind === "demand" && r.headId !== INTEREST_HEAD_ID).map((r) => r.debit);
const months = yearMonths(YEAR).map(monthKey);
const RAISED = head({ amount: 1000, earlier: { "2026-11": amounts(800) } });

describe("a charge raised from December", () => {
  it("leaves the months before as they were billed", () => {
    const st = year([RAISED]).get("a");
    assert.deepEqual(charged(st), [...Array(8).fill(800), ...Array(4).fill(1000)]);
    assert.equal(st.demandTotal, 10400);
    assert.deepEqual(st.rows.map((r) => r.key).slice(0, 2), ["demand-m-0", "demand-m-1"]);
    assert.equal(st.charges[0].amount, 1000, "what is charged now");
  });
  it("is followed by the bills, the register and the accounts", () => {
    const statements = year([RAISED]);
    const bill = buildMonthBills({ statements, orderedMembers: [asha, bharat], billDate: at(1, 12, 2026), yearLabel: YEAR, demands: [RAISED], interest: { rate: 0, graceDays: 15 }, now: NOW })[0];
    assert.deepEqual([bill.current, bill.previousBalance], [1000, 6400]);
    assert.deepEqual(buildDemandRegister([...statements.values()], YEAR, NOW).rows.map((r) => r.total).slice(6, 9), [1600, 1600, 2000]);
    const accounts = buildAccounts({ yearStart: at(1, 4, 2026), yearEnd: at(1, 4, 2027), now: NOW, transactions: [], statements, demands: [RAISED] });
    assert.equal(accounts.totalIncome, 2 * (6400 + 1000));
    assert.deepEqual(monthlyChargeByMember([...statements.values()]).map((m) => m.monthly), [1000, 1000]);
  });
  it("earns interest only on what was due", () => {
    const interest = { rate: 12, graceDays: 15, fromDate: null, applyTo: "dues-first", resolution: "" };
    const until = (demands) => year(demands, { interest, now: at(30, 11, 2026) }).get("a").interestTotal;
    assert.equal(until([RAISED]), until([head()]));
  });
  it("comes back from the database as it was saved", () => {
    const saved = JSON.parse(JSON.stringify({ demands: { m: demandHeadRecord(RAISED) } }));
    delete saved.demands.m.memberAmounts; // the database keeps no empty lists
    delete saved.demands.m.earlier["2026-11"].memberAmounts;
    assert.deepEqual(normaliseDemands(saved)[0], RAISED);
    assert.deepEqual(Object.keys(demandHeadRecord(head())), ["name", "frequency", "mode", "amount", "memberAmounts", "dueDate", "incomeHead", "order"]);
  });
  it("goes into the next year with its last amount", () => {
    assert.deepEqual(chargesToCopy([RAISED]), [head({ amount: 1000 })]);
  });
});

it("one flat's amount can change alone, and goes with the flat", () => {
  const own = head({ memberAmounts: { a: 1200 }, earlier: { "2026-09": amounts(800, { a: 900 }) } });
  const seller = { ...asha, exitDate: at(1, 12, 2026), nextMemberId: "c" };
  const buyer = { id: "c", name: "Charu Demo", wing: "A", flatNumber: "1", joinDate: at(1, 12, 2026), previousMemberId: "a" };
  const statements = buildYearStatements({ members: [seller, bharat, buyer], yearLabel: YEAR, demands: [own], transactions: [], now: NOW });
  assert.deepEqual(charged(statements.get("a")), [900, 900, 900, 900, 900, 900, 1200, 1200]);
  assert.deepEqual(charged(statements.get("c")), [1200, 1200, 1200, 1200]);
  assert.deepEqual(charged(statements.get("b")), Array(12).fill(800));
});

describe("a charge that starts or stops during the year", () => {
  it("is charged only for its months", () => {
    const parking = head({ id: "p", name: "Parking", amount: 300, firstMonth: "2026-10" });
    assert.deepEqual(year([parking]).get("a").rows.map((r) => r.date), months.slice(6).map((m) => at(1, Number(m.slice(5)), Number(m.slice(0, 4)))));
    assert.deepEqual(charged(year([head({ lastMonth: "2026-09" })]).get("a")), Array(6).fill(800));
    assert.deepEqual(chargesToCopy([head({ lastMonth: "2026-09" }), parking]), [head({ id: "p", name: "Parking", amount: 300 })]);
  });
  it("has a part bill in the quarter it starts in", () => {
    const st = year([head({ frequency: "quarterly", amount: 3000, firstMonth: "2026-05" })]).get("a");
    assert.deepEqual(charged(st), [2000, 3000, 3000, 3000]);
    assert.equal(st.rows[0].date, at(1, 5, 2026));
  });
  it("adds up the months of a bill the amount changed in", () => {
    const st = year([head({ frequency: "yearly", amount: 14400, earlier: { "2026-09": amounts(12000) } })]).get("a");
    assert.deepEqual(charged(st), [13200]);
    assert.deepEqual(st.rows[0].monthParts.map((p) => p.amount), [...Array(6).fill(1000), ...Array(6).fill(1200)]);
  });
  it("counts as a charge though nothing is charged any more", () => {
    assert.equal(hasAnyDemand([head({ amount: 0, earlier: { "2026-09": amounts(500) } })]), true);
  });
  it("two charges that take turns aren't added up for the monthly limit", () => {
    const [m] = monthlyChargeByMember([year([head({ amount: 5000, lastMonth: "2026-09" }), head({ id: "n", amount: 6000, firstMonth: "2026-10" })]).get("a")]);
    assert.equal(m.monthly, 6000);
  });
});

it("isn't saved a second time when somebody else has added it since the page was opened", () => {
  const theirs = [head({ id: "x" }), head({ id: "w", name: "Water" })];
  assert.equal(savedMeanwhile(theirs, [], [head({ id: "new", name: "maintenance " })]).id, "new");
  assert.equal(savedMeanwhile(theirs, [], [head({ id: "new", name: "Parking" })]), undefined);
  assert.equal(savedMeanwhile(theirs, [head({ id: "x" })], [head({ id: "x", name: "Water" })]).id, "x", "a new name");
  // One that was there before is saved as ever, also under a name that two have by now.
  assert.equal(savedMeanwhile([...theirs, head({ id: "y" })], [head({ id: "x" })], [head({ id: "x", amount: 900 })]), undefined);
  // The same charge copied from last year on both.
  assert.equal(savedMeanwhile(theirs, [], theirs), undefined);
});

describe("the form", () => {
  it("keeps the earlier amounts up to the month before", () => {
    assert.deepEqual(earlierAmounts(head(), amounts(1000), "2026-12"), { "2026-11": amounts(800) });
    assert.equal(earlierAmounts(head(), amounts(1000), ""), undefined, "from the beginning");
    const twice = earlierAmounts(RAISED, amounts(1100), "2027-02");
    assert.deepEqual(twice, { "2026-11": amounts(800), "2027-01": amounts(1000) });
    assert.deepEqual(earlierAmounts(RAISED, amounts(1100), "2026-08"), { "2026-07": amounts(800) }, "the raise in between is replaced");
  });
  it("corrects the last change: its amount, its month, or away with it", () => {
    assert.deepEqual(earlierAmounts(RAISED, amounts(1050), "2026-12"), { "2026-11": amounts(800) });
    assert.deepEqual(earlierAmounts(RAISED, amounts(1000), "2027-02"), { "2027-01": amounts(800) });
    assert.deepEqual(earlierAmounts(RAISED, amounts(1000), "2026-10"), { "2026-09": amounts(800) });
    assert.equal(earlierAmounts(RAISED, amounts(800), "2026-12"), undefined, "as before again");
  });
  it("changes only the edited flats in the months that were changed later", () => {
    const charu = { id: "c", name: "Charu Demo", wing: "A", flatNumber: "3" };
    // 700; 780 from December and 860 from March; Bharat 600 from January, Charu nothing from February.
    const saved = head({
      amount: 860,
      memberAmounts: { b: 600, c: 0 },
      earlier: { "2026-11": amounts(700), "2026-12": amounts(780), "2027-01": amounts(780, { b: 600 }), "2027-02": amounts(780, { b: 600, c: 0 }) },
    });
    const of = (next, from) => {
      const st = buildYearStatements({ members: [asha, bharat, charu], yearLabel: YEAR, demands: [{ ...saved, ...next, earlier: earlierAmounts(saved, next, from) }], transactions: [], now: NOW });
      return ["a", "b", "c"].map((id) => charged(st.get(id)));
    };
    const was = of(amounts(860, { b: 600, c: 0 }), "2027-03");
    const [a, b, c] = of(amounts(860, { b: 550, c: 0 }), "2026-05");
    assert.deepEqual([a, c], [was[0], was[2]], "nobody else's");
    assert.deepEqual(b, [700, ...Array(11).fill(550)]);
    assert.deepEqual(of(amounts(860, { b: 550, c: 0 }), ""), [was[0], Array(12).fill(550), was[2]], "from the beginning");
    assert.deepEqual(of(amounts(860, { c: 0 }), "2026-05"), [was[0], was[0], was[2]], "the common amount again");
    const common = of(amounts(900, { b: 600, c: 0 }), "2026-05");
    assert.deepEqual(common, [[700, ...Array(11).fill(900)], [700, ...Array(8).fill(900), 600, 600, 600], [700, ...Array(9).fill(900)]], "an own amount stays");
  });
  it("takes the new amounts for all when the way of charging is changed", () => {
    const own = amounts(0, { a: 500 }, "per-member");
    assert.deepEqual(earlierAmounts(RAISED, own, "2026-08"), { "2026-07": amounts(800) });
    // Every flat its own from December, the same for all before.
    const saved = head({ ...amounts(0, { a: 500, b: 400 }, "per-member"), earlier: { "2026-11": amounts(800) } });
    assert.deepEqual(earlierAmounts(saved, amounts(0, { a: 450, b: 400 }, "per-member"), "2026-10"), { "2026-09": amounts(800), "2026-11": amounts(800, { a: 450 }) });
    assert.deepEqual(earlierAmounts(saved, amounts(0, { a: 500 }, "per-member"), ""), { "2026-11": amounts(800, { b: 0 }) });
  });
  it("offers the months a bill can start with, the first unbilled one first", () => {
    assert.deepEqual(monthsToChange(months, head()).length, 11);
    assert.deepEqual(monthsToChange(months, head({ frequency: "quarterly" })), ["2026-07", "2026-10", "2027-01"]);
    assert.deepEqual(monthsToChange(months, head({ frequency: "yearly" })), []);
    assert.equal(firstUnbilled(monthsToChange(months, head()), ["2026-10", "2026-11"]), "2026-12");
    assert.equal(firstUnbilled(monthsToChange(months, head({ frequency: "quarterly" })), ["2026-04", "2026-05"]), "2026-07");
    assert.equal(firstUnbilled(months, []), "");
  });
  it("knows the first month that changes", () => {
    assert.equal(firstMonthChanged(head(), RAISED, months), "2026-12");
    assert.equal(firstMonthChanged(RAISED, RAISED, months), "");
    assert.equal(firstMonthChanged(head(), head({ lastMonth: "2026-09" }), months), "2026-10");
    assert.equal(firstMonthChanged(head(), head({ frequency: "quarterly" }), months), "2026-04");
  });
  it("says what is charged from when", () => {
    assert.deepEqual(chargePeriods(RAISED, months).map((p) => [p.from, p.to, p.amount]), [["2026-04", "2026-11", 800], ["2026-12", "2027-03", 1000]]);
    assert.deepEqual(chargePeriods(head({ firstMonth: "2026-10" }), months).map((p) => [p.from, p.to]), [["2026-10", "2027-03"]]);
    assert.equal(whenCharged(1000, year([RAISED]).get("a").charges[0]), " (₹800.00 till Nov 2026)");
    assert.equal(whenCharged(800, head()), "");
  });
});
