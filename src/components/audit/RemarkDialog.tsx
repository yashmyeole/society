"use client";

import { useState } from "react";
import { DatePicker } from "@/components/DatePicker";
import { DatesIn } from "@/components/DatesIn";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { Alert, Field } from "@/components/ui";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { PARTS, type ReadyRemark, remarkNumber, replyHint } from "@/lib/auditRemarks";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { financialYearChoices } from "@/lib/format";
import { getFinancialYearRange } from "@/lib/memberDues";
import { type AuditRemark, type RemarkState, REMARK_STATES, newRecord, recordPath } from "@/lib/societyRecords";
import { changedPaths } from "@/lib/updatePaths";

const STATES = Object.keys(REMARK_STATES) as RemarkState[];

const typed = (remark: AuditRemark | null, year: string) => ({
  year: remark?.year || year,
  part: remark?.part || "",
  number: remark?.number || "",
  remark: remark?.remark || "",
  reply: remark?.reply || "",
  doneOn: remark?.doneOn ? formatDate(remark.doneOn) : "",
  proof: remark?.proof || "",
  auditorSays: remark?.auditorSays || "",
  state: remark?.state || ("open" as RemarkState),
});

/** One remark of an auditor with the society's reply. */
export function RemarkDialog({
  societyId,
  yearId,
  yearLabel,
  remark,
  ready,
  onClose,
  onSaved,
}: {
  societyId: string;
  yearId: string;
  /** A new remark is about the audit of this year unless another one is chosen. */
  yearLabel: string;
  remark: AuditRemark | null;
  ready: ReadyRemark[];
  onClose: () => void;
  onSaved: (text: string) => void;
}) {
  const start = typed(remark, yearLabel);
  const [form, setForm] = useState(start);
  const [readyId, setReadyId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const change = (value: Partial<typeof form>) => setForm((all) => ({ ...all, ...value }));
  const doneOn = parseDDMMYYYY(form.doneOn);
  const changed = (Object.keys(form) as Array<keyof typeof form>).some((key) => form[key] !== start[key]);
  const years = financialYearChoices([]).map((y) => y.label);
  if (!years.includes(form.year)) years.unshift(form.year);
  const hint = replyHint({ reply: form.reply, doneOn });

  const startFrom = (id: string) => {
    const [next, last] = [id, readyId].map((key) => ready.find((r) => r.id === key));
    // What was typed stays; what came from another ready remark makes room.
    const free = (key: "part" | "remark" | "reply") => (!form[key].trim() || form[key] === last?.[key] ? next?.[key] || "" : form[key]);
    change({ part: free("part"), remark: free("remark"), reply: free("reply") });
    setReadyId(id);
  };

  const write = async (next: Omit<AuditRemark, "id"> | null) => {
    setBusy(true);
    setError("");
    const id = remark?.id || newRecord();
    const name = `${remarkNumber(next || remark || form)} of FY ${(next || form).year}`.trim();
    const said = !next ? "removed" : remark ? "changed" : "added";
    try {
      await saveChanges(
        remark && next ? changedPaths(recordPath(societyId, "remarks", id), { ...remark, id: undefined }, next) : { [recordPath(societyId, "remarks", id)]: next },
        {
          societyId,
          yearId,
          action: !next ? "delete" : remark ? "update" : "create",
          entity: "audit",
          entityId: id,
          summary: `Auditor's remark ${name} ${said}: ${(next || remark || form).remark.slice(0, 120)}`,
          before: remark,
          after: next,
        },
      );
      onSaved(`Remark ${name} ${said}.`);
    } catch (err) {
      setError(saveErrorMessage(err));
      setBusy(false);
    }
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.remark.trim()) {
      setError("Type what the auditor wrote.");
      return;
    }
    if (form.doneOn.trim() && doneOn === null) {
      setError("Enter the day it was done as day/month/year, for example 04/09/2026, or leave it empty.");
      return;
    }
    write({
      year: form.year,
      part: form.part,
      number: form.number.trim(),
      remark: form.remark.trim(),
      reply: form.reply.trim(),
      doneOn,
      proof: form.proof.trim(),
      auditorSays: form.auditorSays.trim(),
      state: form.state,
    });
  };

  const area = (key: "remark" | "reply" | "auditorSays", rows: number) => (
    <textarea id={`remark-${key}`} className="input" rows={rows} value={form[key]} onChange={(e) => change({ [key]: e.target.value })} />
  );

  return (
    <Modal isOpen onClose={onClose} unsaved={changed} size="lg" title={remark ? "Auditor's remark" : "Add a remark of the auditor"} description="One remark at a time, as it stands in the audit report.">
      <DatesIn day={getFinancialYearRange(form.year)?.end ?? 0}>
        <form onSubmit={save} className="space-y-4">
          {!start.reply && (
            <Field label="Often asked" htmlFor="remark-ready" hint="Choose one to start from: the words and a reply to complete are filled in. Or leave it and type.">
              <select id="remark-ready" className="input" value={readyId} onChange={(e) => startFrom(e.target.value)}>
                <option value="">None of these</option>
                {ready.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Audit of" htmlFor="remark-year">
              <select id="remark-year" className="input" value={form.year} onChange={(e) => change({ year: e.target.value })}>
                {years.map((year) => (
                  <option key={year} value={year}>
                    FY {year}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Part of the report" htmlFor="remark-part">
              <select id="remark-part" className="input" value={form.part} onChange={(e) => change({ part: e.target.value })}>
                <option value="">Not given</option>
                {Object.entries(PARTS).map(([part, name]) => (
                  <option key={part} value={part}>
                    {name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Number" htmlFor="remark-number">
              <input id="remark-number" className="input" value={form.number} onChange={(e) => change({ number: e.target.value })} />
            </Field>
          </div>
          <Field label="What the auditor wrote" htmlFor="remark-remark" required>
            {area("remark", 3)}
          </Field>
          <Field label="The society's reply" htmlFor="remark-reply" hint={hint || "Good: it says what was done, and when."}>
            {area("reply", 4)}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Done on">
              <DatePicker value={form.doneOn} onChange={(value) => change({ doneOn: value })} />
            </Field>
            <Field label="Is it put right?" hint={doneOn && form.state !== "closed" ? "Choose “Put right” when nothing is left to do." : undefined}>
              <div className="segmented" role="group" aria-label="Is it put right?">
                {STATES.map((state) => (
                  <button key={state} type="button" aria-pressed={form.state === state} onClick={() => change({ state })}>
                    {REMARK_STATES[state]}
                  </button>
                ))}
              </div>
            </Field>
          </div>
          <Field label="Paper that shows it" htmlFor="remark-proof" hint="For example: Receipt no. 214, Policy no. 77.">
            <input id="remark-proof" className="input" value={form.proof} onChange={(e) => change({ proof: e.target.value })} />
          </Field>
          <Field label="What the auditor said to the reply" htmlFor="remark-auditorSays" hint="When the reply has come back.">
            {area("auditorSays", 2)}
          </Field>
          {error && <Alert tone="danger">{error}</Alert>}
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            {remark && (
              <button
                type="button"
                className="btn btn-ghost sm:mr-auto"
                disabled={busy}
                onClick={() => window.confirm("Delete this remark and its reply? If it is put right, keep it: the register shows it.") && write(null)}
              >
                <Icon name="trash" /> Delete
              </button>
            )}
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
