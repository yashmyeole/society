"use client";

import { useState } from "react";
import { DatePicker } from "@/components/DatePicker";
import { Modal } from "@/components/Modal";
import { Alert, Field } from "@/components/ui";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { type AuditorDetails, CAPACITIES, auditorDetails, udinProblem } from "@/lib/auditor";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";

const typed = (details: AuditorDetails | null) => ({
  firm: details?.firm || "",
  firmNo: details?.firmNo || "",
  name: details?.name || "",
  capacity: details?.capacity || "",
  number: details?.number || "",
  udin: details?.udin || "",
  place: details?.place || "",
  date: details?.date ? formatDate(details.date) : "",
});

/** Who audited the year: printed where the auditor signs (auditor.ts). */
export function AuditorDialog({
  societyId,
  yearId,
  yearLabel,
  auditor,
  lastYear,
  onClose,
  onSaved,
}: {
  societyId: string;
  yearId: string;
  yearLabel: string;
  auditor: AuditorDetails | null;
  /** The auditor of the year before, to start from. */
  lastYear: AuditorDetails | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState(() => typed(auditor));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const start = typed(auditor);
  const changed = (Object.keys(form) as Array<keyof typeof form>).some((key) => form[key] !== start[key]);
  const change = (value: Partial<typeof form>) => setForm((all) => ({ ...all, ...value }));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const date = parseDDMMYYYY(form.date);
    if (form.date.trim() && date === null) {
      setError("Enter the date as day/month/year, for example 15/07/2026, or leave it empty.");
      return;
    }
    const details = auditorDetails({ ...form, date });
    const problem = udinProblem(details?.udin || "");
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        { [`financialYears/${yearId}/auditor`]: details },
        {
          societyId,
          yearId,
          action: details ? "update" : "delete",
          entity: "year",
          entityId: yearId,
          summary: details
            ? `Auditor of ${yearLabel}: ${[details.name, details.firm].filter(Boolean).join(", ") || details.capacity || "details changed"}`
            : `Auditor's details of ${yearLabel} removed`,
          before: auditor,
          after: details,
        },
      );
      onSaved();
    } catch (err) {
      setError(saveErrorMessage(err));
      setBusy(false);
    }
  };

  const text = (key: Exclude<keyof typeof form, "date">, more: { list?: string; placeholder?: string } = {}) => (
    <input id={`auditor-${key}`} className="input" value={form[key]} onChange={(e) => change({ [key]: e.target.value })} {...more} />
  );

  return (
    <Modal
      isOpen
      onClose={onClose}
      unsaved={changed}
      size="lg"
      title={`Auditor of ${yearLabel}`}
      description="Printed where the auditor signs the three statements. Fill in what you know; the rest stays empty."
    >
      <form onSubmit={save} className="space-y-4">
        {!auditor && lastYear && !changed && (
          <Alert
            tone="info"
            action={
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setForm({ ...typed(lastYear), udin: "", date: "" })}>
                Same auditor
              </button>
            }
          >
            Last year it was {[lastYear.name, lastYear.firm].filter(Boolean).join(", ") || lastYear.capacity}.
          </Alert>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Auditor's name" htmlFor="auditor-name">
            {text("name")}
          </Field>
          <Field label="Who they are" htmlFor="auditor-capacity" hint="Choose one or write your own.">
            {text("capacity", { list: "auditor-capacities" })}
          </Field>
          <datalist id="auditor-capacities">
            {CAPACITIES.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <Field label="Membership or panel no." htmlFor="auditor-number" hint="A chartered accountant's membership number, or the number on the Registrar's panel.">
            {text("number")}
          </Field>
          <Field label="UDIN" htmlFor="auditor-udin" hint="Only from a chartered accountant: 18 letters and digits.">
            {text("udin")}
          </Field>
          <Field label="Firm" htmlFor="auditor-firm" hint="If the auditor signs for a firm.">
            {text("firm")}
          </Field>
          <Field label="Firm's registration no." htmlFor="auditor-firmNo">
            {text("firmNo")}
          </Field>
          <Field label="Place" htmlFor="auditor-place">
            {text("place")}
          </Field>
          <Field label="Date of the audit report">
            <DatePicker value={form.date} onChange={(date) => change({ date })} />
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
    </Modal>
  );
}
