// Typing a date (src/lib/dateFormat.ts): slashes by themselves, and what may
// be left out.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { completeDate, typedDate } from "../../src/lib/dateFormat.ts";
import { getFinancialYearRange } from "../../src/lib/memberDues.ts";

describe("a date while it is typed", () => {
  it("gets its slashes from the digits", () => {
    const steps = [];
    [..."10062020"].reduce((text, ch) => (steps.push(typedDate(text + ch)), steps.at(-1)), "");
    assert.deepEqual(steps, ["1", "10", "10/0", "10/06", "10/06/2", "10/06/20", "10/06/202", "10/06/2020"]);
  });
  it("can be rubbed out again letter by letter", () => {
    const steps = [];
    for (let text = "10/06/2020"; text; ) steps.push((text = typedDate(text.slice(0, -1))));
    assert.deepEqual(steps, ["10/06/202", "10/06/20", "10/06/2", "10/06/", "10/06", "10/0", "10/", "10", "1", ""]);
  });
  it("takes dashes, dots and spaces, and a date from another program", () => {
    assert.equal(typedDate("5-4-2020"), "5/4/2020");
    assert.equal(typedDate("05.04.2020"), "05/04/2020");
    assert.equal(typedDate("5 4 2020"), "5/4/2020");
    assert.equal(typedDate("2020-04-05"), "05/04/2020");
    assert.equal(typedDate("abc"), "");
    assert.equal(typedDate("//"), "");
    assert.equal(typedDate("10/06/20201"), "10/06/2020");
  });
});

describe("a date that is corrected in the middle", () => {
  /** The field: where the cursor stands, and what a key does there. Text that comes back changed puts the cursor at its end. */
  const field = (text, cursor) => {
    let at = cursor;
    const set = (typed, to) => {
      text = typedDate(typed, to);
      at = text === typed ? to : text.length;
    };
    const f = {
      type: (keys) => ([...keys].forEach((ch) => set(text.slice(0, at) + ch + text.slice(at), at + 1)), f),
      back: (times) => {
        for (let i = 0; i < times; i++) if (at) set(text.slice(0, at - 1) + text.slice(at), at - 1);
        return f;
      },
      shows: () => `${text.slice(0, at)}|${text.slice(at)}`,
      text: () => text,
    };
    return f;
  };

  it("keeps the month and the year when the day is rubbed out", () => {
    const f = field("15/12/2025", 2).back(2);
    assert.equal(f.shows(), "|/12/2025");
    assert.equal(f.type("17").shows(), "17|/12/2025");
  });
  it("keeps the day and the year when the month is rubbed out", () => {
    const f = field("05/12/2025", 5).back(2);
    assert.equal(f.shows(), "05/|/2025");
    assert.equal(f.type("11").text(), "05/11/2025");
  });
  it("keeps the rest when only one digit is changed", () => {
    assert.equal(field("15/12/2025", 2).back(1).type("8").text(), "18/12/2025");
    assert.equal(field("15/12/2025", 1).back(1).shows(), "|5/12/2025");
    assert.equal(field("15/12/2025", 8).back(2).type("19").text(), "15/12/1925");
  });
  it("lets a slash be rubbed out, or typed again", () => {
    assert.equal(field("15/12/2025", 3).back(1).shows(), "15|12/2025");
    assert.equal(field("15/12/2025", 3).back(3).type("17/").text(), "17/12/2025");
    assert.equal(field("15/12/2025", 2).back(2).type("17/").text(), "17/12/2025");
  });
  it("keeps an empty part when the cursor is at the end", () => {
    assert.equal(typedDate("/12/2025"), "/12/2025");
    assert.equal(typedDate("05//2025"), "05//2025");
    assert.equal(typedDate("05//202"), "05//202");
  });
  it("is still typed without slashes after all of it was rubbed out", () => {
    assert.equal(field("15/12/2025", 10).back(10).type("17122025").text(), "17/12/2025");
  });
});

describe("a date when the field is left", () => {
  const range = getFinancialYearRange("2012-2013");
  const now = new Date(2026, 11, 25);
  it("takes the year from the financial year that is open", () => {
    assert.equal(completeDate("5/4", range, now), "05/04/2012");
    assert.equal(completeDate("31/03", range, now), "31/03/2013");
    assert.equal(completeDate("31/3/", range, now), "31/03/2013");
    assert.equal(completeDate("5/4", null, now), "5/4", "no year open: nothing to go by");
  });
  it("completes a short year, last century's too", () => {
    assert.equal(completeDate("5/4/25", null, now), "05/04/2025");
    assert.equal(completeDate("5/4/46", null, now), "05/04/2046");
    assert.equal(completeDate("5/4/95", null, now), "05/04/1995");
    assert.equal(completeDate("5/4/2025", null, now), "05/04/2025");
  });
  it("puts a slash back that was rubbed out", () => {
    assert.equal(completeDate("1712/2025", range, now), "17/12/2025");
    assert.equal(completeDate("17/122025", range, now), "17/12/2025");
  });
  it("leaves what is no date as it was typed", () => {
    ["/12/2025", "05//2025", "153/12/2025", "12/2025", "3112/20"].forEach((text) => assert.equal(completeDate(text, range, now), text, text));
    ["", "5", "31/02", "5/13/2020", "5/4/2", "5/4/202"].forEach((text) => assert.equal(completeDate(text, range, now), text, text));
  });
});
