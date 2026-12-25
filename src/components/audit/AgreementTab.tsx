"use client";

import { Fragment, useMemo, useState } from "react";
import Link from "next/link";
import { AutoDownload } from "@/components/AutoDownload";
import { Icon } from "@/components/Icon";
import { PaperView } from "@/components/PaperView";
import { SavedNote } from "@/components/SavedNote";
import type { AuditTabProps } from "@/components/audit/types";
import { Alert, Badge, Section } from "@/components/ui";
import { type AgreementState, type Figure, agreementPaper, agreementsOfYear } from "@/lib/agreements";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { formatDate } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";
import { getFinancialYearRange } from "@/lib/memberDues";
import { downloadPapers } from "@/lib/paper";
import { recordPath, yearKey } from "@/lib/societyRecords";
import { fileName } from "@/lib/tableExcel";

const STATES: Record<AgreementState, { word: string; tone: "green" | "amber" | "blue" | "slate" }> = {
  agrees: { word: "Agrees", tone: "green" },
  differs: { word: "Differs", tone: "amber" },
  type: { word: "Still to be entered", tone: "blue" },
  hand: { word: "Compare by hand", tone: "slate" },
  later: { word: "On the last day", tone: "slate" },
  none: { word: "Nothing to compare", tone: "slate" },
};

/** "1 differs, 2 are still to be entered, 1 has nothing to compare." */
function inWords(states: AgreementState[]): string {
  const count = (state: AgreementState, one: string, many: string) => {
    const n = states.filter((s) => s === state).length;
    return n ? `${n} ${n === 1 ? one : many}` : "";
  };
  const rest = [
    count("differs", "differs", "differ"),
    count("type", "is still to be entered", "are still to be entered"),
    count("hand", "is to be compared by hand", "are to be compared by hand"),
    count("later", "waits for the last day", "wait for the last day"),
    count("none", "has nothing to compare", "have nothing to compare"),
  ].filter(Boolean);
  return rest.length ? `${rest.join(", ")}.` : "Every figure has its proof.";
}

/** An amount as typed: "1,23,456.50", with or without ₹; null when the box is empty, NaN when it is no amount. */
const typedAmount = (text: string) => {
  const plain = text.replace(/[₹,\s]/g, "").replace(/^[−–]/, "-");
  return plain === "" ? null : Math.round(Number(plain) * 100) / 100;
};

/** A figure that only the treasurer can know: a box while it is missing, afterwards the amount and "Change". */
function TypedFigure({ figure, id, onSave }: { figure: Figure; id: string; onSave: (amount: number | null) => Promise<string> }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (text === null && figure.amount !== null) {
    return (
      <div>
        <p className="text-sm text-slate-600">{figure.what}</p>
        <p className="flex flex-wrap items-center gap-x-2">
          <span className="tabular font-semibold text-slate-900">{formatMoney(figure.amount)}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setText(String(figure.amount))}>
            Change
          </button>
        </p>
      </div>
    );
  }
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = typedAmount(text || "");
    if (Number.isNaN(amount)) return setError("Enter an amount, such as 4210.50.");
    setBusy(true);
    const problem = await onSave(amount);
    setBusy(false);
    setError(problem);
    if (!problem) setText(null);
  };
  return (
    <form onSubmit={save}>
      <label htmlFor={id} className="label">
        {figure.what}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id={id}
          className="input w-36"
          inputMode="decimal"
          autoComplete="off"
          placeholder="₹"
          autoFocus={text !== null && figure.amount !== null}
          value={text ?? ""}
          onChange={(e) => {
            setText(e.target.value);
            setError("");
          }}
        />
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy || text === null || typedAmount(text) === figure.amount}>
          Save
        </button>
        {figure.amount !== null && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setText(null)}>
            Cancel
          </button>
        )}
      </div>
      {error && <p className="mt-1 text-sm text-red-700">{error}</p>}
    </form>
  );
}

function Shown({ figure, missing }: { figure: Figure; missing: string }) {
  return (
    <div>
      <p className="text-sm text-slate-600">{figure.what}</p>
      <p className="tabular font-semibold text-slate-900">{figure.amount === null ? <span className="font-normal text-slate-500">{missing}</span> : formatMoney(figure.amount)}</p>
    </div>
  );
}

/** The thirteen comparisons an auditor starts with, each with its two figures. */
export function AgreementTab({ societyId, yearId, base, data, accounts, previous, chart, canEdit }: AuditTabProps) {
  const [now] = useState(() => Date.now());
  const [saved, setSaved] = useState("");
  const input = { data, chart, accounts, previous, now };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `data` is a new object each time; these are its parts that matter
  const checks = useMemo(() => agreementsOfYear(input), [data.year, data.transactions, data.statements, data.members, data.fds, data.chart, chart, accounts, previous, now]);
  const label = data.year?.year || "";
  const range = getFinancialYearRange(label);
  const lastDay = formatDate(range ? range.end - 1 : accounts.asOf);
  const paper = agreementPaper(input, checks);
  const word = () => downloadPapers([paper], fileName(data.society.name, "Agreement of the books", label));
  const states = checks.map((c) => c.state);

  const save = (of: { key: string; name: string }, before: number | null) => async (amount: number | null) => {
    const name = `${of.name}, ${lastDay}`;
    try {
      await saveChanges(
        { [recordPath(societyId, "counts", yearKey(label), ...(of.key === "cash" ? ["cash"] : ["banks", of.key]))]: amount },
        {
          societyId,
          yearId,
          action: amount === null ? "delete" : before === null ? "create" : "update",
          entity: "audit",
          entityId: of.key,
          summary: amount === null ? `Removed: ${name}` : `${name}: ${formatMoney(amount)}`,
          before,
          after: amount,
        },
      );
    } catch (e) {
      return saveErrorMessage(e);
    }
    data.reload();
    setSaved(amount === null ? `Removed: ${name}` : `Saved: ${name}: ${formatMoney(amount)}`);
    return "";
  };

  return (
    <>
      <div className="no-print space-y-6">
        {!accounts.yearOver && (
          <Alert tone="info" title={`FY ${label} ${range && now < range.start ? "hasn't begun" : "isn't over"} yet`}>
            This comparison is made for its last day, {lastDay}.
            {!(range && now < range.start) && ` What can be compared already is shown as on ${formatDate(accounts.asOf)}.`}
          </Alert>
        )}
        <Section
          title={`${states.filter((s) => s === "agrees").length} of ${checks.length} agree`}
          description={inWords(states)}
          actions={
            <>
              <button type="button" className="btn btn-secondary" onClick={word} title="A file you can open and change in Microsoft Word or Google Docs">
                <Icon name="file" /> Word file
              </button>
              <button type="button" className="btn btn-primary" onClick={() => window.print()}>
                <Icon name="printer" /> Print
              </button>
            </>
          }
          flush
        >
          <div className="hidden gap-x-6 border-b border-slate-200 px-5 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500 sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_9.5rem]">
            <span>This figure</span>
            <span>must equal this one</span>
            <span />
          </div>
          <ol className="divide-y divide-slate-200">
            {checks.map((check) => (
              <li key={check.no} className="px-4 py-4 sm:px-5">
                <h3 className="font-semibold text-slate-900">
                  {check.no}. {check.title}
                </h3>
                <div className="mt-1 grid gap-x-6 gap-y-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_9.5rem]">
                  {check.comparisons.map((c, i) => (
                    <Fragment key={i}>
                      <Shown figure={c.figure} missing="—" />
                      {c.typed && canEdit ? (
                        <TypedFigure
                          key={`${c.typed.key}-${c.mustEqual.amount}`}
                          figure={c.mustEqual}
                          id={`typed-${c.typed.key}`}
                          onSave={save(c.typed, c.mustEqual.amount)}
                        />
                      ) : (
                        <Shown figure={c.mustEqual} missing={c.state === "type" ? "Not entered yet" : "—"} />
                      )}
                      <p className="sm:text-right">
                        <Badge tone={STATES[c.state].tone}>
                          {c.state === "differs" ? `Differs by ${formatMoney(Math.abs(c.difference || 0))}` : STATES[c.state].word}
                        </Badge>
                      </p>
                    </Fragment>
                  ))}
                </div>
                {check.why && (
                  <p className="mt-2 text-sm text-slate-600">
                    {check.why}{" "}
                    {check.link && (
                      <Link href={`${base}${check.link.path}`} className="link">
                        {check.link.label}
                      </Link>
                    )}
                  </p>
                )}
              </li>
            ))}
          </ol>
        </Section>
        <p className="text-sm text-slate-600">
          The entries themselves, receipt numbers and dues are checked in{" "}
          <Link href={`${base}/statements?tab=checks`} className="link">
            Statements &amp; checks
          </Link>
          .
        </p>
      </div>
      <div className="print-only">
        <PaperView paper={paper} />
      </div>
      <AutoDownload run={word} />
      {saved && <SavedNote text={saved} onClose={() => setSaved("")} />}
    </>
  );
}
