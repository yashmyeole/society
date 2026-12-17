import { test } from "node:test";
import assert from "node:assert";
import * as p from "../../src/lib/posts.ts";
import { receiptMessage, receiptSubject } from "../../src/lib/receiptMessage.ts";

const NOW = new Date(2026, 11, 17).getTime();
const m = (id, post, email, extra = {}) => ({ id, name: `Name ${id}`, post, email, ...extra });

test("posts: which access each post gives", () => {
  assert.deepStrictEqual(
    p.POSTS.map((x) => [p.POST_LABELS[x], p.POST_ACCESS[x]]),
    [
      ["Chairman", "editor"],
      ["Secretary", "editor"],
      ["Treasurer", "editor"],
      ["Committee member", "viewer"],
    ],
  );
  assert.strictEqual(p.postLabel(undefined), "Member");
  assert.strictEqual(p.postLabel("president"), "Member", "unknown posts are ordinary members");
  assert.ok(p.isPost("treasurer") && !p.isPost("admin") && !p.isPost(""));
});

test("posts: access goes to the member's e-mail, once per e-mail, the highest wins", () => {
  const wanted = p.postAccess(
    [
      m("a", "committee", "Asha.K@Example.com"),
      m("b", "treasurer", " asha.k@example.com "), // same person, second flat
      m("c", "secretary", ""), // no e-mail: nothing to give access to
      m("d", "chairman", "not-an-email"),
      m("e", "chairman", "old@example.com", { exitDate: NOW - 1 }), // sold the flat
      m("f", "committee", "later@example.com", { exitDate: NOW + 86400000 }), // still here
      m("g", undefined, "member@example.com"), // no post: member portal only
    ],
    NOW,
  );
  assert.deepStrictEqual([...wanted.keys()].sort(), ["asha,k@example,com", "later@example,com"]);
  const asha = wanted.get("asha,k@example,com");
  assert.deepStrictEqual([asha.email, asha.role, asha.post, asha.memberId], ["asha.k@example.com", "editor", "treasurer", "b"]);
  assert.strictEqual(wanted.get("later@example,com").role, "viewer");
});

test("posts: changes keep access given by hand and take away access whose post went", () => {
  const invites = {
    "auditor@example,com": { email: "auditor@example.com", role: "viewer" }, // by hand: stays
    "asha,k@example,com": { email: "asha.k@example.com", role: "viewer", post: "committee", memberId: "a", invitedAt: 7, invitedBy: "u0", emailedAt: 9 },
    "gone@example,com": { email: "gone@example.com", role: "editor", post: "secretary", memberId: "x" },
    "same@example,com": { email: "same@example.com", role: "viewer", post: "committee", memberId: "s" },
  };
  const members = [m("a", "treasurer", "asha.k@example.com"), m("s", "committee", "same@example.com"), m("n", "chairman", "new@example.com")];
  const changes = p.accessChanges(members, invites, NOW);
  assert.deepStrictEqual(
    changes.map((c) => `${c.kind} ${c.email}`),
    ["change asha.k@example.com", "remove gone@example.com", "add new@example.com"],
  );
  assert.deepStrictEqual(p.accessChanges(members, invites, NOW).length, 3, "same answer every time");

  const updates = p.accessUpdates("S1", "Sample CHS", changes, { uid: "admin" }, NOW);
  assert.deepStrictEqual(updates["societies/S1/invites/asha,k@example,com"], {
    email: "asha.k@example.com",
    role: "editor",
    post: "treasurer",
    memberId: "a",
    invitedAt: 7,
    invitedBy: "u0",
    emailedAt: 9,
  }, "keeps when it was first given and when the invitation went");
  assert.deepStrictEqual(updates["userInvites/asha,k@example,com/S1"], { role: "editor", societyName: "Sample CHS", invitedAt: 7 });
  assert.strictEqual(updates["societies/S1/invites/gone@example,com"], null);
  assert.strictEqual(updates["userInvites/gone@example,com/S1"], null);
  assert.deepStrictEqual(updates["societies/S1/invites/new@example,com"], {
    email: "new@example.com",
    role: "editor",
    post: "chairman",
    memberId: "n",
    invitedAt: NOW,
    invitedBy: "admin",
    emailedAt: null,
  });
  assert.ok(!Object.keys(updates).some((k) => k.includes("auditor")), "access given by hand isn't touched");

  // A post now covering someone who had access by hand takes it over.
  const takeover = p.accessChanges([m("z", "secretary", "auditor@example.com")], invites, NOW);
  assert.deepStrictEqual(takeover.find((c) => c.key === "auditor@example,com")?.kind, "change");
  assert.match(p.describeChange(changes[0]), /Name a \(Treasurer, asha\.k@example\.com\) can edit/);
  assert.match(p.describeChange(changes[1]), /gone@example\.com no longer has access/);
  assert.deepStrictEqual(p.accessChanges([], null, NOW), []);
});

test("receipt message: what the member gets by e-mail", () => {
  const date = new Date(2026, 11, 3).getTime();
  const text = receiptMessage({
    societyName: "Sample CHS",
    signatory: "Hon. Treasurer",
    receiptNumber: "R-12",
    from: "Meena S. Kulkarni",
    location: "A - 101",
    amount: 2500,
    date,
    paymentMethod: "cheque",
    chequeNumber: "004512",
    towards: "Member Contribution A/C",
  });
  assert.strictEqual(
    text,
    [
      "*Sample CHS* – Receipt no. R-12",
      "Received with thanks from Meena S. Kulkarni (A - 101) ₹2,500.00 on 03/12/2026 by Cheque no. 004512 towards Member Contribution A/C.",
      "Cheque subject to realisation.",
      "– Hon. Treasurer",
    ].join("\n"),
  );
  const upi = receiptMessage({ from: "Prakash L. More", amount: 100, date, paymentMethod: "upi", balance: -40 });
  assert.ok(upi.includes("by UPI towards Contribution.") && upi.includes("Advance with the society: ₹40.00.") && upi.endsWith("– Treasurer"));
  assert.ok(receiptMessage({ from: "X", amount: 1, date, balance: 0 }).includes("No dues after this payment."));
  assert.ok(receiptMessage({ from: "X", amount: 1, date, balance: 12.5 }).includes("Balance due after this payment: ₹12.50."));
  assert.strictEqual(receiptSubject("Sample CHS", "R-12"), "Sample CHS – Receipt no. R-12");
  assert.strictEqual(receiptSubject(undefined, ""), "Society – Receipt no. —");
});
