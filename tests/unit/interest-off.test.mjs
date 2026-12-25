// Interest the committee lets off for one member: a line of its own in the
// ledger, off the interest alone, and less interest income in the accounts.
// Names and amounts are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { accountInfo, buildAccounts } from "../../src/lib/accounts.ts";
import { INTEREST_HEAD_ID, buildYearStatements } from "../../src/lib/memberDues.ts";
import { contributionLines, membersContribution } from "../../src/lib/membersContribution.ts";
import { ageDues } from "../../src/lib/reports.ts";
import { INTEREST_GIVEN_UP, interestOffLines, mostInterestOff } from "../../src/lib/writeOffs.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const YEAR = "2025-2026";
const NOW = at(1, 7, 2026);
const asha = { id: "a", name: "Asha Demo", wing: "A", flatNumber: "1" };
const MAINT = [{ id: "m", name: "Maintenance", frequency: "monthly", mode: "same", amount: 1000, memberAmounts: {}, dueDate: null, incomeHead: "Member Contribution A/C", order: 0 }];
const INCOME = "inc:Interest on arrears";
const year = ({ writeOffs, opening = {}, applyTo = "dues-first", transactions = [], rate = 12 } = {}) =>
  buildYearStatements({
    members: [asha], yearLabel: YEAR, demands: MAINT, transactions, now: NOW,
    memberDues: { a: { ...opening, writeOffs } },
    interest: { rate, graceDays: 15, fromDate: null, applyTo, resolution: "" },
  });
const off = (date, lines) => ({ w: { date, lines, meetingDate: date, resolution: "7 of 12/01/2026", certificate: "", interestOnly: true } });
const books = (statements, transactions = []) => buildAccounts({ yearStart: at(1, 4, 2025), yearEnd: at(1, 4, 2026), now: NOW, transactions, statements, demands: MAINT });

describe("interest let off", () => {
  const before = year().get("a");
  const day = at(31, 12, 2025);
  const most = mostInterestOff(before, day);

  it("comes off the interest and leaves the bills owed", () => {
    const charged = before.rows.filter((r) => r.headId === INTEREST_HEAD_ID && r.date <= day).reduce((s, r) => s + r.debit, 0);
    assert.equal(most, charged);
    for (const applyTo of ["dues-first", "interest-first"]) {
      const st = year({ applyTo, writeOffs: off(day, [{ account: INCOME, amount: most }]) }).get("a");
      assert.equal(st.closingDue, before.closingDue - most);
      assert.equal(st.interestTotal, before.interestTotal, "the bills go on earning interest as they did");
      assert.equal(st.closingInterestDue, before.interestTotal - most);
      const row = st.rows.find((r) => r.kind === "write-off");
      assert.equal(row.particulars, "Interest taken off (resolution 7 of 12/01/2026)");
      assert.equal(ageDues(st, YEAR, at(31, 3, 2026)).total, st.closingDue);
    }
  });

  it("is less interest income in the accounts, and the working still adds up", () => {
    const statements = year({ writeOffs: off(day, [{ account: INCOME, amount: 100 }]) });
    const accounts = books(statements);
    assert.equal(accounts.income.find((l) => l.key === INCOME).amount, before.interestTotal - 100);
    assert.equal(accounts.members.unlinked, 0);
    assert.equal(accounts.totalAssets, accounts.totalLiabilities);
    const { figures, charged } = membersContribution(accounts, statements);
    assert.equal(charged, accounts.totalIncome);
    assert.ok(Math.abs(contributionLines(figures, "first", "last").reduce((s, l) => s + l.amount, 0) - charged) < 0.005);
  });

  it("of an earlier year is an expense of this one", () => {
    const opening = { openingDue: 5000, openingInterest: 5000 };
    const st = year({ opening }).get("a");
    const most = mostInterestOff(st, at(31, 3, 2026));
    const lines = interestOffLines(most, st, INCOME);
    assert.deepEqual(lines, [{ account: INCOME, amount: st.interestTotal }, { account: INTEREST_GIVEN_UP, amount: 5000 }]);
    assert.equal(accountInfo(INTEREST_GIVEN_UP).type, "expense");
    const after = year({ opening, writeOffs: off(at(31, 3, 2026), lines) });
    assert.equal(after.get("a").closingInterestDue, 0);
    assert.equal(after.get("a").closingDue, 12000);
    const accounts = books(after);
    assert.equal(accounts.expenditure.find((l) => l.key === INTEREST_GIVEN_UP).amount, 5000);
    assert.equal(accounts.totalAssets, accounts.totalLiabilities);
  });

  it("can't be more than what is still unpaid", () => {
    const paid = { id: "t1", date: at(20, 3, 2026), amount: 14000, memberId: "a", transactionType: "income", type: "credit", incomeType: "Member Contribution A/C", paymentMethod: "cash" };
    assert.ok(mostInterestOff(year({ transactions: [paid] }).get("a"), day) < 5, "only what March added after it was paid");
  });
});

describe("interest let off, when less of it is charged afterwards", () => {
  const day = at(20, 12, 2025);
  const most = mostInterestOff(year().get("a"), day);
  const writeOffs = off(day, [{ account: INCOME, amount: most }]);
  const chargedBy = (st) => st.rows.filter((r) => r.headId === INTEREST_HEAD_ID && r.date <= day).reduce((s, r) => s + r.debit, 0);
  const cases = {
    "a receipt that was forgotten": (more) => year({ ...more, transactions: [{ id: "t", date: at(3, 4, 2025), amount: 11000, memberId: "a", transactionType: "income", type: "credit", incomeType: "Member Contribution A/C", paymentMethod: "cash" }] }),
    "a lower rate": (more) => year({ ...more, rate: 6 }),
  };
  Object.entries(cases).forEach(([name, made]) =>
    it(`is what is charged by that day: ${name}`, () => {
      const without = made({}).get("a");
      const statements = made({ writeOffs });
      const st = statements.get("a");
      const row = st.rows.find((r) => r.kind === "write-off");
      assert.ok(chargedBy(without) < most);
      assert.equal(row.credit, chargedBy(without));
      assert.equal(row.enteredOff, most);
      assert.match(row.particulars, /of the ₹.* entered: no more interest is charged by then/);
      assert.equal(st.closingDue, without.closingDue - row.credit, "never more in advance than was paid");
      const transactions = name.startsWith("a receipt") ? [{ id: "t", date: at(3, 4, 2025), amount: 11000, memberId: "a", transactionType: "income", type: "credit", incomeType: "Member Contribution A/C", paymentMethod: "cash" }] : [];
      const accounts = books(statements, transactions);
      assert.ok((accounts.income.find((l) => l.key === INCOME)?.amount || 0) >= 0);
      assert.equal(accounts.totalAssets, accounts.totalLiabilities);
      assert.equal(accounts.members.unlinked, 0);
    }),
  );

  it("comes off this year's income only as far as it is this year's", () => {
    const opening = { openingDue: 2000, openingInterest: 2000 };
    const lines = [{ account: INCOME, amount: 5000 }, { account: INTEREST_GIVEN_UP, amount: 1000 }];
    const st = year({ opening, writeOffs: off(day, lines) }).get("a");
    const row = st.rows.find((r) => r.kind === "write-off");
    assert.deepEqual(row.writeOff.lines, [{ account: INCOME, amount: chargedBy(st) }, { account: INTEREST_GIVEN_UP, amount: 2000 }]);
    assert.equal(row.credit, chargedBy(st) + 2000);
  });
});
