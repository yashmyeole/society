import { test } from "node:test";
import assert from "node:assert";
import * as c from "../../src/lib/cash.ts";
import * as d from "../../src/lib/memberDues.ts";
import * as f from "../../src/lib/format.ts";
import * as r from "../../src/lib/reports.ts";

test("bills, ageing, receipts & payments, dues control, demand register", () => {
  const dt = (s) => { const [dd, mm, yy] = s.split('/'); return new Date(+yy, +mm - 1, +dd).getTime(); };
  const check = (label, cond, extra = "") => assert.ok(cond, extra !== "" ? `${label} -> ${extra}` : label);
  const pay = (id, mid, date, amount, extra = {}) => ({ id, date: dt(date), amount, transactionType: 'income', type: 'credit', memberId: mid, incomeType: 'Member Contribution A/C', paymentMethod: 'upi', receiptNumber: id, ...extra });
  const head = (id, name, frequency, amount, extra = {}) => ({ id, name, frequency, amount, mode: 'same', memberAmounts: {}, dueDate: null, incomeHead: 'Member Contribution A/C', order: 0, ...extra });
  const heads = [head('mnt', 'Maintenance', 'monthly', 1000), head('sf', 'Sinking Fund', 'yearly', 1200, { order: 1 })];
  const I12 = d.normaliseInterest({ rate: 12 });
  const a = { id: 'a', name: 'Asha', wing: 'A', flatNumber: '101' };
  const b = { id: 'b', name: 'Bala', wing: 'A', flatNumber: '102' };
  const now = dt('15/12/2026');

  check('lakh/crore', f.numberInWords(12345678) === 'One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight', f.numberInWords(12345678));
  check('amount with paise', f.amountInWords(1250.5) === 'Rupees One Thousand Two Hundred Fifty and Fifty Paise Only', f.amountInWords(1250.5));
  check('zero', f.amountInWords(0) === 'Rupees Zero Only');
  check('100000', f.numberInWords(100000) === 'One Lakh');

  check('reversal takes money off', c.cashEffect({ amount: 500, transactionType: 'income', type: 'debit' }) === -500);
  check('balances', JSON.stringify(c.cashBalances([{ amount: 1000, transactionType: 'income', paymentMethod: 'cheque' }, { amount: 1000, transactionType: 'income', type: 'debit', paymentMethod: 'cheque' }, { amount: 200, transactionType: 'expense', paymentMethod: 'cash' }], { bank: 50, cash: 300 })) === '{"bank":50,"cash":100}');

  const tx = [pay('1', 'a', '10/04/2025', 2200), pay('2', 'b', '25/04/2025', 500)];
  const st = d.buildYearStatements({ members: [a, b], yearLabel: '2025-2026', demands: heads, transactions: tx, interest: I12, memberDues: { b: { openingDue: 300 } }, now });
  const months = r.yearMonths('2025-2026');
  check('12 months, Apr first', months.length === 12 && months[0] === dt('01/04/2025') && months[11] === dt('01/03/2026'));
  let bills = r.buildMonthBills({ statements: st, orderedMembers: [a, b], billDate: months[0], yearLabel: '2025-2026', demands: heads, interest: I12, now });
  check('April: 2 bills', bills.length === 2);
  let ba = bills[0], bb = bills[1];
  check('bill no', ba.billNo === '2025-26/04/001' && bb.billNo === '2025-26/04/002', ba.billNo);
  check('April charges: maintenance + sinking fund', ba.charges.length === 2 && ba.current === 2200, JSON.stringify(ba.charges));
  check('A April: no previous balance', ba.previousBalance === 0 && ba.totalPayable === 2200);
  check('B April: opening arrears 300', bb.previousBalance === 300 && bb.totalPayable === 2500);
  check('due date = 16 Apr (monthly grace)', ba.dueDate === dt('16/04/2025'), new Date(ba.dueDate).toDateString());
  bills = r.buildMonthBills({ statements: st, orderedMembers: [a, b], billDate: months[1], yearLabel: '2025-2026', demands: heads, interest: I12, now });
  ba = bills[0]; bb = bills[1];
  check('A May: paid April in full -> 1000 payable', ba.previousBalance === 0 && ba.interest === 0 && ba.current === 1000 && ba.totalPayable === 1000, JSON.stringify(ba));
  const bApr = st.get('b').rows.filter((x) => x.headId === 'interest' && x.date < months[1]).reduce((s, x) => s + x.debit, 0);
  check('B May: arrears + April interest shown separately', bb.interest === bApr && bb.interest > 0 && bb.previousBalance === 2000, `${bb.previousBalance} + ${bb.interest}`);
  check('B May total = prev + interest + current', bb.totalPayable === bb.previousBalance + bb.interest + bb.current);
  const msg = r.billMessage(bb, { name: 'Test CHS', upiId: 'x@upi', bankAccountNumber: '', ifsc: '' }, f.formatMoney, (n) => new Date(n).toLocaleDateString('en-GB'));
  check('bill message mentions arrears, interest and UPI', msg.includes('Arrears') && msg.includes('Interest') && msg.includes('x@upi'));

  const asOf = r.yearAsOf('2025-2026', now);
  check('past year: as of 31 Mar', new Date(asOf).getDate() === 31 && new Date(asOf).getMonth() === 2);
  const ageA = r.ageDues(st.get('a'), '2025-2026', asOf);
  // A: paid 2200 (Apr). Owes May..Mar = 11000 + interest
  check('A total = closing', Math.abs(ageA.total - st.get('a').closingDue) < 0.01, `${ageA.total} vs ${st.get('a').closingDue}`);
  check('A oldest unpaid = May bill', ageA.oldestDate === dt('01/05/2025'), new Date(ageA.oldestDate).toDateString());
  check('A over 3 months', ageA.overThreeMonths);
  check('A buckets sum to total', Math.abs(Object.values(ageA.buckets).reduce((s, x) => s + x, 0) - ageA.total) < 0.01);
  check('A interest part', ageA.interest === st.get('a').interestTotal, `${ageA.interest}`);
  const ageB = r.ageDues(st.get('b'), '2025-2026', asOf);
  check('B: 500 paid clears 300 b/f first then 200 of April', ageB.buckets.broughtForward === 0 && ageB.oldestDate === dt('01/04/2025'));
  const stPaid = d.buildYearStatements({ members: [a], yearLabel: '2025-2026', demands: heads, transactions: [pay('9', 'a', '01/04/2025', 13200)], now }).get('a');
  check('fully paid -> null', r.ageDues(stPaid, '2025-2026', asOf) === null);
  const stMid = d.buildYearStatements({ members: [a], yearLabel: '2025-2026', demands: heads, transactions: [], now: dt('20/06/2025') }).get('a');
  const ageMid = r.ageDues(stMid, '2025-2026', dt('20/06/2025'));
  check('mid-year: neither future bills nor future months of the yearly fund', ageMid.total === 3300 && ageMid.later === 900, ageMid.total);
  check('mid-year buckets: Jun upTo1, May+Apr 1-3', ageMid.buckets.upTo1 === 1100 && ageMid.buckets.upTo3 === 2200, JSON.stringify(ageMid.buckets));

  const entries = [
    { date: dt('05/04/2025'), amount: 2200, transactionType: 'income', type: 'credit', paymentMethod: 'upi', incomeType: 'Member Contribution A/C' },
    { date: dt('06/04/2025'), amount: 500, transactionType: 'income', type: 'credit', paymentMethod: 'cash', incomeType: 'Member Contribution A/C' },
    { date: dt('07/04/2025'), amount: 300, transactionType: 'expense', paymentMethod: 'cash', expenseType: 'Electric Bill' },
    { date: dt('08/04/2025'), amount: 400, transactionType: 'expense', paymentMethod: 'cash', expenseType: 'Contra' },
    { date: dt('08/04/2025'), amount: 400, transactionType: 'income', type: 'credit', paymentMethod: 'bank', incomeType: 'Contra' },
    { date: dt('09/04/2025'), amount: 100, transactionType: 'income', type: 'debit', paymentMethod: 'upi', incomeType: 'Member Contribution A/C' },
  ];
  const rp = r.buildReceiptsPayments(entries, { bank: 1000, cash: 200 });
  check('receipts net of reversal; contra excluded', rp.totalReceipts === 2600 && rp.receipts.length === 1, JSON.stringify(rp.receipts));
  check('payments exclude contra', rp.totalPayments === 300 && rp.payments.length === 1);
  check('contra pairs', rp.contraNet === 0);
  check('closing', rp.closing.bank === 3500 && rp.closing.cash === 0, JSON.stringify(rp.closing));
  check('balances: opening + receipts = payments + closing', 1200 + rp.totalReceipts === rp.totalPayments + rp.closing.bank + rp.closing.cash);
  const low = r.lowestCashBalance([...entries, { date: dt('10/04/2025'), amount: 50, transactionType: 'expense', paymentMethod: 'cash', expenseType: 'Misc' }], 200);
  check('lowest cash goes to -50 on 10/04', low.balance === -50 && low.date === dt('10/04/2025'), JSON.stringify(low));

  const stList = [st.get('a'), st.get('b')];
  const stray = { id: 'x', date: dt('01/06/2025'), amount: 999, transactionType: 'income', type: 'credit', memberName: 'Unknown Person', incomeType: 'Member Contribution A/C', paymentMethod: 'cash' };
  const dc = r.buildDuesControl({ statements: stList, members: [a, b], transactions: [...tx, stray], demands: heads, asOf });
  check('opening arrears 300', dc.openingArrears === 300 && dc.openingAdvance === 0);
  check('demand by head', dc.demandByHead.find((h) => h.headId === 'mnt').amount === 24000 && dc.demandByHead.find((h) => h.headId === 'sf').amount === 2400, JSON.stringify(dc.demandByHead));
  check('receipts 2700', dc.receipts === 2700);
  check('closing net = sum of closings', Math.abs(dc.closingNet - (st.get('a').closingDue + st.get('b').closingDue)) < 0.01, `${dc.closingNet}`);
  check('closing net = opening + demand + interest - receipts', Math.abs(dc.closingNet - (300 + 26400 + dc.interest - 2700)) < 0.01);
  check('unallocated receipt found', dc.unallocated.length === 1 && dc.unallocated[0].id === 'x');
  check('difference 0', dc.difference === 0, dc.difference);

  const reg = r.buildDemandRegister(stList, '2025-2026', now);
  check('heads', reg.heads.map((h) => h.id).join() === 'mnt,sf');
  check('April row: mnt 2000, sf 2400, received 2700', reg.rows[0].byHead.mnt === 2000 && reg.rows[0].byHead.sf === 2400 && reg.rows[0].received === 2700, JSON.stringify(reg.rows[0]));
  check('register total = demand + interest', Math.abs(reg.rows.reduce((s, x) => s + x.total, 0) - (26400 + dc.interest)) < 0.01);

  const mid = r.buildDemandRegister(stList, '2025-2026', dt('20/06/2025'));
  check('up to today: April to June and the yearly fund', mid.soFar.byHead.mnt === 6000 && mid.soFar.byHead.sf === 2400 && mid.soFar.received === 2700, JSON.stringify(mid.soFar));

  const rc = r.checkReceiptNumbers([
    pay('t1', 'a', '01/04/2025', 1, { receiptNumber: 'R-001' }),
    pay('t2', 'a', '02/04/2025', 1, { receiptNumber: 'R-002' }),
    pay('t3', 'a', '03/04/2025', 1, { receiptNumber: 'R-005' }),
    pay('t4', 'b', '03/04/2025', 1, { receiptNumber: 'r-005 ' }),
    pay('t5', 'b', '04/04/2025', 1, { receiptNumber: 'R-002', type: 'debit' }),
    pay('t6', 'b', '04/04/2025', 1, { receiptNumber: '' }),
  ]);
  check('duplicate R-005 (case/space-insensitive), reversal not a duplicate', rc.duplicates.length === 1 && rc.duplicates[0].entries.length === 2, JSON.stringify(rc.duplicates.map((x) => x.number)));
  check('gaps R-003, R-004', rc.gapCount === 2 && rc.gaps.join() === 'R-003,R-004', rc.gaps.join());
  check('without number 1', rc.withoutNumber.length === 1);
  check('next number keeps padding', r.suggestNextReceiptNumber([pay('t1', 'a', '01/04/2025', 1, { receiptNumber: 'R-009' })]) === 'R-010');
  check('next number plain', r.suggestNextReceiptNumber([pay('t1', 'a', '01/04/2025', 1, { receiptNumber: '41' }), pay('t2', 'a', '01/04/2025', 1, { receiptNumber: '7' })]) === '42');
  check('used check', r.isReceiptNumberUsed([pay('t1', 'a', '01/04/2025', 1, { receiptNumber: '41' })], ' 41') && !r.isReceiptNumberUsed([pay('t1', 'a', '01/04/2025', 1, { receiptNumber: '41' })], '41', 't1'));

  const society = { name: 'S', state: 'Maharashtra', registrationNo: '', bankAccountNumber: '', upiId: '', gstin: '' };
  const checks = r.buildChecks({ society, interest: d.normaliseInterest({ rate: 18 }), statements: stList, ageing: [ageA, ageB], duesControl: dc, receiptCheck: rc, lowestCash: low, openingMismatch: [{ name: 'Bank', opening: 30, closing: 20 }], formatMoney: f.formatMoney, formatDate: (n) => String(n) });
  const ids = (tone) => checks.filter((x) => x.tone === tone).map((x) => x.id).sort().join();
  check('warnings', ids('warning') === 'cash,defaulters,interest,opening,receipts,unallocated', ids('warning'));
  check('gst ok under 7500', checks.find((x) => x.id === 'gst').tone === 'ok');
  const big = d.buildYearStatements({ members: [a], yearLabel: '2025-2026', demands: [head('mnt', 'Maintenance', 'quarterly', 24000)], transactions: [], now }).get('a');
  const gst = r.buildChecks({ society: { ...society, state: 'Gujarat' }, interest: d.normaliseInterest({ rate: 18 }), statements: [big], ageing: [], duesControl: { ...dc, unallocated: [] }, receiptCheck: { duplicates: [], gapCount: 0, gaps: [], withoutNumber: [], series: null }, lowestCash: { balance: 0, date: null }, openingMismatch: null, formatMoney: f.formatMoney, formatDate: String });
  check('quarterly 24000 = 8000/month -> GST info (turnover small)', gst.find((x) => x.id === 'gst').tone === 'info', gst.find((x) => x.id === 'gst').title);
  check('18% outside Maharashtra: no cap warning', gst.find((x) => x.id === 'interest').tone !== 'warning');

  const reg2 = r.buildDemandRegister(stList, '2025-2026', now);
  check('register March closing = sum of member closings', Math.abs(reg2.rows[11].closing - (st.get('a').closingDue + st.get('b').closingDue)) < 0.01, `${reg2.rows[11].closing} opening ${reg2.opening}`);
});
