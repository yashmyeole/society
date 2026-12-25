// The auditor's remarks (auditRemarks.ts): when the reply is due, replies
// that don't say anything, the ready remarks, Form O and the register of
// objections. All made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  appointment,
  auditOf,
  formO,
  monthsLater,
  objectionsRegister,
  readyRemarks,
  remarksOf,
  replyDue,
  replyHint,
  stillOpenBefore,
} from "../../src/lib/auditRemarks.ts";
import { auditorDetails } from "../../src/lib/auditor.ts";
import { formatDate, parseDDMMYYYY as at } from "../../src/lib/dateFormat.ts";
import { papersXml } from "../../src/lib/paper.ts";
import { normaliseSociety } from "../../src/lib/society.ts";
import { societyRecords } from "../../src/lib/societyRecords.ts";

const society = normaliseSociety({ name: "Sample Society", registrationNo: "X/1" });
const auditor = auditorDetails({ name: "Asha Demo", capacity: "Chartered Accountant", number: "000002", firm: "Sample & Co.", udin: "26000002ABCDEF1234", place: "Pune", date: at("20/07/2022") });
const records = societyRecords({
  records: {
    facts: { insurer: "Demo Insurance", policyNo: "P-7", insuredSum: 5000000, insuredTill: at("30/06/2023") },
    meetings: {
      m1: { kind: "agm", date: at("12/09/2021"), present: 9, decisions: { 0: { no: "3", text: "Appointed an internal auditor" }, 1: { no: "4", text: "Appointed Sample & Co. as statutory auditor" } } },
      m2: { kind: "committee", date: at("10/10/2021"), decisions: { 0: { no: "9", text: "Auditor to be appointed" } } },
    },
    audits: { "2021-2022": { grade: "B", resolution: "No. 6 of 04/09/2022", sentOn: at("10/10/2022"), ack: "A-55", placedOn: null }, "2020-2021": { reportOn: at("30/11/2021"), sentOn: null } },
    remarks: {
      a: { year: "2021-2022", part: "C", number: "10", remark: "Bills are missing.", reply: "Bills were attached on 02/09/2022.", doneOn: at("02/09/2022"), proof: "Voucher list", state: "closed", auditorSays: "Seen" },
      b: { year: "2021-2022", part: "C", number: "2", remark: "No insurance.", reply: "Policy taken", doneOn: at("01/07/2022"), proof: "Policy no. P-7", state: "closed" },
      c: { year: "2021-2022", part: "A", number: "1", remark: "Old dues.", reply: "", state: "open" },
      d: { year: "2020-2021", part: "", number: "", remark: "Minutes not signed.", reply: "Noted", state: "partly" },
      e: { year: "2019-2020", part: "B", number: "4", remark: "Cash limit.", reply: "Banked on 04/05/2021.", state: "closed" },
    },
  },
});
const table = (paper, i = 0) => paper.lines.filter((l) => l.kind === "table")[i].table;
const facts = (paper) => Object.fromEntries(paper.lines.filter((l) => l.kind === "facts").flatMap((l) => l.rows));

describe("the reply to the audit", () => {
  it("is due three months from the date on the report, at the end of a shorter month", () => {
    assert.equal(formatDate(replyDue(at("20/07/2022"))), "20/10/2022");
    assert.equal(formatDate(replyDue(at("30/11/2021"))), "28/02/2022");
    assert.equal(formatDate(replyDue(at("30/11/2023"))), "29/02/2024");
    assert.equal(formatDate(replyDue(at("31/12/2021"))), "31/03/2022");
    assert.equal(formatDate(monthsLater(at("31/01/2022"), 60)), "31/01/2027");
  });
  it("takes the date of the report from the auditor's details when it was typed only there", () => {
    assert.equal(auditOf(records, "2021-2022", auditor).reportOn, at("20/07/2022"));
    assert.equal(auditOf(records, "2020-2021", auditor).reportOn, at("30/11/2021"));
    assert.deepEqual(auditOf(societyRecords(null), "2021-2022", null).reportOn, null);
  });
  it("has to say what was done and when", () => {
    const hint = (reply, doneOn = null) => replyHint({ reply, doneOn });
    assert.match(hint(""), /No reply yet/);
    assert.match(hint("  - "), /No reply yet/);
    for (const empty of ["Noted", "noted.", "Will be done next year", "Noted for future compliance.", "Follow-up going on", "Under consideration", "Complied"]) assert.match(hint(empty), /doesn't accept/, empty);
    assert.match(hint("Noted", at("01/05/2022")), /doesn't accept/);
    assert.match(hint("Bills for ____ of 12 vouchers"), /blanks/);
    assert.match(hint("Bills obtained and attached"), /Add the day/);
    assert.equal(hint("Bills obtained and attached", at("01/05/2022")), "");
    assert.equal(hint("Bills obtained on 01/05/2022"), "");
    assert.equal(hint("विमा दि. ०१/०५/२०२२ रोजी घेतला"), "");
  });
});

describe("the remarks of the years", () => {
  it("of a year, and those of the years before that are still open", () => {
    assert.deepEqual(remarksOf(records.remarks, "2021-2022").map((r) => r.id), ["c", "b", "a"]);
    assert.deepEqual(stillOpenBefore(records.remarks, "2021-2022").map((r) => r.id), ["d"]);
    assert.deepEqual(stillOpenBefore(records.remarks, "2022-2023").map((r) => r.id), ["c", "d"]);
    assert.deepEqual(stillOpenBefore(records.remarks, "2020-2021"), []);
  });
  it("that come up often have a reply to complete, with what is entered already", () => {
    const ready = readyRemarks(records, "2022-2023", { all: 14, nominated: 9 });
    const reply = (id) => ready.find((r) => r.id === id).reply;
    assert.ok(ready.length >= 8 && ready.length <= 10);
    assert.equal(new Set(ready.map((r) => r.id)).size, ready.length);
    assert.match(reply("insurance"), /Demo Insurance for ₹50,00,000\.00 up to 30\/06\/2023, policy no\. P-7/);
    assert.match(reply("nominations"), /from 9 of 14 members/);
    assert.match(reply("last-year"), /Of the 3 remarks on FY 2021-2022, 2 have been put right.*sent on 10\/10\/2022, acknowledgement A-55/);
    // Without anything entered every reply has blanks, and says so.
    for (const { reply, id } of readyRemarks(societyRecords(null), "2021-2022", { all: 0, nominated: 0 })) assert.match(replyHint({ reply, doneOn: null }), /blanks/, id);
  });
});

describe("Form O", () => {
  it("has the heads and the five columns of the form, a line for each remark", () => {
    const paper = formO({ society, label: "2021-2022", records, auditor });
    assert.equal(paper.landscape, true);
    const heads = facts(paper);
    assert.equal(heads["Date of audit"], "20/07/2022");
    assert.equal(heads["Period covered by the audit"], "01/04/2021 to 31/03/2022");
    assert.equal(heads["Number and date of the order"], "Resolution no. 4 of the annual general meeting on 12/09/2021");
    assert.equal(heads["Name and designation of the auditor"], "Asha Demo, Chartered Accountant, Membership no. 000002, Sample & Co.");
    const { columns, rows } = table(paper);
    assert.equal(columns.length, 5);
    assert.equal(columns.reduce((sum, c) => sum + c.width, 0), 100);
    assert.deepEqual(rows.map((r) => r[0]), ["A-1", "C-2", "C-10"]);
    assert.deepEqual(rows.map((r) => r[3]), Array(3).fill("No. 6 of 04/09/2022"));
    // The day and the proof are added where the reply doesn't have them.
    assert.equal(rows[1][2], "Policy taken. Done on 01/07/2022. Proof: Policy no. P-7.");
    assert.equal(rows[2][2], "Bills were attached on 02/09/2022. Proof: Voucher list.");
    assert.equal(rows[2][4], "Seen");
    // Room to write where nothing was typed.
    assert.equal(rows[0][2].trim(), "");
    assert.ok(rows[0][2].length > 40 && rows[0][4].length > 20);
    const { places } = paper.lines.at(-1);
    assert.deepEqual(places.map((p) => p.name), ["Chairman", "Secretary", "Asha Demo"]);
    assert.deepEqual(places[1].below, ["Date: 10/10/2022"]);
    // The UDIN belongs to the audit report.
    assert.deepEqual(places[2].below, ["Chartered Accountant, Membership no. 000002"]);
  });
  it("is a form to fill in by hand when nothing is known", () => {
    const paper = formO({ society: normaliseSociety(null), label: "2021-2022", records: societyRecords(null), auditor: null });
    assert.deepEqual(Object.values(facts(paper)), ["", "01/04/2021 to 31/03/2022", "", ""]);
    assert.match(paper.lines.at(-1).places[1].below[0], /^Date: _+$/);
    assert.ok(table(paper).rows.length >= 4);
    assert.doesNotThrow(() => papersXml([paper]));
  });
  it("numbers remarks without a number in their order", () => {
    assert.deepEqual(table(formO({ society, label: "2020-2021", records, auditor: null })).rows.map((r) => r[0]), ["1"]);
  });
  it("names the resolution that appointed the auditor only when a general meeting has one", () => {
    assert.equal(appointment(records.meetings, "2022-2023"), "");
    assert.equal(appointment(records.meetings, "no year"), "");
  });
});

describe("the register of objections", () => {
  const paper = objectionsRegister({ society, records, years: [{ label: "2021-2022", auditor }], asOf: at("01/12/2022") });
  it("has every audit, the latest first, with its reply", () => {
    assert.deepEqual(paper.lines.filter((l) => l.kind === "heading").map((l) => l.text), ["Audit of FY 2021-2022", "Audit of FY 2020-2021", "Audit of FY 2019-2020"]);
    const about = paper.lines.filter((l) => l.kind === "text").map((l) => l.text);
    assert.equal(about[0], "Audited by Asha Demo, Sample & Co. Report dated 20/07/2022, class B. Reply (Form O) sent on 10/10/2022, acknowledgement A-55.");
    assert.equal(about[1], "Report dated 30/11/2021. Reply (Form O) due by 28/02/2022.");
    assert.deepEqual(table(paper).rows.map((r) => r.at(-1)), ["Open", "Put right", "Put right"]);
    assert.equal(table(paper).columns.reduce((sum, c) => sum + c.width, 0), 100);
  });
  it("says so when there is nothing", () => {
    const empty = objectionsRegister({ society, records: societyRecords(null), years: [], asOf: at("01/12/2022") });
    assert.match(empty.lines[0].text, /No remarks/);
    assert.doesNotThrow(() => papersXml([empty, paper]));
  });
});
