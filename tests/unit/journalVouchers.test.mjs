// Journal vouchers (journalVouchers.ts): one for each adjustment of the year
// and each member's dues written off, numbered by date, two on a page where
// they fit (paperPages.ts). All made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { journalVoucherPapers, journalVouchers } from "../../src/lib/journalVouchers.ts";
import { papersXml } from "../../src/lib/paper.ts";
import { PAGE_HEIGHT, linesHeight } from "../../src/lib/paperPages.ts";
import { normaliseSociety } from "../../src/lib/society.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const society = normaliseSociety({ name: "Sample Society", registrationNo: "X/1", address: "1 Demo Road\nSample Town" });
const chart = { funds: { sf: { name: "Sinking Fund" } }, custom: { pump: { name: "Water pump", side: "asset", group: "Fixed assets" } } };
const journal = (date, narration, lines, more = {}) => ({ date, narration, lines, ...more });
const dr = (account, debit, more = {}) => ({ account, debit, credit: 0, ...more });
const cr = (account, credit, more = {}) => ({ account, debit: 0, credit, ...more });
const journals = {
  b: journal(at(31, 3, 2026), "Audit fee for the year", [dr("exp:Audit Fee", 8000), cr("payables", 8000, { head: "exp:Audit Fee" })], { reverseNextYear: true, createdAt: 2 }),
  c: journal(at(31, 3, 2026), "Depreciation for the year on Water pump", [dr("exp:Depreciation", 1500.5), cr("custom:pump", 1500.5)], { createdAt: 3 }),
  a: journal(at(31, 3, 2026), "Insurance paid in advance for next year", [dr("prepaid", 3600), cr("exp:Insurance", 3600)], { reverseNextYear: true, createdAt: 1 }),
};
const writeOff = {
  date: at(30, 9, 2025),
  lines: [{ account: "fund:sf", amount: 700 }],
  meetingDate: at(14, 9, 2025),
  resolution: "6",
  certificate: "7/2025",
  approval: null,
  createdAt: 9,
};
const year = { journals, memberDues: { m1: { writeOffs: { w: writeOff } } } };
const accounts = {
  postings: [
    { date: at(1, 4, 2025), source: "entry", ref: "e", narration: "Receipt 1", lines: [] },
    { date: writeOff.date, source: "write-off", ref: "w", memberId: "m1", narration: "Dues written off – A-1 Asha Demo", lines: [{ account: "fund:sf", amount: 700 }, { account: "members", amount: -700 }] },
  ],
};

describe("journal vouchers", () => {
  it("are numbered by date, then in the order they were entered", () => {
    const vouchers = journalVouchers(year, accounts, chart);
    assert.deepEqual(
      vouchers.map((v) => [v.number, v.id, v.total]),
      [["JV-1", "w", 700], ["JV-2", "a", 3600], ["JV-3", "b", 8000], ["JV-4", "c", 1500.5]],
    );
    // The same again, whatever order the database gives them in.
    const turned = { ...year, journals: Object.fromEntries(Object.entries(journals).reverse()) };
    assert.deepEqual(journalVouchers(turned, accounts, chart), vouchers);
  });
  it("name the accounts as the society does, and say what goes on into next year", () => {
    const [off, prepaid, audit, worn] = journalVouchers(year, accounts, chart);
    assert.deepEqual(audit.lines.map((l) => [l.name, l.debit, l.credit]), [["Audit Fee", 8000, 0], ["Outstanding expenses and creditors – Audit Fee", 0, 8000]]);
    assert.equal(worn.lines[1].name, "Water pump");
    assert.equal(prepaid.next, "Turns around on 1 April");
    assert.equal(audit.next, "Unpaid: goes on into next year");
    assert.equal(worn.next, "");
    assert.equal(off.lines[0].name, "Sinking Fund");
  });
  it("say on what dues were written off; the rest is written by hand", () => {
    const [off, prepaid] = journalVouchers(year, accounts, chart);
    assert.equal(off.resolution, "General body meeting of 14/09/2025, no. 6");
    assert.equal(off.paper, "Auditor's certificate 7/2025");
    assert.equal(prepaid.resolution + prepaid.paper, "");
    const interest = { ...year, memberDues: { m1: { writeOffs: { w: { ...writeOff, interestOnly: true, certificate: "" } } } } };
    assert.deepEqual([journalVouchers(interest, accounts, chart)[0].resolution, journalVouchers(interest, accounts, chart)[0].paper], ["no. 6", ""]);
  });
  it("leave out what has no amounts, and there are none in a year without adjustments", () => {
    assert.deepEqual(journalVouchers({}, null, {}), []);
    assert.deepEqual(journalVouchers({ journals: { x: journal(at(1, 5, 2025), "Empty", []), y: { date: at(1, 5, 2025) } } }, null, {}), []);
  });
});

describe("the vouchers on paper", () => {
  const vouchers = journalVouchers(year, accounts, chart);
  const text = (paper) => papersXml([paper]);
  it("stand two on a page, each with the society's name and places to sign", () => {
    const papers = journalVoucherPapers(vouchers, society);
    assert.equal(papers.length, 2);
    for (const paper of papers) {
      assert.equal(paper.lines.filter((l) => l.kind === "sign").length, 2);
      assert.equal(paper.lines.filter((l) => l.kind === "gap" && l.as === "cut").length, 1);
      assert.ok(linesHeight(paper.lines) <= PAGE_HEIGHT);
    }
    const xml = text(papers[0]);
    for (const words of ["Sample Society", "Journal voucher JV-1 · 30/09/2025", "Sinking Fund Dr", "To Members", "Seven Hundred", "Auditor", "Supporting paper: ____"])
      assert.ok(xml.includes(words), words);
    assert.equal(xml.split("Sample Society").length - 1, 2);
  });
  it("one that is long has a page of its own", () => {
    const assets = Array.from({ length: 9 }, (_, i) => cr("custom:pump", 10 + i));
    const long = journalVouchers({ journals: { ...journals, d: journal(at(31, 3, 2026), "Depreciation for the year", [dr("exp:Depreciation", 126), ...assets], { createdAt: 4 }) } }, null, chart);
    const papers = journalVoucherPapers(long, society);
    assert.deepEqual(papers.map((p) => p.lines.filter((l) => l.kind === "sign").length), [2, 1, 1]);
  });
  it("one alone, for a society without a name or address", () => {
    const [paper] = journalVoucherPapers([vouchers[1]], normaliseSociety(null));
    assert.equal(paper.lines[0].text, "Society");
    assert.equal(paper.lines.filter((l) => l.kind === "text" && !l.text).length, 0);
  });
});
