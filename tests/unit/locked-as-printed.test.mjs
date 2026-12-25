// A year that was audited and locked goes on printing what was signed
// (accounts.ts: printsAsLocked, memberDues.ts: keepsOldDues), whatever is
// worked out in a better way since. All names and amounts are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { accountInfo, accountLedger, chartOfYear } from "../../src/lib/accounts.ts";
import { ageDues } from "../../src/lib/reports.ts";
import { earlierDues } from "../../src/lib/membersContribution.ts";
import { accountsOfYear, statementsOfYear } from "../../src/lib/yearBooks.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const MEMBERS = [{ id: "a", name: "Asha Demo", wing: "A", flatNumber: "1" }];
const entry = (id, more) => ({ id, date: at(5, 6, 2024), type: "credit", transactionType: "income", paymentMethod: "bank", memberId: "", memberName: "", receiptNumber: "", ...more });
const TRANSACTIONS = [
  // Pays the bills first; last year's interest stays owed.
  entry("r1", { incomeType: "Member Contribution A/C", memberId: "a", memberName: "Asha Demo", amount: 800, receiptNumber: "1" }),
  // Pays last year's bill and one of this year.
  entry("e1", { transactionType: "expense", type: "debit", expenseType: "Audit Fee & A/C Fee", amount: 900 }),
];
const year = (locked) => ({
  id: "y",
  year: "2024-2025",
  bankOpeningBalance: 5000,
  cashOpeningBalance: 0,
  demands: { d: { name: "Maintenance", frequency: "monthly", mode: "same", amount: 100, memberAmounts: {}, incomeHead: "Member Contribution A/C", order: 0 } },
  memberDues: { a: { openingDue: 1000, openingInterest: 400 } },
  openingBalances: { p: { account: "payables", amount: 600, head: "exp:Audit Fee & A/C Fee" } },
  ...(locked ? { lock: { lockedAt: 1 }, chartSnapshot: { defaults: 3 } } : {}),
});
const books = (locked) => {
  const y = year(locked);
  const chart = chartOfYear(y, {});
  const members = statementsOfYear(y, MEMBERS, TRANSACTIONS);
  const accounts = accountsOfYear(y, TRANSACTIONS, members, chart, at(1, 9, 2025));
  return { chart, members, accounts, sides: (account) => accountLedger(accounts, account, chart).rows.map((r) => r.others) };
};

describe("a year locked before", () => {
  it("shows last year's dues as received by date alone; an open one leaves the interest that is still owed", () => {
    const of = (locked) => earlierDues(books(locked).members.statements.values(), true);
    assert.deepEqual(of(true), { opening: 1000, received: 800, writtenOff: 0, left: 200 });
    assert.deepEqual(of(false), { opening: 1000, received: 600, writtenOff: 0, left: 400 });
  });
  it("keeps every name beside an entry in its ledgers; an open one has only the other side", () => {
    assert.deepEqual(books(true).sides("payables"), [["Audit Fee & A/C Fee", "Bank balance"]]);
    assert.deepEqual(books(false).sides("payables"), [["Bank balance"]]);
  });
  it("keeps the names its accounts had", () => {
    assert.equal(accountInfo("contra", books(true).chart).name, "Contra (cash ↔ bank transfers)");
    assert.equal(accountInfo("contra", books(false).chart).name, "Transfers between cash and bank (contra)");
  });
});

describe("the ages of the dues of a year locked before", () => {
  const DUES = "Member Contribution A/C";
  const DAY = 86400000;
  let seed = 11;
  const upTo = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const someYear = () => {
    const transactions = Array.from({ length: 2 + upTo(6) }, (_, i) => entry(`t${i}`, { date: at(1 + upTo(28), 1 + upTo(12), 2025), incomeType: DUES, memberId: "a", amount: 50 * (1 + upTo(90)), receiptNumber: String(i) }));
    transactions.forEach((t) => { if (new Date(t.date).getMonth() > 2) t.date = at(new Date(t.date).getDate(), new Date(t.date).getMonth() + 1, 2024); });
    const back = transactions[0];
    if (upTo(2)) transactions.push({ ...back, id: "back", type: "debit", date: Math.min(back.date + 6 * DAY, at(31, 3, 2025)), bounceOf: back.id });
    const openingDue = 50 * (upTo(120) - 20);
    return {
      ...year(true),
      demands: { d: { ...year(true).demands.d, frequency: ["monthly", "quarterly", "yearly"][upTo(3)], amount: 50 * (1 + upTo(30)) } },
      memberDues: { a: { openingDue, openingInterest: openingDue > 0 ? Math.round(openingDue / 7) : null } },
      interest: upTo(3) ? { rate: 21, graceDays: 15, applyTo: ["dues-first", "interest-first"][upTo(2)] } : null,
      transactions,
    };
  };
  /** How the ages were worked out then: by date alone, every debit a bill, every credit off the oldest. */
  const asItWas = (s, asOf) => {
    const start = at(1, 4, 2024);
    const counted = s.rows.filter((r) => r.date <= asOf);
    let credit = counted.reduce((sum, r) => sum + r.credit, Math.max(-s.openingDue, 0));
    const bills = [...(s.openingDue > 0 ? [{ date: start, debit: s.openingDue, before: true }] : []), ...counted.filter((r) => r.debit > 0).sort((a, b) => a.date - b.date)];
    const out = { total: 0, interest: 0, buckets: { broughtForward: 0, upTo1: 0, upTo3: 0, upTo6: 0, over6: 0 }, oldestDate: null };
    bills.forEach((b) => {
      const left = b.debit - Math.min(b.debit, credit);
      credit -= b.debit - left;
      if (!left) return;
      const days = Math.floor(asOf / DAY + 5.5 / 24) - Math.floor(b.date / DAY + 5.5 / 24);
      out.total += left;
      if (b.headId === "interest") out.interest += left;
      out.buckets[b.before ? "broughtForward" : days <= 30 ? "upTo1" : days <= 91 ? "upTo3" : days <= 182 ? "upTo6" : "over6"] += left;
      out.oldestDate ??= b.date;
    });
    return out.total ? out : null;
  };
  it("are as they were printed, whatever was paid or returned", () => {
    let owing = 0;
    for (let i = 0; i < 150; i++) {
      const { transactions, ...y } = someYear();
      const s = statementsOfYear(y, MEMBERS, transactions).statements.get("a");
      assert.equal(s.duesOldestFirst, true);
      for (const asOf of [at(31, 8, 2024), at(31, 3, 2025)]) {
        const then = asItWas(s, asOf);
        const now = ageDues(s, y.year, asOf, { lastYear: new Map() });
        if (then) owing++;
        assert.deepEqual(now && { total: now.total, interest: now.interest, buckets: now.buckets, oldestDate: now.oldestDate }, then, `year ${i}`);
        if (now) assert.deepEqual([now.oldestIs, now.overThreeMonths, now.undated], [undefined, (asOf - then.oldestDate) / DAY >= 92, 0]);
      }
    }
    assert.ok(owing > 100);
  });
});
