"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { get, ref } from "firebase/database";
import { db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { type Role, canEditRole, roleFor } from "@/lib/access";

export interface YearLock {
  lockedAt: number;
  lockedBy: string;
  lockedByEmail?: string;
  note?: string;
}

type SocietyRecord = Record<string, unknown> & { userId?: string; name?: string };

/** The society record and what the signed-in person may do with it. */
export function useSocietyAccess(societyId: string) {
  const { user } = useAuth();
  const [state, setState] = useState<{
    loading: boolean;
    society: SocietyRecord | null;
    error: string;
  }>({ loading: true, society: null, error: "" });
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!user || !societyId) return;
    let cancelled = false;
    get(ref(db, `societies/${societyId}`))
      .then((snap) => {
        if (cancelled) return;
        setState({
          loading: false,
          society: snap.exists() ? (snap.val() as SocietyRecord) : null,
          error: "",
        });
      })
      .catch((error) => {
        console.error("Error loading society:", error);
        if (!cancelled) {
          setState({
            loading: false,
            society: null,
            error: "Couldn't open this society. You may not have access to it.",
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user, societyId, version]);

  const role = roleFor(state.society as never, user);
  return {
    loading: state.loading,
    error: state.error,
    society: state.society,
    role,
    ownerId: (state.society?.userId as string | undefined) || null,
    canEdit: canEditRole(role),
    canManage: role === "owner",
    reload,
  };
}

export interface YearAccess {
  /** False until the society and the year's lock have loaded. */
  ready: boolean;
  /** Records of the society belong to this user id. */
  ownerId: string | null;
  role: Role | null;
  /** May change this year's books (owner or editor, and the year is not locked). */
  canEdit: boolean;
  /** May change society-wide settings (owner or editor). */
  canEditSociety: boolean;
  /** Owner: share, lock and unlock. */
  canManage: boolean;
  lock: YearLock | null;
  societyName: string;
  yearLabel: string;
  reload: () => void;
}

const YearAccessContext = createContext<YearAccess>({
  ready: false,
  ownerId: null,
  role: null,
  canEdit: false,
  canEditSociety: false,
  canManage: false,
  lock: null,
  societyName: "",
  yearLabel: "",
  reload: () => {},
});

export const YearAccessProvider = YearAccessContext.Provider;

/** Access to the financial year the page belongs to (set by the year layout). */
export function useYearAccess(): YearAccess {
  return useContext(YearAccessContext);
}
