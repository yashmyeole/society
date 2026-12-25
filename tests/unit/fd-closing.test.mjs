// A fixed deposit that ended: what the bank paid is the deposit and its
// interest (src/lib/fdClosing.ts). All names and amounts are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildAccounts } from "../../src/lib/accounts.ts";
import { closingParts, closingProblem, closingUpdates, farMoreThanRate, interestInBooks } from "../../src/lib/fdClosing.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const year = { start: at(1, 4, 2021), end: at(1, 4, 2022), label: "FY 2021-2022" };
const deposit = (more = {}) => ({ id: "f1", bank: "Sample Bank", number: "41", principal: 5000, rate: 7, startDate: at(1, 7, 2020), maturityDate: at(1, 7, 2021), payout: "cumulative", status: "active", ...more });
const form = (more = {}) => ({
  fd: deposit(), date: at(1, 7, 2021), received: 5453, counted: 0, tds: 0, entered: false,
  money: { paymentMethod: "bank", bankId: null, paymentRef: null }, ...more,
});
let n = 0;
const context = (chart = {}) => ({ societyId: "s", yearId: "y", userId: "u", chart, newKey: () => `k${++n}`, byEmail: "", now: 1 });
/** The year's accounts after saving, with the deposit in last year's balance sheet at `opening`. */
const after = (f, { opening = 5000, chart = {} } = {}) => {
  const { updates } = closingUpdates(f, context(chart));
  const of = (path) => Object.entries(updates).filter(([k]) => k.startsWith(path)).map(([k, v]) => ({ id: k.split("/").pop(), ...v }));
  return {
    updates,
    accounts: buildAccounts({
      yearStart: year.start, yearEnd: year.end, now: at(1, 6, 2023), bankOpening: 0, cashOpening: 0, statements: new Map(), demands: [], chart,
      transactions: of("transactions/"),
      journals: Object.fromEntries(of("financialYears/y/journals/").map((j) => [j.id, j])),
      opening: { a: { account: "investments", amount: opening } },
    }),
  };
};
const income = (r, label) => r.income.find((l) => l.label === label)?.amount;

describe("a deposit that ended", () => {
  it("is the money put in, and interest of this year", () => {
    const { accounts, updates } = after(form());
    assert.equal(accounts.balances.get("bank").closing, 5453);
    assert.equal(accounts.balances.get("investments").closing, 0);
    assert.equal(income(accounts, "F.D. Interest Received"), 453);
    assert.equal(updates["societies/s/fds/f1/status"], "closed");
    assert.equal(updates["societies/s/fds/f1/closedOn"], at(1, 7, 2021));
  });
  it("doesn't count again what earlier accounts have added to it", () => {
    const { accounts } = after(form({ counted: 359 }), { opening: 5359 });
    assert.equal(accounts.balances.get("investments").closing, 0);
    assert.equal(income(accounts, "F.D. Interest Received"), 94);
  });
  it("counts the interest before TDS, and the tax as money to come back", () => {
    const { accounts } = after(form({ received: 5408, tds: 45 }));
    assert.equal(income(accounts, "F.D. Interest Received"), 453);
    assert.equal(accounts.balances.get("tdsReceivable").closing, 45);
    assert.equal(accounts.balances.get("bank").closing, 5408);
  });
  it("gives its interest to the fund it was held for", () => {
    const chart = { funds: { sf: { name: "Sinking Fund" } } };
    const { accounts } = after(form({ fd: deposit({ fundId: "sf" }) }), { chart });
    assert.equal(accounts.balances.get("fund:sf").closing, -453);
    assert.equal(income(accounts, "F.D. Interest Received"), undefined);
  });
  it("broken early with less than was put in: the bank took interest back", () => {
    const f = form({ fd: deposit({ payout: "payout" }), received: 4935 });
    assert.deepEqual(closingParts(f), { deposit: 5000, interest: -65 });
    const { accounts } = after(f);
    assert.equal(accounts.balances.get("bank").closing, 4935);
    assert.equal(accounts.balances.get("investments").closing, 0);
    assert.equal(income(accounts, "F.D. Interest Received"), -65);
  });
  it("interest the bank took back comes out of the fund that had it", () => {
    const chart = { funds: { sf: { name: "Sinking Fund" } } };
    const { accounts } = after(form({ fd: deposit({ fundId: "sf" }), received: 4935 }), { chart });
    assert.equal(accounts.balances.get("fund:sf").closing, 65);
    assert.equal(accounts.surplus, 0);
  });
  it("only leaves the register when the money is entered already", () => {
    const { updates } = closingUpdates(form({ entered: true, received: 0 }), context());
    assert.deepEqual(Object.keys(updates).sort(), ["societies/s/fds/f1/closedOn", "societies/s/fds/f1/status"]);
  });
});

describe("what can be saved", () => {
  it("needs a date of the year, and all the bank paid", () => {
    assert.equal(closingProblem(form(), year), "");
    assert.match(closingProblem(form({ date: null }), year), /date the money came/);
    assert.match(closingProblem(form({ date: at(1, 4, 2022) }), year), /within FY 2021-2022/);
    assert.match(closingProblem(form({ date: at(1, 6, 2020) }), { ...year, start: at(1, 4, 2020) }), /was made on 01\/07\/2020/);
    assert.match(closingProblem(form(), year, at(1, 6, 2021)), /still to come/);
    assert.match(closingProblem(form({ received: 0 }), year), /passbook/);
    assert.match(closingProblem(form({ received: 453 }), year), /deposit and its interest together/);
    assert.equal(closingProblem(form({ received: 0, entered: true }), year), "");
  });
});

describe("interest the books have added so far", () => {
  const other = deposit({ id: "f2", principal: 3000 });
  it("is what they hold beyond the amounts put in", () => {
    assert.equal(interestInBooks(deposit(), [deposit()], 5300, year.start), 300);
    assert.equal(interestInBooks(deposit(), [deposit()], 5000, year.start), 0);
    assert.equal(interestInBooks(deposit({ payout: "payout" }), [deposit({ payout: "payout" })], 5300, year.start), 0);
  });
  it("is its share of it when there are several", () => {
    const [own, others] = [deposit(), other].map((f) => interestInBooks(f, [deposit(), other], 8400, year.start));
    assert.ok(own > 245 && own < 255, String(own));
    assert.equal(Math.round((own + others) * 100) / 100, 400);
  });
  it("is nothing when it can't be interest: another deposit isn't listed", () => {
    assert.equal(interestInBooks(deposit(), [deposit()], 15000, year.start), 0);
    assert.equal(interestInBooks(deposit(), [deposit(), other], 28000, year.start), 0);
  });
});

describe("interest far above the deposit's rate", () => {
  const fd = deposit({ principal: 100000 });
  it("is asked about", () => {
    assert.equal(farMoreThanRate(fd, at(1, 7, 2021), 7190), null);
    assert.equal(farMoreThanRate(fd, at(1, 7, 2021), 14000), 7185.9);
    assert.equal(farMoreThanRate(fd, at(1, 7, 2021), 7190, 5300), 1885.9, "last year's part is in the books");
    assert.equal(farMoreThanRate({ ...fd, rate: 0 }, at(1, 7, 2021), 90000), null);
    assert.equal(farMoreThanRate({ ...fd, payout: "payout" }, at(1, 7, 2021), 1750), null);
  });
});
