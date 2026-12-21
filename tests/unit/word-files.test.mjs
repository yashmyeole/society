import { test } from "node:test";
import assert from "node:assert";
import { crc32 as nodeCrc32 } from "node:zlib";
import { buildWordFile, crc32, documentXml, wordAmount, zipFiles } from "../../src/lib/docx.ts";
import { sampleReportTables } from "../../src/lib/sampleReport.ts";

/** The files of a stored (uncompressed) zip, read from its central directory. */
function unzip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  assert.strictEqual(view.getUint32(end, true), 0x06054b50, "end of central directory");
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const files = {};
  for (let i = 0; i < count; i++) {
    assert.strictEqual(view.getUint32(at, true), 0x02014b50, "central directory entry");
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    assert.strictEqual(view.getUint32(local, true), 0x04034b50, `local header of ${name}`);
    const start = local + 30 + view.getUint16(local + 26, true);
    const data = bytes.subarray(start, start + size);
    assert.strictEqual(crc, nodeCrc32(data), `checksum of ${name}`);
    files[name] = new TextDecoder().decode(data);
    at += 46 + nameLength;
  }
  return files;
}

test("word files: the zip is valid and its checksums are right", () => {
  const text = "Green Park – ₹ 1,000";
  assert.strictEqual(crc32(new TextEncoder().encode(text)), nodeCrc32(Buffer.from(text)));
  const files = unzip(zipFiles([{ name: "a.txt", data: text }, { name: "b/c.xml", data: "<x/>" }]));
  assert.deepStrictEqual(files, { "a.txt": text, "b/c.xml": "<x/>" });
});

test("word files: a .docx has Word's parts, the tables and safe text", () => {
  const tables = [
    {
      sheet: "One",
      title: ["Society <A&B>", "Report"],
      columns: [{ header: "Name", width: 30 }, { header: "Amount (₹)", money: true }],
      rows: [["Asha", 123456.5], ["Ravi", -50], ["Bad\u0001char", null]],
      footer: [["Total", 123406.5]],
      notes: ["A note"],
    },
    { sheet: "Wide", title: ["Wide"], columns: Array.from({ length: 8 }, (_, i) => ({ header: `C${i}` })), rows: [] },
  ];
  const files = unzip(buildWordFile(tables, "Test"));
  assert.deepStrictEqual(Object.keys(files).sort(), [
    "[Content_Types].xml",
    "_rels/.rels",
    "docProps/core.xml",
    "word/_rels/document.xml.rels",
    "word/document.xml",
    "word/styles.xml",
  ]);
  const doc = files["word/document.xml"];
  assert.ok(doc.includes("Society &lt;A&amp;B&gt;"), "text is escaped");
  assert.ok(!doc.includes("\u0001"), "control characters are dropped");
  assert.ok(doc.includes(">1,23,456.50<") && doc.includes(">1,23,406.50<"), "amounts in Indian style");
  assert.ok(doc.includes('<w:color w:val="B91C1C"/>'), "minus amounts in red");
  assert.ok(doc.includes("<w:tblHeader/>"), "heading row repeats on each page");
  assert.strictEqual((doc.match(/<w:tbl>/g) || []).length, 2);
  assert.strictEqual((doc.match(/<w:sectPr>/g) || []).length, 2, "each report its own section (page)");
  assert.ok(doc.includes('w:orient="landscape"'), "wide tables turn the page");
  assert.ok(doc.endsWith("</w:body></w:document>"));
  assert.strictEqual(wordAmount(0), "0.00");
});

test("word files: the sample report adds up", () => {
  const [rp, dues, account, cash] = sampleReportTables();
  const sum = (rows, i) => rows.reduce((s, r) => s + (r[i] || 0), 0);
  assert.strictEqual(sum(rp.rows, 1), rp.footer[0][1]);
  assert.strictEqual(sum(rp.rows, 3), rp.footer[0][3]);
  assert.strictEqual(rp.footer[0][1], rp.footer[0][3], "receipts = payments");
  dues.rows.forEach(([flat, , opening, charged, paid, closing, status]) => {
    const balance = opening + charged - paid;
    assert.strictEqual(Math.abs(balance), closing, flat);
    assert.strictEqual(balance > 0 ? "Due" : balance < 0 ? "Advance" : "Nil", status, flat);
  });
  assert.deepStrictEqual([sum(dues.rows, 2), sum(dues.rows, 3), sum(dues.rows, 4)], dues.footer[0].slice(2, 5));
  let balance = account.rows[0][5];
  account.rows.slice(1).forEach((r) => {
    balance += (r[3] || 0) - (r[4] || 0);
    assert.strictEqual(r[5], balance, r[2]);
  });
  assert.strictEqual(balance, account.footer[0][5]);
  cash.rows.forEach(([what, open, received, paid, close]) => assert.strictEqual(open + received - paid, close, what));
  assert.ok(documentXml([rp]).includes("SAMPLE"));
});
