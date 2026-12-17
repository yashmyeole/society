"use client";

import { useState } from "react";
import { useAuth } from "@/context/AuthContext";
import {
  type Invite,
  type Role,
  type SharedRole,
  ROLE_HINTS,
  ROLE_LABELS,
  emailKey,
  invitesOf,
  isShareableEmail,
} from "@/lib/access";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { formatDate } from "@/lib/dateFormat";
import { invitationContinueUrl, invitationErrorMessage, sendInvitation } from "@/lib/invitations";
import { postLabel } from "@/lib/posts";
import { Modal } from "@/components/Modal";
import { Icon } from "@/components/Icon";
import { Alert, Field } from "@/components/ui";

/**
 * Who can open the society: the admin (owner), office bearers who keep the
 * books (editors) and committee members or the auditor who only look
 * (viewers). Posts set in Members give access by themselves; this card adds
 * people without a flat, like the auditor. Only the admin shares, and sharing
 * e-mails them the link to set their password (accounts are by invitation).
 */
export function SharingCard({
  societyId,
  societyName,
  society,
  role,
  onChanged,
}: {
  societyId: string;
  societyName: string;
  society: { userId?: string; invites?: Record<string, Partial<Invite>> } | null;
  role: Role | null;
  onChanged: () => void;
}) {
  const { user } = useAuth();
  const canManage = role === "owner";
  const invites = invitesOf(society);
  const [form, setForm] = useState<{ email: string; role: SharedRole; existing: boolean } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState("");

  /** E-mails the link to set a password, and notes when it went. */
  const emailInvitation = async (email: string) => {
    const key = emailKey(email);
    setSending(key);
    setNotice("");
    try {
      const result = await sendInvitation(email, invitationContinueUrl());
      const at = Date.now();
      await saveChanges(
        { [`societies/${societyId}/invites/${key}/emailedAt`]: at },
        {
          societyId,
          action: "invite",
          entity: "access",
          entityId: key,
          summary: `Invited ${email} to sign in`,
          after: { emailedAt: at },
        },
      ).catch((err) => console.error("Couldn't note the invitation:", err));
      setNotice(
        `Invitation e-mailed to ${email}${result === "existing" ? " (they already had an account)" : ""}. They set a password from the link, then sign in.`,
      );
      onChanged();
    } catch (err) {
      setNotice(`${email}: ${invitationErrorMessage(err)}`);
    } finally {
      setSending("");
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form || !user) return;
    const email = form.email.trim().toLowerCase();
    if (!isShareableEmail(email)) {
      setError("Enter a valid email address.");
      return;
    }
    if (email === (user.email || "").toLowerCase()) {
      setError("That is your own email – you already own this society.");
      return;
    }
    const key = emailKey(email);
    const before = society?.invites?.[key] || null;
    const invite = { email, role: form.role, invitedAt: Date.now(), invitedBy: user.uid };
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        {
          [`societies/${societyId}/invites/${key}`]: invite,
          [`userInvites/${key}/${societyId}`]: { role: form.role, societyName, invitedAt: invite.invitedAt },
        },
        {
          societyId,
          action: "share",
          entity: "access",
          entityId: key,
          summary: `${before ? "Changed access of" : "Shared the society with"} ${email}: ${ROLE_LABELS[form.role]}`,
          before,
          after: invite,
        },
      );
      setForm(null);
      onChanged();
      if (!form.existing) await emailInvitation(email);
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (invite: Invite) => {
    if (!window.confirm(`Stop sharing this society with ${invite.email}?`)) return;
    const key = emailKey(invite.email);
    try {
      await saveChanges(
        {
          [`societies/${societyId}/invites/${key}`]: null,
          [`userInvites/${key}/${societyId}`]: null,
        },
        {
          societyId,
          action: "unshare",
          entity: "access",
          entityId: key,
          summary: `Stopped sharing the society with ${invite.email}`,
          before: invite,
        },
      );
      onChanged();
    } catch (err) {
      alert(saveErrorMessage(err));
    }
  };

  return (
    <section className="card mb-6 p-4 sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-slate-900">People with access</h2>
          <p className="mt-0.5 text-sm text-slate-500">
            Posts set in Members (Chairman, Secretary, Treasurer, committee) give access by themselves. Share here with
            people who have no flat, like the auditor. Every change is kept in Activity.
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            className="btn btn-secondary btn-sm self-start"
            onClick={() => {
              setError("");
              setForm({ email: "", role: "viewer", existing: false });
            }}
          >
            <Icon name="plus" /> Share
          </button>
        )}
      </div>
      <ul className="mt-4 divide-y divide-slate-100 text-sm">
        <li className="flex items-center justify-between gap-3 py-2">
          <span className="font-medium text-slate-900">{role === "owner" ? "You" : "Admin"}</span>
          <span className="text-slate-500">{ROLE_LABELS.owner}</span>
        </li>
        {invites.map((invite) => (
          <li key={invite.email} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0">
              <span className="block truncate text-slate-900">
                {invite.email}
                {user?.email && invite.email === user.email.toLowerCase() ? " (you)" : ""}
              </span>
              {canManage && (
                <span className="block text-xs text-slate-500">
                  {invite.emailedAt ? `Invitation e-mailed ${formatDate(invite.emailedAt)}` : "No invitation e-mailed yet"}
                </span>
              )}
            </span>
            <span className="flex shrink-0 items-center gap-1">
              <span className="text-slate-500">
                {invite.post ? `${postLabel(invite.post)} · ` : ""}
                {ROLE_LABELS[invite.role]}
              </span>
              {canManage && (
                <button
                  type="button"
                  className="btn btn-ghost btn-icon btn-sm"
                  aria-label={`E-mail ${invite.email} the invitation`}
                  title="E-mail the link to set a password"
                  disabled={sending === emailKey(invite.email)}
                  onClick={() => emailInvitation(invite.email)}
                >
                  <Icon name="mail" />
                </button>
              )}
              {canManage && !invite.post && (
                <>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    aria-label={`Change access of ${invite.email}`}
                    onClick={() => {
                      setError("");
                      setForm({ email: invite.email, role: invite.role, existing: true });
                    }}
                  >
                    <Icon name="edit" />
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger-ghost btn-icon btn-sm"
                    aria-label={`Stop sharing with ${invite.email}`}
                    onClick={() => remove(invite)}
                  >
                    <Icon name="trash" />
                  </button>
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
      {invites.length === 0 && canManage && (
        <p className="mt-1 text-xs text-slate-500">Only you can open this society.</p>
      )}
      {invites.some((i) => i.post) && canManage && (
        <p className="mt-1 text-xs text-slate-500">Access from a post changes with the post, in Members.</p>
      )}
      {notice && (
        <div className="mt-3">
          <Alert tone="info">{notice}</Alert>
        </div>
      )}

      <Modal
        isOpen={form !== null}
        onClose={() => setForm(null)}
        title={form?.existing ? "Change access" : "Share this society"}
        description={
          form?.existing
            ? "Change what they can do."
            : "We e-mail them a link to set their password; then they sign in with this address. Nobody can make an account without an invitation."
        }
      >
        {form && (
          <form onSubmit={save} className="space-y-4">
            <Field label="Email" htmlFor="share-email" required>
              <input
                id="share-email"
                type="email"
                className="input"
                value={form.email}
                disabled={form.existing}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="treasurer@example.com"
              />
            </Field>
            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm font-medium text-slate-700">They can</legend>
              {(["editor", "viewer"] as SharedRole[]).map((r) => (
                <label
                  key={r}
                  className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${
                    form.role === r ? "border-blue-500 bg-blue-50" : "border-slate-200"
                  }`}
                >
                  <input
                    type="radio"
                    name="share-role"
                    className="mt-1"
                    checked={form.role === r}
                    onChange={() => setForm({ ...form, role: r })}
                  />
                  <span>
                    <span className="block text-sm font-medium text-slate-900">{ROLE_LABELS[r]}</span>
                    <span className="block text-xs text-slate-600">{ROLE_HINTS[r]}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            {error && <Alert tone="danger">{error}</Alert>}
            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <button type="button" className="btn btn-secondary" onClick={() => setForm(null)}>
                Back
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Saving…" : form.existing ? "Save" : "Share and invite"}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </section>
  );
}
