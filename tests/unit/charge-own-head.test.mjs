// A charge received under a head that also takes other money (Transfer Fee,
// Donation …): only a member who was charged, or owes it from last year, has
// dues under it, and only up to them. Everyone else's receipts stay where the
// head belongs. Names and amounts are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CHART_DEFAULTS, buildAccounts } from "../../src/lib/accounts.ts";
import { unpaidOf } from "../../src/lib/duesKinds.ts";
import { membersContribution } from "../../src/lib/membersContribution.ts";
import { buildYearStatements } from "../../src/lib/memberDues.ts";
import { buildDuesControl } from "../../src/lib/reports.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const YEAR = "2025-2026";
const NOW = at(1, 7, 2026);
const DUES = "Member Contribution A/C";
const asha = { id: "a", name: "Asha Demo", wing: "A", flatNumber: "1" };
const kavita = { id: "k", name: "Kavita Demo", wing: "A", flatNumber: "2" };
const members = [asha, kavita];
const head = (id, name, more = {}) => ({ id, name, frequency: "one-time", mode: "same", amount: 500, memberAmounts: {}, dueDate: at(10, 10, 2025), incomeHead: name, order: 1, ...more });
const MAINT = head("m", "Maintenance", { frequency: "monthly", amount: 100, dueDate: null, incomeHead: DUES, order: 0 });
const FEE = head("f", "Transfer Fee", { mode: "per-member", amount: 0, memberAmounts: { a: 500 } });
let n = 0;
const paid = (memberId, date, amount, incomeType, more = {}) => ({ id: `t${++n}`, date, amount, memberId, transactionType: "income", type: "credit", incomeType, paymentMethod: "bank", receiptNumber: String(n), ...more });
const books = (demands, transactions, more = {}) => {
  const statements = buildYearStatements({ members, yearLabel: YEAR, demands, transactions, now: NOW, ...more });
  const accounts = buildAccounts({ yearStart: at(1, 4, 2025), yearEnd: at(1, 4, 2026), now: NOW, transactions, statements, demands, chart: { defaults: more.asLocked ? 3 : CHART_DEFAULTS } });
  const closing = (id) => Math.round(-(accounts.balances.get(id)?.closing || 0) * 100) / 100;
  return { statements, accounts, closing, due: (id) => statements.get(id).closingDue };
};

describe("a Transfer Fee charged to one member", () => {
  it("leaves another member's fee in the Reserve Fund", () => {
    const b = books([MAINT, FEE], [paid("k", at(5, 10, 2025), 25000, "Transfer Fee")]);
    assert.equal(b.due("k"), 1200);
    assert.equal(b.statements.get("k").otherEntries.length, 1);
    assert.equal(b.closing("reserve:Transfer Fee"), 25500, "the 25,000, and the 500 charged");
    assert.equal(b.accounts.members.advances, 0);
    assert.equal(b.accounts.members.unlinked, 0);
  });
  it("is paid by that member's receipt up to the charge", () => {
    const fee = paid("a", at(12, 10, 2025), 25000, "Transfer Fee");
    const b = books([MAINT, FEE], [fee]);
    const row = b.statements.get("a").rows.find((r) => r.kind === "payment");
    assert.equal(row.credit, 500);
    assert.match(row.particulars, /500\.00 of ₹25,000\.00/);
    assert.equal(b.due("a"), 1200, "the maintenance is still owed");
    assert.equal(b.statements.get("a").otherEntries[0].amount, 24500);
    assert.equal(b.closing("reserve:Transfer Fee"), 25000);
    assert.equal(b.accounts.members.unlinked, 0);
    const trial = b.accounts.trial.reduce((s, r) => s + r.debit - r.credit, 0);
    assert.ok(Math.abs(trial) < 0.005);
    const control = buildDuesControl({ statements: [...b.statements.values()], members, transactions: [fee], demands: [MAINT, FEE], asOf: NOW });
    assert.deepEqual([control.cashbookReceipts, control.difference, control.unallocated.length], [500, 0, 0]);
    assert.equal(membersContribution(b.accounts, b.statements).figures.received, 500);
  });
  it("is still owed when the cheque came back, and paid by the next one", () => {
    const cheque = paid("a", at(12, 10, 2025), 500, "Transfer Fee");
    const back = { ...cheque, id: "back", type: "debit", date: at(20, 10, 2025), bounceOf: cheque.id };
    assert.equal(books([MAINT, FEE], [cheque, back]).due("a"), 1700);
    const again = paid("a", at(15, 10, 2025), 500, "Transfer Fee");
    const b = books([MAINT, FEE], [cheque, back, again]);
    assert.equal(b.due("a"), 1200, "the cash of the 15th paid it");
    assert.equal(b.accounts.members.unlinked, 0);
  });
  it("stays as it was printed in a year locked before", () => {
    const b = books([MAINT, FEE], [paid("k", at(5, 10, 2025), 25000, "Transfer Fee")], { asLocked: true });
    assert.equal(b.due("k"), 1200 - 25000);
    assert.equal(b.accounts.members.unlinked, 0);
  });
});

it("last year's dues of such a charge are paid under its head too", () => {
  const memberDues = { k: { openingDue: 800, openingParts: [{ name: "Transfer Fee", amount: 800 }] } };
  assert.equal(books([MAINT, FEE], [paid("k", at(5, 5, 2025), 1000, "Transfer Fee")], { memberDues }).due("k"), 1200);
});

it("a contribution is dues in full for a member who was charged it, and no dues for one who wasn't", () => {
  const deed = head("d", "Conveyance Deed Contribution", { mode: "per-member", amount: 0, memberAmounts: { a: 5000 } });
  const b = books([MAINT, deed], [paid("a", at(5, 11, 2025), 6000, deed.incomeHead), paid("k", at(6, 11, 2025), 700, deed.incomeHead), paid(undefined, at(7, 11, 2025), 300, deed.incomeHead, { memberName: "Old Owner" })]);
  assert.equal(b.due("a"), 200);
  assert.equal(b.due("k"), 1200);
  assert.equal(b.accounts.members.unlinked, -300, "nobody's name matches: still shown as not linked");
});

describe("arrears that don't say what for, and a contribution only others are charged", () => {
  const deed = (more = {}) => head("d", "Conveyance Deed Contribution", { mode: "per-member", amount: 0, memberAmounts: { a: 5000 }, ...more });
  const arrears = (openingDue) => ({ memberDues: { k: { openingDue } } });
  const receipts = (b, id = "k") => b.statements.get(id).rows.filter((r) => r.kind === "payment").map((r) => r.credit);
  it("are paid under its head, and that money is no income of this year", () => {
    for (const charge of [deed(), deed({ frequency: "monthly", dueDate: null })]) {
      const without = books([MAINT, charge], [], arrears(5000)).accounts.totalIncome;
      const b = books([MAINT, charge], [paid("k", at(10, 5, 2025), 5000, charge.incomeHead)], arrears(5000));
      assert.equal(b.due("k"), 1200, "the maintenance");
      assert.equal(b.accounts.totalIncome, without);
      assert.equal(b.accounts.members.unlinked, 0);
    }
  });
  it("up to what is owed: the rest is a contribution", () => {
    const b = books([MAINT, deed()], [paid("k", at(10, 5, 2025), 5600, "Conveyance Deed Contribution")], arrears(5000));
    assert.deepEqual(receipts(b), [5000]);
    assert.equal(b.closing("inc:Conveyance Deed Contribution"), 5000 + 600, "the charge to the other member, and the rest");
  });
  it("whatever maintenance was paid before, also for months to come", () => {
    const without = books([MAINT, deed()], [], arrears(5000)).accounts.totalIncome;
    for (const [maintenance, date] of [[300, at(10, 7, 2025)], [900, at(10, 12, 2025)], [300, at(15, 4, 2025)], [1200, at(10, 12, 2025)]]) {
      const b = books([MAINT, deed()], [paid("k", at(10, 4, 2025), maintenance, DUES), paid("k", date, 5000, "Conveyance Deed Contribution")], arrears(5000));
      assert.deepEqual(receipts(b), [maintenance, 5000]);
      assert.equal(b.due("k"), 1200 - maintenance);
      assert.equal(b.accounts.totalIncome, without, "none of it is income of this year");
      assert.equal(b.accounts.members.unlinked, 0);
    }
    const onTop = books([MAINT, FEE], [paid("a", at(10, 6, 2025), 900, DUES), paid("a", at(10, 12, 2025), 5500, "Transfer Fee")], { memberDues: { a: { openingDue: 5000 } } });
    assert.equal(onTop.due("a"), 300, "the same with what is paid on top of the member's own charge");
  });
  it("once they are paid, a contribution is income but for what is owed that day", () => {
    const contribution = paid("k", at(10, 12, 2025), 5000, "Conveyance Deed Contribution");
    const upTo = (month) => [paid("k", at(10, 4, 2025), 5100, DUES), paid("k", at(10, month, 2025), (month - 4) * 100, DUES)];
    for (const [month, off] of [[12, []], [10, [200]]]) {
      const b = books([MAINT, deed()], [...upTo(month), contribution], arrears(5000));
      assert.deepEqual(receipts(b).slice(2), off);
      assert.equal(b.closing("inc:Conveyance Deed Contribution"), 5000 + 5000 - (off[0] || 0), "the charge to the other member, and this one");
    }
    const letOff = { memberDues: { k: { openingDue: 5000, writeOffs: { w: { date: at(1, 6, 2025), lines: [{ account: "exp:Bad debts written off", amount: 5000 }] } } } } };
    assert.deepEqual(receipts(books([MAINT, deed()], [contribution], letOff)), [], "written off");
  });
  it("the seller can still pay them on the day of the sale", () => {
    const sold = at(1, 12, 2025);
    const buyer = (from) => ({ id: "c", name: "Charu Demo", wing: from.wing, flatNumber: from.flatNumber, joinDate: sold, previousMemberId: from.id, transferBalance: "carry" });
    for (const [from, charge, amount] of [[kavita, deed(), 5000], [asha, FEE, 5500]]) {
      const all = [...members.filter((m) => m !== from), { ...from, exitDate: sold, nextMemberId: "c" }, buyer(from)];
      const statements = buildYearStatements({ members: all, yearLabel: YEAR, demands: [MAINT, charge], transactions: [paid(from.id, sold, amount, charge.incomeHead)], now: NOW, memberDues: { [from.id]: { openingDue: 5000 } } });
      assert.equal(statements.get(from.id).otherEntries.length, 0, charge.incomeHead);
      assert.equal(statements.get("c").closingDue, 1200, "the maintenance of both");
    }
  });
  it("aren't the seller's any more once they went to the buyer with the flat", () => {
    const seller = { ...kavita, exitDate: at(1, 12, 2025), nextMemberId: "c" };
    const buyer = { id: "c", name: "Charu Demo", wing: "A", flatNumber: "2", joinDate: at(1, 12, 2025), previousMemberId: "k", transferBalance: "carry" };
    for (const charge of [deed(), FEE]) {
      const statements = buildYearStatements({ members: [asha, seller, buyer], yearLabel: YEAR, demands: [MAINT, charge], transactions: [paid("k", at(5, 12, 2025), 900, charge.incomeHead)], now: NOW, ...arrears(5000) });
      assert.deepEqual([statements.get("k").closingDue, statements.get("k").otherEntries.length], [0, 1], charge.incomeHead);
      assert.equal(statements.get("c").closingDue, 5000 + 1200);
    }
  });
  it("a contribution or a fee isn't cut for interest alone", () => {
    const interest = { rate: 12, graceDays: 15, fromDate: null, applyTo: "dues-first", resolution: "" };
    for (const charge of [deed(), FEE]) {
      const b = books([MAINT, charge], [paid("k", at(10, 2, 2026), 700, charge.incomeHead)], { interest });
      assert.ok(b.statements.get("k").interestTotal > 0);
      assert.deepEqual(receipts(b), [], charge.incomeHead);
      assert.equal(b.statements.get("k").otherEntries[0].amount, 700);
    }
  });
});

it("the buyer of a flat pays the seller's charge under its head", () => {
  const seller = { ...asha, exitDate: at(1, 12, 2025), nextMemberId: "c" };
  const buyer = { id: "c", name: "Charu Demo", wing: "A", flatNumber: "1", joinDate: at(1, 12, 2025), previousMemberId: "a", transferBalance: "carry" };
  const statements = buildYearStatements({ members: [seller, kavita, buyer], yearLabel: YEAR, demands: [MAINT, FEE], transactions: [paid("c", at(5, 12, 2025), 900, "Transfer Fee")], now: NOW });
  assert.equal(statements.get("c").closingDue, 1200, "eight months of the seller and four of the buyer");
});

describe("more than the charge, under its own head", () => {
  const OTHER = "Other Income";
  const interest = { rate: 12, graceDays: 15, fromDate: null, applyTo: "dues-first", resolution: "" };
  const parking = head("p", "Parking", { frequency: "yearly", dueDate: null, amount: 3600, incomeHead: OTHER });
  const row = (b, id = "a") => b.statements.get(id).rows.find((r) => r.kind === "payment");

  it("pays the interest too, and what comes again is paid in advance: income once", () => {
    const owed = books([parking], [], { interest }).statements.get("a").rows.filter((r) => r.date <= at(1, 10, 2025)).reduce((s, r) => s + r.debit, 0);
    assert.ok(owed > 3600);
    const b = books([parking], [paid("a", at(1, 10, 2025), owed + 40, OTHER)], { interest });
    assert.equal(b.due("a"), -40);
    assert.equal(b.statements.get("a").otherEntries.length, 0);
    const interestIncome = [...b.statements.values()].reduce((sum, st) => sum + st.interestTotal, 0);
    assert.equal(b.accounts.totalIncome, 7200 + interestIncome, "the two members' parking and their interest, nothing on top");
    const twoYears = books([parking], [paid("a", at(5, 5, 2025), 7200, OTHER)]);
    assert.equal(twoYears.due("a"), -3600);
    assert.equal(twoYears.accounts.members.advances, 3600);
  });

  it("for a one-time charge: the interest and the arrears that don't say what for, then income", () => {
    const gift = head("g", "Donation", { amount: 700, incomeHead: "Donation" });
    const arrears = { memberDues: { a: { openingDue: 450 } } };
    assert.equal(books([gift], [paid("a", at(20, 10, 2025), 1150, "Donation")], arrears).due("a"), 0);
    const more = books([gift], [paid("a", at(20, 10, 2025), 1300, "Donation")], arrears);
    assert.equal(more.due("a"), 0);
    assert.equal(row(more).credit, 1150);
    assert.equal(more.closing("reserve:Donation"), 700 + 700 + 150, "both charges and the rest");
    const late = books([gift], [paid("a", at(5, 2, 2026), 900, "Donation")], { interest });
    const charged = late.statements.get("a").rows.filter((r) => r.headId === "interest" && r.date < at(5, 2, 2026)).reduce((s, r) => s + r.debit, 0);
    assert.ok(charged > 0);
    assert.equal(row(late).credit, 700 + charged);
    assert.equal(late.due("a"), 0);
  });

  it("not twice, nor against dues that say another kind", () => {
    const gift = head("g", "Donation", { amount: 700, incomeHead: "Donation" });
    const b = books([gift], [paid("a", at(20, 10, 2025), 1000, "Donation"), paid("a", at(21, 10, 2025), 1000, "Donation")], {
      memberDues: { a: { openingDue: 900, openingParts: [{ name: "Shed", amount: 600 }, { name: "", amount: 300 }] } },
    });
    assert.equal(b.due("a"), 600, "the shed is still owed");
    assert.equal(b.closing("reserve:Donation"), 1400 + 1000);
    assert.equal(b.accounts.members.unlinked, 0);
  });
});

describe("last year's charge that isn't charged this year", () => {
  const owes = (name) => ({ memberDues: { a: { openingDue: 4300, openingParts: [{ name, amount: 4300 }] } } });
  it("is paid under its usual head, and is no income of this year", () => {
    const b = books([MAINT], [paid("a", at(5, 6, 2025), 4300, "Conveyance Deed Contribution")], owes("Conveyance Deed"));
    assert.equal(b.due("a"), 1200);
    assert.equal(b.statements.get("a").otherEntries.length, 0);
    assert.equal(b.accounts.totalIncome, 2400, "the maintenance of the two members");
  });
  it("or under a head of its own name; a fee that also takes other money only up to it", () => {
    assert.equal(books([MAINT], [paid("a", at(5, 6, 2025), 4300, "Shed Contribution")], owes("Shed")).due("a"), 1200);
    const fee = books([MAINT], [paid("a", at(5, 6, 2025), 5000, "Transfer Fee")], owes("Transfer Fee"));
    assert.equal(fee.due("a"), 1200);
    assert.equal(fee.closing("reserve:Transfer Fee"), 700);
  });
  it("is paid under every head of that kind, and once", () => {
    const deed = "Conveyance Deed Contribution";
    const receipts = (...entries) => entries.map(([amount, incomeType], i) => paid("a", at(5 + i, 6, 2025), amount, incomeType));
    for (const entries of [[[4300, "Conveyance"]], [[4300, "Conveyance Charges"]], [[4300, deed]], [[2000, "Conveyance"], [2300, deed]], [[2300, deed], [2000, "Conveyance"]]]) {
      const b = books([MAINT], receipts(...entries), owes("Conveyance"));
      assert.equal(b.due("a"), 1200, JSON.stringify(entries));
      assert.deepEqual(unpaidOf(b.statements.get("a")).filter((l) => l.name), []);
      assert.equal(b.accounts.totalIncome, 2400, "none of it is income of this year");
      assert.equal(b.accounts.members.unlinked, 0);
    }
    const twice = books([MAINT], receipts([4300, deed], [4300, "Conveyance"]), owes("Conveyance"));
    assert.equal(twice.due("a"), 1200);
    assert.equal(twice.closing("inc:Conveyance"), 4300, "what is left is income of its head");
  });
  it("leaves what is paid above it as income, also under a head of the society's own", () => {
    const b = books([MAINT], [paid("a", at(5, 6, 2025), 5000, "Shed")], owes("Shed"));
    assert.equal(b.due("a"), 1200);
    assert.equal(b.closing("inc:Shed"), 700);
    assert.deepEqual([b.statements.get("a").otherEntries[0].amount, b.accounts.members.unlinked], [700, 0]);
  });
  it("is cleared by the next receipt when interest took some of the first", () => {
    const interest = { rate: 12, graceDays: 15, fromDate: null, applyTo: "interest-first", resolution: "" };
    const st = books([MAINT], [paid("a", at(5, 6, 2025), 4300, "Conveyance"), paid("a", at(6, 6, 2025), 200, "Conveyance")], { ...owes("Conveyance"), interest }).statements.get("a");
    const charged = st.rows.filter((r) => r.headId === "interest" && r.date < at(5, 6, 2025)).reduce((s, r) => s + r.debit, 0);
    assert.ok(charged > 0 && charged < 200);
    assert.deepEqual(st.rows.filter((r) => r.kind === "payment").map((r) => r.credit), [4300, charged]);
    assert.equal(st.otherEntries[0].amount, 200 - charged);
    assert.deepEqual(unpaidOf(st).filter((l) => l.name), []);
  });
  it("is told apart from this year's charge of that kind, paid under another head", () => {
    const deed = head("d", "Conveyance Deed", { amount: 5000, incomeHead: "Conveyance Deed Contribution" });
    const entries = [paid("a", at(20, 10, 2025), 5000, deed.incomeHead), paid("a", at(5, 12, 2025), 4300, "Conveyance")];
    const st = books([MAINT, deed], entries, owes("Conveyance")).statements.get("a");
    assert.deepEqual(unpaidOf(st).map((l) => [l.name || l.headId, l.amount]), Array(12).fill(["m", 100]), "both are paid, the maintenance isn't");
  });
  it("goes with the flat to the buyer, who pays it under any of its heads", () => {
    const seller = { ...asha, exitDate: at(1, 12, 2025), nextMemberId: "c" };
    const buyer = { id: "c", name: "Charu Demo", wing: "A", flatNumber: "1", joinDate: at(1, 12, 2025), previousMemberId: "a", transferBalance: "carry" };
    for (const incomeType of ["Conveyance", "Conveyance Deed Contribution"]) {
      const statements = buildYearStatements({ members: [seller, kavita, buyer], yearLabel: YEAR, demands: [MAINT], transactions: [paid("c", at(5, 12, 2025), 4500, incomeType)], now: NOW, ...owes("Conveyance") });
      assert.equal(statements.get("c").closingDue, 1200, incomeType);
      assert.equal(statements.get("c").otherEntries[0].amount, 200);
    }
  });
  it("called after last year is paid in full under “Previous Year Member Dues”, like any other", () => {
    for (const name of ["Previous year dues", "Shed"]) {
      assert.equal(books([MAINT], [paid("a", at(5, 6, 2025), 5000, "Previous Year Member Dues")], owes(name)).due("a"), 500, name);
    }
  });
  it("settles that kind, not the oldest dues", () => {
    const parts = [{ name: "Shed", amount: 900 }, { name: "Conveyance Deed", amount: 800 }];
    const b = books([], [paid("a", at(5, 6, 2025), 800, "Conveyance Deed Contribution")], { memberDues: { a: { openingDue: 1700, openingParts: parts } } });
    assert.deepEqual(unpaidOf(b.statements.get("a")).map((l) => [l.name, l.amount]), [["Shed", 900]]);
  });
});
