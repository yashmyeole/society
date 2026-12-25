"use client";

import { useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { formatDate } from "@/lib/dateFormat";
import type { MemberStatement } from "@/lib/memberDues";
import {
  type StatementLink,
  buildPublicStatement,
  finishedOn,
  newStatementToken,
  statementUrl,
} from "@/lib/publicStatement";
import { normaliseSociety, paymentDetailLines } from "@/lib/society";
import { Modal } from "@/components/Modal";
import { SendButtons } from "@/components/SendButtons";
import { Icon } from "@/components/Icon";
import { Alert } from "@/components/ui";

/**
 * Share one member's statement as a link the member opens without signing
 * in. The link shows a copy made now; "Update" refreshes it, "Stop sharing"
 * deletes it.
 */
export function StatementShare({
  societyId,
  yearId,
  yearLabel,
  society,
  statement,
  location,
  link,
  contactNumber,
  email,
  canShare,
  onChanged,
}: {
  societyId: string;
  yearId: string;
  yearLabel: string;
  society: unknown;
  statement: MemberStatement;
  location: string;
  link: StatementLink | null;
  contactNumber?: string;
  email?: string;
  canShare: boolean;
  onChanged: () => void;
}) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  /** What was just done, in words: the window stays open with the link. */
  const [done, setDone] = useState("");
  const member = statement.member;
  const societyName = normaliseSociety(society).name;
  const url = link ? statementUrl(typeof window === "undefined" ? "" : window.location.origin, link.token) : "";

  /** The year is over: its statement is the balance on its last day. */
  const lastDay = finishedOn(yearLabel, Date.now());

  if (!canShare && !link) return null;

  const write = async (token: string, mode: "create" | "update") => {
    if (!user) return;
    const profile = normaliseSociety(society);
    const now = Date.now();
    const copy = buildPublicStatement({
      societyId,
      yearId,
      yearLabel,
      society: profile,
      paymentLines: paymentDetailLines(profile),
      statement,
      location,
      by: user.uid,
      now,
    });
    const record: StatementLink = { token, createdAt: link?.createdAt || now, updatedAt: now };
    setBusy(true);
    setError("");
    setDone("");
    try {
      await saveChanges(
        {
          [`publicStatements/${token}`]: copy,
          [`financialYears/${yearId}/statementLinks/${member.id}`]: record,
        },
        {
          societyId,
          yearId,
          action: mode === "create" ? "share" : "update",
          entity: "statement-link",
          entityId: member.id,
          summary: `${mode === "create" ? "Shared a statement link with" : "Updated the shared statement of"} ${member.name}${location ? ` (${location})` : ""}`,
          after: { memberId: member.id, closingDue: copy.closingDue, dueNow: copy.dueNow },
        },
      );
      setDone(
        mode === "create"
          ? `The link is ready. Copy it or send it to ${member.name}.`
          : "Updated. The link is the same, so it need not be sent again.",
      );
      onChanged();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    if (!link || !window.confirm(`Stop sharing ${member.name}'s statement? The link stops working.`)) return;
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        {
          [`publicStatements/${link.token}`]: null,
          [`financialYears/${yearId}/statementLinks/${member.id}`]: null,
        },
        {
          societyId,
          yearId,
          action: "unshare",
          entity: "statement-link",
          entityId: member.id,
          summary: `Stopped sharing the statement of ${member.name}${location ? ` (${location})` : ""}`,
        },
      );
      setOpen(false);
      onChanged();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Couldn't copy – select the link and copy it.");
    }
  };

  return (
    <>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        onClick={() => {
          setError("");
          setDone("");
          setOpen(true);
        }}
      >
        <Icon name="link" /> {link ? "Shared link" : "Share link"}
      </button>
      <Modal
        isOpen={open}
        onClose={() => setOpen(false)}
        title={`Statement link – ${member.name}`}
        description={`The member opens it on their phone without signing in${lastDay === null ? " and can pay by UPI from it" : ""}. It shows only this member's entries.`}
      >
        <div className="space-y-4">
          {done && link && <Alert tone="success">{done}</Alert>}
          {link ? (
            <>
              <div className="flex gap-2">
                <input className="input flex-1" readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="Statement link" />
                <button type="button" className="btn btn-secondary" onClick={copy}>
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
              <p className="text-sm text-slate-600">
                {lastDay === null ? (
                  <>
                    Shows the statement as on <span className="font-medium">{formatDate(link.updatedAt)}</span>. Update it after
                    adding receipts or bills.
                  </>
                ) : (
                  <>
                    Shows the balance on <span className="font-medium">{formatDate(lastDay)}</span>, the last day of FY {yearLabel}. What
                    was paid later is in the next year&apos;s statement: share that one to ask for money. Copy made on{" "}
                    {formatDate(link.updatedAt)}.
                  </>
                )}
              </p>
              <div className="flex flex-wrap gap-2">
                <SendButtons
                  className="btn btn-secondary btn-sm"
                  text={`Dear ${member.name}, your maintenance statement for FY ${yearLabel}${location ? ` (${location})` : ""}: ${url}`}
                  subject={`${societyName || "Society"} – Your maintenance statement, FY ${yearLabel}`}
                  phone={contactNumber}
                  email={email}
                />
                <a className="btn btn-ghost btn-sm" href={url} target="_blank" rel="noopener noreferrer">
                  Open
                </a>
                {canShare && (
                  <>
                    <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => write(link.token, "update")}>
                      {busy ? "Please wait…" : lastDay === null ? "Update to today" : "Update"}
                    </button>
                    <button type="button" className="btn btn-danger-ghost btn-sm" disabled={busy} onClick={stop}>
                      Stop sharing
                    </button>
                  </>
                )}
              </div>
            </>
          ) : (
            <>
              <Alert tone="info">
                Anyone who has the link can see this statement, so send it only to the member. You can stop sharing at any
                time.
              </Alert>
              <div className="flex justify-end">
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => write(newStatementToken(), "create")}>
                  {busy ? "Creating…" : "Create link"}
                </button>
              </div>
            </>
          )}
          {error && <Alert tone="danger">{error}</Alert>}
        </div>
      </Modal>
    </>
  );
}
