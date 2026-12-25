// The year's interest on fixed deposits, deposit by deposit (src/lib/fdInterest.ts),
// and an end that was a mistake (fdReopen.ts). All names and amounts are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildAccounts, canBeInterest } from "../../src/lib/accounts.ts";
import { closingUpdates } from "../../src/lib/fdClosing.ts";
import {
  countedInterest, depositEarnings, depositsAtBooks, depositsHeld, depositsOfYear, fundsInDeposits, interestByDeposit, interestJournals, interestOfYear, interestPerDeposit, interestWithoutName, investmentRegister, periodOf,
} from "../../src/lib/fdInterest.ts";
import { renewalUpdates } from "../../src/lib/fdRenewal.ts";
import { enteredWithEnd, reopenUpdates } from "../../src/lib/fdReopen.ts";
import { highRateQuestion, newDepositProblem, newDepositRecord } from "../../src/lib/newDeposit.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const year = { start: at(1, 4, 2025), end: at(1, 4, 2026) };
const fd = (id, principal, more = {}) => ({
  id, bank: "Sample Bank", number: id.toUpperCase(), principal, rate: 7, startDate: at(1, 4, 2025), maturityDate: at(1, 4, 2028), payout: "cumulative", status: "active", ...more,
});
const added = (amount, more = {}) => ({
  date: at(31, 3, 2026), narration: "", preset: "fd-interest", lines: [{ account: "investments", debit: amount, credit: 0 }, { account: "inc:F.D. Interest Received", debit: 0, credit: amount }], ...more,
});
const left = (fds, journals, chart) => interestOfYear(fds, year, chart, journals).filter((l) => !l.entered).map((l) => l.fd.id);
let n = 0;
const context = (chart = {}) => ({ societyId: "s", yearId: "y", userId: "u", chart, newKey: () => `k${++n}`, byEmail: "", now: 1 });
const under = (updates, path) => Object.fromEntries(Object.entries(updates).filter(([k]) => k.startsWith(path)).map(([k, v]) => [k.slice(path.length), v]));

describe("interest still to be entered", () => {
  const two = [fd("g1", 100000), fd("g2", 200000)];
  it("is offered for every deposit that has none", () => {
    assert.deepEqual(left(two, {}), ["g1", "g2"]);
    assert.deepEqual(interestOfYear(two, year, {}, {}).map((l) => l.amount), [7185.9, 14371.81]);
  });
  it("one deposit's interest doesn't hide the others'", () => {
    assert.deepEqual(left(two, { a: added(7186) }), ["g2"]);
    assert.deepEqual(left(two, { a: added(14300) }), ["g1"]);
    assert.deepEqual(left(two, { a: added(21557.71) }), []);
  });
  it("the bank's own figure for a deposit settles it, whatever the entry was turned into", () => {
    assert.deepEqual(left(two, { a: added(7600, { fdId: "g1" }) }), ["g2"]);
    assert.deepEqual(left([two[0]], { a: added(7190, { preset: "free" }) }), []);
  });
  it("goes by the fund when two deposits earn the same", () => {
    const chart = { funds: { sf: { name: "Sinking Fund" } } };
    const same = [fd("g1", 100000), fd("g3", 100000, { fundId: "sf" })];
    const entry = added(7185.9);
    entry.lines[1].account = "fund:sf";
    assert.deepEqual(left(same, { a: entry }, chart), ["g1"]);
  });
  it("isn't worked out for a deposit that pays its interest out", () => {
    assert.deepEqual(left([fd("p", 100000, { payout: "payout" })], {}), []);
  });
});

describe("interest entered before tax, and the tax", () => {
  const g = fd("g1", 100000);
  it("counts the interest once and leaves the deposit at what the bank has", () => {
    const journals = Object.fromEntries(interestJournals([{ fd: g, account: "inc:F.D. Interest Received", interest: 7185.9, tds: 718.59 }], at(31, 3, 2026)).map((j, i) => [`j${i}`, j]));
    const books = buildAccounts({
      yearStart: year.start, yearEnd: year.end, now: at(1, 6, 2026), bankOpening: 0, cashOpening: 0, statements: new Map(), demands: [], chart: {}, transactions: [], journals,
      opening: { a: { account: "investments", amount: 100000 } },
    });
    assert.equal(books.surplus, 7185.9);
    assert.equal(books.balances.get("investments").closing, 106467.31);
    assert.equal(books.balances.get("tdsReceivable").closing, 718.59);
    assert.equal(interestByDeposit(journals).get("g1"), 6467.31);
    assert.deepEqual(depositEarnings(journals, []).of.get("g1"), { interest: 7185.9, tds: 718.59 });
  });
  it("a renewal has it in one entry, with last year's part left out", () => {
    const { updates } = renewalUpdates(
      { fd: { ...g, startDate: at(1, 4, 2024) }, date: at(1, 10, 2025), interest: 3794.98, counted: 7185.9, tds: 300, amount: 110680.88, number: "N", rate: 7, maturityDate: at(1, 10, 2026) },
      context(),
    );
    const [entry] = Object.values(under(updates, "financialYears/y/journals/"));
    assert.deepEqual(entry.lines.map((l) => [l.account, l.debit, l.credit]), [
      ["investments", 3494.98, 0], ["tdsReceivable", 300, 0], ["inc:F.D. Interest on Renewal", 0, 3794.98],
    ]);
    assert.deepEqual(depositEarnings({ a: entry }, []).of.get("g1"), { interest: 3794.98, tds: 300 });
  });
});

describe("the books beside the register", () => {
  const held = [fd("g1", 100000, { startDate: at(1, 4, 2024) }), fd("g2", 100000, { startDate: at(1, 4, 2024), fundId: "sf" }), fd("p", 50000, { payout: "payout" })];
  it("more than the amounts put in is interest while the deposits can have earned it", () => {
    assert.equal(canBeInterest(held, year.end - 1, 14380), true);
    assert.equal(canBeInterest(held, year.end - 1, 80000), false);
    assert.equal(canBeInterest(held, year.end - 1, -5), false);
    assert.equal(canBeInterest([held[2]], year.end - 1, 500), false, "its interest was paid out");
  });
  const known = interestPerDeposit(held, { year: { ...year, journals: {} } });
  const amounts = depositsAtBooks(held, { inBooks: 264371.8, date: at(1, 12, 2025), known });
  it("goes by last year's entries where they name the deposit", () => {
    const last = { start: at(1, 4, 2024), end: year.start, journals: { a: added(7190, { fdId: "g1" }), t: { preset: "tds-bank", fdId: "g1", lines: [{ account: "tdsReceivable", debit: 719, credit: 0 }, { account: "investments", debit: 0, credit: 719 }] } } };
    const of = (journals, previous) => [...interestPerDeposit(held.slice(0, 2), { year: { ...year, journals }, earlier: previous && [previous] }).values()];
    assert.deepEqual(of({}, last), [6471, 0], "the second one's isn't in the books");
    assert.deepEqual(of({ b: added(100, { fdId: "g2" }) }, { ...last, journals: { c: added(14371.8) } }), [7185.9, 7285.9]);
    assert.deepEqual(of({}, { ...last, journals: {} }), [7185.9, 7185.9], "last year was only typed");
  });
  it("is shared out by what each deposit earned", () => {
    assert.deepEqual([...amounts.values()], [107185.9, 107185.9, 50000]);
    assert.deepEqual([...depositsAtBooks(held, { inBooks: 400000, date: at(1, 12, 2025), known }).values()], [100000, 100000, 50000]);
  });
  it("lists them at what the books hold, and what that leaves unexplained", () => {
    const [grows, pays] = [fd("g", 120000), fd("p", 50000, { payout: "payout" })];
    const list = (inBooks) => {
      const { items, interest, rest } = depositsHeld([grows, pays, fd("later", 9000, { startDate: at(1, 6, 2026) })], { date: year.end - 1, inBooks });
      return [items.map((i) => [i.fd.id, i.amount]), interest, rest];
    };
    assert.deepEqual(list(170000), [[["g", 120000], ["p", 50000]], 0, 0]);
    // The bank's own figure, not the one the rate gives: all of it is the growing deposit's.
    assert.deepEqual(list(178500), [[["g", 128500], ["p", 50000]], 8500, 0]);
    // More than it can have earned, or less than was put in: something else is wrong.
    assert.deepEqual(list(250000), [[["g", 120000], ["p", 50000]], 0, 80000]);
    assert.deepEqual(list(150000), [[["g", 120000], ["p", 50000]], 0, -20000]);
  });
  it("shows how much of each fund is kept in deposits", () => {
    const chart = { funds: { sf: { name: "Sinking Fund" } } };
    const funds = [
      { id: "reserve:Entrance Fee", account: "reserve:Entrance Fee", name: "Reserve fund – Entrance Fee", opening: 0, added: 0, used: 0, closing: 40000 },
      { id: "sf", account: "fund:sf", name: "Sinking Fund", opening: 0, added: 0, used: 0, closing: 150000 },
    ];
    const kept = held.map((f) => (f.id === "p" ? { ...f, fundId: "reserve" } : f));
    assert.deepEqual(fundsInDeposits(funds, kept, amounts, chart), [
      { name: "Reserve Fund", balance: 40000, deposits: 50000, short: -10000 },
      { name: "Sinking Fund", balance: 150000, deposits: 107185.9, short: 42814.1 },
    ]);
    assert.deepEqual(fundsInDeposits(funds, held.map((f) => ({ ...f, fundId: null })), amounts, chart), []);
  });
  it("lists every deposit with its interest, tax and what became of it", () => {
    const ended = fd("old", 80000, { status: "closed", closedOn: at(1, 7, 2025), closedWith: { yearId: "y", renewedAs: "g1" } });
    const table = investmentRegister([ended, ...held], {
      society: "Demo Society", yearLabel: "2025-2026", asOf: year.end - 1, amounts, journals: { a: added(7190, { fdId: "g1" }), b: added(500) }, transactions: [], fundName: () => "",
    });
    assert.equal(table.rows[0].at(-1), "Renewed 01/07/2025 as no. G1");
    assert.equal(table.rows[1][9], 7190);
    assert.equal(table.rows.at(-1)[9], 500, "named no deposit");
    assert.equal(table.footer[0][9], 7690);
    assert.ok(table.rows.every((r) => r.length === table.columns.length));
  });
  it("puts interest the bank paid out beside the deposit it was said to be of", () => {
    const receipt = (id, amount, more = {}) => ({ id, date: at(1, 7, 2025), amount, transactionType: "income", incomeType: "F.D. Interest Received", type: "credit", ...more });
    const { of, other } = depositEarnings({}, [receipt("r1", 875, { interestOfFdId: "p" }), receipt("r2", 875, { interestOfFdId: "p", type: "debit" }), receipt("r3", 880, { interestOfFdId: "p" }), receipt("r4", 410)]);
    assert.deepEqual([of.get("p"), other], [{ interest: 880, tds: 0 }, { interest: 410, tds: 0 }]);
  });
  it("offers the deposits held, made or ended in the year", () => {
    const all = [
      fd("held", 100), fd("ended", 100, { startDate: at(1, 4, 2024), status: "closed", closedOn: at(5, 5, 2025) }),
      fd("before", 100, { startDate: at(1, 4, 2023), status: "closed", closedOn: at(5, 5, 2024) }), fd("after", 100, { startDate: at(1, 4, 2026) }),
    ];
    assert.deepEqual(depositsOfYear(all, year).map((f) => f.id), ["held", "ended"]);
  });
  it("says the period as the receipt does", () => {
    assert.equal(periodOf({ startDate: at(10, 1, 2025), maturityDate: at(10, 1, 2026) }), "12 months");
    assert.equal(periodOf({ startDate: at(10, 1, 2025), maturityDate: at(9, 1, 2026) }), "12 months");
    assert.equal(periodOf({ startDate: at(10, 1, 2025), maturityDate: at(24, 2, 2025) }), "45 days");
  });
});

describe("interest already in the books of a deposit that ends", () => {
  const OLD = "Interest built up on cumulative fixed deposits in FY 2025-2026 (estimate, quarterly compounding)";
  const invested = (amount) => ({ o: { account: "investments", amount } });
  const tax = (amount, more = {}) => ({ date: at(31, 3, 2026), narration: "", preset: "tds-bank", lines: [{ account: "tdsReceivable", debit: amount, credit: 0 }, { account: "investments", debit: 0, credit: amount }], ...more });
  const day = at(1, 5, 2026);
  const cents = (n) => Math.round(n * 100) / 100;

  it("leaves out the tax of an entry made for all deposits", () => {
    const fds = [fd("a", 900000), fd("b", 300000)];
    const [ia, ib] = interestOfYear(fds, year, {}, {}).map((l) => l.amount);
    const all = cents(ia + ib);
    const t = cents(all / 10);
    const last = { year: "2025-2026", journals: { i: added(all, { narration: OLD }), t: tax(t) }, openingBalances: invested(1200000) };
    const inBooks = cents(1200000 + all - t);
    const counted = countedInterest(fds, { date: day, inBooks, year: { year: "2026-2027", journals: {}, openingBalances: invested(inBooks) }, years: [last] });
    assert.ok(Math.abs(counted.get("a") - ia * 0.9) < 0.02, String(counted.get("a")));
    assert.equal(cents(counted.get("a") + counted.get("b")), cents(all - t), "together what the books hold");
  });
  it("leaves out the tax of every earlier year, not of the last only", () => {
    const start = { startDate: at(1, 4, 2024) };
    const fds = [fd("a", 900000, start), fd("b", 300000, start)];
    const years = [
      { year: "2024-2025", journals: { a: added(64000, { fdId: "a" }), t: tax(6400, { fdId: "a" }), b: added(21000, { fdId: "b" }) } },
      { year: "2025-2026", journals: { a: added(68000, { fdId: "a" }), t: tax(6800, { fdId: "a" }), b: added(22500, { fdId: "b" }) } },
    ];
    const counted = countedInterest(fds, { date: day, inBooks: 1200000 + 118800 + 43500, year: { year: "2026-2027", journals: {} }, years });
    assert.deepEqual([...counted.values()], [118800, 43500]);
  });
  it("goes by what the year began with when an earlier year entered nothing", () => {
    const fds = [fd("a", 90000, { startDate: at(1, 4, 2024) }), fd("b", 90000)];
    const years = [
      { year: "2024-2025", journals: {} },
      { year: "2025-2026", journals: { a: added(6700, { fdId: "a" }), b: added(6400, { fdId: "b" }) }, openingBalances: invested(90000) },
    ];
    const counted = countedInterest(fds, { date: day, inBooks: 193100, year: { year: "2026-2027", journals: {}, openingBalances: invested(193100) }, years });
    assert.deepEqual([...counted.values()], [6700, 6400]);
  });
  it("takes nothing but its own entries when a deposit isn't listed", () => {
    const [a, b] = [fd("a", 90000), fd("b", 70000)];
    const now = { year: "2026-2027", journals: {} };
    assert.deepEqual([...countedInterest([a], { date: day, inBooks: 340000, year: now }).values()], [0]);
    assert.deepEqual([...countedInterest([a, b], { date: day, inBooks: 410000, year: now }).values()], [0, 0]);
    const last = { year: "2025-2026", journals: { i: added(6500, { fdId: "a" }), t: tax(650, { fdId: "a" }) } };
    assert.deepEqual([...countedInterest([a, b], { date: day, inBooks: 410000, year: now, years: [last] }).values()], [5850, 0]);
    // The other one is in the register, its payment isn't entered yet.
    assert.deepEqual([...countedInterest([a, b], { date: day, inBooks: 95850, year: now, years: [last] }).values()], [5850, 0]);
  });
  it("an entry of the button before this version covers every deposit of its year, at any figure", () => {
    const fds = [fd("a", 90000), fd("b", 30000), fd("c", 14000)];
    const all = interestOfYear(fds, year, {}, {}).reduce((s, l) => s + l.amount, 0);
    assert.deepEqual(left(fds, { i: added(cents(all * 0.9), { narration: OLD }) }), []);
    assert.equal(left(fds, { i: added(cents(all * 0.9)) }).length, 1, "another entry only as far as it goes");
    assert.equal(interestWithoutName({ a: added(300), b: added(200, { fdId: "a" }), c: tax(20) }), 300);
  });
});

describe("a deposit that ended after the year, before the year's interest was entered", () => {
  const f = fd("a", 90000, { startDate: at(1, 7, 2025), maturityDate: at(1, 7, 2026) });
  const end = (counted, received) => {
    const { updates } = closingUpdates(
      { fd: f, date: at(1, 7, 2026), received, counted, tds: 0, entered: false, money: { paymentMethod: "bank", bankId: null, paymentRef: null } }, context(),
    );
    return { ...f, status: "closed", closedOn: at(1, 7, 2026), closedWith: updates["societies/s/fds/a/closedWith"] };
  };
  const state = (deposit, journals = {}, years) => interestOfYear([deposit], year, {}, journals, years).map((l) => [l.entered, l.atEnd]);
  it("isn't asked for: all of it was entered when it ended", () => {
    assert.deepEqual(state(end(0, 96467)), [[false, "all"]]);
    const { updates } = renewalUpdates({ fd: f, date: at(1, 7, 2026), interest: 6467, amount: 96467, number: "N", rate: 7, maturityDate: at(1, 7, 2027) }, context());
    assert.deepEqual(state({ ...f, status: "closed", closedOn: at(1, 7, 2026), closedWith: updates["societies/s/fds/a/closedWith"] }), [[false, "all"]]);
  });
  it("is, when the end left this year's part out", () => {
    assert.deepEqual(state(end(4800, 96467)), [[false, undefined]]);
    // … unless that was entered in the year it ended in.
    const later = [{ year: "2026-2027", journals: { x: added(4800, { fdId: "a" }) } }];
    assert.deepEqual(state(end(4800, 96467), {}, later), [[false, "all"]]);
  });
  it("is asked about when it wasn't kept, and settled by an entry", () => {
    assert.deepEqual(state({ ...end(0, 96467), closedWith: null }), [[false, "perhaps"]]);
    assert.deepEqual(state(end(4800, 96467), { x: added(4800, { fdId: "a" }) }), [[true, undefined]]);
  });
  it("counts once when its part is entered as not yet received", () => {
    const books = (more) => buildAccounts({ bankOpening: 0, cashOpening: 0, statements: new Map(), demands: [], chart: {}, transactions: [], now: at(1, 6, 2027), ...more });
    const accrued = { date: at(31, 3, 2026), narration: "", reverseNextYear: true, lines: [{ account: "accruedIncome", debit: 4700, credit: 0 }, { account: "inc:F.D. Interest Received", debit: 0, credit: 4700 }] };
    const older = books({ yearStart: year.start, yearEnd: year.end, journals: { accrued }, opening: { a: { account: "investments", amount: 90000 } } });
    const { updates } = closingUpdates(
      { fd: f, date: at(1, 7, 2026), received: 96467, counted: 0, tds: 0, entered: false, money: { paymentMethod: "bank", bankId: null, paymentRef: null } }, context(),
    );
    const next = books({
      yearStart: year.end, yearEnd: at(1, 4, 2027), transactions: Object.entries(under(updates, "transactions/")).map(([id, t]) => ({ ...t, id })),
      opening: { a: { account: "investments", amount: 90000 }, b: { account: "accruedIncome", amount: 4700, head: "inc:F.D. Interest Received" } },
    });
    assert.deepEqual([older.surplus, next.surplus, next.balances.get("investments").closing], [4700, 1767, 0]);
  });
});

describe("open again", () => {
  const g = fd("g1", 100000, { startDate: at(1, 4, 2024), fundId: "sf" });
  const chart = { funds: { sf: { name: "Sinking Fund" } } };
  const closed = closingUpdates(
    { fd: g, date: at(1, 10, 2025), received: 110680.88, counted: 7185.9, tds: 300, entered: false, money: { paymentMethod: "bank", bankId: null, paymentRef: null } },
    context(chart),
  ).updates;
  const transactions = Object.entries(under(closed, "transactions/")).map(([id, t]) => ({ ...t, id }));
  const journals = under(closed, "financialYears/y/journals/");
  const now = { ...g, status: "closed", closedOn: at(1, 10, 2025), closedWith: closed["societies/s/fds/g1/closedWith"] };
  it("finds what was entered with “Closed”, by the ids kept or by its wording", () => {
    const other = { ...transactions[0], id: "x", date: at(2, 10, 2025) };
    [now, { ...now, closedWith: undefined }].forEach((f) => {
      const found = enteredWithEnd(f, { transactions: [...transactions, other], journals, fds: [f] });
      assert.deepEqual([found.entries.length, found.journals.length, found.renewedAs], [2, 2, null]);
      const updates = reopenUpdates(f, found, { societyId: "s", yearId: "y", takeOut: true });
      assert.deepEqual(Object.keys(updates).filter((k) => updates[k] === null).length, 6);
      assert.equal(updates["societies/s/fds/g1/status"], "active");
      assert.equal(Object.keys(reopenUpdates(f, found, { societyId: "s", yearId: "y", takeOut: false })).length, 3);
    });
  });
  it("takes back a renewal with its new deposit", () => {
    const { updates } = renewalUpdates(
      { fd: g, date: at(1, 10, 2025), interest: 3000, amount: 103000, number: "N", rate: 7, maturityDate: at(1, 10, 2026) }, context(chart),
    );
    const [newId] = Object.keys(under(updates, "societies/s/fds/")).filter((k) => !k.startsWith("g1"));
    const made = { ...updates[`societies/s/fds/${newId}`], id: newId };
    [{ closedWith: updates["societies/s/fds/g1/closedWith"] }, {}].forEach((more) => {
      const f = { ...g, status: "closed", closedOn: at(1, 10, 2025), ...more };
      const found = enteredWithEnd(f, { transactions: [], journals: under(updates, "financialYears/y/journals/"), fds: [f, made] });
      assert.equal(found.renewedAs?.id, newId);
      assert.equal(reopenUpdates(f, found, { societyId: "s", yearId: "y", takeOut: true })[`societies/s/fds/${newId}`], null);
    });
  });
});

describe("a new deposit", () => {
  const typed = { number: "Q-1", bank: "Sample Bank", start: "01/04/2025", maturity: "01/04/2026", amount: 100000, rate: 7 };
  it("asks where its interest goes, and keeps the answer", () => {
    assert.match(newDepositProblem({ ...typed, payout: "" }, []), /added to the F\.D\. or paid into the bank/);
    assert.equal(newDepositProblem({ ...typed, payout: "payout" }, []), "");
    assert.equal(newDepositRecord({ ...typed, payout: "payout", fundId: "sf" }).payout, "payout");
    assert.equal(newDepositRecord({ ...typed, payout: "payout", fundId: "sf" }).fundId, "sf");
    assert.equal(newDepositRecord(typed).payout, "cumulative");
  });
  it("asks about a rate no bank gives", () => {
    assert.equal(highRateQuestion(9.5), "");
    assert.match(highRateQuestion(25), /Is it right/);
  });
});
