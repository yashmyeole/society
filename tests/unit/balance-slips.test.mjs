// Balance slips (src/lib/balanceSlips.ts): what each flat owes on a day as in
// the ledger, the No dues letter and the balance sheet, what it is made up of
// and how it came about, who gets a slip, three on a page, and the list to
// tick off. All names and amounts are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { balanceSlips, slipList, slipPapers } from "../../src/lib/balanceSlips.ts";
import { owedOn } from "../../src/lib/noDues.ts";
import { normaliseSociety } from "../../src/lib/society.ts";
import { memberDuesLines } from "../../src/lib/yearEndReport.ts";
import { statementsOfYear } from "../../src/lib/yearBooks.ts";
import { normaliseInterest } from "../../src/lib/memberDues.ts";

const at = (d, m, y = 2021) => new Date(y, m - 1, d).getTime();
const LAST = at(31, 3, 2022);
const received = (id, date, amount, memberId, more = {}) => ({
  id, yearId: "y", date, amount, transactionType: "income", type: "credit", incomeType: "Member Contribution A/C", paymentMethod: "bank", memberId, receiptNumber: id, ...more,
});
const flat = (id, name, flatNumber, more = {}) => ({ id, name, wing: "A", flatNumber, ...more });
const members = [
  flat("m1", "Asha Demo", "1"),
  flat("m2", "Bharat Demo", "2", { exitDate: at(10, 6), nextMemberId: "m4" }),
  flat("m4", "Dinesh Demo", "2", { joinDate: at(10, 6), previousMemberId: "m2", transferBalance: "carry" }),
  flat("m3", "Charu Demo", "3"),
];
const transactions = [
  received("11", at(5, 4), 1000, "m1"),
  received("12", at(6, 4), 1150, "m2"),
  received("13", at(7, 5), 500, "m1"),
  received("14", at(9, 5), 700, "m1", { paymentMethod: "cheque", chequeNumber: "301" }),
  received("back", at(20, 5), 700, "m1", { type: "debit", receiptNumber: "14", bounceOf: "14", paymentMethod: "cheque", chequeNumber: "301" }),
  { id: "ref", yearId: "y", date: at(25, 5), amount: 300, transactionType: "expense", type: "debit", expenseType: "Advance Return", paymentMethod: "bank", memberId: "m3" },
  received("15", at(8, 7), 9000, "m4"),
];
const year = {
  id: "y",
  year: "2021-2022",
  demands: {
    h1: { name: "Maintenance", frequency: "monthly", mode: "same", amount: 1000, order: 0 },
    h2: { name: "Sinking Fund", frequency: "yearly", mode: "same", amount: 600, order: 1 },
  },
  memberDues: {
    m1: { openingDue: 1500, writeOffs: { w1: { date: at(28, 5), lines: [{ account: "exp:Bad debts written off", amount: 200 }], meetingDate: at(20, 5), certificate: "1" } } },
    m3: { openingDue: -15000 },
  },
};
const society = normaliseSociety({ name: "Sample Society" });
const load = ({ year: more = {}, members: who = members, transactions: entries = transactions } = {}) => {
  const y = { ...year, ...more };
  return { society, year: y, yearLabel: y.year, members: who, transactions: entries, interest: normaliseInterest(y.interest), ...statementsOfYear(y, who, entries) };
};
const cents = (n) => Math.round(n * 100) / 100 || 0;
const total = (list, of = (x) => x.amount) => cents(list.reduce((s, x) => s + of(x), 0));
const options = (more = {}) => ({ society, yearLabel: "2021-2022", day: LAST, printed: at(1, 4, 2022), ...more });
const withInterest = { year: { interest: { rate: 12, graceDays: 0 } } };

describe("the balance on a day", () => {
  it("is the member's account on the last day, with the interest of the last month", () => {
    const data = load(withInterest);
    const slips = balanceSlips(data, LAST);
    slips.forEach((s) => assert.equal(s.balance, data.statements.get(s.memberId).closingDue, s.name));
    assert.ok(slips.some((s) => s.parts.some((p) => p.name === "interest")));
  });
  it("is what the No dues letter says, also on the days interest is charged: a month's last, a seller's last", () => {
    const data = load(withInterest);
    [at(1, 4), at(5, 4), at(30, 4), at(8, 5), at(20, 5), at(31, 5), at(9, 6), at(10, 6), at(30, 6), at(15, 9), LAST].forEach((day) =>
      balanceSlips(data, day).forEach((s) => assert.equal(s.balance, owedOn(data, s.memberId, day), `${s.name} ${new Date(day).toDateString()}`)),
    );
    const april = (day) => owedOn(data, "m1", day) - owedOn(load(), "m1", day);
    assert.equal(april(at(29, 4)), 0);
    assert.ok(april(at(30, 4)) > 0, "April's interest");
  });
  it("is made up of its parts, and comes about step by step", () => {
    for (const more of [{}, withInterest])
      for (let day = at(1, 4); day <= LAST; day = new Date(day).setDate(new Date(day).getDate() + 9))
        balanceSlips(load(more), day).forEach((s) => {
          assert.equal(total(s.steps), s.balance, s.name);
          assert.equal(total(s.parts), Math.max(s.balance, 0), s.name);
        });
  });
  it("tells bills, interest, earlier years and what came with the flat apart", () => {
    const parts = (day, id, more) => balanceSlips(load(more), day).find((s) => s.memberId === id).parts;
    assert.deepEqual(parts(at(30, 4), "m1"), [{ name: "earlier years", amount: 500 }, { name: "bills of FY 2021-2022", amount: 1600 }]);
    assert.deepEqual(parts(at(15, 6), "m4"), [{ name: "taken over with the flat", amount: 2000 }]);
    assert.deepEqual(parts(LAST, "m3", withInterest), []);
  });
});

describe("who gets a slip", () => {
  const names = (day, data = {}) => balanceSlips(load(data), day).map((s) => s.name);
  it("is a member on that day, and who left and still has a balance", () => {
    assert.deepEqual(names(at(9, 6)), ["Asha Demo", "Bharat Demo", "Charu Demo"]);
    assert.deepEqual(names(at(10, 6)), ["Asha Demo", "Dinesh Demo", "Charu Demo"], "his dues went over to the buyer");
    const settles = members.map((m) => (m.id === "m4" ? { ...m, transferBalance: "settle" } : m));
    assert.deepEqual(names(LAST, { members: settles }), ["Asha Demo", "Bharat Demo", "Dinesh Demo", "Charu Demo"]);
  });
  it("is nobody in a society without members, or for a day before the year", () => {
    assert.deepEqual(names(LAST, { members: [], transactions: [] }), []);
    assert.deepEqual(names(at(31, 3)), []);
  });
  it("is everybody also in a year without charges", () => {
    assert.deepEqual(balanceSlips(load({ year: { demands: null } }), LAST).map((s) => s.balance), [-200, -10150, -14700]);
  });
});

describe("the slip", () => {
  const words = (id, day = LAST, more) => {
    const lines = slipPapers(balanceSlips(load(more), day).filter((s) => s.memberId === id), options({ day }))[0].lines;
    // A sign never stands at the end of a line, away from its amount.
    const rows = lines.find((l) => l.kind === "facts").rows.map(([label, value]) => [label, value.replaceAll("\u00a0", " ")]);
    return [lines[0].text, ...lines[2].text.split("\n"), Object.fromEntries(rows)];
  };
  it("says the balance in words, what it is for and how it came about", () => {
    assert.deepEqual(words("m1"), [
      "Sample Society",
      "A - 1 · Asha Demo",
      "Balance on 31/03/2022: ₹12,400.00 to pay",
      {
        "Made up of": "₹12,400.00 bills of FY 2021-2022",
        "Since 01/04/2021": "₹1,500.00 old dues + ₹12,600.00 billed − ₹1,500.00 paid − ₹200.00 written off",
        Receipts: "11, 13, 14 (returned)",
      },
    ]);
    assert.deepEqual(words("m3").slice(2), [
      "Balance on 31/03/2022: ₹2,100.00 paid in advance",
      { "Since 01/04/2021": "− ₹15,000.00 paid in advance + ₹12,600.00 billed + ₹300.00 advance paid back, nothing paid" },
    ]);
    assert.equal(words("m2", at(6, 4))[2], "Balance on 06/04/2021: nothing to pay");
  });
  it("is to come back ten days after it was printed", () => {
    const text = (printed) => slipPapers(balanceSlips(load(), LAST), options({ printed }))[0].lines[1].text;
    assert.match(text(at(1, 4, 2022)), /give it back by 11\/04\/2022/);
    assert.match(text(at(25, 12, 2026)), /give it back by 04\/01\/2027/);
  });
  it("comes three on a page, with a line to cut between them", () => {
    const one = balanceSlips(load(), LAST)[0];
    const kinds = (n) => slipPapers(Array(n).fill(one), options()).map((p) => [p.lines.filter((l) => l.kind === "sign").length, p.lines.filter((l) => l.kind === "gap" && l.as === "cut").length]);
    assert.deepEqual(kinds(7), [[3, 2], [3, 2], [1, 0]]);
    assert.deepEqual(kinds(0), []);
    assert.ok(slipPapers([one], options()).every((p) => p.noHead && !p.title));
  });
  it("comes two on a page where the receipts take many lines", () => {
    const one = { ...balanceSlips(load(), LAST)[0], receipts: Array.from({ length: 14 }, (_, i) => `SAMPLE/2021-22/${100 + i}`) };
    assert.deepEqual(slipPapers([one, one, one], options()).map((p) => p.lines.filter((l) => l.kind === "sign").length), [2, 1]);
  });
});

describe("the list for the auditor", () => {
  it("adds up to the members' dues and advances of the final accounts", () => {
    const data = load(withInterest);
    const { table } = slipList(balanceSlips(data, LAST), options()).lines[0];
    const report = memberDuesLines([...data.statements.values()], true);
    assert.deepEqual(table.footer, [["Total", "3 slips", total(report, (l) => Math.max(l.closing, 0)), total(report, (l) => Math.max(-l.closing, 0)), "", "", ""]]);
    assert.deepEqual(table.rows[2], ["A - 3", "Charu Demo", null, 2100, "", "", ""]);
  });
});
