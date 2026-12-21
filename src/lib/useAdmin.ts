"use client";

import { useAuth } from "@/context/AuthContext";
import superAdmin from "@/lib/superAdmin.json";

/**
 * The app's one super admin, named by account (uid) in superAdmin.json and,
 * the same way, in the database rules. Adds societies and invites people;
 * everyone else only opens what they were invited to. By uid, not e-mail: an
 * unverified address could be signed up again if its account were deleted.
 */
export const SUPER_ADMIN_UID: string = superAdmin.uid;

export const isSuperAdmin = (uid: string | null | undefined) => !!uid && uid === SUPER_ADMIN_UID;

export function useAdmin(): { status: "loading" | "ready"; isAdmin: boolean } {
  const { user } = useAuth();
  return { status: "ready", isAdmin: isSuperAdmin(user?.uid) };
}
