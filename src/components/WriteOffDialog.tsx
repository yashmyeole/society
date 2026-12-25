"use client";

import { useState } from "react";
import { DatePicker } from "@/components/DatePicker";
import { Modal } from "@/components/Modal";
import { Alert, Field, PageLoader } from "@/components/ui";
import { useAuth } from "@/context/AuthContext";
import { accountInfo } from "@/lib/accounts";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";
import { type WriteOffRecord, balanceStatus, formatDueBalance, formatMemberLocation, getFinancialYearRange, isInterestOn } from "@/lib/memberDues";
import { chartFor, useAccounts } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";
import {
  WRITE_OFF_EXPENSE,
  badDebtReserve,
  balanceOn,
  generalReserve,
  mostToWriteOff,
  writeOffLines,
  writeOffPath,
  writeOffProblem,
} from "@/lib/writeOffs";

const DAY = 86400000;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** "2026-2027", for a date in it. */
const yearOf = (date: number) => {
  const d = new Date(date);
  const start = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  return `${start}-${start + 1}`;
};

/** Gives up a member's dues that can never be recovered (writeOffs.ts). */
export function WriteOffDialog({
  societyId,
  yearId,
  memberId,
  onClose,
  onSaved,
}: {
  societyId: string;
  yearId: string;
  memberId: string;
  onClose: () => void;
  onSaved: (id: string, record: WriteOffRecord) => void;
}) {
  // The society's funds are needed too: read afresh, so that the amounts are the latest.
  const data = useYearData(societyId, yearId);
  const accounts = useAccounts(data);
  const chart = chartFor(data);
  const { user } = useAuth();
  const [now] = useState(() => Date.now());
  const [meeting, setMeeting] = useState("");
  const [resolution, setResolution] = useState("");
  const [certificate, setCertificate] = useState("");
  const [approval, setApproval] = useState("");
  /** null: not typed, so it follows the meeting's date, and the amount what is owed then. */
  const [typedDate, setTypedDate] = useState<string | null>(null);
  const [typedAmount, setTypedAmount] = useState<string | null>(null);
  const [rest, setRest] = useState(WRITE_OFF_EXPENSE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  /** A corrected field takes the message about it away. */
  const typed = <T,>(set: (value: T) => void) => (value: T) => {
    setError("");
    set(value);
  };

  const statement = data.statements.get(memberId);
  const label = data.year?.year || "";
  const range = getFinancialYearRange(label);
  const name = statement?.member.name || "";

  const close = () => {
    const touched = meeting || resolution || certificate || approval || typedDate !== null || typedAmount !== null;
    if (touched && !window.confirm("Close without saving what you typed?")) return;
    onClose();
  };

  const body = () => {
    if (data.error) return <Alert tone="danger">{data.error}</Alert>;
    if (!data.ready || data.loading) return <PageLoader />;
    if (!statement || !accounts || !range) return <Alert tone="danger">Couldn&apos;t read this member&apos;s dues. Please refresh the page.</Alert>;

    const meetingDate = parseDDMMYYYY(meeting);
    const lastDay = Math.min(range.end - DAY, now);
    const inYear = meetingDate !== null && meetingDate >= range.start && meetingDate <= lastDay;
    /** The meeting was after the year: the debt was given up in the year of the meeting. */
    const nextYear = meetingDate !== null && meetingDate >= range.end;
    const dateText = typedDate ?? (nextYear ? "" : formatDate(inYear ? meetingDate : lastDay));
    const date = parseDDMMYYYY(dateText);
    const owed = date === null ? 0 : balanceOn(statement, date);
    const most = date === null ? 0 : mostToWriteOff(statement, date);
    const amountText = typedAmount ?? (most ? String(most) : "");
    const amount = round2(Number(amountText) || 0);
    const reserve = badDebtReserve(accounts, chart);
    const left = round2(amount - Math.min(amount, reserve?.holds || 0));
    const general = generalReserve(accounts, chart);
    // Only when it holds enough: a fund can't be spent twice.
    const other = left > 0 && general && general.account !== reserve?.account && general.holds >= left ? general : null;
    const lines = writeOffLines(amount, reserve, other && rest === other.account ? rest : WRITE_OFF_EXPENSE);
    const takenOver = statement.transferredOut?.carry ? statement.transferredOut.toName : "";

    const save = async (e: React.FormEvent) => {
      e.preventDefault();
      const problem = writeOffProblem({ date, amount, meetingDate, certificate }, { most, ...range, now, label: `FY ${label}` });
      if (problem || date === null || meetingDate === null) {
        setError(problem);
        return;
      }
      const record: WriteOffRecord = {
        date,
        lines,
        meetingDate,
        resolution: resolution.trim() || null,
        certificate: certificate.trim(),
        approval: approval.trim() || null,
        createdAt: Date.now(),
        byEmail: user?.email || "",
      };
      const id = newKey(writeOffPath(yearId, memberId));
      setBusy(true);
      setError("");
      try {
        await saveChanges(
          { [writeOffPath(yearId, memberId, id)]: record },
          {
            societyId,
            yearId,
            action: "create",
            entity: "write-off",
            entityId: id,
            summary: `Dues of ${[formatMemberLocation(statement.member), name].filter(Boolean).join(" ")} written off: ${formatMoney(amount)} on ${formatDate(date)}`,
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
      <form onSubmit={save} className="space-y-4">
        <Alert tone="info" title="What has to be done first">
          <ol className="list-decimal space-y-1 pl-5">
            <li>The general body agrees to write it off.</li>
            <li>The auditor certifies in writing that the money can&apos;t be recovered.</li>
            <li>
              The Registrar approves, and the bank too if the society owes it a loan. This isn&apos;t needed when the society
              was classed A or B at its last audit and its reserve for bad debts covers the whole amount.
            </li>
          </ol>
          <p className="mt-2">
            Until then the member goes on owing it. For money that may not come, enter a provision in Adjustments instead.
          </p>
        </Alert>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="General body meeting held on" required>
            <DatePicker value={meeting} onChange={typed(setMeeting)} />
          </Field>
          <Field label="Resolution no." htmlFor="write-off-resolution" hint="If it has one">
            <input
              id="write-off-resolution"
              className="input"
              value={resolution}
              maxLength={40}
              onChange={(e) => setResolution(e.target.value)}
            />
          </Field>
          <Field
            label="Auditor's certificate"
            htmlFor="write-off-certificate"
            hint="Its number and date, or where the audit report says it"
            required
          >
            <input
              id="write-off-certificate"
              className="input"
              value={certificate}
              maxLength={80}
              onChange={(e) => typed(setCertificate)(e.target.value)}
            />
          </Field>
          <Field label="Registrar's approval" htmlFor="write-off-approval" hint="Its number and date. Leave empty if it wasn't needed">
            <input id="write-off-approval" className="input" value={approval} maxLength={80} onChange={(e) => setApproval(e.target.value)} />
          </Field>
          <Field label="Date of writing off" hint={isInterestOn(data.interest) ? "Interest on the amount stops from the next day." : undefined} required>
            <DatePicker value={dateText} onChange={typed(setTypedDate)} />
          </Field>
          <Field
            label="Amount to write off (₹)"
            htmlFor="write-off-amount"
            required
            hint={
              date === null
                ? undefined
                : most > 0
                  ? `${formatMoney(owed)} is owed on ${formatDate(date)}.${
                      most < owed - 0.004 ? ` Part of it was paid later: at most ${formatMoney(most)} can be written off.` : " Enter less if a part may still come."
                    }`
                  : takenOver
                    ? `Nothing is left to write off here: the balance went to ${takenOver} with the flat. Write it off in their ledger.`
                    : balanceStatus(owed) === "due"
                      ? `What was owed on ${formatDate(date)} was paid later.`
                      : `Nothing is owed on ${formatDate(date)}.`
            }
          >
            <input
              id="write-off-amount"
              className="input"
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              value={amountText}
              onChange={(e) => typed(setTypedAmount)(e.target.value)}
            />
          </Field>
        </div>
        {left > 0 && amount <= most + 0.004 && (
          <Alert tone="warning">
            {reserve
              ? `The reserve for bad debts holds ${formatMoney(reserve.holds)}, which is ${formatMoney(left)} short.`
              : "Nothing is kept in a reserve for bad debts."}{" "}
            Auditors usually want the amount provided for first: enter {formatMoney(left)} for bad and doubtful debts in
            Adjustments → Add provisions, then come back here. If the auditor agrees to it as it is, go on.
          </Alert>
        )}
        {other && (
          <Field
            label={`${reserve ? "The other " : "The "}${formatMoney(left)} comes from`}
            htmlFor="write-off-rest"
            hint="As the general body and the auditor decided."
          >
            <select id="write-off-rest" className="input" value={rest} onChange={(e) => setRest(e.target.value)}>
              <option value={WRITE_OFF_EXPENSE}>This year&apos;s expenditure</option>
              <option value={other.account}>
                {other.name} (holds {formatMoney(other.holds)})
              </option>
            </select>
          </Field>
        )}
        {nextYear && (
          <Alert tone="warning">
            Usually written off in FY {yearOf(meetingDate)}, the year of the meeting: do it there, in the member&apos;s ledger of that
            year. Ask the auditor before putting it in FY {label}, and then type the date yourself.
          </Alert>
        )}
        {!nextYear && meetingDate !== null && date !== null && meetingDate > date && (
          <Alert tone="warning">
            The general body met after this date. It has to agree before the dues are written off: check the date with the auditor.
          </Alert>
        )}
        {amount > 0 && amount <= most + 0.004 && date !== null && (
          <div className="card-muted space-y-1 px-4 py-3 text-sm text-slate-700">
            {lines.map((l) => (
              <p key={l.account} className="flex justify-between gap-4">
                <span>
                  {l.account === WRITE_OFF_EXPENSE ? (
                    <>This year&apos;s expenditure, as “{accountInfo(l.account, chart).name}”</>
                  ) : (
                    <>Taken out of “{accountInfo(l.account, chart).name}”</>
                  )}
                </span>
                <span className="tabular shrink-0 font-semibold text-slate-900">{formatMoney(l.amount)}</span>
              </p>
            ))}
            <p className="flex justify-between gap-4 border-t border-slate-200 pt-1">
              <span>Left in {name}&apos;s ledger on that day</span>
              <span className="tabular shrink-0 font-semibold text-slate-900">{formatDueBalance(round2(owed - amount))}</span>
            </p>
          </div>
        )}
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <button type="button" className="btn btn-secondary" onClick={close}>
            Back
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !(most > 0)}>
            {busy ? "Saving…" : "Write off"}
          </button>
        </div>
      </form>
    );
  };

  return (
    <Modal
      isOpen
      onClose={close}
      size="lg"
      title={name ? `Write off dues of ${name}` : "Write off dues"}
      description="For money that can never be recovered. Nothing goes into or out of the cash or the bank, and there is no receipt."
    >
      {body()}
    </Modal>
  );
}
