// What a change of the society's members may and may not do to the books:
// the list a locked year keeps (src/lib/lockedMembers.ts), second owners of a
// flat, audited years, older entries with only a name (src/lib/memberChanges.ts)
// and the registers (src/lib/registers.ts). Names and figures are made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { duesBackToSeller } from "../../src/lib/memberChanges.ts";
import { CHART_DEFAULTS, chartSnapshot } from "../../src/lib/accounts.ts";
import { membersOfYear, membersToLock } from "../../src/lib/lockedMembers.ts";
import { lockedYearsChanged, namedEntries, openingsToKeep, otherOwner, saleInLockedYears, whyKept, yearsText } from "../../src/lib/memberChanges.ts";
import { inRegisterOrder, memberNosToGive, nextMemberNo, sharesHeld, sharesPassedOn } from "../../src/lib/registers.ts";
import { notPaid, otherDuesLastYear, otherFlatsOwing, owedForLetter, owedOn, paidText, runningInterest, unnamedDues } from "../../src/lib/noDues.ts";
import { buildYearStatements, membersCarriedForward } from "../../src/lib/memberDues.ts";
import { changedSinceLastYear } from "../../src/lib/openingDues.ts";
import { checkPaymentDetails } from "../../src/lib/society.ts";
import { PREVIOUS_DUES_HEAD } from "../../src/lib/transactionHeads.ts";
import { accountsOfYear, statementsOfYear } from "../../src/lib/yearBooks.ts";
import { sharesTable } from "../../src/lib/yearEndReport.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const member = (id, name, flatNumber, more = {}) => ({ id, name, wing: "A", flatNumber, ...more });
const asha = member("m1", "Asha Demo", "101");
const bharat = member("m2", "Bharat Demo", "102");

describe("a locked year keeps its members", () => {
  const year = (more = {}) => ({
    id: "yz",
    year: "2023-2024",
    demands: { d1: { name: "Maintenance", amount: 100, frequency: "monthly", mode: "same", incomeHead: "Maintenance" } },
    ...more,
  });
  const locked = (members) => year({ lock: { lockedAt: 1 }, chartSnapshot: JSON.parse(JSON.stringify(chartSnapshot({}, { members: membersToLock(members) }))) });
  const charged = (y, members) => [...statementsOfYear(y, members, []).statements.values()].reduce((s, m) => s + m.demandTotal, 0);

  it("whoever is added, deleted, sold or renamed later", () => {
    const y = locked([asha, bharat]);
    assert.equal(charged(y, [asha, bharat]), 2400);
    const later = [{ ...asha, name: "Asha K. Demo", exitDate: at(1, 10, 2023), contactNumber: "98", email: "a@example.com" }, member("m3", "Charu Demo", "103")];
    assert.equal(charged(y, later), 2400);
    const list = membersOfYear(y, later);
    assert.deepEqual(list.map((m) => [m.id, m.name, m.exitDate, m.contactNumber, m.email]), [
      ["m1", "Asha Demo", null, "98", "a@example.com"],
      ["m2", "Bharat Demo", null, "", undefined],
    ]);
  });
  it("other years, and years locked before the list was kept, go by the society's members", () => {
    const later = [asha, bharat, member("m3", "Charu Demo", "103")];
    assert.equal(charged(year(), later), 3600);
    assert.equal(charged(year({ lock: { lockedAt: 1 }, chartSnapshot: { defaults: CHART_DEFAULTS, audited: { shares: null } } }), later), 3600);
  });
  it("with the shares they held, but today's other register details", () => {
    const y = locked([{ ...asha, register: { shares: 10, shareValue: 500, occupation: "Teacher" } }]);
    const [m] = membersOfYear(y, [{ ...asha, register: { shares: 5, shareFrom: 1, shareTo: 5, occupation: "Doctor" } }]);
    assert.equal(m.register.shares, 10);
    assert.equal(m.register.shareFrom, null);
    assert.equal(m.register.occupation, "Doctor");
  });
});

describe("a change that would alter an audited year", () => {
  const years = [
    { id: "yz", year: "2023-2024", lock: { lockedAt: 1 } },
    { id: "yk", year: "2024-2025", lock: { lockedAt: 1 }, chartSnapshot: { audited: { members: membersToLock([asha]) } } },
    { id: "yb", year: "2025-2026" },
  ];
  it("is named, unless that year keeps its own list", () => {
    const changed = (after) => lockedYearsChanged(years, [asha, bharat], after);
    assert.deepEqual(changed([asha, bharat, member("m3", "Charu Demo", "103")]), ["2023-2024"]);
    assert.deepEqual(changed([asha]), ["2023-2024"]);
    assert.deepEqual(changed([asha, { ...bharat, exitDate: at(10, 6, 2023) }]), ["2023-2024"]);
  });
  it("isn't, when the dates lie outside it", () => {
    const changed = (after) => lockedYearsChanged(years, [asha, bharat], after);
    assert.deepEqual(changed([asha, bharat, member("m3", "Charu Demo", "103", { joinDate: at(1, 4, 2024) })]), []);
    assert.deepEqual(changed([asha, { ...bharat, exitDate: at(10, 6, 2025), nextMemberId: "m3" }, member("m3", "Charu Demo", "102", { joinDate: at(10, 6, 2025), previousMemberId: "m2" })]), []);
    assert.deepEqual(changed([asha, { ...bharat, joinDate: at(1, 5, 2001), name: "Bharat K. Demo" }]), []);
  });
  it("reads well", () => assert.equal(yearsText(["2022-2023", "2023-2024"]), "2022-23 and 2023-24"));
});

describe("a second owner of the same flat", () => {
  const found = (more, members = [asha, bharat]) => otherOwner(members, { id: "", name: "Charu Demo", ...more })?.name;
  it("is found, however the flat is typed", () => {
    assert.equal(found({ wing: "a", flatNumber: " 101" }), "Asha Demo");
    assert.equal(found({ wing: "", flatNumber: "A-101" }), "Asha Demo");
    assert.equal(found({ wing: "A", flatNumber: "A-101" }), "Asha Demo");
  });
  it("isn't another flat, or an owner after the other left", () => {
    assert.equal(found({ wing: "B", flatNumber: "101" }), undefined);
    assert.equal(found({ wing: "", flatNumber: "101" }), undefined);
    const sold = [{ ...asha, exitDate: at(1, 6, 2025) }];
    assert.equal(found({ wing: "A", flatNumber: "101", joinDate: at(1, 6, 2025) }, sold), undefined);
    assert.equal(found({ wing: "A", flatNumber: "101" }, sold), "Asha Demo", "without a date they are billed from the start");
    assert.equal(found({ wing: "", flatNumber: "" }, [member("x", "Asha Demo", "", { wing: "" })]), undefined);
  });
});

describe("older entries that have only a name", () => {
  const years = [{ id: "yb", year: "2025-2026" }];
  const refund = { id: "t1", yearId: "yb", date: at(5, 8, 2025), amount: 1000, transactionType: "expense", expenseType: "Advance Return", reason: "Asha Demo" };
  const receipt = { id: "t2", yearId: "yb", date: at(5, 5, 2025), amount: 700, transactionType: "income", memberName: "asha  demo" };
  const renamed = { ...asha, name: "Asha K. Demo" };
  it("stay with the member whose name is corrected", () => {
    const r = namedEntries([refund, receipt, { ...receipt, id: "t3", memberId: "m1" }], years, [asha, bharat], [renamed, bharat]);
    assert.deepEqual(r, { keep: { t1: "m1", t2: "m1" }, ask: [], lockedYears: [] });
  });
  it("are asked about when two flats have the name", () => {
    const second = member("m9", "Asha Demo", "109");
    const r = namedEntries([refund], years, [asha, second], [renamed, second]);
    assert.deepEqual(r.keep, {});
    assert.deepEqual(r.ask.map((a) => [a.entry.id, a.members]), [["t1", ["m1", "m9"]]]);
  });
  it("stay with the one who had them when someone else gets the same name", () => {
    assert.deepEqual(namedEntries([refund], years, [asha], [asha, member("m9", "Asha Demo", "109")]).keep, { t1: "m1" });
  });
  it("can't be changed in a locked year: it is named, unless it keeps its own list", () => {
    const locked = (more) => [{ id: "yb", year: "2025-2026", lock: { lockedAt: 1 }, ...more }];
    assert.deepEqual(namedEntries([refund], locked({}), [asha], [renamed]).lockedYears, ["2025-2026"]);
    const own = { chartSnapshot: { audited: { members: membersToLock([asha]) } } };
    assert.deepEqual(namedEntries([refund], locked(own), [asha], [renamed]), { keep: {}, ask: [], lockedYears: [] });
  });
  it("and so does an opening balance of the oldest books", () => {
    const old = { yb: { "Asha Demo": -600 } };
    assert.deepEqual(openingsToKeep(old, years, asha, renamed).updates, { "financialYears/yb/memberDues/m1/openingDue": 600 });
    assert.deepEqual(openingsToKeep(old, [{ ...years[0], memberDues: { m1: { openingDue: 50 } } }], asha, renamed).updates, {});
  });
});

describe("a member can't be deleted", () => {
  const years = [{ id: "yb", year: "2025-2026" }];
  const why = (m, members, y = years, entries = []) => whyKept(m, members, y, entries);
  const seller = { ...bharat, exitDate: at(10, 6, 2025), nextMemberId: "m3" };
  const buyer = member("m3", "Charu Demo", "102", { joinDate: at(10, 6, 2025), previousMemberId: "m2" });
  it("after a sale, with entries, with opening dues or in audited accounts", () => {
    assert.match(why(seller, [asha, seller, buyer]), /sold this flat to Charu Demo/);
    assert.match(why(buyer, [asha, seller, buyer]), /Undo transfer/);
    assert.match(why(asha, [asha], years, [{ id: "t", yearId: "yb", transactionType: "income", memberId: "m1" }]), /has 1 entry in the books/);
    assert.match(why(asha, [asha], years, [{ id: "t", yearId: "yb", transactionType: "expense", reason: "Asha Demo" }]), /has 1 entry/);
    assert.match(why(asha, [asha], [{ ...years[0], memberDues: { m1: { openingDue: 300 } } }]), /Opening dues/);
    assert.match(why(asha, [asha], [{ ...years[0], lock: {}, chartSnapshot: { audited: { members: membersToLock([asha]) } } }]), /audited accounts of 2025-26/);
  });
  it("but can when added by mistake", () => {
    assert.equal(why(asha, [asha, bharat], years, [{ id: "t", yearId: "yb", transactionType: "income", memberId: "m1", cancelled: { at: 1 } }]), "");
  });
});

describe("the registers after a sale", () => {
  const cert = { shareCertificateNo: "2", shareFrom: 11, shareTo: 20, shares: 10, shareValue: 500 };
  const seller = { ...bharat, exitDate: at(10, 6, 2025), nextMemberId: "m3", register: { ...cert, memberNo: 2, occupation: "Teacher" } };
  const buyer = member("m3", "Charu Demo", "102", { joinDate: at(10, 6, 2025), previousMemberId: "m2" });
  const first = { ...asha, register: { ...cert, shareCertificateNo: "1", shareFrom: 1, shareTo: 10 } };
  const END = at(31, 3, 2026);
  const books = { balances: new Map([["shareCapital", { closing: -1000 }]]), funds: [] };
  const h = { society: "Sample Society", yearLabel: "2025-2026", start: at(1, 4, 2025), asOf: END };

  it("the shares stay with the seller until they are passed on, so that none get lost", () => {
    const members = [first, seller, buyer];
    assert.deepEqual(sharesHeld(members, END), { shares: 20, value: 1000, face: 50 });
    assert.equal(sharesHeld(members, END, true).shares, 10, "a year locked before: as it was printed");
    const t = sharesTable(members, books, h);
    assert.deepEqual(t.rows.map((r) => [r[1], r[4]]), [["Asha Demo", "10"], ["Charu Demo", ""], ["Bharat Demo (sold the flat on 10/06/2025)", "10"]]);
    assert.equal(t.notes[0], "Agrees with the share capital in the balance sheet.");
    assert.equal(sharesTable(members, books, h, true).rows.length, 2);
  });
  it("and count once when the new owner has them", () => {
    const passed = sharesPassedOn(seller.register);
    assert.equal(passed.occupation, undefined);
    assert.equal(passed.memberNo, undefined);
    assert.deepEqual(sharesHeld([first, seller, { ...buyer, register: passed }], END), { shares: 20, value: 1000, face: 50 });
    assert.equal(sharesPassedOn({ occupation: "Teacher" }), null);
  });
  it("don't count for someone who left without a new owner", () => {
    assert.equal(sharesHeld([first, { ...seller, nextMemberId: null }], END).shares, 10);
  });
  it("numbers are given once and stay", () => {
    const a = { ...asha, register: { admissionDate: at(8, 3, 1992) } };
    const c = member("m3", "Charu Demo", "103");
    const bought = member("m0", "Dinesh Demo", "100", { joinDate: at(10, 6, 2025) });
    assert.deepEqual(inRegisterOrder([bought, c, bharat, a]).map((m) => m.id), ["m1", "m2", "m3", "m0"], "a later owner comes after the members of long standing");
    assert.equal(nextMemberNo([a, bharat]), null);
    assert.deepEqual(memberNosToGive([c, bharat, a]), [{ id: "m1", memberNo: 1 }, { id: "m2", memberNo: 2 }, { id: "m3", memberNo: 3 }]);
    const numbered = [{ ...a, register: { ...a.register, memberNo: 7 } }, { ...bharat, register: { memberNo: 3 } }, c];
    assert.deepEqual(inRegisterOrder(numbered).map((m) => m.id), ["m2", "m1", "m3"]);
    assert.deepEqual(memberNosToGive(numbered), [{ id: "m3", memberNo: 8 }]);
  });
});

describe("the letter that nothing is owed", () => {
  const demands = [{ id: "d1", name: "Maintenance", amount: 100, frequency: "monthly", mode: "same", incomeHead: "Maintenance", memberAmounts: {} }];
  const paid = (id, day, amount) => ({ id, yearId: "yb", date: day, amount, transactionType: "income", type: "credit", memberId: "m1", incomeType: "Maintenance" });
  const data = { year: { year: "2025-2026" }, members: [asha, bharat], demands, interest: { rate: 0 }, transactions: [paid("a", at(5, 4, 2025), 200), paid("b", at(20, 6, 2025), 100)] };
  it("counts the charges and the money received up to that day", () => {
    assert.equal(owedOn(data, "m1", at(1, 4, 2025)), 100, "money of a later day isn't counted");
    assert.equal(owedOn(data, "m1", at(5, 4, 2025)), -100);
    assert.equal(owedOn(data, "m1", at(31, 5, 2025)), 0);
    assert.equal(owedOn(data, "m1", at(1, 6, 2025)), 100);
    assert.equal(owedOn(data, "m1", at(20, 6, 2025)), 0);
    assert.equal(owedOn(data, "nobody", at(20, 6, 2025)), null);
  });

  describe("with interest", () => {
    const interest = { rate: 12, graceDays: 15, fromDate: null, applyTo: "dues-first", resolution: "" };
    const cleared = (more = []) => {
      const books = { ...data, interest, year: { year: "2025-2026", memberDues: { m1: { openingDue: 30000 } } }, transactions: [] };
      const due = owedOn(books, "m1", at(20, 12, 2025));
      return { ...books, transactions: [paid("all", at(20, 12, 2025), due), ...more] };
    };
    it("counts what ran since the first of the month: the amount the month's end charges", () => {
      const books = cleared();
      const day = at(24, 12, 2025);
      assert.equal(owedOn(books, "m1", day), 0, "not in the books yet");
      const charged = owedOn(books, "m1", at(31, 12, 2025));
      assert.ok(charged > 0);
      assert.deepEqual(owedForLetter(books, "m1", day), { owed: charged, interest: { amount: charged, chargedOn: at(31, 12, 2025) } });
      assert.deepEqual(owedForLetter(books, "m1", at(31, 12, 2025)), { owed: charged, interest: null }, "in the books now");
      const paidToo = { ...books, transactions: [...books.transactions, paid("int", day, charged)] };
      assert.equal(owedForLetter(paidToo, "m1", day).owed, 0);
      assert.equal(owedForLetter(paidToo, "m1", at(31, 12, 2025)).owed, 0);
    });
    it("counts only the days up to that day when nothing was paid", () => {
      const books = { ...cleared(), transactions: [] };
      const [ten, twenty] = [10, 20].map((d) => runningInterest(books, "m1", at(d, 12, 2025)).amount);
      const month = owedOn(books, "m1", at(31, 12, 2025)) - owedOn(books, "m1", at(30, 12, 2025));
      assert.ok(Math.abs(ten - (month * 10) / 31) < 2 && Math.abs(twenty - (month * 20) / 31) < 2, `${ten} ${twenty} ${month}`);
      assert.equal(runningInterest({ ...books, interest: { ...interest, rate: 0 } }, "m1", at(10, 12, 2025)), null);
      // Written off on a later day: owed until then.
      const later = { ...books, year: { ...books.year, memberDues: { m1: { openingDue: 30000, writeOffs: { w: { date: at(15, 12, 2025), lines: [{ account: "exp:Bad debts written off", amount: 40000 }], meetingDate: at(1, 12, 2025), certificate: "1" } } } } } };
      assert.equal(runningInterest(later, "m1", at(10, 12, 2025)).amount, ten);
    });
  });

  it("doesn't say that dues were paid which were given up or taken over", () => {
    const writeOff = (date, amount, more = {}) => ({ date, lines: [{ account: "exp:Bad debts written off", amount }], meetingDate: date, certificate: "1", ...more });
    const years = [{ memberDues: { m1: { writeOffs: { a: writeOff(at(10, 12, 2025), 730) } } } }, { memberDues: { m1: { writeOffs: { b: writeOff(at(9, 9, 2024), 45, { interestOnly: true }) } }, m2: { writeOffs: { c: writeOff(at(1, 5, 2025), 99) } } } }, {}];
    const list = notPaid(years, undefined, "m1", at(10, 12, 2025));
    const text = paidText(0, list);
    assert.equal(
      text,
      "The society took off ₹45.00 of interest on 09/09/2024; it was not paid. The society gave up ₹730.00 of the dues and wrote it off in its books on 10/12/2025; it was not paid. All the other charges up to that date are paid, as the society's books show.",
    );
    assert.equal(notPaid(years, undefined, "m1", at(9, 12, 2025)).length, 1, "not before its day");
    assert.equal(paidText(0, []), "All maintenance and other charges up to that date are paid, as the society's books show.");
    assert.match(paidText(-250, []), /books show, and ₹250\.00 is paid in advance\.$/);
    const seller = { ...asha, exitDate: at(10, 8, 2025), nextMemberId: "m3" };
    const buyer = member("m3", "Charu Demo", "101", { joinDate: at(10, 8, 2025), previousMemberId: "m1", transferBalance: "carry" });
    const sold = buildYearStatements({ members: [seller, buyer], yearLabel: "2025-2026", demands, transactions: [] });
    assert.match(paidText(0, notPaid([], sold.get("m1"), "m1", at(10, 8, 2025))), /^Charu Demo took over ₹500\.00 of the dues with the flat on 10\/08\/2025\. All the other charges/);
    assert.deepEqual(notPaid([], sold.get("m1"), "m1", at(9, 8, 2025)), []);
    // The year's own ledger knows what was really taken off, once the rate was lowered.
    const lowered = { rows: [{ kind: "write-off", date: at(1, 6, 2025), credit: 131, enteredOff: 315, writeOff: { interestOnly: true } }] };
    assert.deepEqual(notPaid([], lowered, "m1", at(10, 8, 2025)), [{ how: "interestOff", amount: 131, date: at(1, 6, 2025) }]);
    // So does that of the year before, when the letter is written this year.
    const before = { rows: [{ kind: "write-off", date: at(31, 3, 2025), credit: 298, enteredOff: 500, writeOff: { interestOnly: true } }] };
    assert.deepEqual(notPaid([], lowered, "m1", at(10, 8, 2025), before).map((n) => n.amount), [298, 131]);
    assert.match(paidText(0, notPaid([], undefined, "m1", at(10, 8, 2025), before)), /^The society took off ₹298\.00 of interest on 31\/03\/2025; it was not paid\./);
    assert.deepEqual(notPaid([], undefined, "m1", at(10, 10, 2026), sold.get("m1")).map((n) => [n.amount, n.by]), [[500, "Charu Demo"]], "taken over last year");
    // Last year is locked with the sale in it, and the sale was undone since: Asha owns the flat again.
    const letter = (members) => notPaid([], buildYearStatements({ members, yearLabel: "2026-2027", demands, transactions: [] }).get("m1"), "m1", at(10, 10, 2026), sold.get("m1"));
    assert.deepEqual(letter([seller, buyer]).map((n) => n.by), ["Charu Demo"], "the sale stands");
    assert.deepEqual(letter([{ ...asha, exitDate: null, nextMemberId: null }]), []);
  });

  it("knows which of last year's dues are in the books without names, as they are on its day", () => {
    const chart = { custom: { md: { name: "Member dues", side: "asset", createdAt: 1 }, ad: { name: "Advances from members", side: "liability", createdAt: 2 } } };
    const left = (openingBalances, entries = [], day = at(1, 10, 2025)) => {
      const year = { id: "yb", year: "2025-2026", demands: Object.fromEntries(demands.map((d) => [d.id, d])), openingBalances };
      return unnamedDues(accountsOfYear(year, entries, statementsOfYear(year, [asha, bharat], entries), chart, at(1, 5, 2026)), day);
    };
    const md = { o1: { account: "custom:md", amount: 18500 } };
    const received = { ...paid("r", at(10, 6, 2025), 3500), memberId: "", incomeType: PREVIOUS_DUES_HEAD };
    assert.equal(left(md), 18500);
    assert.deepEqual([9, 10].map((d) => left(md, [received], at(d, 6, 2025))), [18500, 15000], "money received later was still owed then");
    assert.deepEqual([left(md, [{ ...received, amount: 18500 }]), left({}), left({ o2: { account: "custom:ad", amount: 900 } })], [0, 0, 0], "all in, none, only paid ahead");
  });

  it("speaks of its own flat only when another flat in the same name owes", () => {
    const books = (...others) => ({ ...data, members: [asha, bharat, ...others] });
    const second = member("m9", " asha  demo", "105");
    const found = (b, day = at(5, 4, 2025)) => otherFlatsOwing(b, asha, day).map((o) => [o.member.id, o.owed]);
    assert.deepEqual(found(books(second)), [["m9", 100]]);
    assert.deepEqual(found(books(second), at(20, 6, 2025)), [["m9", 300]]);
    assert.deepEqual(found(books()), [], "Bharat's is no concern of hers");
    assert.deepEqual(found({ ...books(second), transactions: [...data.transactions, { ...paid("x", at(5, 4, 2025), 100), memberId: "m9" }] }), [], "paid");
    assert.deepEqual(found(books({ ...second, flatNumber: "101" })), [], "the same flat");
    assert.equal(paidText(0, [], true), "All maintenance and other charges for this flat up to that date are paid, as the society's books show.");
  });

  it("waits until last year's dues are those this year starts with", () => {
    const now = at(20, 6, 2025);
    const of = (openings, { members = [asha, bharat], year = {}, last = { members }, chart } = {}) => {
      const statements = (label, who, memberDues = {}) => buildYearStatements({ members: who, yearLabel: label, demands, memberDues, transactions: [], now });
      const books = { year: { year: "2025-2026", openingFrom: "ya", memberDues: openings, ...year }, previousYear: { id: "ya", year: "2024-2025", createdAt: 1 }, members, statements: statements("2025-2026", members, openings), chart };
      return (id) => otherDuesLastYear(books, { statements: statements("2024-2025", last.members), demands }, id, now);
    };
    const nothing = of({});
    assert.deepEqual([nothing("m1").closing, nothing("m1").opening], [1200, 0]);
    const one = of({ m1: { openingDue: 1200 }, m2: { openingDue: 900 } });
    assert.equal(one("m1"), null);
    assert.equal(one("m2").closing, 1200, "changed since");
    assert.equal(of({}, { year: { lock: { lockedAt: 1 } } })("m1"), null);
    // The seller's dues, taken over with the flat this year.
    const seller = { ...asha, exitDate: at(10, 5, 2025), nextMemberId: "m3" };
    const buyer = (more = {}) => member("m3", "Charu Demo", "101", { joinDate: at(10, 5, 2025), previousMemberId: "m1", transferBalance: "carry", ...more });
    assert.equal(of({}, { members: [seller, buyer()] })("m3").member.id, "m1");
    assert.equal(of({}, { members: [seller, buyer({ transferBalance: "settle" })] })("m3"), null);
    // Sold in a year locked with its own list: the two openings are divided by hand.
    const before = { members: [{ ...asha, exitDate: at(10, 2, 2025), nextMemberId: "m3" }, buyer({ joinDate: at(10, 2, 2025) })], last: { members: [asha] } };
    const byHand = of({ m1: { openingDue: 0 }, m3: { openingDue: 1200 } }, before);
    assert.deepEqual([byHand("m1"), byHand("m3")], [null, null]);
    assert.equal(of({ m1: { openingDue: 0 }, m3: { openingDue: 700 } }, before)("m3").closing, 0, "but not what is lost on the way");
    // Bharat's part of last year's dues in one amount was entered in his account.
    const chart = { custom: { md: { name: "Member dues", side: "asset", createdAt: 1 } } };
    const part = (toMembers) => of({ m1: { openingDue: 1200 }, m2: { openingDue: 1500 } }, { year: { openingBalances: { o1: { account: "custom:md", amount: 700 - toMembers, was: 700, toMembers } } }, chart })("m2");
    assert.equal(part(300), null);
    assert.equal(part(200).opening, 1500, "more than came out of it");
  });
});

describe("a sale dated in a year that keeps its own list of members", () => {
  const locked = (id, label) => ({ id, year: label, lock: { lockedAt: 1 }, chartSnapshot: { audited: { members: membersToLock([asha]) } } });
  const [first, second, open] = [locked("y1", "2023-2024"), locked("y2", "2024-2025"), { id: "y3", year: "2025-2026" }];
  it("has to be put into the next year's opening balances by hand", () => {
    const found = saleInLockedYears([open, second, first], at(15, 2, 2025), true);
    assert.deepEqual([found.locked, found.next.id], [["2024-2025"], "y3"]);
    assert.deepEqual(saleInLockedYears([open, second, first], at(15, 2, 2024), false).locked, ["2023-2024", "2024-2025"]);
    assert.equal(saleInLockedYears([second], at(15, 2, 2025), true).next, null, "not added yet");
  });
  it("needs nothing where no charge and no balance changes hands", () => {
    assert.equal(saleInLockedYears([open, second], at(10, 3, 2025), false), null);
    assert.ok(saleInLockedYears([open, second], at(10, 3, 2025), true));
    assert.equal(saleInLockedYears([open, second], at(1, 4, 2025), true), null);
    assert.equal(saleInLockedYears([{ ...second, chartSnapshot: null }, open], at(15, 2, 2025), true), null, "locked before the list was kept: that year is asked about");
  });
});

describe("the payment details printed on bills", () => {
  const check = (more) => checkPaymentDetails({ gstin: "", pan: "", ifsc: "", upiId: "", ...more });
  it("are looked at before they are saved", () => {
    assert.equal(check({}), "");
    assert.equal(check({ gstin: "27AAAAS1234A1Z5", pan: "AAAAS1234A", ifsc: "ABCD0123456", upiId: "society@okbank" }), "");
    assert.match(check({ upiId: "9876543210" }), /name@bank/);
    assert.match(check({ ifsc: "ABCD12" }), /11 characters/);
    assert.match(check({ gstin: "ABC" }), /15 characters/);
    assert.match(check({ gstin: "27AAAAS1234A1Z5", pan: "BBBBS1234A" }), /check both/);
  });
});

describe("undoing a sale", () => {
  const seller = { id: "s", name: "Asha Demo", nextMemberId: "b" };
  const buyer = { id: "b", name: "Charu Demo", previousMemberId: "s" };
  const year = (memberDues, more = {}) => ({ id: "y", year: "2026-2027", memberDues, ...more });
  const path = "financialYears/y/memberDues";
  it("gives the seller back what the new owner started the year with", () => {
    const { updates, text, stop } = duesBackToSeller(buyer, seller, [
      year({ s: { openingDue: 500, openingInterest: 20, openingParts: [{ name: "Water", amount: 480 }, { name: "Interest", amount: 20 }] }, b: { openingDue: 1600, openingInterest: 60, openingParts: [{ name: "Water", amount: 1540 }, { name: "Interest", amount: 60 }] } }),
      { id: "z", year: "2025-2026", memberDues: { s: { openingDue: 9 } } },
    ]);
    assert.equal(stop, "");
    assert.deepEqual(updates, {
      [`${path}/b`]: null,
      [`${path}/s/openingDue`]: 2100,
      [`${path}/s/openingInterest`]: 80,
      [`${path}/s/openingParts`]: [{ name: "Water", amount: 2020 }, { name: "Interest", amount: 80 }],
    });
    assert.match(text, /^What Charu Demo started the year with goes back to Asha Demo's account: ₹1,600\.00 \(FY 2026-2027\)\.$/);
  });
  it("also what was paid ahead; the kinds are left out when they no longer make up the whole", () => {
    const { updates, text } = duesBackToSeller(buyer, seller, [year({ s: { openingDue: 500, openingParts: [{ name: "Water", amount: 500 }] }, b: { openingDue: -200 } })]);
    assert.deepEqual(updates, { [`${path}/b`]: null, [`${path}/s/openingDue`]: 300, [`${path}/s/openingInterest`]: null, [`${path}/s/openingParts`]: null });
    assert.match(text, /₹200\.00 paid in advance \(FY 2026-2027\)/);
  });
  it("leaves locked years alone, and stops for dues that were written off", () => {
    assert.deepEqual(duesBackToSeller(buyer, seller, [year({ b: { openingDue: 1600 } }, { lock: { at: 1 } })]), { updates: {}, text: "", stop: "" });
    assert.match(duesBackToSeller(buyer, seller, [year({ b: { openingDue: 1600, writeOffs: { w: {} } } })]).stop, /Charu Demo.*in 2026-27\. Undo that in their ledger first/);
  });
  it("loses nothing of a year locked with the buyer in it, when that is brought forward", () => {
    const flat = { wing: "A", flatNumber: "101" };
    const other = member("o", "Bharat Demo", "102");
    const demands = { d1: { name: "Maintenance", amount: 1000, frequency: "monthly", mode: "same", incomeHead: "Maintenance" }, d2: { name: "Shed", amount: 100, frequency: "monthly", mode: "same", incomeHead: "Maintenance", order: 1 } };
    const interest = { rate: 12, graceDays: 0, applyTo: "dues-first" };
    const forward = (y, members) => {
      const last = statementsOfYear(y, members, []);
      const closed = [...last.statements.values()].reduce((sum, s) => sum + s.closingDue, 0);
      return { last, closed, ...membersCarriedForward(members, "2026-2027", last.statements, last.demands) };
    };
    const never = forward({ id: "x", year: "2025-2026", demands }, [{ id: "s", name: "Asha Demo", ...flat }, other]);
    for (const transferBalance of ["settle", "carry"]) {
      const sold = [{ ...seller, ...flat, exitDate: at(10, 1, 2026) }, { ...buyer, ...flat, joinDate: at(10, 1, 2026), transferBalance }, other];
      const locked = (more) => ({ id: "x", year: "2025-2026", demands, lock: { lockedAt: 1 }, chartSnapshot: { audited: { members: membersToLock(sold) } }, ...more });
      // The sale is undone: the seller is the owner as before, and the buyer is no member any more.
      const undone = [{ id: "s", name: "Asha Demo", ...flat }, other];
      const { last, closed, dues, arrears } = forward(locked(), undone);
      assert.deepEqual([dues.s, arrears], [never.dues.s, never.arrears], transferBalance);
      assert.equal(arrears, closed);
      const statements = statementsOfYear({ id: "z", year: "2026-2027", memberDues: dues }, undone, []).statements;
      assert.deepEqual(changedSinceLastYear(undone, "2026-2027", last, statements), [], "nothing to bring forward again");
      // With interest in what both closed with.
      const more = forward(locked({ interest }), undone);
      assert.ok(more.dues.s.openingInterest > 0);
      assert.deepEqual([more.arrears, more.dues.s.openingParts.reduce((sum, p) => sum + p.amount, 0)], [more.closed, more.dues.s.openingDue]);
      assert.equal(more.dues.s.openingParts.find((p) => p.name === "Interest on arrears").amount, more.dues.s.openingInterest);
      // The flat sold again since, to somebody else: what the first buyer closed with is still the seller's.
      const again = [{ ...seller, ...flat, exitDate: at(1, 8, 2026), nextMemberId: "n" }, { id: "n", name: "Dinesh Demo", ...flat, previousMemberId: "s", joinDate: at(1, 8, 2026), transferBalance }, other];
      assert.deepEqual(forward(locked(), again).dues.s, never.dues.s);
    }
  });
});
