// Papers to recover dues (recoveryPapers.ts): the notices with bills and
// interest apart, the certified account with the working of its interest
// (interestWorking.ts), the figures of Form Y-6, the resolutions (decisions.ts)
// and the list of papers. All made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { decisionOn, isAbout, isToRecover, resolutionText } from "../../src/lib/decisions.ts";
import { interestWorking } from "../../src/lib/interestWorking.ts";
import { buildYearStatements } from "../../src/lib/memberDues.ts";
import { papersXml } from "../../src/lib/paper.ts";
import { accountPaper, decidedSince, defaultOf, duesOn, formFigures, listOfPapers, noticePaper, noticesSent, oldDues, payByFor, proposedDates, resolutionPapers } from "../../src/lib/recoveryPapers.ts";
import { ageAll } from "../../src/lib/reports.ts";
import { normaliseSociety } from "../../src/lib/society.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const DUES = "Member Contribution A/C";
const NOW = at(25, 12, 2026);
const society = normaliseSociety({ name: "Sample Society", registrationNo: "X/1", address: "1 Sample Road" });
const asha = { id: "a", name: "Asha Demo", wing: "A", flatNumber: "101", register: { memberNo: 1 } };
const bharat = { id: "b", name: "Bharat Demo", wing: "A", flatNumber: "102" };
const head = (id, name, frequency, amount, more = {}) => ({ id, name, frequency, mode: "same", amount, memberAmounts: {}, dueDate: null, incomeHead: DUES, order: 0, ...more });
const MAINT = head("m", "Maintenance", "monthly", 1000);
const RATE = { rate: 12, graceDays: 15, fromDate: null, applyTo: "dues-first", resolution: "" };
const OFF = { ...RATE, rate: 0 };
let n = 0;
const paid = (memberId, date, amount, more = {}) => ({ id: `t${++n}`, date, amount, memberId, transactionType: "income", type: "credit", incomeType: DUES, receiptNumber: `R${n}`, paymentMethod: "bank", ...more });

/** A year's books. */
const books = (label, { members = [asha, bharat], demands = [MAINT], interest = RATE, now = NOW, ...more } = {}) => ({
  label,
  demands,
  interest,
  statements: buildYearStatements({ members, yearLabel: label, demands, transactions: [], interest, now, ...more }),
});
const caseOf = (year, more = {}) => ({ society, member: asha, year, lastYear: null, asOf: NOW, ...more });
const tables = (paper) => paper.lines.filter((l) => l.kind === "table").map((l) => l.table);
const words = (paper) => JSON.stringify(paper.lines);
const round2 = (x) => Math.round(x * 100) / 100;

describe("the working of the interest", () => {
  const upTo = (year, day) => interestWorking(year.statements.get("a"), year, day);
  it("has the days on which the same amount was overdue", () => {
    // Nothing paid: April's bill is overdue from the 17th, May's joins it on 17 May.
    const w = upTo(books("2026-2027", { now: at(1, 7, 2026) }), at(30, 6, 2026));
    assert.deepEqual(
      w.spans.map((s) => [s.from, s.to, s.days, s.overdue]),
      [
        [at(17, 4, 2026), at(16, 5, 2026), 30, 1000],
        [at(17, 5, 2026), at(16, 6, 2026), 31, 2000],
        [at(17, 6, 2026), at(30, 6, 2026), 14, 3000],
      ],
    );
    assert.equal(w.spans[0].interest, round2((1000 * 30 * 12) / 36500));
    assert.equal(w.upTo, at(30, 6, 2026));
    assert.ok(Math.abs(w.spans.reduce((s, x) => s + x.interest, 0) - w.charged) < 1);
  });
  it("stops with a payment, and an unpaid cheque counts as no payment", () => {
    const pay = paid("a", at(1, 5, 2026), 1000);
    assert.equal(upTo(books("2026-2027", { transactions: [pay], now: at(1, 6, 2026) }), at(31, 5, 2026)).spans[0].to, at(30, 4, 2026));
    const back = { ...pay, id: "back", type: "debit", date: at(9, 5, 2026), bounceOf: pay.id };
    assert.equal(upTo(books("2026-2027", { transactions: [pay, back], now: at(1, 6, 2026) }), at(31, 5, 2026)).spans[0].to, at(16, 5, 2026));
  });
  it("leaves out interest of before, which earns none", () => {
    const memberDues = { a: { openingDue: 5000, openingInterest: 400 } };
    const w = upTo(books("2026-2027", { memberDues, demands: [], now: at(1, 5, 2026) }), at(30, 4, 2026));
    assert.deepEqual(w.spans.map((s) => [s.overdue, s.days]), [[4600, 30]]);
  });
  it("follows the bills of a flat that was sold to the buyer, with their own days to pay", () => {
    const seller = { ...asha, id: "s", name: "Charu Demo", exitDate: at(10, 8, 2026), nextMemberId: "a" };
    const buyer = { ...asha, joinDate: at(10, 8, 2026), previousMemberId: "s", transferBalance: "carry" };
    const [first] = upTo(books("2026-2027", { members: [seller, buyer], now: at(1, 9, 2026) }), at(31, 8, 2026)).spans;
    assert.deepEqual([first.from, first.to, first.overdue], [at(10, 8, 2026), at(16, 8, 2026), 4000], "August's bill isn't overdue yet");
  });
  it("is not given when it doesn't come to what the books charged, and there is none without interest", () => {
    const year = books("2026-2027", { now: at(1, 7, 2026) });
    const row = year.statements.get("a").rows.find((r) => r.headId === "interest");
    row.debit += 5;
    assert.deepEqual(upTo(year, at(30, 6, 2026)).spans, []);
    assert.equal(upTo(books("2026-2027", { interest: OFF }), NOW), null);
  });
});

describe("whom to write to, and when", () => {
  it("lists dues older than three months, the oldest first", () => {
    const year = books("2026-2027", { transactions: [paid("b", at(5, 5, 2026), 2000)], interest: OFF });
    const list = oldDues(ageAll([...year.statements.values()], year.label, NOW));
    assert.deepEqual(list.map((a) => a.statement.member.id), ["a", "b"]);
    assert.deepEqual(oldDues(ageAll([...books("2026-2027", { transactions: [paid("a", at(1, 12, 2026), 8500)], members: [asha], interest: OFF }).statements.values()], "2026-2027", NOW)), []);
  });
  it("proposes 15 days to pay and the next notice after them, from the notices already sent", () => {
    const today = at(25, 12, 2026) + 3600000;
    const fresh = proposedDates(today, {});
    assert.deepEqual([fresh.first, payByFor(fresh.first), fresh.second, fresh.final], [at(25, 12, 2026), at(9, 1, 2027), at(10, 1, 2027), at(26, 1, 2027)]);
    assert.deepEqual(proposedDates(today, { first: at(1, 11, 2026) }), { first: at(1, 11, 2026), second: at(25, 12, 2026), final: at(10, 1, 2027) });
  });
  it("forgets a notice that was about dues paid since", () => {
    const marks = [{ at: at(1, 5, 2026), via: "letter", notice: "first" }, { at: at(1, 10, 2026), via: "whatsapp" }];
    const year = books("2026-2027", { transactions: [paid("b", at(5, 6, 2026), 3000)], interest: OFF });
    const [a, b] = oldDues(ageAll([...year.statements.values()], year.label, NOW));
    assert.deepEqual(noticesSent(marks, a), { first: at(1, 5, 2026) });
    assert.deepEqual(noticesSent(marks, b), {}, "their oldest unpaid bill is of July");
  });
  it("counts a defaulter from three months after the last day to pay the oldest bill", () => {
    const of = (year, lastYear = null) => defaultOf({ year, lastYear }, duesOn(caseOf(year, { lastYear }), NOW).dues);
    assert.deepEqual(of(books("2026-2027")), { bill: at(1, 4, 2026), payBy: at(16, 4, 2026), threeMonths: at(16, 7, 2026) });
    const late = books("2026-2027", { demands: [head("o", "Shed", "one-time", 900, { dueDate: at(15, 11, 2026) })] });
    assert.equal(of(late).threeMonths, at(28, 2, 2027), "15 days from 15 November, and February has 28");
    // Owed since last year, not known since when: billed on 31 March at the latest.
    const old = books("2026-2027", { demands: [], memberDues: { a: { openingDue: 700 } } });
    assert.deepEqual(of(old), { bill: null, payBy: at(15, 4, 2026), threeMonths: at(15, 7, 2026) });
  });
});

describe("the notices", () => {
  const year = books("2026-2027");
  const c = caseOf(year);
  const dates = proposedDates(at(25, 9, 2026), {});
  it("ask for the bills and the interest apart, as Pending dues has them on that day", () => {
    const paper = noticePaper(c, "first", dates, payByFor(dates.first), null);
    const [t] = tables(paper);
    const { dues } = duesOn(c, dates.first);
    assert.deepEqual(t.rows, [["Maintenance", "01/04/2026", 6000]]);
    assert.deepEqual(t.footer, [["Simple interest at 12% a year up to 31/08/2026", "", dues.interest], ["Total to pay", "", dues.total]]);
    assert.equal(dues.total, 6000 + dues.interest);
    assert.match(words(paper), /as on 25\/09\/2026/);
    assert.match(words(paper), /by 10\/10\/2026\. Simple interest at 12% a year goes on/);
    assert.ok(!/154B|defaulter/.test(words(paper)), "the first one is only a request");
  });
  it("add up the bills when there are several, and have the interest alone when all bills are paid", () => {
    const demands = [MAINT, head("s", "Shed", "one-time", 500, { dueDate: at(1, 5, 2026) })];
    const [t] = tables(noticePaper(caseOf(books("2026-2027", { demands })), "first", dates, NOW, null));
    assert.deepEqual([t.rows.map((r) => r[2]), t.footer[0]], [[6000, 500], ["Bills", "", 6500]]);
    const [later] = tables(noticePaper(caseOf(books("2026-2027", { demands })), "second", { ...dates, second: dates.first }, NOW, null));
    assert.deepEqual(later.rows, [["Bills: Maintenance, Shed", "01/04/2026", 6500]]);
    assert.equal(later.footer.length, 2, "interest and total");
    const late = caseOf(books("2026-2027", { transactions: [paid("a", at(20, 9, 2026), 6000)] }));
    const { dues } = duesOn(late, dates.first);
    const [only] = tables(noticePaper(late, "first", dates, NOW, null));
    assert.deepEqual([only.rows, only.footer], [[["Simple interest at 12% a year up to 31/08/2026", "", dues.interest]], [["Total to pay", "", dues.interest]]]);
    assert.equal(defaultOf(late, dues).bill, at(30, 4, 2026));
  });
  it("say more each time, and the final one names the section and the resolution", () => {
    const second = words(noticePaper(c, "second", dates, NOW, null));
    assert.match(second, /We wrote to you on 25\/09\/2026\./);
    assert.match(second, /is of 01\/04\/2026 and was to be paid by 16\/04\/2026.*defaulter \(section 154B-1/);
    const final = words(noticePaper(c, "final", dates, NOW, null));
    assert.match(final, /on 25\/09\/2026 and on 11\/10\/2026/);
    assert.match(final, /resolution no\. _+ of _+\).*section 154B-29/);
    assert.match(words(noticePaper(c, "final", dates, NOW, { no: "4", date: at(20, 10, 2026) })), /resolution no\. 4 of 20\/10\/2026/);
  });
  it("don't call anybody a defaulter before the three months are over", () => {
    const early = { first: at(1, 6, 2026), second: at(20, 6, 2026), final: at(10, 7, 2026) };
    assert.ok(!/defaulter/.test(words(noticePaper(c, "second", early, NOW, null))));
  });
  it("keep last year's interest apart when its rate was another one", () => {
    const lastYear = books("2025-2026", { interest: { ...RATE, rate: 21 } });
    const closing = lastYear.statements.get("a");
    const memberDues = { a: { openingDue: closing.closingDue, openingInterest: closing.closingInterestDue } };
    const now = books("2026-2027", { memberDues });
    const [t] = tables(noticePaper(caseOf(now, { lastYear }), "first", dates, NOW, null));
    assert.deepEqual(t.footer[0], ["Simple interest at 21% a year up to 31/03/2026", "", closing.interestTotal]);
    assert.match(t.footer[1][0], /^Simple interest at 12% a year from 01\/04\/2026 to 31\/08\/2026$/);
    assert.equal(t.rows[0][1], "01/04/2025");
    // A notice sent before April has the figures of last year.
    const [march] = tables(noticePaper(caseOf(now, { lastYear }), "first", { ...dates, first: at(15, 3, 2026) }, NOW, null));
    assert.equal(march.rows[0][2], 12000);
    assert.match(march.footer[0][0], /21% a year up to 28\/02\/2026/);
  });
  it("go to somebody who sold the flat at their own address", () => {
    const sold = { ...asha, exitDate: at(1, 9, 2026), register: { address: "2 Demo Lane" } };
    const y = books("2026-2027", { members: [sold], interest: OFF });
    const paper = noticePaper(caseOf(y, { member: sold }), "first", dates, NOW, null);
    assert.equal(paper.lines[0].text, "To\nAsha Demo\n2 Demo Lane");
    assert.match(words(paper), /flat A - 101, which was yours until 01\/09\/2026/);
    assert.deepEqual(tables(paper)[0].footer, [["Total to pay", "", 5000]]);
  });
  it("say till when interest ran that was taken over with the flat", () => {
    const sale = at(10, 12, 2026);
    const seller = { ...asha, id: "s", name: "Charu Demo", exitDate: sale, nextMemberId: "a" };
    const buyer = { ...asha, joinDate: sale, previousMemberId: "s", transferBalance: "carry" };
    const c = caseOf(books("2026-2027", { members: [seller, buyer] }), { member: buyer });
    const dates = { first: NOW, second: NOW, final: NOW };
    assert.match(words(noticePaper(c, "first", dates, at(9, 1, 2027), null)), /Simple interest at 12% a year up to 09\/12\/2026/);
    assert.match(words(formFigures(c, { day: NOW, sent: {}, costs: 0, bill: null, decisions: {}, today: NOW })), /up to 09\/12\/2026/);
  });
  it("aren't made for a day on which nothing was owed", () => {
    assert.equal(noticePaper(caseOf(books("2026-2027", { transactions: [paid("a", at(2, 4, 2026), 12000)] })), "first", dates, NOW, null), null);
  });
});

describe("the certified account", () => {
  it("ends with what the notice asks for, and has the working below it", () => {
    const c = caseOf(books("2026-2027", { transactions: [paid("a", at(5, 6, 2026), 1500)] }));
    const paper = accountPaper(c, NOW);
    const [account, working] = tables(paper);
    assert.equal(account.footer[0][5], duesOn(c, NOW).dues.total);
    assert.deepEqual(account.rows[0].slice(0, 2), ["01/04/2026", "Brought forward from last year"]);
    assert.equal(account.rows.at(-1)[0], "01/12/2026", "no bill to come");
    assert.equal(working.footer[1][4], c.year.statements.get("a").interestTotal);
    assert.ok(Math.abs(working.footer[0][4] - working.footer[1][4]) < 1);
    assert.match(words(paper), /true extract of the account of .+, flat .+, in the society's books up to \d\d\/\d\d\/\d{4}\./, "the page with the signatures names the member");
  });
  it("starts with last year's account when it goes on from there", () => {
    const lastYear = books("2025-2026", { interest: OFF });
    const goesOn = books("2026-2027", { memberDues: { a: { openingDue: 12000 } } });
    assert.deepEqual(tables(accountPaper(caseOf(goesOn, { lastYear }), NOW)).map((t) => t.title[0]).filter(Boolean), ["Financial year 2025-2026", "Financial year 2026-2027"]);
    const other = books("2026-2027", { memberDues: { a: { openingDue: 500 } } });
    assert.equal(tables(accountPaper(caseOf(other, { lastYear }), NOW)).length, 2, "this year and its interest");
  });
  it("shows the earlier owner's account when the arrears were taken over with the flat", () => {
    const seller = { ...asha, id: "s", name: "Charu Demo", exitDate: at(10, 8, 2026), nextMemberId: "a" };
    const account = (transferBalance) => {
      const buyer = { ...asha, joinDate: at(10, 8, 2026), previousMemberId: "s", transferBalance };
      return accountPaper(caseOf(books("2026-2027", { members: [seller, buyer] }), { member: buyer }), NOW);
    };
    const paper = account("carry");
    const years = tables(paper).filter((t) => t.title.length);
    assert.equal(years.length, 2);
    const [handedOver, takenOver] = [years[0].rows.at(-1)[4], years[1].rows[0][3]];
    assert.ok(takenOver > 0);
    assert.equal(handedOver, takenOver);
    assert.match(words(paper), /Account of the earlier owner, Charu Demo, whose arrears were taken over/);
    assert.equal(tables(account("settle")).filter((t) => t.title.length).length, 1);
  });
  it("has the opening dues of a member who joined during the year", () => {
    const joined = { ...asha, joinDate: at(15, 8, 2026) };
    const account = (memberDues) => tables(accountPaper(caseOf(books("2026-2027", { members: [joined], memberDues, interest: OFF }), { member: joined }), NOW))[0];
    const { rows, footer } = account({ a: { openingDue: 4100 } });
    assert.deepEqual(rows[0], ["01/04/2026", "Brought forward from last year", "", null, null, 4100]);
    const [, , , charged, paidIn, balance] = footer[0];
    assert.equal(rows[0][5] + charged - paidIn, balance);
    assert.notEqual(account({}).rows[0][1], "Brought forward from last year", "none without them");
  });
  it("says what of a yearly bill is for months still to come", () => {
    const c = caseOf(books("2026-2027", { demands: [head("s", "Sinking fund", "yearly", 1200)], interest: OFF }));
    const text = words(accountPaper(c, NOW));
    assert.equal(duesOn(c, NOW).dues.total, 900);
    assert.match(text, /for months still to come","₹300\.00"/);
  });
});

describe("the papers for the Registrar", () => {
  const demands = [MAINT, head("g", "GST", "monthly", 180)];
  const c = caseOf(books("2026-2027", { demands }), { registeredOn: at(5, 5, 1995) });
  const sent = { first: at(1, 9, 2026), second: at(20, 9, 2026), final: at(10, 10, 2026) };
  const details = { day: NOW, today: NOW, sent, costs: 120, bill: { billNo: "2026-27/12/001", billDate: at(1, 12, 2026) }, decisions: { committee: { no: "4", date: at(1, 10, 2026), text: "To recover the dues of A-101", place: "Office" }, general: null } };
  it("have the four parts of the claim and their total", () => {
    const { dues } = duesOn(c, NOW);
    const paper = formFigures(c, details);
    const [t] = tables(paper);
    assert.deepEqual(t.rows.map((r) => [r[0], r[3]]), [["1", 9000], ["2", dues.interest], ["3", 120], ["4", 1620]]);
    assert.equal(t.rows[0][2], "Last bill: no. 2026-27/12/001 of 01/12/2026");
    assert.equal(t.footer[0][3], round2(dues.total + 120));
    for (const say of [/X\/1, 05\/05\/1995/, /Committee's resolution","01\/10\/2026, no\. 4"/, /General body's resolution",""/, /Yes \(no\. 1 in the register\)/, /12% a year on the bills of ₹10,620\.00/]) assert.match(words(paper), say);
  });
  it("leave the date of a notice that wasn't sent open, and name a notice where there is no bill", () => {
    const text = words(formFigures(c, { ...details, sent: { first: sent.first }, bill: null }));
    assert.match(text, /Notice of 01\/09\/2026/);
    assert.match(text, /"First notice","01\/09\/2026"\],\["Second notice",""\],\["Final notice",""/);
  });
  it("have the committee's resolution as it was adopted, and a text to adopt for the general body", () => {
    const [committee, general, ...more] = resolutionPapers(c, NOW, sent, details.decisions, NOW);
    assert.equal(more.length, 0);
    assert.match(words(committee), /"Resolution no\.","4".*To recover the dues of A-101/);
    assert.ok(!/154B-29/.test(words(committee)), "a certified copy has nothing but what was adopted");
    assert.match(words(general), /"Resolution no\.",""/);
    assert.match(words(general), /Asha Demo, flat A - 101, owes the society.*wrote on 01\/09\/2026 and 20\/09\/2026.*154B-29.*Form Y-6/);
  });
  it("claim no more interest for the time to come than the rules allow on their day", () => {
    const last = at(31, 3, 2026);
    // 18% was allowed in the year; since 22 June 2026 it is 12%.
    const old = (society) => caseOf(books("2025-2026", { interest: { ...RATE, rate: 18 } }), { asOf: last, ...(society ? { society } : {}) });
    const notice = (c2, day) => words(noticePaper(c2, "first", { first: day, second: day, final: day }, at(9, 1, 2027), null));
    assert.match(notice(old(), NOW), /Simple interest at 18% a year up to 31\/03\/2026/);
    assert.match(notice(old(), NOW), /Simple interest at 12% a year goes on until/);
    assert.match(notice(old(), at(21, 6, 2026)), /Simple interest at 18% a year goes on until/);
    assert.match(words(formFigures(old(), { ...details, day: last })), /Also claimed: simple interest at 12% a year on the bills of [^,]+(,\d+)*\.\d\d, from 01\/04\/2026.* until they are paid, and the costs of the application\./, "no day is left out after the interest above");
    resolutionPapers(old(), last, sent, { committee: null, general: null }, NOW).forEach((p) => assert.match(words(p), /with simple interest at 12% a year until it is paid/));
    assert.match(notice(old({ ...c.society, state: "Gujarat" }), NOW), /at 18% a year goes on until/);
  });
  /** The day from which interest is claimed besides the figures. */
  const claimedFrom = (c) => words(formFigures(c, { ...details, day: c.asOf, today: c.asOf })).match(/Also claimed: [^"]*?, from (\d\d\/\d\d\/\d{4})/)[1];
  it("claim interest from no day before the society charges it", () => {
    assert.equal(claimedFrom(caseOf(books("2026-2027", { interest: { ...RATE, fromDate: at(1, 12, 2026) } }))), "01/12/2026", "it began during the year");
    // Bills since April 2025, on 20 April 2026: no interest is charged in the year yet.
    const asOf = at(20, 4, 2026);
    const claimed = (interest, paidIn = 0) => {
      const lastYear = books("2025-2026", { interest });
      const { closingDue, closingInterestDue } = lastYear.statements.get("a");
      const memberDues = { a: { openingDue: closingDue, openingInterest: closingInterestDue } };
      const transactions = paidIn ? [paid("a", at(5, 4, 2026), paidIn * closingInterestDue)] : [];
      return claimedFrom(caseOf(books("2026-2027", { interest: { ...RATE, applyTo: interest.applyTo }, memberDues, transactions, now: asOf }), { lastYear, asOf }));
    };
    assert.equal(claimed(OFF), "01/04/2026", "last year had none");
    assert.equal(claimed({ ...RATE, applyTo: "interest-first" }, 1), "01/04/2026", "last year's is paid");
    assert.equal(claimed(RATE), "01/04/2026", "last year's is in the figures");
  });
  it("claim it from the day of the sale when the bills came with the flat", () => {
    const sale = at(20, 12, 2026);
    const seller = { ...asha, id: "s", name: "Charu Demo", exitDate: sale, nextMemberId: "a" };
    const buyer = { ...asha, joinDate: sale, previousMemberId: "s", transferBalance: "carry" };
    const year = (transactions = []) => books("2026-2027", { members: [seller, buyer], interest: { ...RATE, applyTo: "interest-first" }, transactions });
    const { interestTotal } = year().statements.get("s");
    for (const transactions of [[], [paid("s", sale, interestTotal)]]) assert.equal(claimedFrom(caseOf(year(transactions), { member: buyer })), "20/12/2026");
  });
  it("have the interest of somebody who sold the flat last year up to the sale, and claim it from then", () => {
    const sold = { ...asha, exitDate: at(10, 1, 2026) };
    const lastYear = books("2025-2026", { members: [sold] });
    const { closingDue, closingInterestDue } = lastYear.statements.get("a");
    const year = books("2026-2027", { members: [sold], memberDues: { a: { openingDue: closingDue, openingInterest: closingInterestDue } } });
    const c = caseOf(year, { member: sold, lastYear });
    assert.deepEqual(tables(formFigures(c, details))[0].rows[1], ["2", "Interest", "Simple interest at 12% a year up to 09/01/2026", closingInterestDue]);
    assert.equal(claimedFrom(c), "10/01/2026");
    const notice = words(noticePaper(c, "first", { first: NOW, second: NOW, final: NOW }, at(9, 1, 2027), null));
    assert.match(notice, /Simple interest at 12% a year up to 09\/01\/2026/);
    assert.ok(!/goes on until/.test(notice));
  });
  it("are listed with a box to tick, and open in Word", () => {
    const list = listOfPapers(c, NOW, null);
    assert.ok(tables(list).every((t) => t.rows.every((r) => r[0] === "☐")));
    assert.match(words(list), /₹100/);
    const xml = papersXml([accountPaper(c, NOW), formFigures(c, details), ...resolutionPapers(c, NOW, sent, details.decisions, NOW), list]);
    assert.match(xml, /Letter of authority/);
  });
});

describe("the resolution of a meeting", () => {
  it("is found by the member's name or flat", () => {
    for (const text of ["Recover dues of Asha Demo", "recover dues, flat A-101", "Dues of A 101 and A 102 to be recovered", "flat no. A/101"]) assert.ok(isAbout(text, asha), text);
    for (const text of ["Recover dues of all", "flat A-1011", "BA-101", "101 chairs"]) assert.ok(!isAbout(text, asha), text);
    assert.ok(isAbout("Dues of flat no. 7", { ...bharat, wing: "", flatNumber: "7" }));
  });
  it("is the latest one on the matter, up to the day", () => {
    const meeting = (date, kind, no, text) => ({ date, kind, decisions: [{ no, text }] });
    const meetings = [meeting(at(1, 9, 2026), "committee", "3", "Recover the dues of A-101"), meeting(at(1, 10, 2026), "committee", "7", "Paint flat A-101's wall"), meeting(at(1, 11, 2026), "committee", "9", "Recover the dues of A-101")];
    const found = decisionOn(meetings, ["committee"], (text) => /recover/i.test(text), asha, { from: 0, until: at(15, 10, 2026) });
    assert.deepEqual([found.no, found.date, found.text], ["3", at(1, 9, 2026), "Recover the dues of A-101"]);
    assert.equal(decisionOn(meetings, ["agm"], (text) => /recover/i.test(text), asha, { from: 0, until: NOW }), null);
    assert.equal(resolutionText({ no: "3", date: at(1, 9, 2026) }), "resolution no. 3 of 01/09/2026");
  });
  const meetingOn = (date, text, kind = "committee") => ({ date, kind, place: "", decisions: [{ no: "3", text }] });
  it("isn't one of before the oldest unpaid bill, or of before the member had the flat", () => {
    const year = books("2026-2027", { transactions: [paid("a", at(5, 5, 2026), 1000)], interest: OFF });
    const since = (year, member = asha, lastYear = null) => decidedSince({ year, lastYear, member }, duesOn(caseOf(year, { member, lastYear }), NOW).dues);
    assert.equal(since(year), at(1, 5, 2026));
    const found = (date, from) => decisionOn([meetingOn(date, "To recover the dues of flat A-101")], ["committee"], isToRecover, asha, { from, until: NOW });
    assert.equal(found(at(12, 5, 2018), since(year)), null);
    assert.equal(found(at(1, 5, 2026), since(year)).no, "3");
    const seller = { ...asha, id: "s", name: "Charu Demo", exitDate: at(10, 8, 2026), nextMemberId: "a" };
    const buyer = { ...asha, joinDate: at(10, 8, 2026), previousMemberId: "s", transferBalance: "carry" };
    assert.equal(since(books("2026-2027", { members: [seller, buyer] }), buyer), at(10, 8, 2026));
    const old = books("2026-2027", { demands: [], memberDues: { a: { openingDue: 700 } } });
    assert.equal(since(old), at(1, 4, 2026), "owed since last year, no day known");
    // After the sale the flat's number means the new owner.
    const after = (text) => decisionOn([meetingOn(at(1, 9, 2026), text)], ["committee"], isToRecover, seller, { from: 0, until: NOW });
    assert.equal(after("To recover the dues of flat A-101 (Asha Demo)"), null);
    assert.ok(after("To recover the dues of Charu Demo, once of flat A-101"));
  });
  it("is never one that gives the dues up", () => {
    const of = (text) => !!decisionOn([meetingOn(at(1, 9, 2026), text, "agm")], ["agm"], isToRecover, asha, { from: 0, until: NOW });
    for (const text of ["₹900 owed by flat A-101 can't be recovered and is written off", "To write the dues of A-101 off as they cannot be recovered", "Dues of A-101 are irrecoverable: write-off", "Dues of A-101 not recoverable"]) assert.equal(of(text), false, text);
    for (const text of ["To recover the dues of A-101", "The society wrote to Asha Demo on 01/08/2026. Apply for recovery through the Recovery Officer", "Form Y-6 for flat A-101"]) assert.equal(of(text), true, text);
  });
});
