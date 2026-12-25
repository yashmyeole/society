// Points an auditor asks about (src/lib/auditPoints.ts): dues of more than a
// year, repairs without the general body, the least for a fund, honorarium.
// All names and amounts are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildAccounts, headKey } from "../../src/lib/accounts.ts";
import { auditPoints } from "../../src/lib/auditPoints.ts";
import { buildYearStatements } from "../../src/lib/memberDues.ts";
import { ageAll } from "../../src/lib/reports.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const MEMBERS = [{ id: "a", name: "Asha Demo", wing: "A", flatNumber: "1" }, { id: "b", name: "Bharat Demo", wing: "A", flatNumber: "2" }];
const MAINT = { id: "d", name: "Maintenance", amount: 500, frequency: "monthly", mode: "same", incomeHead: "Member Contribution", memberAmounts: {} };
const SINKING = { id: "s", name: "Sinking Fund", amount: 90, frequency: "monthly", mode: "same", incomeHead: "Sinking Fund", memberAmounts: {} };
const paid = (expenseType, amount, more = {}) => ({ id: expenseType + amount, date: at(5, 8, 2026), amount, transactionType: "expense", type: "debit", expenseType, paymentMethod: "bank", ...more });

/** The points of 2026-2027, or of the year that begins in `first`. */
const points = ({ first = 2026, demands = [MAINT], memberDues = {}, transactions = [], chart = {}, society, now = at(20, 5, first + 1), members = 20 } = {}) => {
  const yearLabel = `${first}-${first + 1}`;
  const statements = buildYearStatements({ members: MEMBERS, yearLabel, demands, memberDues, transactions, now });
  const accounts = buildAccounts({ yearStart: at(1, 4, first), yearEnd: at(1, 4, first + 1), now, bankOpening: 0, cashOpening: 0, transactions, statements, demands, chart });
  const list = auditPoints({
    ageing: ageAll(Array.from(statements.values()), yearLabel, accounts.asOf),
    accounts, chart, society, members, yearStart: at(1, 4, first), payments: transactions.filter((t) => t.transactionType === "expense"),
  });
  return Object.fromEntries(list.map((c) => [c.id, c]));
};

describe("dues of more than a year", () => {
  it("are those of last year at the end of this one, not this year's", () => {
    const p = points({ memberDues: { a: { openingDue: 700 } } });
    assert.equal(p["old-dues"].title, "One member owes ₹700.00 for more than a year");
    assert.match(p["old-dues"].detail, /^A - 1 Asha Demo ₹700\.00\. The auditor asks what was done/);
  });
  it("aren't said of last year's dues in the middle of the year, nor when they are paid", () => {
    assert.equal(points({ memberDues: { a: { openingDue: 700 } }, now: at(20, 9, 2026) })["old-dues"], undefined);
    const receipt = { id: "r", date: at(5, 5, 2026), amount: 700, transactionType: "income", type: "credit", incomeType: "Member Contribution", memberId: "a", memberName: "Asha Demo", receiptNumber: "1", paymentMethod: "bank" };
    assert.equal(points({ memberDues: { a: { openingDue: 700 } }, transactions: [receipt] })["old-dues"], undefined);
  });
});

describe("repairs", () => {
  const transactions = [paid("Building Repair", 90000), paid("Repair", 15000, { tdsAmount: 500 }), paid("Electric Bill", 70000)];
  it("are named above what the committee may spend for that many members, tax deducted included", () => {
    const { repairs } = points({ transactions });
    assert.equal(repairs.title, "Repairs came to ₹1,05,500.00");
    assert.match(repairs.detail, /With 20 members the committee may spend ₹1,00,000\.00 a year/);
    assert.equal(points({ transactions, members: 26 }).repairs, undefined, "₹2 lakh from 26 members on");
  });
  it("not in a year that ended before the rule", () => assert.equal(points({ transactions, first: 2024 }).repairs, undefined));
});

describe("the least for a fund", () => {
  const facts = { records: { facts: { constructionCost: 1000000 } } };
  const chart = { heads: { [headKey("demand", "Sinking Fund")]: "fund:sf" }, funds: { sf: { name: "Sinking fund" } } };
  it("is worked out from the cost of construction, when that is known and the year is over", () => {
    const p = points({ chart, demands: [SINKING], society: facts });
    // 2 members × 12 × 90 = 2,160 against 0.25% of 10 lakh.
    assert.match(p["least-sinking"].detail, /^₹2,160\.00 was added this year\. The least is 0\.25% of the cost of construction \(₹10,00,000\.00\): ₹2,500\.00/);
    assert.ok(p["least-repair"], "nothing at all went into a repair fund");
    assert.equal(points({ chart, demands: [{ ...SINKING, amount: 105 }], society: facts })["least-sinking"], undefined, "2,520 is enough");
    assert.deepEqual(Object.keys(points({ chart, demands: [SINKING] })), [], "the cost isn't entered");
    assert.equal(points({ chart, demands: [SINKING], society: facts, now: at(1, 2, 2027) })["least-sinking"], undefined, "the year isn't over");
  });
});

describe("honorarium", () => {
  it("booked as an expense is pointed out", () => {
    assert.match(points({ transactions: [paid("Honorarium", 3000)] }).honorarium.detail, /^₹3,000\.00\. The Audit Manual wants it paid out of the surplus/);
    assert.equal(points().honorarium, undefined);
  });
});
