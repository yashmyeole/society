import { test } from "node:test";
import assert from "node:assert";
import * as d from "../../src/lib/memberDues.ts";
import * as mp from "../../src/lib/memberPortal.ts";
import { buildPublicStatement } from "../../src/lib/publicStatement.ts";
import { emailKey } from "../../src/lib/emailKey.ts";

const dt = (s) => { const [dd, mm, yy] = s.split("/"); return new Date(+yy, +mm - 1, +dd).getTime(); };
const pay = (id, mid, date, amount) => ({ id, date: dt(date), amount, transactionType: "income", type: "credit", memberId: mid, incomeType: "Member Contribution A/C", paymentMethod: "upi", receiptNumber: id });
const head = (id, name, frequency, amount, extra = {}) => ({ id, name, frequency, amount, mode: "same", memberAmounts: {}, dueDate: null, incomeHead: "Member Contribution A/C", order: 0, ...extra });
const heads = [head("mnt", "Maintenance", "monthly", 1000), head("sf", "Sinking Fund", "yearly", 1200, { order: 1 })];
const a = { id: "a", name: "Asha", wing: "A", flatNumber: "101" };
const b = { id: "b", name: "Bala", wing: "A", flatNumber: "102" };
const society = { name: "Sample CHS", address: "Pune", registrationNo: "R-1", upiId: "soc@okicici", bankAccountName: "" };

const statements = (now, { interest = null, tx = [pay("1", "a", "10/04/2025", 2200)], opening = { b: { openingDue: 300 } } } = {}) =>
  d.buildYearStatements({ members: [a, b], yearLabel: "2025-2026", demands: heads, transactions: tx, interest: interest || d.normaliseInterest(null), memberDues: opening, now });
const copyOf = (st, now, extra = {}) =>
  buildPublicStatement({ societyId: "s1", yearId: "y1", yearLabel: "2025-2026", society: { ...society, ...extra }, paymentLines: ["A/c name: Sample CHS"], statement: st, location: d.formatMemberLocation(st.member), by: "u1", now });

// A path inside another can't be in one database update.
const overlaps = (updates) => {
  const paths = Object.keys(updates);
  return paths.filter((p) => paths.some((q) => q !== p && p.startsWith(`${q}/`)));
};

test("member portal: which e-mail a statement goes to", () => {
  assert.strictEqual(mp.portalEmail("Asha.K@Example.com"), "asha.k@example.com");
  assert.strictEqual(mp.portalEmail("a+flat101@gmail.com"), "a+flat101@gmail.com");
  for (const bad of ["", null, undefined, " a@b.com", "a@b.com ", "a#1@b.com", "a@b", "a b@c.com", "renée@b.com", "a/b@c.com", "@b.com"]) {
    assert.strictEqual(mp.portalEmail(bad), "", `refused: ${bad}`);
  }
  // The key matches the one the database rules work out: lower case, "." → ",".
  assert.strictEqual(mp.portalPath("asha.k@example.com"), "memberPortal/asha,k@example,com");
  assert.strictEqual(mp.portalPath(mp.portalEmail("Asha.K@Example.com")), `memberPortal/${emailKey("Asha.K@Example.com")}`);
});

test("member portal: what is due is worked out on the day the copy is opened", () => {
  const days = ["01/04/2025", "09/04/2025", "15/06/2025", "31/12/2025", "15/03/2026", "15/04/2026"].map(dt);
  for (const made of days) {
    const st = statements(made);
    for (const m of ["a", "b"]) {
      const copy = copyOf(st.get(m), made);
      assert.strictEqual(mp.dueOn(copy, made), st.get(m).dueAsOfToday, `same day: ${m} ${new Date(made).toDateString()}`);
      copy.rows.forEach((row, i) => assert.strictEqual(mp.isUpcomingRow(row, made), st.get(m).rows[i].upcoming, "upcoming rows"));
      // Opened later: bills that fell due since count, as the books would say (no interest here).
      for (const opened of days.filter((t) => t >= made)) {
        assert.strictEqual(mp.dueOn(copy, opened), statements(opened).get(m).dueAsOfToday, `opened later: ${m}`);
      }
    }
  }
  // Rows without a date (opening items) always count.
  assert.strictEqual(mp.dueOn({ openingDue: 100, rows: [{ p: "x", dr: 50, cr: 0, b: 150 }, { d: dt("01/05/2025"), p: "y", dr: 10, cr: 0, b: 160 }] }, dt("01/04/2025")), 150);
  assert.strictEqual(mp.dueOn({ openingDue: 0.1 + 0.2, rows: [{ d: 1, p: "x", dr: 0.1, cr: 0.2, b: 0.2 }] }, 5), 0.2, "to the paisa");
});

test("member portal: the fingerprint changes with what the member sees, not with the day", () => {
  const april = statements(dt("15/04/2025"));
  const june = statements(dt("15/06/2025"));
  const fpA = mp.statementFingerprint(copyOf(april.get("a"), dt("15/04/2025")));
  assert.strictEqual(mp.statementFingerprint(copyOf(june.get("a"), dt("15/06/2025"))), fpA, "same entries, another day");
  const paid = statements(dt("15/06/2025"), { tx: [pay("1", "a", "10/04/2025", 2200), pay("2", "a", "10/06/2025", 1000)] });
  assert.notStrictEqual(mp.statementFingerprint(copyOf(paid.get("a"), dt("15/06/2025"))), fpA, "a payment");
  assert.notStrictEqual(mp.statementFingerprint(copyOf(april.get("a"), dt("15/04/2025"), { upiId: "new@okaxis" })), fpA, "payment details");
  assert.notStrictEqual(mp.statementFingerprint(copyOf(april.get("b"), dt("15/04/2025"))), fpA, "another member");
  // Interest posted for a month that ended is a change.
  const I = d.normaliseInterest({ rate: 21 });
  const may = mp.statementFingerprint(copyOf(statements(dt("15/05/2025"), { interest: I }).get("b"), dt("15/05/2025")));
  const aug = mp.statementFingerprint(copyOf(statements(dt("15/08/2025"), { interest: I }).get("b"), dt("15/08/2025")));
  assert.notStrictEqual(may, aug, "interest posted");
  assert.match(fpA, /^[0-9a-z]+$/);
});

test("member portal: status of each member", () => {
  const st = (email, entry, fp = "f1") => mp.portalStatus({ entry, yearId: "y1", savedEmail: email, fingerprint: fp });
  const mark = { at: 1, byEmail: null, fp: "f1", closingDue: 0 };
  assert.strictEqual(st("", undefined), "no-email");
  assert.strictEqual(st("  ", undefined), "no-email");
  assert.strictEqual(st("bad@", undefined), "bad-email");
  assert.strictEqual(st("a@b.com", undefined), "new");
  assert.strictEqual(st("a@b.com", { email: "a@b.com", years: { y0: mark } }), "new", "published for another year only");
  assert.strictEqual(st("A@b.com", { email: "a@b.com", years: { y1: mark } }), "current", "case doesn't matter");
  assert.strictEqual(st("a@b.com", { email: "a@b.com", years: { y1: mark } }, "f2"), "changed");
  assert.strictEqual(st("new@b.com", { email: "a@b.com", years: { y0: mark } }), "moved", "any year under the old e-mail");
  assert.strictEqual(st("", { email: "a@b.com", years: { y1: mark } }), "remove");
  assert.strictEqual(st("bad@", { email: "a@b.com", years: { y1: mark } }), "remove");
  assert.strictEqual(st("new@b.com", { email: "a@b.com", years: {} }), "new", "nothing left under the old e-mail");
  assert.strictEqual(st("new@b.com", { invited: { at: 1, via: "whatsapp" } }), "new", "invited only");
  assert.deepStrictEqual([...mp.NEEDS_PUBLISHING].sort(), ["changed", "moved", "new", "remove"]);
});

test("member portal: publishing, moving and taking copies down", () => {
  const now = dt("15/06/2025");
  const all = statements(now);
  const copyA = copyOf(all.get("a"), now);
  const copyB = copyOf(all.get("b"), now);
  const publish = (entries, items) => mp.publishUpdates({ societyId: "s1", yearId: "y1", entries, items, byEmail: "sec@x.com", now });

  // First publish.
  let r = publish({}, [{ memberId: "a", savedEmail: "Asha@X.com", statement: copyA }, { memberId: "b", savedEmail: "", statement: copyB }]);
  assert.deepStrictEqual([r.published, r.removed], [1, 0]);
  assert.deepStrictEqual(Object.keys(r.updates).sort(), [
    "memberPortal/asha@x,com/s1/a/y1",
    "societies/s1/portal/a/email",
    "societies/s1/portal/a/years/y1",
  ]);
  assert.strictEqual(r.updates["memberPortal/asha@x,com/s1/a/y1"], copyA);
  assert.deepStrictEqual(r.updates["societies/s1/portal/a/years/y1"], { at: now, byEmail: "sec@x.com", fp: mp.statementFingerprint(copyA), closingDue: copyA.closingDue });
  let entries = mp.applyPortalUpdates({}, "s1", [r.updates]);
  assert.strictEqual(mp.portalStatus({ entry: entries.a, yearId: "y1", savedEmail: "Asha@X.com", fingerprint: mp.statementFingerprint(copyA) }), "current");

  // Another year, then the e-mail changes: every year under the old e-mail goes.
  r = mp.publishUpdates({ societyId: "s1", yearId: "y0", entries, items: [{ memberId: "a", savedEmail: "Asha@X.com", statement: { ...copyA, yearId: "y0" } }], byEmail: null, now });
  entries = mp.applyPortalUpdates(entries, "s1", [r.updates]);
  assert.deepStrictEqual(Object.keys(entries.a.years).sort(), ["y0", "y1"]);
  r = publish(entries, [{ memberId: "a", savedEmail: "asha.new@x.com", statement: copyA }]);
  assert.deepStrictEqual([r.published, r.removed], [1, 2]);
  assert.deepStrictEqual(r.updates["memberPortal/asha@x,com/s1/a"], null);
  assert.strictEqual(r.updates["memberPortal/asha,new@x,com/s1/a/y1"], copyA);
  assert.strictEqual(r.updates["societies/s1/portal/a/email"], "asha.new@x.com");
  assert.deepStrictEqual(Object.keys(r.updates["societies/s1/portal/a/years"]), ["y1"]);
  assert.deepStrictEqual(overlaps(r.updates), []);
  entries = mp.applyPortalUpdates(entries, "s1", [r.updates]);
  assert.deepStrictEqual([entries.a.email, Object.keys(entries.a.years)], ["asha.new@x.com", ["y1"]]);

  // No copy for this year (nothing to publish): only this year's copy goes.
  r = publish(entries, [{ memberId: "a", savedEmail: "asha.new@x.com", statement: null }]);
  assert.deepStrictEqual(r.updates, { "memberPortal/asha,new@x,com/s1/a/y1": null, "societies/s1/portal/a/years/y1": null });

  // E-mail removed: everything goes, the note too.
  r = publish(entries, [{ memberId: "a", savedEmail: "", statement: copyA }]);
  assert.deepStrictEqual(r.updates, { "memberPortal/asha,new@x,com/s1/a": null, "societies/s1/portal/a/years": null, "societies/s1/portal/a/email": null });
  assert.deepStrictEqual([r.published, r.removed], [0, 1]);
  const gone = mp.applyPortalUpdates(entries, "s1", [r.updates]);
  assert.deepStrictEqual(gone.a, {});
  assert.strictEqual(mp.portalStatus({ entry: gone.a, yearId: "y1", savedEmail: "", fingerprint: "x" }), "no-email");

  // Nothing to do: no changes.
  assert.deepStrictEqual(publish({}, [{ memberId: "b", savedEmail: "", statement: copyB }]).updates, {});

  // Two members with one e-mail (a family's two flats) sit side by side.
  r = publish({}, [{ memberId: "a", savedEmail: "fam@x.com", statement: copyA }, { memberId: "b", savedEmail: "fam@x.com", statement: copyB }]);
  assert.deepStrictEqual(Object.keys(r.updates).filter((p) => p.startsWith("memberPortal/")).sort(), ["memberPortal/fam@x,com/s1/a/y1", "memberPortal/fam@x,com/s1/b/y1"]);
  assert.strictEqual(JSON.stringify(r.updates).includes("undefined"), false);
});

test("member portal: deleting a year, a member or the society takes the copies down", () => {
  const mark = { at: 1, byEmail: null, fp: "f", closingDue: 0 };
  const entries = {
    a: { email: "asha@x.com", years: { y1: mark, y0: mark } },
    b: { email: "bala@x.com", years: { y0: mark } },
    c: { email: "fam@x.com", years: { y1: mark } },
    d: { email: "fam@x.com", years: { y1: mark } },
    e: { invited: { at: 1, via: "sms" } },
  };
  assert.deepStrictEqual(mp.removeYearUpdates("s1", "y1", entries), {
    "memberPortal/asha@x,com/s1/a/y1": null, "societies/s1/portal/a/years/y1": null,
    "memberPortal/fam@x,com/s1/c/y1": null, "societies/s1/portal/c/years/y1": null,
    "memberPortal/fam@x,com/s1/d/y1": null, "societies/s1/portal/d/years/y1": null,
  });
  assert.deepStrictEqual(mp.removeMemberUpdates("s1", "a", entries.a), { "memberPortal/asha@x,com/s1/a": null, "societies/s1/portal/a": null });
  assert.deepStrictEqual(mp.removeMemberUpdates("s1", "e", entries.e), { "societies/s1/portal/e": null });
  assert.deepStrictEqual(mp.removeMemberUpdates("s1", "z", undefined), {});
  assert.deepStrictEqual(mp.removeSocietyUpdates("s1", entries), {
    "memberPortal/asha@x,com/s1": null, "memberPortal/bala@x,com/s1": null, "memberPortal/fam@x,com/s1": null,
  });

  // With statement links, and nothing inside what is being deleted.
  const links = { y1: { a: { token: "T-a-y1" }, c: { token: "T-c-y1" } }, y0: { a: { token: "T-a-y0" } }, y2: null };
  const society = mp.publicCopiesUpdates({ kind: "society", societyId: "s1" }, entries, links);
  assert.deepStrictEqual(Object.keys(society).filter((p) => p.startsWith("publicStatements/")).sort(), ["publicStatements/T-a-y0", "publicStatements/T-a-y1", "publicStatements/T-c-y1"]);
  assert.deepStrictEqual(Object.keys(society).filter((p) => p.startsWith("societies/") || p.startsWith("financialYears/")), []);
  const year = mp.publicCopiesUpdates({ kind: "year", societyId: "s1", yearId: "y1" }, entries, links);
  assert.deepStrictEqual(Object.keys(year).filter((p) => p.startsWith("publicStatements/")).sort(), ["publicStatements/T-a-y1", "publicStatements/T-c-y1"]);
  assert.deepStrictEqual(Object.keys(year).filter((p) => p.startsWith("financialYears/")), []);
  const member = mp.publicCopiesUpdates({ kind: "member", societyId: "s1", memberId: "a" }, entries, links);
  assert.deepStrictEqual(Object.keys(member).sort(), [
    "financialYears/y0/statementLinks/a", "financialYears/y1/statementLinks/a",
    "memberPortal/asha@x,com/s1/a", "publicStatements/T-a-y0", "publicStatements/T-a-y1", "societies/s1/portal/a",
  ]);
  assert.deepStrictEqual(overlaps({ ...society, "societies/s1": null }), []);
  assert.deepStrictEqual(overlaps({ ...year, "financialYears/y1": null }), []);
  assert.deepStrictEqual(overlaps({ ...member, "members/a": null }), []);
  assert.deepStrictEqual(mp.publicCopiesUpdates({ kind: "society", societyId: "s1" }, null, {}), {});

  // A changed e-mail takes down what the old one could see, at once.
  assert.deepStrictEqual(mp.emailChangeUpdates("s1", "a", entries.a, "asha.new@x.com"), {
    "memberPortal/asha@x,com/s1/a": null, "societies/s1/portal/a/years": null, "societies/s1/portal/a/email": null,
  });
  assert.deepStrictEqual(mp.emailChangeUpdates("s1", "a", entries.a, "ASHA@x.com"), {}, "same address");
  assert.deepStrictEqual(Object.keys(mp.emailChangeUpdates("s1", "a", entries.a, "")).length, 3, "removed");
  assert.deepStrictEqual(mp.emailChangeUpdates("s1", "e", entries.e, "x@y.com"), {}, "nothing published");
});

test("member portal: what a signed-in member sees", () => {
  const now = dt("15/06/2025");
  const all = statements(now);
  const copy = (m, yearId, yearLabel, extra = {}) => ({ ...copyOf(all.get(m), now), yearId, yearLabel, ...extra });
  const raw = {
    s2: { b: { y1: copy("b", "y1", "2025-2026", { societyName: "Zen CHS", location: "B - 5" }) } },
    s1: {
      a: { y0: copy("a", "y0", "2024-2025"), y1: copy("a", "y1", "2025-2026") },
      x: { y1: { junk: true } },
      b: { y1: { ...copy("b", "y1", "2025-2026", { location: "A - 9" }), rows: { 0: { d: 1, p: "x", dr: 5, cr: 0, b: 5 }, 1: { d: 2, p: "y", dr: 0, cr: 5, b: 0 } } } },
    },
    s3: "bad",
  };
  const flats = mp.portalFlats(raw);
  assert.deepStrictEqual(flats.map((f) => `${f.societyId}/${f.memberId}`), ["s1/b", "s1/a", "s2/b"], "by society, then flat (A - 9 before A - 101)");
  assert.deepStrictEqual(flats[1].years.map((y) => y.yearLabel), ["2025-2026", "2024-2025"], "newest year first");
  assert.ok(Array.isArray(flats[0].years[0].rows) && flats[0].years[0].rows.length === 2, "rows kept as a list");
  assert.deepStrictEqual(mp.portalFlats(null), []);
  assert.deepStrictEqual(mp.portalFlats({ s1: { a: {} } }), []);

  const text = mp.portalInviteMessage({ societyName: "Sample CHS", memberName: "Asha", location: "A - 101", email: "asha@x.com", signupUrl: "https://app.example/signup" });
  assert.match(text, /^Dear Asha,/);
  assert.ok(text.includes("for A - 101 with Sample CHS") && text.includes("https://app.example/signup with this e-mail: asha@x.com"));
});
