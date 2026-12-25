// The statement of handing over charge (handover.ts): the books as at the end
// of one day, what is open then, and the pages that are each signed
// (paperPages.ts). All names and figures are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { activeEntries } from "../../src/lib/entries.ts";
import { booksOn, handoverOn, handoverPapers } from "../../src/lib/handover.ts";
import { normaliseDemands, normaliseInterest } from "../../src/lib/memberDues.ts";
import { owedOn } from "../../src/lib/noDues.ts";
import { papersXml } from "../../src/lib/paper.ts";
import { PAGE_HEIGHT, linesHeight, signedPages } from "../../src/lib/paperPages.ts";
import { normaliseSociety } from "../../src/lib/society.ts";
import { societyRecords } from "../../src/lib/societyRecords.ts";
import { accountsOfYear, statementsOfYear } from "../../src/lib/yearBooks.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const society = normaliseSociety({ name: "Sample Society", registrationNo: "X/1", bankName: "First Sample Bank", bankAccountNumber: "0001" });
const chart = { funds: { sf: { name: "Sinking Fund", kind: "sinking" } }, custom: { pump: { name: "Water pump", side: "asset", fixed: true } } };
const members = [
  { id: "m1", name: "Asha Demo", wing: "A", flatNumber: "1" },
  { id: "m2", name: "Bharat Demo", wing: "A", flatNumber: "2", exitDate: at(1, 10, 2025), nextMemberId: "m3" },
  { id: "m3", name: "Charu Demo", wing: "A", flatNumber: "2", joinDate: at(1, 10, 2025), previousMemberId: "m2", transferBalance: "carry" },
  { id: "m4", name: "Dinesh Demo", wing: "A", flatNumber: "10" },
];
const year = {
  id: "y",
  year: "2025-2026",
  cashOpeningBalance: 500,
  bankOpeningBalance: 10000,
  openingBalances: {
    fd: { account: "investments", amount: 50000 },
    sf: { account: "fund:sf", amount: 40000 },
    light: { account: "depositsPaid", amount: 1000 },
    pump: { account: "custom:pump", amount: 9000 },
  },
  memberDues: { m1: { openingDue: 600 }, m4: { openingDue: -1300 } },
  demands: { h1: { name: "Maintenance", frequency: "monthly", mode: "same", amount: 100, order: 0 } },
  issuedBills: {
    "2025-09": { at: at(1, 9, 2025), revision: 1, totals: {}, numbers: { m1: 1, m2: 2, m4: 3 }, count: 3, payable: 300 },
    "2026-02": { at: at(1, 2, 2026), revision: 1, totals: {}, numbers: { m1: 1, m3: 4 }, count: 2, payable: 300 },
  },
  journals: {
    a: { date: at(31, 3, 2026), narration: "Bill not received yet", reverseNextYear: true, createdAt: 2, lines: [{ account: "exp:Audit Fee", debit: 800, credit: 0 }, { account: "payables", debit: 0, credit: 800 }] },
    b: { date: at(30, 9, 2025), narration: "To the sinking fund", createdAt: 1, lines: [{ account: "exp:Transfer to Sinking Fund", debit: 300, credit: 0 }, { account: "fund:sf", debit: 0, credit: 300 }] },
  },
};
const entry = (id, date, amount, more) => ({ id, yearId: "y", date, amount, createdAt: date, ...more });
const receipt = (id, date, amount, no, memberId, more = {}) =>
  entry(id, date, amount, { transactionType: "income", type: "credit", incomeType: "Member Contribution A/C", receiptNumber: no, memberId, memberName: members.find((m) => m.id === memberId).name, paymentMethod: "cash", ...more });
const payment = (id, date, amount, head, more = {}) => entry(id, date, amount, { transactionType: "expense", type: "debit", expenseType: head, paymentMethod: "cheque", ...more });
const entries = [
  receipt("e1", at(10, 4, 2025), 300, "1", "m1"),
  receipt("e2", at(28, 9, 2025), 5000, "2", "m2", { paymentMethod: "cheque", chequeNumber: "11", clearedOn: at(3, 10, 2025) }),
  receipt("e3", at(15, 9, 2025), 50, "3", "m1", { cancelled: { at: at(15, 9, 2025) } }),
  receipt("e4", at(2, 11, 2025), 400, "4", "m1"),
  payment("p1", at(20, 9, 2025), 700, "Repair", { chequeNumber: "000199", clearedOn: at(5, 10, 2025), payee: "Demo Works", tdsAmount: 70 }),
  payment("p2", at(6, 10, 2025), 70, "TDS Paid", { paymentMethod: "bank" }),
  payment("p3", at(12, 12, 2025), 200, "Cleaning", { chequeNumber: "000101", receiptNumber: "V9", clearedOn: 0 }),
  entry("f1", at(1, 11, 2025), 50000, { transactionType: "income", type: "credit", incomeType: "F.D. Closed", paymentMethod: "bank" }),
];
const deposit = { id: "x", bank: "First Sample Bank", number: "R1", principal: 50000, rate: 7, startDate: at(1, 11, 2024), maturityDate: at(1, 11, 2025), payout: "payout", fundId: "sf", status: "closed", closedOn: at(1, 11, 2025) };
const data = {
  year,
  members,
  demands: normaliseDemands(year),
  interest: normaliseInterest(year.interest),
  transactions: activeEntries(entries),
  yearEntries: entries,
  previousTransactions: [],
  fds: [deposit],
};
const none = societyRecords({});
const inMiddle = handoverOn(data, chart, none, at(30, 9, 2025));
const atEnd = handoverOn(data, chart, none, at(31, 3, 2026));
const last = (h, what) => h.lastNumbers.find((n) => n.what === what).last;

describe("the books on the day the charge changes hands", () => {
  it("on the last day are the final accounts", () => {
    const whole = accountsOfYear(year, data.transactions, statementsOfYear(year, members, data.transactions), chart, at(1, 7, 2026));
    const { accounts } = booksOn(data, chart, at(31, 3, 2026));
    assert.ok(accounts.yearOver);
    assert.deepEqual([...accounts.balances].map(([id, r]) => [id, r.closing]), [...whole.balances].map(([id, r]) => [id, r.closing]));
    assert.equal(atEnd.cash, whole.balances.get("cash").closing);
    assert.equal(atEnd.banks[0].recon.booksBalance, whole.balances.get("bank").closing);
    assert.equal(atEnd.members.reduce((s, m) => s + m.due - m.advance, 0), whole.balances.get("members").closing);
  });
  it("in the middle of the year count only what there was till then", () => {
    assert.equal(inMiddle.cash, 800);
    const { recon } = inMiddle.banks[0];
    // The cheque of the member and the one to the contractor reach the bank in October.
    assert.deepEqual([recon.booksBalance, recon.unpresentedTotal, recon.uncreditedTotal, recon.expectedStatement], [14300, 700, 5000, 10000]);
    assert.deepEqual(inMiddle.members, [
      { flat: "A - 1", name: "Asha Demo", due: 900, interest: 0, advance: 0 },
      { flat: "A - 2", name: "Bharat Demo", due: 0, interest: 0, advance: 4400 },
      { flat: "A - 10", name: "Dinesh Demo", due: 0, interest: 0, advance: 700 },
    ]);
    for (const m of inMiddle.members) assert.equal(owedOn(data, members.find((x) => x.name === m.name).id, at(30, 9, 2025)), m.due - m.advance);
    // The transfer of 30 September is in the fund, the unpaid bill of March isn't owed yet.
    assert.deepEqual(inMiddle.funds, [{ name: "Sinking Fund", balance: 40300, deposits: 50000 }]);
    assert.deepEqual(inMiddle.owed, [{ what: "Deposits paid (electricity, water …)", amount: 1000 }, { what: "TDS payable to the government", amount: -70 }]);
    assert.deepEqual(inMiddle.assets, [{ name: "Water pump", amount: 9000 }]);
  });
  it("after a sale, the dues are the buyer's", () => {
    assert.deepEqual(atEnd.members.map((m) => [m.name, m.due - m.advance]), [["Asha Demo", 1100], ["Charu Demo", -3800], ["Dinesh Demo", -100]]);
  });
  it("say which bills are still to be paid, by what they are for", () => {
    assert.deepEqual(atEnd.owed.filter((o) => o.amount < 0), [{ what: "Bill to pay: Audit Fee – Bill not received yet", amount: -800 }]);
  });
  it("list the deposits held then, for the fund they belong to", () => {
    assert.deepEqual(inMiddle.deposits.map((d) => [d.fd.number, d.amount, d.heldFor]), [["R1", 50000, "Sinking Fund"]]);
    assert.deepEqual([atEnd.deposits, atEnd.depositsInBooks], [[], 0]);
  });
  it("show the deposits with the interest in the books, so that nothing is left to explain", () => {
    const fds = [{ ...deposit, startDate: at(1, 4, 2025), maturityDate: at(1, 4, 2028), payout: "cumulative", status: "active", closedOn: null }];
    const year = { ...data.year, journals: { ...data.year.journals, i1: { date: at(31, 3, 2026), narration: "", preset: "fd-interest", fdId: "x", lines: [{ account: "investments", debit: 3400, credit: 0 }, { account: "inc:F.D. Interest Received", debit: 0, credit: 3400 }] } } };
    const kept = { ...data, year, fds, transactions: data.transactions.filter((t) => t.id !== "f1"), yearEntries: data.yearEntries.filter((t) => t.id !== "f1") };
    const on = (d, m, y) => handoverOn(kept, chart, none, at(d, m, y));
    const h = on(31, 3, 2026);
    assert.deepEqual([h.deposits.map((d) => d.amount), h.depositsInBooks, h.depositInterest], [[53400], 53400, 3400]);
    assert.equal(h.funds.find((f) => f.name === "Sinking Fund").deposits, 53400);
    const xml = papersXml(handoverPapers(h, normaliseSociety({ name: "Sample Society" }), none, { from: "", to: "" }));
    const { table } = handoverPapers(h, normaliseSociety({ name: "Sample Society" }), none, { from: "", to: "" })
      .flatMap((p) => p.lines)
      .find((l) => l.kind === "table" && l.table.title[0]?.includes("Fixed deposits"));
    // The receipt says 50,000: who takes over compares it with the paper in hand.
    assert.deepEqual([table.columns.slice(2, 4).map((c) => c.header), table.rows[0].slice(1, 4), table.footer[0].slice(2, 4)], [
      ["On the receipt (₹)", "In the books, with interest (₹)"],
      ["R1", 50000, 53400],
      [50000, 53400],
    ]);
    assert.doesNotMatch(xml, /has to be explained/);
    // Before it was entered.
    assert.deepEqual([on(30, 9, 2025).deposits[0].amount, on(30, 9, 2025).depositInterest], [50000, 0]);
    assert.doesNotMatch(papersXml(handoverPapers(on(30, 9, 2025), normaliseSociety(null), none, { from: "", to: "" })), /with interest/);
  });
  it("aren't there for a day of another year", () => {
    assert.equal(handoverOn(data, chart, none, at(1, 4, 2026)), null);
    assert.equal(handoverOn(data, chart, none, at(31, 3, 2025)), null);
  });
});

describe("the last numbers used", () => {
  it("are those up to that day; a cancelled receipt used its number too", () => {
    assert.deepEqual(inMiddle.lastNumbers, [
      { what: "Receipt", last: "3" },
      { what: "Payment voucher", last: "" },
      { what: "Bill to members", last: "2025-26/09/003" },
      { what: "Journal voucher", last: "JV-1" },
      { what: "Cheque", last: "000199" },
    ]);
    assert.deepEqual([last(atEnd, "Receipt"), last(atEnd, "Payment voucher"), last(atEnd, "Bill to members"), last(atEnd, "Journal voucher")], ["4", "V9", "2025-26/02/004", "JV-2"]);
  });
  it("are of the cheque written last, not of the highest number", () => assert.equal(last(atEnd, "Cheque"), "000101"));
  it("are named after the bank where there are several", () => {
    const banks = { main: { name: "First Sample Bank" }, b1: { name: "Second Demo Bank", createdAt: 1 } };
    const more = [...entries, payment("p9", at(1, 5, 2025), 10, "Cleaning", { bankId: "b1", chequeNumber: "77" })];
    const h = handoverOn({ ...data, transactions: activeEntries(more), yearEntries: more }, { ...chart, banks }, none, at(30, 9, 2025));
    assert.deepEqual([last(h, "Cheque of First Sample Bank"), last(h, "Cheque of Second Demo Bank")], ["000199", "77"]);
  });
});

describe("what is still open", () => {
  it("are cheques on the way, tax to pay and deposits that end soon", () => {
    assert.deepEqual(inMiddle.open, [
      { what: "Payment not cleared yet", details: "20/09/2025, cheque 000199: Repair – Demo Works", amount: 700 },
      { what: "Deposit not credited yet", details: "28/09/2025, cheque 11: Bharat Demo (receipt 2)", amount: 5000 },
      { what: "Tax deducted (TDS), to be paid", details: "Deducted in September 2025: pay by 07/10/2025", amount: 70 },
      { what: "Fixed deposit that ends soon", details: "First Sample Bank, Receipt no. R1, 01/11/2024 to 01/11/2025", amount: 50000 },
    ]);
    assert.deepEqual(atEnd.open.map((o) => o.what), ["Payment not cleared yet"]);
  });
  it("are the auditor's remarks, the reply to him and the insurance", () => {
    const records = societyRecords({
      records: {
        facts: { insuredTill: at(30, 4, 2026), policyNo: "P/7" },
        audits: { "2024-2025": { reportOn: at(30, 11, 2025) }, "2023-2024": { reportOn: at(30, 11, 2024), sentOn: at(1, 1, 2025) }, "2025-2026": { reportOn: at(31, 7, 2026) } },
        remarks: { r1: { year: "2024-2025", part: "B", number: "2", remark: "No stock register", state: "partly" }, r2: { year: "2024-2025", part: "B", number: "3", remark: "Put right", state: "closed" } },
      },
    });
    assert.deepEqual(handoverOn(data, chart, records, at(31, 3, 2026)).open.slice(1), [
      { what: "Insurance of the building", details: "Ends on 30/04/2026", amount: null },
      { what: "Reply to the audit of FY 2024-2025", details: "Not sent yet (Form O): due by 28/02/2026", amount: null },
      { what: "Audit remark B-2, FY 2024-2025", details: "No stock register (partly done)", amount: null },
    ]);
  });
  it("many cheques are one line with their total", () => {
    const more = [...entries, ...Array.from({ length: 9 }, (_, i) => payment(`q${i}`, at(1 + i, 5, 2025), 10, "Cleaning", { chequeNumber: `${i}` }))];
    const [line] = handoverOn({ ...data, transactions: activeEntries(more), yearEntries: more }, chart, none, at(30, 9, 2025)).open;
    assert.deepEqual(line, { what: "Payment not cleared yet", details: "10 entries from 01/05/2025 to 20/09/2025", amount: 790 });
  });
});

describe("the statement on paper", () => {
  const names = { from: "Asha Demo", to: "" };
  const words = (papers) => papersXml(papers);
  const signs = (paper) => paper.lines.at(-1);
  it("is signed on every page by both, the Chairman and a witness", () => {
    const papers = handoverPapers(inMiddle, society, none, names);
    papers.forEach((paper, i) => {
      assert.deepEqual(signs(paper).places.map((p) => [p.name, ...p.below]), [["Handed over by", "Asha Demo"], ["Taken over by"], ["Chairman"], ["Witness"]]);
      assert.ok(linesHeight(paper.lines) <= PAGE_HEIGHT);
      assert.ok(words([paper]).includes(`Page ${i + 1} of ${papers.length}`));
      assert.ok(words([paper]).includes("Sample Society"));
    });
    const xml = words(papers);
    for (const text of ["First Sample Bank, A/c no. 0001", "-4,300.00", "More or less than ₹800.00", "Members' dues: 1 member, listed at the end", "Paid ahead: 2 members, listed at the end", "Water pump (₹9,000.00 in the books)", "Regd. No. X/1", "Dinesh Demo"])
      assert.ok(xml.includes(text.replace(/'/g, "&apos;")) || xml.includes(text), text);
  });
  it("doesn't say that the other flats owe nothing while last year's dues have no names", () => {
    const own = { ...chart, custom: { ...chart.custom, md: { name: "Member dues", side: "asset" } } };
    const lump = (amount, on = at(30, 9, 2025), more = {}) => handoverOn({ ...data, year: { ...year, openingBalances: { ...year.openingBalances, md: { account: "custom:md", amount } } }, ...more }, own, none, on);
    const xml = (h) => words(handoverPapers(h, society, none, names)).replace(/&apos;/g, "'");
    assert.equal(lump(18500).unnamed, 18500);
    assert.match(xml(lump(18500)), /₹18,500\.00 of last year's dues is in the books without names, so it can't be said which flats owe it\./);
    assert.doesNotMatch(xml(lump(18500)), /Flats that are not listed owe nothing/);
    const nobody = lump(18500, at(30, 9, 2025), { members: [], transactions: [], yearEntries: [] });
    assert.match(xml(nobody), /Members' dues on 30\/09\/2025: ₹18,500\.00 of last year's dues is in the books without names/);
    assert.equal(inMiddle.unnamed, 0);
    assert.match(xml(inMiddle), /Flats that are not listed owe nothing and have paid nothing ahead\./);
  });
  it("numbers its parts one after the other", () => {
    const titles = handoverPapers(inMiddle, society, none, names).flatMap((p) => p.lines.flatMap((l) => (l.kind === "table" ? l.table.title : l.kind === "heading" || l.bold ? [l.text] : [])));
    assert.deepEqual(titles.flatMap((t) => t.match(/^(\d+)\. (?!.*\(continued\))/)?.[1] ?? []).map(Number), Array.from({ length: 12 }, (_, i) => i + 1));
  });
  it("is there for a society with nothing in its books", () => {
    const empty = { year: { id: "y", year: "2025-2026" }, members: [], demands: [], interest: normaliseInterest(null), transactions: [], yearEntries: [], previousTransactions: [], fds: [] };
    const h = handoverOn(empty, {}, none, at(1, 4, 2025));
    assert.deepEqual([h.cash, h.banks, h.owed, h.open, h.members], [0, [], [], [], []]);
    const xml = words(handoverPapers(h, normaliseSociety(null), none, { from: "", to: "" }));
    for (const text of ["Fixed deposits: none.", "Still open: nothing in the books.", "no flat owes anything"]) assert.ok(xml.includes(text), text);
  });
});

describe("a paper cut into signed pages", () => {
  const foot = [{ kind: "sign", places: ["Treasurer"] }];
  const rows = Array.from({ length: 100 }, (_, i) => [`A - ${i + 1}`, i]);
  const table = { sheet: "x", title: ["Dues"], columns: [{ header: "Flat" }, { header: "₹", money: true }], rows, footer: [["Total", 4950]], notes: ["A note"] };
  const tables = (papers) => papers.map((p) => p.lines.filter((l) => l.kind === "table").map((l) => l.table));
  it("goes on with a long table under the same headings, its total at the end only", () => {
    const papers = signedPages({ society, title: "List", lines: [{ kind: "heading", text: "Flats" }, { kind: "table", table }], foot });
    const parts = tables(papers).flat();
    assert.ok(papers.length > 2 && parts.length === papers.length);
    assert.deepEqual(parts.flatMap((t) => t.rows), rows);
    assert.deepEqual(parts.map((t) => t.title[0]), ["Dues", ...parts.slice(1).map(() => "Dues (continued)")]);
    assert.deepEqual(parts.map((t) => !!t.footer && !!t.notes), parts.map((_, i) => i === parts.length - 1));
    papers.forEach((p) => assert.ok(linesHeight(p.lines) <= PAGE_HEIGHT));
  });
  it("counts the second line of a column that is only just too narrow", () => {
    const from = "(First Sample Bank)";
    const open = [
      ["Payment not cleared yet", `20/06/2025, cheque 100207: Repair & Maintenance – Plumbing and terrace work, including… ${from}`, 9270],
      ["Payment not cleared yet", `19/08/2025, cheque 100955: CCTV & Camera – Four cameras and recorder ${from}`, 24000],
      ["Payment not cleared yet", `12/01/2026, cheque 100980: Repair & Maintenance – Demo Works, Painting of the B wing ${from}`, 59400],
      ["Deposit not credited yet", `05/10/2025, cheque 55012: Charu Demo (receipt 61) ${from}`, 25000],
      ["Audit remark C-1, FY 2024-2025", "No insurance policy was shown", null],
    ];
    const line = { kind: "table", table: { sheet: "", title: ["7. Still open"], columns: [{ header: "What" }, { header: "Details" }, { header: "Amount (₹)", money: true }], rows: open } };
    // 81 mm in the browser: every row and the headings take two lines.
    const height = linesHeight([line]);
    assert.ok(height >= 81 && height < 85, String(height));
  });
  it("leaves no heading alone at the foot of a page", () => {
    const lines = [...Array.from({ length: 23 }, (_, i) => ({ kind: "text", text: `Line ${i}` })), { kind: "heading", text: "Flats" }, { kind: "table", table }];
    signedPages({ society, title: "List", lines, foot }).forEach((p) => assert.notEqual(p.lines.at(-2).kind, "heading"));
  });
  it("keeps the words and the lines to fill in under a heading on one page", () => {
    const text = (n) => Array.from({ length: n }, (_, i) => ({ kind: "text", text: `Line ${i}` }));
    const last = [{ kind: "heading", text: "Declaration" }, ...text(3), { kind: "fill", label: "Except:", lines: 1 }];
    const [first, second, ...more] = signedPages({ society, title: "List", lines: [...text(21), ...last], foot });
    assert.deepEqual([first.lines.length, more.length], [21 + foot.length, 0]);
    assert.deepEqual(second.lines.slice(1, -foot.length), last);
  });
  it("has no page number when it is one page, and starts a new page where it is told to", () => {
    const [only, ...more] = signedPages({ society, title: "List", subtitle: "Today", lines: [{ kind: "text", text: "Short" }], foot });
    assert.deepEqual([only.subtitle, more.length], ["Today", 0]);
    assert.equal(signedPages({ society, title: "List", lines: [{ kind: "text", text: "a" }, { kind: "gap", as: "page" }, { kind: "text", text: "b" }], foot }).length, 2);
  });
});
