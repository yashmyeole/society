// The auditor's details under the statements (src/lib/auditor.ts), and the
// places to sign in the Word and Excel files. All names are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { auditorDetails, auditorLines, udinProblem } from "../../src/lib/auditor.ts";
import { documentXml } from "../../src/lib/docx.ts";
import { signatureColumns } from "../../src/lib/tableExcel.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();

describe("the auditor's details", () => {
  it("are nothing while the form is empty", () => {
    assert.equal(auditorDetails(null), null);
    assert.equal(auditorDetails({ firm: " ", name: "", date: null }), null);
    assert.deepEqual(auditorLines(null), { above: [], name: "Auditor", below: [] });
  });
  it("of a chartered accountant's firm", () => {
    const d = auditorDetails({ firm: "Sample & Co.", firmNo: "000001W", name: "Asha Demo", capacity: "Chartered Accountant", number: "000002", udin: "26 000002 abcdef1234", place: "Pune", date: at(10, 7, 2026) });
    assert.equal(d.udin, "26000002ABCDEF1234");
    assert.deepEqual(auditorLines(d), {
      above: ["As per our report of even date", "For Sample & Co.", "Firm regn. no. 000001W"],
      name: "Asha Demo",
      below: ["Chartered Accountant", "Membership no. 000002", "UDIN 26000002ABCDEF1234", "Pune, 10/07/2026"],
    });
  });
  it("of an auditor on the Registrar's panel", () => {
    const lines = (more) => auditorLines(auditorDetails({ name: "Asha Demo", capacity: "Government Certified Auditor", ...more })).below;
    assert.deepEqual(lines({ number: "77" }), ["Government Certified Auditor", "Panel no. 77"]);
    assert.deepEqual(lines({ number: "Panel No. A-77" }), ["Government Certified Auditor", "Panel No. A-77"]);
  });
  it("without a name: what they are stands there", () => {
    assert.deepEqual(auditorLines(auditorDetails({ capacity: "Departmental Auditor" })), { above: [], name: "Departmental Auditor", below: [] });
  });
  it("tell a UDIN that can't be right", () => {
    assert.equal(udinProblem(""), "");
    assert.equal(udinProblem("26000002ABCDEF1234"), "");
    assert.match(udinProblem("26000002ABCDEF123"), /18 letters and digits/);
  });
});

describe("the places to sign", () => {
  it("share a table's columns by their widths, and use them all", () => {
    assert.deepEqual(signatureColumns([14, 34, 14, 14, 14, 34, 14, 14], 4), [[1, 2], [3, 4], [5, 6], [7, 8]]);
    assert.deepEqual(signatureColumns([34, 14, 34, 14], 4), [[1, 1], [2, 2], [3, 3], [4, 4]]);
    for (const widths of [[40, 5, 5, 5, 5], [5, 5, 5, 5, 40], [10, 10, 10, 10, 10, 10]]) {
      const spans = signatureColumns(widths, 4);
      assert.equal(spans[0][0], 1);
      assert.equal(spans.at(-1)[1], widths.length);
      spans.forEach(([from, to], i) => assert.ok(from <= to && (i === 0 || from === spans[i - 1][1] + 1), JSON.stringify(spans)));
    }
  });
  it("are a table of their own in Word, without lines", () => {
    const sign = (name) => ({ above: [], name, below: [] });
    const xml = documentXml([{ sheet: "S", title: ["Sample Society"], columns: [{ header: "A" }], rows: [["x"]], signatures: [sign("Auditor"), sign("Treasurer")] }]);
    assert.equal(xml.match(/<w:tbl>/g).length, 2);
    const last = xml.slice(xml.lastIndexOf("<w:tbl>"));
    assert.ok(!last.slice(0, last.indexOf("</w:tbl>")).includes("tblBorders"));
    assert.match(last, /Auditor[\s\S]*Treasurer/);
    // Word needs a paragraph after a table that ends a document.
    assert.match(last.slice(last.indexOf("</w:tbl>")), /^<\/w:tbl><w:p>/);
  });
});
