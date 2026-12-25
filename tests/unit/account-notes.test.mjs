// Notes to the accounts (src/lib/accountNotes.ts) and the page count of the
// full report (src/lib/yearEndReport.ts). Every figure is made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { noteLines, notesTable, readyNotes, toggleNote } from "../../src/lib/accountNotes.ts";
import { buildAccounts } from "../../src/lib/accounts.ts";
import { signaturePlaces } from "../../src/lib/finalStatements.ts";
import { pagesToPrint } from "../../src/lib/yearEndReport.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const books = (opening, chart = {}) =>
  buildAccounts({ yearStart: at(1, 4, 2020), yearEnd: at(1, 4, 2021), now: at(1, 6, 2021), bankOpening: 500, cashOpening: 0, transactions: [], statements: new Map(), demands: [], chart, opening, journals: {} });

describe("the notes to the accounts", () => {
  it("are one to a line, without empty lines and spare spaces", () => {
    assert.deepEqual(noteLines("  First note. \n\n Second   note.\n"), ["First note.", "Second note."]);
    [undefined, null, "", " \n "].forEach((nothing) => assert.deepEqual(noteLines(nothing), []));
  });

  it("offer sentences about assets and deposits only where the society has some", () => {
    const plain = readyNotes(books({}), {});
    assert.ok(plain.some((n) => /accrual/.test(n)) && plain.some((n) => /contingent liabilities/.test(n)));
    assert.ok(!plain.some((n) => /Fixed assets|fixed deposits/.test(n)));

    const chart = { custom: { p: { name: "Pump", side: "asset", fixed: true, rate: 15 } } };
    const some = readyNotes(books({ a: { account: "custom:p", amount: 90 }, b: { account: "investments", amount: 400 } }, chart), chart, { "custom:p": 15 });
    assert.ok(some.some((n) => /written-down value/.test(n)));
    assert.ok(some.some((n) => /counted when the bank pays it/.test(n)));
    const accrued = readyNotes(books({ b: { account: "investments", amount: 400 }, c: { account: "accruedIncome", amount: 7 } }), {});
    assert.ok(accrued.some((n) => /counted in the year it is earned/.test(n)));
    assert.equal(new Set(some).size, some.length);
  });

  it("a ready sentence goes in and out without touching what was typed", () => {
    const typed = "A claim of the contractor for ₹90 is in court.";
    const both = toggleNote(typed, "Ready.");
    assert.equal(both, `${typed}\nReady.`);
    assert.equal(toggleNote(both, "Ready."), typed);
    assert.equal(toggleNote("", "Ready."), "Ready.");
  });

  it("go to Word and Excel numbered, with the places to sign", () => {
    const table = notesTable(["One.", "Two."], ["Test society", "Notes"], signaturePlaces("Test society", null));
    assert.deepEqual(table.rows, [["1", "One."], ["2", "Two."]]);
    assert.deepEqual(table.signatures.map((p) => p.name), ["Auditor", "Chairman", "Secretary", "Treasurer"]);
    assert.deepEqual(table.signatures[2].above, ["For Test society"]);
    assert.equal(notesTable([], ["Test society"], undefined), null);
  });
});

describe("the page count of the full report", () => {
  it("each ledger on a page of its own, or one after the other", () => {
    const parts = [{ pieces: [58], perPage: 66 }, { pieces: [20] }, { pieces: [4, 4, 40], paged: true }];
    assert.equal(pagesToPrint(parts, true), 1 + 1 + 4, "the long ledger takes two pages");
    assert.equal(pagesToPrint(parts, false), 1 + 1 + 2);
    assert.equal(pagesToPrint([], true), 0);
  });
});
