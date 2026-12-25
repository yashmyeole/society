// The no-objection letter (noObjection.ts): what it says for each purpose,
// what the member owes, the loan on the flat, the committee's decision and
// the days the society has to answer. All made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PURPOSES, decidesOn, noObjection, timeLimits, usualConditions } from "../../src/lib/noObjection.ts";
import { papersXml } from "../../src/lib/paper.ts";
import { normaliseSociety } from "../../src/lib/society.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const society = normaliseSociety({ name: "Sample Society", registrationNo: "X/1", address: "1 Sample Road", state: "Maharashtra" });
const bharat = { id: "b", name: "Bharat Demo", wing: "A", flatNumber: "102", register: { memberNo: 2, shareCertificateNo: "2", shareFrom: 11, shareTo: 20, shares: 10, shareValue: 500 } };
const letter = (more = {}) =>
  noObjection({
    society,
    member: bharat,
    holder: bharat,
    date: at(25, 12, 2026),
    purpose: "sale",
    party: "Charu Demo",
    amount: null,
    askedOn: at(10, 12, 2026),
    decided: { no: "15", date: at(20, 12, 2026) },
    loan: "none",
    owed: 0,
    conditions: usualConditions("sale", "none"),
    ...more,
  });
const words = (paper) => JSON.stringify(paper.lines);
const facts = (paper) => Object.fromEntries(paper.lines.find((l) => l.kind === "facts").rows);

describe("a no-objection letter", () => {
  it("names the member, the flat, the shares, who asked and the committee's resolution", () => {
    const paper = letter();
    assert.equal(paper.title, "No-objection letter");
    assert.equal(paper.subtitle, "Date: 25/12/2026");
    assert.deepEqual(facts(paper), {
      "Outward no.": "",
      Member: "Bharat Demo",
      "No. in the register of members": "2",
      Flat: "A - 102",
      "Share certificate no.": "2",
      Shares: "10, nos. 11 to 20",
      "Asked for on": "10/12/2026",
    });
    assert.match(words(paper), /no objection to Bharat Demo selling or transferring flat A - 102, with its shares, to Charu Demo\./);
    assert.match(words(paper), /decided this by resolution no\. 15 of 20\/12\/2026\./);
    assert.match(words(paper), /papers show no loan on this flat/);
  });
  it("says what each purpose is", () => {
    const of = (purpose, party, more) => words(letter({ purpose, party, conditions: [], ...more }));
    assert.match(of("sale", ""), /with its shares\."/);
    assert.match(of("loan", "First Sample Bank", { amount: 2500000 }), /mortgaging flat A - 102 to First Sample Bank for a loan of ₹25,00,000\.00\./);
    assert.match(of("loan", ""), /mortgaging flat A - 102 to _{20,} for a loan\./);
    assert.match(of("rent", ""), /giving flat A - 102 on leave and licence\./);
    assert.match(of("other", "repairs in the kitchen"), /no objection to this, which Bharat Demo asked for, for flat A - 102: repairs in the kitchen/);
  });
  it("names the bye-law as guidance, and none outside Maharashtra", () => {
    assert.match(words(letter()), /Model bye-laws \(no\. 37\) don't ask/);
    assert.match(words(letter({ purpose: "loan" })), /no\. 43/);
    assert.match(words(letter({ purpose: "rent" })), /no\. 42/);
    assert.doesNotMatch(words(letter({ society: { ...society, state: "Goa" } })), /bye-laws/);
  });
  it("prints as a file for Word", () => {
    PURPOSES.forEach(({ key }) => assert.ok(papersXml([letter({ purpose: key })]).length > 500));
  });
});

describe("what is owed", () => {
  it("is said to be nothing only when it is nothing", () => {
    assert.match(words(letter()), /Bharat Demo owes the society nothing as on 25\/12\/2026\./);
    assert.match(words(letter({ owed: 0.004 })), /owes the society nothing/);
    assert.match(words(letter({ owed: -500 })), /owes the society nothing as on 25\/12\/2026; ₹500\.00 is paid in advance\./);
  });
  it("is named, and the letter rests on its being paid", () => {
    const text = words(letter({ owed: 6663 }));
    assert.match(text, /owes the society ₹6,663\.00 as on 25\/12\/2026\. This letter holds only when that is paid\./);
    assert.doesNotMatch(text, /nothing/);
    // Also when every condition is switched off.
    assert.match(words(letter({ owed: 0.01, conditions: [] })), /₹0\.01/);
  });
  it("says which interest the books haven't charged yet", () => {
    const text = words(letter({ owed: 340, interest: { amount: 40, chargedOn: at(31, 12, 2026) } }));
    assert.match(text, /₹340\.00 as on 25\/12\/2026, with the interest of the month up to that day, which the books charge on 31\/12\/2026\. This letter holds/);
  });
  it("is said for this flat only when another flat in the same name owes", () => {
    const of = (owed) => words(letter({ owed, thisFlatOnly: true }));
    assert.match(of(0), /Bharat Demo owes the society nothing for flat A - 102 as on 25\/12\/2026\./);
    assert.match(of(6663), /owes the society ₹6,663\.00 for flat A - 102 as on 25\/12\/2026\. This letter holds only when that is paid\./);
    assert.match(of(null), /Owed to the society for flat A - 102 as on 25\/12\/2026/);
    assert.match(words(letter({ thisFlatOnly: true, member: { ...bharat, wing: "", flatNumber: "" } })), /owes the society nothing as on/, "no flat to name");
  });
  it("is a line to fill in when the books don't know", () => {
    const paper = letter({ owed: null });
    assert.ok(paper.lines.some((l) => l.kind === "fill" && /Owed to the society as on 25\/12\/2026/.test(l.label)));
    assert.doesNotMatch(words(paper), /nothing/);
  });
});

describe("what isn't known", () => {
  it("is a line to fill in", () => {
    const paper = letter({ member: { ...bharat, register: null }, holder: null, askedOn: null, decided: { no: "", date: null }, loan: null });
    assert.deepEqual(Object.entries(facts(paper)).filter(([, v]) => !v).map(([k]) => k), ["Outward no.", "No. in the register of members", "Share certificate no.", "Shares", "Asked for on"]);
    assert.match(words(paper), /resolution no\. _+ of _+\./);
    assert.ok(paper.lines.some((l) => l.kind === "fill" && /^Loan on the flat/.test(l.label)));
  });
  it("leaves the numbers of the shares open when only their count is known", () => {
    const some = { ...bharat, register: { shares: 10, shareValue: 500 } };
    assert.match(facts(letter({ member: some, holder: some })).Shares, /^10, nos\. _+ to _+$/);
  });
  it("leaves the shares out of a letter for rent, where they don't matter", () => {
    const paper = letter({ purpose: "rent", holder: null, loan: null });
    assert.equal("Shares" in facts(paper), false);
    assert.doesNotMatch(words(paper), /Loan on the flat/);
  });
});

describe("the shares, a loan and an urgent letter", () => {
  it("say in whose name the shares still are", () => {
    const seller = { ...bharat, id: "s", name: "Dinesh Demo" };
    assert.equal(facts(letter({ holder: seller }))["Share certificate no."], "2, in the name of Dinesh Demo");
  });
  it("name the loan, which must be cleared before a sale", () => {
    const loan = { lender: "First Sample Bank", amount: 1000000 };
    assert.match(words(letter({ loan })), /papers show a loan on this flat: First Sample Bank, ₹10,00,000\.00\./);
    assert.match(words(letter({ loan: { lender: "", amount: null } })), /a loan on this flat: _+, ₹_+\./);
    assert.equal(usualConditions("sale", loan).length, usualConditions("sale", "none").length + 1);
  });
  it("leave the decision to the next meeting when it is urgent", () => {
    const text = words(letter({ decided: "later" }));
    assert.match(text, /because it is urgent; the managing committee confirms it at its next meeting/);
    assert.doesNotMatch(text, /resolution/);
  });
});

describe("the committee's resolution", () => {
  it("is one on a letter for the same purpose", () => {
    const sale = "No objection to the sale of flat A-102 by Bharat Demo";
    assert.deepEqual(PURPOSES.map(({ key }) => decidesOn(key, sale)), [true, false, false, false]);
    assert.deepEqual(PURPOSES.map(({ key }) => decidesOn(key, "To give Bharat Demo an NOC to mortgage flat A-102 for a loan")), [false, true, false, false]);
    assert.deepEqual(PURPOSES.map(({ key }) => decidesOn(key, "N.O.C. to Bharat Demo for a leave and licence agreement")), [false, false, true, false]);
    assert.deepEqual(PURPOSES.map(({ key }) => decidesOn(key, "No-objection to repairs in the kitchen of A-102")), [false, false, false, true]);
  });
  it("is not one on something else", () => {
    assert.ok(PURPOSES.every(({ key }) => !decidesOn(key, "To transfer flat A-102 to Charu Demo")));
  });
});

describe("the days to answer", () => {
  it("are 30 for the decision and 15 more for the answer", () => {
    assert.deepEqual(timeLimits(at(10, 12, 2026)), { decide: at(9, 1, 2027), tell: at(24, 1, 2027) });
  });
  it("run from the decision once it is taken", () => {
    assert.equal(timeLimits(at(10, 12, 2026), at(20, 12, 2026)).tell, at(4, 1, 2027));
  });
});
