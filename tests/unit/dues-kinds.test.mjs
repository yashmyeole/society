// Members' dues by what they are for (duesKinds.ts, openingDues.ts): last
// year's and this year's of one kind on one line, in the balance sheet, in
// the year-end list and in what the next year starts with. Every name and
// amount is made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { headsOfOpeningDues, ownHeadsOfKind } from "../../src/lib/duesKinds.ts";
import { buildAccounts } from "../../src/lib/accounts.ts";
import { READY_DUES, duesChoices, duesKind, duesName, openingParts } from "../../src/lib/duesKinds.ts";
import { buildFinalStatements } from "../../src/lib/finalStatements.ts";
import { buildYearStatements, membersCarriedForward } from "../../src/lib/memberDues.ts";
import { duesByKind } from "../../src/lib/membersContribution.ts";
import { changedSinceLastYear, duesAsOneAmount, keptOut, lessKept, listFallsShort, moveFromOneAmount, openingChanged, openingEntry, openingListUpdates, openingMoved, replacedBy, forwardUpdates, oneAmountsForward, oneAmountsForwardText, typedAgain } from "../../src/lib/openingDues.ts";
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

describe("last year's dues that are one amount already", () => {
  const custom = (name, side = "asset", group) => ({ name, side, ...(group ? { group } : {}) });
  const chart = {
    custom: {
      all: custom("Members' dues", "asset", "Members' dues"),
      rep: custom("Repair fund dues", "asset", "Members' dues"),
      adv: custom("Advance from members", "liability"),
      hall: custom("Hall rent advance", "liability"),
    },
  };
  const saved = { o1: { account: "custom:all", amount: 20000 }, o2: { account: "custom:all", amount: 10000 }, o3: { account: "custom:adv", amount: 900 }, o4: { account: "custom:hall", amount: 500 }, o5: { account: "shareCapital", amount: 50 } };

  it("are found, and what members paid ahead", () => {
    assert.deepEqual(duesAsOneAmount(saved, chart), {
      dues: [{ account: "custom:all", name: "Members' dues", amount: 30000, itemIds: ["o1", "o2"] }],
      advances: [{ account: "custom:adv", name: "Advance from members", amount: 900, itemIds: ["o3"] }],
    });
    assert.deepEqual(duesAsOneAmount(null, chart), { dues: [], advances: [] });
  });

  it("go down by what a member is entered with, never below nil", () => {
    const [one] = duesAsOneAmount(saved, chart).dues;
    const path = "financialYears/y/openingBalances";
    const kept = (toMembers, was = toMembers === null ? null : 30000) => ({ [`${path}/o1/was`]: was, [`${path}/o1/toMembers`]: toMembers });
    assert.deepEqual(moveFromOneAmount("y", saved, one, 9000), { updates: { ...kept(9000), [`${path}/o1/amount`]: 11000 }, left: 21000, beyond: 0 });
    assert.deepEqual(moveFromOneAmount("y", saved, one, 24000), { updates: { ...kept(24000), [`${path}/o1/amount`]: 0, [`${path}/o2/amount`]: 6000 }, left: 6000, beyond: 0 });
    assert.deepEqual(moveFromOneAmount("y", saved, one, 31000), { updates: { ...kept(31000), [`${path}/o1/amount`]: 0, [`${path}/o2`]: null }, left: 0, beyond: 1000 });
    assert.deepEqual(moveFromOneAmount("y", saved, one, -400), { updates: { ...kept(null), [`${path}/o1/amount`]: 20400 }, left: 30400, beyond: 0 });
    assert.deepEqual(moveFromOneAmount("y", saved, undefined, 400), { updates: {}, left: 0, beyond: 0 });
  });

  /** The items as they are after a change, and the one amount in them. */
  const moved = (items, change, account = "custom:all") => {
    const all = (x) => [...duesAsOneAmount(x, chart).dues, ...duesAsOneAmount(x, chart).advances];
    const { updates } = moveFromOneAmount("y", items, all(items).find((o) => o.account === account), change);
    return applied(items, updates);
  };
  const applied = (items, updates) => {
    const next = structuredClone(items);
    Object.entries(updates).forEach(([path, value]) => {
      const [id, field] = path.split("/openingBalances/")[1]?.split("/") || [];
      if (!id) return;
      if (!field && value === null) delete next[id];
      else if (value === null) delete next[id][field];
      else next[id][field] = value;
    });
    return next;
  };

  it("get back what a typing mistake at a member took out, also when nothing was left", () => {
    const start = { o1: { account: "custom:all", amount: 7000, note: "n" } };
    const wrong = moved(start, 9500);
    assert.equal(wrong.o1.amount, 0, "the record stays");
    assert.equal(moved(wrong, 950 - 9500).o1.amount, 6050);
    assert.deepEqual(moved(wrong, -9500), start, "as it was");
    // Entered in full for the members, and one of them is lowered afterwards.
    assert.equal(moved(moved(moved(start, 4000), 3000), -200).o1.amount, 200);
    // Several entries of one item.
    assert.equal(duesAsOneAmount(moved(moved(saved, 31000), -30500), chart).dues[0].amount, 29500);
    // Changed by hand since: it is what it says.
    assert.equal(moved({ o1: { ...moved(start, 2000).o1, amount: 6000 } }, 500).o1.amount, 5500);
  });

  it("stay when last year's own books closed with them, and get back what came out of them", () => {
    const one = duesAsOneAmount(moved(saved, 700), chart);
    const all = { arrears: 100, advance: 100 };
    const names = (list) => list.map((o) => o.name);
    const none = oneAmountsForward(one, () => 0, all);
    assert.deepEqual([names(none.replaced), names(none.back)], [["Members' dues", "Advance from members"], []]);
    const closed = oneAmountsForward(one, (account) => (account === "custom:all" ? 30000 : 0), all);
    assert.deepEqual([names(closed.replaced), names(closed.back)], [["Advance from members"], ["Members' dues"]]);
    assert.match(oneAmountsForwardText(closed, String), /place of “Advance from members” 900.*“Members' dues”, kept as one amount, becomes 30000, as last year closed/);
    // Everything was typed as one amount, the members' own dues as well: it goes down to what last year had as one.
    const typed = oneAmountsForward(one, (account) => (account === "custom:all" ? 7000 : 0), all).back;
    const less = applied(moved(saved, 700), forwardUpdates("y", {}, { replaced: [], back: typed }, moved(saved, 700)));
    assert.equal(duesAsOneAmount(less, chart).dues.reduce((s, o) => s + o.amount, 0), 7000);
    const items = moved(saved, 700);
    const updates = forwardUpdates("y", { p: { openingDue: 50, openingInterest: null } }, closed, items);
    assert.equal(updates["financialYears/y/memberDues/p/openingDue"], 50);
    const after = applied(items, updates);
    assert.equal(after.o3, undefined);
    assert.deepEqual(duesAsOneAmount(after, chart).dues, [{ account: "custom:all", name: "Members' dues", amount: 30000, itemIds: ["o1", "o2"] }]);
    // Nobody owed anything, or had paid ahead: there is nothing to take their place.
    assert.deepEqual(oneAmountsForward(one, () => 0, { arrears: 0, advance: 0 }).replaced, []);
  });

  describe("a part of them in a member's own account", () => {
    // Last year closed with 3,700 owed by Asha, 2,600 by Bharat, 500 paid ahead by Charu and 7,000 in one amount. Dinesh had left before.
    const people = [["a", "Asha Demo"], ["b", "Bharat Demo"], ["c", "Charu Demo"], ["d", "Dinesh Demo"]].map(([id, name], i) => ({ id, name, wing: "A", flatNumber: `${i + 1}`, exitDate: id === "d" ? at(1, 1, 2020) : null }));
    const accounts = (openings) => new Map(people.map((m) => [m.id, { member: m, rows: [], openingDue: openings[m.id] || 0 }]));
    const last = (closing) => ({ statements: new Map(Object.entries(closing).map(([id, amount]) => [id, { member: people.find((m) => m.id === id), rows: [], openingDue: 0, closingDue: amount }])), demands: [] });
    const OWN = { a: 3700, b: 2600, c: -500 };
    const { dues } = membersCarriedForward(people, YEAR, last(OWN).statements);
    const item = (amount, more = {}) => ({ account: "custom:all", amount, head: null, note: "", ...more });
    const closedWith = (amount) => (account) => (account === "custom:all" ? amount : 0);
    const totals = { arrears: 6300, advance: 500 };
    const items = (toMembers) => moved({ o1: item(7000) }, toMembers);
    const all = (x) => duesAsOneAmount(x, chart);

    it("stays there when the balance sheet is brought forward again and last year has no charges", () => {
      const closing = [item(7000), { account: "shareCapital", amount: 50 }];
      const again = (x, openings, from = closing) => lessKept(from, all(x), keptOut(accounts(openings), {}));
      const [one, shares] = again(items(3000), { a: 3000 });
      assert.deepEqual([one, shares], [item(4000, { was: 7000, toMembers: 3000 }), closing[1]]);
      assert.deepEqual(again({ o9: one }, { a: 3000 })[0], one, "however often");
      assert.deepEqual(again(items(3000), { a: 3000 }, [item(8000)])[0], item(5000, { was: 8000, toMembers: 3000 }), "last year was corrected");
      // More than there was: nothing is left of it, and it is known how much was entered.
      assert.deepEqual(again(items(9000), { a: 9000 })[0], item(0, { was: 7000, toMembers: 9000 }));
      // The member has it no more, or never had it from there.
      assert.deepEqual([again(items(3000), {})[0], again({ o1: item(7000) }, { a: 3000 })[0]], [closing[0], closing[0]]);
    });

    it("stays there for a member who left before last year, and comes back from those who are written again", () => {
      const now = accounts({ a: 4700, b: 2600, c: -500, d: 3000 });
      const kept = keptOut(now, dues);
      assert.deepEqual(kept, { dues: 3000, advances: 0 });
      const ones = (x, amount) => oneAmountsForward(all(x), closedWith(amount), totals, kept);
      const pressed = applied(items(4000), forwardUpdates("y", dues, ones(items(4000), 7000), items(4000)));
      assert.deepEqual(pressed.o1, item(4000, { was: 7000, toMembers: 3000 }), "Asha's 1,000 are back, Dinesh's 3,000 are his");
      assert.deepEqual(ones(pressed, 7000).back, [], "nothing changes any more");
      assert.deepEqual(applied(pressed, forwardUpdates("y", {}, ones(pressed, 8000), pressed)).o1, item(5000, { was: 8000, toMembers: 3000 }));
      assert.equal(oneAmountsForwardText(ones(pressed, 8000), String), "“Members' dues”, kept as one amount, becomes 5000: last year closed with 8000, and 3000 is entered for members.");
      assert.deepEqual(ones(pressed, 0).replaced.map((o) => o.name), ["Members' dues"], "one that last year doesn't close with any more goes");
    });

    it("stays there when only the others are brought forward", () => {
      const now = accounts({ a: 4700, b: 2100, c: -500, d: 3000 });
      assert.deepEqual(keptOut(now, dues, ["b"]), { dues: 4000, advances: 0 });
      assert.deepEqual(oneAmountsForward(all(items(4000)), closedWith(7000), totals, keptOut(now, dues, ["b"])).back, []);
      // Somebody else paid ahead out of the advances in one amount.
      const both = { ...items(1000), o3: { account: "custom:adv", amount: 900 } };
      const ahead = moved(both, 200, "custom:adv");
      const kept = keptOut(accounts({ a: 4700, b: 2100, c: -700 }), dues, ["b"]);
      const back = oneAmountsForward(all(ahead), (account) => ({ "custom:all": 7000, "custom:adv": 900 })[account] || 0, totals, kept).back;
      assert.deepEqual([kept, back], [{ dues: 1000, advances: 200 }, []]);
    });

    it("stays known when the one amount is typed again, with a note or another amount", () => {
      const closing = [item(7000)];
      const again = (x) => lessKept(closing, all(x), keptOut(accounts({ a: 3000 }), {}))[0].amount;
      const { o1 } = items(3000);
      const typed = (amount, more = {}) => typedAgain(item(amount, more), o1);
      assert.deepEqual(typed(4000, { note: "as per the audited accounts" }), { ...o1, note: "as per the audited accounts" });
      assert.deepEqual(typed(4500), item(4500, { was: 7500, toMembers: 3000 }));
      assert.deepEqual([4000, 4500].map((amount) => again({ o1: typed(amount) })), [4000, 4000], "Asha's 3,000 don't come back");
      assert.deepEqual(typed(4000, { account: "payables" }), item(4000, { account: "payables" }), "another account");
      assert.deepEqual(typedAgain(item(7000), item(6000)), item(7000), "nothing was entered for members");
      // One of two entries of the same item.
      const two = moved({ o1: item(20000), o2: item(10000) }, 9000);
      const known = (x) => { const [{ amount, was, toMembers }] = all(x).dues; return [amount, was, toMembers]; };
      assert.deepEqual([known({ ...two, o1: typedAgain(item(11500), two.o1) }), known({ ...two, o2: item(10500) })], Array(2).fill([21500, 30500, 9000]));
    });

    it("is all of the difference for a member who had paid ahead", () => {
      // Charu closed 500 ahead. 1,200 of the 7,000 were hers, so she starts with 700 owed.
      const openings = accounts({ ...OWN, c: 700 });
      assert.deepEqual(changedSinceLastYear(people, YEAR, last(OWN), openings, all(items(1200))), []);
      assert.deepEqual(keptOut(openings, dues, ["b"], all(items(1200))), { dues: 1200, advances: 0 });
      const one = all({ o1: item(7000) });
      assert.deepEqual(openingMoved(-500, 700, -500, one), { dues: 1200, advances: 0 });
      assert.deepEqual(openingMoved(700, -500, -500, one), { dues: -1200, advances: 0 }, "a typing mistake put right");
      assert.deepEqual(openingMoved(-500, 700, 0, one).dues, 700, "an advance typed here, that last year's books don't have");
      const both = all({ o1: item(7000), o3: { account: "custom:adv", amount: 900 } });
      assert.deepEqual(openingMoved(-500, 700, -500, both), { dues: 700, advances: -500 }, "the advances are one amount too");
    });

    it("is no change of last year's books, and a real one is still said", () => {
      const said = (openings, x, closing = OWN) => changedSinceLastYear(people, YEAR, last(closing), accounts(openings), all(x)).map((c) => c.member.id);
      const own = { a: 3700, b: 2600, c: -500 };
      assert.deepEqual(said({ ...own, a: 4700 }, items(1000)), []);
      assert.deepEqual(said({ ...own, a: 4700, d: 3000 }, items(4000)), [], "with the part of a member who had left");
      assert.deepEqual(said({ ...own, a: 4700, b: 2100 }, items(1000)), ["b"], "Bharat's dues of last year were corrected");
      assert.deepEqual(said({ ...own, a: 5300 }, items(1000)), ["a"], "more than came out of the one amount");
      assert.deepEqual(said({ ...own, a: 4700 }, { o1: item(7000) }), ["a"], "nothing came out of it");
      // A receipt of last year was moved from one member to another: together they are as before.
      assert.deepEqual(said({ ...own, a: 2700, b: 3600 }, { o1: item(7000) }), ["a", "b"]);
      assert.deepEqual(said({ ...own, a: 2700, b: 3600 }, items(1000)), ["a"], "only as far as it can be the part");
      assert.deepEqual(said({ ...own, a: 4700, b: 3100 }, items(1000)), ["a", "b"], "which of the two it is isn't known");
      // Paid ahead, out of the advances in one amount.
      const ahead = moved({ o3: { account: "custom:adv", amount: 900 } }, 200, "custom:adv");
      assert.deepEqual([said({ ...own, c: -700 }, ahead), said({ ...own, c: -300 }, ahead)], [[], ["c"]]);
    });
  });

  it("give way to a list: without a kind whichever column is filled, the others with their own", () => {
    const items = [{ name: "Members' dues" }, { name: "Repair fund dues" }];
    const names = (columns) => replacedBy(items, columns).map((i) => i.name);
    assert.deepEqual(names([{ name: "Maintenance", total: 30000 }]), ["Members' dues"]);
    assert.deepEqual(names([{ name: "Maintenance", total: 30000 }, { name: "Repair fund", total: 10 }]), ["Members' dues", "Repair fund dues"]);
    assert.deepEqual(names([{ name: "", total: 30000 }]), ["Members' dues", "Repair fund dues"], "one column for all dues");
    assert.deepEqual(names([{ name: "Maintenance", total: 0 }]), []);
  });

  it("have the same head with and without the word dues", () => {
    ["Conveyance", "Conveyance dues", "Arrears of conveyance"].forEach((name) => assert.deepEqual(ownHeadsOfKind(name, [], []), ["Conveyance Deed Contribution"], name));
    ["Maintenance dues", "Dues", "Water dues", ""].forEach((name) => assert.deepEqual(ownHeadsOfKind(name, [], []), [], name));
  });

  it("name the heads of their own that last year's dues are paid under", () => {
    const owed = (name, amount) => ({ openingDue: amount, openingParts: [{ name, amount }] });
    const charges = [{ name: "Terrace work", incomeHead: "Terrace work fee" }, { name: "Maintenance", incomeHead: "Member Contribution A/C" }];
    const heads = headsOfOpeningDues([owed("Conveyance", 300), owed("Conveyance", 200), owed("Terrace work dues", 50), owed("Maintenance", 10), owed("Interest on dues", 5), { openingDue: 40 }, null], charges, []);
    assert.deepEqual(Object.fromEntries(heads), { "Conveyance Deed Contribution": { name: "Conveyance", members: 2 }, "Terrace work fee": { name: "Terrace work dues", members: 1 } });
    // Money for conveyance also came in under heads the society typed.
    for (const name of ["Conveyance", "Conveyance Deed dues"]) {
      assert.deepEqual([...headsOfOpeningDues([owed(name, 300)], charges, ["Donation", "Conveyance", "Conveyance Charges"]).keys()], ["Conveyance Deed Contribution", "Conveyance", "Conveyance Charges"], name);
    }
    assert.deepEqual(ownHeadsOfKind("Transfer Fee dues", [], ["Transfer charges", "Donation"]), ["Transfer Fee", "Transfer charges"]);
    assert.deepEqual(ownHeadsOfKind("Shed", [], ["Shed", "Shed repair"]), ["Shed"]);
  });

  it("a list that comes to less than what it replaces is noticed", () => {
    const list = (...amounts) => amounts.map((opening) => ({ opening, parts: [] }));
    assert.deepEqual(listFallsShort(list(0, 0), list(4000, 0), [{ amount: 6000 }]), { less: 2000, listed: 0, oneAmount: 6000 });
    assert.equal(listFallsShort(list(1000, 0), list(5000, 1000), [{ amount: 6000 }]).less, 1000);
    assert.equal(listFallsShort(list(0, 0), list(6000, -500), [{ amount: 6000 }]).less, 0);
    // Nothing is replaced: a list that was corrected to less is what was typed.
    assert.equal(listFallsShort(list(5000), list(4000), []).less, 0);
  });
  it("a corrected amount keeps its interest, and its kinds", () => {
    const parts = [{ name: "Maintenance", amount: 3700 }, { name: "Interest on arrears", amount: 293 }];
    assert.deepEqual(openingChanged(parts, 4093, 293).parts, [{ name: "Maintenance", amount: 3800 }, parts[1]]);
    assert.deepEqual(openingChanged(parts, 200, 293).parts, [{ name: "Interest on arrears", amount: 200 }]);
    assert.deepEqual(openingChanged([], 9000, 0, "Members' dues"), { opening: 9000, parts: [] });
    assert.deepEqual(openingChanged([], 9000, 0, "Repair fund dues").parts, [{ name: "Repair fund dues", amount: 9000 }]);
    assert.deepEqual(openingChanged(parts, -50, 293), { opening: -50, parts: [] });
  });

  it("interest typed in the list is saved as interest", () => {
    const list = [{ memberId: "p", opening: 0, parts: [] }];
    const entries = { p: openingEntry([{ name: "Maintenance", amount: 8000 }, { name: "Interest on dues", amount: 2000 }], 0) };
    const { updates } = openingListUpdates({ yearId: "y", members: list, entries, items: [] });
    assert.equal(updates["financialYears/y/memberDues/p/openingInterest"], 2000);
    assert.equal(updates["financialYears/y/memberDues/p/openingDue"], 10000);
  });
});
