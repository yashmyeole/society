// What members still owe, settled in one way for the ledger, the balance
// sheet, Pending dues and the next year (duesKinds.ts): which charge, how
// much of it is interest, and how old it is. Every name and amount is made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CHART_DEFAULTS } from "../../src/lib/accounts.ts";
import { INTEREST_HEAD_ID, buildYearStatements, isExpenseToMember, keepsOldDues, membersCarriedForward } from "../../src/lib/memberDues.ts";
import { earlierDues } from "../../src/lib/membersContribution.ts";
import { ageDues, duesByHead, yearAsOf } from "../../src/lib/reports.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const YEAR = "2021-2022";
const NEXT = "2022-2023";
const NOW = at(1, 7, 2022);
const asha = { id: "a", name: "Asha Demo", wing: "A", flatNumber: "1" };
const bharat = { id: "b", name: "Bharat Demo", wing: "A", flatNumber: "2" };
const GENERAL = "Member Contribution A/C";
const head = (id, name, frequency, amount, more = {}) => ({
  id, name, frequency, mode: "same", amount, memberAmounts: {}, dueDate: null, incomeHead: GENERAL, order: 0, ...more,
});
const MONTHLY = [head("m", "Maintenance", "monthly", 1000)];
const DEED = head("d", "Conveyance Deed Contribution", "one-time", 10000, { dueDate: at(1, 6, 2021), incomeHead: "Conveyance Deed", order: 1 });
const interest = (applyTo = "dues-first", rate = 12) => ({ rate, graceDays: 15, fromDate: null, applyTo, resolution: "" });
let serial = 0;
const paid = (memberId, date, amount, more = {}) => ({
  id: `t${++serial}`, date, amount, memberId, transactionType: "income", type: "credit", incomeType: GENERAL, paymentMethod: "cheque", receiptNumber: `R${serial}`, ...more,
});
const returned = (t, date) => ({ ...t, id: `${t.id}-back`, date, type: "debit", bounceOf: t.id, reason: "Cheque returned unpaid" });
const build = (more = {}) => buildYearStatements({ members: [asha, bharat], yearLabel: YEAR, demands: MONTHLY, transactions: [], now: NOW, ...more });
const kinds = (statements, demands = MONTHLY) => Object.fromEntries(duesByHead(statements, demands, true).map((h) => [h.name, h.amount]));
const asOf = yearAsOf(YEAR, NOW);
const chargedInterest = (st) => st.rows.reduce((s, r) => (r.headId === INTEREST_HEAD_ID ? s + r.debit : s), 0);
const round2 = (n) => Math.round(n * 100) / 100;

describe("bills and interest", () => {
  const late = () => [paid("a", at(20, 12, 2021), 9000)];

  it("are settled in the order the society has set", () => {
    for (const order of ["dues-first", "interest-first"]) {
      const st = build({ transactions: late(), interest: interest(order) }).get("a");
      const by = kinds([st]);
      assert.equal(by["Interest on arrears"] || 0, st.closingInterestDue, order);
      assert.equal(ageDues(st, YEAR, asOf).interest, st.closingInterestDue, order);
      assert.equal(round2(by.Maintenance + st.closingInterestDue), st.closingDue, order);
    }
    const bills = build({ transactions: late(), interest: interest() }).get("a");
    assert.equal(kinds([bills]).Maintenance, 3000);
    assert.equal(bills.closingInterestDue, chargedInterest(bills), "the 9,000 went to bills only");
  });

  it("go into the next year as the ledger has them", () => {
    const { dues } = membersCarriedForward([asha, bharat], NEXT, build({ transactions: late(), interest: interest() }), MONTHLY);
    assert.deepEqual(dues.a.openingParts.map((p) => p.name), ["Maintenance", "Interest on arrears"]);
    assert.equal(dues.a.openingParts[1].amount, dues.a.openingInterest);
  });
});

describe("interest brought forward", () => {
  it("earns no interest when the list says it by its kind", () => {
    const list = { openingDue: 12000, openingParts: [{ name: "Maintenance", amount: 10000 }, { name: "Interest on dues", amount: 2000 }] };
    const none = [head("m", "Maintenance", "monthly", 0)];
    const year = (record) => build({ demands: none, memberDues: { a: record }, interest: interest() }).get("a");
    assert.equal(chargedInterest(year(list)), 1200);
    assert.equal(chargedInterest(year({ ...list, openingInterest: 2000 })), 1200);
    assert.equal(year(list).openingInterest, 2000);
  });

  it("stays interest after a year with no rate", () => {
    const none = [head("m", "Maintenance", "monthly", 0)];
    const st = build({ demands: none, memberDues: { a: { openingDue: 13200, openingInterest: 3200 } }, interest: interest("dues-first", 0) });
    const { dues, interest: carried } = membersCarriedForward([asha, bharat], NEXT, st, none);
    assert.equal(dues.a.openingInterest, 3200);
    assert.equal(carried, 3200);
    const part = build({ demands: none, transactions: [paid("a", at(5, 5, 2021), 11000)], memberDues: { a: { openingDue: 13200, openingInterest: 3200 } } });
    assert.equal(membersCarriedForward([asha], NEXT, part, none).dues.a.openingInterest, 2200, "the bills are paid first");
  });

  it("is what the ledger says when the kinds saved with it say another amount", () => {
    const record = { openingDue: 3993, openingInterest: 293, openingParts: [{ name: "Maintenance", amount: 3861 }, { name: "Interest on arrears", amount: 132 }] };
    const st = build({ memberDues: { a: record } }).get("a");
    assert.deepEqual(st.openingParts, [{ name: "Maintenance", amount: 3700 }, { name: "Interest on arrears", amount: 293 }]);
  });
});

describe("a returned cheque", () => {
  it("leaves the dues as old as they were", () => {
    const cheque = paid("a", at(10, 12, 2021), 8000);
    const back = returned(cheque, at(15, 12, 2021));
    for (const pair of [[cheque, back], [cheque, { ...back, receiptNumber: "" }]]) {
      const day = at(31, 12, 2021);
      const before = ageDues(build({ now: day }).get("a"), YEAR, day);
      const after = ageDues(build({ now: day, transactions: pair }).get("a"), YEAR, day);
      assert.deepEqual([after.buckets, after.oldestDate, after.overThreeMonths, after.total], [before.buckets, at(1, 4, 2021), true, 9000]);
    }
  });

  it("and an advance given back don't look like bills", () => {
    const refund = { id: "x", date: at(1, 3, 2022), amount: 500, transactionType: "expense", expenseType: "Advance Return", memberId: "a" };
    const st = build({ transactions: [paid("a", at(5, 4, 2021), 11500), refund] }).get("a");
    assert.equal(ageDues(st, YEAR, asOf).oldestDate, at(1, 3, 2022), "March's bill: 1,000 of it is left");
    assert.deepEqual(kinds([st]), { Maintenance: 1000 });
    const more = build({ demands: [], transactions: [{ ...refund, amount: 700 }] }).get("a");
    assert.equal(ageDues(more, YEAR, asOf).total, 700, "more given back than was paid ahead");
  });
});

describe("a receipt under a charge's own income head", () => {
  const both = [...MONTHLY, DEED];
  it("settles that charge, whenever it is paid", () => {
    for (const date of [at(5, 4, 2021), at(5, 1, 2022)]) {
      const st = build({ demands: both, transactions: [paid("a", date, 10000, { incomeType: "Conveyance Deed" })] }).get("a");
      assert.deepEqual(kinds([st], both), { Maintenance: 12000 });
      assert.equal(ageDues(st, YEAR, asOf).oldestDate, at(1, 4, 2021));
    }
  });
  it("settles the oldest dues with what is left over, and other receipts go oldest first", () => {
    const more = build({ demands: both, transactions: [paid("a", at(5, 1, 2022), 11500, { incomeType: "Conveyance Deed" })] }).get("a");
    assert.deepEqual(kinds([more], both), { Maintenance: 10500 });
    const other = build({ demands: both, transactions: [paid("a", at(5, 1, 2022), 5000)] }).get("a");
    assert.deepEqual(kinds([other], both), { Maintenance: 9000, "Conveyance Deed Contribution": 8000 });
  });
  it("is taken back with its cheque", () => {
    const cheque = paid("a", at(5, 1, 2022), 10000, { incomeType: "Conveyance Deed" });
    const st = build({ demands: both, transactions: [cheque, returned(cheque, at(9, 1, 2022))] }).get("a");
    assert.deepEqual(kinds([st], both), { Maintenance: 12000, "Conveyance Deed Contribution": 10000 });
  });
});

describe("a year locked before this rule", () => {
  it("keeps the kinds it was printed with", () => {
    const demands = [...MONTHLY, DEED];
    const transactions = [paid("a", at(5, 4, 2021), 10000, { incomeType: "Conveyance Deed" })];
    const st = build({ demands, transactions, asLocked: true });
    assert.deepEqual(kinds([st.get("a")], demands), { Maintenance: 9000, "Conveyance Deed Contribution": 3000 });
    const { dues } = membersCarriedForward([asha], NEXT, st, demands);
    assert.deepEqual(dues.a.openingParts, [{ name: "Maintenance", amount: 12000 }], "the next year starts with the right ones");
  });
  it("keeps its lines for a flat whose seller paid something, or got something back, after the sale", () => {
    const members = [{ ...asha, exitDate: at(1, 10, 2021), nextMemberId: "n" }, { id: "n", name: "Charu Demo", wing: "A", flatNumber: "1", joinDate: at(1, 10, 2021), previousMemberId: "a", transferBalance: "carry" }];
    const transactions = [paid("a", at(5, 10, 2021), 500)];
    assert.deepEqual(kinds([...build({ members, transactions, asLocked: true }).values()]), { "Taken over with a flat": 6000, Maintenance: 6000 });
    assert.deepEqual(kinds([...build({ members, transactions }).values()]), { Maintenance: 12000 });
    const refund = { id: "x", date: at(5, 10, 2021), amount: 500, transactionType: "expense", expenseType: "Advance Return", memberId: "a" };
    assert.deepEqual(kinds([...build({ members, transactions: [refund], asLocked: true }).values()]), { Maintenance: 12500 });
  });
});

describe("bringing forward again", () => {
  const sold = { ...asha, exitDate: at(1, 10, 2021), nextMemberId: "n" };
  const buyer = { id: "n", name: "Charu Demo", wing: "A", flatNumber: "1", joinDate: at(1, 10, 2021), previousMemberId: "a", transferBalance: "settle" };
  it("clears what a former member no longer owes", () => {
    const members = [sold, buyer];
    const st = (transactions) => buildYearStatements({ members, yearLabel: YEAR, demands: MONTHLY, transactions, now: NOW });
    const first = membersCarriedForward(members, NEXT, st([]), MONTHLY);
    assert.ok(first.dues.a.openingDue > 0);
    const paidUp = st([paid("a", at(28, 9, 2021), first.dues.a.openingDue)]);
    const again = membersCarriedForward(members, NEXT, paidUp, MONTHLY);
    assert.deepEqual(again.dues.a, { openingDue: 0, openingInterest: null });
    assert.equal(again.count, 1, "not one of the members it tells of");
  });
});

describe("an advance given back, with only a name", () => {
  const second = { ...asha, id: "a2", flatNumber: "9" };
  const refund = { id: "x", date: at(1, 3, 2022), amount: 300, transactionType: "expense", expenseType: "Advance Return", reason: "Asha Demo" };
  const owes = (members, t) => Array.from(buildYearStatements({ members, yearLabel: YEAR, demands: [], transactions: [t], now: NOW }).values(), (s) => s.closingDue);
  it("belongs to the only flat of that name, and to none of several", () => {
    assert.deepEqual(owes([asha, bharat], refund), [300, 0]);
    assert.deepEqual(owes([asha, second], refund), [0, 0]);
    assert.deepEqual(owes([asha, second], { ...refund, memberId: "a2" }), [0, 300]);
    assert.deepEqual(owes([{ ...asha, exitDate: at(1, 4, 2019) }, second], refund), [0, 300], "who left before the year isn't meant");
    assert.equal(isExpenseToMember(refund, asha, [asha, second]), false);
    assert.equal(isExpenseToMember(refund, asha), true);
  });
});

/** The same pseudo-random numbers in every run. */
const numbers = (seed) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

describe("the ledger, the balance sheet, Pending dues and the next year", () => {
  it("say the same of every member, whatever was paid, returned, refunded or written off", () => {
    const demands = [...MONTHLY, head("s", "Sinking Fund", "quarterly", 450.5, { order: 2 }), DEED];
    const seller = { ...asha, exitDate: at(10, 11, 2021), nextMemberId: "n" };
    for (let run = 1; run <= 120; run++) {
      const random = numbers(run);
      const some = (most) => round2(random() * most);
      const day = () => at(1 + Math.floor(random() * 28), 4 + Math.floor(random() * 12), 2021);
      const carry = run % 2 ? "carry" : "settle";
      const members = [seller, { id: "n", name: "Charu Demo", wing: "A", flatNumber: "1", joinDate: at(10, 11, 2021), previousMemberId: "a", transferBalance: carry }, bharat];
      const transactions = [];
      members.forEach((m) => {
        for (let i = 0; i < random() * 5; i++) {
          const when = m === seller ? Math.min(day(), at(9, 11, 2021)) : m === bharat ? day() : Math.max(day(), at(11, 11, 2021));
          const t = paid(m.id, when, some(5000), random() < 0.3 ? { incomeType: "Conveyance Deed" } : {});
          transactions.push(t);
          if (random() < 0.3) transactions.push(returned(t, Math.min(when + 5 * 86400000, m === seller ? at(9, 11, 2021) : at(31, 3, 2022))));
        }
      });
      if (random() < 0.4) transactions.push({ id: `x${run}`, date: day(), amount: some(900), transactionType: "expense", expenseType: "Advance Return", memberId: "b" });
      const owed = some(6000);
      const memberDues = {
        a: { openingDue: owed, openingInterest: round2(owed * 0.2), openingParts: [{ name: "Lift", amount: round2(owed - round2(owed * 0.2)) }, { name: "Interest on arrears", amount: round2(owed * 0.2) }] },
        b: { openingDue: some(3000) - 800, ...(random() < 0.5 ? { writeOffs: { w: { date: day(), lines: [{ account: "exp:x", amount: some(700) }], meetingDate: 1, certificate: "1" } } } : {}) },
      };
      const statements = buildYearStatements({
        members, yearLabel: YEAR, demands, memberDues, transactions, interest: interest(run % 3 ? "dues-first" : "interest-first", run % 5 ? 12 : 0), now: NOW,
      });
      const next = membersCarriedForward(members, NEXT, statements, demands);
      const all = Array.from(statements.values());
      const byKind = kinds(all, demands);
      const near = (x, y, what) => assert.ok(Math.abs(x - y) < 0.02, `run ${run}, ${what}: ${x} / ${y}`);
      near(Object.values(byKind).reduce((s, n) => s + n, 0), all.reduce((s, st) => s + Math.max(st.closingDue, 0), 0), "total");
      near(byKind["Interest on arrears"] || 0, all.reduce((s, st) => s + st.closingInterestDue, 0), "interest");
      const carried = {};
      all.forEach((st) => {
        const { id } = st.member;
        const aged = ageDues(st, YEAR, asOf);
        near(aged?.total || 0, Math.max(st.closingDue, 0), `${id} aged`);
        near(aged?.interest || 0, st.closingInterestDue, `${id} interest by age`);
        near(next.dues[id]?.openingInterest || 0, st.closingInterestDue, `${id} interest brought forward`);
        (next.dues[id]?.openingParts || []).forEach((p) => (carried[p.name] = round2((carried[p.name] || 0) + p.amount)));
        near(statements.get(id).closingInterestDue <= Math.max(st.closingDue, 0) + 0.01 ? 0 : 1, 0, `${id} interest within dues`);
      });
      const unnamed = byKind["Earlier years"] || 0;
      Object.entries(byKind).forEach(([name, amount]) => name !== "Earlier years" && !unnamed && near(carried[name] || 0, amount, `${name} brought forward`));
      const own = earlierDues(statements.values(), true);
      near(own.opening - own.received - own.writtenOff, own.left, "last year's dues");
    }
  });
});

describe("a locked year keeps the rules it was locked with", () => {
  it("by the version of the setup stored with it", () => {
    assert.equal(keepsOldDues({ chartSnapshot: { defaults: 3 } }), false, "not locked");
    assert.equal(keepsOldDues({ lock: { lockedAt: 1 } }), true, "locked before the setup was stored");
    assert.equal(keepsOldDues({ lock: { lockedAt: 1 }, chartSnapshot: { defaults: 3 } }), true);
    assert.equal(keepsOldDues({ lock: { lockedAt: 1 }, chartSnapshot: { defaults: CHART_DEFAULTS } }), false);
  });
});
