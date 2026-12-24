// Members' dues by what they are for (duesKinds.ts, openingDues.ts): last
// year's and this year's of one kind on one line, in the balance sheet, in
// the year-end list and in what the next year starts with. Every name and
// amount is made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildAccounts } from "../../src/lib/accounts.ts";
import { READY_DUES, duesChoices, duesKind, duesName, openingParts } from "../../src/lib/duesKinds.ts";
import { buildFinalStatements } from "../../src/lib/finalStatements.ts";
import { buildYearStatements, membersCarriedForward } from "../../src/lib/memberDues.ts";
import { duesByKind } from "../../src/lib/membersContribution.ts";
import { openingEntry, openingListUpdates } from "../../src/lib/openingDues.ts";
import { previousDuesHint } from "../../src/lib/previousDues.ts";
import { PREVIOUS_DUES_HEAD } from "../../src/lib/transactionHeads.ts";
import { duesKindsTable } from "../../src/lib/yearEndReport.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const YEAR = "2021-2022";
const members = [
  { id: "p", name: "Pia Demo", wing: "A", flatNumber: "1" },
  { id: "q", name: "Quentin Demo", wing: "A", flatNumber: "2" },
];
const head = (id, name, amount, order) => ({
  id, name, frequency: "yearly", mode: "same", amount, memberAmounts: {}, dueDate: null, incomeHead: "Member Contribution A/C", order,
});
const DEMANDS = [head("h1", "Maintenance", 7000, 0), head("h2", "Shed", 900, 1)];
const receipt = (id, date, amount, incomeType, memberId = "", more = {}) => ({
  id, date, amount, incomeType, memberId, transactionType: "income", type: "credit", paymentMethod: "bank", receiptNumber: id, ...more,
});
const KINDS = {
  custom: {
    m: { name: "Maintenance dues", side: "asset", group: "Members' dues", createdAt: 1 },
    r: { name: "Repair fund dues", side: "asset", group: "Members' dues", createdAt: 2 },
  },
};
const OPENING = { o1: { account: "custom:m", amount: 6600 }, o2: { account: "custom:r", amount: 2700 } };

function yearOf({ entries = [], memberDues = {}, chart = {}, opening = {}, demands = DEMANDS } = {}) {
  const now = at(1, 7, 2022);
  const statements = buildYearStatements({ members, yearLabel: YEAR, demands, memberDues, transactions: entries, now });
  const accounts = buildAccounts({
    yearStart: at(1, 4, 2021), yearEnd: at(1, 4, 2022), now, bankOpening: 5300, cashOpening: 0,
    transactions: entries, statements, demands, chart, opening, journals: {},
  });
  const sheets = buildFinalStatements({
    accounts, previous: null, year: { year: YEAR, bankOpeningBalance: 5300 }, transactions: entries, statements, demands, chart, rates: {}, members, fds: [],
  });
  assert.equal(sheets.bs.left.total, sheets.bs.right.total);
  assert.equal(sheets.bs.left.previousTotal, sheets.bs.right.previousTotal);
  assert.equal(sheets.ie.left.total, sheets.ie.right.total);
  return { statements, accounts, ...sheets };
}
/** The rows from a heading on: label, last year, inner, outer column. */
const under = (side, label, count) => {
  const i = side.rows.findIndex((r) => r.label === label);
  return side.rows.slice(i, i + count).map((r) => [r.label, r.previous ?? null, r.inner ?? null, r.amount ?? null]);
};
const heading = { society: "Test society", yearLabel: YEAR, start: at(1, 4, 2021), asOf: at(31, 3, 2022) };

describe("the kind of dues a name stands for", () => {
  it("is the same with or without the words around it", () => {
    for (const name of ["Maintenance", "maintenance dues", "Maintenance charges", "Dues for the maintenance", "Members' maintenance arrears"]) {
      assert.equal(duesKind(name), "maintenance", name);
    }
    assert.notEqual(duesKind("Building repair fund"), duesKind("Building repair fund, extra"));
    ["Member dues", "Members' Dues", "Dues from members", "", undefined].forEach((name) => assert.equal(duesKind(name), ""));
    assert.equal(new Set(READY_DUES.map(duesKind)).size, READY_DUES.length, "every ready name is a kind of its own");
  });
  it("is printed as dues, once", () => {
    assert.deepEqual(["Shed", "Shed dues", "Lift arrears"].map(duesName), ["Shed dues", "Shed dues", "Lift arrears"]);
  });
});

describe("the kinds offered for one line", () => {
  const names = ["Maintenance", "Shed", "Lift"];
  it("are those no other line has, and its own as it is written", () => {
    assert.deepEqual(duesChoices(names, "", ["Shed dues"]), ["Maintenance", "Lift"]);
    assert.deepEqual(duesChoices(names, "Maintenance dues", ["Shed dues"]), ["Maintenance dues", "Lift"]);
    assert.deepEqual(duesChoices(names, "Lift", ["", "Members' dues"]), names);
    assert.deepEqual(duesChoices(names, "Terrace", []), names, "written by hand: the box for it shows it");
  });
});

describe("the balance sheet", () => {
  const paid = [receipt("1", at(5, 4, 2021), 7000, "Member Contribution A/C", "p"), receipt("2", at(5, 4, 2021), 7900, "Member Contribution A/C", "q")];

  it("has a line for each kind: last year's figure, this year's, and one total", () => {
    const entries = [
      ...paid,
      receipt("3", at(9, 5, 2021), 5100, PREVIOUS_DUES_HEAD, "", { duesOf: "custom:m" }),
      receipt("4", at(9, 6, 2021), 800, PREVIOUS_DUES_HEAD, "", { duesOf: "custom:r" }),
    ];
    const y = yearOf({ entries, chart: KINDS, opening: OPENING });
    assert.deepEqual(under(y.bs.right, "Members' dues", 4), [
      ["Members' dues", null, null, null],
      ["Maintenance dues", 6600, 1500, null],
      ["Shed dues", null, 900, null],
      ["Repair fund dues", 2700, 1900, 4300],
    ]);
    const kinds = duesByKind(y.accounts, y.statements, DEMANDS);
    assert.deepEqual(duesKindsTable(kinds, heading).rows, [
      ["Maintenance dues", 6600, 5100, null, 1500],
      ["Shed dues", null, null, 900, 900],
      ["Repair fund dues", 2700, 800, null, 1900],
    ]);
    assert.deepEqual(duesKindsTable(kinds, heading).footer, [["Total", 9300, 5900, 900, 4300]]);
    assert.equal(y.accounts.surplus, 15800, "last year's dues aren't income again");
  });

  it("counts what is above the chosen dues as income, and leaves the other kinds alone", () => {
    const y = yearOf({ entries: [...paid, receipt("3", at(9, 5, 2021), 3100, PREVIOUS_DUES_HEAD, "", { duesOf: "custom:r" })], chart: KINDS, opening: OPENING });
    assert.equal(y.accounts.balances.get("custom:m").closing, 6600);
    assert.equal(y.accounts.balances.get("custom:r").closing, 0);
    assert.equal(y.accounts.surplus, 16200, "400 above the 2,700");
  });

  it("doesn't take money for one kind off another when the members' list has that kind since", () => {
    const entries = [...paid, receipt("3", at(9, 5, 2021), 600, PREVIOUS_DUES_HEAD, "", { duesOf: "custom:r" })];
    const memberDues = { p: { openingDue: 2700, openingParts: [{ name: "Repair fund", amount: 2700 }] } };
    const y = yearOf({ entries, chart: KINDS, opening: { o1: OPENING.o1 }, memberDues });
    assert.equal(y.accounts.balances.get("custom:m").closing, 6600);
    assert.equal(y.accounts.surplus, 15800, "nor is it income: whose it is has to be said");
  });

  it("takes it off the dues in their order when the entry doesn't say which", () => {
    const y = yearOf({ entries: [...paid, receipt("3", at(9, 5, 2021), 7000, PREVIOUS_DUES_HEAD)], chart: KINDS, opening: OPENING });
    assert.deepEqual(["custom:m", "custom:r"].map((id) => y.accounts.balances.get(id).closing), [0, 2300]);
    const notices = (books) => books.accounts.checks.filter((c) => /still to come in/.test(c.text)).map((c) => c.text);
    assert.match(notices(y)[0], /^₹?2,300\.00 of last year's “Repair fund dues” is still/);
    const both = notices(yearOf({ entries: paid, chart: KINDS, opening: OPENING }));
    assert.equal(both.length, 1, "one notice for all kinds");
    assert.match(both[0], /“Maintenance dues”, .*“Repair fund dues” are still to come in/);
  });

  it("splits what the members owe themselves the same way, the oldest cleared first", () => {
    const parts = [{ name: "Maintenance", amount: 1300 }, { name: "Painting", amount: 700 }];
    const entries = [receipt("1", at(5, 4, 2021), 9200, "Member Contribution A/C", "p"), receipt("2", at(5, 4, 2021), 7900, "Member Contribution A/C", "q")];
    const y = yearOf({ entries, memberDues: { p: { openingDue: 2000, openingParts: parts } } });
    // 2,000 of last year and the year's maintenance are paid; 200 of the shed's 900 too.
    assert.deepEqual(under(y.bs.right, "Members' dues", 4), [
      ["Members' dues", null, null, null],
      ["Maintenance dues", 1300, null, null],
      ["Shed dues", null, 700, null],
      ["Painting dues", 700, 0, 700],
    ]);
  });

  it("stays one amount with its workings when it isn't known what last year's dues were for", () => {
    const y = yearOf({ entries: paid, memberDues: { p: { openingDue: 1100 } } });
    assert.deepEqual(under(y.bs.right, "Members' dues", 1), [["Members' dues", 1100, 1100, null]]);
    // Parts that don't make up the balance (it was changed afterwards) aren't used.
    const changed = yearOf({ entries: paid, memberDues: { p: { openingDue: 1100, openingParts: [{ name: "Painting", amount: 700 }] } } });
    assert.deepEqual(under(changed.bs.right, "Members' dues", 1), [["Members' dues", 1100, 1100, null]]);
  });

  it("has no list of kinds when there is only one", () => {
    const y = yearOf({ entries: paid.slice(0, 1), demands: DEMANDS.slice(0, 1) });
    assert.equal(duesKindsTable(duesByKind(y.accounts, y.statements, DEMANDS), heading), null);
  });
});

describe("the next year", () => {
  it("starts with what each member owes for each kind", () => {
    const y = yearOf({ entries: [receipt("1", at(5, 4, 2021), 7300, "Member Contribution A/C", "p")] });
    const { dues } = membersCarriedForward(members, "2022-2023", y.statements, DEMANDS);
    assert.deepEqual(dues.p, { openingDue: 600, openingInterest: null, openingParts: [{ name: "Shed", amount: 600 }] });
    assert.deepEqual(dues.q.openingParts, [{ name: "Maintenance", amount: 7000 }, { name: "Shed", amount: 900 }]);
    assert.deepEqual(openingParts(dues.q.openingParts, dues.q.openingDue), dues.q.openingParts);
  });
});

describe("the list of members' dues", () => {
  it("keeps what each amount is for, and one figure when that isn't said", () => {
    assert.deepEqual(openingEntry([{ name: "Maintenance", amount: 1300 }, { name: "Shed", amount: 0 }], 0), { opening: 1300, parts: [{ name: "Maintenance", amount: 1300 }] });
    assert.deepEqual(openingEntry([{ name: "", amount: 1300 }], 0), { opening: 1300, parts: [] });
    assert.deepEqual(openingEntry([{ name: "Maintenance", amount: 0 }], 450), { opening: -450, parts: [] });
  });
  it("writes only the members that changed, and takes out the amounts it stands for", () => {
    const list = [
      { memberId: "p", opening: 1300, parts: [] },
      { memberId: "q", opening: 700, parts: [{ name: "Shed", amount: 700 }] },
      { memberId: "z", opening: 250, parts: [{ name: "Shed", amount: 250 }] },
    ];
    const entries = {
      p: openingEntry([{ name: "Maintenance", amount: 1300 }], 0),
      q: openingEntry([{ name: "Shed", amount: 700 }], 0),
      z: openingEntry([{ name: "", amount: 0 }], 90),
    };
    const { updates, changed } = openingListUpdates({ yearId: "y", members: list, entries, items: [{ name: "Maintenance dues", itemIds: ["o1"] }] });
    assert.deepEqual(changed.map((m) => m.memberId), ["p", "z"]);
    assert.deepEqual(updates, {
      "financialYears/y/openingBalances/o1": null,
      "financialYears/y/memberDues/p/openingParts": [{ name: "Maintenance", amount: 1300 }],
      "financialYears/y/memberDues/z/openingDue": -90,
      "financialYears/y/memberDues/z/openingInterest": null,
      "financialYears/y/memberDues/z/openingParts": null,
    });
  });
});

describe("money received for last year's dues", () => {
  it("asks which dues when there are several", () => {
    const money = (n) => String(n);
    assert.match(previousDuesHint({ byMember: false, oneAmount: null, choose: true, memberOwed: null }, money), /Choose which dues/);
    assert.match(previousDuesHint({ byMember: false, oneAmount: { name: "Shed dues", left: 700 }, memberOwed: null }, money), /Shed dues.*700|700.*Shed dues/);
  });
});
