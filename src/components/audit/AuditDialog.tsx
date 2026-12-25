"use client";

import { useState } from "react";
import { DatePicker } from "@/components/DatePicker";
import { DatesIn } from "@/components/DatesIn";
import { Modal } from "@/components/Modal";
import { Alert, Field } from "@/components/ui";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { replyDue } from "@/lib/auditRemarks";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { getFinancialYearRange } from "@/lib/memberDues";
import { type AuditOfYear, type SocietyRecords, recordPath, yearKey } from "@/lib/societyRecords";
import { changedPaths } from "@/lib/updatePaths";

const DATES = ["reportOn", "sentOn", "placedOn"] as const;

const typed = (audit: AuditOfYear) => ({
  reportOn: audit.reportOn ? formatDate(audit.reportOn) : "",
  grade: audit.grade,
  resolution: audit.resolution,
  sentOn: audit.sentOn ? formatDate(audit.sentOn) : "",
  ack: audit.ack,
  placedOn: audit.placedOn ? formatDate(audit.placedOn) : "",
  auditor: audit.auditor,
});

/** The audit of one year: the date on the report, and what became of the reply. */
export function AuditDialog({
  societyId,
  yearId,
  label,
  audit,
  askAuditor,
  records,
  onClose,
  onSaved,
}: {
  societyId: string;
  /** The year on screen, for the activity log. */
  yearId: string;
  /** The year that was audited. */
  label: string;
  audit: AuditOfYear;
  /** Final accounts can't say who audited it: a locked year, or one that isn't in the app. */
  askAuditor: boolean;
  records: SocietyRecords;
  onClose: () => void;
  onSaved: () => void;
}) {
  const start = typed(audit);
  const [form, setForm] = useState(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const change = (value: Partial<typeof form>) => setForm((all) => ({ ...all, ...value }));
  const changed = (Object.keys(form) as Array<keyof typeof form>).some((key) => form[key] !== start[key]);
  const end = getFinancialYearRange(label)?.end ?? 0;
  const reportOn = parseDDMMYYYY(form.reportOn);
  const sentOn = parseDDMMYYYY(form.sentOn);
  // The reply goes to the first general meeting after it was sent.
  const meeting = sentOn && records.meetings.filter((m) => (m.kind === "agm" || m.kind === "sgm") && m.date >= sentOn).at(-1);
  const resolutions = records.meetings
    .filter((m) => m.kind === "committee" && m.date >= (reportOn || end))
    .flatMap((m) => m.decisions.filter((d) => d.no.trim()).map((d) => ({ value: `No. ${d.no.trim().replace(/^no\.?\s*/i, "")} of ${formatDate(m.date)}`, text: d.text })));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (DATES.some((key) => form[key].trim() && parseDDMMYYYY(form[key]) === null)) {
      setError("Enter a date as day/month/year, for example 20/07/2026, or leave it empty.");
      return;
    }
    setBusy(true);
    setError("");
    const filled = Object.values(form).some((value) => value.trim());
    // Empty fields go, so a record with nothing left in it goes with them.
    const next = {
      reportOn,
      grade: form.grade || null,
      resolution: form.resolution.trim() || null,
      sentOn,
      ack: form.ack.trim() || null,
      placedOn: parseDDMMYYYY(form.placedOn),
      auditor: form.auditor.trim() || null,
    };
    const was = Object.fromEntries(Object.entries(audit).map(([key, value]) => [key, value || null]));
    try {
      await saveChanges(
        changedPaths(recordPath(societyId, "audits", yearKey(label)), was, next),
        {
          societyId,
          yearId,
          action: filled ? "update" : "delete",
          entity: "audit",
          entityId: yearKey(label),
          summary: filled
            ? `Audit of FY ${label}: ${[reportOn && `report of ${form.reportOn}`, form.grade && `class ${form.grade}`, sentOn && `reply sent on ${form.sentOn}`].filter(Boolean).join(", ") || "details changed"}`
            : `Details of the audit of FY ${label} removed`,
          before: records.audits[yearKey(label)] || null,
          after: filled ? next : null,
        },
      );
      onSaved();
    } catch (err) {
      setError(saveErrorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} unsaved={changed} size="lg" title={`Audit of FY ${label}`} description="Fill in what you know now; the rest can wait until the reply has gone out.">
      <DatesIn day={end}>
        <form onSubmit={save} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Date on the audit report"
              hint={reportOn ? `The reply is due by ${formatDate(replyDue(reportOn))}.` : "The reply is due three months from this day."}
              error={reportOn && reportOn < end ? `This day is before FY ${label} ended. Is the year right?` : undefined}
            >
              <DatePicker value={form.reportOn} onChange={(value) => change({ reportOn: value })} />
            </Field>
            <Field label="Class the auditor gave" htmlFor="audit-grade">
              <select id="audit-grade" className="input" value={form.grade} onChange={(e) => change({ grade: e.target.value })}>
                <option value="">Not entered</option>
                {["A", "B", "C", "D"].map((grade) => (
                  <option key={grade}>{grade}</option>
                ))}
              </select>
            </Field>
            {askAuditor && (
              <div className="sm:col-span-2">
                <Field label="Auditor" htmlFor="audit-auditor" hint="Name, and membership or panel number.">
                  <input id="audit-auditor" className="input" value={form.auditor} onChange={(e) => change({ auditor: e.target.value })} />
                </Field>
              </div>
            )}
            <Field label="Committee's resolution on the reply" htmlFor="audit-resolution" hint="Number and date of the meeting that approved it, for example No. 4 of 12/09/2026.">
              <input id="audit-resolution" className="input" list="audit-resolutions" value={form.resolution} onChange={(e) => change({ resolution: e.target.value })} />
              <datalist id="audit-resolutions">
                {resolutions.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.text}
                  </option>
                ))}
              </datalist>
            </Field>
            <Field label="Reply (Form O) sent on">
              <DatePicker value={form.sentOn} onChange={(value) => change({ sentOn: value })} />
            </Field>
            <Field label="Acknowledgement" htmlFor="audit-ack" hint="The number on the stamped copy or on the portal's receipt.">
              <input id="audit-ack" className="input" value={form.ack} onChange={(e) => change({ ack: e.target.value })} />
            </Field>
            <Field
              label="Placed before the general body on"
              hint={
                meeting && !form.placedOn ? (
                  <button type="button" className="link" onClick={() => change({ placedOn: formatDate(meeting.date) })}>
                    It was the meeting of {formatDate(meeting.date)}
                  </button>
                ) : (
                  "The next general meeting after the reply was sent."
                )
              }
            >
              <DatePicker value={form.placedOn} onChange={(value) => change({ placedOn: value })} />
            </Field>
          </div>
          {error && <Alert tone="danger">{error}</Alert>}
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Back
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      </DatesIn>
    </Modal>
  );
}
