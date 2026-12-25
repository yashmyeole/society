"use client";

import { useState } from "react";
import { DatePicker } from "@/components/DatePicker";
import { DatesIn } from "@/components/DatesIn";
import { Modal } from "@/components/Modal";
import { Alert, Field } from "@/components/ui";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { monthsLater } from "@/lib/auditRemarks";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { getFinancialYearRange } from "@/lib/memberDues";
import { type SocietyRecords, factNumber, recordPath } from "@/lib/societyRecords";
import { DATE_FIELDS, type DateRow, dateUpdates } from "@/lib/yearDates";

/** When one of the yearly dates was done, or that the society doesn't have it. */
export function DateDialog({
  societyId,
  yearId,
  label,
  row,
  records,
  onClose,
  onSaved,
}: {
  societyId: string;
  yearId: string;
  label: string;
  row: DateRow;
  records: SocietyRecords;
  onClose: () => void;
  onSaved: () => void;
}) {
  const saves = row.saves || "date";
  const fact = !["date", "report", "reply"].includes(saves);
  const before = fact ? factNumber(records.facts, saves) : row.doneOn;
  const start = { on: before ? formatDate(before) : "", ref: row.ref, notOurs: row.state === "notOurs" };
  const [form, setForm] = useState(start);
  const [now] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const change = (value: Partial<typeof form>) => setForm((all) => ({ ...all, ...value }));
  const changed = form.on !== start.on || form.ref !== start.ref || form.notOurs !== start.notOurs;
  const field = DATE_FIELDS[saves];
  // The year a day typed without one belongs to: a new policy ends a year after the old one.
  const around = saves === "insuredTill" ? monthsLater(before || now, 12) : fact ? now : row.by || now;
  const on = parseDDMMYYYY(form.on);
  const yearEnd = getFinancialYearRange(label)?.end ?? 0;
  const early = !fact && !!on && on < yearEnd && !!row.by && row.by >= yearEnd;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.notOurs) {
      if (form.on.trim() ? on === null : !start.on) {
        setError("Enter the day as day/month/year, or tick that it doesn't apply.");
        return;
      }
      if (on && on > now && saves !== "insuredTill") {
        setError("This day is still to come. Enter it when it is done.");
        return;
      }
    }
    setBusy(true);
    setError("");
    const typed = { on, ref: form.ref.trim(), notOurs: form.notOurs };
    try {
      await saveChanges(
        Object.fromEntries(Object.entries(dateUpdates(row, label, records, typed)).map(([path, value]) => [recordPath(societyId, path), value])),
        {
          societyId,
          yearId,
          action: "update",
          entity: "date",
          entityId: row.id,
          summary: `${row.what} (FY ${label}): ${form.notOurs ? "doesn't apply to the society" : on ? `${field.on.toLowerCase()} ${form.on}${typed.ref ? `, no. ${typed.ref}` : ""}` : "day taken off"}`,
          before: start,
          after: typed,
        },
      );
      onSaved();
    } catch (err) {
      setError(saveErrorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} unsaved={changed} title={row.what} description={[row.by && `By ${formatDate(row.by)}`, row.rule].filter(Boolean).join(" · ")}>
      <DatesIn day={around}>
        {/* High enough for the calendar below the first field. */}
        <form onSubmit={save} className="flex min-h-108 flex-col gap-4">
          {!form.notOurs && (
            <>
              <Field label={field.on} error={early ? `This day is before FY ${label} ended. Is the year right?` : undefined}>
                <DatePicker value={form.on} onChange={(on) => change({ on })} />
              </Field>
              {field.ref && (
                <Field label={field.ref} htmlFor="date-ref">
                  <input id="date-ref" className="input" value={form.ref} onChange={(e) => change({ ref: e.target.value })} />
                </Field>
              )}
            </>
          )}
          <label className="flex cursor-pointer items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={form.notOurs} onChange={(e) => change({ notOurs: e.target.checked })} />
            This doesn&apos;t apply to our society
          </label>
          {error && <Alert tone="danger">{error}</Alert>}
          <div className="mt-auto flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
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
