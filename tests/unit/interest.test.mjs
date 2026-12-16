import { test } from "node:test";
import assert from "node:assert";
import * as d from "../../src/lib/memberDues.ts";

test("interest on late payment", () => {
  // Interest on late payment – hand-calculated scenarios
  const dt = (s) => { const [dd, mm, yy] = s.split('/'); return new Date(+yy, +mm - 1, +dd).getTime(); };
  const check = (label, cond, extra = "") => assert.ok(cond, extra !== "" ? `${label} -> ${extra}` : label);
  const r2 = (n) => Math.round(n * 100) / 100;
  const pay = (id, mid, date, amount, extra = {}) => ({ id, date: dt(date), amount, transactionType: 'income', type: 'credit', memberId: mid, incomeType: 'Member Contribution A/C', paymentMethod: 'upi', receiptNumber: 'R' + id, ...extra });
  const head = (id, name, frequency, amount, extra = {}) => ({ id, name, frequency, amount, mode: 'same', memberAmounts: {}, dueDate: null, incomeHead: 'Member Contribution A/C', order: 0, ...extra });
  const mnt = [head('mnt', 'Maintenance', 'monthly', 1000)];
  const m = { id: 'm', name: 'Asha', wing: 'A', flatNumber: '1' };
  const I12 = { rate: 12, graceDays: 15, fromDate: null, applyTo: 'dues-first', resolution: '' };
  const daily = (p) => (p * 12) / 100 / 365;
  const interestRows = (st) => st.rows.filter((r) => r.headId === 'interest');
  const build = (opts) => d.buildYearStatements({ members: [m], yearLabel: '2025-2026', demands: mnt, transactions: [], interest: I12, ...opts }).get('m');

  check('missing -> off, 15 days', JSON.stringify(d.normaliseInterest(undefined)) === JSON.stringify(d.NO_INTEREST));
  check('interest-first kept', d.normaliseInterest({ rate: 12, applyTo: 'interest-first' }).applyTo === 'interest-first');
  check('rate capped at 21', d.normaliseInterest({ rate: 30 }).rate === 21);
  check('isInterestOn', d.isInterestOn(I12) && !d.isInterestOn(d.NO_INTEREST) && !d.isInterestOn(null));

  let st = build({ now: dt('01/06/2025') });
  let rows = interestRows(st);
  const aprRaw = daily(1000) * 14; // 17..30 Apr
  const apr = Math.round(aprRaw);
  const mayRaw = daily(1000) * 31 + daily(1000) * 15; // Apr bill all May + May bill 17..31 May
  const may = Math.round(aprRaw - apr + mayRaw);
  check('two months posted (Apr, May)', rows.length === 2, rows.map((r) => r.particulars).join(' | '));
  check('April interest = 14 days on 1000', rows[0].debit === apr, `${rows[0].debit} vs ${apr}`);
  check('May interest = 31 days on 1000 + 15 days on 1000', rows[1].debit === may, `${rows[1].debit} vs ${may}`);
  check('posted on last day of month', rows[0].date === dt('30/04/2025') && rows[1].date === dt('31/05/2025'));
  check('particulars', rows[0].particulars === 'Interest on arrears @ 12% p.a. – Apr 2025', rows[0].particulars);
  check('interestTotal and charge line', st.interestTotal === r2(apr + may) && st.charges.some((c) => c.headId === 'interest' && c.demand === st.interestTotal));
  check('whole rupees', Number.isInteger(rows[0].debit) && Number.isInteger(rows[1].debit));
  check('dueAsOfToday includes interest', st.dueAsOfToday === r2(3000 + apr + may), `${st.dueAsOfToday}`);

  st = build({ now: dt('20/05/2025') });
  check('only April posted on 20 May', interestRows(st).length === 1);

  const onTime = ['10/04/2025', '12/05/2025', '16/06/2025'].map((x, i) => pay('t' + i, 'm', x, 1000));
  st = build({ now: dt('01/07/2025'), transactions: onTime });
  check('no interest when paid by the 16th', interestRows(st).length === 0 && st.interestTotal === 0, st.interestTotal);

  st = build({ now: dt('01/05/2025'), transactions: [pay('a', 'm', '25/04/2025', 1000)] });
  const lateApr = Math.round(daily(1000) * 8); // 17..24 Apr
  check('interest for 8 days (17–24 Apr)', interestRows(st)[0]?.debit === lateApr, `${interestRows(st)[0]?.debit} vs ${lateApr}`);

  // No payment in April (interest Apr = apr). Pay 2000 + apr on 5 May: clears Apr bill, May bill (not yet due) and April interest.
  st = build({ now: dt('01/06/2025'), transactions: [pay('b', 'm', '05/05/2025', r2(2000 + apr))] });
  rows = interestRows(st);
  const mayB = Math.round(aprRaw - apr + daily(1000) * 4); // Apr bill overdue 1–4 May (+ April paise)
  check('May interest only for 1–4 May', rows[1]?.debit === mayB, `${rows[1]?.debit} vs ${mayB}`);
  check('balance after = only May interest', st.dueAsOfToday === r2(1000 + mayB), st.dueAsOfToday); // June bill raised 1 Jun

  // Pay exactly the principal late; interest stays unpaid but must not earn interest.
  st = build({ now: dt('01/07/2025'), transactions: [pay('c', 'm', '20/04/2025', 1000), pay('d', 'm', '10/05/2025', 1000), pay('e', 'm', '10/06/2025', 1000)] });
  rows = interestRows(st);
  check('only April (17–19 Apr) charged; unpaid interest earns nothing', rows.length === 1 && rows[0].debit === 1 && st.interestTotal === 1, rows.map((r) => r.debit).join());
  check('closingInterestDue = 1', st.closingInterestDue === 1, st.closingInterestDue);

  st = build({ now: dt('01/05/2025'), memberDues: { m: { openingDue: 5000 } } });
  const opApr = Math.round(daily(5000) * 30 + daily(1000) * 14);
  check('April = 30 days on 5000 + 14 days on 1000', interestRows(st)[0]?.debit === opApr, `${interestRows(st)[0]?.debit} vs ${opApr}`);

  st = build({ now: dt('01/07/2025'), memberDues: { m: { openingDue: -2500 } } });
  rows = interestRows(st);
  // Apr, May covered; June bill: 500 covered, 500 overdue from 17 Jun (14 days)
  check('only June interest on 500 for 14 days', rows.length === 1 && rows[0].debit === Math.round(daily(500) * 14), rows.map((r) => `${r.particulars}=${r.debit}`).join());

  st = build({ now: dt('01/06/2025'), interest: { ...I12, fromDate: dt('01/05/2025') } });
  rows = interestRows(st);
  check('nothing for April; May only', rows.length === 1 && rows[0].particulars.includes('May 2025') && rows[0].debit === Math.round(mayRaw));

  const off = d.buildYearStatements({ members: [m], yearLabel: '2025-2026', demands: mnt, transactions: [], now: dt('01/06/2025') }).get('m');
  const zero = build({ now: dt('01/06/2025'), interest: d.NO_INTEREST });
  check('no interest rows, no charge line', interestRows(off).length === 0 && !off.charges.some((c) => c.headId === 'interest') && zero.closingDue === off.closingDue && interestRows(zero).length === 0);
  check('interestTotal 0 when off', off.interestTotal === 0);

  st = build({ now: dt('15/12/2026') });
  rows = interestRows(st);
  check('12 months posted, last on 31 Mar 2026', rows.length === 12 && rows[11].date === dt('31/03/2026'), rows.length);
  const expectYear = (() => { let total = 0; const raw = []; for (let k = 0; k < 12; k++) { const ms = new Date(2025, 3 + k, 1); const days = new Date(2025, 4 + k, 0).getDate(); let sum = 0; for (let day = 1; day <= days; day++) { let overdue = 0; for (let b = 0; b <= k; b++) { const due = new Date(2025, 3 + b, 16).getTime(); const t = new Date(ms.getFullYear(), ms.getMonth(), day).getTime(); if (t > due) overdue += 1000; } sum += daily(overdue); } raw.push(sum); } let carry = 0; raw.forEach((x, i) => { const b = carry + x; const p = Math.round(b); total += p >= 1 ? p : 0; carry = i === 11 ? 0 : b - (p >= 1 ? p : 0); }); return total; })();
  check('year interest matches day-by-day calculation', st.interestTotal === expectYear, `${st.interestTotal} vs ${expectYear}`);
  check('closing = 12000 + interest', st.closingDue === r2(12000 + expectYear));

  const s1 = { id: 's1', name: 'Seller', wing: 'B', flatNumber: '2', exitDate: dt('15/07/2025'), nextMemberId: 'b1' };
  const b1 = { id: 'b1', name: 'Buyer', wing: 'B', flatNumber: '2', joinDate: dt('15/07/2025'), previousMemberId: 's1', transferBalance: 'carry' };
  const all = d.buildYearStatements({ members: [s1, b1], yearLabel: '2025-2026', demands: mnt, transactions: [], interest: I12, now: dt('01/09/2025') });
  const sel = all.get('s1'); const buy = all.get('b1');
  const selRows = interestRows(sel);
  check('seller: Apr, May, Jun + part July (1–14)', selRows.length === 4 && selRows[3].particulars.endsWith('(part month)') && selRows[3].date === dt('14/07/2025'), selRows.map((r) => r.particulars).join(' | '));
  const julPart = selRows[3].debit;
  check('seller July part = 14 days on 3000 (July bill not due until 16 Jul)', Math.abs(julPart - daily(3000) * 14) < 1 &&  true, `${julPart}`);
  check('seller closes at 0 (carried to buyer)', sel.closingDue === 0, sel.closingDue);
  const carried = sel.transferredOut.balanceAtTransfer;
  check('buyer takes over arrears incl. interest', buy.transferredIn.amount === carried && carried === r2(4000 + sel.interestTotal), `${carried}`);
  const buyRows = interestRows(buy);
  // Buyer takes over the bills with their due dates: Apr–Jun overdue from 15 Jul, July bill from 17 Jul. Seller's interest earns nothing.
  const bJulRaw = daily(3000) * 17 + daily(1000) * 15;
  check('buyer July = Apr–Jun bills 17 days + July bill 15 days (no interest on seller interest)', buyRows[0]?.debit === Math.round(bJulRaw), `${buyRows[0]?.debit} vs ${bJulRaw}`);
  check('seller handed over position', !!sel.transferredOut.interestPosition && sel.transferredOut.interestPosition.lots.length === 4);
  check('buyer transferredIn has no internal fields', buy.transferredIn.interestPosition === undefined);
  check('flats not flagged double-charged by interest', !d.buildFlatStatements([sel, buy])[0].doubleCharged);


  const q = [head('q', 'Quarterly', 'quarterly', 3000)];
  st = d.buildYearStatements({ members: [m], yearLabel: '2025-2026', demands: q, transactions: [pay('q1', 'm', '25/04/2025', 3000)], interest: I12, now: dt('01/06/2025') }).get('m');
  check('paid 25 Apr: within a month, no interest', st.interestTotal === 0, st.interestTotal);
  check('billDueDate monthly = +15 days', d.billDueDate(dt('01/04/2025'), 15) === dt('16/04/2025'));
  check('billDueDate quarterly = month end', d.billDueDate(dt('01/04/2025'), 15, 'quarterly') === dt('30/04/2025'));

  // April interest ₹5 posted 30 Apr; pay 1005 on 5 May.
  const base = { now: dt('01/06/2025'), transactions: [pay('x', 'm', '05/05/2025', 1005)] };
  const df = build(base); const intf = build({ ...base, interest: { ...I12, applyTo: 'interest-first' } });
  check('interest-first leaves Rs 5 of the April bill overdue in May', interestRows(intf)[1].debit >= interestRows(df)[1].debit, `${interestRows(df)[1].debit} vs ${interestRows(intf)[1].debit}`);
  check('same balance either way apart from interest', r2(intf.dueAsOfToday - intf.interestTotal) === r2(df.dueAsOfToday - df.interestTotal));

  const big = { now: dt('01/06/2025'), demands: [], memberDues: { m: { openingDue: 100000 } }, transactions: [pay('z', 'm', '01/05/2025', 100000)] };
  const bigDf = build(big); const bigIf = build({ ...big, interest: { ...I12, applyTo: 'interest-first' } });
  const aprI = interestRows(bigDf)[0].debit;
  check('dues-first: arrears cleared, no May interest', interestRows(bigDf).length === 1 && bigDf.dueAsOfToday === aprI, bigDf.dueAsOfToday);
  check('interest-first: April interest paid, same amount of arrears earns May interest', interestRows(bigIf).length === 2 && interestRows(bigIf)[1].debit === Math.round(daily(aprI) * 31), interestRows(bigIf).map((r) => r.debit).join());
  const bounced = [pay('c1', 'm', '10/04/2025', 1000, { receiptNumber: '17', paymentMethod: 'cheque' }), pay('c2', 'm', '20/05/2025', 1000, { type: 'debit', receiptNumber: '17', paymentMethod: 'cheque' })];
  const bst = build({ now: dt('01/06/2025'), transactions: bounced });
  const noPay = build({ now: dt('01/06/2025') });
  check('interest as if never paid', bst.interestTotal === noPay.interestTotal, `${bst.interestTotal} vs ${noPay.interestTotal}`);
  check('balance still counts both rows', bst.rows.some((r) => r.kind === 'reversal') && bst.dueAsOfToday === noPay.dueAsOfToday);

  const oi = build({ now: dt('01/05/2025'), memberDues: { m: { openingDue: 5100, openingInterest: 100 } } });
  check('April = 30 days on 5000 (not 5100) + 14 on 1000', interestRows(oi)[0].debit === Math.round(daily(5000) * 30 + daily(1000) * 14), interestRows(oi)[0].debit);

  const ye = build({ now: dt('15/12/2026'), transactions: [pay('y', 'm', '31/03/2026', 12000)] });
  check('pays all bills, interest stays unpaid -> closing = interest', ye.closingDue === ye.interestTotal && ye.closingInterestDue === ye.interestTotal, `${ye.closingDue} ${ye.closingInterestDue}`);
});
