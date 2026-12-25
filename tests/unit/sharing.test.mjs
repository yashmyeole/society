import { test } from "node:test";
import assert from "node:assert";
import * as ps from "../../src/lib/publicStatement.ts";
import { encodeQr, qrPath } from "../../src/lib/qr.ts";
import { upiLink, isUpiId } from "../../src/lib/society.ts";

test("UPI links, QR codes and member statement links", () => {
  const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); };
  eq(upiLink({ upiId: "soc@okicici", payee: "Sample CHS", amount: 2350, note: "Bill 12 A-101" }),
    "upi://pay?pa=soc@okicici&pn=Sample%20CHS&am=2350.00&cu=INR&tn=Bill%2012%20A-101", "upi link");
  eq(upiLink({ upiId: "soc@okicici", payee: "X" }), "upi://pay?pa=soc@okicici&pn=X&cu=INR", "no amount");
  eq(upiLink({ upiId: "a@b", payee: "X", amount: 10.005 }).includes("am=10.01"), true, "rounding");
  eq(upiLink({ upiId: "a@b", payee: "X&Y=Z" }).includes("pn=X%26Y%3DZ"), true, "escapes");
  eq([isUpiId("soc@okicici"), isUpiId("9876543210@ybl"), isUpiId("bad"), isUpiId("a b@x"), isUpiId("")], [true, true, false, false, false], "upi id");
  // qrPath draws exactly the dark modules
  const qr = encodeQr(upiLink({ upiId: "soc@okicici", payee: "Sample CHS", amount: 2350, note: "x" }));
  const grid = Array.from({ length: qr.size }, () => Array(qr.size).fill(false));
  const re = /M(\d+) (\d+)h(\d+)v1h-(\d+)z/g; let m;
  while ((m = re.exec(qrPath(qr, 4)))) { const [x, y, w] = [+m[1] - 4, +m[2] - 4, +m[3]]; for (let i = 0; i < w; i++) { assert.ok(!grid[y][x + i], "overlap"); grid[y][x + i] = true; } }
  eq(grid, qr.modules, "path matches modules");
  // tokens
  global.btoa = (s) => Buffer.from(s, "binary").toString("base64");
  const tokens = new Set(); for (let i = 0; i < 1000; i++) tokens.add(ps.newStatementToken());
  eq(tokens.size, 1000, "unique tokens");
  eq([...tokens].every((t) => t.length === 24 && ps.isStatementToken(t)), true, "token format");
  eq([ps.isStatementToken("short"), ps.isStatementToken("a/b".repeat(10)), ps.isStatementToken("A".repeat(24))], [false, false, true], "token check");
  // snapshot
  const st = { member: { id: "m1", name: "Asha" }, openingDue: 100, closingDue: 2600, dueAsOfToday: 100.004,
    rows: [{ date: 1, particulars: "Maint", debit: 2500, credit: 0, balance: 2600, upcoming: true, receiptNumber: "" }] };
  const snap = ps.buildPublicStatement({ societyId: "s", yearId: "y", yearLabel: "2026-2027", society: { name: "S", address: "", registrationNo: "", upiId: "s@x", bankAccountName: "" }, paymentLines: [], statement: st, location: "A-1", by: "u", now: 5 });
  eq([snap.memberId, snap.dueNow, snap.rows[0].u, snap.rows[0].r, snap.payee], ["m1", 100, true, undefined, "S"], "snapshot");
  eq(JSON.stringify(snap).includes("undefined"), false, "no undefined (Firebase refuses it)");
});

test("a year that is over is shared as it stood on its last day", () => {
  const at = (d, m, y) => new Date(y, m - 1, d).getTime();
  assert.strictEqual(ps.finishedOn("2021-2022", at(31, 3, 2022)), null);
  assert.strictEqual(ps.finishedOn("2021-2022", at(1, 4, 2022)), at(31, 3, 2022));
  assert.strictEqual(ps.finishedOn("not a year", at(1, 4, 2022)), null);
});
