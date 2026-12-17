"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { get, ref } from "firebase/database";
import { sendEmailVerification } from "firebase/auth";
import { db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { emailKey } from "@/lib/access";
import { isPermissionError } from "@/lib/audit";
import { formatDate } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";
import { type PortalFlat, dueOn, portalFlats } from "@/lib/memberPortal";
import { Icon } from "@/components/Icon";

export type MemberPortalState =
  | { status: "loading" }
  | { status: "unverified" }
  | { status: "ready"; flats: PortalFlat[] }
  | { status: "error" };

/**
 * The flats whose statements a society published for the signed-in e-mail.
 * Nothing shows until the e-mail is verified: the database checks that.
 */
export function useMemberPortal(): MemberPortalState {
  const { user } = useAuth();
  const key = user?.email && user.emailVerified ? emailKey(user.email) : "";
  const [loaded, setLoaded] = useState<{ key: string; flats: PortalFlat[] | null }>({ key: "", flats: null });

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    get(ref(db, `memberPortal/${key}`))
      .then((snap) => {
        if (!cancelled) setLoaded({ key, flats: portalFlats(snap.val()) });
      })
      .catch((error) => {
        // Refused until the database rules with the member portal are published:
        // then nothing has been published either.
        if (!isPermissionError(error)) console.error("Error loading your statements:", error);
        if (!cancelled) setLoaded({ key, flats: isPermissionError(error) ? [] : null });
      });
    return () => {
      cancelled = true;
    };
  }, [key]);

  if (!user) return { status: "loading" };
  if (!key) return { status: "unverified" };
  if (loaded.key !== key) return { status: "loading" };
  if (!loaded.flats) return { status: "error" };
  return { status: "ready", flats: loaded.flats };
}

/**
 * "Your flat" links for the account menu, so someone who helps run the
 * society (and lands in its books) still reaches their own flat's account.
 * Mounted only while the menu is open, so pages don't read it otherwise.
 */
export function MyFlatsMenuItems({ onPick }: { onPick: () => void }) {
  const portal = useMemberPortal();
  if (portal.status !== "ready" || portal.flats.length === 0) return null;
  return (
    <>
      {portal.flats.map((flat) => {
        const s = flat.years[0];
        return (
          <Link
            key={`${flat.societyId}/${flat.memberId}`}
            href={`/my/${flat.societyId}/${flat.memberId}`}
            role="menuitem"
            onClick={onPick}
            className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
          >
            <Icon name="wallet" className="h-4 w-4 shrink-0 text-slate-500" />
            <span className="min-w-0 truncate">
              Your flat{s.location ? ` ${s.location}` : ""}
              {portal.flats.length > 1 && s.societyName ? ` · ${s.societyName}` : ""}
            </span>
          </Link>
        );
      })}
    </>
  );
}

export const dueText = (due: number) =>
  Math.abs(due) < 0.005 ? "Nothing due" : due > 0 ? `${formatMoney(due)} due` : `${formatMoney(-due)} advance`;

/** Cards for the member's own flats, each opening its statement. */
export function MemberFlats({ flats, heading = true }: { flats: PortalFlat[]; heading?: boolean }) {
  const [now] = useState(() => Date.now());
  if (!flats.length) return null;
  return (
    <section className={heading ? "mt-8" : ""}>
      {heading && (
        <h2 className="mb-3 text-base font-semibold text-slate-900">{flats.length === 1 ? "Your flat" : "Your flats"}</h2>
      )}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {flats.map((flat) => {
          const s = flat.years[0];
          const due = dueOn(s, now);
          return (
            <Link
              key={`${flat.societyId}/${flat.memberId}`}
              href={`/my/${flat.societyId}/${flat.memberId}`}
              className="card card-link flex items-start gap-3 p-5"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
                <Icon name="home" className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-base font-semibold text-slate-900">{s.location || s.memberName}</span>
                <span className="mt-0.5 block text-sm text-slate-500">
                  {[s.location ? s.memberName : "", s.societyName].filter(Boolean).join(" · ")}
                </span>
                <span
                  className={`tabular mt-2 block text-sm font-semibold ${due > 0.005 ? "text-red-600" : "text-emerald-700"}`}
                >
                  {dueText(due)}
                </span>
                <span className="block text-xs text-slate-500">
                  FY {s.yearLabel} · payments up to {formatDate(s.updatedAt)}
                </span>
              </span>
              <Icon name="chevronRight" className="mt-2 h-5 w-5 text-slate-400" />
            </Link>
          );
        })}
      </div>
    </section>
  );
}

/**
 * Asks for the e-mail to be verified: members' statements and societies
 * shared with the e-mail need it. `prominent` for people with no society
 * of their own (most likely a member or someone invited).
 */
export function VerifyEmailPrompt({ prominent = false }: { prominent?: boolean }) {
  const { user } = useAuth();
  const [state, setState] = useState<"" | "sent" | "busy" | "error">("");

  if (!user?.email || user.emailVerified) return null;

  const sendLink = async () => {
    setState("busy");
    try {
      await sendEmailVerification(user);
      setState("sent");
    } catch (error) {
      console.error("Error sending verification email:", error);
      setState("error");
    }
  };

  const recheck = async () => {
    setState("busy");
    try {
      await user.reload();
      // The database checks the verified flag in the sign-in token.
      await user.getIdToken(true);
      window.location.reload();
    } catch {
      setState("error");
    }
  };

  const recheckButton = (
    <button type="button" className={prominent ? "btn btn-primary btn-sm" : "link"} onClick={recheck} disabled={state === "busy"}>
      {prominent ? "I've opened the link" : "check again"}
    </button>
  );
  const sendButton = (
    <button type="button" className={prominent ? "btn btn-secondary btn-sm" : "link"} onClick={sendLink} disabled={state === "busy"}>
      {prominent ? "Send a new link" : "Send a verification link"}
    </button>
  );
  const failed = state === "error" && <span className="text-red-600"> Couldn&apos;t do that – try again later.</span>;

  if (!prominent) {
    return (
      <p className="mt-8 text-xs text-slate-500">
        Your flat&apos;s statement and societies others share with you show here once your email is verified.{" "}
        {state === "sent" ? (
          <>
            Link sent to {user.email}. Open it, then {recheckButton}.
          </>
        ) : (
          sendButton
        )}
        {failed}
      </p>
    );
  }

  return (
    <div className="card mb-6 border-blue-200 bg-blue-50/60 p-5">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-100 text-blue-700">
          <Icon name="mail" className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-slate-900">Here to see your flat&apos;s account? Verify your e-mail first.</p>
          <p className="mt-1 text-sm text-slate-600">
            {state === "sent" ? "New link sent to " : "Open the verification link we e-mailed to "}
            <strong>{user.email}</strong>
            {state === "sent" ? ". Open it" : ""}, then come back here. Your statement shows once the e-mail is verified
            and your society has published it. Can&apos;t find the e-mail? Check spam, or send a new link.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {recheckButton}
            {sendButton}
          </div>
          {failed && <p className="mt-2 text-sm">{failed}</p>}
        </div>
      </div>
    </div>
  );
}
