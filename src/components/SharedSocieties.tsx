"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { get, ref } from "firebase/database";
import { db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { ROLE_LABELS, type SharedRole, emailKey } from "@/lib/access";
import { Icon } from "@/components/Icon";
import { postLabel } from "@/lib/posts";

export interface SharedSociety {
  id: string;
  name: string;
  address: string;
  role: SharedRole;
  /** The society's records belong to this user id. */
  ownerId: string;
  post?: string | null;
}

async function loadShared(email: string): Promise<SharedSociety[]> {
  try {
    const snap = await get(ref(db, `userInvites/${emailKey(email)}`));
    const invites = (snap.exists() ? snap.val() : {}) as Record<string, { role?: SharedRole; societyName?: string }>;
    const found = await Promise.all(
      Object.entries(invites).map(async ([id, invite]): Promise<SharedSociety | null> => {
        try {
          const s = await get(ref(db, `societies/${id}`));
          if (!s.exists()) return null;
          const v = s.val() as {
            name?: string;
            address?: string;
            userId?: string;
            invites?: Record<string, { role?: SharedRole; post?: string | null }>;
          };
          // Shared access is what the society itself says.
          const mine = v.invites?.[emailKey(email)];
          const role = mine?.role;
          if (role !== "editor" && role !== "viewer") return null;
          return {
            id,
            name: v.name || invite.societyName || "Society",
            address: v.address || "",
            role,
            ownerId: v.userId || "",
            post: mine?.post || null,
          };
        } catch {
          return null;
        }
      }),
    );
    return found.filter((x): x is SharedSociety => !!x).sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    console.error("Error loading shared societies:", error);
    return [];
  }
}

/** Societies the signed-in e-mail was invited to (once it is verified, see VerifyEmailPrompt). */
export function useSharedSocieties(): { status: "loading" | "ready"; list: SharedSociety[] } {
  const { user } = useAuth();
  const email = user?.email && user.emailVerified ? user.email : "";
  const [found, setFound] = useState<{ email: string; list: SharedSociety[] } | null>(null);

  useEffect(() => {
    if (!email) return;
    let cancelled = false;
    loadShared(email).then((list) => {
      if (!cancelled) setFound({ email, list });
    });
    return () => {
      cancelled = true;
    };
  }, [email]);

  if (!user) return { status: "loading", list: [] };
  if (!email) return { status: "ready", list: [] };
  return found?.email === email ? { status: "ready", list: found.list } : { status: "loading", list: [] };
}

/** Cards for the societies the person was invited to. */
export function SharedSocieties({ list, heading = "Shared with you" }: { list: SharedSociety[]; heading?: string }) {
  if (list.length === 0) return null;

  return (
    <section className="mt-8">
      <h2 className="mb-3 text-base font-semibold text-slate-900">{heading}</h2>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {list.map((s) => (
          <Link key={s.id} href={`/society/${s.id}`} className="card card-link flex items-start gap-3 p-5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
              <Icon name="building" className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-base font-semibold text-slate-900">{s.name}</span>
              {s.address && <span className="mt-0.5 block text-sm text-slate-500">{s.address}</span>}
              <span className="badge badge-blue mt-2">
                {s.post ? `${postLabel(s.post)} · ` : ""}
                {ROLE_LABELS[s.role]}
              </span>
            </span>
            <Icon name="chevronRight" className="mt-2 h-5 w-5 text-slate-400" />
          </Link>
        ))}
      </div>
    </section>
  );
}
