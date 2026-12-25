// "Do the books agree?" (src/lib/agreements.ts): the thirteen comparisons an
// auditor starts with, what each says when it differs or can't be made yet,
// and the paper for the file. All names and amounts are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { headKey } from "../../src/lib/accounts.ts";
import { agreementPaper, agreementsOfYear, auditorPlace, countsOf } from "../../src/lib/agreements.ts";
import { carriedFromRecords, openingFields } from "../../src/lib/carryForward.ts";
import { normaliseInterest } from "../../src/lib/memberDues.ts";
import { papersXml } from "../../src/lib/paper.ts";
import { normaliseSociety } from "../../src/lib/society.ts";
import { reportsOfYear } from "../../src/lib/yearChecks.ts";
import { accountsOfYear, statementsOfYear } from "../../src/lib/yearBooks.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const NOW = at(1, 9, 2024);
const society = normaliseSociety({ name: "Sample Society", registrationNo: "X/1", state: "Maharashtra" });

const heads = {
  h1: { name: "Maintenance", frequency: "yearly", mode: "same", amount: 1200, incomeHead: "Member Contribution A/C", order: 0 },
  h2: { name: "Sinking Fund", frequency: "yearly", mode: "same", amount: 300, incomeHead: "Member Contribution A/C", order: 1 },
};
const chart = {
  funds: { sf: { name: "Sinking fund", kind: "sinking" } },
  heads: { [headKey("demand", "Sinking Fund")]: "fund:sf" },
  banks: { b2: { name: "Second Demo Bank", createdAt: 1 } },
  custom: { pump: { name: "Water pump", side: "asset", fixed: true, rate: 25, createdAt: 1 } },
};
const shares = { shares: 10, shareValue: 500 };
const members = [
  { id: "a", name: "Asha Demo", wing: "A", flatNumber: "1", register: shares },
  { id: "b", name: "Bharat Demo", wing: "A", flatNumber: "2", register: shares },
];
const paid = (id, memberId, date, amount, more = {}) => ({
  id, date, amount, transactionType: "income", type: "credit", memberId, incomeType: "Member Contribution A/C", paymentMethod: "cash", receiptNumber: id, ...more,
});
const spent = (id, date, amount, expenseType, more = {}) => ({ id, date, amount, transactionType: "expense", type: "debit", expenseType, paymentMethod: "bank", ...more });
const adjust = (date, lines, more = {}) => ({ date, narration: "Adjustment", lines: lines.map(([account, debit, credit]) => ({ account, debit, credit })), ...more });
const deposit = { id: "f", bank: "Sample Bank", number: "41", principal: 5000, rate: 7, startDate: at(1, 7, 2021), maturityDate: at(1, 7, 2025), payout: "payout", status: "active" };

const first = {
  id: "one", year: "2022-2023", cashOpeningBalance: 100, bankOpeningBalance: 5000, bankOpenings: { b2: 700 }, demands: heads,
  openingBalances: {
    o1: { account: "custom:pump", amount: 2000 },
    o2: { account: "shareCapital", amount: 1000 },
    o3: { account: "fund:sf", amount: 3000 },
    o4: { account: "investments", amount: 5000 },
  },
  journals: { depreciation: adjust(at(31, 3, 2023), [["exp:Depreciation", 500, 0], ["custom:pump", 0, 500]]) },
};
const firstEntries = [paid("1", "a", at(10, 5, 2022), 1500), paid("2", "b", at(12, 5, 2022), 1400), spent("3", at(20, 5, 2022), 900, "Electric Bill")];
const carried = openingFields(carriedFromRecords({ chart, year: first, members, transactions: firstEntries, legacyOpening: {} }, "2023-2024", NOW), (() => { let n = 0; return () => `k${++n}`; })());
const second = {
  id: "two", year: "2023-2024", demands: heads, openingFrom: "one", ...carried,
  journals: {
    depreciation: adjust(at(31, 3, 2024), [["exp:Depreciation", 375, 0], ["custom:pump", 0, 375]]),
    unpaid: adjust(at(31, 3, 2024), [["exp:Water Bill", 260, 0], ["payables", 0, 260]], { reverseNextYear: true }),
    fund: adjust(at(31, 3, 2024), [["generalFund", 200, 0], ["fund:sf", 0, 200]]),
  },
};
const secondEntries = [
  paid("4", "a", at(10, 5, 2023), 1900, { paymentMethod: "upi" }),
  paid("5", "b", at(12, 5, 2023), 1000),
  spent("6", at(20, 5, 2023), 700, "Electric Bill", { bankId: "b2" }),
  spent("7", at(30, 3, 2024), 250, "Printing & Stationary", { paymentMethod: "cheque", chequeNumber: "12", clearedOn: at(4, 4, 2024) }),
];

const yearOf = ({ year = second, entries = secondEntries, people = members, setup = chart, fds = [deposit], records = {}, last = first, lastEntries = firstEntries, now = NOW } = {}) => {
  const booksOf = (y, list) => y && accountsOfYear(y, list, statementsOfYear(y, people, list), setup, now);
  const { statements, demands } = statementsOfYear(year, people, entries);
  const input = {
    data: {
      society, year, previousYear: last, members: people, transactions: entries, yearEntries: entries, previousTransactions: last ? lastEntries : [], demands,
      interest: normaliseInterest(null), statements, fds, chart: { ...setup, records },
    },
    chart: setup, accounts: booksOf(year, entries), previous: booksOf(last, lastEntries), now,
  };
  return { input, checks: agreementsOfYear(input) };
};
const typed = { counts: { "2023-2024": { cash: 4000, banks: { main: 6000, b2: 0 } } } };
const change = (more) => ({ ...second, ...more });
const journals = (more) => ({ journals: { ...second.journals, ...more } });
const without = (key) => ({ journals: Object.fromEntries(Object.entries(second.journals).filter(([id]) => id !== key)) });
const states = (checks) => checks.map((c) => c.state).join(" ");
const figures = (check) => check.comparisons.map((c) => [c.figure.amount, c.mustEqual.amount]);

describe("a year with everything entered", () => {
  const { checks } = yearOf({ records: typed });
  it("agrees thirteen times", () => {
    assert.equal(checks.length, 13);
    assert.deepEqual(checks.map((c) => c.no), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    assert.equal(states(checks), Array(13).fill("agrees").join(" "));
    assert.deepEqual(
      checks.flatMap((c) => (c.why ? [[c.no, c.why]] : [])),
      [
        [4, "Cheques still on their way to the bank are allowed for, as in Bank check."],
        [8, "₹2,400.00 is income, ₹600.00 went into funds."],
        [13, "The balance went from ₹9,800.00 to ₹10,415.00, with ₹200.00 taken out of it."],
      ],
      "nothing else to say about what agrees",
    );
  });
  it("puts the figures of the reports beside each other", () => {
    const of = (no) => figures(checks[no - 1]);
    assert.deepEqual(of(3), [[4000, 4000]]);
    assert.deepEqual(of(4), [[6000, 6000], [0, 0]], "the cheque that was still on its way is allowed for");
    assert.deepEqual(of(5), [[9750, 9750]]);
    assert.deepEqual(of(6), [[600, 600], [400, 400]], "dues and advances are kept apart");
    assert.deepEqual(of(7), [[1000, 1000]]);
    assert.match(checks[6].comparisons[0].figure.what, /20 shares/);
    assert.deepEqual(of(8), [[3000, 3000]]);
    assert.deepEqual(of(9), [[4400, 4400]]);
    assert.deepEqual(of(10), [[5000, 5000]]);
    assert.deepEqual(of(11), [[1125, 1125]]);
    assert.deepEqual(of(12), [[260, 260]]);
    assert.match(checks[11].comparisons[0].figure.what, /1 item$/);
    assert.deepEqual(of(13), [[815, 815]]);
  });
});

describe("the two figures that are typed", () => {
  it("are asked for where the books can't know them", () => {
    const { checks } = yearOf();
    assert.deepEqual([checks[2].state, checks[3].state], ["type", "type"]);
    assert.deepEqual([checks[2], checks[3]].flatMap((c) => c.comparisons.map((x) => x.typed.key)), ["cash", "main", "b2"]);
    assert.equal(checks[3].link.path, "/papers/bank-letter");
    assert.equal(checks.filter((c) => c.state === "agrees").length, 11);
  });
  it("say by how much they differ, each bank for itself", () => {
    const { checks } = yearOf({ records: { counts: { "2023-2024": { cash: 3980, banks: { main: 6000, b2: 45 } } } } });
    assert.deepEqual([checks[2].state, checks[2].comparisons[0].difference, checks[2].link.path], ["differs", 20, "/cashbook"]);
    assert.deepEqual([checks[3].state, ...checks[3].comparisons.map((c) => c.state)], ["differs", "agrees", "differs"]);
    assert.equal(checks[3].link.path, "/bank");
  });
  it("take the balance typed in Bank check where no certificate is typed", () => {
    const brs = { "2024-03": { balance: 6000, paper: "passbook", seenOn: at(5, 4, 2024) } };
    const { checks } = yearOf({ year: change({ brs }), records: { counts: { "2023-2024": { banks: { b2: 0 } } } } });
    assert.equal(checks[3].state, "agrees");
    assert.equal(checks[3].comparisons[0].mustEqual.what, "Bank: from Bank check");
    const both = yearOf({ year: change({ brs }), records: { counts: { "2023-2024": { banks: { main: 6100, b2: 0 } } } } }).checks[3];
    assert.deepEqual([both.state, both.comparisons[0].difference], ["differs", -100]);
    assert.match(both.why, /In Bank check, for the same day: Bank ₹6,000\.00\.$/);
  });
  it("name each bank whose Bank check says something else", () => {
    const brs = { "2024-03": { balance: 6000, paper: "passbook", seenOn: at(5, 4, 2024) } };
    const brsBanks = { b2: { "2024-03": { balance: 30, paper: "passbook", seenOn: at(5, 4, 2024) } } };
    const { why } = yearOf({ year: change({ brs, brsBanks }), records: { counts: { "2023-2024": { banks: { main: 6100, b2: 45 } } } } }).checks[3];
    assert.match(why, /In Bank check, for the same day: Bank ₹6,000\.00; Second Demo Bank ₹30\.00\./);
  });
  it("are read from the records of their year, and nil is an amount", () => {
    assert.deepEqual(countsOf({ records: typed }, "2023-2024"), { cash: 4000, banks: { main: 6000, b2: 0 } });
    assert.deepEqual(countsOf({ records: typed }, "2022-2023"), { cash: null, banks: {} });
    assert.deepEqual(countsOf(null, undefined), { cash: null, banks: {} });
  });
});

describe("what usually makes them differ", () => {
  const one = (no, options) => yearOf({ records: typed, ...options }).checks[no - 1];
  it("1: last year's sheet or an adjustment that doesn't balance", () => {
    const sheet = { ...second.openingBalances, x: { account: "generalFund", amount: 1 } };
    const gap = one(1, { year: change({ openingBalances: sheet }) });
    assert.deepEqual([gap.state, gap.link.path], ["differs", "/last-year"]);
    const half = one(1, { year: change(journals({ x: adjust(at(31, 3, 2024), [["exp:Water Bill", 40, 0]]) })) });
    assert.deepEqual([half.state, half.comparisons[0].difference, half.link.path], ["differs", 40, "/adjustments"]);
  });
  it("2: names the balances that are not last year's", () => {
    const opening = one(2, { year: change({ cashOpeningBalance: 2900, bankOpeningBalance: 4200 }) });
    assert.equal(opening.state, "differs");
    assert.equal(opening.comparisons[0].state, "agrees", "the totals can be the same all the same");
    assert.deepEqual(opening.comparisons.slice(1).map((c) => [c.figure.what.split(",")[0], c.difference]), [["Bank", 100], ["Cash in hand", -100]]);
    assert.equal(opening.link.path, "/last-year");
  });
  it("2: says when nothing is brought forward yet, instead of a long list", () => {
    for (const demands of [second.demands, undefined]) {
      const bare = one(2, { year: { id: "two", year: "2023-2024", demands }, entries: [] });
      assert.deepEqual([bare.state, bare.comparisons.length], ["differs", 1]);
      assert.match(bare.why, /aren't brought forward/);
    }
  });
  it("2: can't be made without last year's books", () => {
    const alone = one(2, { last: null });
    assert.deepEqual([alone.state, alone.comparisons[0].mustEqual.amount], ["hand", null]);
    assert.ok(alone.comparisons[0].figure.amount > 0, "the auditor compares it with the signed sheet");
    assert.match(alone.why, /isn't kept in this app/);
  });
  it("5: a transfer entered once", () => {
    const entries = [...secondEntries, spent("8", at(1, 6, 2023), 150, "Contra", { paymentMethod: "cash" })];
    const rp = one(5, { entries });
    assert.deepEqual([rp.state, rp.comparisons[0].difference, rp.link.path], ["differs", 150, "/transactions"]);
  });
  it("6: money that is in nobody's account", () => {
    const entries = [...secondEntries, paid("8", null, at(1, 6, 2023), 90, { memberName: "Unknown", paymentMethod: "bank" })];
    const dues = one(6, { entries });
    assert.deepEqual(dues.comparisons.map((c) => c.state), ["agrees", "differs"]);
    assert.equal(dues.link.path, "/transactions");
  });
  it("7: shares", () => {
    const [a, b] = members;
    const missing = one(7, { people: [a, { ...b, register: null }] });
    assert.deepEqual([missing.state, missing.comparisons[0].difference], ["differs", -500]);
    const empty = one(7, { people: members.map((m) => ({ ...m, register: null })) });
    assert.deepEqual([empty.state, empty.comparisons[0].figure.amount, empty.link.path], ["type", null, "/registers"]);
  });
  it("10: deposits", () => {
    assert.deepEqual([one(10, { fds: [] }).state, one(10, { fds: [] }).link.path], ["type", "/funds"]);
    assert.deepEqual([one(10, { fds: [{ ...deposit, principal: 4000 }] }).state], ["differs"]);
  });
  it("11: depreciation that isn't entered", () => {
    const worn = one(11, { year: change(without("depreciation")) });
    assert.deepEqual([worn.state, worn.comparisons[0].difference], ["differs", -375]);
    assert.equal(worn.why, "Depreciation isn't entered: Water pump 25%.");
  });
  it("12: an unpaid amount that is for nothing in particular", () => {
    const openingBalances = { ...second.openingBalances, x: { account: "payables", amount: 90 } };
    const bills = one(12, { year: change({ openingBalances }) });
    assert.deepEqual([bills.state, ...figures(bills)[0], bills.link.path], ["differs", 260, 350, "/last-year"]);
    const none = one(12, { year: change(without("unpaid")) });
    assert.deepEqual([none.state, none.link.path], ["none", "/adjustments"]);
  });
  it("13: an honorarium paid out of the surplus is no expense, and is named", () => {
    const setup = { ...chart, heads: { ...chart.heads, [headKey("expense", "Honorarium")]: "generalFund" } };
    const result = one(13, { setup, entries: [...secondEntries, spent("8", at(5, 9, 2023), 90, "Honorarium")] });
    assert.deepEqual([result.state, result.comparisons[0].figure.amount, result.comparisons[0].mustEqual.amount], ["agrees", 815, 815]);
    assert.match(result.why, /to ₹10,325\.00, with ₹290\.00 taken out of it\.$/);
  });
  it("13: a deficit is compared as a deficit", () => {
    const entries = [...secondEntries, spent("8", at(1, 6, 2023), 3000, "Repairs & Maintenance")];
    const result = one(13, { entries });
    assert.equal(result.state, "agrees");
    assert.match(result.comparisons[0].figure.what, /^Deficit/);
    assert.ok(result.comparisons[0].figure.amount > 0);
  });
  it("says the same of the registers as the year's checks", () => {
    for (const options of [{}, { fds: [] }, { fds: [{ ...deposit, principal: 4000 }] }, { people: members.map((m) => ({ ...m, register: null })) }]) {
      const { input, checks } = yearOf(options);
      const tones = Object.fromEntries(reportsOfYear(input.data, chart, input.accounts, {}, NOW).checks.map((c) => [c.id, c.tone]));
      const words = { ok: "agrees", warning: "differs", info: "type" };
      assert.deepEqual([checks[6].state, checks[9].state], [words[tones.shares], words[tones.deposits]]);
    }
  });
});

describe("before the last day, and without books", () => {
  it("compares what can be compared in a running year", () => {
    const { checks, input } = yearOf({ now: at(1, 1, 2024), records: typed });
    assert.deepEqual([checks[2].state, checks[3].state], ["later", "later"], "cash and certificates are for the last day");
    assert.match(checks[2].why, /31\/03\/2024/);
    assert.equal(checks[4].state, "agrees");
    const paper = agreementPaper(input);
    assert.match(paper.lines[0].text, /isn't over yet/);
    const apart = yearOf({ now: at(1, 1, 2024), people: [members[0], { ...members[1], register: null }] });
    assert.ok(apart.checks.some((c) => c.state === "differs"));
    assert.ok(!agreementPaper(apart.input).lines.some((l) => l.kind === "heading"), "differences are put right, not explained");
    assert.match(paper.subtitle, /as on 01\/01\/2024/);
  });
  it("doesn't ask for depreciation then", () => {
    assert.equal(yearOf({ now: at(1, 1, 2024), year: change(without("depreciation")) }).checks[10].state, "agrees");
  });
  it("has nothing to compare in an empty society", () => {
    const { checks, input } = yearOf({ year: { id: "e", year: "2023-2024" }, entries: [], people: [], setup: {}, fds: [], last: null });
    assert.equal(states(checks), Array(13).fill("none").join(" "));
    assert.ok(checks.every((c) => c.why), "each says why");
    assert.equal(agreementPaper(input).lines.find((l) => l.kind === "table").table.rows.length, 13);
  });
  it("doesn't hold the shares and deposits against a year without entries", () => {
    const { checks } = yearOf({ year: { id: "e", year: "2023-2024" }, entries: [], last: null });
    assert.deepEqual([checks[6].state, checks[9].state], ["none", "none"]);
    assert.equal(checks[6].why, "Nothing is entered in this year yet.");
  });
});

describe("the line above the signatures", () => {
  const people = [members[0], { ...members[1], register: null }];
  const found = (options) => {
    const { input } = yearOf({ records: typed, ...options });
    return agreementPaper(input).lines.at(-3).text.replace("Agreement of the books, financial year 2023-2024: ", "");
  };
  const counted = (more) => ({ records: { counts: { "2023-2024": { cash: 4000, banks: { main: 6000, b2: 0 }, ...more } } } });
  it("says that nothing differs when all was compared and agrees", () => {
    assert.equal(found(), "nothing differs.");
    // Nothing to compare where the society has none of it.
    assert.equal(found({ year: change(without("unpaid")) }), "nothing differs.");
  });
  it("counts what differs, in a running year too", () => {
    assert.equal(found({ people }), "1 of 13 comparisons differs.");
    assert.equal(found({ people, fds: [{ ...deposit, principal: 4000 }] }), "2 of 13 comparisons differ.");
    assert.equal(found({ people, now: at(1, 1, 2024) }), "1 of 13 comparisons differs, 2 of 13 still to be compared.");
  });
  it("counts what is still to be typed, compared by hand or waited for", () => {
    assert.equal(found({ records: {} }), "2 of 13 still to be compared.");
    assert.equal(found({ last: null }), "1 of 13 still to be compared.");
    assert.equal(found({ now: at(1, 1, 2024) }), "2 of 13 still to be compared.");
    assert.equal(found(counted({ banks: { main: 6000 } })), "1 of 13 still to be compared.");
    assert.equal(found(counted({ banks: { main: 6100 } })), "1 of 13 comparisons differs, 1 of 13 still to be compared.", "one bank differs, the other isn't typed yet");
  });
  it("doesn't say so of a year in which nothing is entered", () => {
    assert.equal(found({ year: { id: "e", year: "2023-2024" }, entries: [], people: [], setup: {}, fds: [], last: null }), "nothing to compare yet.");
  });
});

describe("the paper for the file", () => {
  const { input } = yearOf({ people: [members[0], { ...members[1], register: null }], records: { counts: { "2023-2024": { banks: { main: 6000 } } } } });
  const paper = agreementPaper(input);
  const table = paper.lines.find((l) => l.kind === "table").table;
  it("has every comparison, and room for what isn't known", () => {
    const row = (no) => table.rows[table.rows.findIndex((r) => r[0] === String(no))];
    assert.deepEqual(row(3).slice(2), [4000, "Cash counted that day", null, ""]);
    assert.equal(row(1)[5], "Agrees");
    assert.equal(row(7)[5], "500.00");
    assert.equal(table.rows.filter((r) => !r[0]).length, 2, "the second bank, and what is paid in advance");
    assert.ok(paper.lines.some((l) => l.kind === "fill" && /^No\. 7, share capital:/.test(l.label)));
  });
  it("is signed by the auditor and the society", () => {
    const { places } = paper.lines.at(-1);
    assert.deepEqual(places.map((p) => (typeof p === "string" ? p : p.name)), ["Auditor", "Chairman", "Secretary", "Treasurer"]);
    assert.deepEqual(auditorPlace({ firm: "Demo & Co.", name: "Dinesh Demo", udin: "x" }), { above: ["For Demo & Co."], name: "Dinesh Demo", below: ["Auditor"] });
  });
  it("opens in Word", () => {
    const xml = papersXml([paper]);
    for (const words of [
      "Agreement of the books", "Financial year 2023-2024, as on 31/03/2024", "Trial balance, debit side", "500.00", "How the differences are explained",
      "financial year 2023-2024: 1 of 13 comparisons differs, 2 of 13 still to be compared.",
    ])
      assert.ok(xml.includes(words), words);
  });
});
