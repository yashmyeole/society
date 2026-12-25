"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useYearAccess } from "@/context/SocietyAccess";
import { isStored, saveChanges, saveErrorMessage } from "@/lib/audit";
import { DatePicker } from "@/components/DatePicker";
import { Icon } from "@/components/Icon";
import { Alert, Badge, Field, Section, Spinner } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import {
  type InterestSettings,
  type PaymentOrder,
  DEFAULT_GRACE_DAYS,
  INTEREST_RATE_MAX,
  buildYearStatements,
  formatMemberLocation,
  getFinancialYearRange,
  interestRateCap,
  isInterestOn,
  isStatementRelevant,
  normaliseInterest,
  orderMembersByFlat,
} from "@/lib/memberDues";
import { isMaharashtra } from "@/lib/society";
import { changedPaths } from "@/lib/updatePaths";
import { useYearData } from "@/lib/useYearData";
import { writtenOffTooMuch } from "@/lib/writeOffs";

interface FormState {
  rate: string;
  graceDays: string;
  fromDate: string;
  applyTo: PaymentOrder;
  resolution: string;
}

const toForm = (s: InterestSettings): FormState => ({
  rate: s.rate > 0 ? String(s.rate) : "",
  graceDays: String(s.graceDays),
  fromDate: s.fromDate ? formatDate(s.fromDate) : "",
  applyTo: s.applyTo,
  resolution: s.resolution,
});

/** The members' accounts of the year with these settings; null: without interest. */
const statementsWith = (data: ReturnType<typeof useYearData>, interest: InterestSettings | null) =>
  buildYearStatements({
    members: data.members,
    yearLabel: data.year?.year,
    demands: data.demands,
    memberDues: data.year?.memberDues || {},
    legacyOpeningByName: data.legacyOpening,
    transactions: data.transactions,
    interest,
  });

/**
 * Interest on late payment for one financial year (financialYears/{id}/interest),
 * with a preview of what each flat would be charged before saving.
 */
export function InterestSettingsCard({
  societyId,
  yearId,
  offerLastYear = false,
}: {
  societyId: string;
  yearId: string;
  /** Open with last year's settings filled in, when this year has none. */
  offerLastYear?: boolean;
}) {
  const data = useYearData(societyId, yearId);
  const { canEdit } = useYearAccess();
  const saved = data.interest;
  const [form, setForm] = useState<FormState>(() => toForm(saved));
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  const rateNumber = form.rate.trim() === "" ? 0 : Number(form.rate);
  const graceNumber = form.graceDays.trim() === "" ? DEFAULT_GRACE_DAYS : Number(form.graceDays);
  const last = useMemo(() => normaliseInterest(data.previousYear?.interest), [data.previousYear]);
  const canUseLast = !isInterestOn(saved) && isInterestOn(last);
  const openLastYear = () => {
    setMessage(null);
    // The day it began is over; this year has it from the start.
    setForm(toForm({ ...last, fromDate: null }));
    setEditing(true);
  };
  const [offered, setOffered] = useState(!offerLastYear);
  if (!offered && !data.loading) {
    setOffered(true);
    if (canUseLast && canEdit) openLastYear();
  }

  const yearLabel = data.year?.year;
  const range = getFinancialYearRange(yearLabel);
  const cap = interestRateCap(yearLabel);
  const fromMs = form.fromDate ? parseDDMMYYYY(form.fromDate) : null;
  const rateError =
    !Number.isFinite(rateNumber) || rateNumber < 0
      ? "Enter a rate of 0 or more."
      : rateNumber > INTEREST_RATE_MAX
        ? `Enter at most ${INTEREST_RATE_MAX}%.`
        : "";
  const graceError =
    !Number.isInteger(graceNumber) || graceNumber < 0 || graceNumber > 365
      ? "Enter whole days between 0 and 365."
      : "";
  const dateError = !form.fromDate
    ? ""
    : fromMs === null
      ? "Use dd/mm/yyyy."
      : range && (fromMs < range.start || fromMs >= range.end)
        ? `Choose a date in FY ${yearLabel}, or leave it empty for the whole year.`
        : "";
  const valid = !rateError && !graceError && !dateError;

  const draft: InterestSettings = useMemo(
    () =>
      normaliseInterest({
        rate: rateNumber,
        graceDays: graceNumber,
        fromDate: fromMs,
        applyTo: form.applyTo,
        resolution: form.resolution,
      }),
    [rateNumber, graceNumber, fromMs, form.applyTo, form.resolution],
  );

  const mh = isMaharashtra(data.society.state);
  const overCap = draft.rate > cap;

  // Interest up to today for each flat with the settings in the form.
  const preview = useMemo(() => {
    if (!editing || !valid || !isInterestOn(draft) || data.loading) return null;
    const statements = statementsWith(data, draft);
    const rows = orderMembersByFlat(data.members)
      .map((m) => statements.get(m.id))
      .filter((s): s is NonNullable<typeof s> => !!s && isStatementRelevant(s, data.year?.year))
      .filter((s) => s.interestTotal > 0)
      .sort((a, b) => b.interestTotal - a.interestTotal);
    return {
      rows,
      total: rows.reduce((sum, s) => sum + s.interestTotal, 0),
      /** Interest was taken off, and less than that is charged with these settings. */
      lessThanOff: Array.from(statements.values()).flatMap((s) =>
        s.rows.flatMap((r) => (r.enteredOff ? [`${s.member.name}: ${formatMoney(r.enteredOff)} was taken off, only ${formatMoney(r.credit)} is charged by then`] : [])),
      ),
      lessThanWrittenOff: writtenOffTooMuch(statements.values()),
    };
  }, [editing, valid, draft, data]);

  const save = async (settings: InterestSettings | null) => {
    if (isInterestOn(saved) && !(settings && isInterestOn(settings))) {
      const letOff = Array.from(data.statements.values()).filter((s) => s.rows.some((r) => r.writeOff?.interestOnly));
      if (letOff.length) {
        alert(`Interest was taken off for ${letOff.map((s) => s.member.name).join(", ")}. Undo that in their ledger first: there will be no interest to take it from.`);
        return;
      }
      const charged = Array.from(data.statements.values()).reduce((sum, s) => sum + s.interestTotal, 0);
      const tooMuch = writtenOffTooMuch(statementsWith(data, null).values());
      const ok = window.confirm(
        `Turn off interest on late payment for the whole of FY ${yearLabel}?${
          charged > 0 ? ` The ${formatMoney(charged)} charged so far goes out of the ledgers, the bills and the accounts of this year.` : ""
        }${
          tooMuch.length
            ? `\n\nWithout the interest more was written off than is owed:\n\n${tooMuch.join("\n")}\n\nThe rest would stand as an advance that nobody paid. After turning it off, undo the write-off in the member's ledger and write the dues off again.`
            : ""
        }\n\nTo take interest off for one member only, open that member's ledger instead.`,
      );
      if (!ok) return;
    }
    if (settings && isInterestOn(settings) && preview?.lessThanOff.length) {
      const ok = window.confirm(
        `With these settings less interest is left than was taken off:\n\n${preview.lessThanOff.join("\n")}\n\nOnly what is charged can stay taken off. The members' ledgers show it. Save?`,
      );
      if (!ok) return;
    }
    if (settings && preview?.lessThanWrittenOff.length) {
      const ok = window.confirm(
        `With these settings more was written off than is owed:\n\n${preview.lessThanWrittenOff.join("\n")}\n\nThe rest would stand as an advance that nobody paid. After saving, undo it in the member's ledger and write it off again. Save?`,
      );
      if (!ok) return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const value = settings
        ? {
            rate: settings.rate,
            graceDays: settings.graceDays,
            fromDate: settings.fromDate,
            applyTo: settings.applyTo,
            resolution: settings.resolution,
          }
        : null;
      const path = `financialYears/${yearId}/interest`;
      const before = data.year?.interest as object | null | undefined;
      await saveChanges(
        // What a newer version of the app keeps there too stays.
        value && (await isStored(path)) ? changedPaths(path, before, { ...before, ...value }) : { [path]: value },
        {
          societyId,
          yearId,
          action: "update",
          entity: "interest",
          summary: value && value.rate > 0
            ? `Interest on late payment set to ${value.rate}% a year, ${value.graceDays} days to pay`
            : "Interest on late payment turned off",
          before: before || null,
          after: value,
        },
      );
      setEditing(false);
      data.reload();
      setMessage({
        tone: "success",
        text: settings && isInterestOn(settings)
          ? "Saved. Ledgers, bills and reports now include interest."
          : "Interest on late payment is off.",
      });
    } catch (e) {
      console.error("Error saving interest settings:", e);
      setMessage({ tone: "danger", text: saveErrorMessage(e) });
    } finally {
      setSaving(false);
    }
  };

  const on = isInterestOn(saved);
  const orderLabel = (o: PaymentOrder) =>
    o === "dues-first" ? "Bills first, then interest" : "Interest first, then bills";

  return (
    <div id="interest" className="scroll-mt-32">
      <Section
        title={
          <span className="flex items-center gap-2">
            Interest on late payment
            {data.loading ? null : on ? (
              <Badge tone="blue">{saved.rate}% a year</Badge>
            ) : (
              <Badge>Off</Badge>
            )}
          </span>
        }
        description="Simple interest on dues not paid in time, at the rate fixed by your general body. Interest is never charged on interest."
        actions={
          !editing && !data.loading && canEdit ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setMessage(null);
                setForm(toForm(saved));
                setEditing(true);
              }}
            >
              <Icon name="edit" />
              {on ? "Change" : "Set up"}
            </button>
          ) : undefined
        }
      >
        {data.loading ? (
          <div className="flex items-center gap-2 text-sm text-slate-500">
            <Spinner className="h-4 w-4" /> Loading…
          </div>
        ) : !editing ? (
          <div className="space-y-3">
            {message && <Alert tone={message.tone}>{message.text}</Alert>}
            {on ? (
              <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                <div className="flex justify-between gap-3 sm:block">
                  <dt className="text-slate-500">Rate</dt>
                  <dd className="font-semibold text-slate-900">{saved.rate}% a year, simple</dd>
                </div>
                <div className="flex justify-between gap-3 sm:block">
                  <dt className="text-slate-500">Time to pay</dt>
                  <dd className="font-semibold text-slate-900">
                    {saved.graceDays} days after the bill date
                  </dd>
                </div>
                <div className="flex justify-between gap-3 sm:block">
                  <dt className="text-slate-500">Charged from</dt>
                  <dd className="font-semibold text-slate-900">
                    {saved.fromDate ? formatDate(saved.fromDate) : "Start of the year"}
                  </dd>
                </div>
                <div className="flex justify-between gap-3 sm:block">
                  <dt className="text-slate-500">A payment clears</dt>
                  <dd className="font-semibold text-slate-900">{orderLabel(saved.applyTo)}</dd>
                </div>
                <div className="flex justify-between gap-3 sm:col-span-2 sm:block">
                  <dt className="text-slate-500">General body resolution</dt>
                  <dd className="font-semibold text-slate-900">{saved.resolution || "—"}</dd>
                </div>
              </dl>
            ) : (
              <>
                <p className="text-sm text-slate-600">
                  No interest is charged in this year. Set it up when your general body has
                  fixed a rate{mh ? ` (Maharashtra: at most ${cap}% a year)` : ""}.
                </p>
                {canUseLast && canEdit && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={openLastYear}>
                    <Icon name="file" />
                    Use last year&apos;s: {last.rate}% a year, {last.graceDays} days to pay
                  </button>
                )}
              </>
            )}
          </div>
        ) : (
          <form
            className="space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              if (valid) save(draft);
            }}
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field
                label="Rate (% a year)"
                htmlFor="interest-rate"
                error={rateError}
                hint={
                  mh
                    ? cap < INTEREST_RATE_MAX
                      ? `Maharashtra rules since 22 June 2026: at most ${cap}% simple interest a year.`
                      : `Model bye-laws, till 21 June 2026: at most ${cap}% simple interest a year.`
                    : "As fixed by your general body and bye-laws. 0 or empty = no interest."
                }
              >
                <input
                  id="interest-rate"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  max={INTEREST_RATE_MAX}
                  className="input"
                  placeholder="e.g. 12"
                  value={form.rate}
                  onChange={(e) => setForm({ ...form, rate: e.target.value })}
                />
              </Field>
              <Field
                label="Days to pay after the bill date"
                htmlFor="interest-grace"
                error={graceError}
                hint="Usually 15. Quarterly, half-yearly and yearly bills always get at least a month."
              >
                <input
                  id="interest-grace"
                  type="number"
                  inputMode="numeric"
                  min="0"
                  max="365"
                  className="input"
                  value={form.graceDays}
                  onChange={(e) => setForm({ ...form, graceDays: e.target.value })}
                />
              </Field>
              <Field
                label="Charge interest from (optional)"
                error={dateError}
                hint="E.g. the date of the general body meeting. Empty = the whole year."
              >
                <div className="flex gap-2">
                  <div className="flex-1">
                    <DatePicker
                      value={form.fromDate}
                      onChange={(value) => setForm({ ...form, fromDate: value })}
                    />
                  </div>
                  {form.fromDate && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon"
                      aria-label="Clear date"
                      onClick={() => setForm({ ...form, fromDate: "" })}
                    >
                      <Icon name="x" />
                    </button>
                  )}
                </div>
              </Field>
              <Field
                label="General body resolution"
                htmlFor="interest-resolution"
                hint="Printed on bills, e.g. “AGM 28/09/2025, Res. no. 7”."
              >
                <input
                  id="interest-resolution"
                  type="text"
                  className="input"
                  placeholder="Meeting date and resolution no."
                  value={form.resolution}
                  onChange={(e) => setForm({ ...form, resolution: e.target.value })}
                />
              </Field>
            </div>

            <div>
              <p className="label">A payment clears</p>
              <div className="segmented" role="group" aria-label="Payment order">
                {(["dues-first", "interest-first"] as PaymentOrder[]).map((o) => (
                  <button
                    key={o}
                    type="button"
                    aria-pressed={form.applyTo === o}
                    onClick={() => setForm({ ...form, applyTo: o })}
                  >
                    {o === "dues-first" ? "Bills first" : "Interest first"}
                  </button>
                ))}
              </div>
              <p className="hint">
                {form.applyTo === "dues-first"
                  ? "Payments clear the oldest bills first, so less stays overdue (kinder to members). Follow your bye-laws."
                  : "Payments clear interest already charged first, then the oldest bills. Follow your bye-laws."}
              </p>
            </div>

            {mh && overCap && (
              <Alert tone="warning" title={`Above ${cap}%`}>
                Since 22 June 2026 the Maharashtra rules (rule 106C-12) allow at most {cap}% simple
                interest a year on late payment. Please check before saving.
              </Alert>
            )}
            {!data.society.state && (
              <Alert tone="info">
                Add your society&apos;s state on the{" "}
                <Link href={`/society/${societyId}`} className="font-semibold underline">
                  society page
                </Link>{" "}
                to see the rules that apply to it.
              </Alert>
            )}

            {preview && (
              <div className="rounded-lg border border-slate-200">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3">
                  <p className="text-sm font-semibold text-slate-900">
                    Preview – interest up to today
                  </p>
                  <p className="text-sm text-slate-600">
                    {preview.rows.length} flat{preview.rows.length === 1 ? "" : "s"} ·{" "}
                    <span className="font-semibold text-slate-900">{formatMoney(preview.total)}</span>
                  </p>
                </div>
                {preview.rows.length === 0 ? (
                  <p className="px-4 py-3 text-sm text-slate-600">
                    With these settings no interest is charged up to today.
                  </p>
                ) : (
                  <div className="max-h-64 overflow-auto">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Flat</th>
                          <th>Member</th>
                          <th className="num">Interest</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.rows.map((s) => (
                          <tr key={s.member.id}>
                            <td className="whitespace-nowrap font-semibold text-slate-900">
                              {formatMemberLocation(s.member) || "—"}
                            </td>
                            <td>{s.member.name}</td>
                            <td className="num">{formatMoney(s.interestTotal)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {message && <Alert tone={message.tone}>{message.text}</Alert>}

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
              <div>
                {on && (
                  <button
                    type="button"
                    className="btn btn-danger-ghost w-full sm:w-auto"
                    disabled={saving}
                    onClick={() => save(null)}
                  >
                    Turn off
                  </button>
                )}
              </div>
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={saving}
                  onClick={() => {
                    setEditing(false);
                    setMessage(null);
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={saving || !valid}>
                  {saving ? "Saving…" : "Save"}
                </button>
              </div>
            </div>
          </form>
        )}
      </Section>
    </div>
  );
}
