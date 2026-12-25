import { test } from "node:test";
import assert from "node:assert";
import * as b from "../../src/lib/brs.ts";

test("bank reconciliation: clearing dates, BRS and statement import", () => {
  const d = (s) => { const [dd, mm, yy] = s.split("/").map(Number); return new Date(yy, mm - 1, dd).getTime(); };
  const ok = (c, m) => { assert.ok(c, m); };
  const eq = (a, e, m) => { assert.deepStrictEqual(a, e, m); };

  // clearedDate
  eq(b.clearedDate({ paymentMethod: "upi", date: 5 }), 5, "upi default");
  eq(b.clearedDate({ paymentMethod: "bank", date: 5 }), 5, "bank default");
  eq(b.clearedDate({ paymentMethod: "cheque", date: 5 }), null, "cheque default");
  eq(b.clearedDate({ paymentMethod: "upi", date: 5, clearedOn: 0 }), null, "upi marked not yet");
  eq(b.clearedDate({ paymentMethod: "cheque", date: 5, clearedOn: 9 }), 9, "cheque cleared");

  const yearStart = d("01/04/2025");
  const entries = [
    { id: "r1", date: d("10/04/2025"), amount: 1000, transactionType: "income", type: "credit", paymentMethod: "cheque", chequeNumber: "000123", memberName: "Ravi Kulkarni", receiptNumber: "1" },
    { id: "r2", date: d("28/04/2025"), amount: 500, transactionType: "income", type: "credit", paymentMethod: "upi", memberName: "Asha Patil" },
    { id: "p1", date: d("29/04/2025"), amount: 300, transactionType: "expense", paymentMethod: "cheque", chequeNumber: "445566", expenseType: "Electricity" },
    { id: "c1", date: d("15/04/2025"), amount: 200, transactionType: "expense", paymentMethod: "cash", expenseType: "Sweeper" },
    { id: "r3", date: d("12/04/2025"), amount: 1000, transactionType: "income", type: "credit", paymentMethod: "cheque", chequeNumber: "000777", memberName: "Sunil Joshi", clearedOn: d("14/04/2025"), receiptNumber: "2" },
  ];
  const earlier = [
    { id: "e1", date: d("25/03/2025"), amount: 750, transactionType: "expense", paymentMethod: "cheque", chequeNumber: "445500", expenseType: "Lift AMC" }, // uncleared
    { id: "e2", date: d("20/03/2025"), amount: 100, transactionType: "expense", paymentMethod: "cheque", chequeNumber: "445501", expenseType: "Water", clearedOn: d("22/03/2025") }, // cleared last year -> excluded
    { id: "e3", date: d("30/03/2025"), amount: 400, transactionType: "income", type: "credit", paymentMethod: "cheque", chequeNumber: "889900", memberName: "Old", clearedOn: d("02/04/2025") }, // cleared this year
  ];
  const opening = [{ id: "o1", date: d("15/03/2024"), particulars: "Very old cheque", amount: 50, direction: "out" }];
  const items = b.bankItems(entries, earlier, opening, yearStart);
  eq(items.map((i) => i.id).sort(), ["e1", "e3", "o1", "p1", "r1", "r2", "r3"].sort(), "items");
  const asOf = b.monthEnd(d("01/04/2025"));
  eq(new Date(asOf).getDate(), 30, "month end day");
  // Books: opening 10000 + r1 1000 + r2 500 - p1 300 + r3 1000 (cash c1 excluded) = 12200
  const rec = b.reconcile({ items, openingBalance: 10000, asOf, statementBalance: 11950 });
  eq(rec.booksBalance, 12200, "books");
  // outstanding at 30/04: r1 (uncredited 1000), p1 (unpresented 300), e1 (unpresented 750), o1 (unpresented 50). r2 upi cleared. r3 cleared 14/04. e3 cleared 02/04.
  eq(rec.unpresented.map((i) => i.id).sort(), ["e1", "o1", "p1"], "unpresented");
  eq(rec.uncredited.map((i) => i.id), ["r1"], "uncredited");
  eq(rec.unpresentedTotal, 1100, "unpresented total");
  eq(rec.uncreditedTotal, 1000, "uncredited total");
  eq(rec.expectedStatement, 12300, "expected = 12200 + 1100 - 1000");
  eq(rec.difference, -350, "difference");
  const rec2 = b.reconcile({ items, openingBalance: 10000, asOf: b.monthEnd(d("01/03/2025")), statementBalance: null });
  eq(rec2.difference, null, "no statement");
  eq(rec2.booksBalance, 10000, "books before year");
  // as of 01/04 end: e3 cleared 02/04 so it is outstanding on 01/04
  const rec3 = b.reconcile({ items, openingBalance: 10000, asOf: d("01/04/2025") + 86399999 });
  ok(rec3.uncredited.some((i) => i.id === "e3"), "e3 outstanding on 1 Apr");

  // CSV parsing
  eq(b.parseCsv('a,b\n"x, y","he said ""hi"""\r\n1,2'), [["a", "b"], ["x, y", 'he said "hi"'], ["1", "2"]], "csv");
  eq(b.parseCsv("a;b;c\n1;2;3"), [["a", "b", "c"], ["1", "2", "3"]], "semicolon csv");
  // dates
  eq(b.parseStatementDate("05/04/2025"), d("05/04/2025"), "dd/mm/yyyy");
  eq(b.parseStatementDate("05-04-25"), d("05/04/2025"), "dd-mm-yy");
  eq(b.parseStatementDate("05-Apr-2025"), d("05/04/2025"), "dd-Mon-yyyy");
  eq(b.parseStatementDate("05 Apr 2025"), d("05/04/2025"), "dd Mon yyyy");
  eq(b.parseStatementDate("2025-04-05"), d("05/04/2025"), "iso");
  eq(b.parseStatementDate("31/02/2025"), null, "invalid date");
  eq(b.parseStatementDate(new Date(Date.UTC(2025, 3, 5))), d("05/04/2025"), "excel date object");
  eq(b.parseStatementDate(45752), d("05/04/2025"), "excel serial");
  eq(b.parseStatementDate("Opening Balance"), null, "text");
  // amounts
  eq(b.parseAmount("1,23,456.78"), 123456.78, "indian commas");
  eq(b.parseAmount("1,234.00 Cr"), 1234, "Cr");
  eq(b.parseAmount("500.00 Dr"), -500, "Dr");
  eq(b.parseAmount(""), 0, "empty");
  eq(b.parseAmount("-"), 0, "dash");
  ok(Number.isNaN(b.parseAmount("abc")), "nan");

  // SBI-like statement with junk rows above
  const sbi = [
    ["Account Name", ":", "XYZ CHS"],
    ["Account Number", ":", "000011112222"],
    [],
    ["Txn Date", "Value Date", "Description", "Ref No./Cheque No.", "Debit", "Credit", "Balance"],
    ["1 Apr 2025", "1 Apr 2025", "OPENING", "", "", "", "10,000.00"],
    ["2 Apr 2025", "2 Apr 2025", "CLG CHQ 889900", "889900", "", "400.00", "10,400.00"],
    ["14 Apr 2025", "14 Apr 2025", "CHQ DEP 000777 SUNIL JOSHI", "000777", "", "1,000.00", "11,400.00"],
    ["28 Apr 2025", "28 Apr 2025", "UPI/CR/512345/ASHA PATIL", "", "", "500.00", "11,900.00"],
    ["30 Apr 2025", "30 Apr 2025", "SMS CHARGES", "", "17.70", "", "11,882.30"],
    ["2 May 2025", "2 May 2025", "CHQ PAID 445566 MSEDCL", "445566", "300.00", "", "11,582.30"],
    ["5 May 2025", "5 May 2025", "CHQ PAID 445500", "445500", "750.00", "", "10,832.30"],
  ];
  const st = b.readStatement(sbi);
  eq(st.error, undefined, "no error");
  eq(st.lines.length, 6, "6 money lines (opening row skipped: no amount)");
  eq(st.lines[0].credit, 400, "credit parsed");
  eq(st.lines[3].debit, 17.7, "debit parsed");
  eq(st.lines[3].balance, 11882.3, "balance parsed");
  const m = b.matchStatement(st.lines, items);
  const pairs = m.matches.map((x) => `${x.item.id}@${new Date(x.line.date).getDate()}`).sort();
  eq(pairs, ["e1@5", "e3@2", "p1@2", "r2@28", "r3@14"].sort(), "matches");
  ok(m.matches.find((x) => x.item.id === "p1").byCheque, "p1 by cheque");
  ok(m.matches.find((x) => x.item.id === "r2").byName, "r2 by name");
  eq(m.unmatchedLines.map((l) => l.description), ["SMS CHARGES"], "unmatched");
  const bal = b.monthEndBalances(st.lines);
  eq(bal.get("2025-04").balance, 11882.3, "april closing");
  eq(bal.get("2025-05").balance, 10832.3, "may closing");
  // newest-first file, same-day lines
  const rev = b.readStatement([["Date", "Narration", "Withdrawal Amt.", "Deposit Amt.", "Closing Balance"],
    ["30/04/25", "B", "10.00", "", "990.00"], ["30/04/25", "A", "", "", ""], ["30/04/25", "A0", "", "1000.00", "1000.00"]]);
  eq(rev.lines.length, 2, "hdfc lines");
  eq(b.monthEndBalances(rev.lines).get("2025-04").balance, 990, "newest-first same day takes the first row");
  // Amount + Dr/Cr layout
  const one = b.readStatement([["Tran Date", "Particulars", "Amount", "Dr / Cr", "Bal"], ["01-04-2025", "X", "100", "DR", "900"], ["02-04-2025", "Y", "50", "CR", "950"]]);
  eq(one.lines.map((l) => [l.debit, l.credit, l.balance]), [[100, 0, 900], [0, 50, 950]], "dr/cr column");
  // Co-operative banks' own names for the columns, and amounts as people write them.
  const coop = b.readStatement([["Post Date", "Details", "Inst No", "Withdrawals", "Deposits", "Balance (Rs.)"], ["03-Apr-2025", "UPI", "", "", "Rs. 1,250.00", "(1,750.00)"], ["30-APR-25", "CHQ", "451", "₹ 4,000/-", "", "5,750.00 Dr"]]);
  eq(coop.lines.map((l) => [l.reference, l.debit, l.credit, l.balance]), [["", 0, 1250, -1750], ["451", 4000, 0, -5750]], "co-operative bank's columns");
  const bad = b.readStatement([["foo", "bar"], ["1", "2"]]);
  ok(!!bad.error, "header not found error");
  // two equal amounts: nearest date wins, no double use
  const twin = b.matchStatement(
    [{ row: 1, date: d("03/05/2025"), description: "UPI", reference: "", debit: 0, credit: 500, balance: null },
     { row: 2, date: d("20/05/2025"), description: "UPI", reference: "", debit: 0, credit: 500, balance: null }],
    [{ source: "entry", id: "a", date: d("02/05/2025"), particulars: "X", effect: 500, clearedOn: null, explicit: false },
     { source: "entry", id: "b", date: d("19/05/2025"), particulars: "Y", effect: 500, clearedOn: null, explicit: false }]);
  eq(twin.matches.map((x) => `${x.item.id}${x.line.row}`), ["a1", "b2"], "twins");
});
