// Income and expense heads of the society's own (src/lib/ownHeads.ts): which
// names the forms offer, what a typed name leads to, and where money that is
// neither income nor an expense goes. Every name and amount is made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { accountLedger, buildAccounts, chartOfYear, headKey } from "../../src/lib/accounts.ts";
import { buildFinalStatements, lastYearIncome } from "../../src/lib/finalStatements.ts";
import { assetRegister } from "../../src/lib/assets.ts";
import { headChange, headFigures, headPlaces, headsWithPlace, isAsked, itemName, laterYearsApart, likelyPlace, newHeadRecords, optionOf, ownIncomeNames, placeNote, placeWithin, placesAsLocked, thingName, typedHead } from "../../src/lib/ownHeads.ts";
import { prepareUpdates } from "../../src/lib/updatePaths.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const charges = [
  { name: "Maintenance", incomeHead: "Member Contribution A/C" },
  { name: "Parking", incomeHead: "Parking receipts" },
];

/** The chart after the records of a new head were saved. */
const saved = (chart, { updates }) => {
  const next = structuredClone(chart);
  Object.entries(updates).forEach(([path, value]) => {
    const [part, id] = path.split("/");
    next[part] = { ...next[part], [id]: value };
  });
  return next;
};

let n = 0;
const entry = (kind, head, amount, date = at(10, 6, 2020)) => ({
  id: `t${++n}`,
  date,
  amount,
  transactionType: kind,
  type: kind === "income" ? "credit" : "debit",
  paymentMethod: "bank",
  memberName: head,
  ...(kind === "income" ? { incomeType: head } : { expenseType: head }),
});
const books = ({ chart = {}, transactions = [], opening = {} } = {}) => {
  const year = { year: "2020-2021", bankOpeningBalance: 9000, openingBalances: opening };
  const accounts = buildAccounts({ yearStart: at(1, 4, 2020), yearEnd: at(1, 4, 2021), now: at(1, 5, 2026), bankOpening: 9000, cashOpening: 0, transactions, statements: new Map(), demands: [], chart, opening, journals: {} });
  const statements = buildFinalStatements({ accounts, previous: null, year, transactions, statements: new Map(), demands: [], chart });
  for (const s of Object.values(statements)) assert.equal(s.left.total, s.right.total, `${s.name} agrees`);
  return { accounts, statements };
};

describe("the income names offered beside the usual heads", () => {
  const typed = (lines) => ({ year: "2020-2021", lastYearFigures: Object.fromEntries(Object.entries(lines).map(([name, amount]) => [headKey("income", name), amount])) });
  const names = (lines, { used = [], chart = {} } = {}) => ownIncomeNames({ chart, lastYear: lastYearIncome({ year: typed(lines), previous: null }), used, charges });

  it("are last year's own, the charges' own heads and this year's, each once", () => {
    assert.deepEqual(names({ "Hall rent": 40, "Bank Interest": 9, "scrap sale": 3 }, { used: ["hall  rent", "Terrace party fee", ""] }), ["Parking receipts", "Hall rent", "Terrace party fee"]);
  });

  it("leave out what members are billed for: that money has to clear their dues", () => {
    assert.deepEqual(names({ Maintenance: 900, "Members' contribution": 500, Parking: 30, "Interest on arrears": 7, "Service charges": 60, "Sinking fund": 80 }), ["Parking receipts"]);
  });

  it("leave out lines nobody pays for", () => {
    assert.deepEqual(names({ "Excess of expenditure over income": 5, "Liabilities written back": 6, "Hall rent": 40 }), ["Parking receipts", "Hall rent"]);
  });

  it("have the names with a place in the balance sheet, before anything is received", () => {
    const chart = { custom: { a: { name: "Sweeper loan", side: "asset" } }, heads: { [headKey("income", "Sweeper loan")]: "custom:a", [headKey("demand", "Parking")]: "custom:a" } };
    assert.deepEqual(headsWithPlace(chart, "income"), ["Sweeper loan"]);
    assert.deepEqual(names({}, { chart }), ["Parking receipts", "Sweeper loan"]);
  });
});

describe("a name typed in the list", () => {
  const expense = (name) => typedHead("expense", name);
  const income = (name) => typedHead("income", name, charges);

  it("can be added when nothing in the list means the same", () => {
    ["Water tanker", "Festival exp", "Fire extinguisher refill", "Legal fees", "Garden", "Tax consultant"].forEach((name) => assert.deepEqual(expense(name), { add: true }, name));
    ["Hall rent", "Terrace party fee", "Insurance claim received", "Penalty for late work"].forEach((name) => assert.deepEqual(income(name), { add: true }, name));
    assert.equal(expense("   ").add, false);
  });

  it("is the usual head when only its spelling differs", () => {
    assert.deepEqual(expense(" electric   BILL "), { use: "Electric Bill", add: false });
    assert.deepEqual(expense("TDS Paid (to the government)"), { use: "TDS Paid", add: false });
    assert.deepEqual(income("tower rent"), { use: "Tower Rent", add: false });
  });

  it("leads to the usual head for the same thing, but may still be added", () => {
    const same = (typed, use) => assert.deepEqual([typed.use, typed.add], [use, true]);
    same(expense("Audit fees"), "Audit Fee & A/C Fee");
    same(expense("Watchman salary"), "Security Guard Salary");
    same(expense("Light bill"), "Electric Bill");
    same(expense("Xerox"), "Printing & Stationary");
    same(income("Admission fee"), "Entrance Fee");
    same(income("Savings bank interest"), "Bank Interest");
    same(income("FD interest"), "F.D. Interest Received");
  });

  it("goes where the money has to go: members' dues, shares, deposits, cash moved to the bank", () => {
    const only = (typed, use) => assert.deepEqual([typed.use, typed.add, !!typed.why], [use, false, true]);
    only(income("Parking"), "Parking receipts");
    only(income("maintenance charges"), "Member Contribution A/C");
    only(income("Monthly maintenance from members"), "Member Contribution A/C");
    only(income("Last year's dues"), "Previous Year Member Dues");
    only(income("Previous year maintenance"), "Previous Year Member Dues");
    only(income("Advance from member"), "Advance A/C");
    only(income("Share capital"), "Shares Fee");
    only(income("Fixed deposit matured"), "F.D. Closed");
    only(income("Cash withdrawn from bank"), "Contra");
    only(expense("Cash deposited in bank"), "Contra");
    only(expense("FDR"), "Fixed Deposit");
    only(expense("TDS"), "TDS Paid");
    assert.deepEqual(expense("TDS late fee"), { add: true });
    assert.deepEqual(expense("Interest on TDS"), { add: true });
    only(expense("Refund of advance"), "Advance Return");
  });

  it("is the members' dues when it only says that members pay what they owe", () => {
    const only = (use, names) => names.forEach((name) => assert.deepEqual([income(name).use, income(name).add, !!income(name).why], [use, false, true], name));
    only("Member Contribution A/C", ["Maintenance arrears", "Outstanding maintenance", "Arrears", "Maintenance due", "Maintenance pending", "Pending", "Quarterly maintenance", "Maintenance April to June", "Maintenance A-101", "Maintainance 2025-26", "Interest on dues", "Interest on late payment", "Collection from members", "Unpaid dues", "Last month's maintenance"]);
    only("Advance A/C", ["Maintenance advance", "Advance", "Advance payment from member", "Advance maintenance for 2026", "Parking advance"]);
    only("Previous Year Member Dues", ["Arrears of last year", "Old dues", "Previous year's outstanding maintenance", "Opening dues"]);
    only("Parking receipts", ["Parking arrears", "Parking dues", "Monthly parking charges"]);
  });

  it("stays one of its own when it names another thing too", () => {
    [
      "Festival dues", "Tower rent arrears", "Rent outstanding", "Last year's tower rent arrears", "Hall rent advance", "Advance from tenant", "Advance recovered", "Insurance claim pending", "Lift maintenance",
      "Interest outstanding", "Interest due", "Interest on savings", "Late fee", "Penalty", "New member fee", "Festival contribution", "Contribution for repairs", "Builder dues", "N.O.C. dues", "Guest parking", "Monthly rent", "Balance amount", "Cheque pending",
    ].forEach((name) => assert.deepEqual([income(name).use, income(name).add], [undefined, true], name));
    assert.deepEqual([income("Maintenance from Bharat Demo").use, income("Maintenance from Bharat Demo").add], ["Member Contribution A/C", true]);
  });

  it("isn't added for what nobody is paid", () => {
    ["Depreciation", "Provision for audit", "Bad debts written off", "Opening balance"].forEach((name) => {
      const typed = expense(name);
      assert.deepEqual([typed.use, typed.add, !!typed.why], [undefined, false, true], name);
    });
    assert.equal(income("Opening cash").add, false);
  });

  it("doesn't take a recurring deposit or a deposit given for a fixed deposit", () => {
    ["Recurring deposit", "RD", "Water meter deposit", "Federation shares"].forEach((name) => assert.deepEqual(expense(name), { add: true }, name));
  });

  /** `use` and `add` of each name; with no `use` nothing but the name itself is offered. */
  const leads = (typed, use, add, names) => names.forEach((name) => assert.deepEqual([typed(name).use, typed(name).add], [use, add], name));

  it("leads to the fixed deposit wherever the name says it; with more to the name it may still be added", () => {
    leads(expense, "Fixed Deposit", true, ["SBI FD", "Bank F.D.", "New FDs", "Sinking fund FD", "Purchase of FD", "Transfer to FD", "Money transferred to FD", "FD renewal", "FD1", "FD for property tax", "Sample Bank term deposit"]);
    leads(expense, "Fixed Deposit", false, ["F. D. R.", "FD's", "Fix deposit", "Fixed diposits"]);
    leads(income, "F.D. Closed", true, ["SBI FD matured", "Maturity of F.D.", "Withdrawal of FD", "Sinking fund FD", "FD matured with interest", "FD principal & int.", "Maturity amount"]);
    leads(income, "F.D. Interest Received", true, ["Interest on FD", "SBI FD interest", "Int. on term deposit"]);
  });

  it("doesn't take a loan on the deposit, its tax, what it costs or somebody's initials for the deposit", () => {
    ["Loan against FD", "OD against FD", "TDS on FD", "T. D. S. on FD", "Stamp duty for FD", "FD charges", "Bank FD penalty", "FD register", "Salary F D Demo", "Repairs by F. D. Demo", "Painter F. D. Demo", "PAYMENT TO F. D. DEMO", "F.D. Contractors", "F & D wing painting"].forEach((name) => assert.deepEqual(expense(name), { add: true }, name));
    ["FD loan", "Donation from F. D. Demo", "rent from f.d. demo"].forEach((name) => assert.deepEqual(income(name), { add: true }, name));
  });

  it("leads to TDS Paid for the tax itself, not for what the return, the consultant or a delay costs", () => {
    leads(expense, "TDS Paid", false, ["TDS on audit fees", "T.D.S. on professional fees", "TDS on consultant fees", "TDS on security charges", "Payment of TDS", "Paid TDS", "194C TDS", "Contractor TDS", "TDS deposited in bank", "TDS paid by bank transfer", "TDS on software", "Tax deducted at source"]);
    ["TDS return", "TDS return filing charges", "TDS filing charges", "TDS consultant", "TDS software", "TDS certificates", "TDS charges", "TDS penalties", "TDS u/s 234E", "Fees for TDS return", "CA fees for TDS", "TDS late filing fee"].forEach((name) => assert.deepEqual(expense(name), { add: true }, name));
    // The tax on the fee, or the fee for the work: the name doesn't say.
    leads(expense, "TDS Paid", true, ["TDS professional fees", "Audit fees TDS", "TDS 26Q"]);
  });

  it("is moved between cash and bank only when it is the society's own money, and not what the bank takes for it", () => {
    leads(expense, "Contra", false, ["Cash deposit", "Cash deposits", "Cash withdrawal", "Cash deposite in bank", "Transfer to other bank", "Transfer to savings a/c", "Cash withdrawn for audit fees"]);
    leads(income, "Contra", false, ["Cash from bank", "Transfer from savings"]);
    // Whose money it is, the name doesn't say.
    leads(expense, "Contra", true, ["Amount deposited with the municipality", "Amount transferred to the contractor"]);
    leads(income, "Contra", true, ["Rent deposited in bank", "Cash deposit by unknown person"]);
    leads(expense, "Bank Charges", true, ["Cash deposit charges", "Cash withdrawal charges", "Money transfer charges"]);
    leads(expense, undefined, true, ["Charges for cash deposit", "Refund of earnest money deposit", "Amount deposited in court", "Amount transferred to RD"]);
    leads(income, undefined, true, ["Earnest money deposit", "Security money deposit", "Caution money deposit", "Tender money deposit", "Money deposited by tenant"]);
    leads(income, "Member Contribution A/C", true, ["Cash deposited by member", "Cash deposited in bank by members", "Maintenance deposited in bank"]);
  });
});

describe("where a new head goes", () => {
  const chart = {
    funds: { p: { name: "Painting fund" }, d: { name: "Bad and doubtful debts reserve" } },
    custom: {
      w: { name: "Watchman loan", side: "asset", group: "Deposits and advances" },
      s: { name: "Federation shares", side: "asset", group: "Investments" },
      h: { name: "Hall deposit", side: "liability" },
      g: { name: "Generator", side: "asset", fixed: true },
      m: { name: "Member dues", side: "asset" },
      c: { name: "Special capital", side: "liability", group: "Capital" },
    },
  };

  it("is the year's income or expense unless the name says otherwise", () => {
    ["Water tanker", "Loan interest", "Deposit locker charges", "Share certificate printing", "Festival exp"].forEach((name) => assert.equal(likelyPlace("expense", name, {}), "ie", name));
    ["Hall rent", "Building repair contribution", "Interest on staff loan"].forEach((name) => assert.equal(likelyPlace("income", name, {}), "ie", name));
  });

  it("is the balance sheet for loans, deposits, savings and funds", () => {
    assert.equal(likelyPlace("expense", "Sweeper loan", chart), "new:advance");
    assert.equal(likelyPlace("expense", "Water meter deposit", chart), "new:advance");
    assert.equal(likelyPlace("expense", "Recurring deposit", chart), "new:investment");
    assert.equal(likelyPlace("expense", "R.D. a/c", {}), "new:investment");
    assert.equal(likelyPlace("income", "Contractor deposit", chart), "new:owed");
    assert.equal(likelyPlace("income", "Festival fund", chart), "new:fund");
  });

  it("is one line for a loan or deposit and what comes back of it, whichever is entered first", () => {
    assert.equal(itemName("Sweeper loan recovered"), "Sweeper loan");
    assert.equal(itemName(" hall  deposit received back"), "Hall deposit");
    assert.equal(itemName("Refund of electric deposit"), "Electric deposit");
    assert.equal(itemName("R.D. closed"), "R.D.");
    assert.equal(itemName("Loan given"), "Loan given", "given and taken are two different things");
    assert.equal(itemName("Closed"), "Closed");
    const first = newHeadRecords("income", "Sweeper loan recovered", "new:advance", {}, "x");
    assert.equal(first.updates["custom/x"].name, "Sweeper loan");
    assert.match(first.note, /new head “Sweeper loan recovered”, in the balance sheet under Sweeper loan$/);
    assert.equal(likelyPlace("expense", "Sweeper loan", saved({}, first)), "custom:x");
    assert.equal(likelyPlace("expense", "Sweeper loan", { custom: { x: { name: "Sweeper loan recovered", side: "asset", group: "Deposits and advances" } } }), "custom:x");
    assert.equal(headPlaces("income", "Sweeper loan recovered", {}).find((o) => o.id === "advance").places.at(-1).label, "A new line “Sweeper loan”");
  });

  it("is the item that is there already, by its name or the beginning of it", () => {
    assert.equal(likelyPlace("expense", "watchman  loan", chart), "custom:w");
    assert.equal(likelyPlace("income", "Watchman loan recovered", chart), "custom:w");
    assert.equal(likelyPlace("expense", "Hall deposit returned", chart), "custom:h");
    assert.equal(likelyPlace("income", "Painting fund", chart), "fund:p");
  });

  it("is Investments for money put away, also out of a fund; what comes back of it is asked for", () => {
    ["SBI RD", "Bank R.D.", "Sinking fund RD", "Mutual fund", "Sinking fund investment", "Reserve fund investment", "Amount invested"].forEach((name) => assert.equal(likelyPlace("expense", name, chart), "new:investment", name));
    ["Maturity of RD", "Mutual fund redeemed", "Sinking fund investment matured", "Maturity amount"].forEach((name) => assert.equal(likelyPlace("income", name, chart), "ask", name));
    ["Rd repair", "Repair of internal rd", "Sinking fund share", "Salary R D Demo", "Painting by R. D. Demo", "Bond paper", "Cutting of matured trees"].forEach((name) => assert.equal(likelyPlace("expense", name, chart), "ie", name));
  });

  it("is the year's for a road and for somebody's initials, which only look like a deposit", () => {
    ["Compound Rd concreting", "Auto fare to M.G. Rd", "WATER TANKER STATION RD", "Paver blocks on rd", "Rd lights", "Nehru Rd board", "Link RD", "Payment to R. D. Demo", "Painter F. D. Demo", "R.D. Electricals", "R.D. Demo plumber"].forEach((name) => assert.equal(likelyPlace("expense", name, chart), "ie", name));
    ["Hoarding on Link Rd", "Donation from F. D. Demo", "HALL BOOKING R. D. DEMO"].forEach((name) => assert.equal(likelyPlace("income", name, chart), "ie", name));
    assert.equal(likelyPlace("expense", "Loan to R. D. Demo", {}), "new:advance");
    // A deposit is often named by its bank, and not always in capitals.
    ["F.D. Kotak", "Transfer to F.D. Sample Urban", "Society F.D."].forEach((name) => assert.equal(likelyPlace("expense", name, chart), "investments", name));
    ["RD Sample Urban", "hdfc rd", "RD APRIL", "transfer to rd", "sinking fund rd", "Society RD", "Society Rd instalment"].forEach((name) => assert.equal(likelyPlace("expense", name, chart), "new:investment", name));
  });

  it("is the line that the F.D. register is compared with for a fixed deposit under a name of its own", () => {
    const places = (kind, name) => headPlaces(kind, name, {}).find((o) => o.id === "investment").places.map((p) => p.place);
    ["SBI FD", "Purchase of FD", "FD renewal"].forEach((name) => assert.equal(likelyPlace("expense", name, chart), "investments", name));
    ["SBI FD matured", "Sinking fund FD", "Bank fixed deposit closed"].forEach((name) => assert.equal(likelyPlace("income", name, chart), "investments", name));
    assert.deepEqual([places("expense", "SBI FD"), places("income", "SBI FD"), places("expense", "SBI RD")], [["investments", "new:investment"], ["investments", "new:investment"], ["new:investment"]]);
    assert.match(placeNote("income", "SBI FD matured", "investments", chart), /interest .* is income: enter it separately, under “F\.D\. Interest Received”/);
    // Unless the balance sheet has a line for that deposit.
    const own = { custom: { f: { name: "F.D. with Sample Bank", side: "asset", group: "Investments" } } };
    assert.deepEqual(["Sample Bank FD matured", "Bank FD closed", "Demo Bank FD matured"].map((name) => likelyPlace("income", name, own)), ["custom:f", "custom:f", "investments"]);
    assert.deepEqual(["Interest on FD", "Int. on fixed deposit"].map((name) => likelyPlace("income", name, chart)), ["ie", "ie"]);
  });

  it("can be chosen among the items that fit: no members' dues, capital or bad debts", () => {
    const places = headPlaces("expense", "Lift bill", chart).flatMap((o) => o.places.map((p) => p.place));
    assert.deepEqual(places, ["ie", "custom:g", "new:asset", "custom:w", "depositsPaid", "otherReceivables", "new:advance", "custom:s", "new:investment", "custom:h", "depositsReceived", "fund:p"]);
    // There is no fund: nothing to spend.
    assert.deepEqual(headPlaces("expense", "Lift bill", {}).map((o) => o.id), ["ie", "asset", "advance", "investment", "owed"]);
    assert.deepEqual(headPlaces("income", "Gift", {}).map((o) => o.id), ["ie", "advance", "investment", "owed", "fund"]);
    assert.equal(optionOf(headPlaces("expense", "Lift bill", chart), "custom:h").id, "owed");
    assert.equal(optionOf(headPlaces("expense", "Lift bill", chart), "gone").id, "ie");
  });
});

describe("money that goes back or comes back", () => {
  const land = { name: "Member Contribution towards Land & Building", side: "liability" };
  const chart = {
    custom: {
      l: land,
      w: { name: "Watchman loan", side: "asset", group: "Deposits and advances" },
      h: { name: "Hall deposit", side: "liability" },
      f: { name: "Federation shares", side: "asset", group: "Investments" },
    },
  };
  const withLoan = { custom: { ...chart.custom, b: { name: "Loan from First Sample Bank", side: "liability" } } };
  const all = (kind, chart, place, names) => names.forEach((name) => assert.equal(likelyPlace(kind, name, chart), place, name));

  it("belongs to the deposits received when a deposit is given back, unless it has a line of its own", () => {
    all("expense", chart, "depositsReceived", ["Contractor deposit returned", "Refund of security deposit", "Tender deposit refund"]);
    all("expense", chart, "custom:h", ["Refund of hall deposit", "Hall security deposit returned"]);
    all("expense", { custom: { l: land } }, "depositsReceived", ["Deposit refund"]);
  });

  it("belongs to the deposits or advances paid when one comes back, never to another's loan", () => {
    all("income", chart, "depositsPaid", ["Electric deposit refund", "Deposit received back"]);
    all("income", chart, "otherReceivables", ["Contractor advance returned", "Imprest returned"]);
    all("income", chart, "custom:w", ["Watchman loan recovered", "Loan recovered", "Watchman loan instalment"]);
    // With its interest it is still the loan or deposit, too; the interest alone is income.
    all("income", chart, "custom:w", ["Watchman loan recovered with interest"]);
    all("income", chart, "depositsPaid", ["Deposit refunded with interest"]);
    all("income", chart, "ie", ["Interest on watchman loan", "Int. on deposit"]);
  });

  it("is a deposit, too, when it is called earnest, caution or security money", () => {
    all("income", {}, "new:owed", ["Earnest money deposit", "Earnest money", "EMD from contractor", "Caution money", "Security money deposit", "Int. work deposit"]);
    all("expense", chart, "depositsReceived", ["Refund of earnest money deposit", "Earnest money returned", "EMD refund"]);
  });

  it("is a loan the society took when it is one on its fixed deposit", () => {
    all("income", chart, "new:owed", ["Loan against FD", "FD loan", "Overdraft against FD"]);
    all("expense", chart, "ask", ["Loan against FD", "FD loan repaid", "OD against FD"]);
  });

  it("belongs to the tax still to come back when the bank took it from the society's interest", () => {
    all("expense", chart, "tdsReceivable", ["TDS on FD", "TDS on FD interest", "TDS deducted by the bank", "Bank deducted TDS"]);
    const offered = (name) => headPlaces("expense", name, {}).some((o) => o.places.some((p) => p.place === "tdsReceivable"));
    assert.deepEqual([offered("TDS on FD"), offered("TDS return"), offered("Lift bill")], [true, false, false]);
  });

  it("belongs to the loan's own line; interest is an expense, and is spoken of", () => {
    all("expense", withLoan, "custom:b", ["Loan EMI", "EMI", "Bank loan repayment", "Loan EMI with interest", "First Sample Bank loan instalment"]);
    all("expense", withLoan, "ie", ["Loan interest", "Interest on loan EMI", "EMI bounce charges", "Insurance instalment"]);
    assert.match(placeNote("expense", "Loan EMI", "custom:b", withLoan), /interest in it is an expense/);
    assert.match(placeNote("expense", "First Sample Bank", "custom:b", withLoan), /interest in it is an expense/, "also when the head is in the list already");
    assert.match(placeNote("expense", "Loan EMI", "ask", chart), /no line for the loan yet/);
    assert.equal(placeNote("expense", "Contractor deposit returned", "depositsReceived", chart), "");
    // Income taken off something the society owns: said, as a deposit may also be one it takes.
    assert.match(placeNote("income", "Watchman loan recovered", "custom:w", chart), /^This is taken off “Watchman loan”, which the balance sheet shows among the assets\.$/);
    const meter = { custom: { m: { name: "Water meter deposit", side: "asset", group: "Deposits and advances" } } };
    assert.match(placeNote("income", "Water meter deposit", "custom:m", meter), /has to give back, type a name of its own, such as “Deposit from contractor”\.$/);
    assert.equal(placeNote("income", "Hall deposit", "custom:h", chart), "", "a deposit it holds is what it owes");
    assert.equal(placeNote("expense", "Loan interest", "ie", withLoan), "");
  });

  it("is asked for when no line has that name, or two fit", () => {
    all("expense", chart, "ask", ["Loan EMI", "Bank loan repayment", "Deposit refund"]);
    all("expense", withLoan, "ask", ["Lift loan EMI"]);
    all("income", chart, "ask", ["Sweeper loan recovered", "Recurring deposit matured", "Bond closed"]);
    assert.throws(() => newHeadRecords("expense", "Loan EMI", "ask", chart, "x"), /Choose what “Loan EMI” is/);
    const option = (kind, name, id, c = chart) => placeWithin(headPlaces(kind, name, c).find((o) => o.id === id), kind, name, c);
    assert.equal(option("expense", "Loan EMI", "owed"), "ask:owed", "not the first line there is");
    assert.ok(isAsked("ask:owed") && !isAsked("ie") && !isAsked("custom:w"));
    assert.equal(option("expense", "Contractor deposit returned", "owed"), "depositsReceived");
    assert.equal(option("expense", "Garden things", "asset", { custom: { g: { name: "Generator", side: "asset", fixed: true } } }), "new:asset");
    assert.equal(option("income", "Gift", "fund", {}), "new:fund");
    assert.equal(option("income", "Gift", "fund", { funds: { a: { name: "Painting fund" } } }), "ask:fund");
  });

  it("leaves the balance sheet right: the deposit is gone, the members' contribution stays", () => {
    const saves = newHeadRecords("expense", "Contractor deposit returned", "depositsReceived", chart, "x");
    assert.match(saves.note, /under Deposits received$/);
    const { accounts } = books({ chart: saved(chart, saves), opening: { a: { account: "custom:l", amount: 6000 }, b: { account: "depositsReceived", amount: 700 } }, transactions: [entry("expense", "Contractor deposit returned", 700)] });
    assert.deepEqual([accounts.balances.get("depositsReceived").closing, accounts.balances.get("custom:l").closing, accounts.surplus].map(Math.abs), [0, 6000, 0]);
  });

  it("is no income when it is income tax: it goes against the tax still to come back", () => {
    all("income", chart, "tdsReceivable", ["Income Tax Refund", "TDS refund", "T.D.S. received back", "IT refund", "Refund of income-tax", "Income tax refund with interest"]);
    all("income", { custom: { t: { name: "Income tax receivable 2024-25", side: "asset" } } }, "custom:t", ["Income Tax Refund"]);
    all("income", chart, "ie", ["Interest on income tax refund", "Property tax refund", "Refund of property tax"]);
    assert.ok(headPlaces("income", "Gift", {}).some((o) => o.places.some((p) => p.place === "tdsReceivable" && /TDS deducted by the bank/.test(p.label))));
    assert.match(placeNote("income", "Income Tax Refund", "tdsReceivable", {}), /Interest paid with the refund is income/);
    const { accounts } = books({ chart: saved({}, newHeadRecords("income", "Income Tax Refund", "tdsReceivable", {}, "x")), opening: { t: { account: "tdsReceivable", amount: 900 } }, transactions: [entry("income", "Income Tax Refund", 900)] });
    assert.deepEqual([accounts.balances.get("tdsReceivable").closing, accounts.surplus], [0, 0]);
  });
});

describe("a thing bought to last", () => {
  const g = { custom: { g: { name: "Generator", side: "asset", fixed: true, rate: 15 } } };

  it("is a fixed asset, when its name says so; work on it and running it are not", () => {
    ["Water pump", "Purchase of computer", "CCTV cameras", "Office chairs"].forEach((name) => assert.equal(likelyPlace("expense", name, {}), "new:asset", name));
    ["Pump repairs", "Motor winding", "Battery replacement", "Generator diesel", "Gate painting", "Lift licence", "Water tanker"].forEach((name) =>
      assert.equal(likelyPlace("expense", name, {}), "ie", name),
    );
    assert.equal(likelyPlace("expense", "generator", g), "custom:g", "added to the one that is there");
    assert.equal(likelyPlace("income", "Water pump", {}), "ie");
  });

  it("is named by the thing itself", () => {
    assert.deepEqual(["Purchase of water pump", "Computer purchase", "Bought new chairs", "Water pump"].map(thingName), ["Water pump", "Computer", "Chairs", "Water pump"]);
    const { updates } = newHeadRecords("expense", "Purchase of computer", "new:asset", {}, "x", 5);
    assert.deepEqual(updates["custom/x"], { name: "Computer", side: "asset", fixed: true, rate: null, createdAt: 5 });
  });

  it("is in the balance sheet and the asset list, not among the expenses; the payments show it by its name", () => {
    const chart = saved({}, newHeadRecords("expense", "Purchase of computer", "new:asset", {}, "x"));
    const { accounts, statements } = books({ chart, transactions: [entry("expense", "Purchase of computer", 3100), entry("expense", "Salary", 700)] });
    assert.deepEqual(accounts.expenditure.map((l) => [l.label, l.amount]), [["Salary", 700]]);
    assert.deepEqual(assetRegister(accounts, chart, { "custom:x": 10 }).map((a) => [a.name, a.opening, a.added, a.worked, a.closing]), [["Computer", 0, 3100, 310, 3100]]);
    assert.ok(statements.rp.right.rows.some((r) => r.label === "Purchase of computer" && r.amount === 3100));
  });
});

describe("what is saved for a new head", () => {
  it("is nothing for income or an expense of the year", () => {
    assert.deepEqual(newHeadRecords("expense", "Water tanker", "ie", {}, "x"), { updates: {}, note: "" });
  });

  it("is an item, and both directions going there", () => {
    const { updates, note } = newHeadRecords("expense", " Sweeper   loan ", "new:advance", {}, "x", 5);
    assert.deepEqual(updates, {
      "custom/x": { name: "Sweeper loan", side: "asset", group: "Deposits and advances", createdAt: 5 },
      [`heads/${headKey("expense", "Sweeper loan")}`]: "custom:x",
      [`heads/${headKey("income", "Sweeper loan")}`]: "custom:x",
    });
    assert.match(note, /Sweeper loan/);
    // Names with characters the database doesn't take as keys.
    prepareUpdates(newHeadRecords("expense", "R.D. a/c [Main]", "new:investment", {}, "x").updates);
  });

  it("leaves the other direction alone when the name means something there", () => {
    const chart = { funds: { f: { name: "Building fund" } }, heads: { [headKey("expense", "Hall deposit")]: "fund:f" } };
    assert.deepEqual(Object.keys(newHeadRecords("income", "Hall deposit", "new:owed", chart, "x").updates), ["custom/x", `heads/${headKey("income", "Hall deposit")}`]);
    assert.deepEqual(Object.keys(newHeadRecords("income", "Salary", "new:owed", {}, "x").updates), ["custom/x", `heads/${headKey("income", "Salary")}`], "a usual expense stays one");
  });
});

describe("a fixed deposit under a name of its own in the books", () => {
  const add = (chart, kind, name) => saved(chart, newHeadRecords(kind, name, likelyPlace(kind, name, chart), chart, "x"));

  it("is with the other fixed deposits, no expense; what comes back is no income", () => {
    const chart = add({}, "expense", "Sample Bank FD");
    const made = books({ chart, transactions: [entry("expense", "Sample Bank FD", 100000), entry("expense", "Fixed Deposit", 20000), entry("expense", "Salary", 700)] }).accounts;
    assert.deepEqual([made.balances.get("investments").closing, made.surplus], [120000, -700]);
    const back = books({ chart: add(chart, "income", "Sample Bank FD matured"), opening: { f: { account: "investments", amount: 120000 } }, transactions: [entry("income", "Sample Bank FD matured", 100000)] }).accounts;
    assert.deepEqual([back.balances.get("investments").closing, back.surplus, back.income], [20000, 0, []]);
  });
});

describe("a loan to staff in the books", () => {
  const chart = saved({}, newHeadRecords("expense", "Sweeper loan", "new:advance", {}, "x"));

  it("is no expense, and what comes back no income: the balance sheet has what is still to come", () => {
    const { accounts, statements } = books({ chart, transactions: [entry("expense", "Sweeper loan", 3000), entry("income", "Sweeper loan", 1100, at(9, 9, 2020)), entry("expense", "Salary", 700)] });
    assert.deepEqual(accounts.expenditure.map((l) => [l.label, l.amount]), [["Salary", 700]]);
    assert.deepEqual(accounts.income, []);
    assert.deepEqual(accounts.assets.filter((l) => l.label === "Sweeper loan").map((l) => [l.amount, l.group]), [[1900, "Deposits and advances"]]);
    assert.equal(accountLedger(accounts, "custom:x").closing, 1900);
    // Receipts and payments show both, as the cash book has them.
    assert.ok(statements.rp.left.rows.some((r) => r.label === "Sweeper loan" && r.amount === 1100));
    assert.ok(statements.rp.right.rows.some((r) => r.label === "Sweeper loan" && r.amount === 3000));
  });

  it("goes on into the next year and ends when it has come back", () => {
    const { accounts } = books({ chart, opening: { o: { account: "custom:x", amount: 1900 } }, transactions: [entry("income", "Sweeper loan", 1900)] });
    assert.equal(accounts.balances.get("custom:x").closing, 0);
    assert.equal(accounts.surplus, 0);
  });
});

describe("money for a new fund in the books", () => {
  it("is added to the fund and what is spent under its name taken from it", () => {
    const chart = saved({}, newHeadRecords("income", "Painting fund", "new:fund", {}, "x"));
    const { accounts } = books({ chart, transactions: [entry("income", "Painting fund", 5000), entry("expense", "Painting fund", 1300)] });
    assert.deepEqual(accounts.funds.filter((f) => f.id === "x").map((f) => [f.name, f.added, f.used, f.closing]), [["Painting fund", 5000, 1300, 3700]]);
    assert.equal(accounts.surplus, 0);
  });
});

describe("another place for a head", () => {
  const key = headKey("expense", "Repair & Maintenance");
  const years = [
    { id: "y1", year: "2023-2024", lock: { at: 1 } },
    { id: "y2", year: "2024-2025" },
    { id: "y3", year: "2025-2026" },
    { id: "y4", year: "2026-2027" },
  ];
  const chart = { funds: { f: { name: "Repair Fund" } } };
  const change = (more) => headChange({ societyId: "s", years, yearId: "y3", kind: "expense", name: "Repair & Maintenance", value: "fund:f", chart, ...more });

  it("from a year on: open years before keep the old place, locked ones aren't touched", () => {
    assert.deepEqual(change(), { [`societies/s/accounts/heads/${key}`]: "fund:f", [`financialYears/y2/headPlaces/${key}`]: "ie" });
    const society = { ...chart, heads: { [key]: "fund:f" } };
    const y2 = { headPlaces: { [key]: "ie" } };
    assert.equal(chartOfYear(y2, society).heads[key], "ie");
    assert.equal(chartOfYear(y2, society), chartOfYear(y2, society), "the same object each time");
    assert.equal(chartOfYear({}, society), society);
    assert.equal(chartOfYear({ ...y2, lock: { at: 1 }, chartSnapshot: { ...society, defaults: 4 } }, society).heads[key], "fund:f", "a locked year keeps what it was locked with");
  });
  it("in all open years when asked", () => {
    assert.deepEqual(change({ earlierToo: true }), { [`societies/s/accounts/heads/${key}`]: "fund:f" });
    const kept = years.map((y) => (y.id === "y2" ? { ...y, headPlaces: { [key]: "ie" } } : y));
    assert.equal(change({ years: kept, earlierToo: true })[`financialYears/y2/headPlaces/${key}`], null);
  });
  it("in an earlier year: a later one that has another place keeps it, unless asked for", () => {
    const society = { ...chart, heads: { [key]: "fund:f" } };
    // y4 was sent to the fund "from FY 2026-2027 on": y2 and y3 kept theirs.
    const kept = years.map((y) => (y.id === "y2" || y.id === "y3" ? { ...y, headPlaces: { [key]: "reserveFund" } } : y));
    const again = (more) => change({ years: kept, value: "ie", chart: society, earlierToo: true, ...more });
    const place = (updates, id) => {
      const after = { ...society, heads: { ...society.heads, [key]: updates[`societies/s/accounts/heads/${key}`] } };
      const y = kept.find((x) => x.id === id);
      const path = `financialYears/${id}/headPlaces/${key}`;
      return (path in updates ? updates[path] : y.headPlaces?.[key]) ?? after.heads[key] ?? "ie";
    };
    assert.deepEqual(laterYearsApart(kept, "y3", "expense", "Repair & Maintenance", "ie", society).map((y) => y.id), ["y4"]);
    assert.deepEqual(["y2", "y3", "y4"].map((id) => place(again(), id)), ["ie", "ie", "fund:f"]);
    assert.deepEqual(["y2", "y3", "y4"].map((id) => place(again({ earlierToo: false }), id)), ["reserveFund", "ie", "fund:f"]);
    assert.deepEqual(["y2", "y3", "y4"].map((id) => place(again({ laterToo: true }), id)), ["ie", "ie", "ie"]);
    // The same place in both: the later one follows, and nothing is asked.
    assert.deepEqual(laterYearsApart(years, "y3", "expense", "Repair & Maintenance", "ie", society), []);
    assert.deepEqual(laterYearsApart(kept, "y3", "expense", "Repair & Maintenance", "fund:f", society), []);
  });
  it("changed again: an earlier year keeps what it has, a later one follows when asked", () => {
    const kept = years.map((y) => (y.id === "y2" || y.id === "y4" ? { ...y, headPlaces: { [key]: "ie" } } : y));
    const updates = change({ years: kept, laterToo: true, value: "reserve", chart: { ...chart, heads: { [key]: "fund:f" } } });
    assert.deepEqual(updates, { [`societies/s/accounts/heads/${key}`]: "reserve", [`financialYears/y4/headPlaces/${key}`]: null });
  });
  it("the paths can be saved", () => {
    assert.doesNotThrow(() => prepareUpdates(change({ name: "A.G.M. Expenses / hall" })));
  });
});

describe("figures beside the heads", () => {
  it("are those of the final accounts: payments before TDS, bills up to today", () => {
    const transactions = [
      { ...entry("expense", "Building Repair Expenses", 117600), tdsAmount: 2400 },
      entry("expense", "TDS Paid", 2400),
      entry("income", "Tower Rent", 5000),
      entry("income", "Tower Rent", 9000, at(10, 3, 2021)),
    ];
    const accounts = buildAccounts({ yearStart: at(1, 4, 2020), yearEnd: at(1, 4, 2021), now: at(1, 12, 2020), bankOpening: 0, cashOpening: 0, transactions, statements: new Map(), demands: [], chart: {} });
    const of = headFigures({ accounts, transactions, charges: new Map([["Maintenance", 900]]), chart: {} });
    assert.equal(of("expense", "Building Repair Expenses"), 120000);
    assert.equal(of("expense", "TDS Paid"), 2400);
    assert.equal(of("income", "Tower Rent"), 5000);
  });
  it("are what came in, for the heads that clear members' dues", () => {
    const transactions = [entry("income", "Member Contribution A/C", 3300), entry("income", "Deed receipts", 2100), entry("income", "Tower Rent", 700)];
    const accounts = { asOf: at(31, 3, 2021), income: [{ account: "inc:Deed receipts", amount: 1225 }, { account: "inc:Tower Rent", amount: 700 }], expenditure: [] };
    const of = headFigures({ accounts, transactions, charges: new Map(), chart: {}, duesHeads: ["Member Contribution A/C", "Deed receipts"] });
    assert.deepEqual(["Member Contribution A/C", "Deed receipts", "Tower Rent"].map((name) => of("income", name)), [3300, 2100, 700]);
  });
});

describe("the places of heads when a year is unlocked", () => {
  const funds = { f: { name: "Sinking Fund", kind: "sinking" } };
  const custom = { v: { name: "Vending machine deposit", side: "liability" } };
  const [repairs, deposit, entrance, late] = [headKey("expense", "Repair & Maintenance"), headKey("income", "Vending machine deposit"), headKey("income", "Entrance Fee"), headKey("demand", "Late fee")];
  const today = { funds, custom, heads: { [repairs]: "fund:f", [deposit]: "custom:v" } };
  const locked = (heads, more = {}) => ({ chartSnapshot: { funds, custom, heads, defaults: 4, ...more } });

  it("stay as they were locked, whatever they are in the society by now", () => {
    assert.deepEqual(placesAsLocked(locked({ [deposit]: "custom:v" }), today), { [repairs]: "ie" });
    assert.deepEqual(placesAsLocked(locked({ [repairs]: "fund:f", [deposit]: "ie", [late]: "fund:f" }), today), { [deposit]: "ie", [late]: "fund:f" });
    const year = { ...locked({ [deposit]: "custom:v" }), id: "y", year: "2020-2021" };
    const open = { ...year, chartSnapshot: null, headPlaces: placesAsLocked(year, today) };
    assert.equal(chartOfYear(open, today).heads[repairs], "ie", "the books of the unlocked year");
  });
  it("need nothing kept when nothing moved, or when the year's own record says it already", () => {
    assert.deepEqual(placesAsLocked(locked(today.heads), today), {});
    assert.deepEqual(placesAsLocked({ ...locked({ [deposit]: "custom:v" }), headPlaces: { [repairs]: "ie" } }, today), {});
    assert.deepEqual(placesAsLocked({}, today), {});
    assert.deepEqual(placesAsLocked(locked({}), null), {});
  });
  it("can't be a fund that is gone, and today's usual places are left to today", () => {
    assert.deepEqual(placesAsLocked(locked({ [late]: "fund:old" }), today)[late], undefined);
    assert.deepEqual(placesAsLocked(locked({ ...today.heads }, { defaults: undefined }), today), {}, "Entrance Fee was income in years locked long ago: the page of the accounts says so");
    assert.deepEqual(placesAsLocked(locked({ ...today.heads }, { defaults: undefined }), { ...today, heads: { ...today.heads, [entrance]: "fund:f" } }), { [entrance]: "ie" });
  });
});

describe("what an everyday name leads to", () => {
  const guess = (name) => likelyPlace("expense", name, {});
  it("is a thing bought to last only when the name ends with the thing", () => {
    for (const name of ["Water pump", "Purchase of water pump", "New computer & printer", "5 chairs", "Battery for generator", "CCTV cameras (4 nos.)", "CCTV system", "Submersible pump 2 HP", "Office table", "Generator set", "Solar water heater"])
      assert.equal(guess(name), "new:asset", name);
    for (const name of ["Office stationery", "Stationery of the office", "Office tea", "Office boy", "Lift man", "Gate keeper", "Printer ink", "Motor oil", "Pump spares", "Table cloth", "Accounting software", "Pump repair", "Lift AMC", "Painting of gate"])
      assert.equal(guess(name), "ie", name);
  });
  it("offers the usual head for another name of the same thing, and lets a new one be added", () => {
    const usual = {
      "Advance Return": ["refund", "Refund to member", "refund of excess maintenance", "member refund", "Money returned to member"],
      "A.G.M. Expenses": ["AGM", "agm expenses", "Annual general meeting"],
      "Repair & Maintenance": ["plumber", "Electrician", "repairs"],
      "Security Guard Salary": ["watchman", "salary of watchman", "Security guard"],
      "Lift Maintenance": ["Lift AMC", "lift repair"],
      "Bank Charges": ["cheque return charges", "Bank commission", "SMS charges"],
      "Property Tax": ["Municipal taxes", "house tax"],
      "N.A.Tax": ["NA tax", "N.A. assessment"],
      Insurance: ["Insurance premium"],
      Subscription: ["Federation fees"],
      Conveyance: ["petrol", "Auto fare"],
    };
    for (const [head, names] of Object.entries(usual)) for (const name of names) assert.deepEqual([typedHead("expense", name).use, typedHead("expense", name).add], [head, true], name);
    for (const [head, names] of Object.entries({ "Entrance Fee": ["Entrance fees", "Admission fee", "entry fees"], "Transfer Fee": ["Transfer fees", "transfer charges"] })) {
      for (const name of names) assert.deepEqual([typedHead("income", name).use, typedHead("income", name).add], [head, true], name);
    }
    for (const name of ["Refund of deposit", "Return of shed deposit", "Refund of tender money", "Agmark", "Autopsy", "Lift lobby tiles", "Masonry tools"]) assert.equal(typedHead("expense", name).use, undefined, name);
  });
});
