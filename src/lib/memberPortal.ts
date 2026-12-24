/**
 * The member portal: members sign in with the e-mail the society saved for
 * them and see their own statements – nothing else of the society's books.
 *
 * The society publishes a copy of each member's statement (the same copy a
 * statement link holds, see publicStatement.ts) under that e-mail, and keeps
 * a note of what it published where, so it can update or remove it:
 *
 *   memberPortal/{emailKey}/{societyId}/{memberId}/{yearId}  the copy
 *   societies/{societyId}/portal/{memberId}                  the note
 *
 * Only the person signed in with that e-mail, once it is verified, can read
 * memberPortal/{emailKey} (scripts/database-rules.mjs), and the database
 * takes a copy only for the e-mail saved on that member.
 */
import { emailKey } from "@/lib/emailKey";
import type { PublicStatement, PublicStatementRow, StatementLink } from "@/lib/publicStatement";
import type { SentMark } from "@/lib/send";

/** One year as published for a member. */
export interface PortalYearMark {
  /** When it was published (ms). */
  at: number;
  byEmail: string | null;
  /** What was published (statementFingerprint), to tell when it changed. */
  fp: string;
  /** Balance at the end of the year as published (+ due, − advance). */
  closingDue: number;
}

/** societies/{societyId}/portal/{memberId} */
/** An account invitation (src/lib/invitations.ts): counts only for the e-mail it went to. */
export interface AccountInviteMark {
  at: number;
  email: string;
  byEmail?: string | null;
}

export interface PortalEntry {
  /** The e-mail the years below are published under (trimmed, lower case). */
  email?: string;
  years?: Record<string, PortalYearMark>;
  /** The last invitation sent to the member. */
  invited?: SentMark | null;
  /** When the e-mail with the link to set a password went out, and to which address. */
  accountInvite?: AccountInviteMark | null;
}

const r2 = (n: unknown) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * The e-mail a member's statements can be published under: the saved one in
 * lower case, or "" when there is none or it can't be used (spaces around it,
 * characters database keys can't hold, or letters outside plain ASCII, which
 * the database could lower-case differently).
 */
export function portalEmail(saved?: string | null): string {
  const email = saved || "";
  if (!email || email !== email.trim()) return "";
  if (!/^[\x21-\x7e]+$/.test(email)) return "";
  if (!/^[^@#$[\]/]+@[^@#$[\]/]+\.[^@#$[\]/]+$/.test(email)) return "";
  return email.toLowerCase();
}

/** memberPortal/{key} for an e-mail (the key the database rules work out). */
export const portalPath = (email: string) => `memberPortal/${emailKey(email)}`;

/** A row is upcoming on `now` when it is dated after it; rows without a date never are. */
export const isUpcomingRow = (row: PublicStatementRow, now: number) =>
  row.d !== null && row.d !== undefined && row.d > now;

/**
 * What the member owes on `now` (− advance): the opening balance with every
 * row dated up to then – bills that have fallen due since the copy was made
 * count, payments made since then aren't in it.
 */
export function dueOn(s: Pick<PublicStatement, "openingDue" | "rows">, now: number): number {
  let due = r2(s.openingDue);
  for (const row of s.rows || []) {
    if (!isUpcomingRow(row, now)) due = r2(due + r2(row.dr) - r2(row.cr));
  }
  return due;
}

/**
 * The last month that is paid (its first day) when what is owed on `now` is
 * only for months still to come. The copy says it for the day of its last
 * entry, so it holds until the month after the one it names begins.
 */
export function paidUpToOn(s: Pick<PublicStatement, "rows">, now: number): number | undefined {
  const to = (s.rows || []).filter((row) => !isUpcomingRow(row, now)).at(-1)?.to;
  if (!to) return undefined;
  const month = new Date(to);
  return now < new Date(month.getFullYear(), month.getMonth() + 1, 1).getTime() ? to : undefined;
}

/** 53-bit string hash (cyrb53). */
function hash53(text: string): number {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/**
 * Changes when anything the member sees changes, and not with the day the
 * copy is made (what is due on a day is worked out when it is opened).
 */
export function statementFingerprint(s: PublicStatement): string {
  return hash53(
    JSON.stringify([
      s.societyName,
      s.societyAddress,
      s.registrationNo,
      s.memberName,
      s.location,
      s.yearLabel,
      r2(s.openingDue),
      r2(s.closingDue),
      s.upiId,
      s.payee,
      s.paymentLines || [],
      (s.rows || []).map((row) => [row.d ?? null, row.p, row.r || "", r2(row.dr), r2(row.cr), r2(row.b), ...(row.to ? [row.to] : [])]),
    ]),
  ).toString(36);
}

export type PortalStatus =
  /** Published and nothing has changed since. */
  | "current"
  /** Published, but the statement has changed since. */
  | "changed"
  /** Not published for this year; it can be. */
  | "new"
  /** Published under an e-mail that is no longer the member's. */
  | "moved"
  /** Published, but the member now has no e-mail it can go to. */
  | "remove"
  /** Nothing published and no e-mail saved. */
  | "no-email"
  /** Nothing published and the saved e-mail can't be used. */
  | "bad-email";

/** Statuses that "Publish" acts on. */
export const NEEDS_PUBLISHING: ReadonlySet<PortalStatus> = new Set(["changed", "new", "moved", "remove"]);

export function portalStatus(input: {
  entry: PortalEntry | null | undefined;
  yearId: string;
  /** The member's saved e-mail, as saved. */
  savedEmail?: string | null;
  /** statementFingerprint of the statement as it is now. */
  fingerprint: string;
}): PortalStatus {
  const email = portalEmail(input.savedEmail);
  const publishedTo = input.entry?.email || "";
  const mark = input.entry?.years?.[input.yearId];
  if (publishedTo && publishedTo !== email && Object.keys(input.entry?.years || {}).length > 0) {
    return email ? "moved" : "remove";
  }
  if (!email) return (input.savedEmail || "").trim() ? "bad-email" : "no-email";
  if (!mark) return "new";
  return mark.fp === input.fingerprint ? "current" : "changed";
}

export interface PublishItem {
  memberId: string;
  /** The member's saved e-mail, as saved. */
  savedEmail?: string | null;
  /** The statement to publish; null takes this year's copy away. */
  statement: PublicStatement | null;
}

/**
 * The database changes that publish `items` for one year: each statement is
 * copied under the member's e-mail, copies left under an e-mail that is no
 * longer the member's (every year of them) are removed, and the society's
 * note is brought up to date.
 */
export function publishUpdates(input: {
  societyId: string;
  yearId: string;
  /** societies/{societyId}/portal as it is now. */
  entries: Record<string, PortalEntry> | null | undefined;
  items: PublishItem[];
  byEmail: string | null;
  now: number;
}): { updates: Record<string, unknown>; published: number; removed: number } {
  const { societyId, yearId } = input;
  const updates: Record<string, unknown> = {};
  let published = 0;
  let removed = 0;
  for (const item of input.items) {
    const note = `societies/${societyId}/portal/${item.memberId}`;
    const entry = input.entries?.[item.memberId];
    const email = portalEmail(item.savedEmail);
    const before = entry?.email || "";
    const beforeYears = Object.keys(entry?.years || {});
    const moved = !!before && before !== email && beforeYears.length > 0;
    if (moved) {
      updates[`${portalPath(before)}/${societyId}/${item.memberId}`] = null;
      removed += beforeYears.length;
    }
    if (email && item.statement) {
      const mark: PortalYearMark = {
        at: input.now,
        byEmail: input.byEmail,
        fp: statementFingerprint(item.statement),
        closingDue: r2(item.statement.closingDue),
      };
      updates[`${portalPath(email)}/${societyId}/${item.memberId}/${yearId}`] = item.statement;
      updates[`${note}/email`] = email;
      if (moved) updates[`${note}/years`] = { [yearId]: mark };
      else updates[`${note}/years/${yearId}`] = mark;
      published++;
    } else if (moved) {
      updates[`${note}/years`] = null;
      updates[`${note}/email`] = null;
    } else if (before && entry?.years?.[yearId]) {
      updates[`${portalPath(before)}/${societyId}/${item.memberId}/${yearId}`] = null;
      updates[`${note}/years/${yearId}`] = null;
      removed++;
    }
  }
  return { updates, published, removed };
}

/** Removes every member's copy for one year (taking the year off the portal, or deleting the year). */
export function removeYearUpdates(
  societyId: string,
  yearId: string,
  entries: Record<string, PortalEntry> | null | undefined,
  options: { keepNotes?: boolean } = {},
): Record<string, null> {
  const updates: Record<string, null> = {};
  Object.entries(entries || {}).forEach(([memberId, entry]) => {
    if (!entry?.email || !entry.years?.[yearId]) return;
    updates[`${portalPath(entry.email)}/${societyId}/${memberId}/${yearId}`] = null;
    if (!options.keepNotes) updates[`societies/${societyId}/portal/${memberId}/years/${yearId}`] = null;
  });
  return updates;
}

/**
 * When a member's e-mail changes, what was published under the old one is
 * taken down at once (it may have been someone else's address). Publishing
 * again puts it under the new one.
 */
export function emailChangeUpdates(
  societyId: string,
  memberId: string,
  entry: PortalEntry | null | undefined,
  newSavedEmail: string | null | undefined,
): Record<string, null> {
  const before = entry?.email || "";
  if (!before || before === portalEmail(newSavedEmail) || !Object.keys(entry?.years || {}).length) return {};
  return {
    [`${portalPath(before)}/${societyId}/${memberId}`]: null,
    [`societies/${societyId}/portal/${memberId}/years`]: null,
    [`societies/${societyId}/portal/${memberId}/email`]: null,
  };
}

/** Removes everything a member can see (when the member is deleted). */
export function removeMemberUpdates(
  societyId: string,
  memberId: string,
  entry: PortalEntry | null | undefined,
): Record<string, null> {
  const updates: Record<string, null> = {};
  if (entry?.email) updates[`${portalPath(entry.email)}/${societyId}/${memberId}`] = null;
  if (entry) updates[`societies/${societyId}/portal/${memberId}`] = null;
  return updates;
}

/**
 * Removes every copy the society published (when the society is deleted;
 * its note goes with the society record).
 */
export function removeSocietyUpdates(
  societyId: string,
  entries: Record<string, PortalEntry> | null | undefined,
): Record<string, null> {
  const updates: Record<string, null> = {};
  Object.values(entries || {}).forEach((entry) => {
    if (entry?.email && Object.keys(entry.years || {}).length > 0) {
      updates[`${portalPath(entry.email)}/${societyId}`] = null;
    }
  });
  return updates;
}

export type CopiesScope =
  | { kind: "society"; societyId: string }
  | { kind: "year"; societyId: string; yearId: string }
  | { kind: "member"; societyId: string; memberId: string };

/**
 * The changes that take the copies down. `links` is each year's
 * statementLinks (year → member → link). Paths under what is being deleted
 * are left out: the deletion removes them, and an update can't name both.
 */
export function publicCopiesUpdates(
  scope: CopiesScope,
  portal: Record<string, PortalEntry> | null | undefined,
  links: Record<string, Record<string, StatementLink> | null | undefined>,
): Record<string, null> {
  const updates: Record<string, null> = {};
  Object.entries(links).forEach(([yearId, byMember]) => {
    if (scope.kind === "year" && yearId !== scope.yearId) return;
    Object.entries(byMember || {}).forEach(([memberId, link]) => {
      if (scope.kind === "member" && memberId !== scope.memberId) return;
      if (link?.token) updates[`publicStatements/${link.token}`] = null;
      if (scope.kind === "member") updates[`financialYears/${yearId}/statementLinks/${memberId}`] = null;
    });
  });
  const portalUpdates =
    scope.kind === "society"
      ? removeSocietyUpdates(scope.societyId, portal)
      : scope.kind === "year"
        ? removeYearUpdates(scope.societyId, scope.yearId, portal)
        : removeMemberUpdates(scope.societyId, scope.memberId, portal?.[scope.memberId]);
  return { ...updates, ...portalUpdates };
}

/**
 * societies/{societyId}/portal after `updates` (as saved by saveChanges),
 * applied in order: what the page shows right after saving, without
 * loading everything again.
 */
export function applyPortalUpdates(
  entries: Record<string, PortalEntry> | null | undefined,
  societyId: string,
  updates: Array<Record<string, unknown>>,
): Record<string, PortalEntry> {
  const prefix = `societies/${societyId}/portal/`;
  const next = JSON.parse(JSON.stringify(entries || {})) as Record<string, unknown>;
  for (const batch of updates) {
    for (const [path, value] of Object.entries(batch)) {
      if (!path.startsWith(prefix)) continue;
      const keys = path.slice(prefix.length).split("/");
      let node: Record<string, unknown> | null = next;
      for (const key of keys.slice(0, -1)) {
        if (!node[key] || typeof node[key] !== "object") {
          // Nothing there to delete.
          if (value === null) {
            node = null;
            break;
          }
          node[key] = {};
        }
        node = node[key] as Record<string, unknown>;
      }
      if (!node) continue;
      const last = keys[keys.length - 1];
      if (value === null) delete node[last];
      else node[last] = JSON.parse(JSON.stringify(value));
    }
  }
  return next as Record<string, PortalEntry>;
}

/** One flat (membership) a signed-in member can see. */
export interface PortalFlat {
  societyId: string;
  memberId: string;
  /** Newest year first. */
  years: PublicStatement[];
}

const isStatement = (v: unknown): v is PublicStatement => {
  const s = v as PublicStatement | null;
  return !!s && typeof s === "object" && s.v === 1 && typeof s.yearLabel === "string" && typeof s.memberName === "string";
};

/** memberPortal/{emailKey} as read → the member's flats, by society and flat. */
export function portalFlats(raw: unknown): PortalFlat[] {
  const flats: PortalFlat[] = [];
  if (!raw || typeof raw !== "object") return flats;
  Object.entries(raw as Record<string, unknown>).forEach(([societyId, members]) => {
    if (!members || typeof members !== "object") return;
    Object.entries(members as Record<string, unknown>).forEach(([memberId, years]) => {
      if (!years || typeof years !== "object") return;
      const list = Object.values(years as Record<string, unknown>)
        .filter(isStatement)
        // The database hands back a list with gaps as an object.
        .map((s) => ({
          ...s,
          rows: Array.isArray(s.rows) ? s.rows : (Object.values(s.rows || {}) as PublicStatementRow[]),
        }))
        .sort((a, b) => b.yearLabel.localeCompare(a.yearLabel) || b.updatedAt - a.updatedAt);
      if (list.length) flats.push({ societyId, memberId, years: list });
    });
  });
  return flats.sort(
    (a, b) =>
      a.years[0].societyName.localeCompare(b.years[0].societyName) ||
      a.years[0].location.localeCompare(b.years[0].location, undefined, { numeric: true }) ||
      a.years[0].memberName.localeCompare(b.years[0].memberName),
  );
}
