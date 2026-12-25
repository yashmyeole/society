// The committee's yearly report (src/lib/annualReport.ts): written from the
// books and the society's records, a sentence only when its figures are there,
// and at least one fourth of the surplus proposed for the reserve fund. Every
// name and amount is made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { headKey } from "../../src/lib/accounts.ts";
import { annualReport, reportGaps, reportWords, surplusProposal } from "../../src/lib/annualReport.ts";
import { papersXml } from "../../src/lib/paper.ts";
import { societyRecords } from "../../src/lib/societyRecords.ts";
import { accountsOfYear, statementsOfYear } from "../../src/lib/yearBooks.ts";

const day = (s) => {
  const [d, m, y] = s.split("/").map(Number);
  return new Date(y, m - 1, d).getTime();
};
const NOW = day("15/09/2026");

const MEMBERS = [
  { id: "a", name: "Asha Demo", wing: "A", flatNumber: "1" },
  { id: "b", name: "Bharat Demo", wing: "A", flatNumber: "2" },
  { id: "c", name: "Charu Demo", wing: "A", flatNumber: "3", exitDate: day("30/09/2025") },
  { id: "d", name: "Dinesh Demo", wing: "A", flatNumber: "3", joinDate: day("01/10/2025"), previousMemberId: "c" },
];
const CHART = {
  funds: { sf: { name: "Sinking fund", kind: "sinking" } },
  heads: { [headKey("demand", "Sinking Fund")]: "fund:sf" },
  custom: { pump: { name: "Pump set", side: "asset", fixed: true, rate: 15, createdAt: 1 } },
};
const head = (name, amount, order) => ({ name, frequency: "yearly", mode: "same", amount, incomeHead: "Member Contribution A/C", order });
const pay = (id, memberId, date, amount) => ({
  id, date: day(date), amount, transactionType: "income", type: "credit", memberId, incomeType: "Member Contribution A/C", paymentMethod: "bank", receiptNumber: id,
});
const spend = (id, date, amount, expenseType, more = {}) => ({ id, date: day(date), amount, transactionType: "expense", type: "debit", expenseType, paymentMethod: "bank", ...more });
const PAID = [
  pay("1", "a", "10/05/2025", 15000),
  pay("2", "b", "12/05/2025", 15000),
  pay("3", "d", "20/12/2025", 5000),
  spend("4", "30/04/2025", 10000, "Salary"),
  spend("5", "30/05/2025", 6000, "Electric Bill"),
  spend("6", "30/06/2025", 5000, "Water Bill"),
  spend("7", "30/07/2025", 4000, "Property Tax"),
  spend("8", "30/08/2025", 3500, "Insurance"),
  spend("9", "30/09/2025", 300, "Printing & Stationary", { paymentMethod: "cash" }),
  spend("10", "30/10/2025", 100, "Bank Charges"),
  spend("11", "30/11/2025", 50, "Lift repairs", { paymentMethod: "cash" }),
];
const YEAR = {
  id: "ya", year: "2025-2026", cashOpeningBalance: 1000, bankOpeningBalance: 50000,
  demands: { h1: head("Maintenance", 12000, 0), h2: head("Sinking Fund", 3000, 1) },
  memberDues: { a: { openingDue: 500 } },
  openingBalances: { o1: { account: "fund:sf", amount: 3000 }, o2: { account: "shareCapital", amount: 750 } },
};

/** The report's input for a year: `year`, `records` … replace or add to the ones above. */
function input({ year = {}, transactions = PAID, members = MEMBERS, records = {}, chart = CHART, now = NOW, ...more } = {}) {
  const y = { ...YEAR, ...year };
  const people = statementsOfYear(y, members, transactions);
  const [from] = y.year.split("-").map(Number);
  return {
    society: { name: "Sample Society" },
    year: y,
    previousYear: null,
    nextYear: null,
    start: day(`01/04/${from}`),
    end: day(`01/04/${from + 1}`),
    now,
    accounts: accountsOfYear(y, transactions, people, chart, now),
    previous: null,
    chart,
    members,
    statements: people.statements,
    previousStatements: null,
    transactions,
    fds: [],
    records: societyRecords({ records }),
    words: { work: "", plans: "", thanks: "", nil: false },
    ...more,
  };
}

const textOf = (line) => (line.kind === "list" ? line.items.join("\n") : line.kind === "text" || line.kind === "heading" ? line.text : "");
const said = (x) => annualReport(x).lines.map(textOf).filter(Boolean).join("\n");
const headings = (x) => annualReport(x).lines.flatMap((l) => (l.kind === "heading" ? [l.text] : []));
const table = (x, sheet) => annualReport(x).lines.find((l) => l.kind === "table" && l.table.sheet === sheet)?.table;

describe("the committee's report", () => {
  it("tells the year in sentences, with the figures of the books", () => {
    const paper = annualReport(input());
    assert.equal(paper.title, "Committee's report");
    assert.equal(paper.subtitle, "For the year ended 31/03/2026");
    const text = said(input());
    for (const sentence of [
      "To the annual general meeting, with the accounts of FY 2025-2026",
      "The society had 3 members on 31/03/2026. 1 flat changed hands in the year: A - 3.",
      "Members owed ₹10,500.00 on 31/03/2026, against ₹500.00 on 01/04/2025. Of this, ₹7,500.00 from 1 member is older than three months.",
      "The year closed with a surplus of ₹7,050.00.",
      "The society had ₹51,000.00 in the bank and in cash on 01/04/2025. ₹35,000.00 was received and ₹28,950.00 was paid in the year, which left ₹57,050.00 on 31/03/2026, ₹650.00 of it in cash.",
    ])
      assert.ok(text.includes(sentence), `${sentence}\n--- not in ---\n${text}`);
    assert.deepEqual(paper.lines.at(-1).places.map((p) => p.name), ["Chairman", "Secretary"]);
  });

  it("names nobody who owes: it hangs on the notice board", () => {
    const words = JSON.stringify(annualReport(input()).lines);
    MEMBERS.forEach((m) => assert.ok(!words.includes(m.name), m.name));
  });

  it("numbers only the parts that have something to say, and names them", () => {
    assert.deepEqual(headings(input()), [
      "1. Members and dues",
      "2. Income, expenditure and bank balance",
      "3. Funds",
      "4. Use of the surplus, loans and dividend",
      "5. The meeting is asked to",
    ]);
  });

  it("lists repairs and the largest expenses, the small ones together", () => {
    const { columns, rows, footer } = table(input(), "Income and expenditure");
    assert.deepEqual(columns.map((c) => c.header), ["Repairs and the largest expenses", "This year (₹)"]);
    assert.deepEqual(rows, [
      ["Salary", 10000],
      ["Electric Bill", 6000],
      ["Water Bill", 5000],
      ["Property Tax", 4000],
      ["Insurance", 3500],
      ["Lift repairs", 50],
      ["Other expenses", 400],
    ]);
    assert.deepEqual(footer, [["Total expenditure", 28950], ["Total income", 36000], ["Surplus", 7050]]);
    // One small one left over has its own name.
    const one = table(input({ transactions: PAID.filter((t) => t.id !== "10") }), "Income and expenditure");
    assert.deepEqual(one.rows.slice(-2), [["Printing & Stationary", 300], ["Lift repairs", 50]]);
  });

  it("puts last year's figures beside them, typed or from its own books", () => {
    const figures = { "income:Member Contribution A/C": 20000, "expense:salary": 8400, "expense:Festival": 13600 };
    const x = input({ year: { lastYearFigures: Object.fromEntries(Object.entries(figures).map(([key, amount]) => [encodeURIComponent(key), amount])) } });
    const { columns, rows, footer } = table(x, "Income and expenditure");
    assert.equal(columns[2].header, "Last year (₹)");
    assert.deepEqual(rows.slice(0, 2), [["Salary", 10000, 8400], ["Electric Bill", 6000, null]]);
    assert.deepEqual(rows.at(-1), ["Other expenses", 400, 13600]);
    assert.deepEqual(footer, [["Total expenditure", 28950, 22000], ["Total income", 36000, 20000], ["Surplus, or deficit (–)", 7050, -2000]]);
    assert.match(said(x), /closed with a surplus of ₹7,050\.00; the year before closed with a deficit of ₹2,000\.00\./);

    const before = input({ year: { year: "2024-2025" }, transactions: [spend("1", "30/04/2024", 700, "Salary")] });
    const own = table(input({ previous: { label: "2024-2025", accounts: before.accounts } }), "Income and expenditure");
    assert.deepEqual(own.footer[0], ["Total expenditure", 28950, 700]);
  });

  it("tells what was done about the dues", () => {
    const reminders = { a: { "2025-09": { at: 1, via: "whatsapp" } }, d: { "2025-12": { at: 2, via: "letter" } }, b: {} };
    assert.match(said(input({ year: { reminders } })), /The committee sent reminders to 2 members\./);
    // The seller owes the half year before the sale, the buyer what is left of the other half.
    const paid = [...PAID, pay("12", "a", "01/02/2026", 500), pay("13", "c", "01/02/2026", 7500), pay("14", "d", "01/02/2026", 2500)];
    assert.match(said(input({ transactions: paid })), /No member owed anything on 31\/03\/2026; on 01\/04\/2025 members owed ₹500\.00\./);
  });

  it("has each fund's movements, and the fixed deposits", () => {
    const fd = (id, bank, principal, from, to) => ({ id, bank, number: id, principal, rate: 7, startDate: day(from), maturityDate: day(to), payout: "payout", status: "active" });
    const x = input({ fds: [fd("1", "First Sample Bank", 40000, "01/05/2025", "01/05/2026"), fd("2", "First Sample Bank", 20000, "01/06/2025", "01/06/2027"), fd("3", "Second Sample Bank", 9000, "01/05/2026", "01/05/2027")] });
    assert.deepEqual(table(x, "Funds").columns.map((c) => c.header), ["Fund", "Opening (₹)", "Added (₹)", "Used (₹)", "Closing (₹)"]);
    assert.deepEqual(table(x, "Funds").rows, [["Sinking fund", 3000, 9000, null, 12000]]);
    assert.match(said(x), /On 31\/03\/2026 the society had 2 fixed deposits with First Sample Bank, ₹60,000\.00 in all\./);
    assert.ok(headings(x).includes("3. Funds and fixed deposits"));
    // One that grows, with the bank's own figure in the books.
    const grown = input({
      fds: [{ ...fd("1", "First Sample Bank", 40000, "01/05/2025", "01/05/2027"), payout: "cumulative" }],
      year: { openingBalances: { ...YEAR.openingBalances, o3: { account: "investments", amount: 42500 } } },
    });
    assert.match(said(grown), /1 fixed deposit with First Sample Bank, ₹40,000\.00: ₹42,500\.00 with the interest added to it\./);
    // Deposits that came with the opening balances only.
    const taken = input({ year: { openingBalances: { ...YEAR.openingBalances, o3: { account: "investments", amount: 25000 } } } });
    assert.match(said(taken), /Fixed deposits and other investments were ₹25,000\.00 on 31\/03\/2026\./);
  });

  it("has the work, what was bought, the insurance and the checks", () => {
    const x = input({
      transactions: [...PAID, spend("12", "10/01/2026", 8000, "Pump set")],
      year: { journals: { j1: { date: day("10/01/2026"), narration: "Pump set bought", lines: [{ account: "custom:pump", debit: 8000, credit: 0 }, { account: "exp:Pump set", debit: 0, credit: 8000 }] } } },
      records: { facts: { flats: 3, insurer: "Sample Insurance Co.", policyNo: "77/1", insuredSum: 9000000, insuredTill: day("30/06/2027"), structuralOn: day("12/05/2024"), liftOn: day("03/02/2026") } },
      words: { work: "The terrace was made waterproof.", plans: "", thanks: "", nil: false },
    });
    const text = said(x);
    assert.match(text, /The society has 3 flats and shops, and had 3 members/);
    assert.match(text, /The terrace was made waterproof\.\nBought or added to in the year: Pump set \(₹8,000\.00\)\./);
    assert.match(text, /The building is insured with Sample Insurance Co\. \(policy no\. 77\/1\) for ₹90,00,000\.00 until 30\/06\/2027\. The structural audit was done on 12\/05\/2024 and the lift was inspected on 03\/02\/2026\./);
    assert.ok(headings(x).includes("3. Work done, insurance and safety"));
    assert.match(said({ ...x, records: societyRecords({ records: { facts: { insurer: "Sample Insurance Co." } } }) }), /insured with Sample Insurance Co\.$/m);
    // Today's policy says nothing about a year long past.
    assert.doesNotMatch(said({ ...x, now: day("15/09/2027") }), /insured/);
    assert.match(said({ ...x, records: societyRecords({ records: { facts: { insurer: "Sample Insurance Co.", insuredTill: day("30/06/2025") } } }) }), /The building was insured with Sample Insurance Co\. until 30\/06\/2025\./);
  });

  it("counts the meetings of the year", () => {
    const meeting = (kind, date, present) => ({ kind, date: day(date), ...(present ? { present } : {}) });
    const meetings = {
      m1: meeting("committee", "10/04/2025"), m2: meeting("committee", "10/05/2025"), m3: meeting("agm", "20/09/2025", 2),
      m4: meeting("committee", "10/04/2026"), m5: meeting("agm", "20/09/2026"),
    };
    const text = said(input({ records: { meetings } }));
    assert.match(text, /The committee met twice in the year\. A general meeting was held on 20\/09\/2025 \(annual, 2 members present\)\./);
    assert.match(text, /^To the annual general meeting on 20\/09\/2026, with the accounts of FY 2025-2026$/m);
  });

  it("tells the audit's class, and what became of its remarks", () => {
    const remark = (year, number, state) => ({ year, part: "B", number, remark: `Remark ${number} of ${year}`, state });
    const audits = { "2025-2026": { reportOn: day("20/07/2026"), grade: "B" }, "2024-2025": { sentOn: day("10/10/2025"), grade: "C" } };
    const remarks = {
      r1: remark("2025-2026", "1", "closed"), r2: remark("2025-2026", "2", "partly"), r3: remark("2024-2025", "1", "closed"),
      r4: remark("2023-2024", "4", "open"), r5: remark("2023-2024", "5", "closed"), r6: remark("2026-2027", "1", "open"),
    };
    const x = input({ year: { auditor: { name: "Asha Demo", firm: "Sample & Co." } }, records: { audits, remarks } });
    assert.match(
      said(x),
      /The accounts were audited by Asha Demo, Sample & Co\. The audit report of 20\/07\/2026 puts the society in class B and has 2 remarks, 1 of them put right\. The reply to the audit of FY 2024-2025 \(Form O\) was sent on 10\/10\/2025, and its remarks are put right\./,
    );
    assert.deepEqual(table(x, "Remarks").rows, [
      ["2025-2026", "B-2", "Remark 2 of 2025-2026", "Partly done"],
      ["2023-2024", "B-4", "Remark 4 of 2023-2024", "Open"],
    ]);
    assert.match(said(x), /consider the audit report and what was done on its remarks/);

    const own = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`r${i}`, remark("2025-2026", String(i + 1), "open")]));
    const many = input({ records: { remarks: own } });
    assert.equal(table(many, "Remarks").columns.length, 3, "one audit: no column for the year");
    assert.equal(table(many, "Remarks").rows.length, 8);
    assert.match(said(many), /3 more are in the reply to the audit \(Form O\)\./);
  });

  it("asks the meeting to decide, with next year's budget when there is one", () => {
    const list = (x) => annualReport(x).lines.find((l) => l.kind === "list").items;
    assert.deepEqual(list(input()), [
      "accept this report and the accounts for FY 2025-2026",
      "consider the audit report",
      "decide the use of the surplus",
      "appoint the auditor for FY 2026-2027 and fix the fee",
    ]);
    const lines = { "inc:Member Contribution A/C": 40000, "exp:Salary": 45000 };
    const x = input({ nextYear: { id: "yb", year: "2026-2027", budget: { lines: Object.fromEntries(Object.entries(lines).map(([key, amount]) => [encodeURIComponent(key), amount])) } } });
    assert.match(said(x), /Budget for FY 2026-2027\nThe budget has an income of ₹40,000\.00 and an expenditure of ₹45,000\.00, a deficit of ₹5,000\.00\./);
    assert.ok(list(x).includes("pass the budget for FY 2026-2027 and decide how its deficit is met"));
  });

  it("leaves what the books can't know to the committee", () => {
    const facts = annualReport(input()).lines.find((l) => l.kind === "facts");
    assert.deepEqual(facts.rows.map((r) => r[1]), ["", "", ""]);
    const x = input({ words: { work: " ", plans: "The building is to be painted.", thanks: "The committee thanks the staff.", nil: true } });
    assert.ok(!annualReport(x).lines.some((l) => l.kind === "facts"));
    assert.match(said(x), /There are no loans to committee members, their families or firms\. No dividend, bonus or honorarium is proposed\./);
    assert.match(said(x), /Plans\nThe building is to be painted\./);
    assert.match(said(x), /The committee thanks the staff\.$/);
  });

  it("says of a running year how far its figures go, and proposes nothing yet", () => {
    const x = input({ now: day("15/12/2025") });
    assert.equal(annualReport(x).subtitle, "FY 2025-2026, up to 15/12/2025");
    assert.match(said(x), /FY 2025-2026 is not over yet: the figures below are those of the books up to 15\/12\/2025\./);
    assert.match(said(x), /Up to 15\/12\/2025 there is a surplus of/);
    assert.ok(!headings(x).some((h) => /surplus|asked to/.test(h)));
  });

  it("works for a society with next to nothing in it", () => {
    const x = input({ members: [], transactions: [spend("1", "30/04/2025", 700, "Salary")], chart: {}, year: { demands: null, memberDues: null, openingBalances: null, cashOpeningBalance: undefined, bankOpeningBalance: undefined } });
    assert.deepEqual(headings(x), ["1. Income, expenditure and bank balance", "2. Deficit of the year, loans and dividend", "3. The meeting is asked to"]);
    assert.doesNotMatch(said(x), /undefined|NaN|null/);
  });

  it("goes into a Word file as it is", () => {
    const xml = papersXml([annualReport(input())]);
    for (const words of ["Use of the surplus, loans and dividend", "Lift repairs", "Loans to committee members, their families or firms: ____"]) assert.ok(xml.includes(words), words);
  });
});

describe("the use of the surplus", () => {
  const bring = (amount) => [{ id: "i", date: day("30/06/2025"), amount, transactionType: "income", type: "credit", incomeType: "Bank Interest", paymentMethod: "bank" }];
  const of = ({ income, opening = {}, journals, chart = {}, bank = 0 }) =>
    input({ members: [], transactions: bring(income), chart, year: { demands: null, memberDues: null, openingBalances: opening, bankOpeningBalance: bank, cashOpeningBalance: 0, journals } });
  const move = (date, debit, credit, amount) => ({ date: day(date), narration: "Set aside", lines: [{ account: debit, debit: amount, credit: 0 }, { account: credit, debit: 0, credit: amount }] });

  it("proposes one fourth for the reserve fund, in whole rupees, and carries the rest forward", () => {
    const x = of({ income: 1001 });
    assert.deepEqual(surplusProposal(x), { surplus: 1001, earlier: 0, share: 251, taken: 0, rest: 750 });
    assert.match(said(x), /The committee proposes to take ₹251\.00 to the reserve fund, where at least one fourth has to go \(section 66\), and to carry the rest, ₹750\.00, forward\./);
  });

  it("takes the deficit of earlier years off first", () => {
    const x = of({ income: 1000, opening: { o: { account: "reserveFund", amount: 600 } } });
    assert.deepEqual(surplusProposal(x), { surplus: 1000, earlier: -600, share: 100, taken: 0, rest: 300 });
    assert.match(said(x), /₹600\.00 of the surplus of ₹1,000\.00 makes good the deficit of earlier years\. The committee proposes to take ₹100\.00/);
    const more = of({ income: 1000, opening: { o: { account: "reserveFund", amount: 1600 } } });
    assert.match(said(more), /The surplus of ₹1,000\.00 goes against the deficit of ₹1,600\.00 from earlier years, so nothing is left to divide\./);
  });

  it("counts what the accounts have set aside already, as an expense or out of the surplus", () => {
    const outOf = of({ income: 1000, journals: { j: move("31/03/2026", "generalFund", "reserveFund", 200) } });
    assert.deepEqual(surplusProposal(outOf), { surplus: 1000, earlier: 0, share: 250, taken: 200, rest: 750 });
    assert.match(said(outOf), /The accounts take ₹200\.00 to the reserve fund already\. The committee proposes to add ₹50\.00, so that at least one fourth goes there \(section 66\), and to carry the rest, ₹750\.00, forward\./);

    const expense = of({ income: 1000, journals: { j: move("31/03/2026", "exp:Transfer to Reserve Fund", "reserveFund", 400) } });
    assert.deepEqual(surplusProposal(expense), { surplus: 600, earlier: 0, share: 250, taken: 400, rest: 600 });
    assert.match(said(expense), /already\. At least one fourth, ₹250\.00, has to go there \(section 66\)\. The committee proposes to confirm this, and to carry the rest, ₹600\.00, forward\./);
  });

  it("leaves last year's share, and other funds, out of this year's", () => {
    const journals = { last: move("20/09/2025", "generalFund", "reserveFund", 300), other: move("31/03/2026", "generalFund", "fund:sf", 50) };
    const x = of({ income: 1000, bank: 500, journals, chart: { funds: { sf: { name: "Sinking fund", kind: "sinking" } } } });
    assert.deepEqual(surplusProposal(x), { surplus: 1000, earlier: 150, share: 250, taken: 0, rest: 750 });
  });

  it("meets a deficit from the surplus of earlier years where that is enough", () => {
    const spent = (bank) => input({ members: [], transactions: [spend("1", "30/04/2025", 700, "Salary")], chart: {}, year: { demands: null, memberDues: null, openingBalances: null, bankOpeningBalance: bank, cashOpeningBalance: 0 } });
    assert.match(said(spent(900)), /The committee proposes to meet the deficit of ₹700\.00 from the surplus of earlier years, ₹900\.00\./);
    assert.match(said(spent(100)), /The committee proposes to carry the deficit of ₹700\.00 forward\./);
    assert.match(said(spent(900)), /decide how the deficit is met/);
  });
});

describe("what the report asks for", () => {
  it("reads the words kept with the year", () => {
    const chart = { records: { report: { "2025-2026": { work: "Painted.", nil: true } } } };
    assert.deepEqual(reportWords(chart, "2025-2026"), { work: "Painted.", plans: "", thanks: "", nil: true });
    assert.deepEqual(reportWords(chart, "2024-2025"), { work: "", plans: "", thanks: "", nil: false });
    assert.deepEqual(reportWords(null, "2025-2026").work, "");
  });

  it("names what is missing, and the page where it is entered", () => {
    assert.deepEqual(reportGaps(input()).map((g) => [g.text, g.path]), [
      ["the class and the remarks of the audit", "/audit?tab=remarks"],
      ["the meetings of the year", "/meetings"],
      ["the insurance of the building", "/audit?tab=questions"],
      ["the budget for FY 2026-2027", "/budget"],
    ]);
    const full = {
      facts: { insurer: "Sample Insurance Co." },
      meetings: { m: { kind: "committee", date: day("10/04/2025") } },
      remarks: { r: { year: "2025-2026", part: "B", number: "1", remark: "A remark", state: "open" } },
    };
    assert.deepEqual(reportGaps(input({ records: full })).map((g) => g.text), ["the class of the audit", "the budget for FY 2026-2027"]);
    // A year that runs has neither an audit nor a budget to pass.
    assert.deepEqual(reportGaps(input({ records: full, now: day("15/12/2025") })), []);
  });
});
