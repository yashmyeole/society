// The app's own lookups (src/lib) on a database like the live one before
// database.rules.json is published: anyone signed in may read and write,
// nobody else may, and no list has an index. There a query on a child
// ("financialYears where societyId = …") is refused with "Index not
// defined", the error that stopped members from being deleted (December
// 2026). Every lookup must still work: readWhere() then reads the list and
// filters it itself.
//
// Run with the rules tests (npm run test:rules), on the local emulator only.

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { assertFails, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { deleteApp, setLogLevel } from "firebase/app";
import { connectDatabaseEmulator, equalTo, get, orderByChild, query, ref, set } from "firebase/database";

setLogLevel("error");

// The namespace src/lib/firebase.ts uses here (scripts/test-rules.mjs sets
// its NEXT_PUBLIC_FIREBASE_* variables).
const PROJECT_ID = "demo-housing-live";
const LIVE_RULES = { rules: { ".read": "auth != null", ".write": "auth != null" } };

const OWNER = "owner-uid";
const OTHER = "other-owner-uid";
const TOKEN = "tok_abcdefghijklmnopqrstuvwx";
const EMAIL = "Asha.K@example.com";

let env;
let lib;

before(async () => {
  const [host, port] = process.env.FIREBASE_DATABASE_EMULATOR_HOST.split(":");
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    database: { host, port: Number(port), rules: JSON.stringify(LIVE_RULES) },
  });
  const { emailKey } = await import("../../src/lib/emailKey.ts");
  await env.withSecurityRulesDisabled((ctx) =>
    set(ref(ctx.database(), "/"), {
      societies: {
        S1: {
          name: "Green Park (test)",
          userId: OWNER,
          portal: { M1: { email: EMAIL, years: { Y1: { at: 1 } } } },
        },
        S2: { name: "Another society", userId: OTHER },
      },
      financialYears: {
        Y0: { societyId: "S1", userId: OWNER, year: "2024-2025" },
        Y1: { societyId: "S1", userId: OWNER, year: "2025-2026", statementLinks: { M1: { token: TOKEN } } },
        YX: { societyId: "S2", userId: OTHER, year: "2025-2026" },
      },
      members: {
        M1: { societyId: "S1", userId: OWNER, name: "Asha K.", flatNumber: "101" },
        M2: { societyId: "S1", userId: OWNER, name: "Ravi M.", flatNumber: "102" },
        MX: { societyId: "S2", userId: OTHER, name: "Someone else", flatNumber: "1" },
      },
      transactions: {
        T0: { yearId: "Y0", userId: OWNER, amount: 50 },
        T1: { yearId: "Y1", userId: OWNER, amount: 100 },
        TX: { yearId: "YX", userId: OTHER, amount: 7 },
      },
      publicStatements: { [TOKEN]: { societyId: "S1", yearId: "Y1", memberId: "M1" } },
      memberPortal: { [emailKey(EMAIL)]: { S1: { M1: { Y1: { at: 1 } } } } },
    }),
  );

  // The app's database, signed in as the society's owner.
  const firebase = await import("../../src/lib/firebase.ts");
  connectDatabaseEmulator(firebase.db, host, Number(port), {
    mockUserToken: { sub: OWNER, user_id: OWNER, email: "owner@example.com", email_verified: true },
  });
  lib = {
    app: firebase.default,
    db: firebase.db,
    emailKey,
    ...(await import("../../src/lib/access.ts")),
    ...(await import("../../src/lib/publicCopies.ts")),
  };
});

after(async () => {
  // Close the app's connection too, or the test never ends.
  if (lib?.app) await deleteApp(lib.app);
  await env?.cleanup();
});

const ids = (list) => list.map((r) => r.id).sort();

describe("the live database before the new rules are published", () => {
  it("refuses a query on a child that has no index (the error members' delete showed)", async () => {
    await assert.rejects(
      get(query(ref(lib.db, "financialYears"), orderByChild("societyId"), equalTo("S1"))),
      /index not defined/i,
    );
  });

  it("readWhere still finds the records: a society's years, its owner's societies", async () => {
    assert.deepEqual(Object.keys(await lib.readWhere("financialYears", "societyId", "S1")).sort(), ["Y0", "Y1"]);
    assert.deepEqual(Object.keys(await lib.readWhere("societies", "userId", OWNER)), ["S1"]);
    assert.equal(lib.indexesMissing(), true);
  });

  it("a society's members and years, and a year's entries, load", async () => {
    assert.deepEqual(ids(await lib.loadSocietyRecords("members", "S1", OWNER)), ["M1", "M2"]);
    assert.deepEqual(ids(await lib.loadSocietyRecords("financialYears", "S1", OWNER)), ["Y0", "Y1"]);
    assert.deepEqual(ids(await lib.loadYearTransactions(["Y1", "Y0", null], OWNER)), ["T0", "T1"]);
  });

  it("deleting a member finds every copy to take down with it", async () => {
    assert.deepEqual(await lib.removePublicCopies({ kind: "member", societyId: "S1", memberId: "M1" }), {
      [`publicStatements/${TOKEN}`]: null,
      "financialYears/Y1/statementLinks/M1": null,
      [`memberPortal/${lib.emailKey(EMAIL)}/S1/M1`]: null,
      "societies/S1/portal/M1": null,
    });
  });

  it("deleting a year or the society finds theirs too", async () => {
    const year = await lib.removePublicCopies({ kind: "year", societyId: "S1", yearId: "Y1" });
    assert.equal(year[`publicStatements/${TOKEN}`], null);
    assert.ok(`memberPortal/${lib.emailKey(EMAIL)}/S1/M1/Y1` in year);
    const society = await lib.removePublicCopies({ kind: "society", societyId: "S1" });
    assert.deepEqual(society, {
      [`publicStatements/${TOKEN}`]: null,
      [`memberPortal/${lib.emailKey(EMAIL)}/S1`]: null,
    });
  });

  it("doesn't open a member's statement link for someone not signed in (publishing the rules fixes that)", async () => {
    await assertFails(get(ref(env.unauthenticatedContext().database(), `publicStatements/${TOKEN}`)));
  });
});
