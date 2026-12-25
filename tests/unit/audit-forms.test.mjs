// The auditor's questions (audit Forms No. 1 and No. 28): the answers drafted
// from the books, the registers, the meetings, the auditor's remarks and the
// facts about the society (auditAnswers.ts), what counts as open, the
// society's own words, and the two forms on paper (auditForms.ts). And the
// form with the facts (factsForm.ts). All made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { BLANK, answersInput } from "../../src/lib/auditAnswers.ts";
import { AUDIT_FORMS, answerToKeep, answersOf, formPaper, openAt } from "../../src/lib/auditForms.ts";
import { factsFilled, readFacts, typedFacts } from "../../src/lib/factsForm.ts";
import { papersXml } from "../../src/lib/paper.ts";
import { normaliseSociety } from "../../src/lib/society.ts";
import { FACT_GROUPS, societyRecords } from "../../src/lib/societyRecords.ts";
import { accountsOfYear, statementsOfYear } from "../../src/lib/yearBooks.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
let n = 0;
const receipt = (date, amount, incomeType, more = {}) => ({
  id: `r${++n}`, yearId: "y", date, amount, transactionType: "income", type: "credit", incomeType, paymentMethod: "bank", memberName: "", ...more,
});
const payment = (date, amount, expenseType, more = {}) => ({
  id: `p${++n}`, yearId: "y", date, amount, transactionType: "expense", type: "debit", expenseType, paymentMethod: "bank", ...more,
});
const member = (id, name, flatNumber, more = {}) => ({ id, name, wing: "A", flatNumber, contactNumber: "", joinDate: null, exitDate: null, register: null, ...more });
const journal = (debit, credit, amount, narration = "") => ({ date: at(31, 3, 2022), narration, createdAt: 1, lines: [{ account: debit, debit: amount, credit: 0 }, { account: credit, debit: 0, credit: amount }] });

/** The answers of FY 2021-2022, by question. */
function answers({ year = {}, members = [], transactions = [], chart = {}, fds = [], records = {}, society = {}, own = {}, now = at(1, 6, 2022), previous = null } = {}) {
  const y = { id: "y", year: "2021-2022", bankOpeningBalance: 0, cashOpeningBalance: 0, ...year };
  const { statements, demands } = statementsOfYear(y, members, transactions);
  const accounts = accountsOfYear(y, transactions, { statements, demands }, chart, now);
  const data = { society: normaliseSociety({ name: "Sample Society", ...society }), year: y, previousYear: null, members, transactions, previousTransactions: [], earlierYears: [], statements, demands, fds };
  const x = answersInput(data, { accounts, previous, chart, records: societyRecords({ records }) });
  const all = answersOf(x, own);
  return { x, all, text: (id) => all.get(id).text, open: (id) => all.get(id).open };
}

describe("the questions", () => {
  const questions = AUDIT_FORMS.flatMap((f) => f.groups.flatMap((g) => g.questions));
  it("have keys of their own that the database takes", () => {
    assert.equal(new Set(questions.map((q) => q.id)).size, questions.length);
    questions.forEach((q) => assert.match(q.id, /^f(1|28)-[a-z0-9]+$/));
  });
  it("say what would answer them, and point to a question that stands before them", () => {
    const { all } = answers();
    questions.forEach((q, i) => {
      if (all.get(q.id).open) assert.ok(q.need, q.id);
      if (q.sameAs) assert.ok(questions.findIndex((o) => o.id === q.sameAs) < i && questions.some((o) => o.id === q.sameAs), q.id);
    });
  });
  it("break nothing in a society with nothing in it, and claim nothing", () => {
    const { all, text } = answers();
    for (const id of ["f1-reg", "f1-2i", "f1-2iv", "f1-3ii", "f1-5a", "f1-13c", "f1-13d", "f28-4iii", "f28-5i", "f28-5xvi", "f28-5xvii"]) assert.equal(text(id), "", id);
    assert.ok([...all.values()].every((a) => typeof a.text === "string" && !/undefined|NaN|null/.test(a.text)));
  });
  it("leave to the auditor what is the auditor's", () => {
    const { text, open } = answers();
    for (const id of ["f1-1c", "f1-10b", "f1-12a2"]) assert.deepEqual([text(id), open(id)], ["", false], id);
  });
});

describe("members and shares", () => {
  const members = [
    member("a", "Asha Demo", "1", { register: { admissionDate: at(1, 5, 1990), shares: 10, shareValue: 500, shareCertificateNo: "1", nominees: [{ name: "Bharat Demo" }] } }),
    member("b", "Bharat Demo", "2", { register: { admissionDate: at(1, 5, 1990), shares: 10, shareValue: 500 } }),
    member("c", "Charu Demo", "3", { exitDate: at(14, 1, 2022), nextMemberId: "d", register: { shares: 10, shareValue: 500, shareCertificateNo: "3" } }),
    member("d", "Dinesh Demo", "3", { joinDate: at(14, 1, 2022), previousMemberId: "c" }),
  ];
  const fee = receipt(at(20, 1, 2022), 100, "Entrance Fee", { memberId: "d", memberName: "Dinesh Demo" });
  it("count who was there on the last day, and who came", () => {
    const { text } = answers({ members, transactions: [fee] });
    assert.match(text("f1-2i"), /^3 in all on 31\/03\/2022/);
    assert.equal(text("f1-2ii"), "1 new member: A - 3 Dinesh Demo on 14/01/2022 (entrance fee of ₹100.00 received on 20/01/2022).");
    assert.match(answers({ members }).text("f1-2ii"), /no entrance fee among the receipts of the year/);
    // A cheque that came back is no fee.
    const back = [fee, { ...fee, id: "back", type: "debit", date: at(25, 1, 2022) }];
    assert.match(answers({ members, transactions: back }).text("f1-2ii"), /no entrance fee/);
  });
  it("don't say that nobody was admitted while somebody paid the entrance fee", () => {
    const old = [member("a", "Asha Demo", "1"), member("b", "Bharat Demo", "2", { register: { admissionDate: at(3, 2, 2021) } })];
    const none = answers({ members: old });
    assert.deepEqual([none.text("f1-2ii"), none.text("f1-2iii")], ["None in the year, as per the register of members.", "Not applicable – no new member in the year."]);
    const paid = (id, name) => receipt(at(9, 6, 2021), 100, "Entrance Fee", { memberId: id, memberName: name });
    const { text, open } = answers({ members: old, transactions: [paid("a", "Asha Demo"), paid("b", "Bharat Demo")] });
    assert.equal(text("f1-2ii"), "Entrance fee received from A - 1 Asha Demo on 09/06/2021 (₹100.00), admitted on __________; A - 2 Bharat Demo on 09/06/2021 (₹100.00), admitted on 03/02/2021.");
    assert.ok(open("f1-2ii") && open("f1-2iii"));
  });
  it("don't call a register kept that has no dates", () => {
    assert.equal(answers({ members: [member("a", "Asha Demo", "1")] }).text("f1-2iv"), "");
    assert.match(answers({ members }).text("f1-2iv"), /Form I: 3 members on 31\/03\/2022\.$/);
    assert.match(answers({ members: [...members, member("e", "Asha Demo", "4")] }).text("f1-2iv"), /still to be entered for 1\.$/);
  });
  it("say who left and why", () => {
    assert.match(answers({ members }).text("f1-2vi"), /A - 3 Charu Demo, left on 14\/01\/2022: transfer of flat/);
    assert.equal(answers({ members }).text("f1-2vii"), "No member resigned in the year.");
    const unknown = [member("c", "Charu Demo", "3", { exitDate: at(14, 1, 2022) })];
    assert.ok(answers({ members: unknown }).open("f1-2vi"));
    assert.equal(answers({ members: unknown }).text("f1-2vii"), "");
    assert.equal(answers({ members: [member("a", "Asha Demo", "1")] }).text("f1-2vi"), "No member left in the year.");
  });
  it("count the nominations", () => {
    assert.equal(answers({ members }).text("f1-2viii"), "For 1 of 3 members; the nominees of 2 are still to be entered.");
  });
  it("compare the shares with the cash book and the balance sheet", () => {
    const issued = members.map((m) => (m.id === "b" ? { ...m, register: { ...m.register, shareIssuedOn: at(1, 6, 2021) } } : m));
    const money = receipt(at(1, 6, 2021), 500, "Shares Fee", { memberId: "b", memberName: "Bharat Demo" });
    const year = { openingBalances: { o: { account: "shareCapital", amount: 1000 } } };
    const { text } = answers({ members: issued, transactions: [money], year });
    assert.match(text("f1-3ii"), /^Yes – kept in the app: 30 shares, ₹1,500\.00 in all, on 31\/03\/2022\./);
    assert.match(text("f1-3iii"), /^Yes – ₹500\.00 in both/);
    assert.equal(text("f1-3v"), "Yes – ₹1,500.00 in both.");
    assert.match(answers({ members, transactions: [money] }).text("f1-3iii"), /^Not yet – ₹500\.00 came in/);
    assert.match(answers({ members }).text("f1-3v"), /^No – the members' shares come to ₹1,500\.00/);
    // No "Yes" above two answers that say otherwise.
    assert.match(answers({ members, transactions: [money] }).text("f1-3ii"), /^Kept in the app: 30 shares.* It doesn't agree with the books yet: see 3 \(iii\) and 3 \(v\)\.$/);
    assert.match(answers({ members }).text("f1-3ii"), /yet: see 3 \(v\)\.$/);
    assert.match(text("f1-3vi"), /^To 2 of 3 members/);
  });
  it("name the transfers, and the meeting that accepted the buyer", () => {
    assert.match(answers({ members }).text("f1-3vii"), /A - 3 Dinesh Demo from Charu Demo on 14\/01\/2022 \(the shares are still in the seller's name\), accepted by the committee on _+\.$/);
    const meetings = { k: { kind: "committee", date: at(12, 2, 2022), decisions: [{ no: "4", text: "Transfer of flat A 3 to Dinesh Demo approved" }] } };
    const { text, open } = answers({ members, records: { meetings } });
    assert.match(text("f1-3vii"), /accepted by the committee on 12\/02\/2022 \(resolution no\. 4\)\.$/);
    assert.equal(open("f1-3vii"), false);
  });
  it("take the acceptance from a decision on it, near its day, not from any that has the name", () => {
    const [sale, elected] = [
      { kind: "committee", date: at(12, 1, 2022), decisions: [{ no: "4", text: "Transfer of flat no. A-3 approved" }] },
      { kind: "agm", date: at(28, 3, 2022), decisions: [{ no: "7", text: "Farhan Demo and Dinesh Demo elected members of the committee" }, { no: "8", text: "Transfer of the parking near A 31" }] },
    ];
    assert.match(answers({ members, records: { meetings: { b: elected, a: sale } } }).text("f1-3vii"), /accepted by the committee on 12\/01\/2022 \(resolution no\. 4\)\.$/);
    assert.match(answers({ members, records: { meetings: { b: elected } } }).text("f1-3vii"), /accepted by the committee on _+\.$/);
    // Charu Demo resigned in January 2022; the meetings name them only when they became a member, years before.
    const left = members.map((m) => (m.name === "Charu Demo" ? { ...m, register: { ...m.register, cessationReason: "Resignation" } } : m));
    const joined = { kind: "committee", date: at(5, 6, 2015), decisions: [{ no: "4", text: "Charu Demo admitted as a member, the earlier owner having resigned" }] };
    assert.match(answers({ members: left, records: { meetings: { joined } } }).text("f1-2vii"), /Charu Demo, accepted by the committee on _+\.$/);
    const resigned = { kind: "committee", date: at(20, 1, 2022), decisions: [{ no: "2", text: "Resignation of Charu Demo accepted" }] };
    assert.match(answers({ members: left, records: { meetings: { joined, resigned } } }).text("f1-2vii"), /Charu Demo, accepted by the committee on 20\/01\/2022 \(resolution no\. 2\)\.$/);
  });
});

describe("meetings and earlier audits", () => {
  const meetings = {
    a: { kind: "agm", date: at(26, 9, 2021), present: 9 },
    c: { kind: "committee", date: at(10, 5, 2021), decisions: [{ no: "1", text: "Payments of April approved" }] },
    d: { kind: "committee", date: at(12, 6, 2021), agenda: "Leak in the terrace" },
    // Next year's, and one that is still to come.
    e: { kind: "sgm", date: at(1, 5, 2022) },
  };
  it("give the dates of the year's own meetings", () => {
    const { text } = answers({ records: { meetings } });
    assert.equal(text("f1-5a"), "26/09/2021 (9 present)");
    assert.equal(text("f1-5b"), "None in the year, as per the list of meetings.");
    assert.equal(text("f1-5c"), "2 committee meetings: 10/05/2021, 12/06/2021.");
    assert.match(text("f28-7"), /in 1 of its 2 meetings/);
    assert.equal(answers({ records: { meetings: { a: meetings.a } } }).text("f1-5c"), "");
  });
  it("leave out a meeting that is only planned", () => {
    assert.equal(answers({ records: { meetings }, now: at(1, 8, 2021) }).text("f1-5a"), "");
  });
  it("find the meeting that discussed the draft after the year", () => {
    const draft = { z: { kind: "committee", date: at(4, 7, 2022), agenda: "Draft of the audit memo" } };
    assert.equal(answers({ records: { meetings: draft } }).text("f1-13f"), "Yes – in the committee meeting on 04/07/2022.");
    assert.equal(answers({ records: { meetings } }).text("f1-13f"), "");
  });
  it("tell of the replies to earlier audits and what is still open in them", () => {
    const audits = { "2020-2021": { reportOn: at(10, 7, 2021), sentOn: at(1, 9, 2021), ack: "77" }, "2019-2020": { reportOn: at(10, 7, 2020) }, "2021-2022": { reportOn: at(9, 7, 2022) } };
    const remark = (year, state, more = {}) => ({ year, number: "3", remark: "No insurance", state, ...more });
    const { text, open } = answers({ records: { audits, remarks: { a: remark("2020-2021", "open"), b: remark("2020-2021", "closed"), c: remark("2021-2022", "open") } } });
    assert.match(text("f1-6a"), /^FY 2020-2021: sent on 01\/09\/2021, acknowledgement 77; FY 2019-2020: report of 10\/07\/2020, not sent yet: _+$/);
    assert.ok(open("f1-6a"));
    assert.equal(text("f1-6b"), "Yes, 1 of 2 remarks: FY 2020-2021 no. 3, No insurance.");
    assert.equal(answers({ records: { remarks: { b: remark("2020-2021", "closed") } } }).text("f1-6b"), "No – the one remark of earlier audits is put right.");
    assert.equal(text("f1-1c"), "Report dated 09/07/2022.");
  });
});

describe("the books", () => {
  const AUDIT = "exp:Audit Fee & A/C Fee";
  it("know when last year's audit fee was paid, and that this year's isn't", () => {
    const { text } = answers({
      year: { openingBalances: { o: { account: "payables", amount: 700, head: AUDIT } }, journals: { j: journal(AUDIT, "payables", 800) } },
      transactions: [payment(at(15, 5, 2021), 700, "Audit Fee & A/C Fee", { paymentMethod: "cheque", chequeNumber: "31" }), payment(at(16, 5, 2021), 90, "Structural Audit")],
    });
    assert.equal(text("f1-7"), "Fee of FY 2020-2021: ₹700.00, paid on 15/05/2021 (cheque no. 31). Fee of FY 2021-2022: ₹800.00, unpaid on 31/03/2022.");
  });
  it("ask why last year's fee is still unpaid", () => {
    const { text, open } = answers({ year: { openingBalances: { o: { account: "payables", amount: 700, head: AUDIT } } } });
    assert.match(text("f1-7"), /^Fee of FY 2020-2021: ₹700\.00, ₹700\.00 still unpaid because _+\.$/);
    assert.ok(open("f1-7"));
    assert.equal(answers({ transactions: [payment(at(15, 5, 2021), 700, "Audit Fee & A/C Fee", { paymentRef: "U9" })] }).text("f1-7"), "Paid in the year: ₹700.00 on 15/05/2021 (ref. no. U9).");
  });
  it("give the audit fee that was paid, with the tax deducted from it", () => {
    const owed = { openingBalances: { o: { account: "payables", amount: 750, head: AUDIT } } };
    const more = answers({ year: owed, transactions: [payment(at(15, 5, 2021), 720, "Audit Fee & A/C Fee", { tdsAmount: 80 })] });
    assert.equal(more.text("f1-7"), "Fee of FY 2020-2021: ₹800.00, paid on 15/05/2021; ₹750.00 had been set aside for it.");
    const now = answers({ transactions: [payment(at(15, 5, 2021), 675, "Audit Fee & A/C Fee", { tdsAmount: 75 })] });
    assert.equal(now.text("f1-7"), "Paid in the year: ₹750.00 on 15/05/2021, of it ₹75.00 tax deducted.");
    const part = answers({ year: owed, transactions: [payment(at(15, 5, 2021), 500, "Audit Fee & A/C Fee")] });
    assert.match(part.text("f1-7"), /^Fee of FY 2020-2021: ₹750\.00, paid on 15\/05\/2021, ₹250\.00 still unpaid because _+\.$/);
  });
  it("tell what the surplus was used for: funds, dues set aside and what was paid out of it, but no old expense", () => {
    const lastYearFigures = { "income:Maintenance": 1300, "expense:Salary": 1000 };
    const chart = { heads: { [`${encodeURIComponent("expense:Honorarium")}`]: "generalFund" } };
    const transactions = [payment(at(5, 10, 2021), 90, "Honorarium")];
    assert.equal(answers({ chart, transactions, year: { lastYearFigures } }).text("f1-11b"), "₹90.00 for Honorarium.");
    const journals = { a: journal("generalFund", "reserveFund", 75), b: journal("generalFund", "exp:Water Bill", 40), c: journal("generalFund", "reserveFund", 5) };
    assert.equal(answers({ chart, transactions, year: { lastYearFigures, journals } }).text("f1-11b"), "₹90.00 for Honorarium; ₹80.00 to Reserve fund (general).");
    assert.match(answers({ year: { lastYearFigures, journals: { b: journals.b } } }).text("f1-11b"), /^Nothing was shared out/);
  });
  it("give last year's result as the printed account has it", () => {
    const lastYearFigures = { "income:Maintenance": 900, "expense:Salary": 1000 };
    const { text } = answers({ year: { lastYearFigures } });
    assert.equal(text("f1-11a"), "Deficit of ₹100.00 in FY 2020-2021.");
    assert.match(text("f1-11b"), /^Not applicable – there was a deficit/);
    const good = answers({ year: { lastYearFigures: { ...lastYearFigures, "income:Rent": 400 }, journals: { j: journal("generalFund", "reserveFund", 50) } } });
    assert.equal(good.text("f1-11a"), "Surplus of ₹300.00 in FY 2020-2021.");
    assert.equal(good.text("f1-11b"), "₹50.00 to Reserve fund (general).");
    assert.equal(answers().text("f1-11a"), "");
  });
  it("give the cash of the last day and the most there was", () => {
    const cash = [receipt(at(3, 5, 2021), 900, "Other Income", { paymentMethod: "cash" }), payment(at(9, 5, 2021), 850, "Salary", { paymentMethod: "cash" })];
    const { text } = answers({ transactions: cash, year: { cashOpeningBalance: 40 }, records: { facts: { cashHolder: "the Secretary" } } });
    assert.deepEqual([text("f1-12a"), text("f1-12a4"), text("f1-12a3")], ["₹90.00 on 31/03/2022.", "₹940.00 on 03/05/2021.", "Kept by the Secretary."]);
    assert.match(answers({ transactions: [receipt(at(3, 5, 2021), 900, "Other Income")] }).text("f1-12a5"), /^Not applicable/);
  });
  it("compare each bank account with the bank", () => {
    const transactions = [receipt(at(3, 5, 2021), 900, "Bank Interest"), payment(at(30, 3, 2022), 200, "Water Bill", { paymentMethod: "cheque", chequeNumber: "8", clearedOn: at(4, 4, 2022) })];
    const brs = (more) => ({ brs: { "2022-03": { balance: 900, ...more } } });
    assert.match(answers({ transactions, year: brs({}) }).text("f1-12b"), /^Bank: yes, ₹900\.00 as per the bank statement or passbook \(₹700\.00 in the books: cheques were on their way/);
    assert.match(answers({ transactions, year: { brs: { "2022-03": { balance: 850 } } } }).text("f1-12b"), /^Bank: no, ₹50\.00 more in the books\.$/);
    assert.equal(answers({ transactions }).text("f1-12b"), "");
    assert.equal(answers({ transactions, year: brs({}) }).text("f1-12b2"), "");
    assert.match(answers({ transactions, year: brs({ paper: "certificate", seenOn: at(6, 4, 2022) }) }).text("f1-12b2"), /^Bank: yes, ₹900\.00 as per the bank's certificate, seen on 06\/04\/2022\.$/);
  });
  it("take the banks' certificates from where the balances of the year end were typed", () => {
    const transactions = [receipt(at(3, 5, 2021), 900, "Bank Interest"), payment(at(30, 3, 2022), 200, "Water Bill", { paymentMethod: "cheque", chequeNumber: "8", clearedOn: at(4, 4, 2022) })];
    const typed = (amount) => ({ counts: { "2021-2022": { banks: { main: amount } } } });
    assert.equal(answers({ transactions, records: typed(900) }).text("f1-12b2"), "Bank: yes, ₹900.00 as per the bank's certificate.");
    assert.equal(answers({ transactions, records: typed(700) }).text("f1-12b2"), "Bank: no, ₹700.00 as per the bank's certificate.");
  });
  it("leave room for an account that wasn't compared", () => {
    const chart = { banks: { main: { name: "First Sample Bank" }, b: { name: "Second Sample Bank", createdAt: 1 } } };
    const transactions = [receipt(at(3, 5, 2021), 900, "Bank Interest"), receipt(at(3, 5, 2021), 70, "Bank Interest", { bankId: "b" })];
    const { text, open } = answers({ transactions, chart, year: { brs: { "2022-03": { balance: 900 } } } });
    assert.match(text("f1-12b"), /^First Sample Bank: yes, ₹900\.00 .*\. Second Sample Bank: _+\.$/);
    assert.ok(open("f1-12b"));
  });
  it("list the deposits as the balance sheet has them", () => {
    const fd = { id: "f", bank: "First Sample Bank", number: "12", principal: 5000, rate: 7, startDate: at(1, 6, 2020), maturityDate: at(1, 6, 2023), payout: "payout", status: "active", fundId: "sf" };
    const year = { openingBalances: { o: { account: "investments", amount: 5000 } } };
    const { text } = answers({ fds: [fd], year, transactions: [receipt(at(1, 6, 2021), 350, "F.D. Interest Received")] });
    assert.equal(text("f1-12c"), "₹5,000.00 in the balance sheet on 31/03/2022: Receipt no. 12, 01/06/2020 to 01/06/2023, ₹5,000.00.");
    assert.match(text("f1-12c3"), /^Yes – ₹350\.00 of interest is in the year's income\.$/);
    assert.match(text("f1-12c4"), /^Yes – .*1 deposit; it agrees/);
    // The bank adds it to the deposit: what the books have more is interest, not a deposit that is missing.
    const grown = answers({ fds: [{ ...fd, payout: "cumulative" }], year: { ...year, journals: { j: journal("investments", "inc:F.D. Interest Received", 350) } } });
    assert.match(grown.text("f1-12c"), /₹5,350\.00 in the balance sheet.*₹5,000\.00.*₹350\.00 of interest added to these deposits\.$/);
    assert.match(grown.text("f1-12c4"), /^Yes – .*which has ₹350\.00 of interest added\.$/);
    // Entered at the year end, before the bank pays it.
    const due = answers({ fds: [fd], year: { ...year, journals: { j: journal("accruedIncome", "inc:F.D. Interest Received", 350) } } });
    assert.equal(due.text("f1-12c3"), "₹350.00 of interest is in the year's income. Still to come on 31/03/2022: ₹350.00.");
    // Counted last year and not received yet: turned around, so the income is below nil.
    const early = answers({ fds: [fd], year: { openingBalances: { ...year.openingBalances, i: { account: "accruedIncome", amount: 210, head: "inc:F.D. Interest Received" } } }, now: at(1, 5, 2021) });
    assert.equal(early.text("f1-12c3"), "Not yet: ₹210.00 of last year's interest is still to come.");
    assert.match(answers({ fds: [fd] }).text("f1-12c"), /^As per the register of deposits: Receipt no\. 12, .*₹5,000\.00\. But ₹0\.00 in the balance sheet on 31\/03\/2022\.$/);
    const unlisted = answers({ year });
    assert.match(unlisted.text("f1-12c"), /₹5,000\.00 of deposits that aren't in the register: _+\.$/);
    assert.equal(unlisted.text("f1-12c4"), "");
    for (const id of ["f1-12c", "f1-12c2", "f1-12c3", "f1-12c4"]) assert.match(answers().text(id), /^Not applicable – the books have no investments/);
  });
  it("say what was charged for depreciation, and on what it wasn't", () => {
    const chart = { custom: { land: { name: "Land & Building", side: "asset", fixed: true, rate: 0, createdAt: 1 }, pump: { name: "Water Pump", side: "asset", fixed: true, rate: 10, createdAt: 2 } } };
    const year = { openingBalances: { a: { account: "custom:land", amount: 9000 }, b: { account: "custom:pump", amount: 400 } }, journals: { depreciation: journal("exp:Depreciation", "custom:pump", 40) } };
    const { text } = answers({ chart, year });
    assert.equal(text("f1-13e"), "Yes – ₹40.00: Water Pump @ 10% ₹40.00. None on Land & Building.");
    // Worked out, but not in the accounts: still to be done.
    const { openingBalances } = year;
    assert.ok(answers({ chart, year: { openingBalances } }).open("f1-13e"));
    assert.ok(answers({ chart, year: { openingBalances }, now: at(1, 8, 2021) }).open("f1-13e"));
    assert.equal(answers({ chart, year: { openingBalances: { a: openingBalances.a } } }).text("f1-13e"), "No depreciation is charged in the year's accounts.");
    assert.equal(
      text("f1-13a"),
      "Yes – kept in the app: land and building in Form X-1, 1 item in the list of furniture and equipment; ₹9,360.00 on 31/03/2022, as the fixed assets in the balance sheet. The land's area, survey number and title are still to be entered.",
    );
    assert.match(answers({ chart, year, records: { facts: { survey: "45/2" } } }).text("f1-13a"), /balance sheet\.$/);
    // As many as the printed list numbers: what is typed about the pump belongs to the pump.
    const facts = { survey: "45/2", things: "water pump 2 HP, 1, pump room\nChairs, 20, office" };
    assert.match(answers({ chart, year, records: { facts } }).text("f1-13a"), /Form X-1, 2 items in the list/);
    assert.equal(
      answers({ records: { facts: { survey: "45/2", things: "Chairs, 20" } } }).text("f1-13a"),
      "Yes – kept in the app: land and building in Form X-1, 1 item in the list of furniture and equipment; the books have no fixed assets.",
    );
    assert.equal(text("f28-5viii"), text("f1-13a"));
    assert.equal(text("f1-13b"), "");
    const landOnly = { chart, year: { openingBalances: { a: year.openingBalances.a } } };
    assert.match(answers(landOnly).text("f1-13b"), /no furniture or equipment/);
    // Chairs paid for as an expense are there all the same.
    assert.equal(answers({ ...landOnly, records: { facts: { things: "Chairs, 20, office" } } }).text("f1-13b"), "");
  });
  it("know the sinking fund, its deposits and the least for a year", () => {
    const chart = { funds: { sf: { name: "Sinking Fund", kind: "sinking" } } };
    const fd = { id: "f", bank: "First Sample Bank", number: "12", principal: 5000, rate: 7, startDate: at(1, 6, 2020), maturityDate: at(1, 6, 2023), payout: "payout", status: "active", fundId: "sf" };
    const year = { openingBalances: { a: { account: "fund:sf", amount: 6000 } } };
    const { text } = answers({ chart, year, fds: [fd], records: { facts: { constructionCost: 200000 } } });
    assert.equal(text("f28-5xvi"), "Yes – Sinking Fund: ₹6,000.00 on 31/03/2022, ₹0.00 added in the year. Fixed deposits held for it: ₹5,000.00. The least for a year is ₹500.00 (0.25% of the cost of construction).");
    assert.match(answers({ transactions: [payment(at(1, 5, 2021), 10, "Salary")] }).text("f28-5xvi"), /^No – the books have no sinking fund/);
  });
  it("weigh the monthly charges against the expenses", () => {
    const demands = { h: { name: "Maintenance", frequency: "monthly", mode: "same", amount: 100, incomeHead: "Member Contribution A/C", order: 0 } };
    const members = [member("a", "Asha Demo", "1")];
    const enough = answers({ year: { demands }, members, transactions: [payment(at(1, 5, 2021), 700, "Salary")] });
    assert.equal(enough.text("f28-5xvii"), "Yes – charged to members for expenses ₹1,200.00; expenses of the year ₹700.00.");
    const short = answers({ year: { demands }, members, transactions: [payment(at(1, 5, 2021), 1700, "Salary"), receipt(at(2, 5, 2021), 600, "Tower Rent")] });
    assert.equal(short.text("f28-5xvii"), "Yes, together with other income – charged to members for expenses ₹1,200.00, other income ₹600.00; expenses of the year ₹1,700.00.");
    const tooLittle = answers({ year: { demands }, members, transactions: [payment(at(1, 5, 2021), 1700, "Salary")] });
    assert.equal(tooLittle.text("f28-5xvii"), "No – charged to members for expenses ₹1,200.00, other income ₹0.00; expenses of the year ₹1,700.00.");
  });
  it("tell a loan the society took from one it gave", () => {
    const chart = { custom: { l: { name: "Bank loan for the lift", side: "liability" }, w: { name: "Watchman loan", side: "asset" } } };
    const { text, open } = answers({ chart, year: { openingBalances: { a: { account: "custom:l", amount: 900 }, b: { account: "custom:w", amount: 40 } } } });
    assert.match(text("f28-1a"), /^Bank loan for the lift: ₹900\.00 on 01\/04\/2021, taken ₹0\.00, repaid ₹0\.00, ₹900\.00 on 31\/03\/2022\./);
    assert.ok(open("f28-1a") && open("f1-4") && open("f28-1b"));
    assert.match(text("f28-6"), /^Loans in the books: Watchman loan ₹40\.00/);
    assert.match(answers().text("f28-1b"), /^Not applicable/);
  });
  it("name the pay in the books when the staff isn't entered", () => {
    const transactions = [payment(at(1, 5, 2021), 700, "Sweeper Salary")];
    assert.match(answers({ transactions }).text("f1-9b"), /^Pay in the year's accounts: Sweeper Salary ₹700\.00\. Names.*_+$/);
    assert.equal(answers({ transactions, records: { facts: { staff: "Bharat Demo, sweeper, 700\n" } } }).text("f1-9b"), "Bharat Demo, sweeper, 700. Pay in the year's accounts: Sweeper Salary ₹700.00.");
  });
  it("ask whose staff it is when the name of the expense doesn't say", () => {
    for (const [watch, sweep] of [["Watchman Charges", "Sweeper"], ["Security Guard", "Sweeper & Cleaning"], ["Security agency", "Housekeeping"]]) {
      const { text, open } = answers({ transactions: [payment(at(1, 5, 2021), 540, watch), payment(at(1, 6, 2021), 144, sweep)] });
      assert.match(text("f1-9b"), /₹540\.00; .*₹144\.00: own staff or a contractor\? _+$|₹144\.00; .*₹540\.00: own staff or a contractor\? _+$/, watch);
      assert.ok(open("f1-9b"));
    }
    for (const other of ["Water tank cleaning", "Refund of security deposit", "Electric Bill"]) assert.match(answers({ transactions: [payment(at(1, 5, 2021), 540, other)] }).text("f1-9b"), /^No staff of its own/, other);
  });
});

describe("the facts", () => {
  const facts = { registeredOn: at(4, 6, 1990), completed: "1990", title: "society", titleNo: "D/55", titleOn: at(2, 3, 1995), insurer: "Demo Insurance", policyNo: "P1", insuredSum: 900000, insuredTill: at(9, 3, 2023), survey: "45/2", flats: 4 };
  it("answer what is asked about putting up the building", () => {
    const { text } = answers({ records: { facts } });
    for (const id of ["f28-3a", "f28-4iii", "f28-5ii", "f28-5x"]) assert.equal(text(id), "Not applicable – the building was completed in 1990.");
    assert.equal(text("f28-5vii"), "The building was completed in 1990.");
    assert.match(answers({ records: { facts: { completed: "15/06/1990" } } }).text("f28-5x"), /completed on 15\/06\/1990\.$/);
  });
  it("say in whose name the land is, in all three places", () => {
    const { text } = answers({ records: { facts } });
    assert.equal(text("f1-13c"), "The conveyance is in the society's name, deed no. D/55 dated 02/03/1995.");
    assert.equal(text("f28-4ii"), text("f1-13c"));
    assert.equal(answers({ records: { facts }, own: { "f1-13c": "Seen by the auditor." } }).text("f28-5xi"), "Seen by the auditor.");
    assert.equal(answers({ records: { facts: { title: "builder" } } }).text("f28-5xi"), "The land is still in the name of the builder or the owner.");
  });
  it("say that the building was insured only when the policy covers the last day", () => {
    const until = (...date) => {
      const { text, open } = answers({ records: { facts: { insurer: "Demo Insurance", insuredTill: at(...date) } } });
      return [text("f1-13d"), open("f1-13d")];
    };
    assert.equal(answers({ records: { facts } }).text("f1-13d"), "Yes – with Demo Insurance, policy no. P1, for ₹9,00,000.00, until 09/03/2023.");
    assert.deepEqual(until(31, 3, 2022), ["Yes – with Demo Insurance, until 31/03/2022.", false]);
    assert.deepEqual(until(30, 3, 2022), [`Insured with Demo Insurance, until 30/03/2022; renewed until ${BLANK}`, true]);
    // The next year's policy says nothing about this one.
    assert.deepEqual(until(30, 3, 2023), ["Yes – with Demo Insurance, until 30/03/2023.", false]);
    assert.deepEqual(until(31, 3, 2023), [`Now insured with Demo Insurance, until 31/03/2023. On 31/03/2022: ${BLANK}`, true]);
    assert.match(answers({ transactions: [payment(at(9, 3, 2022), 360, "Insurance")] }).text("f1-13d"), /^Premium paid: ₹360\.00 on 09\/03\/2022\. Policy and sum insured: _+$/);
  });
  it("leave a line for the part that is missing", () => {
    const { text, open } = answers({ society: { registrationNo: "X/1" }, records: { facts: { survey: "45/2" } } });
    assert.equal(text("f1-reg"), `X/1, registered on ${BLANK}`);
    assert.ok(open("f1-reg") && open("f28-4i"));
  });
  it("are read as typed, and stored as numbers and dates", () => {
    const { facts: read, problems } = readFacts({ registeredOn: "04/06/1990", constructionCost: "₹ 12,50,000", flats: "14", staff: " Asha Demo, sweeper \n", district: "" }, { district: "Old", other: 1 });
    assert.deepEqual(problems, {});
    assert.deepEqual([read.registeredOn, read.constructionCost, read.flats, read.staff, read.district, read.other], [at(4, 6, 1990), 1250000, 14, "Asha Demo, sweeper", null, 1]);
    assert.deepEqual(Object.keys(readFacts({ registeredOn: "31/02/1990", landPrice: "ten lakh" }).problems).sort(), ["landPrice", "registeredOn"]);
    const typed = typedFacts(read);
    assert.deepEqual([typed.registeredOn, typed.constructionCost, typed.district], ["04/06/1990", "12,50,000", ""]);
    assert.deepEqual(readFacts(typed).facts, { ...readFacts({}).facts, registeredOn: at(4, 6, 1990), constructionCost: 1250000, flats: 14, staff: "Asha Demo, sweeper" });
    assert.deepEqual(factsFilled(read), { filled: 4, of: FACT_GROUPS.flatMap((g) => g.fields).length });
  });
});

describe("the society's own words", () => {
  it("stand instead of the draft, and close the question", () => {
    const { all } = answers({ own: { "f1-8": "No internal auditor is appointed." } });
    assert.deepEqual([all.get("f1-8").changed, all.get("f1-8").open, all.get("f1-8").draft], [true, false, ""]);
    assert.ok(answers({ own: { "f1-8": `Appointed on ${BLANK}` } }).open("f1-8"));
  });
  it("leave the rest to be answered, by the place that would do it", () => {
    const { all } = answers({ society: { address: "Demo Road" }, members: [member("a", "Asha Demo", "1")], own: { "f1-8": "None" } });
    const places = openAt(all);
    assert.equal(places.at(-1).place, undefined);
    const numbers = (place) => places.find((p) => p.place === place)?.forms.map((f) => [f.form.short, ...f.questions.map((q) => q.no)].join(" ")).join("; ");
    assert.equal(numbers("/meetings"), "Form 1 5 13 (6); Form 28 7");
    assert.match(numbers("facts"), /^Form 1 Top 9 13 \(1\) 13 \(3\) 13 \(4\); Form 28 3 4 \(i\)/);
    assert.equal(numbers("society"), undefined);
    assert.ok(!numbers(undefined).includes(" 8 "));
  });
  it("are no change once the books say the same", () => {
    const { all } = answers({ own: { "f1-1b": "01/04/2021 to 31/03/2022" } });
    assert.equal(all.get("f1-1b").changed, false);
  });
  it("are kept only when they say something else", () => {
    assert.equal(answerToKeep("  ", "Yes."), null);
    assert.equal(answerToKeep(" Yes. ", "Yes."), null);
    assert.equal(answerToKeep(" No. ", "Yes."), "No.");
  });
});

describe("the forms on paper", () => {
  it("have every question, the society's own words and room for the rest", () => {
    const { x, all } = answers({ own: { "f1-8": "None & never" } });
    const [one, two] = AUDIT_FORMS.map((f) => formPaper(f, all, x));
    const rows = one.lines.find((l) => l.kind === "table").table.rows;
    assert.deepEqual(rows.find((r) => r[0] === "8").slice(1), [AUDIT_FORMS[0].groups.find((g) => g.no === "8").questions[0].question, "None & never"]);
    assert.deepEqual(rows.find((r) => r[0] === "2"), ["2", "MEMBERS", ""]);
    // The headings, never left alone at the foot of a page.
    const { headings } = one.lines.find((l) => l.kind === "table").table;
    assert.deepEqual(headings.map((i) => rows[i][1]).slice(0, 4), ["THE SOCIETY", "THE AUDIT", "MEMBERS", "SHARES"]);
    assert.match(papersXml([one]), /<w:keepNext\/>.{0,400}>SHARES</);
    // Parts of a question that have no number of their own.
    assert.deepEqual(rows.filter((r) => /general meeting/i.test(r[1])).map((r) => r[0]), ["", ""]);
    assert.equal(two.lines.find((l) => l.kind === "table").table.rows.filter((r) => r[0].startsWith("5 (")).length, 13);
    const xml = papersXml([one, two]);
    for (const words of ["Audit Form No. 1: questions and answers", "Audit Form No. 28", "None &amp; never", "the wording of the official forms may differ", "Answered for the society by"]) assert.ok(xml.includes(words), words);
  });
  it("say up to which day in a running year", () => {
    const { x, all } = answers({ now: at(9, 8, 2021) });
    assert.equal(formPaper(AUDIT_FORMS[0], all, x).subtitle, "FY 2021-2022, up to 09/08/2021");
  });
});
