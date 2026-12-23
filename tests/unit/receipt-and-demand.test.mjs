// The year's last receipt / voucher number shown under the number box, and a
// demand's income head taken from its purpose (so it isn't asked twice).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { lastReceiptNumber, suggestNextReceiptNumber } from "../../src/lib/reports.ts";
import { DEFAULT_PAID_VIA, paidViaForPurpose } from "../../src/lib/memberDues.ts";

const entry = (transactionType, receiptNumber, createdAt = 0) => ({ transactionType, receiptNumber, createdAt });

describe("lastReceiptNumber", () => {
  it("gives the highest number used and the next, keeping prefix and zeros", () => {
    const list = [entry("income", "R-098", 3), entry("income", "R-099", 1), entry("income", "R-012", 9)];
    assert.deepEqual(lastReceiptNumber(list, "income"), { last: "R-099", next: "R-100" });
    assert.deepEqual(lastReceiptNumber([entry("income", "0009")]), { last: "0009", next: "0010" });
  });

  it("keeps receipts and expense vouchers apart", () => {
    const list = [entry("income", "245"), entry("expense", "12"), entry("expense", "9"), entry("income", "")];
    assert.deepEqual(lastReceiptNumber(list, "income"), { last: "245", next: "246" });
    assert.deepEqual(lastReceiptNumber(list, "expense"), { last: "12", next: "13" });
    assert.equal(suggestNextReceiptNumber(list), "246");
  });

  it("with no number ending in digits: the last one entered, no next", () => {
    assert.deepEqual(lastReceiptNumber([entry("income", "A", 1), entry("income", "B", 5)]), { last: "B", next: "" });
    assert.deepEqual(lastReceiptNumber([], "expense"), { last: "", next: "" });
    assert.deepEqual(lastReceiptNumber([entry("expense", "  ")], "expense"), { last: "", next: "" });
  });
});

describe("paidViaForPurpose", () => {
  it("uses the income head of the same name, also typed shorter or in other capitals", () => {
    assert.equal(paidViaForPurpose("Conveyance Deed Contribution"), "Conveyance Deed Contribution");
    assert.equal(paidViaForPurpose("conveyance deed"), "Conveyance Deed Contribution");
    assert.equal(paidViaForPurpose("Transfer fee"), "Transfer Fee");
    assert.equal(paidViaForPurpose("Entrance Fee "), "Entrance Fee");
    assert.equal(paidViaForPurpose("Shares fee"), "Shares Fee");
    assert.equal(paidViaForPurpose("Advance"), "Advance A/C");
  });

  it("otherwise members' contributions", () => {
    for (const purpose of ["Maintenance", "Sinking Fund", "Parking Charges", "", "Fee", "Contra"]) {
      assert.equal(paidViaForPurpose(purpose), DEFAULT_PAID_VIA, purpose);
    }
  });
});
