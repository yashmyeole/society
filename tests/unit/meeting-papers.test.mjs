// The papers of a meeting (src/lib/meetingPapers.ts): the days of notice and
// the quorum, the notice, the draft of the minutes, and the list of a year's
// meetings for the auditor. Names and figures are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  agendaMatters,
  clearDays,
  clockTime,
  committeeMet,
  dayAndDate,
  decisionNumbers,
  meetingMinutes,
  meetingName,
  meetingNotice,
  meetingsHeld,
  meetingsList,
  minutesOf,
  nextDecisionNo,
  noticeBy,
  noticeCheck,
  quorumOf,
  theMeeting,
  usualAgenda,
} from "../../src/lib/meetingPapers.ts";
import { papersXml } from "../../src/lib/paper.ts";
import { normaliseSociety } from "../../src/lib/society.ts";
import { agmOfAccounts, societyRecords, yearOfAccounts } from "../../src/lib/societyRecords.ts";
import { formatDate } from "../../src/lib/dateFormat.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const society = normaliseSociety({ name: "Sample Society", registrationNumber: "ABC/123" });
const meeting = (more = {}) => ({
  id: "x",
  kind: "agm",
  date: at(20, 9, 2026),
  time: "10.30 am",
  place: "Society's office",
  noticeOn: at(4, 9, 2026),
  present: null,
  agenda: "To read the last minutes\nTo accept the accounts",
  decisions: [],
  note: "",
  ...more,
});
const of = (paper, kind) => paper.lines.filter((l) => l.kind === kind);
const facts = (paper) => Object.fromEntries(of(paper, "facts")[0].rows);
const words = (paper) =>
  paper.lines.map((l) => (l.kind === "list" ? l.items.join("\n") : l.kind === "fill" ? l.label : l.kind === "text" || l.kind === "heading" ? l.text : "")).join("\n");

describe("the notice of a meeting: its days", () => {
  it("counts clear days: neither the day of the notice nor the day of the meeting", () => {
    assert.equal(clearDays(at(12, 9, 2026), at(27, 9, 2026)), 14);
    assert.equal(clearDays(at(26, 9, 2026), at(27, 9, 2026)), 0);
    assert.equal(formatDate(noticeBy(meeting({ date: at(27, 9, 2026) }))), "12/09/2026");
    assert.equal(formatDate(noticeBy(meeting({ kind: "sgm", date: at(3, 1, 2027) }))), "28/12/2026");
  });
  it("asks for 14 days before an annual meeting, five before a special one, none before a committee's", () => {
    assert.deepEqual(noticeCheck(meeting()), { ok: true, text: "15 clear days before the meeting" });
    assert.deepEqual(noticeCheck(meeting({ noticeOn: at(11, 9, 2026) })), { ok: false, text: "Only 8 clear days before the meeting; 14 are asked for." });
    assert.equal(noticeCheck(meeting({ kind: "sgm", noticeOn: at(14, 9, 2026) })).ok, true);
    assert.equal(noticeCheck(meeting({ kind: "sgm", noticeOn: at(15, 9, 2026) })).text, "Only 4 clear days before the meeting; 5 are asked for.");
    assert.equal(noticeCheck(meeting({ noticeOn: at(18, 9, 2026) })).text, "Only 1 clear day before the meeting; 14 are asked for.");
    assert.equal(noticeCheck(meeting({ kind: "committee" })), null);
    assert.equal(noticeBy(meeting({ kind: "other" })), null);
  });
  it("says nothing without the day of the notice, and notices one dated too late", () => {
    assert.equal(noticeCheck(meeting({ noticeOn: null })), null);
    assert.deepEqual(noticeCheck(meeting({ noticeOn: at(21, 9, 2026) })), { ok: false, text: "The notice is dated on or after the day of the meeting." });
    assert.match(noticeCheck(meeting({ noticeOn: at(4, 9, 2025) })).text, /Is the year right\?/);
  });
  it("treats redevelopment more strictly", () => {
    const special = meeting({ kind: "sgm", agenda: "To consider the redevelopment of the building" });
    assert.equal(noticeCheck(special).ok, true);
    assert.equal(noticeCheck({ ...special, noticeOn: at(10, 9, 2026) }).ok, false);
    assert.equal(quorumOf(special, 60), 40);
    const paper = words(meetingNotice({ society, meeting: special, members: 60 }));
    assert.match(paper, /At least 40 of the 60 members must be present: redevelopment needs two-thirds of all the members/);
    assert.doesNotMatch(paper, /adjourned/);
  });
  it("knows redevelopment in other spellings, and only as what a special meeting is called for", () => {
    const quorum = (agenda, kind = "sgm") => quorumOf(meeting({ kind, agenda }), 60);
    assert.deepEqual(["Re development of the building", "RE-DEVELOPMENT", "पुनर्विकासाचा निर्णय", "To paint the building"].map((a) => quorum(a)), [40, 40, 40, 20]);
    assert.equal(quorum("What we are developing"), 20);
    // An annual meeting that only hears of it has its usual quorum, and is adjourned as usual.
    const annual = meeting({ agenda: "To hear how the redevelopment proposal stands" });
    assert.equal(quorum(annual.agenda, "agm"), 20);
    assert.match(words(meetingNotice({ society, meeting: annual, members: 60 })), /At least 20 of the 60 members .* adjourned to/);
  });
});

describe("the quorum", () => {
  it("is two-thirds of the members or 20, whichever is less", () => {
    assert.deepEqual([1, 9, 10, 14, 30, 31, 100].map((n) => quorumOf(meeting(), n)), [1, 6, 7, 10, 20, 20, 20]);
  });
});

describe("times and matters", () => {
  it("says every time in one way and leaves other words alone", () => {
    const said = { "10.30 am": "10.30 am", "10:30AM": "10.30 am", "6 pm": "6.00 pm", "6.05 p.m.": "6.05 pm", "18:30": "6.30 pm", "00:15": "12.15 am", "12 pm": "12.00 pm", "12.10 am": "12.10 am" };
    Object.entries(said).forEach(([typed, text]) => assert.equal(clockTime(typed), text, typed));
    ["after the prayer", "10.30", "", "25:00", "10.75 am"].forEach((typed) => assert.equal(clockTime(typed), typed));
  });
  it("can't tell the morning from the evening without am or pm", () => {
    assert.deepEqual(["10.30", "6", "13.00", "6 pm"].map(minutesOf), [null, null, 780, 1080]);
    const adjourned = (time) => words(meetingNotice({ society, meeting: meeting({ time }), members: 14 })).match(/adjourned to (.*?) on the same day/)[1];
    assert.equal(adjourned("11.45 pm"), "12.15 am");
    assert.equal(adjourned("6 pm"), "6.30 pm");
    assert.match(adjourned("10.30"), /^_+$/);
  });
  it("takes the numbers off typed matters, not the figures in them", () => {
    assert.deepEqual(agendaMatters("1. Minutes\n\n 2) Accounts \nBudget of 2026-2027\n3 lifts"), ["Minutes", "Accounts", "Budget of 2026-2027", "3 lifts"]);
    // Saved and printed again they are the same: an amount or a date in front isn't a number of the matter.
    const figures = ["7.50 lakh for painting the building", "12.5% more for maintenance from 1 April", "30.09.2026: last date for the return", "1.25 lakh for the pump"];
    assert.deepEqual(agendaMatters(agendaMatters(figures.join("\n")).join("\n")), figures);
    assert.deepEqual(agendaMatters("1.Minutes\n2 ) Accounts\n३. इतिवृत्त"), ["Minutes", "Accounts", "इतिवृत्त"]);
  });
  it("names a day and a meeting", () => {
    assert.equal(dayAndDate(at(20, 9, 2026)), "Sunday, 20/09/2026");
    assert.equal(meetingName(meeting({ kind: "committee" })), "Committee meeting on 20/09/2026");
    assert.equal(theMeeting(meeting()), "the annual general meeting on 20/09/2026");
  });
});

describe("the accounts an annual meeting takes up", () => {
  const kept = (meetings) => societyRecords({ records: { meetings } }).meetings;
  const on = (d, m, y, accountsOf) => ({ kind: "agm", date: at(d, m, y), ...(accountsOf ? { accountsOf } : {}) });
  const [end2025, end2026] = [at(1, 4, 2025), at(1, 4, 2026)];
  it("are those of the year before its day, unless another year is entered", () => {
    const usual = kept({ a: on(27, 9, 2026) });
    assert.deepEqual([agmOfAccounts(usual, end2026)?.id, agmOfAccounts(usual, end2025)], ["a", null]);
    // Two in one year: the first, held late, on the accounts of the year before.
    const both = kept({ late: on(15, 5, 2026, "2024-2025"), a: on(27, 9, 2026, "2025-26") });
    assert.deepEqual([agmOfAccounts(both, end2025)?.id, agmOfAccounts(both, end2026)?.id], ["late", "a"]);
    assert.equal(yearOfAccounts(both.find((m) => m.id === "late")), "2024-2025");
  });
  it("are named in its notice", () => {
    const notice = (accountsOf) => words(meetingNotice({ society, meeting: meeting({ date: at(15, 5, 2026), accountsOf }), members: 14 })).match(/accounts for FY \S+/)[0];
    assert.deepEqual([notice(""), notice("2024-2025")], ["accounts for FY 2025-2026", "accounts for FY 2024-2025"]);
  });
});

describe("the usual agenda", () => {
  it("of an annual meeting names the year of the accounts and the year that runs", () => {
    const matters = usualAgenda("agm", at(20, 9, 2026));
    assert.equal(matters.length, 10);
    assert.match(matters[0], /minutes of the last general meeting/);
    assert.ok(matters.includes("To consider and accept the audited accounts for FY 2025-2026"));
    assert.ok(matters.includes("To consider the budget for FY 2026-2027"));
    assert.ok(matters.includes("To appoint the auditor for FY 2026-2027 and fix the fee"));
    assert.ok(matters.includes("To decide the use of the surplus of FY 2025-2026, or how its deficit is met"), "the app can't know which of the two it is");
    assert.match(matters.at(-1), /leave of the chair/);
  });
  it("keeps the years right when the meeting is held late", () => {
    assert.ok(usualAgenda("agm", at(15, 2, 2027)).includes("To consider the committee's report for FY 2025-2026"));
    const older = usualAgenda("agm", at(15, 5, 2026), null, "2024-2025");
    assert.ok(older.includes("To consider and accept the audited accounts for FY 2024-2025"));
    assert.ok(older.includes("To consider the budget for FY 2026-2027"));
  });
  it("adds the election when the committee's five years end before the next annual meeting", () => {
    const due = (d, m, y) => usualAgenda("agm", at(20, 9, 2026), at(d, m, y)).filter((x) => /election/.test(x));
    assert.deepEqual(due(10, 8, 2022), ["To take up the election of the managing committee, due on 10/08/2027"]);
    assert.deepEqual(due(10, 8, 2025), []);
  });
  it("is ready for a committee meeting, and empty for a special one", () => {
    assert.ok(usualAgenda("committee", at(5, 7, 2026)).includes("To approve the bills and payments"));
    assert.deepEqual(usualAgenda("sgm", at(5, 7, 2026)), []);
    assert.deepEqual(usualAgenda("other", at(5, 7, 2026)), []);
  });
});

describe("the notice", () => {
  it("calls the annual meeting: day, agenda, quorum with the adjourned hour, accounts, signature", () => {
    const paper = meetingNotice({ society, meeting: meeting(), members: 14 });
    assert.equal(paper.title, "Notice of the annual general meeting");
    assert.equal(paper.subtitle, "Date: 04/09/2026");
    assert.deepEqual(facts(paper), { "Day and date": "Sunday, 20/09/2026", Time: "10.30 am", Place: "Society's office" });
    assert.deepEqual(of(paper, "list")[0], { kind: "list", numbered: true, items: ["To read the last minutes", "To accept the accounts"] });
    const text = words(paper);
    assert.match(text, /^To\nAll members of the society/);
    assert.match(text, /accounts for FY 2025-2026/);
    assert.match(text, /At least 10 of the 14 members must be present \(two-thirds of the members or 20, whichever is less\)/);
    assert.match(text, /adjourned to 11\.00 am on the same day at the same place/);
    assert.match(text, /Copies of the audited accounts and of the committee's report are on the notice board/);
    assert.match(text, /a proxy, a power of attorney or an authority letter is not accepted/);
    assert.deepEqual(of(paper, "sign")[0].places, [{ above: ["By order of the managing committee,", "For Sample Society"], name: "Secretary", below: [] }]);
  });
  it("leaves lines for what isn't known", () => {
    const paper = meetingNotice({ society, meeting: meeting({ time: "", place: "", agenda: "", noticeOn: null }), members: 0 });
    assert.equal(paper.subtitle, "Date: ________________");
    assert.deepEqual(facts(paper), { "Day and date": "Sunday, 20/09/2026", Time: "", Place: "" });
    assert.equal(of(paper, "fill").length, 1);
    assert.match(words(paper), /Enough members must be present[^.]*\. If they are not there within half an hour, the meeting is adjourned to _+ on the same day/);
    assert.ok(papersXml([paper]).includes("Notice of the annual general meeting"));
  });
  it("of a special meeting doesn't speak of the accounts", () => {
    const paper = meetingNotice({ society, meeting: meeting({ kind: "sgm" }), members: 14 });
    assert.equal(paper.title, "Notice of a special general meeting");
    assert.doesNotMatch(words(paper), /accounts for|notice board of the society/);
    assert.match(words(paper), /adjourned to 11\.00 am/);
  });
  it("of a committee meeting goes to the committee and says nothing of a quorum", () => {
    const paper = meetingNotice({ society, meeting: meeting({ kind: "committee" }), members: 14 });
    assert.match(words(paper), /^To\nThe members of the managing committee/);
    assert.doesNotMatch(words(paper), /two-thirds|Registrar|proxy/);
  });
});

describe("the draft of the minutes", () => {
  const held = meeting({
    present: 11,
    decisions: [
      { no: "12", text: "The accounts for FY 2025-2026 are accepted.", amount: null },
      { no: "", text: "The terrace is to be made waterproof.", amount: 85000 },
    ],
    note: "The meeting was held in the parking area.",
  });
  it("has the day, those present, room for every matter and the decisions with their numbers", () => {
    const paper = meetingMinutes({ society, meeting: held, members: 14 });
    assert.equal(paper.title, "Minutes of the annual general meeting");
    assert.deepEqual(facts(paper), {
      "Day and date": "Sunday, 20/09/2026",
      "Began at": "10.30 am",
      Place: "Society's office",
      "Notice given on": "04/09/2026",
      "In the chair": "",
      "Members present": "11 of 14",
      Quorum: "10 members",
    });
    assert.deepEqual(of(paper, "heading").map((l) => l.text), ["1. To read the last minutes", "2. To accept the accounts", "Decisions"]);
    const text = words(paper);
    assert.match(text, /The quorum was present\. The Secretary read out the notice and the agenda\./);
    assert.match(text, /Resolution no\. 12: The accounts for FY 2025-2026 are accepted\./);
    assert.match(text, /Resolution no\. _+: The terrace is to be made waterproof\. Amount: ₹85,000\.00\./);
    assert.equal(text.match(/Proposed by _+ {2}Seconded by _+/g).length, 2);
    assert.match(text, /held in the parking area/);
    assert.deepEqual(of(paper, "sign")[0].places, ["Chairman of the meeting", "Secretary"]);
  });
  it("tells of the adjourned meeting when too few came", () => {
    const text = words(meetingMinutes({ society, meeting: { ...held, present: 6 }, members: 14 }));
    assert.match(text, /not present within half an hour\. As the notice says, the meeting was adjourned and held at 11\.00 am/);
    assert.doesNotMatch(text, /The quorum was present/);
  });
  it("before the meeting has room for two decisions and says nothing about the quorum", () => {
    const paper = meetingMinutes({ society, meeting: meeting({ agenda: "" }), members: 14 });
    assert.equal(facts(paper)["Members present"], "");
    assert.equal(of(paper, "fill").filter((l) => l.label === "Resolution no.").length, 2);
    assert.doesNotMatch(words(paper), /quorum was/);
  });
  it("of a committee meeting asks for the names, not for the quorum of the society", () => {
    const paper = meetingMinutes({ society, meeting: { ...held, kind: "committee", present: 5 }, members: 14 });
    assert.equal(facts(paper)["Members present"], "5");
    assert.equal(facts(paper).Quorum, undefined);
    assert.match(words(paper), /Names of those present/);
    assert.doesNotMatch(words(paper), /15 days/);
  });
});

describe("the year's meetings for the auditor", () => {
  const [start, end] = [at(1, 4, 2025), at(1, 4, 2026)];
  const stored = {
    a: { kind: "agm", date: at(21, 9, 2025), noticeOn: at(1, 9, 2025), present: 12, decisions: [{ no: "7", text: "Accounts" }, { no: "8", text: "Auditor" }] },
    b: { kind: "committee", date: at(5, 4, 2025), present: 5, decisions: [{ no: "", text: "Bills" }] },
    c: { kind: "committee", date: at(31, 3, 2026), present: 6 },
    d: { kind: "sgm", date: at(10, 1, 2026), noticeOn: at(1, 1, 2026), present: 11 },
    next: { kind: "agm", date: at(20, 9, 2026), noticeOn: at(4, 9, 2026) },
    before: { kind: "committee", date: at(31, 3, 2025) },
  };
  const { meetings } = societyRecords({ records: { meetings: stored } });
  const input = (more = {}) => ({ society, yearLabel: "2025-2026", meetings, start, end, now: at(25, 12, 2026), ...more });

  it("counts by kind and lists them by date", () => {
    const paper = meetingsList(input());
    assert.equal(paper.subtitle, "FY 2025-2026: 01/04/2025 to 31/03/2026");
    assert.deepEqual(facts(paper), {
      "Annual general meetings": "1, held on 21/09/2025",
      "Special general meetings": "1, held on 10/01/2026",
      "Committee meetings": "2",
      "Other meetings": "None",
    });
    const { rows } = of(paper, "table")[0].table;
    assert.deepEqual(rows.map((r) => r[1]), ["05/04/2025", "21/09/2025", "10/01/2026", "31/03/2026"]);
    assert.deepEqual(rows[1], ["2", "21/09/2025", "Annual general meeting", "01/09/2025", "12", "Nos. 7, 8"]);
    assert.deepEqual(rows[0].slice(3), ["", "5", "1"]);
    assert.match(words(paper), /accounts for FY 2025-2026 were placed before the annual general meeting on 20\/09\/2026, by the notice of 04\/09\/2026 \(15 clear days before the meeting\)\./);
  });
  it("of a running year stops at today and leaves out what is still to come", () => {
    const now = at(1, 12, 2025);
    const paper = meetingsList(input({ now }));
    assert.equal(paper.subtitle, "FY 2025-2026: 01/04/2025 to 01/12/2025");
    assert.equal(of(paper, "table")[0].table.rows.length, 2);
    assert.match(words(paper), /will be placed before the annual general meeting on 20\/09\/2026/);
    assert.deepEqual(meetingsHeld(input({ now })).map((m) => m.id), ["b", "a"]);
  });
  it("prints without any meeting", () => {
    const paper = meetingsList(input({ meetings: [] }));
    assert.equal(facts(paper)["Committee meetings"], "None");
    assert.equal(of(paper, "table").length, 0);
    assert.ok(papersXml([paper]).includes("Meetings of the year"));
  });
  it("tells how often the committee met against one a month", () => {
    const monthly = (n) => Array.from({ length: n }, (_, i) => meeting({ id: String(i), kind: "committee", date: new Date(2025, 3 + i, 10).getTime() }));
    assert.deepEqual(committeeMet(input({ meetings: monthly(12) })), { enough: true, text: "12 committee meetings in the year." });
    assert.deepEqual(committeeMet(input()), { enough: false, text: "2 committee meetings in the year. The Model bye-laws (no. 126) ask for one a month at least." });
    assert.equal(committeeMet(input({ meetings: monthly(5), now: at(20, 9, 2025) })).text, "5 committee meetings so far this year.");
    assert.match(committeeMet(input({ meetings: [], now: at(20, 9, 2025) })).text, /^No committee meeting entered so far this year\./);
    assert.equal(committeeMet(input({ meetings: [], now: at(2, 4, 2025) })).enough, true);
  });
  it("numbers the next decision as the society does", () => {
    const held = (kind, date, ...numbers) => meeting({ kind, date, decisions: numbers.map((no) => ({ no, text: "x" })) });
    const next = (typed, ...before) => nextDecisionNo({ kind: "committee", date: at(1, 6, 2026) }, typed.map((no) => ({ no })), before);
    assert.equal(next([]), "1");
    assert.equal(next(["7"]), "8");
    assert.equal(next(["3/2026"]), "");
    assert.equal(next([], held("committee", at(1, 4, 2026), "1", "2")), "1");
    assert.equal(next([], held("committee", at(1, 4, 2026), "1", "2"), held("committee", at(1, 5, 2026), "3", "4")), "5");
    assert.equal(next([], held("agm", at(1, 5, 2026), "30", "31"), held("committee", at(1, 7, 2026), "9")), "1");
    assert.equal(next([], held("committee", at(1, 5, 2026), "A1")), "");
  });
  it("gives the numbers of the decisions, or how many there are", () => {
    assert.deepEqual([[], [{ no: "4", text: "" }], [{ no: "4", text: "" }, { no: "", text: "" }]].map(decisionNumbers), ["", "No. 4", "2"]);
  });
});
