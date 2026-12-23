import { test } from "node:test";
import assert from "node:assert";
import * as d from "../../src/lib/memberDues.ts";

test("member dues: flat sold during the year", () => {
  const dt = (s) => { const [dd, mm, yy] = s.split('/'); return new Date(+yy, +mm - 1, +dd).getTime(); };
  const now = dt('15/12/2026');
  const check = (label, cond, extra = "") => assert.ok(cond, extra !== "" ? `${label} -> ${extra}` : label);
  const pay = (id, mid, date, amount, extra = {}) => ({ id, date: dt(date), amount, transactionType: 'income', type: 'credit', memberId: mid, incomeType: 'Member Contribution A/C', paymentMethod: 'cash', receiptNumber: 'R' + id, ...extra });
  const settings = { monthlyCharge: 1000, billingCycle: 'monthly' }; const demands = d.normaliseDemands({ maintenance: settings });

  // Transfer of A-101 on 15/09/2025 from P1 to P2, settle mode
  const p1 = { id: 'p1', name: 'Meena S.Kulkarni', wing: 'A', flatNumber: '101', exitDate: dt('15/09/2025'), nextMemberId: 'p2' };
  const p2 = { id: 'p2', name: 'New Owner', wing: 'A', flatNumber: '101', joinDate: dt('15/09/2025'), previousMemberId: 'p1', transferBalance: 'settle' };
  const other = { id: 'o', name: 'Prakash L.More', wing: 'A', flatNumber: 'G-001' };
  let tx = [pay('1', 'p1', '10/04/2025', 7000), pay('2', 'p1', '15/09/2025', 0 + 2000), pay('3', 'p2', '05/10/2025', 6140)];
  let st = d.buildYearStatements({ members: [p1, p2, other], yearLabel: '2025-2026', demands, transactions: tx, now });
  let s1 = st.get('p1'), s2 = st.get('p2');
  check('labels', d.membershipLabel(p1) === 'till Sep 2025' && d.membershipLabel(p2) === 'from Oct 2025', d.membershipLabel(p1) + ' / ' + d.membershipLabel(p2));
  check('option label', d.formatMemberOptionLabel(p1) === 'A - 101 - Meena S.Kulkarni (till Sep 2025)');
  check('P1 charged Apr-Sep = 6000', s1.demandTotal === 6000);
  check('P2 charged Oct-Mar = 6000', s2.demandTotal === 6000);
  check('P1 settle: paid 9000 -> 3000 advance stays with P1', s1.closingDue === -3000 && s1.transferNet === 0, d.formatDueBalance(s1.closingDue));
  check('P1 transfer-out marker row last on 15/09 after same-day payment', s1.rows[s1.rows.length-1].kind === 'transfer-out' && s1.rows[s1.rows.length-2].key === '2', s1.rows[s1.rows.length-1].particulars);
  check('P2 first row transfer-in marker', s2.rows[0].kind === 'transfer-in' && s2.rows[0].debit === 0 && s2.rows[0].credit === 0, s2.rows[0].particulars);
  check('P2 paid 6140 vs 6000 -> 140 advance', s2.closingDue === -140, d.formatDueBalance(s2.closingDue));
  check('other member unaffected full year 12000', st.get('o').demandTotal === 12000);

  // carry mode: P1 had 500 arrears opening, paid 3000 by transfer -> Apr-Sep 6000 + 500 - 3000 = 3500 due moves to P2
  const p2c = { ...p2, transferBalance: 'carry' };
  tx = [pay('1', 'p1', '10/04/2025', 3000), pay('3', 'p2', '05/10/2025', 9500)];
  st = d.buildYearStatements({ members: [p2c, p1, other], yearLabel: '2025-26', demands, memberDues: { p1: { openingDue: 500 } }, transactions: tx, now });
  s1 = st.get('p1'); s2 = st.get('p2');
  check('carry: P1 balance at transfer 3500 due', s1.transferredOut.balanceAtTransfer === 3500);
  check('carry: P1 closes Nil', s1.closingDue === 0, d.formatDueBalance(s1.closingDue));
  check('carry: P2 takes over 3500 arrears', s2.transferredIn.amount === 3500 && s2.rows[0].debit === 3500, s2.rows[0].particulars);
  check('carry: P2 3500 + 6000 - 9500 = Nil', s2.closingDue === 0);
  check('carry: flat total = demand 12000 + 500', s1.demandTotal + s2.demandTotal === 12000);

  // transfer on the 1st: Oct belongs to the buyer
  const q1 = { id: 'q1', name: 'Seller', exitDate: dt('01/10/2025'), nextMemberId: 'q2' };
  const q2 = { id: 'q2', name: 'Buyer', joinDate: dt('01/10/2025'), previousMemberId: 'q1' };
  check('1st-of-month labels', d.membershipLabel(q1) === 'till Sep 2025' && d.membershipLabel(q2) === 'from Oct 2025');
  // quarterly split: transfer 15/08 -> seller Jul-Aug, buyer Sep
  const sch1 = d.buildHeadSchedule('2025-2026', { id: 'q', name: 'Maintenance', frequency: 'quarterly', mode: 'same', amount: 3000, memberAmounts: {}, dueDate: null, incomeHead: 'Member Contribution A/C', order: 0 }, 3000, { id: 'x', name: 'x', exitDate: dt('15/08/2025') });
  const sch2 = d.buildHeadSchedule('2025-2026', { id: 'q', name: 'Maintenance', frequency: 'quarterly', mode: 'same', amount: 3000, memberAmounts: {}, dueDate: null, incomeHead: 'Member Contribution A/C', order: 0 }, 3000, { id: 'y', name: 'y', joinDate: dt('15/08/2025') });
  check('quarterly seller part', sch1.length === 2 && sch1[1].amount === 2000 && sch1[1].particulars === 'Maintenance – Jul 2025 – Aug 2025 (part period)', JSON.stringify(sch1[1]));
  check('quarterly buyer part', sch2[0].amount === 1000 && sch2[0].particulars === 'Maintenance – Sep 2025 (part period)' && sch2.length === 3, JSON.stringify(sch2[0]));

  // next FY: seller inactive (no demand), buyer full year, no transfer rows
  st = d.buildYearStatements({ members: [p1, p2], yearLabel: '2026-2027', demands, memberDues: { p1: { openingDue: -3000 } }, transactions: [], now });
  check('next FY: seller no demand, keeps carried advance', st.get('p1').demandTotal === 0 && st.get('p1').closingDue === -3000 && st.get('p1').rows.length === 0);
  check('next FY: buyer full year, no marker', st.get('p2').demandTotal === 12000 && st.get('p2').rows.every(r => r.kind === 'demand'));
  check('active in year', !d.isMemberActiveInYear(p1, '2026-2027') && d.isMemberActiveInYear(p1, '2025-2026') && !d.isMemberActiveInYear(p2, '2024-2025'));
  check('relevant: inactive seller with carried balance still listed', d.isStatementRelevant(st.get('p1'), '2026-2027'));
  check('flat order kept, owners together', d.orderMembersByFlat([other, p2, q1, p1]).map(m => m.id).join() === 'o,p1,p2,q1', d.orderMembersByFlat([other, p2, q1, p1]).map(m => m.id).join());
});

test("room number of an entry in the transactions table", () => {
  const members = [
    { id: "a", name: "Meena S.Kulkarni", wing: "A", flatNumber: "101" },
    { id: "b", name: "Prakash L.More", wing: "", flatNumber: "G-002" },
    { id: "c1", name: "Asha Joshi", wing: "A", flatNumber: "201" },
    { id: "c2", name: "Asha Joshi", wing: "A", flatNumber: "202" },
  ];
  const income = (extra) => ({ id: "x", date: 0, amount: 1, transactionType: "income", ...extra });
  const room = (t) => d.entryLocation(t, members);
  assert.equal(room(income({ memberId: "a", memberName: "Old spelling" })), "A - 101", "by member");
  assert.equal(room(income({ memberName: " prakash l.more " })), "G-002", "older entry, by name; no wing");
  assert.equal(room(income({ memberId: "c2", memberName: "Asha Joshi" })), "A - 202", "one of two flats");
  assert.equal(room(income({ memberName: "Asha Joshi" })), "", "name in two flats: not guessed");
  assert.equal(room(income({ memberId: "gone", memberName: "Asha Joshi" })), "", "deleted member");
  assert.equal(room(income({ memberName: "Bank Interest" })), "", "not from a member");
  assert.equal(room(income({})), "", "no name");
  assert.equal(room({ ...income({ memberId: "a" }), transactionType: "expense" }), "", "expense");
});
