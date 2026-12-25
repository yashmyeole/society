// The full copy of a year's books (booksCopy.ts): what is on each sheet of
// the Excel file, and that its figures are those of the reports. All names
// and figures are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { booksCopy } from "../../src/lib/booksCopy.ts";
import { activeEntries } from "../../src/lib/entries.ts";
import { buildFinalStatements } from "../../src/lib/finalStatements.ts";
import { normaliseInterest } from "../../src/lib/memberDues.ts";
import { normaliseSociety } from "../../src/lib/society.ts";
import { societyRecords } from "../../src/lib/societyRecords.ts";
import { sheetName } from "../../src/lib/tableExcel.ts";
import { accountsOfYear, statementsOfYear } from "../../src/lib/yearBooks.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const NOW = new Date(2026, 6, 1, 9, 5).getTime();
const HEAD = "Member Contribution A/C";
const society = normaliseSociety({ name: "Sample Society", registrationNo: "X/1", pan: "aaaas1234a", bankName: "First Sample Bank", bankAccountNumber: "0001" });
const chart = {
  banks: { main: { name: "First Sample Bank", number: "0001" }, b1: { name: "Second Demo Bank", number: "0002", createdAt: 1 } },
  funds: { sf: { name: "Sinking Fund", kind: "sinking" } },
  custom: { pump: { name: "Water pump", side: "asset", fixed: true, rate: 30 } },
  capital: { shares: 500, shareValue: 50 },
  records: {
    facts: { insuredTill: at(30, 4, 2027), insuredSum: 2500000, title: "applied", flats: 3 },
    meetings: {
      a: { kind: "agm", date: at(14, 9, 2025), time: "10 am", place: "Office", present: 3, agenda: "Accounts\nBudget", decisions: { 0: { no: "4", text: "Repairs of the terrace", amount: 45000 }, 1: { no: "", text: "Thanks", amount: null } }, note: "" },
    },
    remarks: { r: { year: "2024-2025", part: "B", number: "2", remark: "No stock register", reply: "Opened now", state: "partly", doneOn: at(1, 12, 2025) } },
    audits: { "2024-2025": { reportOn: at(30, 8, 2025), grade: "A", sentOn: at(20, 11, 2025) } },
    dates: { "2025-2026": { formY: { doneOn: at(12, 9, 2026), ref: "Y-7" }, itr: { notOurs: true } } },
  },
};
const members = [
  { id: "m1", name: "Asha Demo", wing: "A", flatNumber: "1", contactNumber: "00000 00001", register: { memberNo: 7, shareCertificateNo: "C1", shareFrom: 1, shareTo: 10, shares: 10, shareValue: 500, nominees: [{ name: "Dinesh Demo", relation: "Son", share: 60 }, { name: "Esha Demo", share: 40 }] } },
  { id: "m2", name: "Bharat Demo", wing: "A", flatNumber: "2", exitDate: at(1, 10, 2025), nextMemberId: "m3", register: { cessationReason: "Transfer of flat" } },
  { id: "m3", name: "Charu Demo", wing: "A", flatNumber: "2", joinDate: at(1, 10, 2025), previousMemberId: "m2", transferBalance: "carry" },
  { id: "m4", name: "Dinesh Demo", wing: "A", flatNumber: "10" },
];
const year = {
  id: "y",
  year: "2025-2026",
  cashOpeningBalance: 500,
  bankOpeningBalance: 10000,
  bankOpenings: { b1: 2000 },
  openingBalances: {
    fd: { account: "investments", amount: 50000 },
    sf: { account: "fund:sf", amount: 40000 },
    pump: { account: "custom:pump", amount: 9000 },
    due1: { account: "payables", amount: 800, head: "exp:Audit Fee & A/C Fee" },
    due2: { account: "payables", amount: 150, head: "exp:Water Bill", note: "Bill of March" },
  },
  memberDues: { m1: { openingDue: 600 }, m4: { openingDue: -1300 } },
  demands: {
    h1: { name: "Maintenance", frequency: "monthly", mode: "same", amount: 100, memberAmounts: { m4: 150 }, order: 0, earlier: { "2025-09": { mode: "same", amount: 80 } } },
    h2: { name: "Shed", frequency: "one-time", mode: "per-member", amount: 0, memberAmounts: { m1: 400 }, dueDate: at(1, 6, 2025), order: 1 },
  },
  interest: { rate: 12, graceDays: 30, resolution: "AGM 2025, no. 3" },
  journals: {
    a: { date: at(31, 3, 2026), narration: "Depreciation", createdAt: 2, lines: [{ account: "exp:Depreciation", debit: 2700, credit: 0 }, { account: "custom:pump", debit: 0, credit: 2700 }] },
    b: { date: at(30, 9, 2025), narration: "To the sinking fund", createdAt: 1, lines: [{ account: "exp:Transfer to Sinking Fund", debit: 300, credit: 0 }, { account: "fund:sf", debit: 0, credit: 300 }] },
  },
  budget: { lines: { "exp%3ARepair": 1000 }, approvedOn: at(14, 9, 2025) },
  accountNotes: "The accounts are on the accrual basis.",
  auditor: { name: "Bharat Demo", number: "12" },
  brs: { "2026-03": { balance: 12345 } },
};
const entry = (id, date, amount, more) => ({ id, yearId: "y", date, amount, createdAt: date, ...more });
const receipt = (id, date, amount, no, memberId, more = {}) =>
  entry(id, date, amount, { transactionType: "income", type: "credit", incomeType: HEAD, receiptNumber: no, memberId, memberName: members.find((m) => m.id === memberId).name, paymentMethod: "cash", ...more });
const payment = (id, date, amount, head, more = {}) => entry(id, date, amount, { transactionType: "expense", type: "debit", expenseType: head, paymentMethod: "cheque", ...more });
const entries = [
  receipt("e1", at(10, 4, 2025), 300, "1", "m1"),
  receipt("e2", at(28, 6, 2025), 5000, "2", "m2", { paymentMethod: "cheque", chequeNumber: "11", drawnOn: "Third Sample Bank", clearedOn: at(3, 7, 2025), reason: "Two years" }),
  receipt("e3", at(15, 9, 2025), 50, "3", "m1", { cancelled: { at: at(16, 9, 2025), reason: "Written twice" } }),
  receipt("e5", at(1, 10, 2025), 900, "4", "m4", { paymentMethod: "cheque", chequeNumber: "12", bounced: { on: at(6, 10, 2025) } }),
  receipt("e6", at(6, 10, 2025), 900, "", "m4", { type: "debit", paymentMethod: "cheque", bounceOf: "e5" }),
  payment("p1", at(20, 9, 2025), 990, "Repair", { bankId: "b1", chequeNumber: "000199", clearedOn: at(5, 10, 2025), payee: "Demo Works", vendorId: "v1", tdsAmount: 10, tdsSection: "194C", billNo: "B/7", billDate: at(18, 9, 2025), receiptNumber: "21", reason: "Terrace" }),
  payment("p2", at(6, 10, 2025), 10, "TDS Paid", { paymentMethod: "bank", paymentRef: "REF77" }),
  payment("p3", at(12, 12, 2025), 200, "Cleaning", { paymentMethod: "cash" }),
  entry("i1", at(31, 12, 2025), 66.5, { transactionType: "income", type: "credit", incomeType: "Bank Interest", memberName: "Bank Interest", paymentMethod: "bank" }),
];
const fds = [
  { id: "x", bank: "First Sample Bank", number: "R1", principal: 50000, rate: 7, startDate: at(1, 11, 2024), maturityDate: at(1, 11, 2026), payout: "payout", fundId: "sf", status: "active" },
  { id: "z", bank: "First Sample Bank", number: "R0", principal: 20000, rate: 6, startDate: at(1, 5, 2023), maturityDate: at(1, 5, 2025), payout: "cumulative", status: "closed", closedOn: at(1, 5, 2025), note: "Paid into the savings account" },
  { id: "w", bank: "First Sample Bank", number: "R2", principal: 70000, rate: 7, startDate: at(1, 5, 2026), maturityDate: at(1, 5, 2027), payout: "payout", status: "active" },
];
const vendors = [{ id: "v1", name: "Demo Works", pan: "AAAFD1234K", kind: "other", nature: "contractor", phone: "00000 00009" }];

/** The books of `year` with whatever is different. */
function books(more = {}) {
  const y = more.year || year;
  const people = more.members || members;
  const list = more.yearEntries || entries;
  const setup = more.chart || chart;
  const now = more.now || NOW;
  const transactions = activeEntries(list);
  const { statements, demands } = statementsOfYear(y, people, transactions);
  return {
    society, year: y, previousYear: null, members: people, demands, interest: normaliseInterest(y.interest), statements, transactions, yearEntries: list, previousTransactions: [],
    vendors, fds, chart: setup, records: societyRecords(setup), previousAccounts: null, ...more, now,
    accounts: accountsOfYear(y, transactions, { statements, demands }, setup, now),
  };
}
const full = books();
const copy = booksCopy(full);
const sheet = (name, from = copy) => from.find((t) => t.sheet === name);
/** The lines of a sheet, each cell by the heading of its column. */
const lines = (name, from = copy) => sheet(name, from).rows.map((r) => Object.fromEntries(sheet(name, from).columns.map((c, i) => [c.header, r[i]])));
/** Only what is filled in. */
const filled = (line) => Object.fromEntries(Object.entries(line).filter(([, v]) => v !== "" && v !== null));
const total = (list) => Math.round(list.reduce((s, n) => s + (Number(n) || 0), 0) * 100) / 100;

describe("the first sheet of the copy", () => {
  const [first, ...rest] = copy;
  it("lists every other sheet by its name, with the number of its lines", () => {
    assert.equal(first.sheet, "Contents");
    assert.deepEqual(first.rows.map(([name, , count]) => [name, count]), rest.map((t) => [t.sheet, t.rows.length]));
    assert.deepEqual(rest.map((t) => t.sheet), [
      "Entries", "Receipt & Payment", "Income & Expenditure", "Balance Sheet", "Notes", "Trial balance", "Ledgers", "Members", "Charges", "Members dues", "Members accounts",
      "Opening balances", "Adjustments", "Fixed deposits", "Fixed assets", "Funds", "Vendors", "TDS by month", "BRS First Sample Bank", "BRS Second Demo Bank", "Budget",
      "Meetings", "Audit remarks", "Audits", "Dates kept", "The society",
    ]);
    // The names are those the file gets.
    const used = new Set();
    copy.forEach((t) => assert.equal(sheetName(t.sheet, used), t.sheet));
    assert.equal(first.notes, undefined);
  });
  it("says when it was made and what the books close with", () => {
    assert.deepEqual(first.title, ["Sample Society", "Full copy of the books · FY 2025-2026", "Made on 01/07/2026 at 09:05, the year is over but not locked"]);
    const { accounts } = full;
    assert.deepEqual(first.footer.map(([what, details, , amount]) => [what, details, amount]), [
      ["Closing balances", "On 31/03/2026", null],
      ["Cash in hand", "", 600],
      ["First Sample Bank", "A/c no. 0001", 15056.5],
      ["Second Demo Bank", "A/c no. 0002", 1010],
      ["Investments (fixed deposits)", "", 50000],
      ["Reserve fund and other funds", "", 40300],
      ["Members' dues", "", accounts.members.dues],
      ["Advances from members", "", accounts.members.advances],
      ["Total of the balance sheet", "", sheet("Balance Sheet").footer[0].at(-1)],
    ]);
  });
  it("has the number of a locked year's only account, also when the society has another one today", () => {
    const one = { ...chart, banks: undefined, audited: { outside: { bank: { bankName: "Third Sample Bank", bankAccountNumber: "0003" } } } };
    const copyWith = (setup) => booksCopy(books({ chart: setup, year: { ...year, bankOpenings: undefined }, yearEntries: entries.filter((t) => t.bankId !== "b1") }));
    const lockedCopy = copyWith(one);
    assert.deepEqual(lockedCopy[0].footer.slice(1, 3).map((r) => r.slice(0, 2)), [["Cash in hand", ""], ["Bank balance", "A/c no. 0003"]]);
    // The sheet with the society's details names both.
    const banksOf = (from) => sheet("The society", from).rows.filter(([part, what]) => part === "The society" && /bank|account/i.test(what)).map((r) => r.slice(1));
    assert.deepEqual(banksOf(lockedCopy), [["Bank of FY 2025-2026", "Third Sample Bank, A/c no. 0003"], ["Bank and branch today", "First Sample Bank"], ["Account number today", "0001"]]);
    assert.deepEqual(banksOf(copyWith({ ...one, audited: undefined })), [["Bank and branch", "First Sample Bank"], ["Account number", "0001"]]);
  });
  it("says whether the year is locked or still running", () => {
    const made = (more) => booksCopy(books(more))[0].title[2];
    assert.match(made({ year: { ...year, lock: { lockedAt: at(20, 5, 2026) } } }), /, the year is locked since 20\/05\/2026$/);
    assert.match(made({ now: at(5, 10, 2025) }), /, the year is still running$/);
  });
  it("names what nothing is entered for", () => {
    const bare = { id: "y", year: "2025-2026" };
    const empty = booksCopy({ ...books({ year: bare, members: [], yearEntries: [], chart: {} }), vendors: [], fds: [], society: normaliseSociety(null) });
    // Its opening and closing cash and bank are there, all zero.
    assert.deepEqual(empty.map((t) => t.sheet), ["Contents", "Receipt & Payment"]);
    assert.match(empty[0].notes[0], /^Nothing is entered for: Entries, .*Members, Charges, .*Budget, Meetings, Audit remarks, Audits, Dates kept, The society\.$/);
    assert.equal(empty[0].title[0], "Society");
  });
});

describe("every sheet of the copy", () => {
  it("has a cell for each column, and no damaged value", () => {
    copy.forEach((t) =>
      [...t.rows, ...(t.footer || [])].forEach((row) => {
        assert.equal(row.length, t.columns.length, `${t.sheet}: ${JSON.stringify(row)}`);
        row.forEach((cell, i) => assert.ok(cell === null || typeof cell === "string" || Number.isFinite(cell), `${t.sheet}, ${t.columns[i].header}: ${cell}`));
      }),
    );
  });
});

describe("the entries", () => {
  it("have all that was typed", () => {
    const [cash, cheque, , bounced, reversed, bill, tds] = lines("Entries").map(filled);
    assert.deepEqual(cash, { Date: "10/04/2025", Kind: "Receipt", "Receipt / voucher no.": "1", Head: HEAD, "Member / paid to": "Asha Demo", Flat: "A - 1", "Received (₹)": 300, How: "Cash", "Entered on": "10/04/2025" });
    assert.deepEqual(
      [cheque["Bank account"], cheque["Cheque no."], cheque["Cheque drawn on"], cheque["At the bank on"], cheque.Notes, cheque["Received (₹)"]],
      ["First Sample Bank", "11", "Third Sample Bank", "03/07/2025", "Two years", 5000],
    );
    assert.equal(bounced["Cancelled or returned"], "Cheque returned on 06/10/2025");
    assert.deepEqual([reversed.Kind, reversed["Paid (₹)"], reversed["Received (₹)"]], ["Receipt reversed", 900, undefined]);
    assert.deepEqual(bill, {
      Date: "20/09/2025", Kind: "Payment", "Receipt / voucher no.": "21", Head: "Repair", "Member / paid to": "Demo Works", Notes: "Terrace", "Paid (₹)": 990, How: "Cheque", "Bank account": "Second Demo Bank",
      "Cheque no.": "000199", "At the bank on": "05/10/2025", "Bill no.": "B/7", "Bill date": "18/09/2025", Vendor: "Demo Works", "TDS section": "194C", "TDS deducted (₹)": 10, "Entered on": "20/09/2025",
    });
    assert.deepEqual([tds.How, tds["Reference no."]], ["Bank transfer", "REF77"]);
    // The head isn't said twice where nobody paid.
    assert.equal(filled(lines("Entries").at(-1))["Member / paid to"], undefined);
  });
  it("mark a cancelled receipt, and don't count it", () => {
    const cancelled = filled(lines("Entries")[2]);
    assert.equal(cancelled["Cancelled or returned"], "Cancelled on 16/09/2025 (₹50.00): Written twice");
    assert.deepEqual([cancelled["Received (₹)"], cancelled["Receipt / voucher no."]], [undefined, "3"]);
  });
  it("lead from the opening to the closing cash and bank", () => {
    const [foot] = sheet("Entries").footer;
    const [received, paid] = [foot[7], foot[8]];
    assert.deepEqual([received, paid], [6266.5, 2100]);
    const closing = ["cash", "bank", "bank:b1"].map((id) => full.accounts.balances.get(id).closing);
    assert.equal(total([500, 10000, 2000, received, -paid]), total(closing));
  });
});

describe("the accounts in the copy", () => {
  it("are the three statements of the Final accounts", () => {
    const { rp, ie, bs } = buildFinalStatements({ accounts: full.accounts, year, transactions: full.transactions, statements: full.statements, demands: full.demands, chart, members, fds });
    [["Receipt & Payment", rp], ["Income & Expenditure", ie], ["Balance Sheet", bs]].forEach(([name, s]) => {
      const [foot] = sheet(name).footer;
      assert.ok(foot.includes(s.left.total) && foot.at(-1) === s.right.total, name);
      assert.equal(sheet(name).signatures[0].name, "Bharat Demo");
    });
  });
  it("have a trial balance and ledgers that agree", () => {
    const [, , debit, credit] = sheet("Trial balance").footer[0];
    assert.equal(debit, credit);
    const [foot] = sheet("Ledgers").footer;
    assert.ok(foot[4] > 0 && foot[4] === foot[5], "debit and credit of all accounts");
    const closing = lines("Ledgers").filter((l) => l.Particulars === "Closing balance" && l["Balance (₹)"]);
    const inTrial = lines("Trial balance").filter((t) => !/opening/.test(t.Account));
    assert.deepEqual(
      new Map(closing.map((l) => [l.Account, `${l["Balance (₹)"]} ${l["Dr / Cr"]}`])),
      new Map(closing.map((l) => l.Account).map((name) => [name, inTrial.find((t) => t.Account === name)]).map(([name, t]) => [name, t["Debit (₹)"] ? `${t["Debit (₹)"]} Dr` : `${t["Credit (₹)"]} Cr`])),
    );
    assert.equal(closing.length, inTrial.length);
  });
  it("have each account's entries between its opening and its closing balance", () => {
    const pump = lines("Ledgers").filter((l) => l.Account === "Water pump").map(filled);
    assert.deepEqual(pump, [
      { Account: "Water pump", Particulars: "Opening balance", "Balance (₹)": 9000, "Dr / Cr": "Dr" },
      { Account: "Water pump", Date: "31/03/2026", Particulars: "Depreciation", "Other account": "Depreciation", "Credit (₹)": 2700, "Balance (₹)": 6300, "Dr / Cr": "Dr" },
      { Account: "Water pump", Particulars: "Closing balance", "Balance (₹)": 6300, "Dr / Cr": "Dr" },
    ]);
  });
  it("have the opening balances, unpaid bills and members one by one", () => {
    const list = lines("Opening balances").map((l) => [l.Account, l["Member, or what for"], (l["Debit (₹)"] || 0) - (l["Credit (₹)"] || 0)]);
    const of = (name) => list.filter(([account]) => account === name).map(([, what, amount]) => [what, amount]);
    assert.deepEqual(of("Outstanding expenses and creditors"), [["Audit Fee & A/C Fee", -800], ["Water Bill – Bill of March", -150]]);
    assert.deepEqual(of("Members (dues and advances)"), [["A - 1, Asha Demo", 600], ["A - 10, Dinesh Demo", -1300]]);
    assert.deepEqual([of("Second Demo Bank"), of("Sinking Fund")], [[["", 2000]], [["", -40000]]]);
    const [, , debit, credit] = sheet("Opening balances").footer[0];
    assert.equal(debit, credit);
  });
  it("have the adjustments under the numbers of their vouchers", () => {
    assert.deepEqual(lines("Adjustments").map((l) => [l["No."], l.Date, l.Account, l["Debit (₹)"], l["Credit (₹)"], l.Why]), [
      ["JV-1", "30/09/2025", "Transfer to Sinking Fund", 300, null, "To the sinking fund"],
      ["JV-1", "30/09/2025", "Sinking Fund", null, 300, ""],
      ["JV-2", "31/03/2026", "Depreciation", 2700, null, "Depreciation"],
      ["JV-2", "31/03/2026", "Water pump", null, 2700, ""],
    ]);
  });
  it("have the deposits, closed ones too, and count only those held on the last day", () => {
    assert.deepEqual(lines("Fixed deposits").map((l) => [l["Receipt no."], l["Held for"], l["Amount put in (₹)"], l["Held on 31/03/2026 (₹)"], l["Closed on"]]), [
      ["R0", "", 20000, null, "01/05/2025"],
      ["R1", "Sinking Fund", 50000, 50000, ""],
    ]);
    assert.equal(sheet("Fixed deposits").footer[0][8], 50000);
    assert.match(sheet("Fixed deposits").notes[0], /^Agrees with/);
  });
});

describe("the members in the copy", () => {
  it("stand flat by flat with their shares and nominees, the seller before the buyer", () => {
    const [asha, bharat, charu, dinesh] = lines("Members").map(filled);
    assert.deepEqual([asha.Name, bharat.Name, charu.Name, dinesh.Name], ["Asha Demo", "Bharat Demo", "Charu Demo", "Dinesh Demo"]);
    assert.deepEqual([asha["Member no."], asha.Phone, asha["Share nos."], asha.Shares, asha["Paid for shares (₹)"], asha.Nominees], [7, "00000 00001", "1 – 10", 10, 500, "Dinesh Demo, Son, 60%\nEsha Demo, 40%"]);
    assert.deepEqual([bharat["Member until"], bharat["Flat taken over from / went to"], bharat["Why the membership ended"]], ["01/10/2025", "to Charu Demo", "Transfer of flat"]);
    assert.deepEqual([charu["Member from"], charu["Flat taken over from / went to"]], ["01/10/2025", "from Bharat Demo"]);
  });
  it("have their charges with every amount and change of the year", () => {
    assert.deepEqual(lines("Charges").map((l) => [l.Charge, l["How often"], l.From, l.To, l["Who pays it"], l["Each time (₹)"]]), [
      ["Maintenance", "Monthly", "Apr 2025", "Sep 2025", "All members", 80],
      ["Maintenance", "Monthly", "Oct 2025", "Mar 2026", "All other members", 100],
      ["Maintenance", "Monthly", "Oct 2025", "Mar 2026", "A - 10, Dinesh Demo", 150],
      ["Shed", "One-time", "01/06/2025", "", "A - 1, Asha Demo", 400],
    ]);
    assert.match(sheet("Charges").notes[0], /12% p\.a\..*AGM 2025, no\. 3/);
    // Without a date it is charged on the first day of the year.
    const undated = booksCopy(books({ year: { ...year, demands: { h2: { ...year.demands.h2, dueDate: null } } } }));
    assert.deepEqual(lines("Charges", undated).map((l) => [l.Charge, l.From]), [["Shed", "01/04/2025"]]);
  });
  it("have their own accounts, which close with the list of dues", () => {
    const closing = lines("Members accounts").filter((l) => l.Details === "Total for the year / closing balance");
    assert.deepEqual(closing.map((l) => l.Member), ["Asha Demo", "Bharat Demo", "Charu Demo", "Dinesh Demo"]);
    closing.forEach((l) => {
      const s = [...full.statements.values()].find((x) => x.member.name === l.Member);
      assert.equal(l["Balance (₹)"], Math.abs(s.closingDue));
    });
    assert.ok(lines("Members accounts").some((l) => l.Member === "Bharat Demo" && l["Receipt no."] === "2" && l["Paid or written off (₹)"] === 5000));
  });
});

describe("vendors, budget and records in the copy", () => {
  it("have what a vendor was paid and the tax by month", () => {
    const [vendor] = lines("Vendors").map(filled);
    assert.deepEqual([vendor.PAN, vendor.Payments, vendor["Bills before TDS (₹)"], vendor["TDS deducted (₹)"]], ["AAAFD1234K", 1, 1000, 10]);
    const [month] = lines("TDS by month").map(filled);
    assert.deepEqual([month.Month, month["Deducted (₹)"], month["Pay by"], month["Paid (₹)"], month["Paid on"], month.Status], ["September 2025", 10, "07/10/2025", 10, "06/10/2025", "Paid on time"]);
  });
  it("have the budget beside the year's figures", () => {
    const repair = lines("Budget").find((l) => l.Head === "Repair");
    assert.deepEqual([repair.Side, repair["Budget (₹)"], repair["Actual (₹)"], repair["Actual − budget (₹)"]], ["Expenditure", 1000, 1000, 0]);
    assert.deepEqual(sheet("Budget").notes, ["Approved by the general body on 14/09/2025."]);
  });
  it("have the meetings with their decisions, the remarks and the audits", () => {
    assert.deepEqual(filled(lines("Meetings")[0]), { Date: "14/09/2025", Meeting: "Annual general meeting", "Time and place": "10 am, Office", Present: 3, Agenda: "Accounts\nBudget", Decisions: "No. 4: Repairs of the terrace (₹45,000.00)\nThanks" });
    assert.deepEqual(filled(lines("Audit remarks")[0]), { "Year audited": "2024-2025", Part: "B", "No.": "2", Remark: "No stock register", Reply: "Opened now", State: "Partly done", "Put right on": "01/12/2025" });
    assert.deepEqual(filled(lines("Audits")[0]), { "Year audited": "2024-2025", "Report dated": "30/08/2025", Class: "A", "Reply sent on": "20/11/2025" });
  });
  it("have the dates of the year once somebody marked one", () => {
    const kept = lines("Dates kept");
    const of = (what) => filled(kept.find((l) => l.What.includes(what)));
    assert.deepEqual([of("Form Y")["Due by"], of("Form Y")["Done on"], of("Form Y")["Reference no."], of("Form Y").State], ["30/09/2026", "12/09/2026", "Y-7", "Done"]);
    assert.equal(kept.filter((l) => l.State === "Doesn't apply to the society").length, 1);
    assert.equal(kept.some((l) => l.State === "Not marked as done"), true);
    const other = booksCopy({ ...full, records: { ...full.records, dates: { "2024-2025": full.records.dates["2025-2026"] } } });
    assert.equal(other.some((t) => t.sheet === "Dates kept"), false, "nothing was marked in this year");
  });
  it("have the facts in words", () => {
    const facts = new Map(lines("The society").map((l) => [l.What, l.Entered]));
    assert.deepEqual(
      ["PAN", "Second Demo Bank", "Authorised", "Auditor of FY 2025-2026", "Insured until", "Sum insured (₹)", "In whose name is the land?", "Flats and shops built"].map((k) => facts.get(k)),
      ["AAAAS1234A", "0002", "500 shares of ₹50.00", "Bharat Demo, Auditor, Panel no. 12", "30/04/2027", "₹25,00,000.00", "Not yet: deemed conveyance is applied for", "3"],
    );
    assert.ok(!facts.has("GSTIN"), "nothing that is empty");
  });
});
