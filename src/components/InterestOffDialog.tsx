"use client";

import { useState } from "react";
import { DatePicker } from "@/components/DatePicker";
import { Modal } from "@/components/Modal";
import { Alert, Field } from "@/components/ui";
import { useAuth } from "@/context/AuthContext";
import { type ChartConfig, chargeAccountOf } from "@/lib/accounts";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";
import { type DemandHead, INTEREST_HEAD_ID, type MemberStatement, type WriteOffRecord, formatMemberLocation, getFinancialYearRange } from "@/lib/memberDues";
import { INTEREST_GIVEN_UP, interestOffLines, mostInterestOff, writeOffPath } from "@/lib/writeOffs";

const DAY = 86400000;

/** Interest on late payment that the committee lets off for one member; the bills stay owed. */
export function InterestOffDialog({
  societyId,
  yearId,
  yearLabel,
  statement,
  demands,
  chart,
  onClose,
  onSaved,
}: {
  societyId: string;
  yearId: string;
  yearLabel: string;
  statement: MemberStatement;
  demands: DemandHead[];
  chart: ChartConfig;
  onClose: () => void;
  onSaved: (id: string, record: WriteOffRecord) => void;
}) {
  const { user } = useAuth();
  const [now] = useState(() => Date.now());
  const range = getFinancialYearRange(yearLabel) || { start: 0, end: now + DAY };
  const [first] = useState(() => formatDate(Math.min(range.end - DAY, now)));
  const [dateText, setDateText] = useState(first);
  /** null: not typed, so it is all that can be taken off. */
  const [typedAmount, setTypedAmount] = useState<string | null>(null);
  const [resolution, setResolution] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const name = statement.member.name;
  const date = parseDDMMYYYY(dateText);
  const inYear = date !== null && date >= range.start && date < range.end && date <= now;
  const most = date !== null && inYear ? mostInterestOff(statement, date) : 0;
  const amountText = typedAmount ?? (most ? String(most) : "");
  const amount = Math.round((Number(amountText) || 0) * 100) / 100;
  const lines = interestOffLines(amount, statement, chargeAccountOf(demands, chart)(INTEREST_HEAD_ID));
  const earlier = lines.find((l) => l.account === INTEREST_GIVEN_UP)?.amount || 0;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = !inYear
      ? `Enter a date in FY ${yearLabel}, not later than today.`
      : !(amount > 0)
        ? "Enter the interest to take off."
        : amount > most + 0.004
          ? `At most ${formatMoney(most)} can be taken off on this date.`
          : !resolution.trim()
            ? "Enter the number of the committee's resolution, as it is in the minutes."
            : "";
    if (problem || date === null) {
      setError(problem);
      return;
    }
    const record: WriteOffRecord = {
      date,
      lines,
      meetingDate: date,
      resolution: resolution.trim(),
      certificate: "",
      interestOnly: true,
      createdAt: now,
      byEmail: user?.email || "",
    };
    const id = newKey(writeOffPath(yearId, statement.member.id));
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        { [writeOffPath(yearId, statement.member.id, id)]: record },
        {
          societyId,
          yearId,
          action: "create",
          entity: "write-off",
          entityId: id,
          summary: `Interest taken off for ${[formatMemberLocation(statement.member), name].filter(Boolean).join(" ")}: ${formatMoney(amount)} on ${formatDate(date)}, resolution ${resolution.trim()}`,
          after: record,
        },
      );
      onSaved(id, record);
    } catch (err) {
      setError(saveErrorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      unsaved={dateText !== first || typedAmount !== null || !!resolution}
      title={`Take off interest – ${name}`}
      description="When the committee lets a member off the interest on late payment. The bills stay owed."
    >
      <form onSubmit={save} className="space-y-4">
        <Field label="Date" hint="The day of the committee meeting, or later." required>
          <DatePicker value={dateText} onChange={setDateText} />
        </Field>
        <Field
          label="Interest to take off (₹)"
          htmlFor="interest-off-amount"
          required
          hint={
            !inYear
              ? undefined
              : most > 0
                ? `${formatMoney(most)} of interest is unpaid. Enter less to take off a part.`
                : "No interest is unpaid on this date."
          }
        >
          <input
            id="interest-off-amount"
            className="input"
            type="number"
            inputMode="decimal"
            step="0.01"
            min="0"
            value={amountText}
            onChange={(e) => setTypedAmount(e.target.value)}
          />
        </Field>
        <Field label="Resolution no." htmlFor="interest-off-resolution" hint="As it is in the minutes of the committee." required>
          <input id="interest-off-resolution" className="input" value={resolution} maxLength={40} onChange={(e) => setResolution(e.target.value)} />
        </Field>
        {amount > 0 && amount <= most + 0.004 && (
          <p className="text-sm text-slate-600">
            It shows in the ledger as a line of its own. The interest income of this year is {formatMoney(amount - earlier)} less
            {earlier > 0 ? `; ${formatMoney(earlier)} was income of an earlier year and is an expense now` : ""}. Bills that stay unpaid go on
            earning interest.
          </p>
        )}
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Back
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Saving…" : "Take off"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
