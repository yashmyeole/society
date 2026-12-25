// The audit file (src/lib/auditFile.ts): which papers a society hands to its
// auditor, what is left out because the books show nothing of it, what is
// marked by hand, and the index both sides sign. All names are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { headKey } from "../../src/lib/accounts.ts";
import { auditFile, auditIndexPaper, countPapers, inWords, marksOf, standingOf } from "../../src/lib/auditFile.ts";
import { papersXml } from "../../src/lib/paper.ts";
import { normaliseSociety } from "../../src/lib/society.ts";
import { societyRecords } from "../../src/lib/societyRecords.ts";
import { accountsOfYear, statementsOfYear } from "../../src/lib/yearBooks.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const NOW = at(1, 9, 2024);
const members = [
  { id: "a", name: "Asha Demo", wing: "A", flatNumber: "1" },
  { id: "b", name: "Bharat Demo", wing: "A", flatNumber: "2" },
];
const demands = { h1: { name: "Maintenance", frequency: "yearly", mode: "same", amount: 1200, incomeHead: "Member Contribution A/C", order: 0 } };
const paid = (id, memberId, amount, more = {}) => ({
  id, date: at(10, 5, 2023), amount, transactionType: "income", type: "credit", memberId, incomeType: "Member Contribution A/C", paymentMethod: "bank", receiptNumber: id, ...more,
});
const spent = (id, amount, expenseType, more = {}) => ({ id, date: at(20, 5, 2023), amount, transactionType: "expense", type: "debit", expenseType, paymentMethod: "bank", ...more });
const plainEntries = [paid("1", "a", 1200), paid("2", "b", 1200), spent("3", 900, "Electric Bill")];

const inputOf = ({ year = {}, entries = plainEntries, people = members, setup = {}, records = {}, fds = [], society = {}, now = NOW } = {}) => {
  const y = { id: "y", year: "2023-2024", bankOpeningBalance: 5000, demands, ...year };
  return {
    data: { society: normaliseSociety({ name: "Sample Society", ...society }), year: y, members: people, transactions: entries, fds },
    chart: setup,
    accounts: accountsOfYear(y, entries, statementsOfYear(y, people, entries), setup, now),
    records: societyRecords({ records }),
  };
};
const fileOf = (given) => auditFile(inputOf(given));
const papersOf = (file) => file.folders.flatMap((f) => f.papers);
const ids = (file) => papersOf(file).map((p) => p.id);
const named = (file, id) => papersOf(file).find((p) => p.id === id)?.name;

/** A society with a bit of everything. */
const full = {
  year: {
    cashOpeningBalance: 300,
    openingBalances: {
      pump: { account: "custom:pump", amount: 4000 },
      loan: { account: "custom:loan", amount: 9000 },
      sf: { account: "fund:sf", amount: 3000 },
      fd: { account: "investments", amount: 5000 },
    },
    journals: { unpaid: { date: at(31, 3, 2024), narration: "Unpaid", lines: [{ account: "exp:Water Bill", debit: 260, credit: 0 }, { account: "payables", debit: 0, credit: 260 }] } },
    budget: { lines: { "exp%3AElectric%20Bill": 1000 } },
  },
  setup: {
    funds: { sf: { name: "Sinking Fund", kind: "sinking" } },
    heads: { [headKey("expense", "Building Repair Expenses")]: "fund:sf" },
    custom: { pump: { name: "Water pump", side: "asset", fixed: true, rate: 10 }, loan: { name: "Loan from First Sample Bank", side: "liability" } },
  },
  entries: [
    paid("1", "a", 1200, { paymentMethod: "cash" }),
    spent("3", 900, "Sweeper Salary"),
    spent("4", 700, "Lift Maintenance", { tdsAmount: 14 }),
    spent("5", 500, "Building Repair Expenses"),
    spent("6", 100, "Honorarium"),
  ],
  people: [
    { ...members[0], register: { memberNo: 1, shares: 10, shareValue: 500 } },
    { ...members[1], exitDate: at(1, 10, 2023), nextMemberId: "c" },
    { id: "c", name: "Charu Demo", wing: "A", flatNumber: "2", joinDate: at(1, 10, 2023), previousMemberId: "b" },
    { id: "d", name: "Dinesh Demo", wing: "A", flatNumber: "3", joinDate: at(1, 10, 2021), previousMemberId: "x" },
  ],
  fds: [{ id: "f", bank: "First Sample Bank", number: "41", principal: 5000, rate: 7, startDate: at(1, 7, 2021), maturityDate: at(1, 7, 2025), payout: "payout", status: "active" }],
  society: { gstin: "27AAAAA0000A1Z5" },
};

describe("which papers are asked for", () => {
  it("leaves out what the books show nothing of, and says so", () => {
    const file = fileOf();
    const has = new Set(ids(file));
    for (const id of ["cashSlip", "cashHolder", "staff", "recovery", "writeOff", "transfers", "funds", "deposits", "fundUse", "loan", "assets", "assetCheck", "tds", "gst", "unpaid", "journals", "honorarium"]) {
      assert.ok(!has.has(id), id);
    }
    for (const id of ["accounts", "books", "bankStatements", "bankCertificates", "bills", "slips", "deed", "insurance", "generalMeetings", "byelaws"]) assert.ok(has.has(id), id);
    assert.deepEqual(file.leftOut, ["loan", "staff of the society's own", "lift"]);
    assert.equal(named(file, "safety"), "Safety papers: structural audit and fire");
    assert.ok(!file.folders.some((f) => f.name === "Funds and deposits"), "no empty folder");
    assert.deepEqual(file.folders.map((f) => f.no), [0, 1, 2, 3, 4, 5, 6, 8, 9, 10], "a folder keeps its number");
  });
  it("asks for the rest as soon as the books have it", () => {
    const file = fileOf(full);
    const has = new Set(ids(file));
    for (const id of ["cashSlip", "cashHolder", "staff", "recovery", "transfers", "funds", "deposits", "fundUse", "loan", "assets", "assetCheck", "tds", "gst", "unpaid", "journals", "honorarium"]) assert.ok(has.has(id), id);
    assert.deepEqual(file.leftOut, []);
    assert.equal(named(file, "safety"), "Safety papers: structural audit, fire and lift");
    assert.equal(named(file, "transfers"), "Transfer papers of A - 2", "only the flat that changed hands in the year");
    assert.equal(named(file, "fundUse"), "Resolution for money spent from Sinking Fund");
    assert.equal(named(file, "funds"), "Statement of each fund, list of deposits");
    assert.equal(named(file, "deposits"), "Fixed deposit receipts (1)");
    assert.equal(named(file, "cashSlip"), "Cash counted on 31/03/2024: signed slip");
  });
  it("asks for no resolution when a fund only gave a receipt back, such as last year's returned cheque", () => {
    const back = { id: "9", date: at(20, 4, 2023), amount: 2500, transactionType: "income", type: "debit", incomeType: "Transfer Fee", paymentMethod: "cheque", bounceOf: "last year's" };
    const file = fileOf({ entries: [...plainEntries, back] });
    assert.deepEqual([ids(file).includes("funds"), ids(file).includes("fundUse")], [true, false]);
    // Money was spent from it as well.
    const heads = { [headKey("expense", "Building Repair Expenses")]: "reserve:Transfer Fee" };
    assert.match(named(fileOf({ entries: [...plainEntries, back, spent("5", 500, "Building Repair Expenses")], setup: { heads } }), "fundUse"), /^Resolution for money spent from .*Transfer Fee$/);
  });
  it("asks for the staff list when the name of an expense leaves it open, and for the papers of borrowings", () => {
    const entries = [spent("3", 900, "Watchman Charges")];
    const setup = { custom: { l: { name: "Borrowings from Demo Bank", side: "liability" } } };
    const file = fileOf({ entries, setup, year: { openingBalances: { l: { account: "custom:l", amount: 9000 } } } });
    assert.ok(ids(file).includes("staff") && ids(file).includes("loan"));
    assert.deepEqual(file.leftOut, ["lift"]);
  });
  it("asks for the resolution when dues are written off", () => {
    const memberDues = { a: { writeOffs: { w: { date: at(1, 2, 2024), lines: [{ account: "exp:Dues written off", amount: 500 }] } } } };
    assert.ok(ids(fileOf({ year: { memberDues } })).includes("writeOff"));
  });
  it("goes by what the society's own details say", () => {
    const facts = (more) => fileOf({ records: { facts: more } });
    const file = facts({ staff: "Dinesh Demo, watchman", liftOn: at(1, 6, 2023), title: "applied" });
    assert.ok(ids(file).includes("staff"));
    assert.deepEqual(file.leftOut, ["loan"]);
    assert.equal(named(file, "deed"), "Application for deemed conveyance");
    assert.equal(named(facts({ title: "lease" }), "deed"), "Lease deed, property card");
    assert.equal(named(facts({}), "deed"), "Conveyance or lease deed, property card");
  });
  it("prints registers and the budget once they are entered, and has them marked by hand until then", () => {
    const of = (file, id) => papersOf(file).find((p) => p.id === id);
    for (const [id, path] of [["members", "/registers"], ["shares", "/registers"], ["budget", "/budget"]]) {
      assert.equal(of(fileOf(full), id).path, path);
      assert.deepEqual([of(fileOf(), id).path, of(fileOf(), id).help.path], [undefined, path]);
    }
  });
  it("can't leave out anything in a year without entries", () => {
    const file = fileOf({ year: { bankOpeningBalance: 0, demands: {} }, entries: [], people: [] });
    const has = new Set(ids(file));
    for (const id of ["cashSlip", "bankStatements", "staff", "assets"]) assert.ok(has.has(id), id);
    assert.deepEqual(file.leftOut, ["loan"]);
  });
  it("is empty without a year", () => {
    const input = inputOf();
    assert.deepEqual(auditFile({ ...input, data: { ...input.data, year: null } }), { folders: [], leftOut: [], printed: false });
  });
  it("gives each paper an id of its own, a question, and a page that exists", () => {
    const papers = papersOf(fileOf(full));
    assert.equal(new Set(papers.map((p) => p.id)).size, papers.length);
    const pages = new URL("../../src/app/society/[id]/year/[yearId]", import.meta.url).pathname.replace(/%5B/g, "[").replace(/%5D/g, "]");
    const listed = readFileSync(`${pages}/papers/page.tsx`, "utf8") + readFileSync(`${pages}/layout.tsx`, "utf8");
    papers.forEach((p) => {
      assert.ok(p.question, p.id);
      assert.match(p.id, /^[a-zA-Z]+$/);
      const path = (p.path || p.help?.path || "/accounts").split("?")[0];
      assert.ok(existsSync(`${pages}${path}/page.tsx`) || listed.includes(`"${path}"`), path);
      assert.ok(!(p.path && p.help), "either printed here or not");
    });
  });
});

describe("what is in the file", () => {
  const records = { papers: { "2023-2024": { lastReport: "in", internalAudit: "none", bills: "in" }, "2022-2023": { deed: "in" } } };
  const input = inputOf({ records });
  const { folders } = auditFile(input);
  const marks = marksOf(input.records, "2023-2024");
  const paper = (id) => papersOf({ folders }).find((p) => p.id === id);
  it("is what was marked for that year, and what the app prints", () => {
    assert.deepEqual(marks, { lastReport: "in", internalAudit: "none", bills: "in" });
    assert.deepEqual(marksOf(input.records, "2024-2025"), {});
    assert.equal(standingOf(paper("lastReport"), marks, true), "in");
    assert.equal(standingOf(paper("internalAudit"), marks, true), "none");
    assert.equal(standingOf(paper("deed"), marks, true), "open", "last year's answer isn't this year's");
    assert.equal(standingOf(paper("accounts"), marks, true), "in");
  });
  it("has nothing from the app before the year is over, or while nothing is entered", () => {
    assert.equal(auditFile(input).printed, true);
    assert.equal(fileOf({ now: at(1, 2, 2024) }).printed, false);
    assert.equal(fileOf({ entries: [], people: [], year: { demands: {} } }).printed, false);
    assert.equal(standingOf(paper("accounts"), marks, false), "open");
    assert.equal(standingOf(paper("bills"), marks, false), "in");
  });
  it("is counted", () => {
    const papers = papersOf({ folders });
    const printed = papers.filter((p) => p.path).length;
    assert.deepEqual(countPapers(folders, marks, true), { in: printed + 2, none: 1, open: papers.length - printed - 3 });
    assert.deepEqual(countPapers(folders, marks, false), { in: 2, none: 1, open: papers.length - 3 });
  });
});

describe("the index on paper", () => {
  const records = { papers: { "2023-2024": { lastReport: "in", internalAudit: "none" } } };
  const input = inputOf({ ...full, records, year: { ...full.year, auditor: { name: "CA Dinesh Demo", firm: "Demo & Co.", place: "" } } });
  const index = auditIndexPaper(input);
  const table = index.lines.find((l) => l.kind === "table").table;
  const row = (no) => table.rows.find((r) => r[1] === no);
  it("numbers the papers folder by folder", () => {
    assert.deepEqual(row("1.3"), ["", "1.3", "Last year's audit report", "Form 1: 6", "Given"]);
    assert.deepEqual([row("1.1")[0], row("1.1")[4]], ["1 Auditor and last audit", "Still to come"]);
    assert.equal(row("1.6")[4], "Not needed");
    assert.equal(table.rows.length, papersOf(auditFile(input)).length);
    assert.match(table.notes[0], /^☐ Printed from the app: \d+, to be ticked when they are handed over\. Given: 1\. Still to come: \d+\. Not needed: 1\.$/);
  });
  it("leaves what the app prints to be ticked by hand: both sides sign for it", () => {
    const printed = papersOf(auditFile(input)).filter((p) => p.path);
    assert.equal(table.rows.filter((r) => r[4] === "☐").length, printed.length);
    const early = auditIndexPaper(inputOf({ ...full, records, now: at(1, 2, 2024) })).lines.find((l) => l.kind === "table").table;
    assert.ok(early.rows.every((r) => r[4] !== "☐") && early.notes[0].startsWith("Given: 1. "), "nothing is printed before the year is over");
  });
  it("has room for both signatures, with the auditor's name where it is known", () => {
    const { places } = index.lines.find((l) => l.kind === "sign");
    assert.deepEqual(places.map((p) => [p.above[0], p.name]), [["Handed over by", "Secretary or Treasurer"], ["Received by the auditor", "CA Dinesh Demo"]]);
    assert.ok(places.every((p) => p.below[0].startsWith("Date:")));
    const { places: unknown } = auditIndexPaper(inputOf()).lines.find((l) => l.kind === "sign");
    assert.equal(unknown[1].name, "Auditor");
  });
  it("asks for a date only while something is still to come", () => {
    const { folders } = auditFile(input);
    assert.ok(index.lines.some((l) => l.kind === "fill"));
    const all = Object.fromEntries(papersOf({ folders }).map((p) => [p.id, "in"]));
    assert.ok(!auditIndexPaper(input, all).lines.some((l) => l.kind === "fill"));
  });
  it("opens in Word", () => {
    const xml = papersXml([index]);
    assert.ok(!/undefined|NaN|\[object/.test(xml));
    assert.ok(xml.includes("Papers for the auditor"));
  });
});

it("names things in one sentence", () => {
  assert.equal(inWords([]), "");
  assert.equal(inWords(["A-1"]), "A-1");
  assert.equal(inWords(["A-1", "A-2", "B-1"]), "A-1, A-2 and B-1");
});
