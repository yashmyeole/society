// A fixed deposit renewed with its interest (src/lib/fdRenewal.ts). Every
// name and amount is made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildAccounts, fdsHeldOn, fixedDeposits, headKey } from "../../src/lib/accounts.ts";
import { FD_RENEWAL_PRESET, addedToRenewal, renewalProblem, renewalUpdates } from "../../src/lib/fdRenewal.ts";
import { FD_INTEREST_HEAD, FD_RENEWAL_HEAD, incomeTypeOptions } from "../../src/lib/transactionHeads.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const RANGE = { start: at(1, 4, 2021), end: at(1, 4, 2022), label: "FY 2021-2022" };
const FD = {
  id: "f1", bank: "Test Bank", number: "T-1", principal: 61000, rate: 6, startDate: at(4, 9, 2020), maturityDate: at(4, 9, 2021),
  payout: "cumulative", fundId: null, note: "", status: "active", closedOn: null,
};
const form = (more = {}) => ({
  fd: FD, date: at(4, 9, 2021), interest: 3740, amount: 64740, number: "T-2", rate: 5.5, maturityDate: at(4, 9, 2022), ...more,
});
const save = (f, chart = {}) => {
  let n = 0;
  return renewalUpdates(f, { societyId: "s", yearId: "y", chart, newKey: () => `k${++n}`, byEmail: "t@example.com", now: 1 });
};
const books = (updates, chart = {}, transactions = []) =>
  buildAccounts({
    yearStart: RANGE.start, yearEnd: RANGE.end, now: at(1, 7, 2022), bankOpening: 7000, cashOpening: 0, transactions, statements: new Map(), demands: [], chart,
    opening: { o1: { account: "investments", amount: 61000 } },
    journals: Object.fromEntries(Object.entries(updates).filter(([p]) => p.includes("/journals/")).map(([p, j]) => [p.split("/").at(-1), j])),
  });

describe("renewing a fixed deposit", () => {
  it("tells what was put in from the bank beside the old deposit and its interest", () => {
    assert.equal(addedToRenewal(form()), 0);
    assert.equal(addedToRenewal(form({ amount: 84740 })), 20000);
    // The tax was taken off the interest before it was added; a part of the interest is in the books already.
    assert.equal(addedToRenewal(form({ amount: 84366, tds: 374 })), 20000);
    assert.equal(addedToRenewal(form({ amount: 84740, interest: 1740, counted: 2000 })), 20000);
    assert.equal(addedToRenewal(form({ fd: null })), 0, "not in the register");
    assert.equal(renewalProblem(form({ amount: 84740 }), RANGE), "");
  });
  it("counts the interest as income and adds it to the deposits, with no money in the bank", () => {
    const { updates, summary } = save(form());
    const a = books(updates);
    assert.deepEqual(a.income.map((l) => [l.key, l.amount]), [[`inc:${FD_RENEWAL_HEAD}`, 3740]]);
    assert.equal(a.balances.get("investments").closing, 64740);
    assert.equal(a.balances.get("bank").closing, 7000, "nothing came in");
    assert.equal(a.surplus, 3740);
    const journal = Object.entries(updates).find(([p]) => p.startsWith("financialYears/y/journals/"))[1];
    assert.equal(journal.preset, FD_RENEWAL_PRESET);
    assert.match(summary, /Test Bank T-1 renewed on 04\/09\/2021/);
  });

  it("closes the old deposit in the register and adds the new one", () => {
    const { updates } = save(form());
    assert.deepEqual([updates["societies/s/fds/f1/status"], updates["societies/s/fds/f1/closedOn"]], ["closed", at(4, 9, 2021)]);
    const [path, made] = Object.entries(updates).find(([p]) => /^societies\/s\/fds\/k\d$/.test(p));
    assert.deepEqual([made.bank, made.number, made.principal, made.rate, made.status, made.payout], ["Test Bank", "T-2", 64740, 5.5, "active", "cumulative"]);
    const register = fixedDeposits({ f1: { ...FD, status: "closed", closedOn: at(4, 9, 2021) }, [path.split("/").at(-1)]: made });
    assert.deepEqual(fdsHeldOn(register, at(31, 3, 2021)).map((f) => f.number), ["T-1"]);
    assert.deepEqual(fdsHeldOn(register, at(31, 3, 2022)).map((f) => f.number), ["T-2"], "never both");
  });

  it("goes to the fund the deposit is held for, or where the society sent the head", () => {
    const chart = { funds: { sf: { name: "Sinking fund" } } };
    const fund = books(save(form({ fd: { ...FD, fundId: "sf" } }), chart).updates, chart);
    assert.equal(fund.balances.get("fund:sf").closing, -3740);
    assert.equal(fund.surplus, 0);
    const sent = { ...chart, heads: { [headKey("income", FD_RENEWAL_HEAD)]: "fund:sf" } };
    assert.equal(books(save(form(), sent).updates, sent).balances.get("fund:sf").closing, -3740);
  });

  it("enters only the interest for a deposit that isn't in the register", () => {
    const { updates } = save(form({ fd: null, interest: 815 }));
    assert.equal(Object.keys(updates).length, 1);
    assert.equal(books(updates).surplus, 815);
    // All of it was counted in earlier years: only the register changes.
    assert.ok(!Object.keys(save(form({ interest: 0 })).updates).some((p) => p.includes("journals")));
  });

  it("says what is wrong", () => {
    const wrong = (more) => renewalProblem(form(more), RANGE);
    assert.equal(wrong({}), "");
    assert.equal(wrong({ interest: 900 }), "", "a part was counted last year");
    assert.match(wrong({ date: null }), /within FY 2021-2022/);
    assert.match(wrong({ date: at(1, 4, 2022) }), /within FY 2021-2022/);
    assert.match(wrong({ fd: { ...FD, startDate: at(10, 9, 2021) } }), /only be renewed after/);
    assert.match(wrong({ amount: 50000, interest: 0 }), /smaller than the old one/);
    assert.match(wrong({ interest: 3741 }), /Only .*3,740\.00 was added/);
    assert.match(wrong({ maturityDate: at(4, 9, 2021) }), /new maturity date/);
    assert.match(wrong({ rate: NaN }), /interest rate/);
    assert.match(wrong({ fd: null, interest: 0 }), /Enter the interest/);
  });

  it("leaves out the interest the books have already", () => {
    assert.equal(renewalProblem(form({ counted: 2100, interest: 1640 }), RANGE), "");
    assert.match(renewalProblem(form({ counted: 2100, interest: 3740 }), RANGE), /2,100\.00 .* already, so only ₹1,640\.00/);
  });

  it("says where to correct that, and keeps it with the deposit's end", () => {
    assert.match(renewalProblem(form({ counted: 3800, interest: 1640 }), RANGE), /correct “Interest already in the books”/);
    assert.match(renewalProblem(form({ counted: -5 }), RANGE), /can't be less than zero/);
    assert.equal(save(form({ counted: 2100, interest: 1640 })).updates["societies/s/fds/f1/closedWith"].counted, 2100);
  });

  it("counts the interest before the tax the bank took off", () => {
    assert.equal(renewalProblem(form({ amount: 64366, interest: 3740, tds: 374 }), RANGE), "");
    const a = books(save(form({ amount: 64366, interest: 3740, tds: 374 })).updates);
    assert.deepEqual([a.surplus, a.balances.get("investments").closing, a.balances.get("tdsReceivable").closing], [3740, 64366, 374]);
  });

  it("refuses another deposit's number, a rate that can't be, and a day to come", () => {
    assert.match(renewalProblem(form(), RANGE, ["t-2"]), /another F\.D\./);
    assert.match(renewalProblem(form({ rate: 725 }), RANGE), /percentage/);
    assert.match(renewalProblem(form(), RANGE, [], at(1, 8, 2021)), /still to come/);
  });

  it("interest the bank paid out is an ordinary receipt", () => {
    assert.ok([FD_INTEREST_HEAD, FD_RENEWAL_HEAD].every((h) => incomeTypeOptions.some((o) => o.value === h)));
    const a = books({}, {}, [{ id: "1", date: at(4, 9, 2021), amount: 925, transactionType: "income", type: "credit", incomeType: FD_INTEREST_HEAD, paymentMethod: "bank" }]);
    assert.deepEqual([a.surplus, a.balances.get("bank").closing, a.balances.get("investments").closing], [925, 7925, 61000]);
  });
});
