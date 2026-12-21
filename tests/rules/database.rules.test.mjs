// Tests for the Realtime Database security rules (database.rules.json, built
// by scripts/database-rules.mjs). They run against the local database
// emulator with a demo project, never a real Firebase project:
//
//   npm run test:rules
//
// The data and the reads and writes copy the app: roles from
// societies/{id}/userId and invites (roleFor in src/lib/access.ts), lists read
// by query (loadSocietyRecords, loadYearTransactions), and changes saved
// together with an activity-log line in one multi-path update (saveChanges in
// src/lib/audit.ts).
//
// Allowed changes are saved the way the app saves them, with their log line.
// Refused changes are sent without a log line, so the test shows that the
// change itself is refused, not just the log line next to it.

import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { setLogLevel } from "firebase/app";
import {
  equalTo,
  get,
  limitToLast,
  orderByChild,
  orderByKey,
  push,
  query,
  ref,
  serverTimestamp,
  set,
  update,
} from "firebase/database";

const PROJECT_ID = "demo-housing";

// Refused writes are what most tests expect: don't print a warning for each.
setLogLevel("error");

// People. The editor's address has capitals and several dots: invites are
// keyed by the lower-case address with every "." turned into ",".
const SUPER_ADMIN_UID = JSON.parse(readFileSync(new URL("../../src/lib/superAdmin.json", import.meta.url), "utf8")).uid;

const USERS = {
  owner: { uid: "owner-uid", email: "owner@example.com", email_verified: true },
  editor: { uid: "editor-uid", email: "Ed.Itor@Example.co.in", email_verified: true },
  viewer: { uid: "viewer-uid", email: "viewer@example.com", email_verified: true },
  // Invited as editor, but hasn't verified the address yet.
  unverified: { uid: "unverified-uid", email: "pending@example.com", email_verified: false },
  // Signed up with the editor's address without owning that inbox.
  impostor: { uid: "impostor-uid", email: "ed.itor@example.co.in", email_verified: false },
  // Invited with a role the app doesn't know.
  oddRole: { uid: "odd-uid", email: "odd@example.com", email_verified: true },
  stranger: { uid: "stranger-uid", email: "stranger@example.com", email_verified: true },
  otherOwner: { uid: "other-owner-uid", email: "other@example.com", email_verified: true },
  // Asha (M1), signed in with the e-mail the society saved for her (it saved
  // it with other capitals), and someone who signed up with that address
  // without owning the inbox.
  member: { uid: "member-uid", email: "asha.k@Example.com", email_verified: true },
  // The app's one super admin, known by uid (src/lib/superAdmin.json), whose
  // address isn't verified.
  admin: { uid: SUPER_ADMIN_UID, email: "admin@example.com", email_verified: false },
  memberImpostor: { uid: "member-impostor-uid", email: "asha.k@example.com", email_verified: false },
};

/** Same as emailKey() in src/lib/access.ts. */
const emailKey = (email) => (email || "").trim().toLowerCase().replace(/\./g, ",");
const keyOf = (who) => emailKey(USERS[who].email);

const S1 = "soc-1"; // shared with an editor and a viewer
const S2 = "soc-2"; // someone else's society
const Y_OPEN = "year-open"; // S1, not locked
const Y_LOCKED = "year-locked"; // S1, locked after the audit
const Y_OTHER = "year-other"; // S2
const M1 = "member-1"; // S1
const M_OTHER = "member-other"; // S2
const T_OPEN = "tx-open"; // entry in Y_OPEN
const T_LOCKED = "tx-locked"; // cheque in Y_LOCKED, not yet in the bank
const T_OTHER = "tx-other"; // entry in Y_OTHER
const TOKEN = "Tk3nTk3nTk3nTk3nTk3nTk3n"; // 24 characters, S1
const TOKEN_OTHER = "Other0Society0Statement1"; // 24 characters, S2
const SHORT_TOKEN = "short-token"; // 11 characters
const NEW_TOKEN = "NewLinkNewLinkNewLink-_9"; // 24 characters, not used yet
const ASHA_EMAIL = "Asha.K@Example.com"; // as saved on M1
const ASHA = emailKey(ASHA_EMAIL); // "asha,k@example,com"
const RAVI = emailKey("ravi@example.com"); // M_OTHER's, in S2

const invite = (who, role) => ({
  email: USERS[who].email.toLowerCase(),
  role,
  invitedAt: 1,
  invitedBy: USERS.owner.uid,
});

const statement = (societyId, yearId, memberId) => ({
  v: 1,
  societyId,
  yearId,
  memberId,
  societyName: "Shanti CHS",
  memberName: "Asha",
  location: "A-101",
  yearLabel: "2025-26",
  openingDue: 0,
  closingDue: 1500,
  dueNow: 500,
  upiId: "shanti@upi",
  payee: "Shanti CHS",
  updatedAt: 1,
  updatedBy: USERS.owner.uid,
});

const entry = (yearId, userId, extra = {}) => ({ yearId, userId, type: "income", amount: 250, date: 1, ...extra });

function seedData() {
  const owner = USERS.owner.uid;
  return {
    societies: {
      [S1]: {
        name: "Shanti CHS",
        address: "Pune",
        userId: owner,
        createdAt: 1,
        invites: {
          [keyOf("editor")]: invite("editor", "editor"),
          [keyOf("viewer")]: invite("viewer", "viewer"),
          [keyOf("unverified")]: invite("unverified", "editor"),
          [keyOf("oddRole")]: invite("oddRole", "admin"),
        },
        accounts: { heads: { maintenance: { name: "Maintenance" } } },
        fds: { fd1: { bank: "SBI", amount: 100000, status: "open" } },
        vendors: { v1: { name: "Lift AMC" } },
        portal: { [M1]: { email: "asha.k@example.com", years: { [Y_OPEN]: { at: 1, byEmail: null, fp: "x", closingDue: 1500 } } } },
      },
      [S2]: { name: "Other CHS", userId: USERS.otherOwner.uid, createdAt: 1 },
    },
    financialYears: {
      [Y_OPEN]: { year: "2025-26", societyId: S1, userId: owner, createdAt: 2, budget: { maintenance: 1000 } },
      [Y_LOCKED]: {
        year: "2024-25",
        societyId: S1,
        userId: owner,
        createdAt: 1,
        budget: { maintenance: 900 },
        lock: { lockedAt: 3, lockedBy: owner, note: "Audited" },
        chartSnapshot: { heads: { maintenance: { name: "Maintenance" } } },
      },
      [Y_OTHER]: { year: "2025-26", societyId: S2, userId: USERS.otherOwner.uid, createdAt: 2 },
    },
    members: {
      [M1]: { name: "Asha", flatNumber: "A-101", societyId: S1, userId: owner, email: ASHA_EMAIL },
      [M_OTHER]: { name: "Ravi", flatNumber: "B-1", societyId: S2, userId: USERS.otherOwner.uid, email: "ravi@example.com" },
    },
    transactions: {
      [T_OPEN]: entry(Y_OPEN, owner, { amount: 500 }),
      [T_LOCKED]: entry(Y_LOCKED, owner, { type: "expense", amount: 700, paymentMode: "cheque", chequeNumber: "000123" }),
      [T_OTHER]: entry(Y_OTHER, USERS.otherOwner.uid, { amount: 100 }),
    },
    personOpeningBalances: { [S1]: { [Y_OPEN]: { Ramesh: 100 }, [Y_LOCKED]: { Suresh: 50 } } },
    auditLog: {
      [S1]: {
        "-first": { at: 1, uid: owner, email: USERS.owner.email, action: "create", entity: "society", summary: "Created society Shanti CHS" },
      },
    },
    userInvites: {
      [keyOf("editor")]: { [S1]: { role: "editor", societyName: "Shanti CHS", invitedAt: 1 } },
      [keyOf("viewer")]: { [S1]: { role: "viewer", societyName: "Shanti CHS", invitedAt: 1 } },
    },
    publicStatements: {
      [TOKEN]: statement(S1, Y_OPEN, M1),
      [TOKEN_OTHER]: statement(S2, Y_OTHER, M_OTHER),
      [SHORT_TOKEN]: statement(S1, Y_OPEN, M1),
    },
    memberPortal: {
      [ASHA]: { [S1]: { [M1]: { [Y_OPEN]: statement(S1, Y_OPEN, M1) } } },
      [RAVI]: { [S2]: { [M_OTHER]: { [Y_OTHER]: statement(S2, Y_OTHER, M_OTHER) } } },
    },
  };
}

let env;
const dbs = {};

before(async () => {
  if (!process.env.FIREBASE_DATABASE_EMULATOR_HOST) {
    throw new Error("No database emulator: run these tests with `npm run test:rules`.");
  }
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    database: { rules: readFileSync(new URL("../../database.rules.json", import.meta.url), "utf8") },
  });
  for (const [name, user] of Object.entries(USERS)) {
    dbs[name] = env
      .authenticatedContext(user.uid, { email: user.email, email_verified: user.email_verified })
      .database();
  }
  dbs.anon = env.unauthenticatedContext().database();
});

after(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearDatabase();
  await env.withSecurityRulesDisabled((context) => set(ref(context.database()), seedData()));
});

// ---- helpers ---------------------------------------------------------------

const read = (who, path) => get(ref(dbs[who], path));
const readWhere = (who, path, child, value) =>
  get(query(ref(dbs[who], path), orderByChild(child), equalTo(value)));

/** A multi-path update without an activity-log line. */
const write = (who, updates) => update(ref(dbs[who]), updates);

/** Like saveChanges(): the changes and one activity-log line, in one update. */
function save(who, societyId, updates, line = {}) {
  const db = dbs[who];
  const key = push(ref(db, `auditLog/${societyId}`)).key;
  return update(ref(db), {
    ...updates,
    [`auditLog/${societyId}/${key}`]: {
      at: serverTimestamp(),
      uid: USERS[who]?.uid ?? null,
      email: USERS[who]?.email ?? "",
      yearId: null,
      action: "update",
      entity: "transaction",
      entityId: null,
      summary: "Test change",
      ...line,
    },
  });
}

const keys = (snap) => Object.keys(snap.val() || {}).sort();

/** Asserts every call is refused (each is a function returning a promise). */
async function allFail(calls) {
  for (const [label, call] of Object.entries(calls)) {
    await assertFails(call()).catch((error) => {
      throw new Error(`${label}: ${error.message}`);
    });
  }
}

// ---- who gets in -------------------------------------------------------------

describe("who gets in", () => {
  it("the owner, an invited editor and an invited viewer open the society", async () => {
    for (const who of ["owner", "editor", "viewer"]) {
      const snap = await assertSucceeds(read(who, `societies/${S1}`));
      assert.equal(snap.val().name, "Shanti CHS", who);
    }
  });

  it("an invite matches the address in any case and with several dots", async () => {
    assert.equal(keyOf("editor"), "ed,itor@example,co,in");
    await assertSucceeds(read("editor", `financialYears/${Y_OPEN}`));
  });

  it("an invite gives nothing until the address is verified", async () => {
    for (const who of ["unverified", "impostor"]) {
      await allFail({
        [`${who} society`]: () => read(who, `societies/${S1}`),
        [`${who} year`]: () => read(who, `financialYears/${Y_OPEN}`),
        [`${who} years list`]: () => readWhere(who, "financialYears", "societyId", S1),
        [`${who} members list`]: () => readWhere(who, "members", "societyId", S1),
        [`${who} entries`]: () => readWhere(who, "transactions", "yearId", Y_OPEN),
        [`${who} log`]: () => read(who, `auditLog/${S1}`),
        [`${who} new entry`]: () => write(who, { "transactions/new": entry(Y_OPEN, USERS.owner.uid) }),
        [`${who} vendor`]: () => write(who, { [`societies/${S1}/vendors/v2`]: { name: "Painter" } }),
      });
    }
  });

  it("an invite with a role the app doesn't know gives nothing", async () => {
    await allFail({
      society: () => read("oddRole", `societies/${S1}`),
      years: () => readWhere("oddRole", "financialYears", "societyId", S1),
      write: () => write("oddRole", { [`financialYears/${Y_OPEN}/budget`]: { maintenance: 1 } }),
    });
  });

  it("a stranger reads nothing of the society", async () => {
    await allFail({
      society: () => read("stranger", `societies/${S1}`),
      year: () => read("stranger", `financialYears/${Y_OPEN}`),
      member: () => read("stranger", `members/${M1}`),
      entry: () => read("stranger", `transactions/${T_OPEN}`),
      log: () => read("stranger", `auditLog/${S1}`),
      "old opening balances": () => read("stranger", `personOpeningBalances/${S1}`),
      years: () => readWhere("stranger", "financialYears", "societyId", S1),
      members: () => readWhere("stranger", "members", "societyId", S1),
      entries: () => readWhere("stranger", "transactions", "yearId", Y_OPEN),
    });
  });

  it("the owner of another society reads nothing of this one", async () => {
    await allFail({
      society: () => read("otherOwner", `societies/${S1}`),
      year: () => read("otherOwner", `financialYears/${Y_OPEN}`),
      member: () => read("otherOwner", `members/${M1}`),
      entry: () => read("otherOwner", `transactions/${T_OPEN}`),
      years: () => readWhere("otherOwner", "financialYears", "societyId", S1),
      entries: () => readWhere("otherOwner", "transactions", "yearId", Y_OPEN),
    });
  });

  it("signed-out visitors read nothing but statement links", async () => {
    await allFail({
      society: () => read("anon", `societies/${S1}`),
      societies: () => readWhere("anon", "societies", "userId", USERS.owner.uid),
      year: () => read("anon", `financialYears/${Y_OPEN}`),
      member: () => read("anon", `members/${M1}`),
      entry: () => read("anon", `transactions/${T_OPEN}`),
      log: () => read("anon", `auditLog/${S1}`),
      "shared with": () => read("anon", `userInvites/${keyOf("editor")}`),
    });
    await assertSucceeds(read("anon", `publicStatements/${TOKEN}`));
  });

  it("removing an invite takes the access away", async () => {
    await assertSucceeds(
      save("owner", S1, {
        [`societies/${S1}/invites/${keyOf("editor")}`]: null,
        [`userInvites/${keyOf("editor")}/${S1}`]: null,
      }, { action: "unshare", entity: "access" }),
    );
    await allFail({
      society: () => read("editor", `societies/${S1}`),
      entries: () => readWhere("editor", "transactions", "yearId", Y_OPEN),
      write: () => write("editor", { [`transactions/${T_OPEN}/amount`]: 1 }),
    });
  });
});

// ---- reading lists ---------------------------------------------------------

describe("reading lists", () => {
  it("home page: your own societies, by userId", async () => {
    const mine = await assertSucceeds(readWhere("owner", "societies", "userId", USERS.owner.uid));
    assert.deepEqual(keys(mine), [S1]);
    const theirs = await assertSucceeds(readWhere("otherOwner", "societies", "userId", USERS.otherOwner.uid));
    assert.deepEqual(keys(theirs), [S2]);
  });

  it("nobody lists someone else's societies", async () => {
    await allFail({
      stranger: () => readWhere("stranger", "societies", "userId", USERS.owner.uid),
      editor: () => readWhere("editor", "societies", "userId", USERS.owner.uid),
    });
  });

  it("years and members of a society, by societyId, for its owner, editor and viewer", async () => {
    for (const who of ["owner", "editor", "viewer"]) {
      const years = await assertSucceeds(readWhere(who, "financialYears", "societyId", S1));
      assert.deepEqual(keys(years), [Y_LOCKED, Y_OPEN], who);
      const members = await assertSucceeds(readWhere(who, "members", "societyId", S1));
      assert.deepEqual(keys(members), [M1], who);
    }
  });

  it("entries of a year, by yearId, for the society's owner, editor and viewer", async () => {
    for (const who of ["owner", "editor", "viewer"]) {
      const open = await assertSucceeds(readWhere(who, "transactions", "yearId", Y_OPEN));
      assert.deepEqual(keys(open), [T_OPEN], who);
      const locked = await assertSucceeds(readWhere(who, "transactions", "yearId", Y_LOCKED));
      assert.deepEqual(keys(locked), [T_LOCKED], who);
    }
  });

  it("whole lists are refused, even to the owner (the app before phase 2 read them)", async () => {
    const calls = {};
    for (const path of [
      "/",
      "societies",
      "financialYears",
      "members",
      "transactions",
      "personOpeningBalances",
      "auditLog",
      "userInvites",
      "publicStatements",
    ]) {
      calls[path] = () => read("owner", path);
    }
    await allFail(calls);
  });

  it("other queries are refused", async () => {
    await allFail({
      "years by userId": () => readWhere("owner", "financialYears", "userId", USERS.owner.uid),
      "members by userId": () => readWhere("owner", "members", "userId", USERS.owner.uid),
      "entries by userId": () => readWhere("owner", "transactions", "userId", USERS.owner.uid),
      "entries by societyId": () => readWhere("owner", "transactions", "societyId", S1),
      "another society's years": () => readWhere("owner", "financialYears", "societyId", S2),
      "another society's entries": () => readWhere("owner", "transactions", "yearId", Y_OTHER),
      "a year that doesn't exist": () => readWhere("owner", "transactions", "yearId", "no-such-year"),
    });
  });

  it("the activity page reads the newest lines of the log", async () => {
    for (const who of ["owner", "editor", "viewer"]) {
      const snap = await assertSucceeds(
        get(query(ref(dbs[who], `auditLog/${S1}`), orderByKey(), limitToLast(50))),
      );
      assert.deepEqual(keys(snap), ["-first"], who);
    }
  });

  it("old opening balances of a society", async () => {
    for (const who of ["owner", "editor", "viewer"]) {
      await assertSucceeds(read(who, `personOpeningBalances/${S1}`));
      await assertSucceeds(read(who, `personOpeningBalances/${S1}/${Y_OPEN}`));
    }
  });
});

// ---- viewer -----------------------------------------------------------------

describe("viewer", () => {
  it("reads the society, its years, members and entries", async () => {
    await assertSucceeds(read("viewer", `societies/${S1}`));
    await assertSucceeds(read("viewer", `financialYears/${Y_LOCKED}`));
    await assertSucceeds(read("viewer", `members/${M1}`));
    await assertSucceeds(read("viewer", `transactions/${T_OPEN}`));
  });

  it("changes nothing", async () => {
    const owner = USERS.owner.uid;
    await allFail({
      "new entry": () => write("viewer", { "transactions/new": entry(Y_OPEN, owner) }),
      "entry amount": () => write("viewer", { [`transactions/${T_OPEN}/amount`]: 1 }),
      "delete entry": () => write("viewer", { [`transactions/${T_OPEN}`]: null }),
      "bank date": () => write("viewer", { [`transactions/${T_LOCKED}/clearedOn`]: 5 }),
      "new member": () => write("viewer", { "members/new": { name: "X", societyId: S1, userId: owner } }),
      "member register": () => write("viewer", { [`members/${M1}/register`]: { shares: 5 } }),
      budget: () => write("viewer", { [`financialYears/${Y_OPEN}/budget`]: { maintenance: 1 } }),
      "statement link": () =>
        write("viewer", {
          [`publicStatements/${NEW_TOKEN}`]: statement(S1, Y_OPEN, M1),
          [`financialYears/${Y_OPEN}/statementLinks/${M1}`]: { token: NEW_TOKEN, createdAt: 1, updatedAt: 1 },
        }),
      vendor: () => write("viewer", { [`societies/${S1}/vendors/v2`]: { name: "Painter" } }),
      account: () => write("viewer", { [`societies/${S1}/accounts/heads/x`]: { name: "X" } }),
      fd: () => write("viewer", { [`societies/${S1}/fds/fd2`]: { bank: "HDFC" } }),
      "old opening balance": () => write("viewer", { [`personOpeningBalances/${S1}/${Y_OPEN}/Ramesh`]: 1 }),
      lock: () => write("viewer", { [`financialYears/${Y_OPEN}/lock`]: { lockedAt: 1 } }),
      "log line": () => save("viewer", S1, {}),
    });
  });
});

// ---- editor -----------------------------------------------------------------

describe("editor", () => {
  const owner = USERS.owner.uid;

  it("adds, changes, cancels and deletes entries", async () => {
    await assertSucceeds(save("editor", S1, { "transactions/new": entry(Y_OPEN, owner) }, { action: "create" }));
    await assertSucceeds(save("editor", S1, { [`transactions/${T_OPEN}/amount`]: 600 }));
    await assertSucceeds(save("editor", S1, { [`transactions/${T_OPEN}/cancelled`]: true }, { action: "cancel" }));
    await assertSucceeds(save("editor", S1, { [`transactions/${T_OPEN}`]: null }, { action: "delete" }));
  });

  it("adds several months of a member's income in one save (Add income → Several months)", async () => {
    const months = ["m-apr", "m-may", "m-jun"].map((id, i) => [
      `transactions/${id}`,
      entry(Y_OPEN, owner, { memberId: M1, receiptNumber: String(101 + i), date: 1 + i }),
    ]);
    await assertSucceeds(save("editor", S1, Object.fromEntries(months), { action: "create" }));
    // One month in a locked year stops the lot.
    await assertFails(
      write("editor", { ...Object.fromEntries(months.map(([p, v]) => [`${p}-2`, v])), "transactions/m-old": entry(Y_LOCKED, owner) }),
    );
  });

  it("adds, changes and deletes members, including the share register", async () => {
    await assertSucceeds(
      save("editor", S1, { "members/new": { name: "Neha", flatNumber: "A-102", societyId: S1, userId: owner } }, { entity: "member" }),
    );
    await assertSucceeds(save("editor", S1, { [`members/${M1}/register`]: { shares: 5, certificate: "12" } }, { entity: "register" }));
    await assertSucceeds(save("editor", S1, { [`members/${M1}/name`]: "Asha K" }, { entity: "member" }));
    await assertSucceeds(save("editor", S1, { [`members/${M1}`]: null }, { action: "delete", entity: "member" }));
  });

  it("changes the fields of an open year", async () => {
    const base = `financialYears/${Y_OPEN}`;
    await assertSucceeds(save("editor", S1, { [`${base}/budget`]: { maintenance: 1200 } }, { entity: "budget" }));
    await assertSucceeds(save("editor", S1, { [`${base}/demands`]: { maintenance: { amount: 1500 } } }, { entity: "demands" }));
    await assertSucceeds(save("editor", S1, { [`${base}/interest`]: { rate: 21 } }, { entity: "interest" }));
    await assertSucceeds(save("editor", S1, { [`${base}/issuedBills/b1`]: { number: 1 } }, { entity: "bills" }));
    await assertSucceeds(
      save("editor", S1, { [`${base}/billsSent/2025-04/${M1}`]: { at: 5, via: "whatsapp", amount: 1500 } }, { action: "send", entity: "bills" }),
    );
    await assertSucceeds(
      save("editor", S1, { [`${base}/reminders/${M1}/r1`]: { at: 5, via: "sms", due: 1500 } }, { action: "send", entity: "reminder" }),
    );
    await assertSucceeds(save("editor", S1, { [`${base}/journals/j1`]: { amount: 10 } }, { entity: "journal" }));
    await assertSucceeds(save("editor", S1, { [`${base}/brsOpening/o1/clearedOn`]: 5 }, { entity: "bank" }));
    await assertSucceeds(save("editor", S1, { [`${base}/openingBalances/ob1`]: { amount: 5 } }, { entity: "opening" }));
  });

  it("shares a member's statement and stops sharing it", async () => {
    await assertSucceeds(
      save("editor", S1, {
        [`publicStatements/${NEW_TOKEN}`]: statement(S1, Y_OPEN, M1),
        [`financialYears/${Y_OPEN}/statementLinks/${M1}`]: { token: NEW_TOKEN, createdAt: 1, updatedAt: 1 },
      }, { action: "share", entity: "statement-link" }),
    );
    await assertSucceeds(
      save("editor", S1, {
        [`publicStatements/${NEW_TOKEN}`]: null,
        [`financialYears/${Y_OPEN}/statementLinks/${M1}`]: null,
      }, { action: "unshare", entity: "statement-link" }),
    );
  });

  it("keeps the society's vendors, accounts and fixed deposits", async () => {
    await assertSucceeds(save("editor", S1, { [`societies/${S1}/vendors/v2`]: { name: "Painter" } }, { entity: "vendor" }));
    await assertSucceeds(save("editor", S1, { [`societies/${S1}/accounts/heads/water`]: { name: "Water" } }, { entity: "accounts" }));
    await assertSucceeds(save("editor", S1, { [`societies/${S1}/accounts/funds/sinking`]: { name: "Sinking fund" } }, { entity: "accounts" }));
    await assertSucceeds(save("editor", S1, { [`societies/${S1}/fds/fd2`]: { bank: "HDFC", amount: 5000 } }, { entity: "fd" }));
    await assertSucceeds(save("editor", S1, { [`societies/${S1}/fds/fd1/status`]: "closed" }, { entity: "fd" }));
  });

  it("writes old opening balances of an open year", async () => {
    await assertSucceeds(save("editor", S1, { [`personOpeningBalances/${S1}/${Y_OPEN}/Ramesh`]: 150 }, { entity: "opening" }));
  });

  it("doesn't lock, unlock or snapshot a year", async () => {
    await allFail({
      lock: () => write("editor", { [`financialYears/${Y_OPEN}/lock`]: { lockedAt: 1, lockedBy: USERS.editor.uid } }),
      snapshot: () => write("editor", { [`financialYears/${Y_OPEN}/chartSnapshot`]: { heads: {} } }),
      unlock: () => write("editor", { [`financialYears/${Y_LOCKED}/lock`]: null }),
      "drop snapshot": () => write("editor", { [`financialYears/${Y_LOCKED}/chartSnapshot`]: null }),
    });
  });

  it("doesn't share the society or change who has access", async () => {
    const key = emailKey("friend@example.com");
    await allFail({
      invite: () => write("editor", { [`societies/${S1}/invites/${key}`]: { email: "friend@example.com", role: "viewer" } }),
      "shared-with entry": () => write("editor", { [`userInvites/${key}/${S1}`]: { role: "viewer", societyName: "Shanti CHS" } }),
      "remove viewer": () => write("editor", { [`societies/${S1}/invites/${keyOf("viewer")}`]: null }),
      "own role": () => write("editor", { [`societies/${S1}/invites/${keyOf("editor")}/role`]: "editor" }),
    });
  });

  it("doesn't change the society's details, delete it or take it over", async () => {
    await allFail({
      details: () => write("editor", { [`societies/${S1}/name`]: "Renamed" }),
      "take over": () => write("editor", { [`societies/${S1}/userId`]: USERS.editor.uid }),
      delete: () => write("editor", { [`societies/${S1}`]: null }),
    });
  });

  it("doesn't add or delete years", async () => {
    await allFail({
      "add year": () =>
        write("editor", { "financialYears/new-year": { year: "2026-27", societyId: S1, userId: owner, createdAt: 5 } }),
      "add year as self": () =>
        write("editor", { "financialYears/new-year": { year: "2026-27", societyId: S1, userId: USERS.editor.uid, createdAt: 5 } }),
      "add year field by field": () =>
        write("editor", { "financialYears/new-year/year": "2026-27", "financialYears/new-year/societyId": S1 }),
      "delete year": () => write("editor", { [`financialYears/${Y_OPEN}`]: null }),
      "move year": () => write("editor", { [`financialYears/${Y_OPEN}/societyId`]: S2 }),
    });
  });

  it("doesn't touch a society they weren't invited to", async () => {
    const other = USERS.otherOwner.uid;
    await allFail({
      budget: () => write("editor", { [`financialYears/${Y_OTHER}/budget`]: { maintenance: 1 } }),
      member: () => write("editor", { [`members/${M_OTHER}/register`]: { shares: 1 } }),
      "new member": () => write("editor", { "members/new": { name: "X", societyId: S2, userId: other } }),
      entry: () => write("editor", { [`transactions/${T_OTHER}/amount`]: 1 }),
      "new entry": () => write("editor", { "transactions/new": entry(Y_OTHER, other) }),
      "move entry there": () =>
        write("editor", { [`transactions/${T_OPEN}/yearId`]: Y_OTHER, [`transactions/${T_OPEN}/userId`]: other }),
      vendor: () => write("editor", { [`societies/${S2}/vendors/v1`]: { name: "X" } }),
    });
  });
});

// ---- owner and years ---------------------------------------------------------

describe("owner", () => {
  const owner = USERS.owner.uid;

  it("the admin creates a society, with its first log line in the same update", async () => {
    await assertSucceeds(
      save("admin", "soc-new", { "societies/soc-new": { name: "New CHS", userId: USERS.admin.uid, createdAt: 5 } }, {
        action: "create",
        entity: "society",
      }),
    );
    const mine = await assertSucceeds(readWhere("admin", "societies", "userId", USERS.admin.uid));
    assert.deepEqual(keys(mine), ["soc-new"]);
  });

  it("nobody but the admin adds a society, the owner of one included", async () => {
    const add = (who) => () =>
      save(who, "soc-new", { "societies/soc-new": { name: "Mine", userId: USERS[who].uid, createdAt: 5 } }, {
        action: "create",
        entity: "society",
      });
    await allFail({
      "someone who signed up": add("stranger"),
      "a society's owner": add("owner"),
      editor: add("editor"),
      "a member": add("member"),
      "without a log line": () => write("stranger", { "societies/soc-new": { name: "X", userId: USERS.stranger.uid } }),
    });
  });

  it("can't create a society in someone else's name", async () => {
    await allFail({
      "someone else's uid": () => write("admin", { "societies/soc-new": { name: "X", userId: owner } }),
      "no uid": () => write("admin", { "societies/soc-new": { name: "X" } }),
      "signed out": () => write("anon", { "societies/soc-new": { name: "X", userId: owner } }),
    });
  });

  it("changes the society's details", async () => {
    await assertSucceeds(
      save("owner", S1, { [`societies/${S1}/name`]: "Shanti Co-op HS", [`societies/${S1}/upiId`]: "shanti@upi" }, { entity: "society" }),
    );
  });

  it("shares the society, changes the role and stops sharing", async () => {
    const key = emailKey("Friend.One@Example.com");
    const share = (role) =>
      save("owner", S1, {
        [`societies/${S1}/invites/${key}`]: { email: "friend.one@example.com", role, invitedAt: 5, invitedBy: owner },
        [`userInvites/${key}/${S1}`]: { role, societyName: "Shanti CHS", invitedAt: 5 },
      }, { action: "share", entity: "access" });
    await assertSucceeds(share("viewer"));
    await assertSucceeds(share("editor"));
    await assertSucceeds(
      save("owner", S1, {
        [`societies/${S1}/invites/${key}`]: null,
        [`userInvites/${key}/${S1}`]: null,
      }, { action: "unshare", entity: "access" }),
    );
  });

  it("an invite must carry the address of its key and a known role", async () => {
    const key = emailKey("friend@example.com");
    await allFail({
      "other address": () => write("owner", { [`societies/${S1}/invites/${key}`]: { email: "someone@example.com", role: "viewer" } }),
      "no address": () => write("owner", { [`societies/${S1}/invites/${key}`]: { role: "viewer" } }),
      "owner role": () => write("owner", { [`societies/${S1}/invites/${key}`]: { email: "friend@example.com", role: "owner" } }),
      "no role": () => write("owner", { [`societies/${S1}/invites/${key}`]: { email: "friend@example.com" } }),
    });
  });

  it("adds a year and deletes a year that isn't locked", async () => {
    await assertSucceeds(
      save("owner", S1, { "financialYears/new-year": { year: "2026-27", societyId: S1, userId: owner, createdAt: 5 } }, {
        action: "create",
        entity: "year",
        yearId: "new-year",
      }),
    );
    await assertSucceeds(save("owner", S1, { "financialYears/new-year": null }, { action: "delete", entity: "year" }));
    await assertSucceeds(save("owner", S1, { [`financialYears/${Y_OPEN}`]: null }, { action: "delete", entity: "year" }));
  });

  it("doesn't delete a locked year", async () => {
    await assertFails(write("owner", { [`financialYears/${Y_LOCKED}`]: null }));
  });

  it("only the owner adds a year, in their own name and their own society", async () => {
    const year = (societyId, userId) => ({ year: "2026-27", societyId, userId, createdAt: 5 });
    await allFail({
      stranger: () => write("stranger", { "financialYears/new-year": year(S1, USERS.stranger.uid) }),
      "stranger as owner": () => write("stranger", { "financialYears/new-year": year(S1, owner) }),
      "other owner": () => write("otherOwner", { "financialYears/new-year": year(S1, USERS.otherOwner.uid) }),
      "someone else's name": () => write("owner", { "financialYears/new-year": year(S1, USERS.editor.uid) }),
      "another society": () => write("owner", { "financialYears/new-year": year(S2, owner) }),
    });
  });

  it("doesn't move a year to another society or change its owner", async () => {
    // Not even to a second society of the same owner (the admin added it).
    await env.withSecurityRulesDisabled((context) =>
      set(ref(context.database(), "societies/soc-3"), { name: "Third CHS", userId: owner, createdAt: 5 }),
    );
    await allFail({
      "move year": () => write("owner", { [`financialYears/${Y_OPEN}/societyId`]: "soc-3" }),
      "change owner": () => write("owner", { [`financialYears/${Y_OPEN}/userId`]: USERS.editor.uid }),
    });
  });

  it("locks a year and unlocks it", async () => {
    await assertSucceeds(
      save("owner", S1, {
        [`financialYears/${Y_OPEN}/lock`]: { lockedAt: 5, lockedBy: owner, lockedByEmail: USERS.owner.email, note: "" },
        [`financialYears/${Y_OPEN}/chartSnapshot`]: { heads: { maintenance: { name: "Maintenance" } } },
      }, { action: "lock", entity: "year", yearId: Y_OPEN }),
    );
    await assertSucceeds(
      save("owner", S1, {
        [`financialYears/${Y_LOCKED}/lock`]: null,
        [`financialYears/${Y_LOCKED}/chartSnapshot`]: null,
      }, { action: "unlock", entity: "year", yearId: Y_LOCKED }),
    );
  });

  it("deletes the society and its shared-with entries", async () => {
    const updates = { [`societies/${S1}`]: null };
    for (const who of ["editor", "viewer", "unverified", "oddRole"]) {
      updates[`userInvites/${keyOf(who)}/${S1}`] = null;
    }
    await assertSucceeds(save("owner", S1, updates, { action: "delete", entity: "society" }));
  });

  it("doesn't hand the society to someone else", async () => {
    await assertFails(write("owner", { [`societies/${S1}/userId`]: USERS.stranger.uid }));
  });
});

// ---- locked year -------------------------------------------------------------

describe("locked year", () => {
  const owner = USERS.owner.uid;

  it("entries can't be added, changed or deleted, even by the owner", async () => {
    for (const who of ["owner", "editor"]) {
      await allFail({
        [`${who} new entry`]: () => write(who, { "transactions/new": entry(Y_LOCKED, owner) }),
        [`${who} amount`]: () => write(who, { [`transactions/${T_LOCKED}/amount`]: 1 }),
        [`${who} cancel`]: () => write(who, { [`transactions/${T_LOCKED}/cancelled`]: true }),
        [`${who} delete`]: () => write(who, { [`transactions/${T_LOCKED}`]: null }),
        [`${who} move out`]: () => write(who, { [`transactions/${T_LOCKED}/yearId`]: Y_OPEN }),
        [`${who} move in`]: () => write(who, { [`transactions/${T_OPEN}/yearId`]: Y_LOCKED }),
      });
    }
  });

  it("year fields can't change, even by the owner", async () => {
    for (const who of ["owner", "editor"]) {
      await allFail({
        [`${who} budget`]: () => write(who, { [`financialYears/${Y_LOCKED}/budget`]: { maintenance: 1 } }),
        [`${who} demands`]: () => write(who, { [`financialYears/${Y_LOCKED}/demands`]: { maintenance: { amount: 1 } } }),
        [`${who} opening item cleared`]: () => write(who, { [`financialYears/${Y_LOCKED}/brsOpening/o1/clearedOn`]: 5 }),
        [`${who} bill sent`]: () => write(who, { [`financialYears/${Y_LOCKED}/billsSent/2024-04/${M1}`]: { at: 5 } }),
        [`${who} reminder`]: () => write(who, { [`financialYears/${Y_LOCKED}/reminders/${M1}/r1`]: { at: 5 } }),
        [`${who} old opening balance`]: () => write(who, { [`personOpeningBalances/${S1}/${Y_LOCKED}/Suresh`]: 1 }),
      });
    }
  });

  it("the date a cheque reached the bank can still be set and cleared", async () => {
    // Bank reconciliation of the next year marks last year's cheques.
    for (const who of ["editor", "owner"]) {
      await assertSucceeds(
        save(who, S1, { [`transactions/${T_LOCKED}/clearedOn`]: 1743638400000 }, { action: "clear", entity: "bank", yearId: Y_OPEN }),
      );
      await assertSucceeds(
        save(who, S1, { [`transactions/${T_LOCKED}/clearedOn`]: null }, { action: "clear", entity: "bank", yearId: Y_OPEN }),
      );
    }
  });

  it("the bank date must be a number, on an entry that exists, set by an editor or the owner", async () => {
    await allFail({
      text: () => write("editor", { [`transactions/${T_LOCKED}/clearedOn`]: "2025-04-03" }),
      "no such entry": () => write("editor", { "transactions/no-such-entry/clearedOn": 5 }),
      viewer: () => write("viewer", { [`transactions/${T_LOCKED}/clearedOn`]: 5 }),
      stranger: () => write("stranger", { [`transactions/${T_LOCKED}/clearedOn`]: 5 }),
      "other owner": () => write("otherOwner", { [`transactions/${T_LOCKED}/clearedOn`]: 5 }),
    });
  });

  it("a member's statement can still be shared: it changes no figures", async () => {
    await assertSucceeds(
      save("editor", S1, {
        [`publicStatements/${NEW_TOKEN}`]: statement(S1, Y_LOCKED, M1),
        [`financialYears/${Y_LOCKED}/statementLinks/${M1}`]: { token: NEW_TOKEN, createdAt: 1, updatedAt: 1 },
      }, { action: "share", entity: "statement-link", yearId: Y_LOCKED }),
    );
  });

  it("after unlocking, the year can change again", async () => {
    await assertFails(write("editor", { [`financialYears/${Y_LOCKED}/budget`]: { maintenance: 1 } }));
    await assertSucceeds(save("owner", S1, { [`financialYears/${Y_LOCKED}/lock`]: null }, { action: "unlock", entity: "year" }));
    await assertSucceeds(save("editor", S1, { [`financialYears/${Y_LOCKED}/budget`]: { maintenance: 1 } }, { entity: "budget" }));
    await assertSucceeds(save("editor", S1, { [`transactions/${T_LOCKED}/amount`]: 750 }));
  });
});

// ---- entries and members belong to the society's owner -------------------------

describe("records belong to the society's owner", () => {
  const owner = USERS.owner.uid;

  it("an editor's new entry carries the owner's userId", async () => {
    await assertSucceeds(save("editor", S1, { "transactions/new": entry(Y_OPEN, owner) }, { action: "create" }));
    await allFail({
      "editor's own uid": () => write("editor", { "transactions/new2": entry(Y_OPEN, USERS.editor.uid) }),
      "no uid": () => write("editor", { "transactions/new2": entry(Y_OPEN, null) }),
      "change uid": () => write("editor", { [`transactions/${T_OPEN}/userId`]: USERS.editor.uid }),
      "drop uid": () => write("editor", { [`transactions/${T_OPEN}/userId`]: null }),
    });
  });

  it("an editor's new member carries the owner's userId", async () => {
    await allFail({
      "editor's own uid": () => write("editor", { "members/new": { name: "X", societyId: S1, userId: USERS.editor.uid } }),
      "change uid": () => write("editor", { [`members/${M1}/userId`]: USERS.editor.uid }),
    });
  });

  it("the owner of another society can't add entries here, whatever the userId", async () => {
    await allFail({
      "this owner's uid": () => write("otherOwner", { "transactions/new": entry(Y_OPEN, owner) }),
      "own uid": () => write("otherOwner", { "transactions/new": entry(Y_OPEN, USERS.otherOwner.uid) }),
      "move own entry here": () =>
        write("otherOwner", { [`transactions/${T_OTHER}/yearId`]: Y_OPEN, [`transactions/${T_OTHER}/userId`]: owner }),
    });
  });
});

// ---- activity log -----------------------------------------------------------

describe("activity log", () => {
  it("a change and its log line are saved together, with the server's time", async () => {
    const started = Date.now();
    await assertSucceeds(save("editor", S1, { [`transactions/${T_OPEN}/amount`]: 600 }, { summary: "Changed entry" }));
    const log = (await read("owner", `auditLog/${S1}`)).val();
    const added = Object.entries(log).filter(([key]) => key !== "-first");
    assert.equal(added.length, 1);
    const [, line] = added[0];
    assert.equal(line.uid, USERS.editor.uid);
    assert.equal(typeof line.at, "number");
    assert.ok(Math.abs(line.at - started) < 5 * 60 * 1000, "the time is the server's, near now");
  });

  it("lines can't be changed or deleted, even by the owner", async () => {
    await allFail({
      "change a field": () => write("owner", { [`auditLog/${S1}/-first/summary`]: "Nothing happened" }),
      "replace a line": () =>
        write("owner", {
          [`auditLog/${S1}/-first`]: { at: serverTimestamp(), uid: USERS.owner.uid, action: "create", summary: "Replaced" },
        }),
      "delete a line": () => write("owner", { [`auditLog/${S1}/-first`]: null }),
      "delete the log": () => write("owner", { [`auditLog/${S1}`]: null }),
      "delete all logs": () => write("owner", { auditLog: null }),
    });
  });

  it("a line carries your own uid", async () => {
    await assertFails(save("editor", S1, {}, { uid: USERS.owner.uid }));
    await assertFails(save("editor", S1, {}, { uid: null }));
  });

  it("a line carries the server's time, not the device's", async () => {
    // A device clock a minute behind (a time equal to the server's to the
    // millisecond could pass, so the test doesn't use Date.now() as it is).
    await assertFails(save("editor", S1, {}, { at: Date.now() - 60 * 1000 }));
    await assertFails(save("editor", S1, {}, { at: null }));
  });

  it("only the owner and editors add lines", async () => {
    await assertSucceeds(save("owner", S1, {}));
    await assertSucceeds(save("editor", S1, {}));
    for (const who of ["viewer", "unverified", "impostor", "stranger", "otherOwner"]) {
      await assertFails(save(who, S1, {}));
    }
  });

  it("no line for a society that doesn't exist, unless it is created in the same update", async () => {
    await assertFails(save("stranger", "soc-new", {}));
    // Pretending to create a society that exists is refused too.
    await assertFails(save("stranger", S1, { [`societies/${S1}`]: { name: "Mine", userId: USERS.stranger.uid } }));
  });
});

// ---- societies shared with me ---------------------------------------------------

describe("shared with me (userInvites)", () => {
  it("you read the list of your own verified address", async () => {
    const snap = await assertSucceeds(read("editor", `userInvites/${keyOf("editor")}`));
    assert.deepEqual(keys(snap), [S1]);
    await assertSucceeds(read("viewer", `userInvites/${keyOf("viewer")}`));
  });

  it("nobody else reads it", async () => {
    await allFail({
      "another address": () => read("editor", `userInvites/${keyOf("viewer")}`),
      owner: () => read("owner", `userInvites/${keyOf("editor")}`),
      "not verified": () => read("unverified", `userInvites/${keyOf("unverified")}`),
      impostor: () => read("impostor", `userInvites/${keyOf("editor")}`),
      "signed out": () => read("anon", `userInvites/${keyOf("editor")}`),
      "whole list": () => read("editor", "userInvites"),
    });
  });

  it("only the society's owner writes it", async () => {
    const key = emailKey("friend@example.com");
    await assertSucceeds(
      save("owner", S1, {
        [`societies/${S1}/invites/${key}`]: { email: "friend@example.com", role: "viewer" },
        [`userInvites/${key}/${S1}`]: { role: "viewer", societyName: "Shanti CHS", invitedAt: 5 },
      }, { action: "share", entity: "access" }),
    );
    await allFail({
      "other owner": () => write("otherOwner", { [`userInvites/${key}/${S1}`]: { role: "editor" } }),
      editor: () => write("editor", { [`userInvites/${key}/${S1}`]: { role: "editor" } }),
      "whole entry": () => write("owner", { [`userInvites/${key}`]: { [S1]: { role: "viewer" } } }),
      "another society": () => write("owner", { [`userInvites/${key}/${S2}`]: { role: "viewer" } }),
      "own list": () => write("editor", { [`userInvites/${keyOf("editor")}/${S2}`]: { role: "editor" } }),
    });
  });
});

// ---- statement links --------------------------------------------------------

describe("statement links (publicStatements)", () => {
  it("anyone with the link reads it, signed in or not", async () => {
    const snap = await assertSucceeds(read("anon", `publicStatements/${TOKEN}`));
    assert.equal(snap.val().memberId, M1);
    await assertSucceeds(read("stranger", `publicStatements/${TOKEN}`));
  });

  it("short tokens, the list and queries are refused", async () => {
    await allFail({
      "short token": () => read("anon", `publicStatements/${SHORT_TOKEN}`),
      list: () => read("anon", "publicStatements"),
      "owner's list": () => read("owner", "publicStatements"),
      "by society": () => readWhere("owner", "publicStatements", "societyId", S1),
    });
  });

  it("the society's editors and owner create, update and delete its links", async () => {
    for (const who of ["editor", "owner"]) {
      await assertSucceeds(save(who, S1, { [`publicStatements/${NEW_TOKEN}`]: statement(S1, Y_OPEN, M1) }, { entity: "statement-link" }));
      await assertSucceeds(
        save(who, S1, { [`publicStatements/${TOKEN}`]: { ...statement(S1, Y_OPEN, M1), dueNow: 0 } }, { entity: "statement-link" }),
      );
      await assertSucceeds(save(who, S1, { [`publicStatements/${NEW_TOKEN}`]: null }, { entity: "statement-link" }));
    }
  });

  it("viewers, strangers and signed-out visitors don't write links", async () => {
    await allFail({
      viewer: () => write("viewer", { [`publicStatements/${NEW_TOKEN}`]: statement(S1, Y_OPEN, M1) }),
      "viewer deletes": () => write("viewer", { [`publicStatements/${TOKEN}`]: null }),
      stranger: () => write("stranger", { [`publicStatements/${NEW_TOKEN}`]: statement(S1, Y_OPEN, M1) }),
      "signed out": () => write("anon", { [`publicStatements/${NEW_TOKEN}`]: statement(S1, Y_OPEN, M1) }),
      "signed out deletes": () => write("anon", { [`publicStatements/${TOKEN}`]: null }),
    });
  });

  it("a link of another society can't be overwritten, deleted or made", async () => {
    await allFail({
      overwrite: () => write("editor", { [`publicStatements/${TOKEN_OTHER}`]: statement(S1, Y_OPEN, M1) }),
      delete: () => write("editor", { [`publicStatements/${TOKEN_OTHER}`]: null }),
      create: () => write("editor", { [`publicStatements/${NEW_TOKEN}`]: statement(S2, Y_OTHER, M_OTHER) }),
      "move ours away": () => write("editor", { [`publicStatements/${TOKEN}/societyId`]: S2 }),
    });
  });

  it("a token has 20+ characters and the link names its society, year and member", async () => {
    const noMember = statement(S1, Y_OPEN, M1);
    delete noMember.memberId;
    await allFail({
      "short token": () => write("editor", { "publicStatements/short-new-token": statement(S1, Y_OPEN, M1) }),
      "no member": () => write("editor", { [`publicStatements/${NEW_TOKEN}`]: noMember }),
    });
  });
});

// ---- deleted societies ---------------------------------------------------------

describe("a deleted society", () => {
  it("its id can't be claimed again: its years, members, entries and log are still stored", async () => {
    const updates = { [`societies/${S1}`]: null };
    for (const who of ["editor", "viewer", "unverified", "oddRole"]) {
      updates[`userInvites/${keyOf(who)}/${S1}`] = null;
    }
    await assertSucceeds(save("owner", S1, updates, { action: "delete", entity: "society" }));
    // Society ids show in page addresses and in every statement link.
    await allFail({
      claim: () =>
        save("stranger", S1, { [`societies/${S1}`]: { name: "Mine", userId: USERS.stranger.uid, createdAt: 5 } }, {
          action: "create",
          entity: "society",
        }),
      "claim without a log line": () =>
        write("stranger", { [`societies/${S1}`]: { name: "Mine", userId: USERS.stranger.uid, createdAt: 5 } }),
      "the admin claims it": () =>
        save("admin", S1, { [`societies/${S1}`]: { name: "Mine", userId: USERS.admin.uid, createdAt: 5 } }, {
          action: "create",
          entity: "society",
        }),
    });
    await allFail({
      years: () => readWhere("stranger", "financialYears", "societyId", S1),
      members: () => readWhere("stranger", "members", "societyId", S1),
      log: () => read("stranger", `auditLog/${S1}`),
    });
  });
});

// ---- member portal ---------------------------------------------------------------

describe("member portal (memberPortal)", () => {
  /** One year's copy, where the app puts it. */
  const copy = (key, societyId, memberId, yearId, value = statement(societyId, yearId, memberId)) => ({
    [`memberPortal/${key}/${societyId}/${memberId}/${yearId}`]: value,
  });
  /** Publishing as the app does: the copy and the society's note. */
  const publish = (yearId) => ({
    ...copy(ASHA, S1, M1, yearId, { ...statement(S1, yearId, M1), dueNow: 0 }),
    [`societies/${S1}/portal/${M1}/email`]: "asha.k@example.com",
    [`societies/${S1}/portal/${M1}/years/${yearId}`]: { at: 2, byEmail: USERS.editor.email, fp: "abc", closingDue: 1500 },
  });

  it("a member reads their own statements once their e-mail is verified", async () => {
    const snap = await assertSucceeds(read("member", `memberPortal/${ASHA}`));
    assert.deepEqual(keys(snap), [S1]);
    assert.equal(snap.val()[S1][M1][Y_OPEN].memberName, "Asha");
    await assertSucceeds(read("member", `memberPortal/${ASHA}/${S1}/${M1}`));
  });

  it("nobody else reads them, the committee included", async () => {
    await allFail({
      "same address, not verified": () => read("memberImpostor", `memberPortal/${ASHA}`),
      owner: () => read("owner", `memberPortal/${ASHA}`),
      editor: () => read("editor", `memberPortal/${ASHA}`),
      stranger: () => read("stranger", `memberPortal/${ASHA}`),
      "signed out": () => read("anon", `memberPortal/${ASHA}`),
      "someone else's": () => read("member", `memberPortal/${RAVI}`),
      "the whole list": () => read("member", "memberPortal"),
    });
  });

  it("the society's editors and owner publish, also for a locked year", async () => {
    for (const who of ["editor", "owner"]) {
      await assertSucceeds(save(who, S1, publish(Y_OPEN), { action: "publish", entity: "portal" }));
      // A copy changes none of the books' figures.
      await assertSucceeds(save(who, S1, publish(Y_LOCKED), { action: "publish", entity: "portal" }));
    }
    assert.deepEqual(keys(await read("member", `memberPortal/${ASHA}/${S1}/${M1}`)), [Y_LOCKED, Y_OPEN]);
  });

  it("viewers, people not verified, strangers, the member and signed-out visitors don't publish", async () => {
    const one = copy(ASHA, S1, M1, Y_OPEN);
    const note = { [`societies/${S1}/portal/${M1}/invited`]: { at: 1, via: "sms" } };
    await allFail({
      viewer: () => write("viewer", one),
      "invited, not verified": () => write("unverified", one),
      "editor's address, not verified": () => write("impostor", one),
      stranger: () => write("stranger", one),
      "the member": () => write("member", one),
      "signed out": () => write("anon", one),
      "viewer takes it down": () => write("viewer", { [`memberPortal/${ASHA}/${S1}`]: null }),
      "the member takes it down": () => write("member", { [`memberPortal/${ASHA}/${S1}`]: null }),
      "viewer's note": () => write("viewer", note),
      "stranger's note": () => write("stranger", note),
    });
  });

  it("only under the e-mail saved for that member, for the society's own members and years", async () => {
    await env.withSecurityRulesDisabled((context) =>
      set(ref(context.database(), "members/member-2"), { name: "No Mail", societyId: S1, userId: USERS.owner.uid }),
    );
    await allFail({
      "another e-mail": () => write("editor", copy(keyOf("stranger"), S1, M1, Y_OPEN)),
      "a member without an e-mail": () => write("editor", copy(ASHA, S1, "member-2", Y_OPEN)),
      "no such member": () => write("editor", copy(ASHA, S1, "member-none", Y_OPEN)),
      "a member of another society": () => write("editor", copy(RAVI, S1, M_OTHER, Y_OPEN)),
      "a year of another society": () => write("editor", copy(ASHA, S1, M1, Y_OTHER)),
      "names another member": () => write("editor", copy(ASHA, S1, M1, Y_OPEN, statement(S1, Y_OPEN, M_OTHER))),
      "names another year": () => write("editor", copy(ASHA, S1, M1, Y_OPEN, statement(S1, Y_LOCKED, M1))),
      "names another society": () => write("editor", copy(ASHA, S1, M1, Y_OPEN, statement(S2, Y_OPEN, M1))),
      "not a statement": () => write("editor", { [`memberPortal/${ASHA}/${S1}/${M1}`]: "hello" }),
      "into another society's place": () => write("editor", copy(RAVI, S2, M_OTHER, Y_OTHER)),
      "another society's down": () => write("editor", { [`memberPortal/${RAVI}/${S2}`]: null }),
    });
  });

  it("a changed e-mail: the old address's copies come down in the same save, new ones go to the new address", async () => {
    const NEW = emailKey("asha.new@example.com");
    await assertSucceeds(
      save(
        "editor",
        S1,
        {
          [`members/${M1}`]: { name: "Asha", flatNumber: "A-101", societyId: S1, userId: USERS.owner.uid, email: "asha.new@example.com" },
          [`memberPortal/${ASHA}/${S1}/${M1}`]: null,
          [`societies/${S1}/portal/${M1}/years`]: null,
          [`societies/${S1}/portal/${M1}/email`]: null,
        },
        { entity: "member" },
      ),
    );
    assert.equal((await read("member", `memberPortal/${ASHA}`)).val(), null);
    await assertFails(write("editor", copy(ASHA, S1, M1, Y_OPEN)));
    await assertSucceeds(save("editor", S1, copy(NEW, S1, M1, Y_OPEN), { action: "publish", entity: "portal" }));
  });

  it("deleting the member, the year or the society takes the copies down with it", async () => {
    await assertSucceeds(
      save(
        "owner",
        S1,
        {
          [`financialYears/${Y_OPEN}`]: null,
          [`publicStatements/${TOKEN}`]: null,
          [`memberPortal/${ASHA}/${S1}/${M1}/${Y_OPEN}`]: null,
          [`societies/${S1}/portal/${M1}/years/${Y_OPEN}`]: null,
        },
        { action: "delete", entity: "year" },
      ),
    );
    await assertSucceeds(save("editor", S1, publish(Y_LOCKED), { action: "publish", entity: "portal" }));
    await assertSucceeds(
      save(
        "editor",
        S1,
        {
          [`members/${M1}`]: null,
          [`memberPortal/${ASHA}/${S1}/${M1}`]: null,
          [`societies/${S1}/portal/${M1}`]: null,
        },
        { action: "delete", entity: "member" },
      ),
    );
    assert.equal((await read("member", `memberPortal/${ASHA}`)).val(), null);
  });

  it("deleting the society takes every copy it published down", async () => {
    const updates = { [`societies/${S1}`]: null, [`memberPortal/${ASHA}/${S1}`]: null };
    for (const who of ["editor", "viewer", "unverified", "oddRole"]) updates[`userInvites/${keyOf(who)}/${S1}`] = null;
    await assertSucceeds(save("owner", S1, updates, { action: "delete", entity: "society" }));
    assert.equal((await read("member", `memberPortal/${ASHA}`)).val(), null);
  });

  it("the society's note: editors and the owner keep it, people in the society read it", async () => {
    for (const who of ["editor", "owner"]) {
      await assertSucceeds(
        save(who, S1, { [`societies/${S1}/portal/${M1}/invited`]: { at: 1, via: "whatsapp", byEmail: null, total: 0 } }, {
          action: "send",
          entity: "portal",
        }),
      );
    }
    for (const who of ["owner", "editor", "viewer"]) {
      assert.deepEqual(keys(await assertSucceeds(read(who, `societies/${S1}/portal`))), [M1], who);
    }
    await allFail({
      stranger: () => read("stranger", `societies/${S1}/portal`),
      "the member": () => read("member", `societies/${S1}/portal`),
    });
  });
});

// ---- admins and posts ------------------------------------------------------------

describe("the super admin", () => {
  it("is the one account named in the rules: nothing in the database makes another", async () => {
    // An old-style admins entry (or anything else written there) gives nothing.
    await env.withSecurityRulesDisabled((context) =>
      set(ref(context.database(), "admins"), { [USERS.stranger.uid]: true, [USERS.owner.uid]: true }),
    );
    const add = (who) => () =>
      save(who, "soc-new", { "societies/soc-new": { name: "Mine", userId: USERS[who].uid, createdAt: 5 } }, {
        action: "create",
        entity: "society",
      });
    await allFail({
      "listed under admins": add("stranger"),
      "a society's owner listed under admins": add("owner"),
      "make yourself admin": () => write("member", { [`admins/${USERS.member.uid}`]: true }),
      "the super admin writes admins": () => write("admin", { [`admins/${USERS.editor.uid}`]: true }),
      "read admins": () => read("stranger", `admins/${USERS.stranger.uid}`),
    });
    await assertSucceeds(add("admin")());
  });
});

describe("posts (members/{id}/post)", () => {
  const owner = USERS.owner.uid;
  const asha = (extra = {}) => ({
    name: "Asha",
    flatNumber: "A-101",
    societyId: S1,
    userId: owner,
    email: ASHA_EMAIL,
    ...extra,
  });
  /** The admin makes Asha treasurer: the post and the access it gives, in one save. */
  const makeTreasurer = () =>
    save(
      "owner",
      S1,
      {
        [`members/${M1}/post`]: "treasurer",
        [`societies/${S1}/invites/${ASHA}`]: {
          email: "asha.k@example.com",
          role: "editor",
          post: "treasurer",
          memberId: M1,
          invitedAt: 1,
          invitedBy: owner,
        },
        [`userInvites/${ASHA}/${S1}`]: { role: "editor", societyName: "Shanti CHS", invitedAt: 1 },
      },
      { action: "share", entity: "access" },
    );

  it("the admin gives a post with its access; the new treasurer then keeps the books", async () => {
    await assertSucceeds(makeTreasurer());
    await assertSucceeds(read("member", `societies/${S1}`));
    await assertSucceeds(save("member", S1, { [`societies/${S1}/vendors/v2`]: { name: "Plumber" } }, { entity: "vendor" }));
    assert.deepEqual(keys(await assertSucceeds(read("member", `userInvites/${ASHA}`))), [S1]);
  });

  it("the admin deletes an office bearer: the member, their copies and their post's access go in one save", async () => {
    await assertSucceeds(makeTreasurer());
    await assertSucceeds(
      save(
        "owner",
        S1,
        {
          [`members/${M1}`]: null,
          [`publicStatements/${TOKEN}`]: null,
          [`financialYears/${Y_OPEN}/statementLinks/${M1}`]: null,
          [`memberPortal/${ASHA}/${S1}/${M1}`]: null,
          [`societies/${S1}/portal/${M1}`]: null,
          [`societies/${S1}/invites/${ASHA}`]: null,
          [`userInvites/${ASHA}/${S1}`]: null,
        },
        { action: "delete", entity: "member" },
      ),
    );
    assert.equal((await assertSucceeds(read("owner", `societies/${S1}/invites/${ASHA}`))).val(), null);
  });

  it("editors keep a post as it is: they don't give, change or take one away", async () => {
    await assertSucceeds(makeTreasurer());
    await assertSucceeds(
      save("editor", S1, { [`members/${M1}`]: asha({ post: "treasurer", contactNumber: "98765 43210" }) }, { entity: "member" }),
    );
    await allFail({
      change: () => write("editor", { [`members/${M1}/post`]: "chairman" }),
      "change with the whole record": () => write("editor", { [`members/${M1}`]: asha({ post: "chairman" }) }),
      "take away": () => write("editor", { [`members/${M1}/post`]: null }),
      "take away with the whole record": () => write("editor", { [`members/${M1}`]: asha() }),
      "give one to a new member": () =>
        write("editor", { "members/m-new": { name: "New", societyId: S1, userId: owner, post: "secretary" } }),
      "give themselves access": () =>
        write("editor", {
          [`societies/${S1}/invites/${ASHA}`]: { email: "asha.k@example.com", role: "editor", post: "treasurer" },
        }),
    });
    // Deleting the member takes the post with it (editors delete members).
    await assertSucceeds(write("editor", { [`members/${M1}`]: null }));
  });

  it("the admin changes and takes away posts; a post must be one the app knows", async () => {
    await assertSucceeds(makeTreasurer());
    await assertSucceeds(save("owner", S1, { [`members/${M1}/post`]: "committee" }, { entity: "member" }));
    await assertSucceeds(save("owner", S1, { [`members/${M1}`]: asha() }, { entity: "member" }));
    await allFail({
      "unknown post": () => write("owner", { [`members/${M1}/post`]: "president" }),
      "not text": () => write("owner", { [`members/${M1}/post`]: 1 }),
      "access for an unknown post": () =>
        write("owner", {
          [`societies/${S1}/invites/${ASHA}`]: { email: "asha.k@example.com", role: "viewer", post: "president" },
        }),
    });
  });
});
