// Last year's members' dues that come in this year (previousDues.ts,
// membersContribution.ts): shown with the income and taken off again, and
// off the balance sheet's dues. Every name and amount is made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildAccounts, headKey } from "../../src/lib/accounts.ts";
import { buildFinalStatements, statementTable } from "../../src/lib/finalStatements.ts";
import { buildYearStatements, entriesInLedgers, paidViaForPurpose } from "../../src/lib/memberDues.ts";
import { contributionLines, duesInOneAmount, earlierDues, membersContribution } from "../../src/lib/membersContribution.ts";
import { previousDuesHint } from "../../src/lib/previousDues.ts";
import { buildDuesControl } from "../../src/lib/reports.ts";
import { buildTallyBooks } from "../../src/lib/tally.ts";
import { PREVIOUS_DUES_HEAD, demandHeadOptions, incomeTypeOptions } from "../../src/lib/transactionHeads.ts";
import { chargesToMembers, membersContributionTable } from "../../src/lib/yearEndReport.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const DUES = "Member Contribution A/C";
const YEAR = "2021-2022";
const NOW = at(1, 7, 2022);
const members = [
  { id: "p", name: "Pia Demo", wing: "A", flatNumber: "1" },
  { id: "q", name: "Quentin Demo", wing: "A", flatNumber: "2" },
];
const head = (id, name, amount) => ({
  id, name, frequency: "monthly", mode: "same", amount, memberAmounts: {}, dueDate: null, incomeHead: DUES, order: 0,
});
const DEMANDS = [head("h1", "Maintenance", 700)];
const receipt = (id, date, amount, incomeType, memberId = "", more = {}) => ({
  id, date, amount, incomeType, memberId, memberName: members.find((m) => m.id === memberId)?.name || "",
  transactionType: "income", type: "credit", paymentMethod: "bank", receiptNumber: id, ...more,
});
const LUMP = { custom: { dues: { name: "Member dues", side: "asset" } } };
const LUMP_OPENING = { o1: { account: "custom:dues", amount: 9100 } };

/** A year's books and statements; `dues`: what each member owed on the first day. */
function yearOf({ entries = [], dues = {}, demands = DEMANDS, chart = {}, opening = {}, journals = {}, now = NOW } = {}) {
  const memberDues = Object.fromEntries(Object.entries(dues).map(([id, openingDue]) => [id, { openingDue }]));
  const statements = buildYearStatements({ members, yearLabel: YEAR, demands, memberDues, transactions: entries, now });
  const accounts = buildAccounts({
    yearStart: at(1, 4, 2021), yearEnd: at(1, 4, 2022), now, bankOpening: 5300, cashOpening: 0,
    transactions: entries, statements, demands, chart, opening, journals,
  });
  const sheets = buildFinalStatements({
    accounts, previous: null, year: { year: YEAR, bankOpeningBalance: 5300 }, transactions: entries, statements, demands, chart, rates: {}, members, fds: [],
  });
  return { statements, accounts, demands, chart, ...sheets };
}
const lines = (side) => side.rows.map((r) => [`${r.indent ? "·" : ""}${r.label}`, r.inner ?? null, r.amount ?? null]);
const from = (side, label, count) => {
  const all = lines(side);
  const i = all.findIndex(([l]) => l === label);
  return all.slice(i, i + count);
};
const agrees = ({ ie, bs, accounts }) => {
  [ie, bs].forEach((s) => assert.equal(s.left.total, s.right.total, s.name));
  accounts.postings.forEach((p) => assert.ok(Math.abs(p.lines.reduce((s, l) => s + l.amount, 0)) < 0.005, "each entry balances"));
};
const balance = (accounts, id) => accounts.balances.get(id)?.closing || 0;

describe("last year's dues as one amount in the balance sheet", () => {
  const paid = [receipt("1", at(6, 4, 2021), 8400, DUES, "p"), receipt("2", at(8, 4, 2021), 7600, DUES, "q")];
  const old = (id, amount, day = 10) => receipt(id, at(day, 5, 2021), amount, PREVIOUS_DUES_HEAD);

  it("shows what came in with the income and takes it off again, and off the dues", () => {
    const y = yearOf({ entries: [...paid, old("3", 6100)], chart: LUMP, opening: LUMP_OPENING });
    assert.equal(balance(y.accounts, "custom:dues"), 3000, "9,100 less 6,100");
    assert.equal(y.accounts.surplus, 16800, "the year's income is what was charged: 700 × 12 × 2");
    assert.equal(y.ie.inner, true);
    assert.deepEqual(from(y.ie.right, "By Maintenance", 5), [
      ["By Maintenance", null, null],
      ["·Received from members", 16000, null],
      ["·Previous year's dues received", 6100, null],
      ["·Add: Dues on 31/03/2022", 3800, null],
      ["·Less: Dues on 31/03/2021", 9100, 16800],
    ]);
    assert.deepEqual(from(y.bs.right, "Members' dues", 3), [
      ["Members' dues", 9100, null],
      ["·Less: Received this year", 6100, null],
      ["·Add: This year's dues", 800, 3800],
    ]);
    assert.ok(!lines(y.bs.right).some(([l]) => l === "Member dues"), "not a second time under its own name");
    agrees(y);
    // The list for the auditor has the same working.
    const h = { society: "Test society", yearLabel: YEAR, start: at(1, 4, 2021), asOf: at(31, 3, 2022) };
    const table = membersContributionTable(Array.from(y.statements.values()), true, h, chargesToMembers(y.accounts, LUMP), duesInOneAmount(y.accounts));
    assert.deepEqual(table.rows.map(([label, amount]) => [`·${label}`, amount]), from(y.ie.right, "By Maintenance", 5).slice(1).map(([l, i]) => [l, i]));
    assert.deepEqual(table.footer, [["Charged to members for the year", 16800]]);
    assert.match(table.notes[1], /“Member dues”/);
  });

  it("tells what is still to come, until all of it is in", () => {
    const text = (entries, now) => yearOf({ entries, chart: LUMP, opening: LUMP_OPENING, now }).accounts.checks.map((c) => c.text).join("\n");
    assert.match(text(paid), /9,100\.00 of last year's “Member dues” is still to come in.*“Previous Year Member Dues”/);
    assert.match(text([...paid, old("3", 6100)]), /3,000\.00 of last year's/);
    assert.ok(!/still to come in/.test(text([...paid, old("3", 9100)])));
    assert.ok(!/still to come in/.test(text(paid, at(1, 9, 2021))), "not while the year is running");
  });

  it("counts what is above last year's dues as this year's income", () => {
    const y = yearOf({ entries: [...paid, old("3", 6100), old("4", 3700, 20)], chart: LUMP, opening: LUMP_OPENING });
    assert.equal(balance(y.accounts, "custom:dues"), 0);
    assert.deepEqual(from(y.ie.right, `By ${PREVIOUS_DUES_HEAD}`, 1), [[`By ${PREVIOUS_DUES_HEAD}`, null, 700]]);
    assert.equal(y.accounts.surplus, 17500);
    assert.ok(y.accounts.checks.some((c) => /700\.00 received under “Previous Year Member Dues” isn't in last year's balance sheet/.test(c.text)));
    agrees(y);
  });

  it("takes a returned cheque back out, the income part first", () => {
    const back = (amount) => receipt("5", at(1, 6, 2021), amount, PREVIOUS_DUES_HEAD, "", { type: "debit" });
    const y = yearOf({ entries: [old("3", 9800), back(1500)], chart: LUMP, opening: LUMP_OPENING });
    assert.equal(balance(y.accounts, "custom:dues"), 800);
    assert.equal(y.accounts.balances.get(`inc:${PREVIOUS_DUES_HEAD}`)?.closing || 0, 0);
    agrees(y);
  });

  it("leaves out what an adjustment took off already", () => {
    const journals = { j1: { date: at(2, 4, 2021), narration: "Not payable", lines: [{ account: "exp:Dues written off", debit: 1100, credit: 0 }, { account: "custom:dues", debit: 0, credit: 1100 }] } };
    const y = yearOf({ entries: [old("3", 8200)], chart: LUMP, opening: LUMP_OPENING, journals });
    assert.equal(balance(y.accounts, "custom:dues"), 0);
    assert.equal(y.accounts.balances.get(`inc:${PREVIOUS_DUES_HEAD}`)?.closing, -200, "8,000 was left to come");
    assert.deepEqual(from(y.bs.right, "Members' dues", 4).map(([l, i]) => [l, i]), [
      ["Members' dues", 9100], ["·Less: Received this year", 8000], ["·Less: Adjustments", 1100], ["·Add: This year's dues", 16800],
    ]);
    agrees(y);
  });

  it("goes where the society sent the head itself, when it did", () => {
    const chart = { ...LUMP, heads: { [headKey("income", PREVIOUS_DUES_HEAD)]: "custom:dues" } };
    const y = yearOf({ entries: [old("3", 9500)], chart, opening: LUMP_OPENING });
    assert.equal(balance(y.accounts, "custom:dues"), -400);
  });
});

describe("last year's dues member by member", () => {
  it("go into the member's own ledger, under this head as under the usual one", () => {
    const dues = { p: 4900, q: 0 };
    const y = yearOf({
      dues,
      entries: [receipt("1", at(5, 4, 2021), 4900, PREVIOUS_DUES_HEAD, "p"), receipt("2", at(5, 4, 2021), 8400, DUES, "p"), receipt("3", at(5, 4, 2021), 9200, DUES, "q")],
    });
    assert.equal(y.statements.get("p").closingDue, 0);
    assert.deepEqual([...entriesInLedgers(y.statements.values())].sort(), ["1", "2", "3"]);
    assert.deepEqual(earlierDues(y.statements.values(), true), { opening: 4900, received: 4900, writtenOff: 0, left: 0 });
    assert.deepEqual(from(y.ie.right, "By Maintenance", 5), [
      ["By Maintenance", null, null],
      ["·Received from members", 17600, null],
      ["·Previous year's dues received", 4900, null],
      ["·Less: Dues on 31/03/2021", 4900, null],
      ["·Less: Paid in advance for next year", 800, 16800],
    ]);
    agrees(y);
    // Paid under the usual head: the oldest dues are cleared first, so nothing is different.
    const usual = yearOf({ dues, entries: [receipt("1", at(5, 4, 2021), 13300, DUES, "p"), receipt("3", at(5, 4, 2021), 9200, DUES, "q")] });
    assert.deepEqual(lines(usual.ie.right), lines(y.ie.right));
    // The check of the members' ledgers doesn't take it for a receipt nobody was linked to.
    const control = buildDuesControl({
      statements: Array.from(y.statements.values()), members, demands: y.demands, asOf: at(31, 3, 2022),
      transactions: [receipt("1", at(5, 4, 2021), 4900, PREVIOUS_DUES_HEAD, "p"), receipt("2", at(5, 4, 2021), 8400, DUES, "p"), receipt("3", at(5, 4, 2021), 9200, DUES, "q")],
    });
    assert.deepEqual([control.openingArrears, control.receipts], [4900, 22500]);
    assert.deepEqual(control.unallocated, []);
    assert.equal(control.cashbookReceipts, control.receipts, "as much in the ledgers as in the cash book");
  });

  it("is this year's income from a member who owed nothing, and says so before it is saved", () => {
    const y = yearOf({ dues: { p: 4900 }, entries: [receipt("1", at(5, 4, 2021), 650, PREVIOUS_DUES_HEAD, "q")] });
    assert.equal(y.accounts.balances.get(`inc:${PREVIOUS_DUES_HEAD}`).closing, -650);
    assert.equal(y.statements.get("q").closingDue, 8400);
    agrees(y);
    // Nobody was chosen: with the members, to be linked.
    const nobody = yearOf({ dues: { p: 4900 }, entries: [receipt("1", at(5, 4, 2021), 650, PREVIOUS_DUES_HEAD)] });
    assert.equal(nobody.accounts.balances.get(`inc:${PREVIOUS_DUES_HEAD}`), undefined);
    assert.equal(nobody.accounts.members.unlinked, -650);
    agrees(nobody);

    const money = (n) => `Rs ${n}`;
    const hint = (memberOwed, oneAmount, byMember) => previousDuesHint({ memberOwed, oneAmount, byMember }, money);
    assert.match(hint(4900, null, true), /owed Rs 4900 from last year/);
    assert.match(hint(0, null, true), /owed nothing on the first day/);
    assert.match(hint(null, null, true), /Choose the member/);
    assert.match(hint(null, { name: "Member dues", left: 3000 }, false), /Rs 3000 .* still to come/);
    assert.match(hint(0, { name: "Member dues", left: 0 }, false), /All of last year's/);
    assert.match(hint(null, null, false), /no members' dues in it/);
  });

  it("takes back a returned cheque from what was paid last", () => {
    const entries = [
      receipt("1", at(5, 4, 2021), 5300, DUES, "p"),
      receipt("2", at(9, 4, 2021), 900, DUES, "p", { type: "debit" }),
    ];
    const y = yearOf({ dues: { p: 4900 }, entries });
    // 400 was beyond last year's dues; 500 of the 4,900 is owed again.
    assert.deepEqual(earlierDues(y.statements.values(), true), { opening: 4900, received: 4400, writtenOff: 0, left: 500 });
    agrees(y);
  });

  it("works several heads and a fund out once, and prints each head's own amount", () => {
    const demands = [head("h1", "Maintenance", 700), head("h2", "Parking", 55), head("h3", "Sinking Fund", 45)];
    const chart = { funds: { sf: { name: "Sinking fund", kind: "sinking" } }, heads: { [headKey("demand", "Sinking Fund")]: "fund:sf" } };
    const y = yearOf({ demands, chart, dues: { p: 4700 }, entries: [receipt("1", at(5, 4, 2021), 14300, DUES, "p"), receipt("2", at(5, 4, 2021), 9600, DUES, "q")] });
    assert.deepEqual(from(y.ie.right, "By Members' contribution", 7), [
      ["By Members' contribution", null, null],
      ["·Received from members", 19200, null],
      ["·Previous year's dues received", 4700, null],
      ["·Less: Dues on 31/03/2021", 4700, null],
      ["·Less: Charged for Sinking fund", 1080, null],
      ["·Maintenance", null, 16800],
      ["·Parking", null, 1320],
    ]);
    agrees(y);
  });

  it("prints one line, as before, when nothing was owed or paid ahead at either end", () => {
    const y = yearOf({ entries: [receipt("1", at(5, 4, 2021), 8400, DUES, "p"), receipt("2", at(5, 4, 2021), 8400, DUES, "q")] });
    assert.equal(y.ie.inner, false);
    assert.deepEqual(lines(y.ie.right), [["By Maintenance", null, 16800]]);
    assert.equal(membersContribution(y.accounts, y.statements).differs, false);
  });
});

it("the Word, Excel and Tally files have the same figures", () => {
  const entries = [receipt("1", at(6, 4, 2021), 8400, DUES, "p"), receipt("3", at(10, 5, 2021), 9800, PREVIOUS_DUES_HEAD)];
  const y = yearOf({ entries, chart: LUMP, opening: LUMP_OPENING });
  const table = statementTable(y.ie, { name: "Test society" });
  table.rows.forEach((r) => assert.equal(r.length, table.columns.length));
  const cells = (label) => table.rows.find((r) => r.some((c) => typeof c === "string" && c.trim() === label));
  assert.ok(cells("Previous year's dues received").includes(9100), "what last year's balance sheet has");
  assert.ok(cells(`By ${PREVIOUS_DUES_HEAD}`).includes(700), "the rest");
  // One receipt, partly last year's dues and partly income, stays one voucher that balances.
  const { vouchers, warnings } = buildTallyBooks({
    result: y.accounts, chart: LUMP, demands: DEMANDS, statements: y.statements, transactions: entries,
    bankLedgers: { bank: "Test Bank" }, memberLedger: (st) => st.member.name, yearStart: at(1, 4, 2021),
  });
  assert.deepEqual(warnings, []);
  const voucher = vouchers.find((v) => v.number === "3");
  assert.equal(voucher.lines.length, 3);
  assert.ok(Math.abs(voucher.lines.reduce((s, l) => s + l.amount, 0)) < 0.005);
});

it("the lines always add up to what was charged", () => {
  const f = { received: 21000, earlier: 3300, openingDues: 4100, closingDues: 2700, openingAdvances: 600, closingAdvances: 950, writtenOff: 250, unlinked: -75, adjusted: 40, moved: 0 };
  const total = contributionLines(f, "31/03/2021", "31/03/2022").reduce((s, l) => s + l.amount, 0);
  assert.equal(total, 21000 + 2700 + 600 - 4100 - 950 + 250 - 75 - 40);
});

it("the new heads are offered for receipts, not for what members are billed", () => {
  assert.ok(incomeTypeOptions.some((o) => o.value === PREVIOUS_DUES_HEAD));
  assert.ok(!demandHeadOptions.some((o) => /Previous Year|F\.D\. Interest/.test(o.value)));
  assert.notEqual(paidViaForPurpose("Previous Year Member Dues"), PREVIOUS_DUES_HEAD);
});
