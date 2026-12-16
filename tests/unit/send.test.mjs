import { test } from "node:test";
import assert from "node:assert";
import * as s from "../../src/lib/send.ts";

test("WhatsApp, SMS and e-mail links", () => {
  const eq = (x, e, m) => { assert.deepStrictEqual(x, e, m); }; const ok = (c, m) => { assert.ok(c, m); };

  // e-mail check
  for (const good of ["asha@example.com", "a.b+c@mail.co.in", " x@y.org "]) ok(s.isEmail(good), `valid ${good}`);
  for (const bad of ["", "asha", "asha@", "@x.com", "a b@x.com", "a@x", "a@x.c", "a@x.com, b@y.com", undefined]) ok(!s.isEmail(bad), `invalid ${bad}`);

  // SMS numbers (Indian mobiles only)
  eq(s.smsNumber("98765 43210"), "+919876543210", "10 digits");
  eq(s.smsNumber("+91-98765-43210"), "+919876543210", "with +91");
  eq(s.smsNumber("09876543210"), "+919876543210", "leading 0");
  eq(s.smsNumber("022 2345 6789"), "", "landline");
  eq(s.smsNumber(""), "", "empty");

  // plain text drops WhatsApp bold only
  eq(s.plainText("*Society* – bill\n*Total: ₹2,500.00* by 10/05"), "Society – bill\nTotal: ₹2,500.00 by 10/05", "bold removed");
  eq(s.plainText("2 * 3 = 6"), "2 * 3 = 6", "lone star kept");

  // SMS link: number, ?&body=, encoded, no bold markers
  const sms = s.smsLink("*Bill* A-101\nPay ₹2,500 & thanks", "9876543210");
  eq(sms, "sms:+919876543210?&body=" + encodeURIComponent("Bill A-101\nPay ₹2,500 & thanks"), "sms link");
  ok(!sms.includes("*"), "no stars in sms");

  // mailto: address keeps @, CRLF line breaks, & and ? encoded in subject/body
  const mail = s.mailtoLink(" asha@example.com ", "Bill & receipt? A-101", "*Total* ₹2,500\nThanks");
  ok(mail.startsWith("mailto:asha@example.com?subject="), "address");
  const q = new URL(mail).searchParams; // decodes the query
  eq(q.get("subject"), "Bill & receipt? A-101", "subject round trip");
  eq(q.get("body"), "Total ₹2,500\r\nThanks", "body round trip with CRLF");
  ok(!mail.includes(" "), "no raw spaces");

  // targets: WhatsApp always; SMS/e-mail only with details
  let t = s.sendTargets({ text: "Hi", subject: "S", phone: "9876543210", email: "a@b.com" });
  eq(t.map((x) => [x.via, !!x.href]), [["whatsapp", true], ["sms", true], ["email", true]], "all available");
  ok(t[0].href.startsWith("https://wa.me/919876543210?text="), "wa number");
  t = s.sendTargets({ text: "Hi", subject: "S" });
  eq(t.map((x) => [x.via, !!x.href]), [["whatsapp", true], ["sms", false], ["email", false]], "no details");
  ok(t[0].href.startsWith("https://wa.me/?text="), "wa without number opens chat picker");
  eq(t[1].missing, "No mobile number saved", "sms reason");
  eq(t[2].missing, "No e-mail address saved", "email reason");

  // label
  eq(s.sentLabel({ at: 5, via: "sms" }, (ms) => `D${ms}`), "D5 by SMS", "sent label");
  eq(s.sentLabel({ at: 5, via: "email" }, (ms) => `D${ms}`), "D5 by E-mail", "sent label email");
});
