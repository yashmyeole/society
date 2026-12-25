// Money moved between cash and bank, entered once with both its sides
// (src/lib/entries.ts). Figures are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { cashEffect } from "../../src/lib/cash.ts";
import { clearedDate } from "../../src/lib/brs.ts";
import { buildAccounts } from "../../src/lib/accounts.ts";
import { isNumberedReceipt, isNumberedVoucher, linkedSide, moneyInAndOut, otherSideOf, withoutOtherSide } from "../../src/lib/entries.ts";

const day = new Date(2021, 5, 3).getTime();
const out = (more) => ({ date: day, amount: 700, transactionType: "expense", type: "debit", expenseType: "Contra", reason: "For petty cash", ...more });

describe("the other side of a transfer", () => {
  it("cash drawn with a cheque comes into the cash", () => {
    const first = out({ paymentMethod: "cheque", chequeNumber: "111" });
    const other = otherSideOf(first, "cash");
    assert.equal(other.paymentMethod, "cash");
    assert.equal(other.chequeNumber, "", "the cheque was the bank's side");
    assert.equal(other.reason, "For petty cash");
    assert.equal(cashEffect(first) + cashEffect(other), 0);
    assert.deepEqual(moneyInAndOut([first, other]), { received: 0, paid: 0 });
  });
  it("cash paid in is in the bank the same day", () => {
    const other = otherSideOf(out({ paymentMethod: "cash" }), "main");
    assert.equal(other.paymentMethod, "bank");
    assert.equal(other.bankId, null, "the main account is kept without a name");
    assert.equal(clearedDate(other), day);
  });
  it("between two accounts keeps the cheque or the reference on both sides", () => {
    const cheque = otherSideOf(out({ paymentMethod: "cheque", chequeNumber: "222" }), "b2");
    assert.deepEqual([cheque.bankId, cheque.chequeNumber, clearedDate(cheque)], ["b2", "222", null]);
    assert.equal(otherSideOf(out({ paymentMethod: "upi", paymentRef: "ABC1" }), "b2").paymentRef, "ABC1");
  });
});

describe("the two sides of a transfer", () => {
  const [paid, came] = [out({ id: "a", paymentMethod: "bank", contraWith: "b" }), { ...otherSideOf(out({ paymentMethod: "bank" }), "cash"), id: "b", contraWith: "a" }];
  it("find each other", () => {
    assert.equal(linkedSide(paid, [paid, came]), came);
    assert.equal(linkedSide(came, [paid, came]), paid);
    assert.equal(linkedSide(undefined, [paid, came]), undefined);
  });
  it("are deleted together, also when they were given a number: neither is cancelled alone", () => {
    assert.deepEqual([isNumberedVoucher({ ...paid, receiptNumber: "9" }), isNumberedReceipt({ ...came, receiptNumber: "68" })], [false, false]);
    const alone = { ...came, contraWith: null, receiptNumber: "68" };
    assert.deepEqual([isNumberedReceipt(alone), isNumberedReceipt({ ...alone, type: "debit" }), isNumberedReceipt({ ...alone, receiptNumber: " " })], [true, false, false]);
  });
  it("let go of each other when one is corrected into a salary, so that it isn't deleted or changed with the other", () => {
    const salary = { ...paid, expenseType: "Salary" };
    assert.equal(linkedSide(came, [salary, came]), undefined);
    assert.equal(linkedSide(came, [{ ...salary, contraWith: null }, came]), undefined);
    assert.equal(linkedSide(salary, [salary, came]), undefined);
    assert.equal(linkedSide(came, [{ ...paid, contraWith: null }, came]), undefined, "linked from one side only");
  });
});

describe("a transfer with only one side entered", () => {
  let n = 0;
  const at = (d, m) => new Date(2021, m - 1, d).getTime();
  const side = (kind, date, amount, more) => ({
    id: `t${++n}`, date, amount, transactionType: kind, type: kind === "income" ? "credit" : "debit", [kind === "income" ? "incomeType" : "expenseType"]: "Contra", paymentMethod: "bank", ...more,
  });
  const paidOut = (...rest) => side("expense", ...rest);
  const cameIn = (...rest) => side("income", ...rest);

  it("is found by the link between the two, else by the amount and the nearest date", () => {
    const linked = paidOut(at(3, 6), 700, { contraWith: "in" });
    const list = [linked, cameIn(at(3, 6), 700, { id: "in", contraWith: linked.id }), paidOut(at(1, 7), 500), cameIn(at(2, 7), 500), paidOut(at(9, 9), 500), cameIn(at(5, 5), 80, { paymentMethod: "cash" })];
    assert.deepEqual(withoutOtherSide(list).map((t) => [t.date, t.amount]), [[at(5, 5), 80], [at(9, 9), 500]]);
    assert.deepEqual(withoutOtherSide(list.slice(0, 4)), []);
    assert.deepEqual(withoutOtherSide([{ ...linked, cancelled: { at: 1 } }]), [], "a cancelled entry counts for nothing");
    assert.deepEqual(withoutOtherSide([linked]), [linked], "its other side was deleted");
  });

  it("is named in the notice on the final accounts, with what is missing", () => {
    const text = (transactions) =>
      buildAccounts({ yearStart: at(1, 4), yearEnd: new Date(2022, 3, 1).getTime(), now: new Date(2022, 5, 1).getTime(), bankOpening: 9000, cashOpening: 900, transactions, statements: new Map(), demands: [], chart: {} })
        .checks.find((c) => /entered only once/.test(c.title))?.text;
    assert.match(text([paidOut(at(5, 2 + 4), 250, { paymentMethod: "cash" })]), /^₹250\.00 of 05\/06\/2021, taken out of cash: the other side is missing\. .* in Add income, where it was put in\.$/);
    assert.match(text([cameIn(at(5, 6), 250, { paymentMethod: "cash" })]), /^₹250\.00 of 05\/06\/2021, put into cash: .* in Add expense, where it came from\.$/);
    assert.equal(text([paidOut(at(5, 6), 250, { paymentMethod: "cash" }), cameIn(at(5, 6), 250)]), undefined);
  });
});
