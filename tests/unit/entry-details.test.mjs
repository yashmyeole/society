// What an entry says besides its head and amount (src/lib/entryDetails.ts and
// where it is shown): payee, bill, reference number, notes; and the checks of
// its date and amount. Every name and number is made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { entryDetails } from "../../src/lib/books.ts";
import { matchStatement } from "../../src/lib/brs.ts";
import { describeEntry, enteredBefore, moneyInAndOut, onSameCheque, paidFor, returnedTogether } from "../../src/lib/entries.ts";
import { NO_DETAILS, detailsOf, drawnOnToSave, entryProblem, expenseDetails, hasPayer, hasReference, referenceToSave, startsAgain, tdsProblem } from "../../src/lib/entryDetails.ts";
import { buildYearStatements } from "../../src/lib/memberDues.ts";
import { receiptMessage } from "../../src/lib/receiptMessage.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();

describe("the date and the amount of an entry", () => {
  const check = (date, amount = "10") => entryProblem({ date, amount, yearLabel: "2020-2021" });

  it("have to be a day of the year and more than zero", () => {
    assert.equal(check("01/04/2020"), "");
    assert.equal(check("31/03/2021", "0.50"), "");
    assert.match(check("31/03/2020"), /31\/03\/2020 is not in the financial year 2020-2021 \(01\/04\/2020 to 31\/03\/2021\)/);
    assert.match(check("01/04/2021"), /not in the financial year/);
    ["", "31/02/2021", "5/2020"].forEach((d) => assert.match(check(d), /enter the date/, d));
    ["", "0", "-5", "abc"].forEach((n) => assert.match(check("10/06/2020", n), /more than zero/, n));
  });

  it("aren't judged by the year when its name has none", () => {
    assert.equal(entryProblem({ date: "10/06/2020", amount: "1", yearLabel: "Main" }), "");
    assert.equal(entryProblem({ date: "10/06/2020", amount: "1" }), "");
  });
});

describe("the details of a payment", () => {
  it("are saved trimmed, and as nothing when left empty, so that an edit clears them", () => {
    assert.deepEqual(expenseDetails(NO_DETAILS, "cash"), { payee: null, billNo: null, billDate: null, paymentRef: null });
    const typed = { payee: " Test Plumber ", billNo: " 17 ", billDate: "09/06/2020", paymentRef: " 5123 " };
    assert.deepEqual(expenseDetails(typed, "upi"), { payee: "Test Plumber", billNo: "17", billDate: at(9, 6, 2020), paymentRef: "5123" });
    assert.deepEqual(detailsOf(expenseDetails(typed, "bank")), { payee: "Test Plumber", billNo: "17", billDate: "09/06/2020", paymentRef: "5123", drawnOn: "" });
    assert.deepEqual(detailsOf({}), NO_DETAILS);
    assert.equal(detailsOf({ drawnOn: "Demo Bank, 05/06/2020" }).drawnOn, "Demo Bank, 05/06/2020");
  });

  it("have a reference number only for UPI and bank transfer", () => {
    assert.deepEqual(["cash", "cheque", "upi", "bank", undefined].map(hasReference), [false, false, true, true, false]);
    assert.equal(referenceToSave("5123", "cheque"), null, "the method was changed after typing it");
  });

  it("name a member's cheque by its bank and date, on the receipt too", () => {
    assert.equal(drawnOnToSave(" Demo Bank, 05/06/2020 ", "cheque"), "Demo Bank, 05/06/2020");
    assert.equal(drawnOnToSave("Demo Bank", "cash"), null);
    const text = (drawnOn) => receiptMessage({ from: "Asha Demo", amount: 90, date: at(9, 6, 2020), paymentMethod: "cheque", chequeNumber: "000123", drawnOn });
    assert.match(text("Demo Bank, 05/06/2020"), /by Cheque no\. 000123 \(Demo Bank, 05\/06\/2020\) towards/);
    assert.match(text(null), /by Cheque no\. 000123 towards/);
  });

  it("read as one line wherever the payment is shown", () => {
    const t = { transactionType: "expense", type: "debit", amount: 640, expenseType: "Repair & Maintenance", payee: "Test Plumber", reason: "Terrace tap" };
    assert.equal(paidFor(t), "Test Plumber, Terrace tap");
    assert.equal(paidFor({ payee: "Test Plumber" }), "Test Plumber");
    assert.equal(paidFor({ payee: "Test Plumber", reason: "Paid test plumber for the tap" }), "Paid test plumber for the tap", "named in the notes already");
    assert.equal(paidFor({ reason: " Terrace tap " }), "Terrace tap");
    assert.equal(paidFor({}), "");
    assert.equal(entryDetails(t), "Repair & Maintenance – Test Plumber, Terrace tap");
    assert.match(describeEntry(t), /Repair & Maintenance \(Test Plumber, Terrace tap\)$/);
  });
});

describe("a receipt book in a new year", () => {
  it("goes on where last year's ended, unless its numbers have the year in them", () => {
    ["245", "R-099", "0245", "A/12", "12-099", "MC 7"].forEach((n) => assert.equal(startsAgain(n), false, n));
    ["12/25-26", "2025-26/146", "146/2025-26", "25-26 / 7", "R/12/2025"].forEach((n) => assert.equal(startsAgain(n), true, n));
  });
});

describe("the notes of money received", () => {
  const t = { transactionType: "income", type: "credit", amount: 90, incomeType: "Other Income", memberName: "Test Tenant" };
  it("are in the cash book after the payer and the head", () => {
    assert.equal(entryDetails({ ...t, reason: "Hall, 2 hours" }), "Test Tenant – Other Income (Hall, 2 hours)");
    assert.equal(entryDetails(t), "Test Tenant – Other Income");
  });
});

describe("a reference number", () => {
  const line = (over) => ({ row: 2, date: at(12, 6, 2020), description: "", reference: "", debit: 640, credit: 0, balance: null, ...over });
  const item = (id, over) => ({ source: "entry", id, date: at(10, 6, 2020), effect: -640, particulars: "Repair", ...over });

  it("finds its line of the bank statement among payments of the same amount", () => {
    const items = [item("near", { date: at(12, 6, 2020) }), item("ref", { paymentRef: "NEFT-ab12 345678" })];
    const { matches } = matchStatement([line({ description: "NEFT/AB12345678/TEST PLUMBER" })], items);
    assert.deepEqual(matches.map((m) => [m.item.id, m.byCheque]), [["ref", true]]);
    // Too short to go by.
    const short = matchStatement([line({ description: "UPI 12" })], [item("near", { date: at(12, 6, 2020) }), item("ref", { paymentRef: "12" })]);
    assert.equal(short.matches[0].item.id, "near");
  });

  it("is in the receipt sent to the member", () => {
    const text = (over) => receiptMessage({ from: "Test Member", amount: 90, date: at(10, 6, 2020), ...over });
    assert.match(text({ paymentMethod: "upi", paymentRef: "5123" }), /by UPI \(ref\. no\. 5123\) towards/);
    assert.match(text({ paymentMethod: "upi" }), /by UPI towards/);
    assert.match(text({ paymentMethod: "cheque", chequeNumber: "77", paymentRef: "5123" }), /by Cheque no\. 77 towards/);
  });
});

describe("an advance paid back", () => {
  const members = [
    { id: "a", name: "Test Member", flatNo: "1" },
    { id: "b", name: "Test Member Two", flatNo: "2" },
  ];
  const paidBack = (over) => ({ id: "x", date: at(10, 6, 2020), amount: 300, transactionType: "expense", type: "debit", expenseType: "Advance Return", ...over });
  const received = { id: "r", date: at(5, 4, 2020), amount: 300, transactionType: "income", type: "credit", incomeType: "Advance A/C", memberId: "a", memberName: "Test Member" };
  const closing = (...transactions) => {
    const statements = buildYearStatements({ members, yearLabel: "2020-2021", demands: [], transactions: [received, ...transactions], now: at(1, 5, 2021) });
    return members.map((m) => statements.get(m.id).closingDue);
  };

  it("comes off the account of the member chosen, whatever the notes say", () => {
    assert.deepEqual(closing(), [-300, 0]);
    assert.deepEqual(closing(paidBack({ memberId: "a", reason: "By cheque" })), [0, 0]);
    assert.deepEqual(closing(paidBack({ memberId: "b", reason: "Test Member" })), [-300, 300], "the member chosen, not the one in the notes");
  });

  it("goes by the name in the notes in entries from before that", () => {
    assert.deepEqual(closing(paidBack({ reason: " test member " })), [0, 0]);
  });
});

describe("money in and money out", () => {
  const t = (kind, head, amount, over) => ({ transactionType: kind, type: kind === "income" ? "credit" : "debit", amount, ...(kind === "income" ? { incomeType: head } : { expenseType: head }), ...over });

  it("leave out what only moved between cash and bank, and what was cancelled", () => {
    const list = [t("income", "Donation", 500), t("expense", "Salary", 200.1), t("expense", "Salary", 0.2), t("income", "Contra", 1000), t("expense", "Contra", 1000), t("income", "Donation", 70, { cancelled: { at: 1 } })];
    assert.deepEqual(moneyInAndOut(list), { received: 500, paid: 200.3 });
  });
  it("take a returned cheque off again", () => {
    assert.deepEqual(moneyInAndOut([t("income", "Donation", 500), t("income", "Donation", 500, { type: "debit" })]), { received: 0, paid: 0 });
  });
});

describe("a cheque that paid several receipts", () => {
  const receipt = (id, over) => ({ id, date: at(5, 4, 2020), amount: 80, transactionType: "income", type: "credit", incomeType: "Member Contribution A/C", memberId: "a", paymentMethod: "cheque", chequeNumber: "004455", bankId: "x", receiptNumber: id, ...over });
  const list = [
    receipt("1"),
    receipt("2", { chequeNumber: " 4455 ", date: at(5, 6, 2020) }),
    receipt("3", { memberId: "b" }),
    receipt("4", { bankId: "y" }),
    receipt("5", { cancelled: { at: 1 } }),
    receipt("6", { bounced: { on: 1 } }),
    receipt("7", { paymentMethod: "cash" }),
    receipt("8", { type: "debit" }),
    receipt("9", { chequeNumber: "77" }),
  ];
  it("is found by its number, bank and member", () => {
    assert.deepEqual(onSameCheque(list[0], list).map((t) => t.id), ["2"]);
    assert.deepEqual(onSameCheque(receipt("1", { chequeNumber: "" }), [receipt("2", { chequeNumber: "" })]), [], "no number: nothing to go by");
    const named = { memberId: "", memberName: "Test Tenant" };
    assert.deepEqual(onSameCheque(receipt("1", named), [receipt("2", named), receipt("3", { memberId: "", memberName: "Somebody else" })]).map((t) => t.id), ["2"]);
  });
  it("is undone as a whole", () => {
    const back = (id, of, bounceGroup) => receipt(id, { type: "debit", bounceOf: of, bounceGroup, date: at(9, 6, 2020) });
    const all = [...list, back("r1", "1", "g"), back("r2", "2", "g"), back("r3", "9", "h"), back("r4", "0")];
    assert.deepEqual(returnedTogether(all.find((t) => t.id === "r1"), all).map((t) => t.id), ["r2"]);
    assert.deepEqual(returnedTogether(all.find((t) => t.id === "r4"), all), [], "from before receipts were taken back together");
    assert.deepEqual(returnedTogether(list[7], all), [], "a reversal made by hand");
  });
});

describe("the same entry twice", () => {
  const paid = { date: at(5, 4, 2020), amount: 2000, transactionType: "expense", type: "debit", expenseType: "Electric Bill", memberName: "Electric Bill", payee: null };
  it("is noticed when date, head, amount and person agree", () => {
    const list = [{ id: "1", ...paid }];
    assert.equal(enteredBefore(paid, list)?.id, "1");
    [{ amount: 2001 }, { date: at(6, 4, 2020) }, { expenseType: "Water Bill" }, { payee: "Test Plumber" }].forEach((over) => assert.equal(enteredBefore({ ...paid, ...over }, list), undefined, JSON.stringify(over)));
    assert.equal(enteredBefore(paid, [{ id: "1", ...paid, cancelled: { at: 1 } }]), undefined);
  });
});

describe("what the forms ask for", () => {
  it("is no payer and no receipt for what the bank adds or for the society's own money", () => {
    ["Bank Interest", "Contra", "F.D. Closed", "F.D. Interest Received"].forEach((head) => assert.equal(hasPayer(head), false, head));
    ["Member Contribution A/C", "Tower Rent", "Hall rent", "Scrap Sale"].forEach((head) => assert.equal(hasPayer(head), true, head));
  });
  it("is the bill when TDS was taken from it", () => {
    assert.equal(tdsProblem({ billAmount: "", tdsAmount: "" }), "");
    assert.equal(tdsProblem({ billAmount: "50000", tdsAmount: "1000" }), "");
    assert.match(tdsProblem({ billAmount: "", tdsAmount: "1000" }), /bill amount before TDS/);
    assert.match(tdsProblem({ billAmount: "900", tdsAmount: "1000" }), /as much as the bill/);
    assert.match(tdsProblem({ billAmount: "900", tdsAmount: "-1" }), /less than zero/);
  });
});
