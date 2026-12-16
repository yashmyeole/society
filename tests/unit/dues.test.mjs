import { test } from "node:test";
import assert from "node:assert";
import * as d from "../../src/lib/memberDues.ts";

test("member dues: advance and arrears, several demand heads", () => {
  const dt = (s) => { const [dd, mm, yy] = s.split('/'); return new Date(+yy, +mm - 1, +dd).getTime(); };
  const now = dt('15/12/2026');
  const check = (label, cond, extra = "") => assert.ok(cond, extra !== "" ? `${label} -> ${extra}` : label);
  const pay = (id, mid, date, amount, extra = {}) => ({ id, date: dt(date), amount, transactionType: 'income', type: 'credit', memberId: mid, incomeType: 'Member Contribution A/C', paymentMethod: 'upi', receiptNumber: 'R' + id, ...extra });
  // helpers: legacy single setting -> heads ; explicit heads
  const H = (s, memberDues) => d.normaliseDemands({ maintenance: s, memberDues });
  const head = (id, name, frequency, amount, extra = {}) => ({ id, name, frequency, amount, mode: 'same', memberAmounts: {}, dueDate: null, incomeHead: 'Member Contribution A/C', order: 0, ...extra });
  const m = { id: 'm1', name: 'Meena S.Kulkarni', wing: 'A', flatNumber: '101' };
  const one = (opts) => d.buildMemberStatement({ member: m, now, transactions: [], ...opts });

  let s = one({ yearLabel: '2025-2026', demands: H({ monthlyCharge: 1000, billingCycle: 'monthly' }), transactions: [pay('1', 'm1', '10/07/2025', 7000), pay('2', 'm1', '29/09/2025', 5140)] });
  check('A overpaid 140 -> Advance', s.demandTotal === 12000 && s.netPaid === 12140 && d.formatDueBalance(s.closingDue) === '₹140.00 Advance');
  check('A first row', s.rows[0].particulars === 'Maintenance – Apr 2025');
  s = one({ yearLabel: '2025-26', demands: H({ monthlyCharge: 1000, billingCycle: 'quarterly' }), dues: { openingDue: 500 }, transactions: [pay('1', 'm1', '01/04/2025', 3000), pay('2', 'm1', '05/07/2025', 3000), pay('3', 'm1', '10/07/2025', 3000, { type: 'debit' })] });
  check('B quarterly + arrears + reversal = 9500 Due', s.closingDue === 9500 && s.rows[0].particulars === 'Maintenance – Apr 2025 – Jun 2025' && s.rows[1].kind === 'payment');
  s = one({ yearLabel: '2025-2026', demands: [], legacyOpening: 200 });
  check('C legacy opening flips sign', s.openingDue === -200 && s.openingIsLegacy);
  s = one({ yearLabel: '2025-2026', demands: H({ monthlyCharge: 1000, billingCycle: 'yearly' }, { m1: { monthlyCharge: 1500 } }), dues: { openingDue: -140 },
    transactions: [pay('1', '', '01/05/2025', 18000, { memberId: '', memberName: ' meena  s.kulkarni ' }), pay('2', 'm1', '01/06/2025', 2500, { incomeType: 'Transfer Fee' }),
      { id: 'e1', date: dt('02/06/2025'), amount: 140, transactionType: 'expense', expenseType: 'Advance Return', reason: 'Meena S.Kulkarni' }] });
  check('D legacy per-member monthly 1500 -> yearly 18000, refund, Nil', s.charges[0].amount === 18000 && s.charges[0].source === 'member' && s.closingDue === 0 && s.otherEntries.length === 1);
  check('E unparseable year -> one row', one({ yearLabel: 'Current', demands: H({ monthlyCharge: 100, billingCycle: 'monthly' }) }).rows.length === 1);
  check('F no legacy setting -> no heads', d.normaliseDemands({}).length === 0 && d.normaliseDemands(null).length === 0);
  check('F demands node wins over legacy', d.normaliseDemands({ demands: { x: { name: 'Water', amount: 50, frequency: 'monthly' } }, maintenance: { monthlyCharge: 500 } }).map(h => h.name).join() === 'Water');

  const heads = [
    head('mnt', 'Maintenance', 'monthly', 500, { order: 0 }),
    head('sf', 'Sinking Fund', 'yearly', 1200, { order: 1 }),
    head('pk', 'Parking Charges', 'monthly', 0, { mode: 'per-member', memberAmounts: { m1: 300 }, order: 2 }),
    head('pt', 'Painting Contribution', 'one-time', 5000, { dueDate: dt('01/12/2025'), incomeHead: 'Conveyance Deed Contribution', order: 3 }),
  ];
  s = one({ yearLabel: '2025-2026', demands: heads, transactions: [pay('1', 'm1', '05/04/2025', 6000), pay('2', 'm1', '05/12/2025', 5000, { incomeType: 'Conveyance Deed Contribution' })] });
  check('demand = 6000 + 1200 + 3600 + 5000 = 15800', s.demandTotal === 15800, s.demandTotal);
  check('charges breakdown', s.charges.map(c => `${c.name}:${c.demand}:${c.source}`).join('|') === 'Maintenance:6000:default|Sinking Fund:1200:default|Parking Charges:3600:member|Painting Contribution:5000:default', s.charges.map(c => `${c.name}:${c.demand}:${c.source}`).join('|'));
  check('Apr 1 rows in head order', s.rows.slice(0, 3).map(r => r.particulars).join(' | ') === 'Maintenance – Apr 2025 | Sinking Fund – Apr 2025 – Mar 2026 | Parking Charges – Apr 2025');
  check('paid-via head receipt counted (not "other")', s.netPaid === 11000 && s.otherEntries.length === 0 && s.paidByHead.length === 2);
  check('closing 15800 - 11000 = 4800 Due', s.closingDue === 4800);
  const other = { id: 'm2', name: 'Prakash L.More', wing: 'A', flatNumber: 'G-001' };
  let st = d.buildYearStatements({ members: [other, m], yearLabel: '2025-2026', demands: heads, transactions: [], now });
  check('member without parking amount not charged parking', st.get('m2').charges.find(c => c.headId === 'pk').demand === 0 && st.get('m2').demandTotal === 12200);
  const exempt = [head('mnt', 'Maintenance', 'monthly', 500, { memberAmounts: { m2: 0, m1: 750 } })];
  st = d.buildYearStatements({ members: [other, m], yearLabel: '2025-2026', demands: exempt, transactions: [], now });
  check('same-amount exception: m1 750/month, m2 exempt (0)', st.get('m1').demandTotal === 9000 && st.get('m2').demandTotal === 0 && st.get('m2').rows.length === 0);
  check('hasAnyDemand', d.hasAnyDemand(heads) && !d.hasAnyDemand([head('x', 'X', 'monthly', 0, { mode: 'per-member' })]) && d.hasAnyDemand([head('x', 'X', 'monthly', 0, { mode: 'per-member', memberAmounts: { a: 5 } })]));
  check('annualAmount', d.annualAmount(500, 'monthly') === 6000 && d.annualAmount(1500, 'quarterly') === 6000 && d.annualAmount(5000, 'one-time') === 5000);

  const p1 = { id: 'p1', name: 'Seller', wing: 'A', flatNumber: '101', exitDate: dt('15/09/2025'), nextMemberId: 'p2' };
  const p2 = { id: 'p2', name: 'Buyer', wing: 'A', flatNumber: '101', joinDate: dt('15/09/2025'), previousMemberId: 'p1', transferBalance: 'settle' };
  const flatHeads = [
    head('mnt', 'Maintenance', 'monthly', 0, { mode: 'per-member', memberAmounts: { p1: 600 } }),
    head('sf', 'Sinking Fund', 'yearly', 1200),
    head('pt', 'Painting', 'one-time', 5000, { dueDate: dt('01/12/2025') }),
  ];
  st = d.buildYearStatements({ members: [p1, p2], yearLabel: '2025-2026', demands: flatHeads, transactions: [], now });
  const s1 = st.get('p1'), s2 = st.get('p2');
  check('buyer inherits seller per-flat amount', s2.charges[0].amount === 600 && s2.charges[0].source === 'inherited');
  check('maintenance split 6 months each', s1.charges[0].demand === 3600 && s2.charges[0].demand === 3600);
  check('yearly sinking fund split 600/600 (part period)', s1.charges[1].demand === 600 && s2.charges[1].demand === 600 && s1.rows.some(r => r.particulars === 'Sinking Fund – Apr 2025 – Sep 2025 (part period)'));
  check('one-time on 01/12 charged to buyer only', s1.charges[2].demand === 0 && s2.charges[2].demand === 5000);
  check('labels', d.membershipLabel(p1) === 'till Sep 2025' && d.membershipLabel(p2) === 'from Oct 2025');
  const p2c = { ...p2, transferBalance: 'carry' };
  st = d.buildYearStatements({ members: [p2c, p1], yearLabel: '2025-26', demands: flatHeads, memberDues: { p1: { openingDue: 500 } }, transactions: [pay('1', 'p1', '10/04/2025', 3000)], now });
  check('carry: seller 500 + 4200 - 3000 = 1700 moves to buyer', st.get('p1').closingDue === 0 && st.get('p2').transferredIn.amount === 1700, st.get('p2').transferredIn && st.get('p2').transferredIn.amount);
  check('quarterly split by month', d.buildHeadSchedule('2025-2026', head('q', 'Maint', 'quarterly', 3000), 3000, { id: 'x', name: 'x', exitDate: dt('15/08/2025') })[1].amount === 2000);
  check('flat order', d.orderMembersByFlat([other, p2, p1]).map(x => x.id).join() === 'm2,p1,p2');
  check('next FY seller inactive', !d.isMemberActiveInYear(p1, '2026-2027') && d.isMemberActiveInYear(p2, '2026-2027'));
  check('key encoding', d.encodeDbKey('Meena S.Kulkarni') === 'Meena S%2EKulkarni' && d.decodeDbKey('Meena S%2EKulkarni') === 'Meena S.Kulkarni');
});
