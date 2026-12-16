"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { get, ref } from "firebase/database";
import { sendEmailVerification } from "firebase/auth";
import { db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { ROLE_LABELS, type SharedRole, emailKey } from "@/lib/access";
import { Icon } from "@/components/Icon";

interface SharedSociety {
  id: string;
  name: string;
  address: string;
  role: SharedRole;
}

async function loadShared(email: string): Promise<SharedSociety[]> {
  try {
    const snap = await get(ref(db, `userInvites/${emailKey(email)}`));
    const invites = (snap.exists() ? snap.val() : {}) as Record<string, { role?: SharedRole; societyName?: string }>;
    const found = await Promise.all(
      Object.entries(invites).map(async ([id, invite]) => {
        try {
          const s = await get(ref(db, `societies/${id}`));
          if (!s.exists()) return null;
          const v = s.val() as { name?: string; address?: string; invites?: Record<string, { role?: SharedRole }> };
          // Shared access is what the society itself says.
          const role = v.invites?.[emailKey(email)]?.role;
          if (role !== "editor" && role !== "viewer") return null;
          return { id, name: v.name || invite.societyName || "Society", address: v.address || "", role };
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

/** Societies other people shared with the signed-in email. */
export function SharedSocieties() {
  const { user } = useAuth();
  const [list, setList] = useState<SharedSociety[] | null>(null);
  const [verifying, setVerifying] = useState<"" | "sent" | "busy" | "error">("");
  const verified = !!user?.email && !!user?.emailVerified;

  useEffect(() => {
    if (!verified || !user?.email) return;
    let cancelled = false;
    loadShared(user.email).then((found) => {
      if (!cancelled) setList(found);
    });
    return () => {
      cancelled = true;
    };
  }, [user, verified]);

  const sendLink = async () => {
    if (!user) return;
    setVerifying("busy");
    try {
      await sendEmailVerification(user);
      setVerifying("sent");
    } catch (error) {
      console.error("Error sending verification email:", error);
      setVerifying("error");
    }
  };

  const recheck = async () => {
    if (!user) return;
    setVerifying("busy");
    try {
      await user.reload();
      // The database checks the verified flag in the sign-in token.
      await user.getIdToken(true);
      window.location.reload();
    } catch {
      setVerifying("error");
    }
  };

  if (!user) return null;

  if (!verified) {
    return (
      <p className="mt-8 text-xs text-slate-500">
        Societies others share with you show here once your email is verified.{" "}
        {verifying === "sent" ? (
          <>
            Link sent to {user.email}. Open it, then{" "}
            <button type="button" className="link" onClick={recheck}>
              check again
            </button>
            .
          </>
        ) : (
          <button type="button" className="link" onClick={sendLink} disabled={verifying === "busy"}>
            Send a verification link
          </button>
        )}
        {verifying === "error" && <span className="text-red-600"> Couldn&apos;t do that – try again later.</span>}
      </p>
    );
  }

  if (!list || list.length === 0) return null;

  return (
    <section className="mt-8">
      <h2 className="mb-3 text-base font-semibold text-slate-900">Shared with you</h2>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {list.map((s) => (
          <Link key={s.id} href={`/society/${s.id}`} className="card card-link flex items-start gap-3 p-5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
              <Icon name="building" className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-base font-semibold text-slate-900">{s.name}</span>
              {s.address && <span className="mt-0.5 block text-sm text-slate-500">{s.address}</span>}
              <span className="badge badge-blue mt-2">{ROLE_LABELS[s.role]}</span>
            </span>
            <Icon name="chevronRight" className="mt-2 h-5 w-5 text-slate-400" />
          </Link>
        ))}
      </div>
    </section>
  );
}
