// What saveChanges() checks before it writes (src/lib/updatePaths.ts), and
// a scan of the app's code for the database calls that broke on the live
// database: a lookup on a child outside readWhere() (it needs an index the
// live rules may not have), or a write that skips saveChanges().
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { changedPaths, logSafe, prepareUpdates, SaveDataError } from "../../src/lib/updatePaths.ts";

describe("changedPaths", () => {
  it("sends the fields that were changed, and none of the others", () => {
    const before = { amount: 500, reason: "June", bankId: null, clearedOn: undefined, list: [{ no: "1", text: "x" }], gone: "y" };
    const after = { amount: 550, reason: "June", list: [{ no: "1", text: "x" }], extra: "" };
    assert.deepEqual(changedPaths("transactions/t1", before, after), { "transactions/t1/amount": 550, "transactions/t1/gone": null, "transactions/t1/extra": "" });
    assert.deepEqual(changedPaths("a", before, { ...before }), {});
    assert.deepEqual(changedPaths("a", null, { x: 1, y: undefined }), { "a/x": 1 });
  });
});

describe("prepareUpdates", () => {
  it("passes ordinary changes through", () => {
    const updates = { "members/M1": { name: "Asha K.", flatNumber: "101", wing: "" }, "transactions/T1": null };
    assert.deepEqual(prepareUpdates(updates), updates);
  });

  it("turns undefined, NaN and Infinity into null and drops undefined fields", () => {
    assert.deepEqual(
      prepareUpdates({ "a/x": undefined, "a/y": NaN, "a/z": Infinity, "b/r": { n: 1, gone: undefined, bad: NaN } }),
      { "a/x": null, "a/y": null, "a/z": null, "b/r": { n: 1, bad: null } },
    );
  });

  it("stops a change with a missing id, naming no key", () => {
    for (const p of ["members/undefined", "financialYears/null/lock", "transactions/NaN"]) {
      assert.throws(() => prepareUpdates({ [p]: 1 }), (e) => e instanceof SaveDataError && /id is missing/.test(e.message));
    }
  });

  it("stops a change whose names the database refuses, saying which", () => {
    assert.throws(
      () => prepareUpdates({ "financialYears/Y1/heads": { "R. K. Traders": 5 } }),
      (e) => e instanceof SaveDataError && e.message.includes('"R. K. Traders"'),
    );
    assert.throws(() => prepareUpdates({ "members/M1/a#b": 1 }), SaveDataError);
    assert.throws(() => prepareUpdates({ "x/y": { "": 1 } }), SaveDataError);
  });

  it("keeps serverTimestamp() values", () => {
    const at = { ".sv": "timestamp" };
    assert.deepEqual(prepareUpdates({ "a/at": at }), { "a/at": at });
  });

  it("merges a path inside another, which the database refuses in one update", () => {
    assert.deepEqual(prepareUpdates({ "members/M1": { name: "A", post: "treasurer" }, "members/M1/post": null }), {
      "members/M1": { name: "A" },
    });
    // Deleting something and something inside it: just the delete.
    assert.deepEqual(prepareUpdates({ "financialYears/Y1": null, "financialYears/Y1/statementLinks/M1": null }), {
      "financialYears/Y1": null,
    });
    // Three levels, given inner-first.
    assert.deepEqual(prepareUpdates({ "s/S1/portal/M1/years/Y1": { at: 2 }, "s/S1/portal/M1": { email: "e" }, "s/S1": { name: "N" } }), {
      "s/S1": { name: "N", portal: { M1: { email: "e", years: { Y1: { at: 2 } } } } },
    });
    // Leading and trailing slashes don't make a second path.
    assert.deepEqual(prepareUpdates({ "/a/b/": 1, "a/c": 2 }), { "a/b": 1, "a/c": 2 });
  });
});

describe("logSafe (the activity log's before and after)", () => {
  it("writes names the database refuses with look-alike characters", () => {
    const out = logSafe({ "R. K. Traders": 500, nested: [{ "a/b": 1 }], ok: "x.y" });
    const keys = Object.keys(out);
    assert.equal(keys.length, 3);
    assert.ok(keys.every((k) => !/[.#$/[\]]/.test(k)));
    assert.equal(out["R\u2024 K\u2024 Traders"], 500);
    assert.equal(out.ok, "x.y");
    // What the log gets can be saved.
    assert.doesNotThrow(() => prepareUpdates({ "auditLog/S1/k": { after: out } }));
  });
});

// ---- The app's database calls --------------------------------------------

const SRC = fileURLToPath(new URL("../../src/", import.meta.url));
const files = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
const sources = files(SRC).map((file) => ({ file: path.relative(SRC, file), text: readFileSync(file, "utf8") }));
const imported = (text) =>
  [...text.matchAll(/import\s*\{([^}]*)\}\s*from\s*"firebase\/database"/g)].flatMap((m) =>
    m[1].split(",").map((s) => s.trim().split(/\s+as\s+/)[0]).filter(Boolean),
  );

describe("the app's database calls", () => {
  it("look records up by a child only through readWhere (src/lib/access.ts)", () => {
    // These need an index in the published rules; orderByKey and limitToLast don't.
    const needIndex = ["orderByChild", "orderByValue", "equalTo", "startAt", "startAfter", "endAt", "endBefore", "limitToFirst"];
    const offenders = sources
      .filter(({ file }) => file !== path.join("lib", "access.ts"))
      .filter(({ text }) => imported(text).some((name) => needIndex.includes(name)))
      .map(({ file }) => file);
    assert.deepEqual(offenders, []);
  });

  it("write only through saveChanges (src/lib/audit.ts)", () => {
    const writes = ["update", "set", "remove", "push", "runTransaction", "setWithPriority", "setPriority", "onDisconnect"];
    const offenders = sources
      .filter(({ file }) => file !== path.join("lib", "audit.ts"))
      .filter(({ text }) => imported(text).some((name) => writes.includes(name)))
      .map(({ file }) => file);
    assert.deepEqual(offenders, []);
  });

  it("never send all the charges, the budget or last year's figures: what someone else saved since the page was opened would go", () => {
    for (const list of ["demands", "budget", "lastYearFigures"]) {
      const writers = sources.filter(({ text }) => text.includes(`const path = \`financialYears/\${yearId}/${list}\`;`));
      assert.equal(writers.length, 1, list);
      assert.doesNotMatch(writers[0].text, /\[path\]: (?!null\b)/, writers[0].file);
    }
  });

  it("save a record whole when it was deleted on another computer: the changed fields alone would be a piece of it", () => {
    for (const file of ["app/society/[id]/year/[yearId]/vendors/page.tsx", "app/society/[id]/year/[yearId]/funds/page.tsx", "components/InterestSettingsCard.tsx"]) {
      const { text } = sources.find((s) => s.file === path.normalize(file));
      assert.match(text, /\(await isStored\(path\)\) \? changedPaths\(/, file);
    }
  });

  it("every lookup has its index and a read rule in database.rules.json", () => {
    const rules = JSON.parse(readFileSync(new URL("../../database.rules.json", import.meta.url), "utf8")).rules;
    const pairs = new Set();
    for (const { text } of sources) {
      for (const m of text.matchAll(/readWhere\(\s*"([^"]+)",\s*"([^"]+)"/g)) pairs.add(`${m[1]} ${m[2]}`);
      for (const m of text.matchAll(/loadSocietyRecords(?:<[^>]*(?:<[^>]*>[^>]*)*>)?\(\s*"([^"]+)"/g)) pairs.add(`${m[1]} societyId`);
    }
    assert.ok(pairs.size >= 4, `found ${[...pairs]}`);
    for (const pair of pairs) {
      const [list, child] = pair.split(" ");
      const node = rules[list];
      assert.ok(node, `no rules for ${list}`);
      assert.ok([].concat(node[".indexOn"] || []).includes(child), `${list} has no index on ${child}`);
      assert.ok(String(node[".read"]).includes(`query.orderByChild === '${child}'`), `${list} has no read rule for a lookup by ${child}`);
    }
  });
});
