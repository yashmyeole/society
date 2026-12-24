// This year's provisions (src/lib/provisions.ts): the lines of the form, where
// each stands in the balance sheet, what is saved, and what the payment does
// the year after. Every name and amount is made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { accountInfo, buildAccounts, closingAsOpening, headKey, unpaidOfLastYear } from "../../src/lib/accounts.ts";
import { BAD_DEBTS, BAD_DEBTS_FUND } from "../../src/lib/badDebts.ts";
import { buildFinalStatements, lastYearExpenditure } from "../../src/lib/finalStatements.ts";
import {
  alreadyThisYear,
  missingProvisions,
  provisionOf,
  provisionPlaces,
  provisionProblem,
  provisionRows,
  provisionUpdates,
  usualPlace,
} from "../../src/lib/provisions.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const AUDIT = "Audit Fee & A/C Fee";
const TO_AUDIT = `payables|exp:${AUDIT}`;
const NEW_RESERVE = `new:${BAD_DEBTS_FUND}`;
const CHART = {
  funds: { sf: { name: "Sinking fund", kind: "sinking" } },
  custom: { tank: { name: "Water tanker bill", side: "liability", group: "Current liabilities" }, loan: { name: "Loan", side: "liability" } },
};
/** Last year's printed account, as typed. */
const FIGURES = {
  [headKey("expense", "Repair & Maintenance")]: 900,
  [headKey("expense", "Provision Audit Fee")]: 610,
  [headKey("expense", "Provision A/C fee")]: 430,
  [headKey("expense", "Provision Education")]: 70,
  [headKey("expense", "Provision Sinking Fund")]: 2200,
};
let n = 0;
const pay = (expenseType, amount, date = at(10, 6, 2020)) => ({ id: `t${++n}`, date, amount, expenseType, transactionType: "expense", type: "debit", paymentMethod: "bank" });
const books = ({ transactions = [], journals = {}, opening = {}, chart = CHART, figures = FIGURES, start = 2020, now = at(1, 5, 2026) } = {}) => {
  const year = { year: `${start}-${start + 1}`, bankOpeningBalance: 9000, openingBalances: opening, journals, lastYearFigures: figures };
  const accounts = buildAccounts({ yearStart: at(1, 4, start), yearEnd: at(1, 4, start + 1), now, bankOpening: 9000, cashOpening: 0, transactions, statements: new Map(), demands: [], chart, opening, journals });
  const input = { accounts, year, transactions, statements: new Map(), demands: [], chart };
  const statements = buildFinalStatements(input);
  assert.equal(accounts.totalAssets, accounts.totalLiabilities, "the balance sheet agrees");
  for (const s of [statements.bs, statements.ie]) assert.equal(s.left.total, s.right.total, s.name);
  const row = (side, label) => {
    const r = side.rows.find((x) => x.label === label);
    return r && [r.previous ?? 0, r.inner ?? r.amount ?? 0];
  };
  return { accounts, input, expenditure: (l) => row(statements.ie.left, l), liability: (l) => row(statements.bs.left, l), statements };
};
const rowsOf = (b, journals = {}, chart = CHART) =>
  provisionRows({ chart, journals, lastYear: lastYearExpenditure(b.input), opening: b.input.year.openingBalances });
const save = (rows, { journals = {}, chart = CHART } = {}) => {
  let k = Object.keys(journals).length;
  return provisionUpdates({ societyId: "s", yearId: "y", date: at(31, 3, 2021), chart, journals, rows, newKey: () => `k${++k}`, byEmail: "a@example.com", now: 5 });
};
/** The saved updates put into the records. */
const applied = (updates, journals = {}, chart = CHART) => {
  const out = { journals: { ...journals }, chart: { ...chart, funds: { ...chart.funds } } };
  Object.entries(updates).forEach(([path, value]) => {
    const id = path.split("/").pop();
    if (path.includes("/funds/")) out.chart.funds[id] = value;
    else if (value) out.journals[id] = value;
    else delete out.journals[id];
  });
  return out;
};
const fill = (rows, amounts) => rows.map((r) => (r.name in amounts ? { ...r, amount: amounts[r.name] } : r));
const AMOUNTS = { "Provision Audit Fee": 640, "Provision A/C fee": 450, "Provision Education": 75, "Provision Sinking Fund": 2300 };

describe("the form of this year's provisions", () => {
  it("lists last year's provisions with their figures and where each one goes", () => {
    const rows = rowsOf(books());
    assert.deepEqual(rows.map((r) => [r.name, r.lastYear, r.amount, r.place]), [
      ["Provision A/C fee", 430, 0, TO_AUDIT],
      ["Provision Audit Fee", 610, 0, TO_AUDIT],
      ["Provision Education", 70, 0, "payables|exp:Education Fund"],
      ["Provision Sinking Fund", 2200, 0, "fund:sf"],
      [BAD_DEBTS, 0, 0, NEW_RESERVE],
    ]);
  });

  it("offers the audit fee, education fund, sinking fund and bad debts when last year had none", () => {
    const rows = rowsOf(books({ figures: null }), {}, {});
    assert.deepEqual(rows.map((r) => [r.name, r.place]), [
      [AUDIT, TO_AUDIT],
      ["Education Fund", "payables|exp:Education Fund"],
      ["Transfer to Sinking fund", "new:Sinking fund"],
      [BAD_DEBTS, NEW_RESERVE],
    ]);
  });

  it("shows what is entered already, a bill not yet paid and a transfer to a fund too", () => {
    const journals = {
      a: { date: 1, createdAt: 1, narration: "", preset: "outstanding", reverseNextYear: true, lines: [{ account: "exp:Electric Bill", debit: 90, credit: 0 }, { account: "payables", debit: 0, credit: 90 }] },
      b: { date: 1, createdAt: 2, narration: "", preset: "to-fund", lines: [{ account: "exp:Transfer to Sinking fund", debit: 40, credit: 0 }, { account: "fund:sf", debit: 0, credit: 40 }] },
      c: { date: 1, createdAt: 3, narration: "", preset: "depreciation", lines: [{ account: "exp:Depreciation", debit: 30, credit: 0 }, { account: "fixedAssets", debit: 0, credit: 30 }] },
      d: { date: 1, createdAt: 4, narration: "", preset: "prepaid", lines: [{ account: "prepaid", debit: 20, credit: 0 }, { account: "exp:Insurance", debit: 0, credit: 20 }] },
    };
    const rows = rowsOf(books({ figures: null, journals }), journals);
    assert.deepEqual(rows.map((r) => [r.id, r.name, r.amount, r.place]), [
      ["a", "Electric Bill", 90, "payables|exp:Electric Bill"],
      ["b", "Transfer to Sinking fund", 40, "fund:sf"],
      ["", AUDIT, 0, TO_AUDIT],
      ["", "Education Fund", 0, "payables|exp:Education Fund"],
      ["", BAD_DEBTS, 0, NEW_RESERVE],
    ]);
  });

  it("finds the usual place of a provision by its name", () => {
    const place = (name, chart = CHART, opening) => usualPlace(name, chart, opening);
    assert.equal(place("Provision for Electric bill"), "payables|exp:Electric Bill");
    assert.equal(place("Water Bill payable"), "payables|exp:Water Bill");
    assert.equal(place("Accounting charges"), TO_AUDIT);
    assert.equal(place("water tanker bill"), "custom:tank", "last year's own item under the same heading");
    assert.equal(place("Lift painting bill"), "payables|exp:Lift painting bill");
    assert.equal(place("Provision for reserve fund"), "reserveFund");
    assert.equal(place("Provision Major Repair Fund"), "new:Major repairs fund");
    assert.equal(place("Provision Sinking Fund", {}), "new:Sinking fund");
    const withEducation = { funds: { ed: { name: "Education and training fund" } } };
    assert.equal(place("Provision Education", withEducation), "fund:ed");
    const owed = { x: { account: "payables", amount: 5, head: "exp:Education Fund" } };
    assert.equal(place("Provision Education", withEducation, owed), "payables|exp:Education Fund", "in the row it had last year");
    const sent = { funds: { ed: { name: "Training" } }, heads: { [headKey("expense", "Education Fund")]: "fund:ed" } };
    assert.equal(place("Provision Education", sent), "fund:ed", "where the society sends its payments");
  });

  it("every place the form can show is among the choices", () => {
    ["Provision Audit Fee", "Provision Sinking Fund", "Lift painting bill", "Provision for reserve fund", "Water tanker bill"].forEach((name) => {
      [CHART, {}].forEach((chart) => {
        const usual = usualPlace(name, chart);
        const all = provisionPlaces(name, chart, usual, usual).flatMap((g) => g.places.map((p) => p.place));
        assert.ok(all.includes(usual), `${name}: ${usual}`);
        assert.equal(new Set(all).size, all.length, "none twice");
      });
    });
  });
});

describe("a provision in the final accounts", () => {
  const journals = applied(save(fill(rowsOf(books()), AMOUNTS)).updates).journals;

  it("stands beside last year's figure, and in the balance sheet as owed or in its fund", () => {
    const opening = { a: { account: "payables", amount: 1040, head: `exp:${AUDIT}` }, s: { account: "fund:sf", amount: 5000 } };
    const b = books({ journals, opening, transactions: [pay(AUDIT, 1040)] });
    assert.deepEqual(b.expenditure("To Provision Audit Fee"), [610, 640]);
    assert.deepEqual(b.expenditure("To Provision Sinking Fund"), [2200, 2300]);
    assert.equal(b.expenditure(`To ${AUDIT}`), undefined, "last year's fee paid is no expense of this year");
    assert.deepEqual(b.liability(`${AUDIT} payable`), [1040, 1090], "both fees in the row they had last year");
    assert.deepEqual(b.liability("Education Fund payable"), [0, 75]);
    assert.equal(b.accounts.balances.get("fund:sf").closing, -7300);
    assert.equal(b.accounts.surplus, -3465);
    assert.equal(b.accounts.balances.get("bank").closing, 9000 - 1040, "no money moves");
    assert.ok(!b.statements.rp.right.rows.some((r) => /Provision/.test(r.label)));
  });

  it("is cleared by its payment the year after, which is then no expense again", () => {
    const b = books({ journals });
    const items = closingAsOpening(b.accounts, journals);
    assert.deepEqual(
      items.map((o) => [o.account, o.amount, o.head]).sort((x, y) => x[1] - y[1]),
      [["payables", 75, "exp:Education Fund"], ["payables", 450, `exp:${AUDIT}`], ["payables", 640, `exp:${AUDIT}`], ["fund:sf", 2300, null]],
    );
    const opening = Object.fromEntries(items.map((o, i) => [`o${i}`, o]));
    const next = books({ start: 2021, opening, transactions: [pay(AUDIT, 1200, at(5, 7, 2021)), pay("Education Fund", 75, at(5, 7, 2021))] });
    assert.deepEqual(next.accounts.expenditure.map((l) => [l.label, l.amount]), [[AUDIT, 110]], "only what is paid above the provision");
    assert.deepEqual(next.accounts.unpaid.map((u) => [u.head, u.own, u.left]), [[AUDIT, false, 0], ["Education Fund", false, 0]]);
  });

  it("a name that is no usual head is offered for its payment", () => {
    const { updates } = save([{ id: "", name: "Provision for lift painting", amount: 300, lastYear: 0, place: usualPlace("Provision for lift painting", CHART) }]);
    const saved = applied(updates).journals;
    const b = books({ journals: saved });
    assert.deepEqual(b.liability("Provision for lift painting"), [0, 300]);
    const opening = Object.fromEntries(closingAsOpening(b.accounts, saved).map((o, i) => [`o${i}`, o]));
    const { items } = unpaidOfLastYear({ chart: CHART, opening, journals: {}, transactions: [] });
    assert.deepEqual(items.map((u) => [u.head, u.own, u.left]), [["Provision for lift painting", true, 300]]);
  });

  it("says so when last year's amount is still unpaid as well", () => {
    const opening = { a: { account: "payables", amount: 1040, head: `exp:${AUDIT}` }, t: { account: "custom:tank", amount: 60 } };
    const tank = applied(save([{ id: "", name: "Water tanker bill", amount: 80, lastYear: 0, place: "custom:tank" }], { journals }).updates, journals).journals;
    const texts = books({ journals: tank, opening }).accounts.checks.map((c) => c.text).filter((t) => /unpaid twice/.test(t));
    assert.equal(texts.length, 2);
    assert.match(texts[0], /₹1,040\.00 from last year and ₹1,090\.00 for this year/);
    assert.match(texts[1], /₹60\.00 from last year and ₹80\.00 for this year/);
  });
});

describe("saving the provisions", () => {
  it("writes one adjustment each on the last day, and nothing for an empty line", () => {
    const rows = fill(rowsOf(books()), { "Provision Audit Fee": 640, "Provision Sinking Fund": 2300 });
    const { updates, changed } = save(rows);
    assert.deepEqual(changed, [{ name: "Provision Audit Fee", before: 0, after: 640 }, { name: "Provision Sinking Fund", before: 0, after: 2300 }]);
    assert.deepEqual(updates["financialYears/y/journals/k1"], {
      date: at(31, 3, 2021), createdAt: 6, narration: "Provision Audit Fee for the year", preset: "provision", reverseNextYear: true, byEmail: "a@example.com",
      lines: [{ account: "exp:Provision Audit Fee", debit: 640, credit: 0 }, { account: "payables", debit: 0, credit: 640, head: `exp:${AUDIT}` }],
    });
    assert.equal(updates["financialYears/y/journals/k2"].reverseNextYear, false);
    assert.equal(Object.keys(updates).length, 2);
  });

  it("sets up a fund that isn't there yet, once", () => {
    const rows = [
      { id: "", name: "Transfer to Sinking fund", amount: 100, lastYear: 0, place: "new:Sinking fund" },
      { id: "", name: "Sinking fund, second part", amount: 50, lastYear: 0, place: "new:Sinking fund" },
    ];
    const { updates } = save(rows, { chart: {} });
    const { chart, journals } = applied(updates, {}, {});
    assert.deepEqual(Object.values(chart.funds), [{ name: "Sinking fund", kind: "sinking", createdAt: 5 }]);
    const [id] = Object.keys(chart.funds);
    assert.equal(books({ journals, chart, figures: null }).accounts.balances.get(`fund:${id}`).closing, -150);
    assert.equal(accountInfo(`fund:${id}`, chart).name, "Sinking fund");
  });

  it("changes, moves and takes out what is there, and keeps its date and wording", () => {
    const journals = {
      a: { date: 77, createdAt: 1, narration: "March bill", preset: "outstanding", reverseNextYear: true, lines: [{ account: "exp:Electric Bill", debit: 90, credit: 0 }, { account: "payables", debit: 0, credit: 90 }] },
      b: { date: 78, createdAt: 2, narration: "Sinking", preset: "provision", reverseNextYear: false, lines: [{ account: "exp:Provision Sinking Fund", debit: 40, credit: 0 }, { account: "fund:sf", debit: 0, credit: 40 }] },
    };
    const rows = rowsOf(books({ journals }), journals);
    assert.deepEqual(save(rows, { journals }), { updates: {}, changed: [] }, "nothing changed, nothing written");
    const edited = rows.map((r) => (r.id === "a" ? { ...r, amount: 95 } : r.id === "b" ? { ...r, amount: 0 } : r));
    const { updates } = save(edited, { journals });
    assert.equal(updates["financialYears/y/journals/b"], null);
    const a = updates["financialYears/y/journals/a"];
    assert.deepEqual([a.date, a.narration, a.preset, a.reverseNextYear], [77, "March bill", "outstanding", true]);
    assert.deepEqual(provisionOf(a, CHART), { name: "Electric Bill", amount: 95, place: "payables|exp:Electric Bill" });
    const moved = save(rows.map((r) => (r.id === "b" ? { ...r, place: toPay("Provision Sinking Fund") } : r)), { journals }).updates["financialYears/y/journals/b"];
    assert.deepEqual([moved.date, moved.createdAt, moved.reverseNextYear, moved.lines[1].account], [78, 2, true, "payables"]);
  });

  it("refuses a line without a name, one that is in the list, and heads with a place of their own", () => {
    const rows = rowsOf(books());
    const add = (name, amount = 10) => provisionProblem([...rows, { id: "", name, amount, lastYear: 0, place: "" }]);
    assert.match(add(""), /write its name/);
    assert.equal(add("", 0), "", "an empty line is left out");
    assert.match(add("provision  audit fee"), /in the list already/);
    assert.match(add("Depreciation"), /Assets & depreciation/);
    assert.match(add("Fixed Deposit"), /other payments/);
    assert.match(add("Lift painting", -5), /less than nothing/);
    assert.equal(add("Lift painting"), "");
    assert.equal(provisionProblem(fill(rows, AMOUNTS)), "");
  });
});

describe("so that nothing counts twice", () => {
  it("tells what the year has for it already", () => {
    const opening = { a: { account: "payables", amount: 100, head: `exp:${AUDIT}` } };
    const b = books({ opening, transactions: [pay(AUDIT, 350)] });
    const row = rowsOf(b).find((r) => r.name === "Provision Audit Fee");
    assert.equal(alreadyThisYear(row, b.accounts, CHART), 250, "without last year's part");
    const chart = { ...CHART, heads: { [headKey("income", "Other Income")]: "fund:sf" } };
    const received = books({ chart, transactions: [{ id: "r", date: at(1, 6, 2020), amount: 500, incomeType: "Other Income", transactionType: "income", type: "credit", paymentMethod: "bank" }] });
    assert.equal(alreadyThisYear(rowsOf(received, {}, chart).find((r) => /sinking/i.test(r.name)), received.accounts, chart), 500);
  });

  it("asks for last year's provisions until this year has them", () => {
    const missing = (journals = {}) => {
      const b = books({ journals });
      return missingProvisions({ chart: CHART, journals, lastYear: lastYearExpenditure(b.input), opening: {} }, b.accounts).map((r) => r.name);
    };
    assert.deepEqual(missing(), ["Provision A/C fee", "Provision Audit Fee", "Provision Education", "Provision Sinking Fund"]);
    const some = applied(save(fill(rowsOf(books()), { "Provision Audit Fee": 640 })).updates).journals;
    assert.deepEqual(missing(some), ["Provision A/C fee", "Provision Education", "Provision Sinking Fund"]);
    const one = applied(save([{ id: "", name: AUDIT, amount: 900, lastYear: 0, place: TO_AUDIT }]).updates).journals;
    assert.deepEqual(missing(one), ["Provision Education", "Provision Sinking Fund"], "one new line for both fees will do");
    assert.deepEqual(missing(applied(save(fill(rowsOf(books()), AMOUNTS)).updates).journals), []);
  });
});

function toPay(head) {
  return `payables|exp:${head}`;
}
