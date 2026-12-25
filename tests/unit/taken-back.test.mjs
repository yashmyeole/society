// Money under a fund's head that was taken back, such as a returned cheque:
// nothing was spent, so the balance sheet doesn't call it used, and a cheque
// that came and went in one year is as if it had not come in. Every name and
// amount is made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildAccounts, headKey } from "../../src/lib/accounts.ts";
import { movementOf } from "../../src/lib/assets.ts";
import { buildFinalStatements } from "../../src/lib/finalStatements.ts";
import { buildYearStatements } from "../../src/lib/memberDues.ts";
import { takenBackNotes } from "../../src/lib/yearEndReport.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const HEAD = "Demo fund fee";
const chart = (more = {}) => ({ funds: { d: { name: "Demo fund", kind: "other" } }, heads: { [headKey("income", HEAD)]: "fund:d", [headKey("expense", "Demo fund work")]: "fund:d" }, ...more });
const fee = (id, amount, date, more = {}) => ({ id, date, amount, incomeType: HEAD, transactionType: "income", type: "credit", paymentMethod: "cheque", ...more });
const spent = { id: "x", date: at(1, 9, 2020), amount: 300, expenseType: "Demo fund work", transactionType: "expense", type: "debit", paymentMethod: "bank" };

const books = (transactions, own = chart()) => {
  const opening = { f: { account: "fund:d", amount: 1000 } };
  const year = { id: "y", year: "2020-2021", bankOpeningBalance: 9000, openingBalances: opening };
  const now = at(1, 5, 2026);
  const statements = buildYearStatements({ members: [], transactions, demands: [], yearLabel: year.year, memberDues: {}, now });
  const accounts = buildAccounts({ yearStart: at(1, 4, 2020), yearEnd: at(1, 4, 2021), now, bankOpening: 9000, cashOpening: 0, transactions, statements, demands: [], chart: own, opening });
  const { bs } = buildFinalStatements({ accounts, year, transactions, statements, demands: [], chart: own });
  assert.equal(bs.left.total, bs.right.total);
  const { added, used, takenBack, closing } = accounts.funds.find((f) => f.id === "d");
  const moved = movementOf(accounts, "fund:d");
  assert.deepEqual([moved.added, moved.less, moved.closing], [added, used, closing], "the fund's table and the balance sheet agree");
  return { added, used, takenBack, closing, lines: bs.left.rows.filter((r) => /^(Add|Less):/.test(r.label)).map((r) => [r.label, r.inner]) };
};

describe("a fund's receipt that was taken back", () => {
  const back = (of, more = {}) => ({ ...of, type: "debit", ...more });
  it("isn't added at all when it came in the same year", () => {
    const came = fee("r", 2500, at(10, 6, 2020));
    const { lines, ...rest } = books([came, fee("k", 400, at(1, 7, 2020)), back(fee("b", 2500, at(20, 6, 2020)), { bounceOf: "r" })]);
    assert.deepEqual(rest, { added: 400, used: 0, takenBack: undefined, closing: 1400 });
    assert.deepEqual(lines, [["Add: Current year", 400]]);
  });
  it("is known by its number and amount in older entries", () => {
    const came = fee("r", 2500, at(10, 6, 2020), { receiptNumber: "12" });
    assert.equal(books([came, back(fee("b", 2500, at(20, 6, 2020), { receiptNumber: "12" }))]).used, 0);
    const other = books([came, back(fee("b", 700, at(20, 6, 2020), { receiptNumber: "12" }))]);
    assert.deepEqual([other.added, other.used, other.takenBack], [2500, 700, 700], "another amount: nothing says it is the same");
  });
  it("comes off the fund, without being called used, when it came in an earlier year", () => {
    const { lines, ...rest } = books([back(fee("b", 250, at(20, 6, 2020)), { bounceOf: "last year's" })]);
    assert.deepEqual(rest, { added: 0, used: 250, takenBack: 250, closing: 750 });
    assert.deepEqual(lines, [["Less: Taken back", 250]]);
    assert.deepEqual(books([back(fee("b", 250, at(20, 6, 2020)), { bounceOf: "last year's" }), spent]).lines, [["Less: Used or taken back", 550]]);
    assert.deepEqual(books([spent]).lines, [["Less: Used", 300]]);
  });
  it("is said below a list of the funds", () => {
    const funds = [{ name: "Demo fund", used: 550, takenBack: 250 }, { name: "Other fund", used: 300 }];
    assert.deepEqual(takenBackNotes(funds), ["Demo fund: ₹250.00 of what was used is a receipt that was taken back, such as a returned cheque."]);
  });
  it("prints as it did in a year that was locked before", () => {
    const { added, used, takenBack } = books([fee("r", 2500, at(10, 6, 2020)), back(fee("b", 2500, at(20, 6, 2020)), { bounceOf: "r" })], chart({ defaults: 3 }));
    assert.deepEqual([added, used, takenBack], [2500, 2500, undefined]);
  });
});
