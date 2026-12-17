"use client";

import { useEffect, useState } from "react";
import { get, ref } from "firebase/database";
import { db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";

/**
 * The app's admin: adds societies and invites people. Set in the Firebase
 * console (Realtime Database → Data → admins → {uid}: true); the app can't
 * make anyone admin. Everyone else only opens what they were invited to.
 */
export function useAdmin(): { status: "loading" | "ready"; isAdmin: boolean } {
  const { user } = useAuth();
  const [found, setFound] = useState<{ uid: string; isAdmin: boolean } | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    get(ref(db, `admins/${user.uid}`))
      .then((snap) => {
        if (!cancelled) setFound({ uid: user.uid, isAdmin: snap.val() === true });
      })
      // Refused until the database rules with admins are published.
      .catch(() => {
        if (!cancelled) setFound({ uid: user.uid, isAdmin: false });
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  if (!user) return { status: "ready", isAdmin: false };
  return found?.uid === user.uid ? { status: "ready", isAdmin: found.isAdmin } : { status: "loading", isAdmin: false };
}
