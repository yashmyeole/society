// Builds database.rules.json (Firebase Realtime Database security rules).
//
//   node scripts/database-rules.mjs
//
// Publish the result in the Firebase console (Realtime Database → Rules) or
// with `firebase deploy --only database`.
//
// Who may do what (see src/lib/access.ts):
//   owner  – societies/{id}/userId: everything, sharing, locking years
//   editor – invited, verified email: books and society settings, not sharing or locking
//   viewer – invited, verified email: reads only
// A locked year's books can't change, except the date a cheque reached the
// bank (bank reconciliation of the next year marks last year's cheques).
// The activity log is append-only. Statement links are readable by anyone
// who has the link, and only them. The member portal: a member's statements
// are readable by whoever signs in with the e-mail saved for that member,
// once it is verified, and the society copies them only to that e-mail.

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const emailKey = "auth.token.email.toLowerCase().replace('.', ',')";
const verified = "auth.token.email_verified === true";

const society = (id) => `root.child('societies').child(${id})`;
const isOwner = (id) => `${society(id)}.child('userId').val() === auth.uid`;
const inviteRole = (id) => `${society(id)}.child('invites').child(${emailKey}).child('role').val()`;
const canRead = (id) =>
  `(${isOwner(id)} || (${verified} && (${inviteRole(id)} === 'editor' || ${inviteRole(id)} === 'viewer')))`;
const canWrite = (id) => `(${isOwner(id)} || (${verified} && ${inviteRole(id)} === 'editor'))`;
const ownerOf = (id) => `${society(id)}.child('userId').val()`;

const year = (id) => `root.child('financialYears').child(${id})`;
const yearSociety = (id) => `${year(id)}.child('societyId').val()`;
const yearLocked = (id) => `${year(id)}.child('lock').exists()`;

const signedIn = (expr) => `auth != null && ${expr}`;

const member = (id) => `root.child('members').child(${id})`;

// Entries: the society comes from the entry's year.
const entrySociety = (snap) => yearSociety(`${snap}.child('yearId').val()`);
const entryLocked = (snap) => yearLocked(`${snap}.child('yearId').val()`);

const rules = {
  rules: {
    ".read": false,
    ".write": false,

    societies: {
      ".indexOn": ["userId"],
      // Home page: the societies you own.
      ".read": signedIn("query.orderByChild === 'userId' && query.equalTo === auth.uid"),
      $societyId: {
        ".read": signedIn(canRead("$societyId")),
        // Owner creates, changes and deletes; the owner can't be changed.
        // A deleted society's id isn't handed out again: its years, members
        // and entries stay in the database, and whoever owns the id can read
        // them. Its activity log (append-only) shows the id was used.
        ".write": signedIn(
          "(data.exists() ? data.child('userId').val() === auth.uid && (!newData.exists() || newData.child('userId').val() === auth.uid) : newData.child('userId').val() === auth.uid && !root.child('auditLog').child($societyId).exists())",
        ),
        // Society-wide settings editors keep.
        accounts: { ".write": signedIn(canWrite("$societyId")) },
        fds: { ".write": signedIn(canWrite("$societyId")) },
        vendors: { ".write": signedIn(canWrite("$societyId")) },
        // What it published to the member portal, and invitations sent.
        portal: { ".write": signedIn(canWrite("$societyId")) },
        invites: {
          $emailKey: {
            ".validate":
              "newData.child('email').isString() && newData.child('email').val().toLowerCase().replace('.', ',') === $emailKey && (newData.child('role').val() === 'editor' || newData.child('role').val() === 'viewer')",
          },
        },
      },
    },

    financialYears: {
      ".indexOn": ["userId", "societyId"],
      ".read": signedIn(`query.orderByChild === 'societyId' && query.equalTo != null && ${canRead("query.equalTo")}`),
      $yearId: {
        ".read": signedIn(canRead("data.child('societyId').val()")),
        // Only the owner adds a year, and deletes one that isn't locked.
        ".write": signedIn(
          `((!data.exists() && newData.exists() && newData.child('userId').val() === auth.uid && ${isOwner("newData.child('societyId').val()")}) || (data.exists() && !newData.exists() && !data.child('lock').exists() && ${isOwner("data.child('societyId').val()")}))`,
        ),
        lock: { ".write": signedIn(isOwner(yearSociety("$yearId"))) },
        chartSnapshot: { ".write": signedIn(isOwner(yearSociety("$yearId"))) },
        // Sharing a member's statement changes no figures.
        statementLinks: { ".write": signedIn(canWrite(yearSociety("$yearId"))) },
        societyId: { ".validate": "!data.exists() || newData.val() === data.val()" },
        userId: { ".validate": "!data.exists() || newData.val() === data.val()" },
        $field: {
          ".write": signedIn(`!${yearLocked("$yearId")} && ${canWrite(yearSociety("$yearId"))}`),
        },
      },
    },

    members: {
      ".indexOn": ["userId", "societyId"],
      ".read": signedIn(`query.orderByChild === 'societyId' && query.equalTo != null && ${canRead("query.equalTo")}`),
      $memberId: {
        ".read": signedIn(canRead("data.child('societyId').val()")),
        ".write": signedIn(
          `(!data.exists() || ${canWrite("data.child('societyId').val()")}) && (!newData.exists() || (${canWrite("newData.child('societyId').val()")} && newData.child('userId').val() === ${ownerOf("newData.child('societyId').val()")}))`,
        ),
      },
    },

    transactions: {
      ".indexOn": ["userId", "societyId", "yearId"],
      ".read": signedIn(
        `query.orderByChild === 'yearId' && query.equalTo != null && ${canRead(yearSociety("query.equalTo"))}`,
      ),
      $entryId: {
        ".read": signedIn(canRead(entrySociety("data"))),
        ".write": signedIn(
          `(!data.exists() || (${canWrite(entrySociety("data"))} && !${entryLocked("data")})) && (!newData.exists() || (${canWrite(entrySociety("newData"))} && !${entryLocked("newData")} && newData.child('userId').val() === ${ownerOf(entrySociety("newData"))}))`,
        ),
        // Bank reconciliation, also for a locked year.
        clearedOn: {
          ".write": signedIn(`data.parent().exists() && ${canWrite(entrySociety("data.parent()"))}`),
          ".validate": "newData.isNumber()",
        },
      },
    },

    // Older opening balances of non-member ledgers.
    personOpeningBalances: {
      $societyId: {
        ".read": signedIn(canRead("$societyId")),
        $yearId: {
          ".write": signedIn(`${canWrite("$societyId")} && !${yearLocked("$yearId")}`),
        },
      },
    },

    auditLog: {
      $societyId: {
        ".read": signedIn(canRead("$societyId")),
        $entryId: {
          // Append-only. A new society's first line is written with it.
          ".write": signedIn(
            `!data.exists() && newData.exists() && (${canWrite("$societyId")} || newData.parent().parent().parent().child('societies').child($societyId).child('userId').val() === auth.uid)`,
          ),
          ".validate": "newData.child('uid').val() === auth.uid && newData.child('at').val() === now",
        },
      },
    },

    // Societies shared with an email (read by that person, written by owners).
    userInvites: {
      $emailKey: {
        ".read": signedIn(`${verified} && ${emailKey} === $emailKey`),
        $societyId: {
          ".write": signedIn(isOwner("$societyId")),
        },
      },
    },

    // Members' statements shared by link: readable with the link only.
    publicStatements: {
      $token: {
        ".read": "$token.length >= 20",
        ".write": signedIn(
          `(!data.exists() || ${canWrite("data.child('societyId').val()")}) && (!newData.exists() || ${canWrite("newData.child('societyId').val()")})`,
        ),
        ".validate": "$token.length >= 20 && newData.hasChildren(['societyId', 'yearId', 'memberId'])",
      },
    },

    // The member portal: members' statements under the e-mail the society
    // saved for them (src/lib/memberPortal.ts). Read by whoever signs in with
    // that e-mail once it is verified; written by the society's editors and
    // owner, for its own members and years, only under the member's saved
    // e-mail. Taking copies down needs no more than being able to write.
    memberPortal: {
      $emailKey: {
        ".read": signedIn(`${verified} && ${emailKey} === $emailKey`),
        $societyId: {
          ".write": signedIn(canWrite("$societyId")),
          ".validate": "newData.hasChildren()",
          $memberId: {
            ".validate": "newData.hasChildren()",
            $yearId: {
              ".validate": [
                "newData.hasChildren(['v', 'societyId', 'yearId', 'memberId'])",
                "newData.child('societyId').val() === $societyId",
                "newData.child('yearId').val() === $yearId",
                "newData.child('memberId').val() === $memberId",
                `${yearSociety("$yearId")} === $societyId`,
                `${member("$memberId")}.child('societyId').val() === $societyId`,
                `${member("$memberId")}.child('email').val().toLowerCase().replace('.', ',') === $emailKey`,
              ].join(" && "),
            },
          },
        },
      },
    },
  },
};

const out = fileURLToPath(new URL("../database.rules.json", import.meta.url));
writeFileSync(out, `${JSON.stringify(rules, null, 2)}\n`);
console.log(`Wrote ${out}`);
