"use client";

import { useState } from "react";
import { DatePicker } from "@/components/DatePicker";
import { DatesIn } from "@/components/DatesIn";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { Alert, Field } from "@/components/ui";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { financialYearLabel } from "@/lib/brs";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { yearLabelBefore } from "@/lib/format";
import {
  agendaMatters,
  daysNeeded,
  isGeneral,
  meetingName,
  minutesOf,
  nextDecisionNo,
  noticeBy,
  noticeCheck,
  quorumOf,
  theMeeting,
  usualAgenda,
} from "@/lib/meetingPapers";
import { getFinancialYearRange } from "@/lib/memberDues";
import { isCurrent } from "@/lib/registers";
import { MEETING_KINDS, type Meeting, type MeetingKind, type SocietyRecords, factNumber, newRecord, recordPath, yearOfAccounts } from "@/lib/societyRecords";
import { changedPaths } from "@/lib/updatePaths";
import type { YearMember } from "@/lib/useYearData";

interface DecisionRow {
  key: string;
  /** null: the number suggested for it. */
  no: string | null;
  text: string;
  amount: string;
}

const emptyRow = (): DecisionRow => ({ key: newRecord(), no: null, text: "", amount: "" });

/** One meeting: what calls it, and afterwards who came and what was decided. */
export function MeetingDialog({
  societyId,
  yearId,
  yearLabel,
  meeting,
  kind = "committee",
  accountsOf = "",
  around,
  records,
  members,
  onClose,
  onSaved,
}: {
  societyId: string;
  yearId: string;
  yearLabel: string;
  /** null: a new one, of the kind given. */
  meeting: Meeting | null;
  kind?: MeetingKind;
  /** A new annual one opened for the accounts of this year. */
  accountsOf?: string;
  /** A day near it: dates typed as "20/9" are completed to its financial year. */
  around: number;
  records: SocietyRecords;
  members: YearMember[];
  onClose: () => void;
  onSaved: (note: string) => void;
}) {
  const [now] = useState(() => Date.now());
  const [start] = useState(() => ({
    kind: meeting?.kind || kind,
    date: meeting?.date ? formatDate(meeting.date) : "",
    // "": of the year before its day.
    accountsOf: meeting ? meeting.accountsOf : accountsOf,
    // null: as it was the last time.
    time: meeting ? meeting.time : null,
    place: meeting ? meeting.place : null,
    noticeOn: meeting?.noticeOn ? formatDate(meeting.noticeOn) : "",
    agenda: meeting?.agenda || "",
    present: meeting?.present === null || meeting?.present === undefined ? "" : String(meeting.present),
    decisions: meeting?.decisions.length
      ? meeting.decisions.map((d): DecisionRow => ({ key: newRecord(), no: d.no, text: d.text, amount: d.amount ? String(d.amount) : "" }))
      : [emptyRow()],
    note: meeting?.note || "",
  }));
  const [form, setForm] = useState<Omit<typeof start, "time" | "place"> & { time: string | null; place: string | null }>(start);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const change = (value: Partial<typeof form>) => setForm((all) => ({ ...all, ...value }));

  const last = records.meetings.find((m) => m.kind === form.kind && m.date <= now);
  const time = form.time ?? last?.time ?? "";
  const place = form.place ?? last?.place ?? "";
  const date = parseDDMMYYYY(form.date);
  const noticeOn = parseDDMMYYYY(form.noticeOn);
  const called = { kind: form.kind, date: date ?? around, agenda: form.agenda, accountsOf: form.accountsOf };
  const general = isGeneral(form.kind);

  const year = date && financialYearLabel(date);
  const sameYear = (a: string, b: string) => getFinancialYearRange(a)?.start === getFinancialYearRange(b)?.start;
  /** The last ones: a society behind with its audit takes up older accounts. */
  const accountYears = [0, 1, 2, 3, 4, 5].reduce<string[]>((years, back) => [...years, back ? yearLabelBefore(years[back - 1]) : yearOfAccounts({ date: called.date })], []);
  if (!accountYears.some((y) => sameYear(y, yearOfAccounts(called)))) accountYears.push(yearOfAccounts(called));
  const onAccounts = accountYears.find((y) => sameYear(y, yearOfAccounts(called))) || accountYears[0];
  /** Not on this page: in another year, and not the annual meeting on this year's accounts. */
  const elsewhere = !!year && !sameYear(year, yearLabel) && !(form.kind === "agm" && sameYear(onAccounts, yearLabel));
  const by = date && noticeBy(called);
  const notice = noticeCheck({ ...called, date: date ?? 0, noticeOn: date ? noticeOn : null });
  const count = members.filter((m) => isCurrent(m, called.date)).length;
  const ready = usualAgenda(form.kind, called.date, factNumber(records.facts, "electedOn"), form.accountsOf);
  /** Who came and what was decided is asked once the day is here. */
  const held = (!!date && date <= now) || [form.present, form.note, ...form.decisions.flatMap((row) => [row.text, row.amount])].some((typed) => typed.trim());

  // Numbers left as suggested run on from the row above.
  const numbers = form.decisions.reduce<string[]>((list, row) => {
    const typed = list.map((no) => ({ no }));
    return [...list, row.no ?? nextDecisionNo(called, typed, records.meetings.filter((m) => m.id !== meeting?.id))];
  }, []);
  const changeRow = (key: string, value: Partial<DecisionRow>) => change({ decisions: form.decisions.map((row) => (row.key === key ? { ...row, ...value } : row)) });
  const wordless = (row: DecisionRow) => !row.text.trim() && Number(row.amount) > 0;

  const dateProblem = checked && !date ? "Enter the date of the meeting (dd/mm/yyyy)." : undefined;
  const noticeProblem = form.noticeOn.trim() && !noticeOn ? "Write it as dd/mm/yyyy." : notice && !notice.ok ? notice.text : undefined;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setChecked(true);
    if (!date || (form.noticeOn.trim() && !noticeOn) || form.decisions.some(wordless)) {
      setError("Please look at the boxes marked in red.");
      return;
    }
    const record: Omit<Meeting, "id"> = {
      kind: form.kind,
      date,
      accountsOf: form.kind === "agm" ? onAccounts : "",
      time: time.trim(),
      place: place.trim(),
      noticeOn,
      present: form.present.trim() ? Math.round(Number(form.present)) : null,
      agenda: agendaMatters(form.agenda).join("\n"),
      decisions: form.decisions
        .map((row, i) => ({ no: numbers[i].trim(), text: row.text.trim(), amount: Number(row.amount) || null }))
        .filter((d) => d.text),
      note: form.note.trim(),
    };
    const id = meeting?.id || newRecord();
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        meeting ? changedPaths(recordPath(societyId, "meetings", id), { ...meeting, id: undefined }, record) : { [recordPath(societyId, "meetings", id)]: record },
        {
          societyId,
          yearId,
          action: meeting ? "update" : "create",
          entity: "meeting",
          entityId: id,
          summary: `${meeting ? "Changed" : "Added"} ${theMeeting(record)}`,
          before: meeting,
          after: record,
        },
      );
      onSaved(`Saved: ${meetingName(record)}.${elsewhere ? ` It is listed in FY ${year}.` : ""}`);
    } catch (err) {
      setError(saveErrorMessage(err));
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!meeting || !window.confirm(`Delete ${theMeeting(meeting)}, with its agenda and decisions?`)) return;
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        { [recordPath(societyId, "meetings", meeting.id)]: null },
        { societyId, yearId, action: "delete", entity: "meeting", entityId: meeting.id, summary: `Deleted ${theMeeting(meeting)}`, before: meeting, after: null },
      );
      onSaved(`Deleted: ${meetingName(meeting)}`);
    } catch (err) {
      setError(saveErrorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} size="lg" unsaved={JSON.stringify(form) !== JSON.stringify(start)} title={meeting ? "Change the meeting" : "Add a meeting"}>
      <DatesIn day={called.date}>
        <form onSubmit={save} className="space-y-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="What kind of meeting" htmlFor="meeting-kind">
              <select id="meeting-kind" className="input" value={form.kind} onChange={(e) => change({ kind: e.target.value as MeetingKind })}>
                {Object.entries(MEETING_KINDS).map(([value, name]) => (
                  <option key={value} value={value}>
                    {name}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label="Date"
              required
              error={dateProblem}
              hint={elsewhere && `This day is in FY ${year}: the meeting is listed there.`}
            >
              <DatePicker value={form.date} onChange={(value) => change({ date: value })} />
            </Field>
            {form.kind === "agm" && (
              <Field label="On the accounts of" htmlFor="meeting-accounts">
                <select id="meeting-accounts" className="input" value={onAccounts} onChange={(e) => change({ accountsOf: e.target.value })}>
                  {accountYears.map((label) => (
                    <option key={label} value={label}>
                      FY {label}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label="Time" htmlFor="meeting-time" hint={time.trim() && minutesOf(time) === null ? "Add am or pm, for example 10.30 am." : undefined}>
              <input id="meeting-time" className="input" placeholder="e.g. 10.30 am" value={time} onChange={(e) => change({ time: e.target.value })} />
            </Field>
            <Field label="Place" htmlFor="meeting-place">
              <input id="meeting-place" className="input" placeholder="e.g. Society's office" value={place} onChange={(e) => change({ place: e.target.value })} />
            </Field>
            <Field
              label="Notice given on"
              error={noticeProblem}
              hint={by ? (notice?.ok ? `${notice.text}.` : `At the latest on ${formatDate(by)}: ${daysNeeded(called)} clear days before the meeting.`) : undefined}
            >
              <DatePicker value={form.noticeOn} onChange={(value) => change({ noticeOn: value })} />
            </Field>
          </div>

          <Field label="Agenda" htmlFor="meeting-agenda" hint="One matter a line. The notice numbers them.">
            {ready.length > 0 && !form.agenda.trim() && (
              <button type="button" className="btn btn-secondary btn-sm mb-2" onClick={() => change({ agenda: ready.join("\n") })}>
                <Icon name="plus" /> Put in the usual agenda
              </button>
            )}
            <textarea
              id="meeting-agenda"
              className="input"
              rows={form.agenda.trim() ? Math.min(12, form.agenda.split("\n").length + 2) : 3}
              value={form.agenda}
              onChange={(e) => change({ agenda: e.target.value })}
            />
          </Field>

          {held ? (
            <fieldset className="space-y-4 border-t border-slate-200 pt-4">
              <legend className="float-left mb-3 w-full font-semibold text-slate-900">After the meeting</legend>
              <div className="clear-both grid gap-4 sm:grid-cols-2">
                <Field label="Members present" htmlFor="meeting-present" hint={general && count ? `The quorum is ${quorumOf(called, count)} of ${count} members.` : undefined}>
                  <input
                    id="meeting-present"
                    type="number"
                    inputMode="numeric"
                    min="0"
                    step="1"
                    className="input"
                    value={form.present}
                    onChange={(e) => change({ present: e.target.value })}
                  />
                </Field>
              </div>
              <div>
                <p className="label">Decisions</p>
                <ul className="space-y-3">
                  {form.decisions.map((row, i) => (
                    <li key={row.key} className="rounded-lg border border-slate-200 p-3">
                      <div className="flex gap-3">
                        <div className="w-20 shrink-0">
                          <Field label="Number" htmlFor={`decision-no-${row.key}`}>
                            <input id={`decision-no-${row.key}`} className="input" value={numbers[i]} onChange={(e) => changeRow(row.key, { no: e.target.value })} />
                          </Field>
                        </div>
                        <div className="min-w-0 flex-1">
                          <Field label="What was decided" htmlFor={`decision-text-${row.key}`} error={checked && wordless(row) ? "Write what the amount is for." : undefined}>
                            <textarea
                              id={`decision-text-${row.key}`}
                              className="input"
                              rows={2}
                              value={row.text}
                              onChange={(e) => changeRow(row.key, { text: e.target.value })}
                            />
                          </Field>
                        </div>
                      </div>
                      <div className="mt-3 flex items-end justify-between gap-3">
                        <div className="w-44">
                          <Field label="Amount, if any (₹)" htmlFor={`decision-amount-${row.key}`}>
                            <input
                              id={`decision-amount-${row.key}`}
                              type="number"
                              inputMode="decimal"
                              min="0"
                              step="0.01"
                              className="input text-right"
                              value={row.amount}
                              onChange={(e) => changeRow(row.key, { amount: e.target.value })}
                            />
                          </Field>
                        </div>
                        <button
                          type="button"
                          className="btn btn-danger-ghost btn-sm"
                          aria-label={`Remove decision ${i + 1}`}
                          onClick={() => change({ decisions: form.decisions.length > 1 ? form.decisions.filter((r) => r.key !== row.key) : [emptyRow()] })}
                        >
                          <Icon name="trash" /> Remove
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
                <button type="button" className="btn btn-secondary btn-sm mt-3" onClick={() => change({ decisions: [...form.decisions, emptyRow()] })}>
                  <Icon name="plus" /> Add a decision
                </button>
              </div>
              <Field label="Note for the minutes" htmlFor="meeting-note" hint="Who proposed and seconded, or anything else to remember.">
                <textarea id="meeting-note" className="input" rows={2} value={form.note} onChange={(e) => change({ note: e.target.value })} />
              </Field>
            </fieldset>
          ) : (
            date && <p className="text-sm text-slate-600">After the meeting, open it here again to enter who came and what was decided.</p>
          )}

          {error && <Alert tone="danger">{error}</Alert>}
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            {meeting && (
              <button type="button" className="btn btn-danger-ghost sm:mr-auto" disabled={busy} onClick={remove}>
                Delete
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
