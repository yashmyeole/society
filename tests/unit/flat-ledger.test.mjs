import { test } from "node:test";
import assert from "node:assert";
import * as d from "../../src/lib/memberDues.ts";

test("flat-wise ledger across owners", () => {
  const dt = (s) => { const [dd, mm, yy] = s.split('/'); return new Date(+yy, +mm - 1, +dd).getTime(); };
  const now = dt('15/12/2026');
  const check = (label, cond, extra = "") => assert.ok(cond, extra !== "" ? `${label} -> ${extra}` : label);
  const pay = (id, mid, date, amount, extra = {}) => ({ id, date: dt(date), amount, transactionType: 'income', type: 'credit', memberId: mid, incomeType: 'Member Contribution A/C', paymentMethod: 'upi', receiptNumber: 'R' + id, ...extra });
  const head = (id, name, frequency, amount, extra = {}) => ({ id, name, frequency, amount, mode: 'same', memberAmounts: {}, dueDate: null, incomeHead: 'Member Contribution A/C', order: 0, ...extra });
  const heads = [head('mnt', 'Maintenance', 'monthly', 500), head('sf', 'Sinking Fund', 'yearly', 1200, { order: 1 })];
  const o = { id: 'o', name: 'Prakash L.More', wing: 'A', flatNumber: 'G-001' };
  const p1 = { id: 'p1', name: 'Meena S.Kulkarni', wing: 'A', flatNumber: '101', exitDate: dt('15/09/2025'), nextMemberId: 'p2' };
  const p2 = { id: 'p2', name: 'Suresh Joshi', wing: 'a ', flatNumber: ' 101', joinDate: dt('15/09/2025'), previousMemberId: 'p1', transferBalance: 'settle' };
  const flats = (members, opts = {}) => {
    const st = d.buildYearStatements({ members, yearLabel: '2025-2026', demands: heads, now, transactions: [], ...opts });
    const ordered = d.orderMembersByFlat(members).map((m) => st.get(m.id));
    return { st, ordered, flats: d.buildFlatStatements(ordered) };
  };
  const sumClosing = (f) => Math.round(f.owners.reduce((s, o) => s + o.closingDue, 0) * 100) / 100;

  let r = flats([o, p1, p2], { memberDues: { p1: { openingDue: 300 } }, transactions: [pay('1', 'p1', '10/04/2025', 3000), pay('2', 'p2', '10/10/2025', 3600), pay('3', 'o', '01/05/2025', 7200)] });
  check('2 flats (key ignores case/spaces)', r.flats.length === 2 && r.flats[1].owners.map((x) => x.member.id).join() === 'p1,p2', r.flats.map((f) => f.key).join(' / '));
  let f = r.flats[1];
  check('flat opening = seller opening 300', f.openingDue === 300);
  check('flat demand = 3600 + 3600 = 7200', f.demandTotal === 7200 && f.charges.map((c) => `${c.name}:${c.demand}`).join() === 'Maintenance:6000,Sinking Fund:1200');
  check('flat paid = 6600', f.netPaid === 6600);
  check('closing = seller 900 due + buyer 0 = 900', f.closingDue === 900 && f.closingDue === sumClosing(f), `${f.closingDue} owners ${f.owners.map((x) => x.closingDue)}`);
  const own = f.rows.filter((x) => x.kind === 'ownership');
  check('one ownership row, no transfer rows', own.length === 1 && !f.rows.some((x) => x.kind === 'transfer-in' || x.kind === 'transfer-out'));
  check('ownership row text', own[0].particulars === 'Flat transferred from Meena S.Kulkarni to Suresh Joshi – ₹900.00 Due to be settled by Meena S.Kulkarni' && own[0].debit === 0 && own[0].credit === 0, own[0].particulars);
  check('ownership row on 15/09 after Sep demands, before Oct', (() => { const i = f.rows.indexOf(own[0]); return f.rows[i - 1].particulars.startsWith('Maintenance – Sep 2025') && f.rows[i + 1].particulars === 'Maintenance – Oct 2025' && f.rows[i + 1].memberName === 'Suresh Joshi'; })());
  check('member column for rows', f.rows[0].memberName === 'Meena S.Kulkarni' && own[0].memberName === 'Meena S.Kulkarni → Suresh Joshi');
  check('running balance ends at closing', f.rows[f.rows.length - 1].balance === f.closingDue);
  check('single-owner flat = member statement', r.flats[0].closingDue === r.st.get('o').closingDue && r.flats[0].rows.length === r.st.get('o').rows.length && r.flats[0].owners.length === 1);
  check('not double charged', !f.doubleCharged && !r.flats[0].doubleCharged);
  check('owners label', d.flatOwnersLabel(f) === 'Meena S.Kulkarni → Suresh Joshi' && f.location === 'A - 101');

  const p2c = { ...p2, transferBalance: 'carry' };
  r = flats([p1, p2c], { memberDues: { p1: { openingDue: 300 } }, transactions: [pay('1', 'p1', '10/04/2025', 3000), pay('2', 'p2', '10/10/2025', 3600)] });
  f = r.flats[0];
  check('seller 0, buyer carries 900', r.st.get('p1').closingDue === 0 && r.st.get('p2').closingDue === 900);
  check('flat closing same 900, transfer rows cancel', f.closingDue === 900 && f.transferNet === 0 && f.debitTotal - f.creditTotal + f.openingDue === 900);
  check('carry text', f.rows.find((x) => x.kind === 'ownership').particulars.endsWith('₹900.00 Due carried to the new owner'));
  r = flats([p1, p2c], { transactions: [pay('1', 'p1', '10/04/2025', 4000)] });
  check('carry advance: seller paid 4000 vs 3600 -> flat 400 adv - buyer demand 3600 => 3200 due', r.flats[0].closingDue === 3200 && sumClosing(r.flats[0]) === 3200, r.flats[0].closingDue);

  const dup = { id: 'dup', name: 'Duplicate', wing: 'A', flatNumber: '101' };
  r = flats([o, dup, { ...o, id: 'o2', name: 'More again' }]);
  check('two members on same flat, same months -> doubleCharged', r.flats[0].doubleCharged && r.flats[0].owners.length === 2 && !r.flats[1].doubleCharged);
  const nf = [{ id: 'x', name: 'No Flat' }, { id: 'y', name: 'Also No Flat' }];
  r = flats(nf);
  check('members without flat stay separate', r.flats.length === 2 && r.flats[0].location === 'No Flat');
  const p1b = { ...p1, wing: 'B' };
  r = flats([p1b, p2]);
  check('buyer typed under a different flat: transfer rows kept in each', r.flats.length === 2 && r.flats[0].rows.some((x) => x.kind === 'transfer-out') && r.flats[1].rows.some((x) => x.kind === 'transfer-in'));
  const p1l = { ...p1, exitDate: dt('15/09/2024') }; const p2l = { ...p2, joinDate: dt('15/09/2024') };
  r = flats([p1l, p2l], { memberDues: { p1: { openingDue: 250 } } });
  check('transfer in an earlier year: no ownership row, seller arrears still in flat', r.flats[0].rows.every((x) => x.kind !== 'ownership') && r.flats[0].openingDue === 250 && r.flats[0].closingDue === 250 + 7200);
  check('upcoming handled', (() => { const st = d.buildYearStatements({ members: [p1, p2], yearLabel: '2026-2027', demands: heads, now, transactions: [] }); const fl = d.buildFlatStatements([st.get('p2')]); return fl[0].hasUpcomingDemand && fl[0].dueAsOfToday < fl[0].closingDue; })());
});
