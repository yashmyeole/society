import { equalTo, get, orderByChild, query, ref } from "firebase/database";
import { db } from "@/lib/firebase";

/**
 * Who may do what in a society.
 * owner  – the admin who created the society: everything, including sharing and locking years.
 * editor – committee member who keeps the books: can add and change entries.
 * viewer – auditor or committee member who only looks: no changes.
 */
export type Role = "owner" | "editor" | "viewer";
export type SharedRole = Exclude<Role, "owner">;

export const ROLE_LABELS: Record<Role, string> = {
  owner: "Admin",
  editor: "Can edit",
  viewer: "Can view",
};

export const ROLE_HINTS: Record<SharedRole, string> = {
  editor: "Can add, change and delete entries and members. Can't share, lock a year, or delete a year or the society.",
  viewer: "Can see everything and print or download reports. Can't change anything.",
};

export interface Invite {
  email: string;
  role: SharedRole;
  invitedAt?: number;
  invitedBy?: string;
  /** Access that comes from a member's post (see src/lib/posts.ts). */
  post?: string | null;
  memberId?: string | null;
  /** When the e-mail with the link to set a password last went out. */
  emailedAt?: number | null;
}

import { emailKey, isShareableEmail } from "@/lib/emailKey";

export { emailKey, isShareableEmail };

interface SocietyAccessRecord {
  userId?: string;
  invites?: Record<string, Partial<Invite>>;
}

interface AccessUser {
  uid: string;
  email?: string | null;
  emailVerified?: boolean;
}

export function roleFor(
  society: SocietyAccessRecord | null | undefined,
  user: AccessUser | null | undefined,
): Role | null {
  if (!society || !user) return null;
  if (society.userId && society.userId === user.uid) return "owner";
  // Anyone can sign up with any address, so shared access needs a verified one.
  if (!user.email || !user.emailVerified) return null;
  const invite = society.invites?.[emailKey(user.email)];
  if (invite?.role === "editor" || invite?.role === "viewer") return invite.role;
  return null;
}

export const canEditRole = (role: Role | null) => role === "owner" || role === "editor";

export function invitesOf(society: SocietyAccessRecord | null | undefined): Invite[] {
  return Object.values(society?.invites || {})
    .filter((i): i is Invite => !!i?.email && (i.role === "editor" || i.role === "viewer"))
    .sort((a, b) => a.email.localeCompare(b.email));
}

type Owned = { userId?: string; societyId?: string; yearId?: string };

/**
 * Paths whose index isn't published yet. Queries there fail ("Index not
 * defined"), so the whole list is read and filtered here instead – slower,
 * and it needs the old open read rule, but it keeps working until the
 * database rules from database.rules.json are published.
 */
const noIndex = new Set<string>();

const isIndexError = (error: unknown) => /index not defined/i.test(String((error as Error)?.message || error));

/**
 * Records whose `child` equals `value`. Without the index in the published
 * database rules the query is refused ("Index not defined"): then the whole
 * list is read and filtered here (older rules allow that).
 */
export async function readWhere(path: string, child: string, value: string) {
  if (!noIndex.has(`${path}:${child}`)) {
    try {
      const snap = await get(query(ref(db, path), orderByChild(child), equalTo(value)));
      return snap.exists() ? (snap.val() as Record<string, unknown>) : {};
    } catch (error) {
      if (!isIndexError(error)) throw error;
      noIndex.add(`${path}:${child}`);
    }
  }
  const all = await readAll(path);
  const out: Record<string, unknown> = {};
  Object.entries(all).forEach(([id, v]) => {
    if (v && (v as Record<string, unknown>)[child] === value) out[id] = v;
  });
  return out;
}

/** Whole-list reads are shared by the calls of one page load. */
const pending = new Map<string, Promise<Record<string, unknown>>>();
function readAll(path: string): Promise<Record<string, unknown>> {
  let p = pending.get(path);
  if (!p) {
    p = get(ref(db, path)).then((snap) => (snap.exists() ? (snap.val() as Record<string, unknown>) : {}));
    pending.set(path, p);
    // Forget it once settled so the next page load reads fresh data.
    const forget = () => setTimeout(() => pending.delete(path), 0);
    p.then(forget, forget);
  }
  return p;
}

/** True once a query had to fall back to reading the whole list. */
export const indexesMissing = () => noIndex.size > 0;

/**
 * Members and financial years of one society. Records belong to the
 * society's owner (userId), also when a shared editor added them.
 */
export async function loadSocietyRecords<T extends object>(
  path: "members" | "financialYears",
  societyId: string,
  ownerId: string,
): Promise<Array<T & { id: string }>> {
  const found = (await readWhere(path, "societyId", societyId)) as Record<string, T & Owned>;
  const list: Array<T & { id: string }> = [];
  Object.entries(found).forEach(([id, value]) => {
    if (value && value.userId === ownerId && value.societyId === societyId) {
      list.push({ ...value, id });
    }
  });
  return list;
}

/** Entries of the given financial years (every entry carries its yearId). */
export async function loadYearTransactions<T extends object>(
  yearIds: Array<string | null | undefined>,
  ownerId: string,
): Promise<Array<T & { id: string }>> {
  const ids = Array.from(new Set(yearIds.filter((id): id is string => !!id)));
  const results = await Promise.all(ids.map((id) => readWhere("transactions", "yearId", id)));
  const byId = new Map<string, T & { id: string }>();
  results.forEach((found) => {
    Object.entries(found as Record<string, T & Owned>).forEach(([id, value]) => {
      if (value && value.userId === ownerId) byId.set(id, { ...value, id });
    });
  });
  return Array.from(byId.values());
}
