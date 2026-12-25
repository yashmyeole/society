/**
 * Checks and tidies what saveChanges() sends in one multi-path update, so a
 * save can't be refused by the database for something other than its rules:
 *
 * - undefined (and NaN or Infinity) values, which it refuses, become null;
 * - a path with a missing id ("members/undefined") or a name with a
 *   character it doesn't allow (. # $ / [ ]) stops the save with a message
 *   that says which, before anything is written;
 * - two paths where one is inside the other, which it refuses in one
 *   update, are merged into one change (the inner one applied last).
 *
 * No Firebase import here, so the unit tests can load it.
 */

/** Thrown for changes that can't be saved as they are; the message is for the user. */
export class SaveDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SaveDataError";
  }
}

const BAD_CHARS = /[.#$/[\]\u0000-\u001F\u007F]/;
// Keys with a meaning of their own: serverTimestamp() is {".sv": "timestamp"}.
const SPECIAL_KEYS = new Set([".sv", ".priority", ".value"]);
const MISSING_ID = new Set(["undefined", "null", "NaN", "[object Object]"]);

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** JSON-safe copy: no undefined, and NaN or Infinity become null. */
export function cleanValue(value: unknown): unknown {
  if (value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (value === null || typeof value !== "object") return value;
  return JSON.parse(JSON.stringify(value));
}

function checkKeys(value: unknown, path: string): void {
  if (Array.isArray(value)) {
    value.forEach((v, i) => checkKeys(v, `${path}/${i}`));
    return;
  }
  if (!isObject(value)) return;
  Object.entries(value).forEach(([key, v]) => {
    if (SPECIAL_KEYS.has(key)) return;
    if (!key || BAD_CHARS.test(key)) {
      throw new SaveDataError(
        `Couldn't save: "${key}" can't be used as a name in the database (it has one of . # $ / [ ]). Please change it and try again.`,
      );
    }
    checkKeys(v, `${path}/${key}`);
  });
}

function checkPath(path: string): string[] {
  const parts = path.split("/").filter((p) => p !== "");
  if (!parts.length) throw new SaveDataError("Couldn't save: the change has no place to go.");
  parts.forEach((part) => {
    if (MISSING_ID.has(part)) {
      throw new SaveDataError("Couldn't save: a record's id is missing. Please reload the page and try again.");
    }
    if (BAD_CHARS.test(part)) {
      throw new SaveDataError(
        `Couldn't save: "${part}" can't be used as a name in the database (it has one of . # $ / [ ]).`,
      );
    }
  });
  return parts;
}

/** `base` with `value` put at `keys` (null removes it); empty objects go. */
function putAt(base: unknown, keys: string[], value: unknown): unknown {
  const root: Record<string, unknown> = isObject(base) ? { ...base } : {};
  const [key, ...rest] = keys;
  const next = rest.length ? putAt(root[key], rest, value) : value;
  if (next === null || (isObject(next) && Object.keys(next).length === 0)) delete root[key];
  else root[key] = next;
  return Object.keys(root).length ? root : null;
}

/**
 * What was changed in a record, each field under its own path: the fields
 * left alone aren't sent, so what someone else saved in them since the page
 * was opened stays.
 */
export function changedPaths(path: string, before: object | null | undefined, after: object): Record<string, unknown> {
  const [was, now] = [(before || {}) as Record<string, unknown>, after as Record<string, unknown>];
  const text = (value: unknown) => JSON.stringify(cleanValue(value));
  return Object.fromEntries(
    [...new Set([...Object.keys(was), ...Object.keys(now)])]
      .filter((key) => text(was[key]) !== text(now[key]))
      .map((key) => [`${path}/${key}`, cleanValue(now[key])]),
  );
}

/** The checked, merged updates to send to the database (see the top of the file). */
export function prepareUpdates(updates: Record<string, unknown>): Record<string, unknown> {
  const entries = Object.entries(updates).map(([path, value]) => {
    const parts = checkPath(path);
    const clean = cleanValue(value);
    checkKeys(clean, parts.join("/"));
    return { parts, value: clean };
  });
  // Outer paths first, so an inner one lands inside what the outer one wrote.
  entries.sort((a, b) => a.parts.length - b.parts.length);
  const out = new Map<string, unknown>();
  entries.forEach(({ parts, value }) => {
    for (let depth = parts.length - 1; depth > 0; depth--) {
      const outer = parts.slice(0, depth).join("/");
      if (out.has(outer)) {
        out.set(outer, putAt(out.get(outer), parts.slice(depth), value));
        return;
      }
    }
    out.set(parts.join("/"), value);
  });
  return Object.fromEntries(out);
}

// Look-alike characters for names the database doesn't allow as keys.
const LOOK_ALIKE: Record<string, string> = {
  ".": "\u2024",
  "#": "\uFF03",
  $: "\uFF04",
  "/": "\u2215",
  "[": "\uFF3B",
  "]": "\uFF3D",
};

/**
 * Copy for the activity log, whose before/after may use names as keys
 * (a person's name, "R. K. Traders"): such keys are written with look-alike
 * characters, so the log line never stops a change from saving.
 */
export function logSafe(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(logSafe);
  if (!isObject(value)) return value;
  const out: Record<string, unknown> = {};
  Object.entries(value).forEach(([key, v]) => {
    const safe = SPECIAL_KEYS.has(key)
      ? key
      : key.replace(/[.#$/[\]]/g, (ch) => LOOK_ALIKE[ch]).replace(/[\u0000-\u001F\u007F]/g, " ") || "(blank)";
    out[safe] = logSafe(v);
  });
  return out;
}
