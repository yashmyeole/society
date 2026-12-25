// What a bill asks for and how old the dues are: one-time charges on the
// first bill after them, bill numbers that stay, the date in the terms, and
// "older than 3 months" meaning only the part that is. Names and amounts are
// made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatDate } from "../../src/lib/dateFormat.ts";
import { formatMoney } from "../../src/lib/format.ts";
import { INTEREST_HEAD_ID, buildYearStatements, interestRateCap, membersCarriedForward } from "../../src/lib/memberDues.ts";
import { changedSinceLastYear, forwardUpdates } from "../../src/lib/openingDues.ts";
import { ageAll, billMessage, buildChecks, buildMonthBills, interestTerms, issuedSnapshot, owedByKind, unpaidSince } from "../../src/lib/reports.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const LAST = "2025-2026";
const YEAR = "2026-2027";
const NOW = at(25, 12, 2026);
const DUES = "Member Contribution A/C";
const members = [["a", "Asha Demo"], ["b", "Bharat Demo"], ["c", "Charu Demo"]].map(([id, name], i) => ({ id, name, wing: "A", flatNumber: String(i + 1) }));
const head = (id, name, frequency, amount, more = {}) => ({ id, name, frequency, mode: "same", amount, memberAmounts: {}, dueDate: null, incomeHead: DUES, order: 0, ...more });
const MAINT = head("m", "Maintenance", "monthly", 1000);
const INTEREST = { rate: 12, graceDays: 15, fromDate: null, applyTo: "dues-first", resolution: "" };
const OFF = { ...INTEREST, rate: 0 };
let n = 0;
const paid = (memberId, date, amount, more = {}) => ({ id: `t${++n}`, date, amount, memberId, transactionType: "income", type: "credit", incomeType: DUES, paymentMethod: "bank", ...more });
const year = (demands, more = {}) => buildYearStatements({ members, yearLabel: YEAR, demands, transactions: [], now: NOW, ...more });
const billsOf = (demands, date, more = {}, options = {}) =>
  buildMonthBills({ statements: year(demands, more), orderedMembers: members, billDate: date, yearLabel: YEAR, demands, interest: more.interest || OFF, now: NOW, ...options });

describe("a one-time charge raised during a month", () => {
  const demands = [MAINT, head("p", "Painting", "one-time", 500, { dueDate: at(10, 8, 2026) })];
  it("is by name on the first bill after it, with its own last day", () => {
    const [aug, sep, oct] = [8, 9, 10].map((m) => billsOf(demands, at(1, m, 2026))[0]);
    assert.deepEqual([aug.current, aug.totalPayable], [1000, 5000], "not before it was charged");
    assert.deepEqual(sep.charges[0], { particulars: "Painting", amount: 500, raisedOn: at(10, 8, 2026), payBy: at(25, 8, 2026) });
    assert.deepEqual([sep.previousBalance, sep.totalPayable, sep.dueDate], [5000, 6500, at(16, 9, 2026)]);
    assert.deepEqual([oct.previousBalance, oct.totalPayable], [6500, 7500]);
    assert.match(billMessage(sep, { name: "Demo Society" }, formatMoney, formatDate), /Painting \(of 10\/08\/2026\): /);
  });
  it("stays on the bill it was issued on before", () => {
    const totals = { a: 5500, b: 5500, c: 5500 };
    const issued = { "2026-08": { issuedAt: 1, issuedBy: "", totals, count: 3, total: 17100, dueDate: 0 } };
    assert.equal(billsOf(demands, at(1, 8, 2026), {}, { issued })[0].totalPayable, 5500);
    const sep = billsOf(demands, at(1, 9, 2026), {}, { issued })[0];
    assert.deepEqual([sep.current, sep.previousBalance, sep.totalPayable], [1000, 5500, 6500]);
    assert.equal(billsOf(demands, at(1, 8, 2026), {}, { asLocked: true })[0].totalPayable, 5500, "a year locked before");
  });
});

describe("the number of a bill", () => {
  it("stays when another flat gets a bill after all", () => {
    const some = [head("m", "Maintenance", "monthly", 0, { mode: "per-member", memberAmounts: { b: 1000, c: 1000 } })];
    const date = at(1, 5, 2026);
    const first = billsOf(some, date);
    assert.deepEqual(first.map((b) => [b.memberId, b.serial]), [["b", 1], ["c", 2]]);
    const kept = issuedSnapshot(first, null, "");
    assert.deepEqual(kept.numbers, { b: 1, c: 2 });
    const { numbers: _n, ...older } = kept;
    void _n;
    for (const then of [kept, older]) {
      const again = billsOf([MAINT], date, {}, { issued: { "2026-05": then } });
      assert.deepEqual(again.map((b) => [b.memberId, b.serial]), [["a", 3], ["b", 1], ["c", 2]]);
      assert.equal(new Set(again.map((b) => b.billNo)).size, 3);
    }
  });
});

describe("the words on a bill", () => {
  it("name the date when a quarter's bill can be paid later", () => {
    const quarterly = [head("m", "Maintenance", "quarterly", 3000)];
    const bill = billsOf(quarterly, at(1, 4, 2026), { interest: INTEREST })[0];
    assert.match(interestTerms(INTEREST, formatDate, bill), new RegExp(`not paid by ${formatDate(bill.dueDate)}`));
    assert.match(interestTerms(INTEREST, formatDate, billsOf([MAINT], at(1, 4, 2026), { interest: INTEREST })[0]), /within 15 days of the bill date/);
  });
  it("don't speak of an advance when there is none", () => {
    const bill = billsOf([MAINT], at(1, 4, 2026))[0];
    const say = (totalPayable) => billMessage({ ...bill, totalPayable }, { name: "Demo Society" }, formatMoney, formatDate);
    assert.match(say(0), /Nothing to pay\. Thank you\./);
    assert.match(say(-200), /advance of ₹200\.00/);
  });
});

it("the most interest allowed goes by the day the year ends", () => {
  assert.deepEqual([interestRateCap("2024-2025"), interestRateCap(LAST), interestRateCap(YEAR), interestRateCap()], [21, 21, 12, 12]);
});

describe("how old the dues are", () => {
  const age = (statements, day = NOW, last = null) => ageAll([...statements.values()], YEAR, day, last);
  const checks = (ageing) =>
    buildChecks({
      yearLabel: YEAR, society: {}, interest: OFF, statements: [], ageing, duesControl: { unallocated: [], difference: 0 }, receiptCheck: { duplicates: [], gapCount: 0, gaps: [], withoutNumber: [], series: null },
      lowestCash: { balance: 0, date: null }, openingMismatch: null, formatMoney, formatDate,
    }).find((c) => c.id === "defaulters");

  it("a yearly bill paid month by month isn't behind", () => {
    const demands = [head("y", "Maintenance", "yearly", 12000)];
    const monthly = Array.from({ length: 9 }, (_, i) => paid("a", at(5, 4 + i, 2026), 1000));
    const [b] = age(year(demands, { transactions: monthly }));
    assert.equal(b.statement.member.id, "b", "Asha isn't in the list");
    assert.deepEqual([b.total, b.later, b.older], [9000, 3000, 6000], "nine months have begun, six are older than 3 months");
  });

  it("only the older part is called older", () => {
    const list = age(year([MAINT], { transactions: [paid("a", at(5, 12, 2026), 9000), paid("b", at(5, 12, 2026), 4000), paid("c", at(5, 12, 2026), 9000)] }));
    assert.deepEqual(list.map((a) => [a.total, a.older, a.overThreeMonths]), [[5000, 2000, true]]);
    const check = checks(list);
    assert.equal(check.tone, "warning");
    assert.match(check.detail, /₹2,000\.00 is older than 3 months; this member owes ₹5,000\.00 in all/);
  });

  const lastYear = buildYearStatements({ members, yearLabel: LAST, demands: [MAINT], transactions: [paid("a", at(5, 3, 2026), 10000), paid("b", at(5, 3, 2026), 12000), paid("c", at(5, 3, 2026), 12000)], now: NOW });
  const { dues } = membersCarriedForward(members, YEAR, lastYear, [MAINT]);
  const may = at(10, 5, 2026);

  it("last year's dues have the dates of last year's books", () => {
    const transactions = [paid("a", at(4, 5, 2026), 500)];
    const list = age(year([MAINT], { memberDues: dues, transactions, now: may }), may, lastYear);
    const a = list.find((x) => x.statement.member.id === "a");
    assert.equal(a.total, 3500);
    assert.deepEqual([a.oldestDate, a.oldestIs, a.undated, a.buckets.broughtForward], [at(1, 2, 2026), undefined, 0, 0], "February's bill: 500 of it is left");
    assert.equal(a.older, 500);
    assert.equal(unpaidSince(a, formatDate), "Unpaid since 01/02/2026");
  });

  it("without last year's books it is said that the date isn't known", () => {
    const list = age(year([], { memberDues: dues, now: may }), may);
    assert.deepEqual([list[0].undated, list[0].overThreeMonths, unpaidSince(list[0], formatDate)], [2000, false, "From last year, date not known"]);
    assert.equal(checks(list).tone, "warning", "no green tick");
    assert.equal(age(year([], { memberDues: dues, now: may }), may, buildYearStatements({ members, yearLabel: LAST, demands: [], transactions: [], now: NOW }))[0].undated, 2000, "last year closed with another amount");
    assert.equal(age(year([], { memberDues: dues }))[0].older, 2000, "by December it is older whatever its date");
  });

  it("a letter says what each amount is for and since when", () => {
    const [a] = age(year([MAINT], { memberDues: dues, now: may }), may, lastYear);
    assert.deepEqual(owedByKind(a, [MAINT]), [{ key: "m", name: "Maintenance", amount: 4000, since: at(1, 2, 2026) }]);
    const [b] = age(year([], { memberDues: dues, now: may }), may);
    assert.deepEqual(owedByKind(b, [MAINT])[0].since, null);
  });

  it("members are named whose last year was changed after it was brought forward", () => {
    const last = { statements: lastYear, demands: [MAINT] };
    assert.deepEqual(changedSinceLastYear(members, YEAR, last, year([], { memberDues: dues })), []);
    const [c, ...more] = changedSinceLastYear(members, YEAR, last, year([], { memberDues: { ...dues, a: { openingDue: 1500 } } }));
    assert.deepEqual([c.member.id, c.closing, c.opening, more.length], ["a", 2000, 1500, 0]);
    assert.deepEqual(forwardUpdates("y", { a: c.dues }, { replaced: [{ itemIds: ["o1"] }], back: [] }, null), {
      "financialYears/y/memberDues/a/openingDue": 2000,
      "financialYears/y/memberDues/a/openingInterest": null,
      "financialYears/y/memberDues/a/openingParts": [{ name: "Maintenance", amount: 2000 }],
      "financialYears/y/openingBalances/o1": null,
    });
  });

  it("dues that came with a flat keep the seller's dates", () => {
    const [asha, ...others] = members;
    const seller = { ...asha, exitDate: at(1, 11, 2026), nextMemberId: "d" };
    const buyer = { id: "d", name: "Deepa Demo", wing: "A", flatNumber: "1", joinDate: at(1, 11, 2026), previousMemberId: "a", transferBalance: "carry" };
    const st = buildYearStatements({ members: [seller, ...others, buyer], yearLabel: YEAR, demands: [MAINT], transactions: [], now: NOW });
    const d = age(st).find((x) => x.statement.member.id === "d");
    assert.deepEqual([d.oldestDate, d.total, d.older], [at(1, 4, 2026), 9000, 6000]);
  });
});

it("a returned cheque without a receipt number doesn't stop the interest", () => {
  const cheque = paid("a", at(10, 6, 2026), 3000);
  const back = { ...cheque, id: "back", type: "debit", date: at(20, 10, 2026), bounceOf: cheque.id };
  const interestOf = (transactions, more) => year([MAINT], { transactions, interest: INTEREST, ...more }).get("a").rows.reduce((s, r) => (r.headId === INTEREST_HEAD_ID ? s + r.debit : s), 0);
  assert.equal(interestOf([cheque, back]), interestOf([]));
  assert.ok(interestOf([cheque, back], { asLocked: true }) < interestOf([]), "a year locked before keeps its figures");
});
