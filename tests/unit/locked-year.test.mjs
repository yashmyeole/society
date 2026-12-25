// A year prints the same after it is locked as before it, whatever changes
// outside it afterwards (src/lib/lockedYear.ts). All names and amounts are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { accountLedger, balanceSheetTotal, chartOfYear, chartSnapshot, fdsOfBooks, fixedDeposits, headKey } from "../../src/lib/accounts.ts";
import { agreementPaper } from "../../src/lib/agreements.ts";
import { assetRegister, costsOf, movementOf, ratesOf } from "../../src/lib/assets.ts";
import { auditIndexPaper } from "../../src/lib/auditFile.ts";
import { reconciliationsOn } from "../../src/lib/bankYear.ts";
import { carriedFromRecords, openingFields } from "../../src/lib/carryForward.ts";
import { interestAdded } from "../../src/lib/fdInterest.ts";
import { accountsToPrint, buildFinalStatements, statementTable } from "../../src/lib/finalStatements.ts";
import { membersOfYear as membersOfLock } from "../../src/lib/lockedMembers.ts";
import { bankOfBooks, lastYearShown, snapshotForLock, societyOfBooks } from "../../src/lib/lockedYear.ts";
import { getFinancialYearRange, normaliseInterest } from "../../src/lib/memberDues.ts";
import { duesByKind, duesInOneAmount } from "../../src/lib/membersContribution.ts";
import { normaliseSociety } from "../../src/lib/society.ts";
import { societyRecords } from "../../src/lib/societyRecords.ts";
import { cleanValue, prepareUpdates } from "../../src/lib/updatePaths.ts";
import { accountsOfYear, statementsOfYear } from "../../src/lib/yearBooks.ts";
import { reportsOfYear } from "../../src/lib/yearChecks.ts";
import { chargesToMembers, duesKindsTable, memberAccountTables, membersContributionTable, membersDuesTable, membersOfYear, scheduleTables } from "../../src/lib/yearEndReport.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const NOW = at(1, 9, 2025);
const DUES = "Member Contribution A/C";
const paid = (id, memberId, date, amount, more = {}) => ({
  id, date, amount, transactionType: "income", type: "credit", memberId, memberName: "", incomeType: DUES, paymentMethod: "upi", receiptNumber: id, ...more,
});
const spent = (id, date, amount, expenseType, more = {}) => ({ id, date, amount, transactionType: "expense", type: "debit", expenseType, paymentMethod: "upi", ...more });
const adjust = (date, lines, more = {}) => ({ date, narration: "Adjustment", lines: lines.map(([account, debit, credit]) => ({ account, debit, credit })), ...more });
const CHEQUE = { paymentMethod: "cheque" };
const demands = {
  h1: { name: "Maintenance", frequency: "yearly", mode: "same", amount: 7000, incomeHead: DUES, order: 0 },
  h2: { name: "Sinking Fund", frequency: "yearly", mode: "same", amount: 300, incomeHead: DUES, order: 1 },
};

/** Three years of a small society; the middle one is to be locked. */
function records() {
  const chart = {
    funds: { sf: { name: "Sinking fund", kind: "sinking" } },
    heads: { [headKey("demand", "Sinking Fund")]: "fund:sf" },
    custom: {
      pump: { name: "Water pump", side: "asset", fixed: true, rate: 15, createdAt: 1 },
      land: { name: "Land & building", side: "asset", fixed: true, rate: 0, createdAt: 2 },
    },
  };
  const society = { name: "Demo Society", address: "1 Sample Road", registrationNo: "X/1", state: "Maharashtra" };
  const register = { shares: 10, shareValue: 50 };
  const members = [
    { id: "a", name: "Asha Demo", wing: "A", flatNumber: "1", register },
    { id: "b", name: "Bharat Demo", wing: "A", flatNumber: "2", register },
  ];
  const fds = { f: { bank: "First Sample Bank", number: "41", principal: 30000, rate: 7, startDate: at(1, 7, 2022), maturityDate: at(1, 7, 2027), payout: "cumulative", status: "active" } };
  const older = {
    id: "one", year: "2023-2024", createdAt: 1, cashOpeningBalance: 100, bankOpeningBalance: 6000, demands,
    openingBalances: {
      o1: { account: "custom:pump", amount: 20000 },
      o2: { account: "custom:land", amount: 700000 },
      o3: { account: "shareCapital", amount: 1000 },
      o4: { account: "investments", amount: 30000 },
    },
    assetCosts: { "custom:pump": 40000, "custom:land": 700000 },
    depreciationRates: { "custom:pump": 25 },
    journals: {
      depreciation: adjust(at(31, 3, 2024), [["exp:Depreciation", 5000, 0], ["custom:pump", 0, 5000]]),
      grown: adjust(at(31, 3, 2024), [["investments", 3700, 0], ["inc:F.D. Interest", 0, 3700]], { fdId: "f", preset: "fd-accrual" }),
    },
    brs: { "2024-03": { balance: 6000 } },
  };
  const olderEntries = [
    paid("1", "a", at(10, 5, 2023), 7300),
    paid("2", "b", at(28, 3, 2024), 7100, { ...CHEQUE, chequeNumber: "77", clearedOn: at(3, 4, 2024) }),
    spent("3", at(20, 5, 2023), 9100, "Salary"),
    spent("4", at(30, 3, 2024), 640, "Printing & Stationary", { ...CHEQUE, chequeNumber: "12" }),
  ];
  let n = 0;
  const carried = openingFields(carriedFromRecords({ chart, year: older, members, transactions: olderEntries, legacyOpening: {} }, "2024-2025", NOW), () => `k${++n}`);
  const year = {
    id: "two", year: "2024-2025", createdAt: 2, demands, openingFrom: "one", ...carried, depreciationRates: undefined,
    // Entered in Adjustments, not on the Assets page: the costs aren't saved with it.
    journals: {
      dep: adjust(at(31, 3, 2025), [["exp:Depreciation", 3750, 0], ["custom:pump", 0, 3750]]),
      grown: adjust(at(31, 3, 2025), [["investments", 2500, 0], ["inc:F.D. Interest", 0, 2500]], { fdId: "f", preset: "fd-accrual" }),
    },
    brs: { "2025-03": { balance: 5000 } },
  };
  const entries = [paid("5", "a", at(10, 5, 2024), 7300), spent("6", at(20, 5, 2024), 9400, "Salary")];
  const next = { id: "three", year: "2025-2026", createdAt: 3, demands };
  return { society, chart, fds, members, older, olderEntries, year, entries, next };
}

/** As the database gives it back: without what is empty. */
const stored = (value) => {
  if (Array.isArray(value)) return value.length ? value.map(stored) : undefined;
  if (!value || typeof value !== "object") return value ?? undefined;
  const kept = Object.entries(value).map(([k, v]) => [k, stored(v)]).filter(([, v]) => v !== undefined);
  return kept.length ? Object.fromEntries(kept) : undefined;
};

const toLock = (r) => ({
  society: normaliseSociety(r.society),
  chart: r.chart,
  fds: r.fds,
  members: r.members,
  year: r.year,
  transactions: r.entries,
  legacyOpening: {},
  previousYear: r.older || null,
  previousTransactions: r.olderEntries,
  previousLegacyOpening: {},
  earlierYears: r.older ? [{ year: r.older, entries: r.olderEntries }] : [],
  societyYears: r.older ? [r.older, r.year] : [r.year],
});
/** What layout.tsx saves with "Lock year". */
const locked = (r) => {
  const { chartSnapshot: snapshot } = Object.values(prepareUpdates({ "financialYears/two": { chartSnapshot: cleanValue(snapshotForLock(toLock(r), NOW)) } }))[0];
  return { ...r, year: { ...r.year, lock: { lockedAt: NOW }, chartSnapshot: stored(snapshot) } };
};

/** Everything "Print all" has, as the page of the final accounts puts it together. */
function printed(r) {
  const { year, older, entries } = r;
  const chart = chartOfYear(year, r.chart);
  const members = membersOfLock(year, r.members);
  const { statements, demands: heads } = statementsOfYear(year, r.members, entries);
  const accounts = accountsOfYear(year, entries, { statements, demands: heads }, chart, NOW);
  const lastMembers = older && statementsOfYear(older, members, r.olderEntries);
  const books = older ? accountsOfYear(older, r.olderEntries, lastMembers, chartOfYear(older, r.chart), NOW) : null;
  const previous = lastYearShown({ year, previousYear: older, books, statements, chart, now: NOW });
  const rates = ratesOf(chart, year, older);
  const today = fixedDeposits(r.fds);
  const fds = fdsOfBooks(chart, today);
  const society = societyOfBooks(chart, normaliseSociety(r.society));
  const range = getFinancialYearRange(year.year);
  const earlierYears = older ? [{ year: older, entries: r.olderEntries }] : [];
  const data = {
    society: normaliseSociety(r.society), year, previousYear: older || null, members, transactions: entries, yearEntries: entries, previousTransactions: r.olderEntries, earlierYears,
    demands: heads, interest: normaliseInterest(null), statements, fds: today, chart: r.chart,
  };
  const heading = { society: society.name, yearLabel: year.year, start: range.start, asOf: accounts.asOf };
  const people = membersOfYear(statements.values(), year.year);
  const final = buildFinalStatements({
    accounts, previous: previous ? { label: older?.year || "", accounts: previous } : null, year, transactions: entries, statements, demands: heads, chart, rates, members, fds,
  });
  return {
    accounts,
    final,
    checks: reportsOfYear(data, chart, accounts, rates, NOW).checks,
    tables: {
      statements: [final.rp, final.ie, final.bs].map((s) => statementTable(s, { ...society, name: society.name })),
      trial: accounts.trial,
      schedules: scheduleTables({
        accounts, chart, fds, rates, members, ...heading,
        fdInterest: interestAdded(fds, year, older, chart),
        costs: costsOf(accounts, assetRegister(accounts, chart, rates).map((a) => a.account), year, older, previous),
        banks: reconciliationsOn(data, chart, range.start, range.end - 1),
      }),
      dues: membersDuesTable(people, true, heading, duesInOneAmount(accounts)),
      contribution: membersContributionTable(people, true, heading, chargesToMembers(accounts, chart), duesInOneAmount(accounts)),
      kinds: duesKindsTable(duesByKind(accounts, statements, heads), heading),
      memberAccounts: memberAccountTables(people, heading),
      ledgers: accountsToPrint(accounts).map((a) => [a.name, accountLedger(accounts, a.id, chart).rows.map((x) => [x.posting.narration, x.debit, x.credit, x.balance, x.others])]),
      front: [agreementPaper({ data, chart, accounts, previous, now: NOW }), auditIndexPaper({ data, chart, accounts, records: societyRecords(r.chart) })],
    },
  };
}
const schedule = (p, sheet) => p.tables.schedules.find((t) => t.sheet === sheet);
const lastYearColumn = (p) => [...p.final.ie.left.rows, ...p.final.ie.right.rows].flatMap((row) => row.previous ?? []);

/** The society's setup, its register, the older year and the next one, all changed after the lock. */
const changedSince = (r) => ({
  ...r,
  society: { name: "New Demo Society", address: "2 Other Road", registrationNo: "X/2", state: "Maharashtra", gstin: "G1" },
  chart: {
    ...r.chart,
    heads: { ...r.chart.heads, [headKey("expense", "Salary")]: "fund:sf" },
    funds: { sf: { name: "Sinking and repairs fund" } },
    custom: { ...r.chart.custom, pump: { ...r.chart.custom.pump, name: "Old pump", rate: 40 }, tank: { name: "Water tank", side: "asset", fixed: true, rate: 5, createdAt: 3 } },
  },
  fds: { ...r.fds, f: { ...r.fds.f, rate: 9, number: "42" }, g: { ...r.fds.f, number: "50" } },
  members: [{ ...r.members[0], name: "Charu Demo", register: { shares: 5, shareValue: 50 } }],
  older: r.older && {
    ...r.older,
    year: r.older.year,
    cashOpeningBalance: 900,
    openingBalances: { ...r.older.openingBalances, o1: { account: "custom:pump", amount: 21000 } },
    depreciationRates: { "custom:pump": 10 },
    assetCosts: { "custom:pump": 45000 },
    journals: {},
    memberDues: { a: { openingDue: 700 } },
  },
  olderEntries: [...r.olderEntries.slice(1).map((t) => ({ ...t, amount: t.amount + 60 })), spent("9", at(29, 3, 2024), 510, "Water Bill", CHEQUE)],
  next: { ...r.next, openingBalances: { x: { account: "custom:pump", amount: 5 } } },
});

describe("a finished year that is locked", () => {
  const before = records();
  const open = printed(before);
  const after = locked(before);
  it("has something of everything to print", () => {
    assert.deepEqual(open.tables.schedules.slice(0, 4).map((t) => t.sheet), ["Members shares", "Funds", "Fixed assets", "Fixed deposits"]);
    assert.ok(JSON.stringify(open.tables.schedules[4]).includes("640"), "a cheque of the year before in the bank reconciliation");
    assert.ok(lastYearColumn(open).length > 5);
    const assets = schedule(open, "Fixed assets");
    assert.deepEqual(assets.rows.map((r) => [r[0], r[1], ...r.slice(-2)]), [["Water pump", "25%", 40000, 28750], ["Land & building", "None", 700000, 0]]);
  });
  it("prints the same, line for line", () => {
    assert.deepEqual(printed(after).tables, open.tables);
  });
  it("goes on printing it when the society's setup, the older year and the next one change", () => {
    const { tables } = printed(changedSince(after));
    Object.keys(open.tables).forEach((part) => assert.deepEqual(tables[part], open.tables[part], part));
  });
  it("… and when the older year is deleted", () => {
    assert.deepEqual(printed({ ...after, older: null, olderEntries: [] }).tables, open.tables);
  });
  it("would print otherwise without what is kept", () => {
    const old = structuredClone(after);
    delete old.year.chartSnapshot.audited.outside;
    const { tables } = printed(changedSince(old));
    ["statements", "schedules", "front"].forEach((part) => assert.notDeepEqual(tables[part], open.tables[part], part));
  });
  it("keeps what last year did to each asset, for the property register", () => {
    const { year } = after;
    const last = lastYearShown({ year, previousYear: null, books: null, statements: new Map(), chart: chartOfYear(year, {}), now: NOW });
    assert.deepEqual(movementOf(last, "custom:pump"), { opening: 20000, added: 0, depreciation: 5000, less: 0, closing: 15000 });
  });
  const withBank = (r, bankName, bankAccountNumber) => ({ ...r, society: { ...r.society, bankName, bankAccountNumber } });
  const named = (r) => {
    const { name, bankName, bankAccountNumber } = bankOfBooks(chartOfYear(r.year, r.chart), normaliseSociety(r.society));
    return [name, bankName, bankAccountNumber];
  };
  it("goes on naming the bank its only account was with, when the society has gone to another", () => {
    const moved = (r) => withBank(changedSince(r), "Second Demo Bank", "0002");
    const today = ["New Demo Society", "Second Demo Bank", "0002"];
    const kept = locked(withBank(before, "First Sample Bank", ""));
    assert.deepEqual(named(moved(kept)), ["New Demo Society", "First Sample Bank", ""], "only the bank, and never the number of another one");
    delete kept.year.chartSnapshot.audited.outside.bank;
    assert.deepEqual(named(moved(kept)), today, "locked before the bank was kept");
    assert.deepEqual(named(moved(after)), today, "none was entered on the day of the lock");
    assert.deepEqual(named(moved(before)), today, "not locked");
  });
  it("shows the number or the name of the same bank that was entered only after the lock", () => {
    const bankAfter = (...atTheLock) => named(withBank(locked(withBank(before, ...atTheLock)), "First Sample Bank", "0001")).slice(1);
    assert.deepEqual(bankAfter("First Sample Bank", ""), ["First Sample Bank", "0001"]);
    assert.deepEqual(bankAfter("", "0001"), ["First Sample Bank", "0001"]);
  });
  it("keeps little", () => {
    assert.ok(JSON.stringify(after.year.chartSnapshot.audited.outside).length < 4000);
  });
  it("gives the year after it the original costs", () => {
    const { accounts } = printed(after);
    assert.deepEqual(costsOf(accounts, ["custom:pump", "custom:land"], {}, after.year, accounts), { "custom:pump": 40000, "custom:land": 700000 });
  });
  it("shows when the bank passed a cheque of the year before, marked later", () => {
    const marked = { ...after, olderEntries: after.olderEntries.map((t) => (t.id === "4" ? { ...t, clearedOn: at(9, 6, 2025) } : t)) };
    assert.deepEqual(printed(marked).tables, open.tables);
    const [{ recon }] = reconciliationsOn({ year: marked.year, transactions: marked.entries, previousTransactions: marked.olderEntries }, chartOfYear(marked.year, {}), at(1, 4, 2024), at(1, 4, 2025) - 1);
    assert.equal(recon.unpresented[0].clearedOn, at(9, 6, 2025));
  });
});

describe("the number of shares on a balance sheet that is locked", () => {
  const withShares = (...registers) => {
    const r = records();
    return { ...r, members: r.members.map((m, i) => ({ ...m, register: registers[i] })) };
  };
  const issued = (r) => printed(r).final.bs.left.rows.find((row) => row.label.startsWith("Issued")).label;
  it("stays away when the shares don't all have the same value", () => {
    const r = withShares({ shares: 10, shareValue: 700 }, { shares: 10, shareValue: 300 });
    assert.equal(issued(r), "Issued and paid up");
    assert.equal(issued(locked(r)), "Issued and paid up");
  });
  it("stays when they do", () => {
    const r = withShares({ shares: 10, shareValue: 500 }, { shares: 10, shareValue: 500 });
    assert.equal(issued(r), "Issued and paid up: 20 shares of ₹50 each");
    assert.equal(issued(locked(r)), "Issued and paid up: 20 shares of ₹50 each");
  });
});

describe("last year's column of a year whose opening figures were typed", () => {
  const typed = () => {
    const r = records();
    r.year = { ...r.year, openingFrom: undefined, createdAt: 1, openingBalances: { ...r.year.openingBalances, s: { account: "generalFund", amount: 698000 } } };
    // Added later, and only two entries of it so far.
    r.older = { id: "one", year: "2023-2024", createdAt: 9 };
    r.olderEntries = [spent("1", at(5, 5, 2023), 1234, "Salary"), paid("2", "", at(6, 5, 2023), 4321, { incomeType: "Bank Interest" })];
    return r;
  };
  it("stays empty after the lock, also when the older year is completed", () => {
    const r = typed();
    const open = printed(r);
    assert.deepEqual(lastYearColumn(open), []);
    const after = locked(r);
    assert.deepEqual(printed(after).tables, open.tables);
    after.olderEntries.push(spent("3", at(7, 5, 2023), 640, "Water Bill"));
    assert.deepEqual(printed(after).tables, open.tables);
  });
  it("stays empty when there was no older year at the time", () => {
    const r = typed();
    const [older, olderEntries] = [r.older, r.olderEntries];
    const alone = { ...r, older: null, olderEntries: [] };
    const open = printed(alone);
    assert.deepEqual(printed({ ...locked(alone), older, olderEntries }).tables, open.tables);
  });
  it("is there as in the live version in a year locked under it", () => {
    const r = typed();
    const live = { ...chartSnapshot(r.chart), defaults: 3 };
    assert.ok(lastYearColumn(printed({ ...r, year: { ...r.year, lock: { lockedAt: NOW }, chartSnapshot: live } })).includes(1234));
  });
  it("shows the older books while it isn't known that they were typed", () => {
    const r = records();
    r.year = { ...r.year, openingFrom: undefined, createdAt: 1 };
    r.older = { ...r.older, createdAt: 9 };
    r.olderEntries[2].amount += 500;
    assert.ok(lastYearColumn(printed(r)).includes(9600));
    r.year.openingFrom = "typed";
    assert.deepEqual(lastYearColumn(printed(r)), []);
  });
});

describe("the total of a balance sheet with a deficit", () => {
  it("is the printed one everywhere", () => {
    const r = records();
    r.year.journals.unpaid = adjust(at(31, 3, 2025), [["exp:Repair & Maintenance", 810000, 0], ["payables", 0, 810000]]);
    const { accounts, final, checks } = printed(r);
    assert.ok(accounts.surplus < -700000);
    assert.notEqual(accounts.totalAssets, final.bs.left.total);
    assert.equal(balanceSheetTotal(accounts), final.bs.left.total);
    assert.equal(balanceSheetTotal(accounts), final.bs.right.total);
    assert.ok(checks.find((c) => c.id === "sides").detail.includes(final.bs.left.total.toLocaleString("en-IN")));
  });
});
