// The dates a society has to keep (yearDates.ts): by when, what the books
// show as done by themselves, what is marked by hand and where that is
// saved, and the list for the notice board. All made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatDate, parseDDMMYYYY as at } from "../../src/lib/dateFormat.ts";
import { papersXml } from "../../src/lib/paper.ts";
import { normaliseSociety } from "../../src/lib/society.ts";
import { societyRecords } from "../../src/lib/societyRecords.ts";
import { tdsMonths } from "../../src/lib/tds.ts";
import { dateUpdates, datesPaper, daysAway, isForEveryState, isQuiet, keepFireDay, nearDates, otherStateText, yearDates } from "../../src/lib/yearDates.ts";

const list = ({ records, label = "2021-2022", lock = null, auditor = null, ...more } = {}) =>
  yearDates({ year: { year: label, lock, auditor }, followed: true, now: at("10/06/2022"), records: societyRecords({ records }), tds: [], fds: [], ...more });
const row = (rows, id) => rows.find((r) => r.id === id);
const day = (r) => r && r.by && formatDate(r.by);

describe("the dates after a year's end", () => {
  it("go by the end of the year", () => {
    const rows = list();
    assert.deepEqual(
      Object.fromEntries(["accounts", "audit", "notice", "agm", "formY", "auditorName", "formO", "itr", "fire-jul", "fire-jan"].map((id) => [id, day(row(rows, id))])),
      {
        accounts: "15/05/2022",
        audit: "31/07/2022",
        notice: "15/09/2022",
        agm: "30/09/2022",
        formY: "30/09/2022",
        auditorName: "30/10/2022",
        formO: "31/10/2022",
        itr: "07/11/2022",
        "fire-jul": "31/07/2021",
        "fire-jan": "31/01/2022",
      },
    );
    assert.ok(rows.every((r) => r.rule.split(" ").length <= 3 && r.what));
  });
  it("come in the order late, next, later", () => {
    assert.deepEqual(list().map((r) => `${r.state} ${r.id}`), ["late fire-jul", "late fire-jan", "late accounts", "later audit", "later notice", "later agm", "later formY", "later auditorName", "later formO", "later itr"]);
    assert.equal(row(list({ now: at("16/06/2022") }), "audit").state, "next");
    assert.equal(row(list({ now: at("31/07/2022") }), "audit").state, "next");
    assert.equal(row(list({ now: at("01/08/2022") }), "audit").state, "late");
  });
  it("aren't there for a year that can't be read", () => assert.deepEqual(list({ label: "" }), []));
});

describe("what goes by the audit and the meeting", () => {
  it("the reply is due three months from the date on the report", () => {
    const rows = list({ now: at("20/09/2022"), records: { audits: { "2021-2022": { reportOn: at("15/07/2022") } } } });
    assert.equal(day(row(rows, "formO")), "15/10/2022");
    assert.deepEqual([row(rows, "audit").state, row(rows, "audit").doneOn, row(rows, "accounts").state], ["done", at("15/07/2022"), "done"]);
    // The date may stand with the auditor's name only.
    assert.equal(day(row(list({ auditor: { name: "Asha Demo", date: at("15/07/2022") } }), "formO")), "15/10/2022");
    // No reply is late while there is no report, and its date is asked for first.
    const without = row(list({ now: at("20/12/2022") }), "formO");
    assert.deepEqual([without.state, without.saves], ["unknown", "report"]);
    assert.match(without.note, /First enter the date on the audit report/);
    assert.deepEqual(dateUpdates(without, "2021-2022", societyRecords(null), { on: at("20/08/2022"), ref: "", notOurs: false }), { "audits/2021-2022/reportOn": at("20/08/2022") });
  });
  it("a reply that was sent is done, with its number", () => {
    const formO = row(list({ records: { audits: { "2021-2022": { reportOn: at("15/07/2022"), sentOn: at("01/10/2022"), ack: "A-5" } } } }), "formO");
    assert.deepEqual([formO.state, formO.doneOn, formO.ref], ["done", at("01/10/2022"), "A-5"]);
  });
  const meeting = (more) => ({ meetings: { m: { kind: "agm", date: at("18/09/2022"), noticeOn: null, present: null, ...more } } });
  it("a meeting that is called sets the day for its notice, one that was held is done", () => {
    const called = list({ now: at("20/08/2022"), records: meeting() });
    assert.deepEqual([day(row(called, "notice")), day(row(called, "auditorName")), row(called, "agm").state, row(called, "agm").saves], ["03/09/2022", "18/10/2022", "next", null]);
    assert.match(row(called, "agm").note, /18\/09\/2022/);
    const held = list({ now: at("20/09/2022"), records: meeting({ present: 9, noticeOn: at("08/09/2022") }) });
    assert.deepEqual([row(held, "agm").state, row(held, "agm").doneOn, row(held, "notice").doneOn], ["done", at("18/09/2022"), at("08/09/2022")]);
    assert.match(row(held, "notice").note, /Less than 14 clear days/);
    // As on the Meetings page: once its day is past it was held, and what is missing is said.
    const past = row(list({ now: at("20/10/2022"), records: meeting() }), "agm");
    assert.deepEqual([past.state, past.doneOn, past.note], ["done", at("18/09/2022"), "Enter in Meetings how many were present."]);
    assert.equal(row(list({ now: at("18/09/2022"), records: meeting() }), "agm").state, "next", "on the day itself");
  });
  it("a meeting marked by hand counts for the days after it", () => {
    const rows = list({ now: at("20/09/2022"), records: { dates: { "2021-2022": { agm: { doneOn: at("11/09/2022") } } } } });
    assert.deepEqual([row(rows, "agm").state, day(row(rows, "auditorName")), row(rows, "notice").state], ["done", "11/10/2022", "done"]);
  });
});

describe("a year nobody is reminded of", () => {
  it("is locked, or ended more than two years ago: nothing in it is late", () => {
    assert.equal(isQuiet({ year: "2021-2022" }, at("31/03/2024")), false);
    assert.equal(isQuiet({ year: "2021-2022" }, at("01/04/2024")), true);
    const lock = { lockedAt: at("20/08/2022") };
    for (const more of [{ now: at("01/12/2024") }, { now: at("20/12/2022"), lock }]) {
      const states = new Set(list(more).map((r) => r.state));
      assert.ok(!states.has("late") && !states.has("unknown") && states.has("open"), [...states].join());
    }
    const locked = list({ now: at("25/09/2022"), lock });
    assert.deepEqual([row(locked, "accounts").state, row(locked, "audit").state, row(locked, "audit").doneOn, row(locked, "itr").state], ["done", "done", null, "next"]);
  });
});

describe("tax deducted from payments", () => {
  const entry = (date, tds) => ({ id: date, date: at(date), amount: 9900, transactionType: "expense", vendorId: "v", tdsAmount: tds });
  const payment = (date, amount) => ({ id: `p${date}`, date: at(date), amount, transactionType: "expense", expenseType: "TDS Paid" });
  const tds = (entries, now) => tdsMonths(entries, at(now));
  it("is in the list only when some was deducted in the year", () => {
    assert.ok(!list({ tds: tds([entry("10/04/2022", 100), entry("10/03/2021", 100)], "10/06/2022") }).some((r) => r.id.startsWith("tds")));
  });
  it("is done when the books have its payment; the months missed stand in one line", () => {
    const entries = [entry("10/08/2021", 100), payment("05/09/2021", 100), entry("12/01/2022", 50), entry("12/02/2022", 200), entry("12/03/2022", 300)];
    const rows = list({ now: at("20/04/2022"), tds: tds(entries, "20/04/2022") }).filter((r) => r.id.startsWith("tds"));
    assert.deepEqual(
      rows.map((r) => [r.id, r.state, day(r), r.saves]),
      [["tds-q2", "late", "31/10/2021", "date"], ["tds-late", "late", "07/02/2022", null], ["tds-2022-03", "next", "30/04/2022", null], ["tds-q4", "next", "31/05/2022", "date"], ["tds-paid", "done", "07/09/2021", null]],
    );
    assert.equal(row(rows, "tds-late").what, "Payment of the tax deducted in 2 months: ₹250.00");
    assert.equal(row(rows, "tds-2022-03").what, "Payment of the tax deducted in March 2022: ₹300.00");
    assert.deepEqual([row(rows, "tds-paid").what, row(rows, "tds-paid").doneOn], ["Payment of the tax deducted in August 2021", at("05/09/2021")]);
    assert.match(row(rows, "tds-q4").what, /January to March 2022 \(Form 26Q\)/);
  });
  it("paid after its day keeps a line of its own, with both days", () => {
    const entries = [entry("10/08/2021", 100), payment("05/09/2021", 100), entry("12/01/2022", 50), payment("20/02/2022", 50)];
    const rows = list({ now: at("20/04/2022"), tds: tds(entries, "20/04/2022") });
    const late = row(rows, "tds-2022-01");
    assert.deepEqual([late.what, day(late), late.state, late.doneOn], ["Payment of the tax deducted in January 2022", "07/02/2022", "done", at("20/02/2022")]);
    assert.deepEqual([row(rows, "tds-paid").what, row(rows, "tds-paid").doneOn], ["Payment of the tax deducted in August 2021", at("05/09/2021")]);
    // Nothing was paid in time: no empty line for it.
    const onlyLate = list({ now: at("20/04/2022"), tds: tds(entries.slice(2), "20/04/2022") });
    assert.ok(!row(onlyLate, "tds-paid"));
  });
  it("March's tax paid in April counts, and the new form's name from FY 2026-27", () => {
    const rows = list({ label: "2026-2027", now: at("20/04/2027"), tds: tds([entry("12/03/2027", 300), payment("06/04/2027", 300)], "20/04/2027") });
    assert.deepEqual([row(rows, "tds-paid").state, row(rows, "tds-paid").doneOn], ["done", at("06/04/2027")]);
    assert.match(row(rows, "tds-q4").what, /Form 140/);
  });
});

describe("safety, insurance, committee and deposits", () => {
  const facts = { insuredTill: at("30/06/2022"), structuralOn: at("10/02/2019"), completed: "Occupation certificate of 1992", liftOn: at("01/03/2021"), electedOn: at("15/01/2018"), fireOn: at("12/07/2021"), staff: "Sweeper" };
  const fd = (id, more) => ({ id, bank: "First Sample Bank", number: "77", principal: 5000, rate: 7, startDate: at("01/01/2020"), maturityDate: at("20/07/2022"), payout: "payout", status: "active", ...more });
  const rows = list({ followed: false, records: { facts }, fds: [fd("a"), fd("b", { status: "closed" }), fd("c", { maturityDate: at("20/07/2023") }), fd("d", { maturityDate: at("01/05/2022"), number: "", bank: "" })] });
  it("go by the day each was last done", () => {
    assert.deepEqual(
      ["insurance", "structural", "lift", "term", "committee"].map((id) => [id, day(row(rows, id)), row(rows, id).state]),
      [["insurance", "30/06/2022", "next"], ["structural", "10/02/2022", "late"], ["lift", "01/03/2022", "late"], ["term", "15/07/2022", "next"], ["committee", "15/01/2023", "later"]],
    );
    assert.deepEqual([row(rows, "fire-jul").state, row(rows, "fire-jul").doneOn, row(rows, "fire-jan").state], ["done", at("12/07/2021"), "late"]);
    assert.equal(day(row(rows, "ptax")), "15/03/2022");
  });
  it("a building has its audit every five years from its 15th year, every three after its 30th", () => {
    const structural = (built, on) => row(list({ followed: false, records: { facts: { completed: built, structuralOn: on && at(on) } } }), "structural");
    assert.equal(day(structural("2004", "10/02/2019")), "10/02/2024");
    assert.equal(day(structural("", "10/02/2019")), "10/02/2024");
    assert.equal(structural("2010", null), undefined);
    assert.equal(structural("2006", null).state, "unknown");
  });
  it("deposits that mature in the coming months, or have matured and still stand in the books", () => {
    assert.deepEqual(rows.filter((r) => r.id.startsWith("fd-")).map((r) => [r.id, r.what]), [
      ["fd-d", "Fixed deposit of ₹5,000.00 has matured"],
      ["fd-a", "Fixed deposit no. 77 with First Sample Bank matures"],
    ]);
  });
  it("stand in the year that runs, or the last one there is", () => {
    const own = (more) => list({ records: { facts }, fds: [fd("a")], ...more }).filter((r) => /insurance|structural|lift|committee|fd-/.test(r.id)).length;
    // Followed by a year; the last one; running; set up before it begins; long over.
    assert.deepEqual(
      [own(), own({ followed: false }), own({ now: at("31/03/2022") }), own({ now: at("31/03/2021"), followed: false }), own({ now: at("01/05/2024"), followed: false })],
      [0, 5, 5, 0, 0],
    );
  });
  it("ask for what isn't entered yet", () => {
    assert.deepEqual(list({ followed: false }).filter((r) => r.state === "unknown").map((r) => r.id), ["insurance", "structural", "lift", "committee"]);
  });
});

describe("marking a date", () => {
  const stored = (records) => ({ records: { dates: records } });
  it("done by hand, with its number", () => {
    const itr = row(list(stored({ "2021-2022": { itr: { doneOn: at("05/06/2022"), ref: "R-1" } } })), "itr");
    assert.deepEqual([itr.state, itr.doneOn, itr.ref], ["done", at("05/06/2022"), "R-1"]);
  });
  it("what doesn't apply stays so in the years after, until it is said otherwise", () => {
    const dates = { "2020-2021": { "fire-jul": { notOurs: true }, itr: { notOurs: true }, formO: { notOurs: true } }, "2021-2022": { itr: { notOurs: false } }, "2022-2023": { formY: { notOurs: true } } };
    const rows = list(stored(dates));
    // An audit without remarks needs no reply; the next one may have some.
    assert.deepEqual(["fire-jul", "itr", "formY", "formO"].map((id) => row(rows, id).state), ["notOurs", "later", "later", "later"]);
    assert.equal(rows.at(-1).id, "fire-jul");
    assert.equal(row(list({ label: "2020-2021", ...stored(dates) }), "formO").state, "notOurs");
  });
  it("a late income-tax return can still be filed until the end of the year", () => {
    const note = (now, dates) => row(list({ now: at(now), ...stored(dates) }), "itr").note;
    assert.match(note("08/11/2022"), /until 31\/12\/2022/);
    assert.deepEqual([note("01/01/2023"), note("08/11/2022", { "2021-2022": { itr: { doneOn: at("30/10/2022") } } })], ["", ""]);
    // Moved for that year: from 1 to 7 November it isn't late.
    assert.equal(note("01/11/2022"), "The government moved it from 31/10/2022.");
    const next = row(list({ label: "2022-2023", now: at("01/09/2023") }), "itr");
    assert.deepEqual([next.by, next.note], [at("31/10/2023"), "Some years the government gives more time."]);
    // An old year whose last day isn't known here.
    const old = row(list({ label: "2017-2018", now: at("01/09/2023") }), "itr");
    assert.deepEqual([old.by, old.state], [null, "open"]);
  });
  it("saves the day with the date, the audit or the society's facts: each in one place", () => {
    const records = societyRecords({ records: { facts: { fireOn: at("10/01/2021") } } });
    const save = (r, typed) => dateUpdates({ state: "late", doneOn: null, ...r }, "2021-2022", records, { on: 5, ref: "x", notOurs: false, ...typed });
    assert.deepEqual(save({ id: "itr", saves: "date" }), { "dates/2021-2022/itr": { doneOn: 5, ref: "x", notOurs: false } });
    assert.deepEqual(save({ id: "formO", saves: "reply" }), { "audits/2021-2022/sentOn": 5, "audits/2021-2022/ack": "x" });
    assert.deepEqual(save({ id: "audit", saves: "report" }), { "audits/2021-2022/reportOn": 5 });
    assert.deepEqual(save({ id: "insurance", saves: "insuredTill" }), { "facts/insuredTill": 5 });
    assert.deepEqual(save({ id: "lift", saves: "liftOn" }, { notOurs: true }), { "dates/2021-2022/lift": { doneOn: null, ref: "", notOurs: true } });
    assert.deepEqual(save({ id: "lift", saves: "liftOn", state: "notOurs" }), { "dates/2021-2022/lift": { doneOn: null, ref: "", notOurs: false }, "facts/liftOn": 5 });
    // The last fire check is one of the society's facts too: the later day wins.
    assert.equal(save({ id: "fire-jul", saves: "date" }, { on: at("12/07/2021") })["facts/fireOn"], at("12/07/2021"));
    assert.ok(!("facts/fireOn" in save({ id: "fire-jul", saves: "date" }, { on: at("12/07/2020") })));
  });
  it("keeps the day of the last fire check with its own half-year when a newer one takes its place", () => {
    const records = (fireOn, dates) => societyRecords({ records: { facts: { fireOn: at(fireOn) }, dates } });
    const july = records("15/07/2021");
    const typed = { on: at("20/01/2022"), ref: "J-1", notOurs: false };
    const january = row(list({ records: { facts: { fireOn: at("15/07/2021") } } }), "fire-jan");
    const updates = dateUpdates(january, "2021-2022", july, typed);
    assert.deepEqual(updates, {
      "dates/2021-2022/fire-jan": { doneOn: at("20/01/2022"), ref: "J-1", notOurs: false },
      "facts/fireOn": at("20/01/2022"),
      "dates/2021-2022/fire-jul": { doneOn: at("15/07/2021"), ref: "", notOurs: false },
    });
    const after = list({ records: { facts: { fireOn: at("20/01/2022") }, dates: { "2021-2022": { "fire-jul": updates["dates/2021-2022/fire-jul"] } } } });
    assert.deepEqual([row(after, "fire-jul").state, row(after, "fire-jul").doneOn, row(after, "fire-jan").doneOn], ["done", at("15/07/2021"), at("20/01/2022")]);
    // Of an earlier year, in that year's own way of writing; what is marked there stays.
    assert.deepEqual(keepFireDay(records("10/01/2021"), "2021-22", at("12/07/2021")), { "dates/2020-21/fire-jan": { doneOn: at("10/01/2021"), ref: "", notOurs: false } });
    assert.deepEqual(keepFireDay(records("10/01/2021", { "2020-2021": { "fire-jan": { doneOn: at("09/01/2021") } } }), "2021-2022", at("12/07/2021")), {});
    // A day put right within its half-year, or taken off, moves nothing.
    assert.deepEqual([keepFireDay(july, "2021-2022", at("16/07/2021")), keepFireDay(july, "2021-2022", null)], [{}, {}]);
    assert.deepEqual(Object.keys(dateUpdates({ id: "fire-jul", saves: "date", state: "done", doneOn: at("15/07/2021") }, "2021-2022", july, { ...typed, on: at("16/07/2021") })), ["dates/2021-2022/fire-jul", "facts/fireOn"]);
  });
});

describe("the list on paper and on the summary", () => {
  const society = normaliseSociety({ name: "Sample Society" });
  const now = at("10/06/2022");
  const rows = list({ now, records: { dates: { "2021-2022": { "fire-jul": { doneOn: at("09/07/2021"), ref: "B-1" }, itr: { notOurs: true } } }, audits: { "2021-2022": { reportOn: null } } } });
  it("has what is to be done with room to write, then what is done", () => {
    const paper = datesPaper({ society, label: "2021-2022", rows, now });
    const [todo, done] = paper.lines.filter((l) => l.kind === "table").map((l) => l.table);
    assert.equal(todo.columns.reduce((sum, c) => sum + c.width, 0), 100);
    assert.deepEqual(todo.rows[0].map((cell) => cell.trim()), ["Fire safety certificate for January (Form B)", "31/01/2022", "Fire Act", "", ""]);
    assert.deepEqual(done.rows, [["Fire safety certificate for July (Form B)", "31/07/2021", "Fire Act", "09/07/2021", "B-1"]]);
    assert.match(paper.lines.at(-1).text, /Doesn't apply to this society: Income-tax return\./);
    assert.doesNotThrow(() => papersXml([paper, datesPaper({ society, label: "", rows: [], now })]));
    // A year that is locked has nothing "to do" but what is still to come.
    const locked = datesPaper({ society, label: "2021-2022", rows: list({ now: at("25/09/2022"), lock: {} }), now });
    assert.deepEqual(locked.lines.filter((l) => l.kind === "heading").map((l) => l.text), ["To do", "Not marked as done", "Done"]);
  });
  it("shows the nearest dates: those to come, and those just missed", () => {
    assert.deepEqual(nearDates(rows, now).map((r) => r.id), ["accounts"]);
    assert.deepEqual(nearDates(list({ now: at("01/09/2022") }), at("01/09/2022")).map((r) => r.id), ["audit", "notice", "agm", "formY"]);
    assert.deepEqual(
      ["10/06/2022", "11/06/2022", "09/06/2022", "30/06/2022", "01/06/2022", "10/04/2022", "01/07/2021", "10/06/2021"].map((d) => daysAway(at(d), now + 3600000)),
      ["today", "tomorrow", "yesterday", "in 20 days", "9 days ago", "2 months ago", "11 months ago", "over a year ago"],
    );
  });
});

describe("a society of another state", () => {
  it("is told that the co-operative dates are Maharashtra's; tax and deposits are the same everywhere", () => {
    assert.equal(otherStateText("Maharashtra"), "");
    assert.equal(otherStateText(" maharashtra "), "");
    assert.equal(otherStateText(""), "", "nothing is typed: nothing is said");
    assert.match(otherStateText("Gujarat"), /Maharashtra/);
    assert.deepEqual(["tds-late", "tds-2022-03", "itr", "fd-a"].map((id) => isForEveryState({ id })), [true, true, true, true]);
    assert.deepEqual(["accounts", "audit", "agm", "formO", "fire-jul", "itrx"].map((id) => isForEveryState({ id })), [false, false, false, false, false, false]);
  });
});
