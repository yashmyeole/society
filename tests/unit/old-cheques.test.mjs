// A cheque of last year that the bank returns this year (returnedCheque.ts):
// what it had cleared is owed again, by the member or as the one amount for
// all of them; a fee nobody was billed only comes off its own head. Bank,
// member and final accounts agree. Names and amounts are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildDuesControl } from "../../src/lib/reports.ts";
import { chartOfYear } from "../../src/lib/accounts.ts";
import { membersContribution } from "../../src/lib/membersContribution.ts";
import { chequesCleared, owedAgainText, returnEntries } from "../../src/lib/returnedCheque.ts";
import { accountsOfYear, statementsOfYear } from "../../src/lib/yearBooks.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const NOW = at(1, 7, 2026);
const DUES = "Member Contribution A/C";
const OLD = "Previous Year Member Dues";
const MEMBERS = [
  { id: "a", name: "Asha Demo", wing: "A", flatNumber: "1" },
  { id: "b", name: "Bharat Demo", wing: "A", flatNumber: "2" },
];
const CHART = { custom: { d: { name: "Member dues", side: "asset", group: "Members' dues" } } };
const charge = (name, amount, more = {}) => ({ name, frequency: "one-time", mode: "per-member", amount: 0, memberAmounts: { a: amount }, dueDate: at(1, 6, 2024), incomeHead: name, order: 1, ...more });
const MAINT = { m: { name: "Maintenance", frequency: "monthly", mode: "same", amount: 200, memberAmounts: {}, incomeHead: DUES, order: 0 } };
const paid = (id, yearId, amount, incomeType, more = {}) => ({
  id, yearId, amount, incomeType, date: yearId === "last" ? at(28, 3, 2025) : at(5, 4, 2025), memberId: "a", memberName: "Asha Demo", receiptNumber: "90",
  transactionType: "income", type: "credit", paymentMethod: "cheque", chequeNumber: "771", ...more,
});
const books = (year, transactions) => {
  const { statements, demands } = statementsOfYear(year, MEMBERS, transactions);
  const accounts = accountsOfYear(year, transactions, { statements, demands }, chartOfYear(year, CHART), NOW);
  const closing = (id) => Math.round((accounts.balances.get(id)?.closing || 0) * 100) / 100 || 0;
  assert.equal(accounts.totalAssets, accounts.totalLiabilities);
  assert.equal(accounts.members.unlinked, 0);
  assert.equal(accounts.members.booksNet, accounts.members.statementsNet, "the ledgers are the members' line");
  assert.equal(membersContribution(accounts, statements).charged, demands.length ? 4800 : 0);
  assert.equal(buildDuesControl({ statements: [...statements.values()], members: MEMBERS, transactions, demands, asOf: NOW }).difference, 0);
  return { accounts, closing, due: statements.get("a").closingDue, other: statements.get("a").otherEntries, rows: statements.get("a").rows };
};
/** The cheque `receipt` of last year's books returned in this year's, beside this year without it. */
function returned({ receipt, last = {}, year = {}, entries = [], tell = true }) {
  const lastYear = { id: "last", year: "2024-2025", demands: { ...last.demands }, memberDues: {}, bankOpeningBalance: 0, ...last };
  const clearedOf = chequesCleared([{ year: lastYear, entries: [receipt] }], { members: MEMBERS, chart: CHART, legacyOpening: {}, now: NOW });
  let n = 0;
  const made = returnEntries({ receipts: [receipt], ...(tell ? { clearedOf } : {}), date: at(3, 4, 2025), charges: 0, owner: { societyId: "s", yearId: "now", userId: "u" }, now: 1, newId: () => `back${++n}` });
  const back = Object.entries(made).map(([id, t]) => ({ ...t, id }));
  const thisYear = { id: "now", year: "2025-2026", demands: MAINT, memberDues: {}, bankOpeningBalance: 30000, ...year };
  const before = books(thisYear, entries);
  const after = books(thisYear, [...back, ...entries]);
  assert.equal(after.closing("bank") - before.closing("bank"), -receipt.amount);
  return { before, after, back, text: owedAgainText([clearedOf(receipt)], (x) => String(x)) };
}

describe("last year's cheque that comes back had cleared", () => {
  it("dues of the year before, entered as such: the member owes them again, though nothing was owed at the opening", () => {
    const receipt = paid("r", "last", 1400, OLD);
    for (const memberDues of [{ a: { openingDue: 1400 } }, {}]) {
      for (const tell of [true, false]) {
        const { before, after, text } = returned({ receipt, last: { memberDues }, tell });
        assert.equal(after.due, before.due + 1400);
        assert.equal(after.accounts.surplus, before.accounts.surplus);
        assert.equal(text, "1400 is due again from the member.");
      }
    }
  });
  it("and is paid by the next receipt under that head", () => {
    const again = paid("n", "now", 1400, OLD, { receiptNumber: "3" });
    const { after } = returned({ receipt: paid("r", "last", 1400, OLD), entries: [again] });
    assert.equal(after.due, 2400);
    assert.equal(after.accounts.totalIncome, 4800);
  });
  it("dues kept in one amount: they go back to it, also when all of it had come in", () => {
    const openingBalances = { o: { account: "custom:d", amount: 9000 } };
    for (const [left, tell] of [[2300, true], [2300, false], [0, true], [0, false]]) {
      const { before, after, back, text } = returned({
        receipt: paid("r", "last", 6700, OLD, { memberId: "", memberName: "" }), tell,
        last: { openingBalances }, year: { openingBalances: left ? { o: { account: "custom:d", amount: left } } : {} },
      });
      assert.equal(after.closing("custom:d"), left + 6700);
      assert.equal(after.due, before.due);
      assert.equal(after.accounts.surplus, before.accounts.surplus);
      assert.equal(after.accounts.income.some((l) => l.amount < 0), false);
      if (tell) assert.equal(back[0].duesOf, "custom:d");
      assert.equal(text, "It goes back to “Member dues”, which the balance sheet has as one amount.");
    }
    // Paid again: against it, not this year's income.
    const { after } = returned({ receipt: paid("r", "last", 6700, OLD, { memberId: "", memberName: "" }), last: { openingBalances }, entries: [paid("n", "now", 6700, OLD, { memberId: "", memberName: "" })] });
    assert.equal(after.closing("custom:d"), 0);
    assert.equal(after.accounts.totalIncome, 4800);
  });
  it("a billed Transfer Fee: only what was billed is owed again, the rest comes off the fund", () => {
    const receipt = paid("r", "last", 7000, "Transfer Fee");
    const { before, after, text } = returned({ receipt, last: { demands: { f: charge("Transfer Fee", 600) } } });
    assert.equal(after.due, before.due + 600);
    assert.equal(after.other[0].amount, 6400);
    assert.equal(after.closing("reserve:Transfer Fee"), 6400);
    assert.equal(text, "600 is due again from the member.");
  });
  it("a charge under its own head that is billed only last year", () => {
    const { before, after } = returned({ receipt: paid("r", "last", 1100, "Parking"), last: { demands: { p: charge("Parking", 1100) } } });
    assert.equal(after.due, before.due + 1100);
    assert.equal(after.accounts.surplus, before.accounts.surplus);
    const repaid = returned({ receipt: paid("r", "last", 1100, "Parking"), last: { demands: { p: charge("Parking", 1100) } }, entries: [paid("n", "now", 1100, "Parking")] });
    assert.equal(repaid.after.due, before.due);
    assert.equal(repaid.after.accounts.totalIncome, 4800);
  });
  it("a fee nobody was billed: no dues, and it doesn't say so", () => {
    const { before, after, text } = returned({ receipt: paid("r", "last", 7000, "Transfer Fee") });
    assert.equal(after.due, before.due);
    assert.equal(after.closing("reserve:Transfer Fee"), 7000);
    assert.equal(text, "");
  });
  it("not this year's fee, nor this year's receipt with the same number and amount", () => {
    const fee = { ...MAINT, f: charge("Transfer Fee", 500, { dueDate: at(1, 4, 2025) }) };
    const statement = (list) => statementsOfYear({ id: "now", year: "2025-2026", demands: fee, memberDues: {} }, MEMBERS, list).statements.get("a").closingDue;
    const now = paid("n", "now", 500, "Transfer Fee", { date: at(2, 4, 2025) });
    const back = { ...paid("x", "now", 7000, "Transfer Fee"), type: "debit", bounceOf: "r", duesAgain: 0 };
    assert.equal(statement([now, back]), statement([now]));
    const interest = { rate: 12, graceDays: 0, applyTo: "dues-first" };
    const y = { id: "now", year: "2025-2026", demands: MAINT, memberDues: {}, interest };
    const list = [paid("n", "now", 1400, DUES, { date: at(2, 4, 2025) }), { ...paid("x", "now", 1400, DUES, { date: at(9, 9, 2025) }), type: "debit", bounceOf: "r" }];
    const rows = statementsOfYear(y, MEMBERS, list).statements.get("a").rows;
    assert.equal(rows.some((r) => r.headId === "interest" && r.date < at(9, 9, 2025)), false, "the receipt of April counts till then");
  });
});
