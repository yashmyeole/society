"use client";

import { useState } from "react";
import { Modal } from "@/components/Modal";
import { Alert, Field } from "@/components/ui";
import { noteLines, toggleNote } from "@/lib/accountNotes";
import { saveChanges, saveErrorMessage } from "@/lib/audit";

/** The notes printed after a year's balance sheet (accountNotes.ts). */
export function AccountNotesDialog({
  societyId,
  yearId,
  yearLabel,
  notes,
  ready,
  lastYear,
  onClose,
  onSaved,
}: {
  societyId: string;
  yearId: string;
  yearLabel: string;
  notes: string[];
  /** Sentences to choose from. */
  ready: string[];
  /** The notes of the year before, to start from. */
  lastYear: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [text, setText] = useState(notes.join("\n"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const typed = noteLines(text);
  const changed = typed.join("\n") !== notes.join("\n");

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        { [`financialYears/${yearId}/accountNotes`]: typed.length ? typed.join("\n") : null },
        {
          societyId,
          yearId,
          action: typed.length ? "update" : "delete",
          entity: "year",
          entityId: yearId,
          summary: typed.length ? `Notes to the accounts of ${yearLabel}: ${typed.length} note${typed.length === 1 ? "" : "s"}` : `Notes to the accounts of ${yearLabel} removed`,
          before: { accountNotes: notes.join("\n") || null },
          after: { accountNotes: typed.join("\n") || null },
        },
      );
      onSaved();
    } catch (err) {
      setError(saveErrorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      unsaved={changed}
      size="lg"
      title={`Notes to the accounts – ${yearLabel}`}
      description="Printed on a page of their own after the balance sheet, with places to sign."
    >
      <form onSubmit={save} className="space-y-4">
        {!notes.length && lastYear.length > 0 && !changed && (
          <Alert
            tone="info"
            action={
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setText(lastYear.join("\n"))}>
                Start with them
              </button>
            }
          >
            Last year had {lastYear.length} note{lastYear.length === 1 ? "" : "s"}. Read them again: some may have changed.
          </Alert>
        )}
        <fieldset>
          <legend className="label">Tick what is true for your society</legend>
          <div className="mt-1 space-y-2">
            {ready.map((note) => (
              <label key={note} className="flex items-start gap-2 text-sm text-slate-800">
                <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={typed.includes(note)} onChange={() => setText(toggleNote(text, note))} />
                <span>{note}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <Field
          label="The notes as they will be printed"
          htmlFor="account-notes"
          hint="One note on each line. Is there a claim, a court case or a disputed tax bill? Write who claims it, what for, and how much."
        >
          <textarea id="account-notes" rows={7} className="input" value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Back
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !changed}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
