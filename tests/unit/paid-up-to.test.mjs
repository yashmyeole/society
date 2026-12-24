import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { accountLedger, buildAccounts } from "../../src/lib/accounts.ts";
import { flatStatementTable, memberStatementTable } from "../../src/lib/ledgerWord.ts";
import {
  balanceStatusLabel,
  buildFlatStatements,
  buildYearStatements,
  formatDueBalance,
} from "../../src/lib/memberDues.ts";
import { dueOn, paidUpToOn, statementFingerprint } from "../../src/lib/memberPortal.ts";
import { buildPublicStatement } from "../../src/lib/publicStatement.ts";
import { receiptMessage } from "../../src/lib/receiptMessage.ts";

const day = (d, m, y) => new Date(y, m - 1, d).getTime();
const NOW = day(1, 12, 2026);
const asha = { id: "a", name: "Asha Demo", wing: "A", flatNumber: "1" };
const head = (id, frequency, amount, more = {}) => ({
  id, name: more.name || id, frequency, mode: "same", amount, memberAmounts: {}, dueDate: null,
  incomeHead: "Member Contribution A/C", order: 0, ...more,
});
let next = 0;
const paid = (date, amount, more = {}) => ({
  id: `t${++next}`, date, amount, transactionType: "income", type: "credit", memberId: "a", memberName: "Asha Demo",
  incomeType: "Member Contribution A/C", paymentMethod: "cash", receiptNumber: String(next), ...more,
});
/** Pays `amount` on the 1st of each of the first `months` months from April. */
const everyMonth = (year, amount, months = 12) =>
  Array.from({ length: months }, (_, i) => paid(new Date(year, 3 + i, 1).getTime(), amount));
const statement = ({ year = 2020, demands, transactions = [], dues, interest, now = NOW, members = [asha] }) =>
  buildYearStatements({ members, yearLabel: `${year}-${year + 1}`, demands, memberDues: dues, transactions, interest, now });
const labels = (s) => s.rows.map((r) => balanceStatusLabel(r.balance, r.paidUpTo));
const yearly = [head("Maintenance", "yearly", 2400)];

describe("a yearly bill paid month by month", () => {
  it("isn't Due after a month's payment", () => {
    const s = statement({ demands: yearly, transactions: everyMonth(2020, 200) }).get("a");
    assert.deepEqual(labels(s), [
      "Due", "Paid up to Apr 2020", "Paid up to May 2020", "Paid up to Jun 2020", "Paid up to Jul 2020", "Paid up to Aug 2020",
      "Paid up to Sep 2020", "Paid up to Oct 2020", "Paid up to Nov 2020", "Paid up to Dec 2020", "Paid up to Jan 2021",
      "Paid up to Feb 2021", "Nil",
    ]);
    // The figures are as they were.
    assert.deepEqual(s.rows.slice(0, 3).map((r) => r.balance), [2400, 2200, 2000]);
    assert.equal(s.closingDue, 0);
  });

  it("is Due as soon as a month is behind, and what is left at the year's end is Due", () => {
    const some = [paid(day(1, 4, 2020), 200), paid(day(1, 6, 2020), 200), paid(day(2, 6, 2020), 200), paid(day(1, 3, 2021), 200)];
    const s = statement({ demands: yearly, transactions: some }).get("a");
    assert.deepEqual(labels(s), ["Due", "Paid up to Apr 2020", "Due", "Paid up to Jun 2020", "Due"]);
    assert.equal(balanceStatusLabel(s.closingDue, s.closingPaidUpTo), "Due");
  });

  it("says Due exactly when the same charge billed monthly would", () => {
    const amounts = [0, 100, 200, 200, 450, 0, 50, 600, 200, 0, 350, 250];
    const transactions = amounts.flatMap((amount, i) => (amount ? [paid(new Date(2020, 3 + i, 9).getTime(), amount)] : []));
    for (const openingDue of [-500, 0, 130, 700]) {
      const at = (demands) =>
        new Map(statement({ demands, transactions, dues: { a: { openingDue } } }).get("a").rows.filter((r) => r.kind === "payment").map((r) => [r.key, r]));
      const byMonth = at([head("Maintenance", "monthly", 200)]);
      at(yearly).forEach((row, key) => {
        const due = balanceStatusLabel(row.balance, row.paidUpTo) === "Due";
        assert.equal(due, byMonth.get(key).balance > 0.004, `opening ${openingDue}, ${new Date(row.date).toDateString()}`);
      });
    }
  });

  it("counts months paid ahead, but not a part of a month", () => {
    const ahead = (amount) => labels(statement({ demands: yearly, transactions: [paid(day(5, 4, 2020), amount)] }).get("a"))[1];
    assert.equal(ahead(1200), "Paid up to Sep 2020");
    assert.equal(ahead(1300), "Paid up to Sep 2020");
    assert.equal(ahead(199), "Due");
    assert.equal(ahead(2400), "Nil");
    assert.equal(ahead(2600), "Advance");
  });

  it("clears last year's dues first and uses last year's advance", () => {
    const first = (openingDue, amount) =>
      labels(statement({ demands: yearly, dues: { a: { openingDue } }, transactions: [paid(day(5, 4, 2020), amount)] }).get("a"));
    assert.deepEqual(first(300, 200), ["Due", "Due"]);
    assert.deepEqual(first(300, 500), ["Due", "Paid up to Apr 2020"]);
    assert.deepEqual(first(-400, 200), ["Paid up to May 2020", "Paid up to Jun 2020"]);
  });

  it("is Due again when a cheque comes back", () => {
    const s = statement({
      demands: yearly,
      transactions: [paid(day(1, 4, 2020), 200), paid(day(9, 4, 2020), 200, { type: "debit" })],
    }).get("a");
    assert.deepEqual(labels(s), ["Due", "Paid up to Apr 2020", "Due"]);
  });

  it("works to the paisa when the bill doesn't divide by twelve", () => {
    const s = statement({ demands: [head("Maintenance", "yearly", 1000)], transactions: everyMonth(2020, 84, 11) }).get("a");
    assert.ok(labels(s).slice(1).every((l) => l.startsWith("Paid up to")));
    assert.equal(s.rows[0].monthParts.reduce((sum, p) => Math.round((sum + p.amount) * 100) / 100, 0), 1000);
  });
});

describe("other bills", () => {
  it("quarterly: only the months of the quarter are still to come", () => {
    const s = statement({ demands: [head("Maintenance", "quarterly", 600)], transactions: everyMonth(2020, 200, 4) }).get("a");
    assert.deepEqual(labels(s), ["Due", "Paid up to Apr 2020", "Paid up to May 2020", "Nil", "Due", "Paid up to Jul 2020", "Due", "Due"]);
  });

  it("monthly and one-time bills say what they said before", () => {
    const s = statement({
      demands: [head("Maintenance", "monthly", 200), head("Painting", "one-time", 500, { dueDate: day(10, 4, 2020) })],
      transactions: [paid(day(5, 4, 2020), 200)],
    }).get("a");
    assert.deepEqual(labels(s).slice(0, 4), ["Due", "Nil", "Due", "Due"]);
    assert.ok(s.rows.every((r) => r.paidUpTo === undefined));
  });

  it("with several charges it doesn't claim months ahead", () => {
    const demands = [...yearly, head("Sinking Fund", "yearly", 600)];
    // April's maintenance and the whole sinking fund.
    const s = statement({ demands, transactions: [paid(day(1, 4, 2020), 800), paid(day(1, 5, 2020), 200)] }).get("a");
    assert.deepEqual(labels(s), ["Due", "Due", "Paid up to Apr 2020", "Paid up to May 2020"]);
  });

  it("with interest on late payment the whole bill is due", () => {
    const interest = { rate: 12, graceDays: 15, fromDate: null, applyTo: "dues-first", resolution: "" };
    const s = statement({ demands: yearly, transactions: everyMonth(2020, 200, 3), interest }).get("a");
    assert.ok(s.rows.every((r) => r.paidUpTo === undefined && !r.monthParts));
    assert.equal(balanceStatusLabel(s.closingDue, s.closingPaidUpTo), "Due");
  });
});

describe("a year still running", () => {
  const running = (months, now = day(20, 7, 2026)) =>
    statement({ year: 2026, demands: yearly, transactions: everyMonth(2026, 200, months), now }).get("a");

  it("the closing balance of someone paid up to this month isn't Due", () => {
    const s = running(4);
    assert.equal(formatDueBalance(s.closingDue, s.closingPaidUpTo), "₹1,600.00 (paid up to Jul 2026)");
    assert.equal(s.dueAsOfToday, 1600, "the books' figure is unchanged");
  });

  it("is Due once a new month has begun unpaid", () => {
    assert.equal(running(4, day(1, 8, 2026)).closingPaidUpTo, undefined);
    assert.equal(running(3).closingPaidUpTo, undefined);
  });
});

describe("a flat sold during the year", () => {
  it("each owner and the flat as a whole", () => {
    const seller = { ...asha, exitDate: day(1, 10, 2020), nextMemberId: "b" };
    const buyer = { id: "b", name: "Bina Demo", wing: "A", flatNumber: "1", joinDate: day(1, 10, 2020), previousMemberId: "a", transferBalance: "settle" };
    const transactions = [
      ...everyMonth(2020, 200, 6),
      ...[10, 11].map((m) => paid(day(1, m, 2020), 200, { memberId: "b", memberName: "Bina Demo" })),
    ];
    const statements = statement({ demands: yearly, transactions, members: [seller, buyer] });
    assert.equal(balanceStatusLabel(statements.get("a").closingDue), "Nil");
    assert.deepEqual(labels(statements.get("b")).slice(-2), ["Paid up to Oct 2020", "Paid up to Nov 2020"]);
    const [flat] = buildFlatStatements([statements.get("a"), statements.get("b")], NOW);
    assert.deepEqual(labels(flat).slice(-2), ["Paid up to Oct 2020", "Paid up to Nov 2020"]);
    assert.equal(balanceStatusLabel(flat.closingDue, flat.closingPaidUpTo), "Due", "December to March were never paid");
    assert.equal(flatStatementTable(flat, "Sample Society", "2020-2021").rows.at(-1).at(-1), "Paid up to Nov 2020");
  });
});

describe("where a member reads it", () => {
  const s = statement({ demands: yearly, transactions: everyMonth(2020, 200) }).get("a");

  it("the printed account explains the words, only when it uses them", () => {
    const table = memberStatementTable(s, "Sample Society", "2020-2021");
    assert.equal(table.rows[2].at(-1), "Paid up to Apr 2020");
    assert.match(table.notes[0], /^“Paid up to Apr 2020”: every month till then is paid/);
    const plain = memberStatementTable(statement({ demands: [head("Maintenance", "monthly", 200)] }).get("a"), "Sample Society", "2020-2021");
    assert.equal(plain.notes, undefined);
  });

  it("the receipt", () => {
    const text = (row) =>
      receiptMessage({ from: "Asha Demo", amount: 200, date: row.date, balance: row.balance, paidUpTo: row.paidUpTo });
    assert.match(text(s.rows[1]), /Paid up to Apr 2020\. ₹2,200\.00 is left for the months to come\./);
    assert.match(text(s.rows[0]), /Balance due after this payment: ₹2,400\.00\./);
    assert.match(text(s.rows.at(-1)), /No dues after this payment/);
  });

  it("the shared copy, until a new month begins", () => {
    const now = day(20, 6, 2026);
    const copy = buildPublicStatement({
      societyId: "s", yearId: "y", yearLabel: "2026-2027", location: "A - 1", by: "x", now, paymentLines: [],
      society: { name: "Sample Society", address: "", registrationNo: "", upiId: "", bankAccountName: "" },
      statement: statement({ year: 2026, demands: yearly, transactions: everyMonth(2026, 200, 3), now }).get("a"),
    });
    assert.equal(dueOn(copy, now), 1800);
    assert.equal(paidUpToOn(copy, now), day(1, 6, 2026));
    assert.equal(paidUpToOn(copy, day(30, 6, 2026)), day(1, 6, 2026));
    assert.equal(paidUpToOn(copy, day(1, 7, 2026)), undefined);
    const without = { ...copy, rows: copy.rows.map((row) => ({ ...row, to: undefined })) };
    assert.notEqual(statementFingerprint(copy), statementFingerprint(without), "a copy made before this can be updated");
  });
});

describe("the society's ledger of members' dues", () => {
  const demands = [...yearly, head("Sinking Fund", "yearly", 600)];
  const bina = { id: "b", name: "Bina Demo", wing: "A", flatNumber: "2" };
  const books = ({ year, now, transactions, dues }) => {
    const statements = statement({ year, demands, transactions, now, dues, members: [asha, bina] });
    return buildAccounts({
      yearStart: day(1, 4, year), yearEnd: day(1, 4, year + 1), now, bankOpening: 0, cashOpening: 0, transactions, statements, demands, chart: {},
    });
  };
  const both = (year, months) =>
    everyMonth(year, 250, months).flatMap((t) => [t, { ...t, id: `${t.id}b`, memberId: "b", memberName: "Bina Demo" }]);

  it("money received stays on the credit side; the charges come last", () => {
    const accounts = books({ year: 2020, now: NOW, transactions: both(2020, 12) });
    const { rows, closing } = accountLedger(accounts, "members");
    const receipts = rows.slice(0, 24);
    assert.ok(receipts.every((r) => r.credit === 250 && r.debit === 0 && r.balance < 0), "every balance is Cr");
    assert.deepEqual(rows.slice(24).map((r) => [r.posting.narration, r.debit]), [
      ["Charged to members for the year – Maintenance", 4800],
      ["Charged to members for the year – Sinking Fund", 1200],
    ]);
    assert.equal(new Date(rows.at(-1).posting.date).toDateString(), new Date(2021, 2, 31).toDateString());
    assert.equal(closing, 0);
    assert.equal(rows.at(-1).balance, 0);
    assert.equal(accounts.totalIncome, 6000, "the year's income is what it was");
    assert.equal(accounts.totalAssets, accounts.totalLiabilities);
  });

  it("ends on what members owe", () => {
    const accounts = books({ year: 2020, now: NOW, transactions: both(2020, 10), dues: { a: { openingDue: 700 } } });
    const ledger = accountLedger(accounts, "members");
    assert.equal(ledger.opening, 700);
    assert.equal(ledger.closing, 1700);
    assert.equal(ledger.rows.at(-1).balance, 1700);
    assert.equal(accounts.members.dues, 1700);
  });

  it("in a running year the charges so far come last too", () => {
    const now = day(20, 7, 2026);
    const { rows } = accountLedger(books({ year: 2026, now, transactions: both(2026, 4) }), "members");
    assert.equal(rows.at(-1).posting.narration, "Charged to members so far – Sinking Fund");
    assert.equal(rows.at(-1).posting.date, now);
    assert.ok(rows.slice(0, 8).every((r) => r.balance < 0));
  });
});
