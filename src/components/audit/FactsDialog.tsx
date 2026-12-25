"use client";

import { useState } from "react";
import { DatePicker } from "@/components/DatePicker";
import { Modal } from "@/components/Modal";
import { Alert, Field } from "@/components/ui";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { formatDate } from "@/lib/dateFormat";
import { readFacts, typedFacts } from "@/lib/factsForm";
import { FACT_GROUPS, type FactField, type SocietyRecords, factNumber, recordPath } from "@/lib/societyRecords";
import { changedPaths } from "@/lib/updatePaths";
import { keepFireDay } from "@/lib/yearDates";

/**
 * What the auditor's forms and the registers need and no entry says:
 * registration, title, insurance, committee. Typed once, and looked through
 * each April; saving keeps the day it was looked through.
 */
export function FactsDialog({
  societyId,
  yearId,
  label,
  records,
  onClose,
  onSaved,
}: {
  societyId: string;
  yearId: string;
  /** The year on screen. */
  label: string;
  records: SocietyRecords;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { facts } = records;
  const [start] = useState(() => typedFacts(facts));
  const [form, setForm] = useState(start);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const changed = Object.keys(form).some((key) => form[key] !== start[key]);
  const checkedOn = factNumber(facts, "checkedOn");

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const read = readFacts(form, facts);
    const wrong = Object.keys(read.problems);
    setProblems(read.problems);
    if (wrong.length) {
      // Not focused: a date would open its calendar over the message.
      document.getElementById(`fact-${wrong[0]}`)?.scrollIntoView({ block: "center" });
      return;
    }
    setBusy(true);
    setError("");
    const after = { ...read.facts, checkedOn: Date.now() };
    try {
      await saveChanges(
        {
          ...changedPaths(recordPath(societyId, "facts"), facts, after),
          ...Object.fromEntries(Object.entries(keepFireDay(records, label, factNumber(after, "fireOn"))).map(([path, value]) => [recordPath(societyId, path), value])),
        },
        {
          societyId,
          yearId,
          action: "update",
          entity: "society",
          entityId: "facts",
          summary: changed ? "Facts about the society changed" : "Facts about the society looked through: nothing to change",
          before: facts,
          after,
        },
      );
      onSaved();
    } catch (err) {
      setError(saveErrorMessage(err));
      setBusy(false);
    }
  };

  const control = ({ key, kind, options, placeholder }: FactField) => {
    const id = `fact-${key}`;
    const set = (value: string) => setForm((all) => ({ ...all, [key]: value }));
    if (kind === "date") return <DatePicker value={form[key]} onChange={set} className="w-full" />;
    if (kind === "lines")
      return <textarea id={id} rows={Math.max(3, form[key].split("\n").length + 1)} className="input" value={form[key]} placeholder={placeholder} onChange={(e) => set(e.target.value)} />;
    if (kind === "choice")
      return (
        <select id={id} className="input" value={form[key]} onChange={(e) => set(e.target.value)}>
          <option value="">Not known yet</option>
          {options?.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      );
    return (
      <input
        id={id}
        className="input"
        inputMode={kind === "text" ? undefined : "decimal"}
        value={form[key]}
        placeholder={placeholder}
        onChange={(e) => set(e.target.value)}
      />
    );
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      unsaved={changed}
      size="lg"
      title="Facts about the society"
      description={`Typed once, then used in the auditor's forms and the registers. Look through them each April${checkedOn ? ` (last on ${formatDate(checkedOn)})` : ""}; leave empty what you don't know.`}
    >
      <form onSubmit={save} noValidate className="space-y-7">
        {FACT_GROUPS.map((group) => (
          <fieldset key={group.title}>
            <legend className="font-semibold text-slate-900">{group.title}</legend>
            {group.description && <p className="text-sm text-slate-500">{group.description}</p>}
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              {group.fields.map((field) => (
                <div key={field.key} className={field.kind === "lines" ? "sm:col-span-2" : ""}>
                  <Field label={field.label} htmlFor={`fact-${field.key}`} hint={field.hint} error={problems[field.key]}>
                    {control(field)}
                  </Field>
                </div>
              ))}
            </div>
          </fieldset>
        ))}
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Back
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Saving…" : changed || !checkedOn ? "Save" : "Looked through: all correct"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
