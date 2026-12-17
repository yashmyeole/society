/**
 * Posts in the society and the access each gives (pure: no Firebase here).
 *
 *   Chairman, Secretary, Treasurer – keep the books ("Can edit")
 *   Committee member               – sees everything, changes nothing ("Can view")
 *   Member                         – sees only their own flat's account (member portal)
 *
 * A member's post is saved on the member (members/{id}/post). Access itself
 * is what the database rules read: societies/{id}/invites/{emailKey}, which
 * only the society's admin (owner) writes. So the admin's saves turn posts
 * into access, for the e-mail saved on the member.
 */
import { emailKey, isShareableEmail } from "@/lib/emailKey";

export type Post = "chairman" | "secretary" | "treasurer" | "committee";
export type PostAccess = "editor" | "viewer";

/** Most senior first (also the order of the form's list). */
export const POSTS: Post[] = ["chairman", "secretary", "treasurer", "committee"];

export const POST_LABELS: Record<Post, string> = {
  chairman: "Chairman",
  secretary: "Secretary",
  treasurer: "Treasurer",
  committee: "Committee member",
};

export const POST_ACCESS: Record<Post, PostAccess> = {
  chairman: "editor",
  secretary: "editor",
  treasurer: "editor",
  committee: "viewer",
};

export const isPost = (value: unknown): value is Post => POSTS.includes(value as Post);

/** "Treasurer", or "Member" for no post. */
export const postLabel = (post: unknown) => (isPost(post) ? POST_LABELS[post] : "Member");

export interface PostMember {
  id: string;
  name?: string;
  email?: string;
  post?: unknown;
  exitDate?: number | null;
}

export interface StoredInvite {
  email?: string;
  role?: string;
  post?: string | null;
  memberId?: string | null;
  invitedAt?: number;
  invitedBy?: string;
  emailedAt?: number | null;
}

export interface WantedAccess {
  key: string;
  email: string;
  role: PostAccess;
  post: Post;
  memberId: string;
  name: string;
}

/** A member who has left (exit date reached) keeps no post. */
export const hasLeft = (member: { exitDate?: number | null }, now: number) =>
  typeof member.exitDate === "number" && member.exitDate <= now;

/**
 * Access the posts give: one per e-mail. Someone with two flats, or two posts,
 * gets the highest ("Can edit" before "Can view", then the senior post).
 */
export function postAccess(members: PostMember[], now: number): Map<string, WantedAccess> {
  const wanted = new Map<string, WantedAccess>();
  const rank = (w: { role: PostAccess; post: Post }) => (w.role === "editor" ? 0 : 10) + POSTS.indexOf(w.post);
  members.forEach((m) => {
    if (!isPost(m.post) || hasLeft(m, now)) return;
    const email = (m.email || "").trim().toLowerCase();
    if (!isShareableEmail(email)) return;
    const next: WantedAccess = {
      key: emailKey(email),
      email,
      role: POST_ACCESS[m.post],
      post: m.post,
      memberId: m.id,
      name: m.name || "",
    };
    const before = wanted.get(next.key);
    if (!before || rank(next) < rank(before)) wanted.set(next.key, next);
  });
  return wanted;
}

export type AccessChange =
  | { kind: "add" | "change"; key: string; email: string; want: WantedAccess; before: StoredInvite | null }
  | { kind: "remove"; key: string; email: string; before: StoredInvite };

/**
 * What to change so access matches the posts. Access given by hand (People
 * with access, e.g. the auditor: no post) stays, unless a post now covers
 * that e-mail. Access that came from a post goes when the post goes.
 */
export function accessChanges(
  members: PostMember[],
  invites: Record<string, StoredInvite> | null | undefined,
  now: number,
): AccessChange[] {
  const wanted = postAccess(members, now);
  const changes: AccessChange[] = [];
  const current = invites || {};
  wanted.forEach((want, key) => {
    const before = current[key] || null;
    if (!before) changes.push({ kind: "add", key, email: want.email, want, before: null });
    else if (before.role !== want.role || before.post !== want.post || before.memberId !== want.memberId) {
      changes.push({ kind: "change", key, email: want.email, want, before });
    }
  });
  Object.entries(current).forEach(([key, before]) => {
    if (before && isPost(before.post) && !wanted.has(key)) {
      changes.push({ kind: "remove", key, email: before.email || key, before });
    }
  });
  return changes.sort((a, b) => a.email.localeCompare(b.email));
}

/** The database writes for the changes (owner only, by the rules). */
export function accessUpdates(
  societyId: string,
  societyName: string,
  changes: AccessChange[],
  by: { uid: string },
  now: number,
): Record<string, unknown> {
  const updates: Record<string, unknown> = {};
  changes.forEach((c) => {
    if (c.kind === "remove") {
      updates[`societies/${societyId}/invites/${c.key}`] = null;
      updates[`userInvites/${c.key}/${societyId}`] = null;
      return;
    }
    const invitedAt = c.before?.invitedAt || now;
    updates[`societies/${societyId}/invites/${c.key}`] = {
      email: c.want.email,
      role: c.want.role,
      post: c.want.post,
      memberId: c.want.memberId,
      invitedAt,
      invitedBy: c.before?.invitedBy || by.uid,
      emailedAt: c.before?.emailedAt || null,
    };
    updates[`userInvites/${c.key}/${societyId}`] = { role: c.want.role, societyName, invitedAt };
  });
  return updates;
}

const ACCESS_WORDS: Record<PostAccess, string> = { editor: "can edit", viewer: "can view" };

/** "Asha (Treasurer) can edit", "x@y.com loses access". */
export function describeChange(c: AccessChange): string {
  if (c.kind === "remove") return `${c.email} no longer has access (no post now)`;
  const who = `${c.want.name || c.email} (${POST_LABELS[c.want.post]}, ${c.email})`;
  return `${who} ${ACCESS_WORDS[c.want.role]}`;
}
