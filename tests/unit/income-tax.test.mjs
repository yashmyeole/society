// The working for the society's income-tax return (incomeTax.ts): members'
// money apart from interest and other income, the interest of every deposit
// and account, and the tax. All made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { accountInfo, headKey } from "../../src/lib/accounts.ts";
import { closingUpdates } from "../../src/lib/fdClosing.ts";
import { renewalUpdates } from "../../src/lib/fdRenewal.ts";
import { incomeTaxPapers, incomeTaxTables, incomeTaxWorking, proposedPlace, returnDue, taxGaps, taxLaw, taxOn, vendorTax } from "../../src/lib/incomeTax.ts";
import { papersXml } from "../../src/lib/paper.ts";
import { normaliseSociety } from "../../src/lib/society.ts";
import { accountsOfYear, statementsOfYear } from "../../src/lib/yearBooks.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const society = normaliseSociety({ name: "Sample Society", pan: "AAAAA0000A", bankName: "First Sample Bank", bankAccountNumber: "0001", ifsc: "SAMP0000001" });
const members = [
  { id: "a", name: "Asha Demo", wing: "A", flatNumber: "1" },
  { id: "b", name: "Bharat Demo", wing: "A", flatNumber: "2" },
];
const COOP = { id: "main", name: "Sample Co-op. Bank", number: "11" };
const OTHER = { id: "b2", name: "First Sample Bank", number: "22" };
let n = 0;
const received = (incomeType, amount, more = {}) => ({ id: `t${++n}`, date: at(10, 6, 2025), transactionType: "income", type: "credit", incomeType, memberName: incomeType, amount, paymentMethod: "bank", bankId: "b2", ...more });
const paid = (expenseType, amount, more = {}) => ({ id: `t${++n}`, date: at(10, 6, 2025), transactionType: "expense", type: "debit", expenseType, amount, paymentMethod: "bank", ...more });
const adjust = (debit, credit, amount, more = {}) => ({ date: at(31, 3, 2026), narration: "", preset: "free", lines: [{ account: debit, debit: amount, credit: 0 }, { account: credit, debit: 0, credit: amount }], ...more });
const deposit = (id, bank, more = {}) => ({ id, bank, number: `FD-77${id}`, principal: 100000, rate: 7, startDate: at(1, 10, 2024), maturityDate: at(1, 10, 2027), payout: "payout", status: "active", ...more });
const grown = deposit("2", "Sample Co-op. Bank", { payout: "cumulative" });

/** A year's books and what the sheet makes of them. */
function sheet({ label = "2025-2026", entries = [], journals = {}, opening = {}, demands, chart = {}, deposits = [], bankAccounts = [COOP, OTHER], now = at(1, 7, 2026), ...more } = {}) {
  const from = Number(label.slice(0, 4));
  const year = { id: "y", year: label, journals, openingBalances: opening, demands };
  const accounts = accountsOfYear(year, entries, statementsOfYear(year, members, entries), chart, now);
  const input = {
    society, year: label, range: { start: at(1, 4, from), end: at(1, 4, from + 1) }, accounts, transactions: entries, members, opening, journals, chart, deposits, bankAccounts, later: [], now, ...more,
  };
  const w = incomeTaxWorking(input);
  return {
    input, accounts, w,
    papers: incomeTaxPapers(input, w),
    at: (place) => w.lines.filter((l) => l.place === place).map((l) => [l.label, l.amount]),
    row: (number) => w.rows.find((r) => r.number === number),
  };
}
const tables = (paper) => paper.lines.filter((l) => l.kind === "table").map((l) => l.table);
const taxTable = (s) => tables(s.papers[0])[1];
const facts = (s) => s.papers[0].lines.find((l) => l.kind === "facts").rows;
const line = (table, start) => [...table.rows, ...(table.footer || [])].find((r) => r[0].startsWith(start))?.slice(1);
const agrees = (s) => assert.equal(Math.round(s.w.lines.reduce((sum, l) => sum + l.amount, 0) * 100) / 100, s.accounts.totalIncome);

describe("where an income belongs", () => {
  it("is proposed from the name of its head", () => {
    const places = {
      members: ["Previous Year Member Dues", "Interest on arrears", "Maintenance", "Non-occupancy charges", "Late fee"],
      bank: ["Bank Interest", "F.D. Interest Received", "F.D.R. Interest", "Savings interest"],
      coop: ["Dividend"],
      outsiders: ["Tower Rent", "Scrap Sale", "Hoarding charges", "Hall hire", "Interest on income-tax refund", "Interest on electricity deposit", "MSEB deposit interest"],
      open: ["Other Income", "Liabilities written back", "Donation", "Parking", "Interest on staff loan"],
    };
    for (const [place, heads] of Object.entries(places)) for (const head of heads) assert.equal(proposedPlace(head), place, head);
  });

  it("sorts the whole income side, and the total is that of the accounts", () => {
    const s = sheet({
      demands: { h1: { name: "Maintenance", frequency: "monthly", mode: "same", amount: 500, order: 0 } },
      entries: [
        received("Bank Interest", 600.5, { bankId: "main" }),
        received("Bank Interest", 400),
        received("Dividend", 90),
        received("Tower Rent", 18000),
        received("Other Income", 200, { memberId: "a", memberName: "Asha Demo" }),
        received("Other Income", 50, { memberName: "bharat demo" }),
        received("Other Income", 300, { memberName: "Demo Traders" }),
      ],
    });
    agrees(s);
    assert.deepEqual(s.at("members"), [["Maintenance", 12000], ["Other Income, from members", 250]]);
    assert.deepEqual(s.at("coop"), [["Bank Interest", 600.5], ["Dividend", 90]]);
    assert.deepEqual(s.at("banks"), [["Bank Interest", 400]]);
    assert.deepEqual(s.at("outsiders"), [["Tower Rent", 18000]]);
    assert.deepEqual(s.at("open"), [["Other Income, from others", 300]]);
    const [income] = tables(s.papers[0]);
    assert.deepEqual(income.footer[0], ["Total income as per Income & Expenditure A/c", "", null, 31640.5]);
    assert.equal(income.rows.reduce((sum, r) => sum + (r[3] || 0), 0), 31640.5);
    assert.ok(taxTable(s).notes.some((t) => /Not counted: ₹300.00 still to be decided\./.test(t)));
  });

  it("can be moved, what members paid under a head apart from the rest", () => {
    const entries = [received("Other Income", 200, { memberId: "a" }), received("Other Income", 300), received("Bank Interest", 70)];
    const key = headKey("income", "Other Income");
    const s = sheet({ entries, choices: { heads: { [key]: "outsiders", [headKey("income", "Bank Interest")]: "open" } } });
    assert.deepEqual(s.at("outsiders"), [["Other Income, from others", 300]]);
    assert.deepEqual(s.at("members"), [["Other Income, from members", 200]]);
    assert.deepEqual(s.at("open"), [["Bank Interest", 70]]);
    assert.deepEqual(s.w.heads.map((h) => [h.key, h.choice]), [
      [headKey("income", "Bank Interest"), "open"],
      [`${key}~members`, "members"],
      [key, "outsiders"],
    ]);
    assert.ok(s.w.heads[0].options.includes("bank") && !s.w.heads[1].options.includes("bank"));
  });

  it("is asked for money of outsiders that went into a fund, not for what members put there", () => {
    const chart = { funds: { c: { name: "Corpus Fund" } }, heads: { [headKey("income", "Corpus Fund")]: "fund:c" } };
    const entries = [received("Donation", 70000, { memberName: "Demo Works" }), received("Corpus Fund", 9000, { memberName: "Demo Traders" }), received("Donation", 600, { memberId: "a" }), received("Bank Interest", 3000)];
    const s = sheet({ entries, chart });
    agrees(s);
    assert.deepEqual(s.w.heads.map((h) => [h.label, h.amount, h.choice]), [["Bank Interest", 3000, "bank"], ["Corpus Fund (put into a fund)", 9000, "open"], ["Donation (put into a fund)", 70000, "open"]]);
    assert.ok(taxTable(s).notes.some((t) => t === "Not counted: ₹79,000.00 still to be decided (put into a fund)."));
    assert.ok(taxGaps(s.input, s.w, true).some((g) => g.text === "₹79,000.00 is still to be decided."));
    const chosen = sheet({ entries, chart, choices: { heads: { [headKey("income", "Donation")]: "outsiders", [headKey("income", "Corpus Fund")]: "members" } } });
    assert.deepEqual(line(taxTable(chosen), "Add: such income put straight into a fund"), [70000]);
    assert.deepEqual(line(taxTable(chosen), "Income to be taxed"), [73000]);
    assert.ok(!taxTable(chosen).notes.some((t) => /Not counted/.test(t)));
    const alone = sheet({ entries: entries.slice(0, 1) });
    assert.match(alone.papers[0].lines.at(-1).text, /Not counted: ₹70,000\.00 still to be decided \(put into a fund\)\./);
  });

  it("goes by the kind of bank, which can be chosen for all its branches", () => {
    const entries = [received("Bank Interest", 400)];
    assert.deepEqual(sheet({ entries }).at("banks"), [["Bank Interest", 400]]);
    const s = sheet({ entries, deposits: [deposit("1", "The First Sample Bank Ltd., Main Road")], choices: { banks: { "first sample bank": "coop" } } });
    assert.deepEqual(s.at("coop"), [["Bank Interest", 400]]);
    assert.deepEqual(s.w.banks.map((b) => [b.key, b.coop]), [["sample coop bank", true], ["first sample bank", true]]);
  });

  it("stays open while the bank has no name, and asks for it", () => {
    const s = sheet({ entries: [received("Bank Interest", 70, { bankId: null })], bankAccounts: [{ id: "main", name: "Bank", number: "" }], society: { ...society, bankName: "" } });
    assert.deepEqual(s.at("open"), [["Bank Interest", 70]]);
    assert.ok(taxGaps(s.input, s.w, true).some((g) => g.page === "details" && /name of the bank/.test(g.text)));
    const named = sheet({ entries: [received("Bank Interest", 70, { bankId: null })], bankAccounts: [{ id: "main", name: "Bank", number: "" }] });
    assert.deepEqual(named.at("banks"), [["Bank Interest", 70]]);
    assert.deepEqual(named.w.rows.map((r) => [r.bank.name, r.number, r.received]), [["First Sample Bank", "0001", 70]]);
  });

  it("goes by the bank a locked year's only account was with; the refund goes to today's", () => {
    const chart = { audited: { outside: { bank: { bankName: "Sample Co-op. Bank", bankAccountNumber: "0007" } } } };
    const s = sheet({ chart, entries: [received("Bank Interest", 70, { bankId: null })], bankAccounts: [{ id: "main", name: "Bank", number: "" }] });
    assert.deepEqual(s.w.rows.map((r) => [r.bank.name, r.number, r.received]), [["Sample Co-op. Bank", "0007", 70]]);
    assert.deepEqual(s.at("coop"), [["Bank Interest", 70]]);
    assert.equal(facts(s).find(([what]) => what === "Bank account for a refund")[1], "First Sample Bank, 0001, IFSC SAMP0000001");
  });
});

describe("the interest of a deposit", () => {
  const chart = { funds: { sf: { name: "Sinking Fund" } } };

  it("paid out: what came in, before the tax the bank deducted", () => {
    const s = sheet({
      deposits: [deposit("1", "First Sample Bank")],
      entries: [received("F.D. Interest Received", 6300, { reason: "Interest on F.D. FD-771 up to 30/09/2025" })],
      journals: { j: adjust("tdsReceivable", "inc:F.D. Interest Received", 700, { preset: "tds-bank", narration: "TDS deducted by the bank on F.D. Interest Received" }) },
    });
    const { received: got, interest, tds } = s.row("FD-771");
    assert.deepEqual([got, interest, tds], [7000, 7000, 700]);
    assert.deepEqual(s.at("banks"), [["F.D. Interest Received", 7000]]);
    assert.deepEqual(line(taxTable(s), "Less: tax deducted"), [700]);
    assert.match(tables(s.papers[1])[0].notes[1], /agrees with the accounts: ₹7,000.00/);
  });

  it("left in the deposit: built up in the year, whether the accounts have it or not", () => {
    const missing = sheet({ deposits: [grown], entries: [received("Tower Rent", 100)] });
    const row = missing.row("FD-772");
    assert.ok(row.atStart > 3400 && row.atStart < 3600, row.atStart);
    assert.equal(row.interest, Math.round((row.atEnd - row.atStart) * 100) / 100);
    assert.deepEqual(missing.at("coop"), []);
    assert.match(tables(missing.papers[1])[0].notes[1], /₹0.00 in the Income & Expenditure A\/c: ₹[\d,.]+ less/);
    assert.ok(taxGaps(missing.input, missing.w, true).some((g) => g.page === "funds" && /built up on deposits/.test(g.text)));

    const journals = { j: adjust("investments", "inc:F.D. Interest Received", row.interest, { preset: "fd-interest", narration: "Interest built up on cumulative fixed deposits" }) };
    const booked = sheet({ deposits: [grown], journals });
    assert.deepEqual(booked.row("FD-772").interest, row.interest);
    assert.deepEqual(booked.at("coop"), [["F.D. Interest Received", row.interest]]);
    assert.ok(!taxGaps(booked.input, booked.w, true).some((g) => g.page === "funds"));
    agrees(booked);
  });

  it("added in one adjustment is shared out to the banks, a fund's part included", () => {
    const deposits = [grown, deposit("3", "First Sample Bank", { payout: "cumulative" }), deposit("4", "First Sample Bank", { payout: "cumulative", fundId: "sf" })];
    const each = sheet({ deposits, chart }).row("FD-772").interest;
    const journals = {
      j: {
        ...adjust("investments", "inc:F.D. Interest Received", each * 2, { preset: "fd-interest", narration: "Interest built up" }),
        lines: [{ account: "investments", debit: each * 3, credit: 0 }, { account: "inc:F.D. Interest Received", debit: 0, credit: each * 2 }, { account: "fund:sf", debit: 0, credit: each }],
      },
    };
    const s = sheet({ deposits, chart, journals });
    assert.deepEqual(s.at("coop"), [["F.D. Interest Received", each]]);
    assert.deepEqual(s.at("banks"), [["F.D. Interest Received", each]]);
    assert.equal(s.w.inFunds.banks, each);
    assert.deepEqual(line(taxTable(s), "Add: such income put straight into a fund"), [each, each]);
    assert.match(tables(s.papers[1])[0].notes[1], /agrees with the accounts/);
    agrees(s);
  });

  it("of a deposit that ended is what this year earned, however the earlier years counted it", () => {
    const context = { societyId: "s", yearId: "y", userId: "u", chart: {}, newKey: () => `k${++n}`, byEmail: "", now: 1 };
    const ended = { ...grown, status: "closed", closedOn: at(1, 10, 2025) };
    const money = { paymentMethod: "bank", bankId: "main", paymentRef: null };
    const books = (counted, updates) => {
      const of = (path) => Object.entries(updates).filter(([k]) => k.startsWith(path)).map(([k, v]) => ({ id: k.split("/").pop(), ...v }));
      return {
        entries: of("transactions/"),
        journals: Object.fromEntries(of("financialYears/y/journals/").map((j) => [j.id, j])),
        opening: { i: { account: "investments", amount: 100000 + counted } },
      };
    };
    for (const counted of [0, 3500]) {
      const { updates } = closingUpdates({ fd: grown, date: ended.closedOn, received: 106500, counted, tds: 500, entered: false, money }, context);
      const s = sheet({ deposits: [ended], ...books(counted, updates) });
      const row = s.row("FD-772");
      assert.equal(row.received, 7000);
      assert.equal(row.atEnd, 0);
      assert.equal(row.tds, 500);
      assert.equal(row.interest, Math.round((7000 - row.atStart) * 100) / 100);
      if (counted) assert.equal(row.interest, 3500);
      agrees(s);
    }
    // Renewed with its interest: the new deposit under the same number begins with nothing built up.
    const { updates } = renewalUpdates({ fd: grown, date: ended.closedOn, interest: 3500, amount: 107000, number: grown.number, rate: 7, maturityDate: at(1, 10, 2026) }, { ...context, chart: {} });
    const s = sheet({ deposits: [ended, { ...grown, id: "9", principal: 107000, startDate: ended.closedOn }], ...books(3500, updates) });
    assert.deepEqual(s.w.rows.filter((r) => r.number === "FD-772").map((r) => [r.received, r.atStart, r.atEnd > 0]), [[7000, 3500, false], [0, 0, true]]);
  });

  it("goes by what the accounts accrued when they name the deposit", () => {
    const head = "inc:F.D. Interest Received";
    const s = sheet({
      deposits: [deposit("1", "First Sample Bank"), deposit("12", "First Sample Bank", { number: "12" })],
      opening: { o: { account: "accruedIncome", amount: 1500, head, note: "Interest on FD no. 12 for the quarter" } },
      entries: [received("F.D. Interest Received", 7000, { reason: "F.D. First Sample Bank 12" })],
      journals: { j: adjust("accruedIncome", head, 1600, { preset: "accrued", reverseNextYear: true, narration: "Interest on FD no. 12 up to 31/03/2026, not yet credited" }) },
    });
    const row = s.row("12");
    assert.deepEqual([row.received, row.atStart, row.atEnd, row.interest], [7000, 1500, 1600, 7100]);
    assert.deepEqual(s.at("banks"), [["F.D. Interest Received", 7100]]);
    agrees(s);
  });

  it("accrued in one sum for all growing deposits is shared out to them, not counted twice", () => {
    const head = "inc:F.D. Interest Received";
    const deposits = [grown, deposit("3", "First Sample Bank", { payout: "cumulative", principal: 300000 })];
    const s = sheet({
      deposits,
      opening: { i: { account: "investments", amount: 400000 }, o: { account: "accruedIncome", amount: 14000, head } },
      journals: { j: adjust("accruedIncome", head, 43000, { preset: "accrued", reverseNextYear: true, narration: "F.D. Interest Received accrued, not yet received" }) },
    });
    assert.deepEqual(s.w.rows.filter((r) => r.interest).map((r) => [r.number, r.atStart, r.atEnd, r.interest]), [["FD-772", 3500, 10750, 7250], ["FD-773", 10500, 32250, 21750]]);
    assert.deepEqual([s.at("coop"), s.at("banks")], [[["F.D. Interest Received", 7250]], [["F.D. Interest Received", 21750]]]);
    assert.match(tables(s.papers[1])[0].notes[1], /agrees with the accounts: ₹29,000.00/);
  });

  it("added with its tax in one adjustment shows the tax, and isn't received", () => {
    const interest = sheet({ deposits: [grown] }).row("FD-772").interest;
    const lines = [{ account: "investments", debit: interest - 700, credit: 0 }, { account: "tdsReceivable", debit: 700, credit: 0 }, { account: "inc:F.D. Interest Received", debit: 0, credit: interest }];
    const s = sheet({ deposits: [grown], journals: { j: { date: at(31, 3, 2026), narration: "Interest as per certificate", preset: "free", lines } } });
    const row = s.row("FD-772");
    assert.deepEqual([row.received, row.interest, row.tds], [0, interest, 700]);
    assert.match(tables(s.papers[1])[0].notes[1], /agrees with the accounts/);
  });

  it("is the bank's own figure where the accounts have one, else what the rate gives", () => {
    const head = "inc:F.D. Interest Received";
    const agrees = (s) => /agrees with the accounts/.test(tables(s.papers[1])[0].notes[1]);
    const figures = (s) => { const r = s.row("FD-772"); return [r.received, r.atStart, r.atEnd, r.interest, r.tds]; };
    const [, start, , byRate] = figures(sheet({ deposits: [grown] }));
    const added = sheet({
      deposits: [grown],
      journals: {
        i: adjust("investments", head, 7400, { preset: "fd-interest", narration: "Interest added to F.D. Sample Co-op. Bank FD-772" }),
        t: adjust("tdsReceivable", "investments", 740, { preset: "tds-bank", narration: "TDS deducted by the bank on the interest of F.D. Sample Co-op. Bank FD-772" }),
      },
    });
    assert.deepEqual([figures(added), agrees(added)], [[0, start, Math.round((start + 7400) * 100) / 100, 7400, 740], true]);
    const accrued = sheet({ deposits: [grown], journals: { j: adjust("accruedIncome", head, 7000, { preset: "accrued", reverseNextYear: true, narration: "Interest on F.D. FD-772 not yet received" }) } });
    assert.deepEqual([figures(accrued), agrees(accrued)], [[0, 0, 7000, 7000, 0], true]);
    // The balance sheet of the first day holds the deposit at 1,03,900.
    const counted = sheet({ deposits: [grown], opening: { i: { account: "investments", amount: 103900 } } });
    assert.deepEqual(figures(counted), [0, 3900, 3900 + byRate, byRate, 0]);
  });

  it("goes to the deposit that was chosen for it, whatever the text says", () => {
    const deposits = [deposit("1", "First Sample Bank"), deposit("3", "First Sample Bank")];
    const s = sheet({
      deposits,
      entries: [received("F.D. Interest Received", 1700, { interestOfFdId: "3" })],
      journals: { j: adjust("tdsReceivable", "inc:F.D. Interest Received", 300, { preset: "tds-bank", narration: "Tax on interest", fdId: "3" }) },
    });
    assert.deepEqual([s.row("FD-773").received, s.row("FD-773").tds, s.row("FD-771").interest], [2000, 300, 0]);
  });

  it("without a number goes to the only deposit it can be, or to a line of its own", () => {
    const entry = () => [received("F.D. Interest Received", 80, { reason: "FD interest", bankId: "main" })];
    assert.equal(sheet({ entries: entry(), deposits: [deposit("1", "First Sample Bank")] }).row("FD-771").received, 80);
    const two = sheet({ entries: entry(), deposits: [deposit("1", "First Sample Bank"), deposit("5", "First Sample Bank")] });
    assert.deepEqual(two.at("banks"), [["F.D. Interest Received", 80]]);
    assert.equal(two.row("").received, 80);
    // Deposits with two kinds of banks and none named: nobody can tell.
    const unclear = sheet({ entries: [received("F.D. Interest Received", 80, { paymentMethod: "cash", bankId: null })], deposits: [deposit("1", "First Sample Bank"), deposit("5", "Demo Urban Co-operative Bank")] });
    assert.deepEqual(unclear.at("open"), [["F.D. Interest Received", 80]]);
    assert.ok(taxGaps(unclear.input, unclear.w, true).some((g) => g.page === "transactions"));
    assert.deepEqual(sheet({ ...unclear.input, entries: unclear.input.transactions, choices: { banks: { "not named": "other" } } }).at("banks"), [["F.D. Interest Received", 80]]);
  });

  it("belongs to its fund, and is taxed all the same", () => {
    const s = sheet({
      chart: { ...chart, heads: { [headKey("income", "F.D. Interest Received")]: "fund:sf", [headKey("income", "Tower Rent")]: "fund:sf" } },
      deposits: [deposit("1", "First Sample Bank")],
      entries: [received("F.D. Interest Received", 900), received("Tower Rent", 40)],
    });
    assert.equal(accountInfo("fund:sf", s.input.chart).type, "fund");
    assert.equal(s.w.totalIncome, 0);
    assert.deepEqual([s.w.inFunds.banks, s.w.inFunds.outsiders], [900, 40]);
    assert.equal(s.row("FD-771").received, 900);
    assert.deepEqual(line(taxTable(s), "Income to be taxed"), [940]);
  });
});

describe("the tax", () => {
  it("is 10, 20 and 30 % with 4 % cess, from the first rupee", () => {
    const total = (income) => { const t = taxOn(income, 2025); return t.tax + t.cess; };
    assert.deepEqual([0, 10000, 20000, 40000, 100000].map(total), [0, 1040, 3120, 9360, 28080]);
    assert.equal(taxOn(40000, 2023), null);
    assert.equal(taxOn(10000001, 2025), null);
  });

  it("stands with the co-operative deduction and without it", () => {
    const tds = { j: adjust("tdsReceivable", "inc:Bank Interest", 6000, { preset: "tds-bank", narration: "TDS deducted by First Sample Bank" }) };
    const s = sheet({ entries: [received("Bank Interest", 60000, { bankId: "main" }), received("Bank Interest", 34000)], journals: tds });
    const table = taxTable(s);
    assert.deepEqual(line(table, "Less: co-operative deduction"), [60000, "–"]);
    assert.match(table.rows.find((r) => r[0].startsWith("Less: co-operative deduction"))[0], /section 80P\), if the return is on time/);
    assert.deepEqual(line(table, "Income to be taxed"), [40000, 100000]);
    assert.deepEqual(line(table, "Tax: 10%"), [9000, 27000]);
    assert.deepEqual(line(table, "Add: cess"), [360, 1080]);
    assert.deepEqual(line(table, "To pay"), [3360, 22080]);
    assert.equal(s.row("22").tds, 6000);
    assert.ok(table.notes[0].startsWith("A co-operative society has no tax-free amount."));
    const plain = taxTable(sheet({ entries: [received("Bank Interest", 34000)] }));
    assert.equal(plain.columns.length, 2);
    assert.equal(line(plain, "Less: co-operative deduction"), undefined);
  });

  it("deducted by the tenant of the terrace counts, but isn't on interest", () => {
    const s = sheet({ entries: [received("Tower Rent", 9000)], journals: { j: adjust("tdsReceivable", "inc:Tower Rent", 1000, { preset: "tds-bank" }) } });
    assert.deepEqual(s.w.tds, { banks: 0, others: 1000, earlier: 0 });
    assert.deepEqual(line(taxTable(s), "To pay"), [40]);
    assert.ok(s.w.rows.every((r) => !r.tds));
  });

  it("of earlier years is still to come back only as far as no refund came in", () => {
    const chart = { heads: { [headKey("income", "Income Tax Refund")]: "tdsReceivable" } };
    const opening = { t: { account: "tdsReceivable", amount: 5000 } };
    const of = (amount, more = {}) => sheet({ chart, opening, entries: [received("Tower Rent", 9000), ...(amount ? [received("Income Tax Refund", amount)] : [])], ...more });
    const notes = (s) => tables(s.papers[1])[0].notes.join(" ");
    assert.equal(of(0).w.tds.earlier, 5000);
    assert.equal(of(3000).w.tds.earlier, 2000);
    assert.match(notes(of(3000)), /still to come back: ₹2,000\.00/);
    assert.doesNotMatch(notes(of(5000)), /still to come back/);
    assert.deepEqual(of(5000).at("open"), [], "it is no income");
    // Tax given up is not to come any more; tax of this year corrected is another thing.
    assert.equal(of(0, { journals: { j: adjust("exp:Income tax", "tdsReceivable", 5000) } }).w.tds.earlier, 0);
    const corrected = of(0, { journals: { j: adjust("tdsReceivable", "inc:Tower Rent", 1000), k: adjust("inc:Tower Rent", "tdsReceivable", 400) } });
    assert.deepEqual(corrected.w.tds, { banks: 0, others: 600, earlier: 5000 });
  });

  it("is left blank in a year whose rates aren't here", () => {
    const table = taxTable(sheet({ label: "2023-2024", entries: [received("Bank Interest", 500, { date: at(1, 6, 2023) })] }));
    assert.deepEqual(line(table, "Income to be taxed"), [500]);
    assert.deepEqual([line(table, "Tax"), line(table, "Add: cess"), line(table, "To pay")], [[null], [null], [null]]);
  });

  it("isn't worked out when only members paid", () => {
    const s = sheet({ entries: [received("Other Income", 200, { memberId: "a" })] });
    assert.equal(tables(s.papers[0]).length, 1);
    assert.match(s.papers[0].lines.at(-1).text, /no income to be taxed from outside the members\. Ask/);
    const undecided = sheet({ entries: [received("Other Income", 200)], deposits: [grown] });
    assert.match(undecided.papers[0].lines.at(-1).text, /Not counted: ₹200.00 still to be decided and ₹[\d,.]+ of interest in part 3/);
  });
});

describe("the law of the year", () => {
  it("changes on 1 April 2026, and the due date is 31 October unless it was moved", () => {
    assert.deepEqual([taxLaw(2025).act, taxLaw(2025).year(2025), taxLaw(2025).certificate], ["Income-tax Act, 1961", "assessment year 2026-27", "Form 16A"]);
    assert.deepEqual([taxLaw(2026).act, taxLaw(2026).year(2026), taxLaw(2026).certificate], ["Income-tax Act, 2025", "tax year 2026-27", "Form 131"]);
    assert.deepEqual([2023, 2024, 2025, 2026].map(returnDue), [at(15, 11, 2024), at(10, 12, 2025), at(21, 11, 2026), at(31, 10, 2027)]);
    assert.deepEqual([2020, 2021, 2022].map(returnDue), [at(15, 3, 2022), at(7, 11, 2022), at(31, 10, 2023)]);
    assert.equal(returnDue(2018), null);
    const old = JSON.stringify(sheet({ label: "2018-2019", now: at(25, 12, 2026), entries: [received("Bank Interest", 500, { date: at(1, 6, 2018), bankId: "main" })] }).papers);
    assert.ok(old.includes("Over. The accountant knows whether the return was filed."));
  });
  it("is named on the sheet of a running year too, up to today", () => {
    const [first] = sheet({ label: "2026-2027", now: at(25, 12, 2026), entries: [received("Bank Interest", 500, { date: at(1, 6, 2026), bankId: "main" })] }).papers;
    assert.equal(first.subtitle, "FY 2026-2027 (tax year 2026-27), up to 25/12/2026");
    assert.match(JSON.stringify(first.lines), /section 263.*section 149.*section 122/);
  });
});

describe("tax deducted from vendors", () => {
  it("goes first to what last year left, and March is paid in April", () => {
    const entries = [
      paid("TDS Paid", 900, { date: at(20, 4, 2025) }),
      paid("Repair & Maintenance", 49000, { date: at(5, 5, 2025), tdsAmount: 1000 }),
      paid("TDS Paid", 1000, { date: at(6, 6, 2025) }),
      paid("Repair & Maintenance", 19600, { date: at(5, 3, 2026), tdsAmount: 400 }),
    ];
    const later = [paid("TDS Paid", 400, { date: at(28, 4, 2026) }), paid("Repair & Maintenance", 980, { date: at(5, 5, 2026), tdsAmount: 20 })];
    const s = sheet({ entries, later, opening: { t: { account: "tdsPayable", amount: 900 } }, society: { ...society, tan: "SMPL00000A" } });
    assert.deepEqual(vendorTax(s.input).map((m) => [m.deducted, m.paid, m.paidOn]), [[1000, 1000, at(6, 6, 2025)], [400, 400, at(28, 4, 2026)]]);
    assert.deepEqual(facts(s).slice(2, 3).concat(facts(s).slice(4)), [["PAN and TAN of the society", "AAAAA0000A, SMPL00000A"], ["Tax deducted from vendors", "₹1,400.00, paid on 06/06/2025, 28/04/2026"]]);
    assert.equal(facts(sheet({ entries, opening: s.input.opening }))[4][1], "₹1,400.00: ₹1,000.00 paid on 06/06/2025, ₹400.00 still to be paid");
    const table = incomeTaxTables(s.input, s.w).find((t) => t.sheet === "TDS from vendors");
    assert.deepEqual(table.rows[1], ["March 2026", 400, "30/04/2026", 400, "28/04/2026"]);
    assert.deepEqual(table.footer[0], ["Total", 1400, "", 1400, ""]);
  });
});

describe("the sheet", () => {
  it("has two pages, opens in Word, and gives Excel the same figures", () => {
    const s = sheet({ entries: [received("Bank Interest", 700), received("Tower Rent", 5000)], deposits: [deposit("1", "First Sample Bank")] });
    assert.deepEqual(s.papers.map((p) => !!p.landscape), [false, true]);
    const xml = papersXml(s.papers);
    for (const words of ["not a tax return and not advice", "Form ITR-5, section 139 of the Income-tax Act, 1961", "21/11/2026 (moved from 31/10/2026). May be extended", "AAAAA0000A", "First Sample Bank, 0001, IFSC SAMP0000001", "Form 16A", "Agreements and bills: tower", "5,700.00"]) assert.ok(xml.includes(words), words);
    const sheets = incomeTaxTables(s.input, s.w);
    assert.deepEqual(sheets.map((t) => t.sheet), ["Income", "Tax", "Interest"]);
    assert.deepEqual(sheets[0].rows, tables(s.papers[0])[0].rows);
    assert.deepEqual(sheets[0].title.slice(0, 3), ["Sample Society", "Working for the income-tax return", "FY 2025-2026 (assessment year 2026-27)"]);
  });

  it("doesn't break with an empty society", () => {
    const s = sheet({ society: normaliseSociety(null), bankAccounts: [{ id: "main", name: "Bank", number: "" }] });
    assert.deepEqual(s.w.lines, []);
    assert.ok(papersXml(s.papers).includes("no income to be taxed"));
    assert.deepEqual(facts(s).slice(2).map((r) => r[1]), ["", "", "None in this year"]);
  });

  it("says what is missing, and what can still be entered only while the year is open", () => {
    const s = sheet({ entries: [received("Bank Interest", 60000, { bankId: "main" })], society: { ...society, pan: "", ifsc: "" } });
    const gaps = (open) => taxGaps(s.input, s.w, open).map((g) => g.page);
    assert.deepEqual(gaps(true), ["details", "adjustments"]);
    assert.deepEqual(gaps(false), ["details"]);
    assert.match(taxGaps(s.input, s.w, true)[0].text, /Not entered: PAN, IFSC of the bank\./);
    assert.match(taxGaps(s.input, s.w, true)[1].text, /Sample Co-op. Bank is above ₹50,000/);
  });

  it("doesn't call tax missing that is entered without its bank, and says where that is", () => {
    const deposits = [deposit("1", "Demo Co-op. Bank", { principal: 1000000 }), deposit("3", "First Sample Bank", { principal: 500000 })];
    const entries = [received("F.D. Interest Received", 70000, { reason: "FD-771" }), received("F.D. Interest Received", 35000, { reason: "FD-773" })];
    const tax = { j: adjust("tdsReceivable", "inc:F.D. Interest Received", 7000, { preset: "tds-bank", narration: "TDS deducted by the bank" }) };
    const gaps = (journals, more = []) => { const s = sheet({ deposits, entries: [...entries, ...more], journals }); return taxGaps(s.input, s.w, true).map((g) => [g.text, g.page]); };
    assert.match(gaps({})[0][0], /^Interest from Demo Co-op\. Bank is above ₹50,000.*The accounts have none\.$/);
    const where = ["₹7,000.00 of tax doesn't say which F.D. it is from.", "adjustments"];
    assert.deepEqual(gaps(tax), [["₹7,000.00 is still to be decided.", undefined], where]);
    const unnamed = gaps(tax, [received("F.D. Interest Received", 900, { paymentMethod: "cash", bankId: null })]);
    assert.deepEqual(unnamed.map(([, page]) => page), [undefined, "transactions", "adjustments"], "interest without a bank is another thing");
  });

  it("says which deposit has far less interest than its rate gives", () => {
    const deposits = [deposit("1", "First Sample Bank"), deposit("3", "First Sample Bank", { startDate: at(1, 1, 2026) })];
    const gaps = (...entries) => { const s = sheet({ deposits, entries }); return taxGaps(s.input, s.w, true).map((g) => g.text); };
    const one = received("F.D. Interest Received", 1700, { reason: "FD-771" });
    assert.deepEqual(gaps(one), ["Little or no interest is entered for F.D. FD-771 (₹1,700.00, its rate gives about ₹7,000) and F.D. FD-773 (₹0.00, its rate gives about ₹1,726). Look in the passbook."]);
    assert.deepEqual(gaps(one, { ...one, amount: 5300 }, received("F.D. Interest Received", 1700, { reason: "FD-773" })), []);
    assert.deepEqual(gaps(received("F.D. Interest Received", 7000)), []);
  });
});
