import { push, ref, serverTimestamp, update } from "firebase/database";
import { auth, db } from "@/lib/firebase";

/**
 * Every change to a society's books goes through saveChanges(): the change
 * and a line in the society's activity log are written in one go, so the
 * log can't miss a change (and, with the published database rules, can't be
 * edited or deleted afterwards).
 */

export type AuditAction =
  | "create"
  | "update"
  | "delete"
  | "cancel"
  | "restore"
  | "bounce"
  | "lock"
  | "unlock"
  | "issue"
  | "share"
  | "unshare"
  | "clear"
  | "send"
  | "publish"
  | "invite";

export type AuditEntity =
  | "society"
  | "year"
  | "member"
  | "transaction"
  | "demands"
  | "interest"
  | "opening"
  | "bills"
  | "access"
  | "bank"
  | "accounts"
  | "journal"
  | "fd"
  | "vendor"
  | "budget"
  | "register"
  | "statement-link"
  | "reminder"
  | "portal";

export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  create: "Added",
  update: "Changed",
  delete: "Deleted",
  cancel: "Cancelled",
  restore: "Restored",
  bounce: "Cheque bounced",
  lock: "Locked",
  unlock: "Unlocked",
  issue: "Issued",
  share: "Shared",
  unshare: "Stopped sharing",
  clear: "Bank clearing",
  send: "Sent",
  publish: "Published",
  invite: "Invited",
};

export const AUDIT_ENTITY_LABELS: Record<AuditEntity, string> = {
  society: "Society",
  year: "Financial year",
  member: "Member",
  transaction: "Entry",
  demands: "Demands",
  interest: "Interest",
  opening: "Opening balances",
  bills: "Bills",
  access: "Access",
  bank: "Bank reconciliation",
  accounts: "Accounts setup",
  journal: "Adjustment",
  fd: "Fixed deposit",
  vendor: "Vendor",
  budget: "Budget",
  register: "Registers",
  "statement-link": "Statement link",
  reminder: "Reminder",
  portal: "Member portal",
};

export interface AuditInput {
  societyId: string;
  yearId?: string | null;
  action: AuditAction;
  entity: AuditEntity;
  entityId?: string | null;
  /** One plain sentence, e.g. "Receipt 12 – A-104 – ₹500.00". */
  summary: string;
  before?: unknown;
  after?: unknown;
}

export interface AuditEntry {
  id: string;
  at: number;
  uid: string;
  email: string;
  yearId: string | null;
  action: AuditAction;
  entity: AuditEntity;
  entityId: string | null;
  summary: string;
  before: unknown;
  after: unknown;
}

const MAX_SNAPSHOT = 20000;

/** JSON-safe copy (Firebase rejects undefined); big snapshots are dropped. */
function snapshot(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  const json = JSON.stringify(value);
  if (!json) return null;
  if (json.length > MAX_SNAPSHOT) return { note: "Too large to keep in the log" };
  return JSON.parse(json);
}

/** Copy without undefined values, which Firebase refuses. */
function clean(value: unknown): unknown {
  if (value === undefined) return null;
  if (value === null || typeof value !== "object") return value;
  return JSON.parse(JSON.stringify(value));
}

/** A fresh key for a new record under `path`. */
export function newKey(path: string): string {
  const key = push(ref(db, path)).key;
  if (!key) throw new Error("Couldn't create a new record key.");
  return key;
}

/**
 * Write `updates` (path -> value, null deletes) and the activity-log line
 * atomically. Paths are from the database root and must not overlap.
 */
export async function saveChanges(updates: Record<string, unknown>, log: AuditInput): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in again.");
  const key = newKey(`auditLog/${log.societyId}`);
  const payload: Record<string, unknown> = {};
  Object.entries(updates).forEach(([path, value]) => {
    payload[path] = clean(value);
  });
  const entryPath = `auditLog/${log.societyId}/${key}`;
  payload[entryPath] = {
    at: serverTimestamp(),
    uid: user.uid,
    email: user.email || "",
    yearId: log.yearId || null,
    action: log.action,
    entity: log.entity,
    entityId: log.entityId || null,
    summary: log.summary.slice(0, 500),
    before: snapshot(log.before),
    after: snapshot(log.after),
  };
  try {
    await update(ref(db), payload);
  } catch (error) {
    if (!isPermissionError(error)) throw error;
    // Databases still on the old rules may not allow the activity log yet.
    // Save the change itself; if that is refused too, the change wasn't allowed.
    delete payload[entryPath];
    await update(ref(db), payload);
    auditSkipped = true;
    console.warn(
      "Saved without an activity-log line: the database rules don't allow auditLog yet. Publish database.rules.json.",
    );
  }
}

let auditSkipped = false;
/** True when a change in this session was saved without its log line. */
export const activityLogSkipped = () => auditSkipped;

export const isPermissionError = (error: unknown) =>
  /permission[_ ]denied|permission/i.test(String((error as Error)?.message || (error as { code?: string })?.code || error));

/** `{a: 1}` under "financialYears/x" -> `{"financialYears/x/a": 1}`. */
export function under(base: string, values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  Object.entries(values).forEach(([k, v]) => (out[`${base}/${k}`] = v));
  return out;
}

/** Fields that differ between two records (for the activity page). */
export function changedFields(before: unknown, after: unknown): Array<{ field: string; from: unknown; to: unknown }> {
  const a = (before && typeof before === "object" ? before : {}) as Record<string, unknown>;
  const b = (after && typeof after === "object" ? after : {}) as Record<string, unknown>;
  const keys = Array.from(new Set([...Object.keys(a), ...Object.keys(b)])).filter(
    (k) => !["id", "createdAt", "userId", "societyId", "yearId"].includes(k),
  );
  return keys
    .filter((k) => JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null))
    .map((k) => ({ field: k, from: a[k] ?? null, to: b[k] ?? null }));
}

export function saveErrorMessage(error: unknown): string {
  const text = String((error as Error)?.message || error || "");
  if (/permission/i.test(text)) {
    return "You don't have permission to make this change (the year may be locked, or you have view-only access).";
  }
  return "Couldn't save. Please check your connection and try again.";
}
