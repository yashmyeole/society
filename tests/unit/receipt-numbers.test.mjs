// Receipt and voucher numbers: what is missing, used twice or odd, and the
// lists in the order of the numbers. All names and amounts are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { headKey } from "../../src/lib/accounts.ts";
import {
  checkReceiptNumbers, isReceiptNumberUsed, lastNumberGiven, lastReceiptNumber, numberedList, numbersBeside, numbersInWords, numbersWentOn, receiptsWithoutNumber, seriesText, yearsOfSameBooks,
} from "../../src/lib/reports.ts";

const at = (d, m, y = 2025) => new Date(y, m - 1, d).getTime();
let id = 0;
const receipt = (receiptNumber, more = {}) => ({
  id: `t${++id}`, date: at(1, 5), amount: 100, transactionType: "income", type: "credit", incomeType: "Member Contribution A/C", memberName: "Asha Demo", paymentMethod: "cash", receiptNumber, ...more,
});
const paid = (receiptNumber, more = {}) => receipt(receiptNumber, { transactionType: "expense", type: "debit", incomeType: "", memberName: "", expenseType: "Salary", payee: "Watchman", ...more });
const run = (from, to, not = [], text = String) => Array.from({ length: to - from + 1 }, (_, i) => from + i).filter((n) => !not.includes(n)).map((n) => receipt(text(n)));
const names = (list) => list.map((t) => t.receiptNumber);
const beside = (year, entries) => ({ year, entries });

describe("two years with one receipt book", () => {
  it("don't call the other year's numbers missing", () => {
    // 1 to 51 last year and one forgotten receipt, 71; this year 52 to 70, without 60, and 72 on.
    const last = [...run(1, 51, [7]), receipt("71")];
    const now = [...run(52, 70, [60]), ...run(72, 75)];
    const a = checkReceiptNumbers(last, "income", { after: beside("2026-2027", now) });
    assert.deepEqual([a.gaps, a.late, a.elsewhere, a.both, names(a.odd)], [["7"], ["71"], [], [], []]);
    assert.deepEqual(a.list.map(seriesText), ["1 to 51"]);
    const b = checkReceiptNumbers(now, "income", { before: beside("2025-2026", last) });
    assert.deepEqual([b.gaps, b.late, b.elsewhere, b.both], [["60"], [], [{ number: "71", year: "2025-2026" }], []]);
    // Without the other year's entries it is as it was.
    assert.equal(checkReceiptNumbers(last).gapCount, 1 + 19);
  });
  it("name a number that both have used", () => {
    const c = checkReceiptNumbers([...run(1, 51), receipt("52")], "income", { after: beside("2026-2027", run(52, 70)) });
    assert.deepEqual([c.gaps, c.late, c.both], [[], [], [{ number: "52", year: "2026-2027" }]]);
    assert.match(numbersInWords(c, "receipt").join("; "), /^1 receipt number used in FY 2026-2027 too \(52\)$/);
    assert.deepEqual(numbersBeside(c), [{ what: "Used in FY 2026-2027 too", numbers: "52", wrong: true }]);
  });
  it("name each of the two years a number was used in as well", () => {
    const c = checkReceiptNumbers(run(50, 80), "income", { before: beside("2024-2025", run(1, 50)), after: beside("2026-2027", run(80, 120)) });
    assert.deepEqual(numbersInWords(c, "receipt"), ["1 receipt number used in FY 2024-2025 too (50)", "1 receipt number used in FY 2026-2027 too (80)"]);
  });
  it("go on warning about a mistyped number: only one close behind the next year's was entered late", () => {
    const after = beside("2026-2027", run(67, 90));
    for (const typed of ["665", "6700", "512345678901"]) {
      const c = checkReceiptNumbers([...run(1, 65), receipt(typed)], "income", { after });
      assert.deepEqual([c.late, names(c.odd)], [[], [typed]]);
      assert.deepEqual(numbersInWords(c, "receipt"), [`1 receipt number far from the others or not a number (${typed})`]);
    }
    const c = checkReceiptNumbers([...run(1, 66), receipt("91")], "income", { after });
    assert.deepEqual([c.late, c.odd, c.list.map(seriesText)], [["91"], [], ["1 to 66"]]);
  });
  it("can both use two pads, and nothing of the second pad was entered late", () => {
    const last = [...run(1, 60), ...run(101, 140)];
    const now = [...run(61, 100), ...run(141, 180)];
    const c = checkReceiptNumbers(last, "income", { after: beside("2026-2027", now) });
    assert.deepEqual([c.list.map(seriesText), c.late, c.gaps, c.elsewhere.length], [["1 to 140"], [], [], 40]);
    // Also when more of the second pad than of the first was used in the year.
    const [few, rest] = [[...run(1, 40), ...run(101, 160)], [...run(41, 100), ...run(161, 200)]];
    const a = checkReceiptNumbers(few, "income", { after: beside("2026-2027", rest) });
    const b = checkReceiptNumbers(rest, "income", { before: beside("2025-2026", few) });
    assert.deepEqual([a, b].map((x) => [x.gapCount, x.late, x.both, x.elsewhere.length]), [[0, [], [], 60], [0, [], [], 60]]);
  });
  it("keep last year's series whole when the next year has one low number by mistake", () => {
    const c = checkReceiptNumbers(run(1, 100), "income", { after: beside("2026-2027", [...run(101, 140), receipt("60")]) });
    assert.deepEqual([c.list.map(seriesText), c.late, c.both], [["1 to 100"], [], [{ number: "60", year: "2026-2027" }]]);
  });
  it("have nothing to do with each other when the numbers began again", () => {
    const c = checkReceiptNumbers(run(1, 40, [5]), "income", { before: beside("2024-2025", run(1, 60)), after: beside("2026-2027", run(1, 30)) });
    assert.deepEqual([c.gaps, c.late, c.elsewhere, c.both], [["5"], [], [], []]);
  });
  it("miss what is in neither: the later one names it", () => {
    const of = (last, now, kind = "income") => checkReceiptNumbers(now, kind, { before: beside("2025-2026", last) });
    const c = of(run(1, 65), run(68, 90));
    assert.deepEqual([c.gaps, c.list.map(seriesText)], [["66", "67"], ["66 to 90"]]);
    assert.equal(checkReceiptNumbers(run(1, 65), "income", { after: beside("2026-2027", run(68, 90)) }).gapCount, 0, "the earlier one has them all");
    assert.deepEqual(of([paid("V-1"), paid("V-2")], [paid("V-4"), paid("V-5")], "expense").gaps, ["V-3"]);
    // Last year's last one is neither a mistyped number nor a forgotten receipt with one after this year's.
    assert.deepEqual(of([...run(1, 65), receipt("665"), receipt("91")], run(68, 90)).gaps, ["66", "67"]);
    // Up to twenty.
    assert.deepEqual([run(86, 90), run(87, 90)].map((now) => of(run(1, 65), now).gapCount), [20, 0]);
    // Nothing when it began again, or when one of the two has no numbers.
    assert.deepEqual([of(run(1, 65), run(3, 80)), of([], run(68, 90)), of(run(1, 65), [receipt("")])].map((x) => x.gapCount), [0, 0, 0]);
  });
  it("are compared book by book: one goes on, the other begins again", () => {
    const [main, shed] = [(n) => `M-${n}`, (n) => `S-${n}`];
    const last = [...run(1, 30, [], main), ...run(1, 10, [], shed)];
    const now = [...run(30, 60, [], main), ...run(1, 12, [], shed)];
    const a = checkReceiptNumbers(last, "income", { after: beside("2026-2027", now) });
    const b = checkReceiptNumbers(now, "income", { before: beside("2025-2026", last) });
    assert.deepEqual([a.both, b.both], [[{ number: "M-30", year: "2026-2027" }], [{ number: "M-30", year: "2025-2026" }]]);
    assert.deepEqual(a.list.map(seriesText), ["M-1 to M-30", "S-1 to S-10"]);
    // The entry form asks the same: S-1 is free this year, M-30 isn't.
    const { before, after } = yearsOfSameBooks(now, { before: beside("2025-2026", last) }, "income");
    assert.deepEqual([before.year, after, isReceiptNumberUsed(before.entries, "S-1"), isReceiptNumberUsed(before.entries, "M-30")], ["2025-2026", null, false, true]);
  });
});

describe("missing receipt numbers", () => {
  it("are found although one entry has a payment's long reference as its number", () => {
    const c = checkReceiptNumbers([...run(1, 40, [7, 19]), receipt("512345678901")]);
    assert.deepEqual(c.gaps, ["7", "19"]);
    assert.equal(c.gapCount, 2);
    assert.deepEqual(names(c.odd), ["512345678901"]);
    assert.equal(seriesText(c.list[0]), "1 to 40");
  });
  it("are not counted up between two long references of a bank", () => {
    // The first two are the same number to a computer; from one of the others to the next it would count for ever.
    for (const other of ["SBINR52026122612345679", "SBINR52026122612345702"]) {
      const list = [...run(1, 5, [3]), receipt("SBINR52026122612345678"), receipt(other)];
      const c = checkReceiptNumbers(list);
      assert.deepEqual([c.gaps, names(c.odd)], [["3"], ["SBINR52026122612345678", other]]);
      assert.deepEqual(lastNumberGiven(list, {}, "income"), { last: "5", next: "6" });
      assert.deepEqual([isReceiptNumberUsed(list, other), isReceiptNumberUsed(list, "SBINR52026122612345680")], [true, false]);
    }
  });
  it("are looked for in every receipt book", () => {
    const c = checkReceiptNumbers([...run(1, 9, [], (n) => `A-${n}`), ...run(1, 8, [5, 6], (n) => `B-${n}`)]);
    assert.deepEqual(c.gaps, ["B-5", "B-6"]);
    assert.deepEqual(c.list.map(seriesText), ["A-1 to A-9", "B-1 to B-8"]);
    assert.deepEqual(c.odd, []);
  });
  it("are found in numbers that end with the year", () => {
    const c = checkReceiptNumbers(["001/2025-26", "002/2025-26", "004/2025-26"].map((n) => receipt(n)));
    assert.deepEqual(c.gaps, ["003/2025-26"]);
    assert.equal(lastReceiptNumber([receipt("001/2025-26"), receipt("009/2025-26")]).next, "010/2025-26");
    assert.equal(lastReceiptNumber([receipt("2025-26/7")]).next, "2025-26/8");
  });
  it("have zeros in front only where zeros were typed", () => {
    assert.deepEqual(checkReceiptNumbers(run(70, 111, [84, 99])).gaps, ["84", "99"]);
    assert.deepEqual(checkReceiptNumbers(run(8, 111, [9, 99], (n) => String(n).padStart(3, "0"))).gaps, ["009", "099"]);
  });
  it("a second receipt book far on is a series of its own", () => {
    const c = checkReceiptNumbers([...run(1, 50, [3]), ...run(5001, 5020, [5004])]);
    assert.deepEqual(c.gaps, ["3", "5004"]);
    assert.deepEqual(c.odd, []);
  });
  it("two numbers far from each other are no series: nothing is said to be complete", () => {
    const c = checkReceiptNumbers([receipt("5"), receipt("90001")]);
    assert.equal(c.series, null);
    assert.equal(c.odd.length, 2);
    assert.equal(checkReceiptNumbers([receipt("5")]).odd.length, 0, "the first receipt of a year");
  });
});

describe("a year whose next one has begun", () => {
  it("shares its receipt book with it when the numbers go on, also after a forgotten receipt took a later one", () => {
    assert.equal(numbersWentOn(run(1, 51), run(52, 70)), true);
    assert.equal(numbersWentOn([...run(1, 51), receipt("71")], run(52, 70)), true);
    assert.equal(numbersWentOn([paid("V-1"), paid("V-2")], [paid("V-3")], "expense"), true);
  });
  it("has numbers of its own when the next year began again, or in another book", () => {
    assert.equal(numbersWentOn(run(1, 51), run(1, 20)), false);
    assert.equal(numbersWentOn(run(1, 51), run(3, 80)), false);
    assert.equal(numbersWentOn(run(1, 66), run(1, 80, [35])), false, "also with one left out");
    assert.equal(numbersWentOn([receipt("001/2025-26"), receipt("002/2025-26")], [receipt("003/2026-27")]), false);
    assert.equal(numbersWentOn(run(1, 51), []), false);
    assert.equal(numbersWentOn([], run(1, 5)), false);
    // Vouchers don't count for receipts.
    assert.equal(numbersWentOn(run(1, 5), [paid("6")]), false);
  });
});

describe("the next number the entry form offers", () => {
  const last = (entries) => ({ before: beside("2025-2026", entries) });
  it("goes on from this year's, not from one mistyped last year", () => {
    const now = run(68, 111);
    assert.deepEqual(lastNumberGiven(now, last([...run(1, 65), receipt("665"), receipt("67")]), "income"), { last: "111", next: "112" });
    // A forgotten receipt of last year took the number after this year's.
    assert.deepEqual(lastNumberGiven(now, last([...run(1, 67), receipt("112")]), "income"), { last: "112", next: "113", year: "2025-2026" });
    assert.deepEqual(lastNumberGiven(now, last([...run(1, 67), ...run(5001, 5020)]), "income").next, "5021", "a second pad");
    assert.deepEqual(lastNumberGiven(run(1, 20), last(run(1, 67)), "income"), { last: "20", next: "21" }, "began again");
    assert.deepEqual(lastNumberGiven([paid("V-8")], last([paid("V-7"), paid("V-700")]), "expense"), { last: "V-8", next: "V-9" });
  });
  it("goes on from the next year's when a year that is over gets a forgotten receipt", () => {
    const after = beside("2026-2027", [...run(67, 90), receipt("9100")]);
    assert.deepEqual(lastNumberGiven(run(1, 66), { after }, "income"), { last: "90", next: "91", year: "2026-2027" });
  });
  it("goes on from last year's in a year without one", () => {
    assert.deepEqual(lastNumberGiven([], last([...run(1, 65), receipt("665")]), "income"), { last: "65", next: "66", year: "2025-2026" });
    assert.deepEqual(lastNumberGiven([], last([receipt("5"), receipt("90001")]), "income").next, "90002", "none is surer than the other");
    assert.deepEqual(lastNumberGiven([], last([receipt("65/2025-26")]), "income"), { last: "65/2025-26", next: "", year: "2025-2026" });
    assert.deepEqual(lastNumberGiven([], {}, "income"), { last: "", next: "" });
  });
});

describe("the same receipt number", () => {
  it("is the same with or without zeros in front", () => {
    const list = [receipt("12"), receipt("012", { memberName: "Bharat Demo" })];
    assert.equal(checkReceiptNumbers(list).duplicates.length, 1);
    assert.equal(isReceiptNumberUsed(list, "0012"), true);
    assert.equal(isReceiptNumberUsed(list, "A12"), false);
  });
  it("isn't the same in another year's book", () => {
    assert.equal(checkReceiptNumbers([receipt("12/2024-25"), receipt("12/2025-26"), receipt("13/25-26")]).duplicates.length, 0);
  });
  it("words that stand for no number are none", () => {
    const list = ["NA", "n/a", "N.A.", "-", "nil", "0"].map((n) => receipt(n, { incomeType: "Bank Interest" }));
    const c = checkReceiptNumbers(list);
    assert.deepEqual([c.duplicates.length, c.odd.length, c.withoutNumber.length], [0, 0, 6]);
    assert.equal(isReceiptNumberUsed(list, "NA"), false);
    assert.deepEqual(lastReceiptNumber(list), { last: "", next: "" });
  });
});

describe("payment vouchers", () => {
  it("are a series of their own", () => {
    const list = [receipt("2"), paid("V-1"), paid("V-3"), paid("V-3"), paid(""), paid("", { expenseType: "Contra" })];
    const c = checkReceiptNumbers(list, "expense");
    assert.deepEqual(c.gaps, ["V-2"]);
    assert.equal(c.duplicates.length, 1);
    assert.equal(c.withoutNumber.length, 1, "moved money needs no voucher");
  });
  it("cancelled ones keep their number, and need none", () => {
    const cancelled = { cancelled: { at: 1, reason: "Wrong amount" } };
    const c = checkReceiptNumbers([paid("1"), paid("2", cancelled), paid("3"), paid("", cancelled)], "expense");
    assert.deepEqual([c.gaps, c.cancelled.length, c.withoutNumber], [[], 2, []]);
  });
});

describe("the lists in the order of the numbers", () => {
  it("receipts: by number, those without one last, money without a receipt left out", () => {
    const list = [
      receipt("10"), receipt("9", { date: at(9, 6) }), receipt("9", { type: "debit", date: at(20, 6) }), receipt(""), receipt("A-2"),
      receipt("11", { cancelled: { at: 1, reason: "Wrong name" } }), receipt("", { incomeType: "Bank Interest" }), receipt("", { incomeType: "Contra" }),
    ];
    const { rows, total, others } = numberedList(list, "income");
    assert.deepEqual(rows.map((r) => [r.number, r.amount]), [["9", 100], ["9", -100], ["10", 100], ["11", 0], ["A-2", 100], ["", 100]]);
    assert.equal(total, 300);
    assert.equal(others, 100, "the bank interest");
  });
  it("receipts: none is given for a deposit that ended, also under a head of the society's own", () => {
    const chart = {
      heads: { [headKey("income", "SBI FD matured")]: "investments", [headKey("income", "SBI RD matured")]: "custom:rd" },
      custom: { rd: { name: "SBI RD", side: "asset", group: "Investments" } },
    };
    const list = ["F.D. Closed", "SBI FD matured", "SBI RD matured", "Scrap sale"].map((incomeType) => receipt("", { incomeType }));
    const { rows, others } = numberedList(list, "income", chart);
    assert.deepEqual([rows.map((r) => r.entry.incomeType), others], [["Scrap sale"], 300]);
    assert.deepEqual(receiptsWithoutNumber(checkReceiptNumbers(list), chart).map((t) => t.incomeType), ["Scrap sale"]);
  });
  it("vouchers: every payment, but not money that was only moved", () => {
    const { rows, total } = numberedList([paid("12"), paid(""), paid("3"), paid("", { expenseType: "Contra" })], "expense");
    assert.deepEqual(rows.map((r) => r.number), ["3", "12", ""]);
    assert.equal(total, 300);
  });
});
