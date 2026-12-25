// Letters and forms (paper.ts), in Word as on the page, and the letter that
// asks a bank to certify its balances (bankLetter.ts). All made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { bankLetters } from "../../src/lib/bankLetter.ts";
import { papersXml } from "../../src/lib/paper.ts";
import { normaliseSociety } from "../../src/lib/society.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const society = normaliseSociety({ name: "Sample Society", registrationNo: "X/1", bankName: "First Sample Bank, Main Road", bankAccountNumber: "0001" });
const deposit = (id, bank, more = {}) => ({ id, bank, number: `R${id}`, principal: 5000, rate: 7, startDate: at(1, 6, 2021), maturityDate: at(1, 6, 2022), payout: "cumulative", status: "active", ...more });
const input = {
  society,
  asOf: at(31, 3, 2022),
  written: at(4, 4, 2022),
  accounts: [{ id: "main", name: "Bank", number: "", balance: 7300 }],
  deposits: [deposit("1", "First Sample Bank"), deposit("2", "Second Demo Bank")],
};
const table = (paper) => paper.lines.find((l) => l.kind === "table").table;

describe("the letter to the bank", () => {
  it("is one for each bank, with all the society has there", () => {
    const [first, second, ...more] = bankLetters(input);
    assert.equal(more.length, 0);
    assert.match(first.lines[0].text, /The Branch Manager\nFirst Sample Bank, Main Road$/);
    assert.deepEqual(table(first).rows.map((r) => [r[0], r[1], r[3]]), [["Account", "0001", 7300], ["Fixed deposit", "R1", 5000]]);
    assert.match(second.lines[0].text, /Second Demo Bank$/);
    assert.deepEqual(table(second).rows.map((r) => r[1]), ["R2"]);
  });
  it("keeps two accounts of one bank together, and leaves room for a bank without a name", () => {
    const accounts = [{ id: "main", name: "Demo Bank", number: "1", balance: 10 }, { id: "b", name: "Demo Bank savings", number: "2", balance: 20 }];
    assert.equal(bankLetters({ ...input, accounts, deposits: [] }).length, 1);
    const unnamed = bankLetters({ ...input, society: { ...society, bankName: "" }, deposits: [] });
    assert.match(unnamed[0].lines[0].text, /_{10}/);
  });
  it("tells banks apart whose names are typed in Marathi", () => {
    const accounts = [{ id: "main", name: "नमुना बँक", number: "1", balance: 10 }, { id: "b", name: "दुसरी बँक", number: "2", balance: 20 }];
    const letters = bankLetters({ ...input, accounts, deposits: [deposit("1", "दुसरी बँक, मुख्य शाखा")] });
    assert.deepEqual(letters.map((l) => table(l).rows.map((r) => r[1])), [["1"], ["2", "R1"]]);
  });
});

describe("papers in Word", () => {
  const paper = (more = {}) => ({ society, title: "Notice", lines: [{ kind: "text", text: "First & last" }], ...more });
  const starts = (xml) => (xml.match(/<w:p>|<w:tbl>|<w:tr>|<w:tc>/g) || []).length;
  const ends = (xml) => (xml.match(/<\/w:p>|<\/w:tbl>|<\/w:tr>|<\/w:tc>/g) || []).length;
  it("has the society's name, every kind of line, and closes what it opens", () => {
    const xml = papersXml([
      paper({
        subtitle: "Date: 04/04/2022",
        lines: [
          { kind: "text", text: "First & last" },
          { kind: "heading", text: "Agenda" },
          { kind: "list", items: ["Accounts", "Auditor"], numbered: true },
          { kind: "facts", rows: [["Flat", "1"], ["Signed on", ""]] },
          { kind: "table", table: { sheet: "x", title: ["Dues"], columns: [{ header: "Flat" }, { header: "₹", money: true }], rows: [["1", 25.5]], notes: ["A note"] } },
          { kind: "fill", label: "Reason", lines: 2 },
          { kind: "gap", as: "cut" },
          { kind: "sign", places: ["Secretary", { above: ["For the bank"], name: "Manager", below: ["Seal"] }] },
        ],
      }),
    ]);
    for (const words of ["Sample Society", "Regd. No. X/1", "Notice", "Date: 04/04/2022", "First &amp; last", "1.  Accounts", "2.  Auditor", "Flat: 1", "Signed on: ____", "25.50", "A note", "Reason ____", "Secretary", "Seal"])
      assert.ok(xml.includes(words), words);
    assert.equal(starts(xml), ends(xml));
  });
  it("lays each paper the way it needs, on a page of its own", () => {
    const xml = papersXml([paper({ landscape: true }), paper()]);
    assert.equal((xml.match(/<w:sectPr>/g) || []).length, 2);
    assert.ok(xml.indexOf('w:orient="landscape"') > 0 && xml.indexOf('w:orient="landscape"') === xml.lastIndexOf('w:orient="landscape"'));
    assert.ok(!papersXml([paper({ noHead: true })]).includes("Sample Society"));
  });
});
