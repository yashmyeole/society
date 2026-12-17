"use client";

import { useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { formatDate } from "@/lib/dateFormat";
import { invitationContinueUrl, invitationErrorMessage, sendInvitation } from "@/lib/invitations";
import { Icon } from "@/components/Icon";

import type { AccountInviteMark } from "@/lib/memberPortal";

export type { AccountInviteMark };

/** The mark counts only for the e-mail it went to. */
export const invitedTo = (mark: AccountInviteMark | null | undefined, email: string | null | undefined) =>
  !!mark && !!email && mark.email === email.trim().toLowerCase() ? mark : null;

/**
 * Sends one member the e-mail with the link to set their password (the admin
 * only: accounts are made by invitation). Shows when it was last sent.
 */
export function InviteButton({
  societyId,
  yearId,
  memberId,
  memberLabel,
  email,
  mark,
  onSent,
  className = "btn btn-secondary btn-sm",
}: {
  societyId: string;
  yearId?: string;
  memberId: string;
  /** "A-101 Asha K." for the activity log. */
  memberLabel: string;
  email: string;
  mark: AccountInviteMark | null | undefined;
  onSent?: (updates: Record<string, unknown>) => void;
  className?: string;
}) {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const address = email.trim().toLowerCase();
  const sent = invitedTo(mark, address);

  const send = async () => {
    if (!user || busy) return;
    if (sent && !window.confirm(`Send ${address} the invitation e-mail again?`)) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await sendInvitation(address, invitationContinueUrl());
      const after: AccountInviteMark = { at: Date.now(), email: address, byEmail: user.email || null };
      const updates = { [`societies/${societyId}/portal/${memberId}/accountInvite`]: after };
      try {
        await saveChanges(updates, {
          societyId,
          yearId,
          action: "invite",
          entity: "access",
          entityId: memberId,
          summary: `Invited ${memberLabel} (${address}) to sign in`,
          before: mark || null,
          after,
        });
        onSent?.(updates);
      } catch (err) {
        // The e-mail went; only the note of it didn't save.
        setMessage({ tone: "error", text: `E-mail sent, but not noted here: ${saveErrorMessage(err)}` });
        return;
      }
      setMessage({
        tone: "ok",
        text: result === "existing" ? "Sent. They already had an account." : "Sent.",
      });
    } catch (err) {
      setMessage({ tone: "error", text: invitationErrorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="inline-flex flex-col items-start gap-0.5">
      <button
        type="button"
        className={className}
        onClick={send}
        disabled={busy}
        title={`E-mail ${address} a link to set their password`}
      >
        <Icon name="mail" /> {busy ? "Sending…" : sent ? "Invite again" : "Invite"}
      </button>
      {message ? (
        <span className={`text-xs ${message.tone === "ok" ? "text-emerald-700" : "text-red-600"}`} role="status">
          {message.text}
        </span>
      ) : (
        sent && <span className="text-xs text-slate-500">Invited {formatDate(sent.at)}</span>
      )}
    </span>
  );
}
