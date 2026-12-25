"use client";

import { type ReactNode, useState } from "react";
import Link from "next/link";
import { AuditDialog } from "@/components/audit/AuditDialog";
import { RemarkDialog } from "@/components/audit/RemarkDialog";
import type { AuditTabProps } from "@/components/audit/types";
import { Icon } from "@/components/Icon";
import { PaperView } from "@/components/PaperView";
import { SavedNote } from "@/components/SavedNote";
import { Alert, Badge, EmptyState, Section } from "@/components/ui";
import {
  auditOf,
  formO,
  objectionsRegister,
  readyRemarks,
  remarkNumber,
  remarksOf,
  replyDue,
  replyHint,
  stillOpenBefore,
} from "@/lib/auditRemarks";
import { auditorDetails, namesAuditor } from "@/lib/auditor";
import { inWords } from "@/lib/auditFile";
import { formatDate } from "@/lib/dateFormat";
import { yearLabelBefore } from "@/lib/format";
import { getFinancialYearRange } from "@/lib/memberDues";
import { downloadPapers } from "@/lib/paper";
import { isCurrent } from "@/lib/registers";
import { type AuditOfYear, type AuditRemark, type RemarkState, REMARK_STATES } from "@/lib/societyRecords";
import { fileName } from "@/lib/tableExcel";

const VIEWS = [
  { key: "remarks", label: "Remarks" },
  { key: "form", label: "Reply (Form O)" },
  { key: "register", label: "Register" },
] as const;
type View = (typeof VIEWS)[number]["key"];

const TONES: Record<RemarkState, "amber" | "blue" | "green"> = { open: "amber", partly: "blue", closed: "green" };
const DAY = 86400000;

/** When the reply is due or went out, in calm words. */
function replyLine({ reportOn, sentOn, ack }: AuditOfYear, now: number): string {
  if (sentOn) return `Sent on ${formatDate(sentOn)}${ack ? `, acknowledgement ${ack}` : ""}`;
  if (!reportOn) return "Three months from the date on the report";
  const due = replyDue(reportOn);
  const days = Math.ceil((due - now) / DAY);
  if (days > 0) return `By ${formatDate(due)}, in ${days} ${days === 1 ? "day" : "days"}`;
  return days === 0 ? `By today, ${formatDate(due)}` : `It was due on ${formatDate(due)}. Send it all the same.`;
}

function RemarkItem({ remark, place, onEdit }: { remark: AuditRemark; place: number; onEdit?: () => void }) {
  const hint = replyHint(remark);
  const name = remark.part || remark.number ? remarkNumber(remark) : `No. ${place}`;
  return (
    <li className="px-4 py-4 sm:px-5">
      <div className="flex items-start justify-between gap-3">
        <p className="flex flex-wrap items-center gap-2 pt-1">
          <span className="font-semibold text-slate-900">{name}</span>
          <Badge tone={TONES[remark.state]}>{REMARK_STATES[remark.state]}</Badge>
        </p>
        {onEdit && (
          <button type="button" className="btn btn-secondary btn-sm no-print" aria-label={`Change remark ${name}`} onClick={onEdit}>
            {remark.reply ? "Change" : "Reply"}
          </button>
        )}
      </div>
      <p className="mt-2 whitespace-pre-line text-slate-900">{remark.remark}</p>
      {remark.reply && (
        <p className="mt-2 whitespace-pre-line border-l-2 border-slate-200 pl-3 text-sm text-slate-700">
          <span className="font-medium text-slate-900">Reply: </span>
          {remark.reply}
        </p>
      )}
      {(remark.doneOn || remark.proof || remark.auditorSays) && (
        <p className="mt-2 text-sm text-slate-600">
          {[
            remark.doneOn && `Done on ${formatDate(remark.doneOn)}`,
            remark.proof && `Paper: ${remark.proof}`,
            remark.auditorSays && `The auditor said: ${remark.auditorSays}`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
      {hint && <p className="no-print mt-2 text-sm text-amber-800">{hint}</p>}
    </li>
  );
}

/** The auditor's remarks with the society's replies, Form O and the register of objections. */
export function RemarksTab({ societyId, yearId, data, records, canEdit }: AuditTabProps) {
  const label = data.year?.year || "";
  const [now] = useState(() => Date.now());
  const [view, setView] = useState<View>("remarks");
  /** The audit Form O replies to: this year's, or an earlier one that has remarks. */
  const [formYear, setFormYear] = useState(label);
  const [editing, setEditing] = useState<{ audit: string } | { remark: AuditRemark | null } | null>(null);
  const [saved, setSaved] = useState("");

  const years = data.otherYears.map(({ year }) => ({ id: year.id, label: year.year, auditor: auditorDetails(year.auditor), locked: !!year.lock }));
  const inApp = (of: string) => years.find((y) => y.label === of);
  /** Only there can the auditor of an open year be named; for the others the name is typed here. */
  const askAuditor = (of: string) => !namesAuditor(inApp(of)?.auditor) && (!inApp(of) || !!inApp(of)?.locked);
  /** A year that still runs can't have been audited: a report that comes now is on the one before. */
  const auditedLast = now < (getFinancialYearRange(label)?.end ?? 0) ? data.previousYear?.year || yearLabelBefore(label) : label;
  const audit = auditOf(records, label, inApp(label)?.auditor || null);
  const own = remarksOf(records.remarks, label);
  const before = stillOpenBefore(records.remarks, label);
  const openYears = [...new Set(before.map((r) => r.year))];
  const members = data.members.filter((m) => isCurrent(m, now));
  const nominated = members.filter((m) => (m.register?.nominees || []).some((n) => n.name)).length;

  const formYears = [...new Set([label, ...records.remarks.map((r) => r.year).filter((y) => y <= label)])];
  const of = inApp(formYear);
  const formAudit = auditOf(records, formYear, of?.auditor || null);
  const formRemarks = remarksOf(records.remarks, formYear);
  const paper =
    view === "form"
      ? formO({ society: data.society, label: formYear, records, auditor: of?.auditor || null })
      : view === "register"
        ? objectionsRegister({ society: data.society, records, years, asOf: now })
        : null;
  const word = () =>
    paper && downloadPapers([paper], view === "form" ? fileName("Form O", data.society.name || "society", formYear) : fileName("Audit objections", data.society.name || "society"));

  const named = namesAuditor(of?.auditor) || !!formAudit.auditor;
  const left = inWords(
    [!formAudit.reportOn && "the date on the report", !formAudit.resolution && "the committee's resolution", !named && askAuditor(formYear) && "the auditor's name"].filter((x) => x !== false),
  );
  const weak = formRemarks.filter((r) => replyHint(r));
  const list = (remarks: AuditRemark[]): ReactNode => (
    <ul className="divide-y divide-slate-100">
      {remarks.map((remark, i) => (
        <RemarkItem key={remark.id} remark={remark} place={i + 1} onEdit={canEdit ? () => setEditing({ remark }) : undefined} />
      ))}
    </ul>
  );

  return (
    <div>
      <div className="no-print mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="segmented" role="group" aria-label="Audit remarks">
          {VIEWS.map((v) => (
            <button key={v.key} type="button" aria-pressed={view === v.key} onClick={() => setView(v.key)}>
              {v.label}
            </button>
          ))}
        </div>
        {paper && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-secondary" onClick={word} title="A file you can open and change in Microsoft Word or Google Docs">
              <Icon name="file" /> Word file
            </button>
            <button type="button" className="btn btn-primary" onClick={() => window.print()}>
              <Icon name="printer" /> Print
            </button>
          </div>
        )}
      </div>

      {view === "remarks" && (
        <div className="space-y-6">
          <Section
            title={`Audit of FY ${label}`}
            description="Each remark is answered on Form O, which goes to the Registrar and the auditor (section 82)."
            actions={
              canEdit && (
                <button type="button" className="btn btn-secondary btn-sm no-print" onClick={() => setEditing({ audit: label })}>
                  {audit.reportOn ? "Change" : "Enter the report's date"}
                </button>
              )
            }
          >
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
              {[
                ["Date on the report", audit.reportOn ? formatDate(audit.reportOn) : ""],
                ["Class", audit.grade],
                ["Reply (Form O)", replyLine(audit, now)],
                ["Committee's resolution", audit.resolution],
                ["Placed before the general body", audit.placedOn ? formatDate(audit.placedOn) : ""],
                ["Auditor", audit.auditor || [inApp(label)?.auditor?.name, inApp(label)?.auditor?.firm].filter(Boolean).join(", ")],
              ].map(([name, value]) => (
                <div key={name}>
                  <dt className="text-slate-500">{name}</dt>
                  <dd className={value ? "font-medium text-slate-900" : "text-slate-500"}>{value || "Not entered"}</dd>
                </div>
              ))}
            </dl>
          </Section>

          {openYears.map((year) => (
            <Section key={year} flush title={`Still open from FY ${year}`} description="Stays here every year until it is put right.">
              {list(before.filter((r) => r.year === year))}
            </Section>
          ))}

          <Section
            flush
            title={`Remarks on FY ${label}`}
            actions={
              canEdit && (
                <button type="button" className="btn btn-primary btn-sm no-print" onClick={() => setEditing({ remark: null })}>
                  <Icon name="plus" /> Add a remark
                </button>
              )
            }
          >
            {own.length ? (
              list(own)
            ) : (
              <EmptyState
                icon="message"
                title="No remarks entered"
                description={
                  canEdit
                    ? "When the audit report has come, type each remark of the auditor here with the society's reply. Remarks of an older audit can be added too."
                    : "The remarks of this audit are not entered yet."
                }
              />
            )}
          </Section>
        </div>
      )}

      {view === "form" && (
        <div className="no-print mb-5 space-y-3">
          {formYears.length > 1 && (
            <label className="flex max-w-xs items-center gap-3 text-sm font-medium text-slate-700">
              <span className="shrink-0">Audit of</span>
              <select className="input" value={formYear} onChange={(e) => setFormYear(e.target.value)}>
                {formYears.map((year) => (
                  <option key={year} value={year}>
                    FY {year}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!formRemarks.length && <Alert tone="info">No remarks are entered for FY {formYear}, so this is an empty form to fill in by hand. If the auditor made no remarks, ask whether an empty one is to be sent.</Alert>}
          {weak.length > 0 && (
            <Alert
              tone="warning"
              action={
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setView("remarks")}>
                  See the remarks
                </button>
              }
            >
              {weak.length === 1 ? "One reply doesn't" : `${weak.length} replies don't`} say yet what was done, and when. The Registrar&apos;s office asks for that.
            </Alert>
          )}
          {(left || !named) && (
            <Alert
              tone="info"
              action={
                left && canEdit ? (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing({ audit: formYear })}>
                    Enter {left.includes(" and ") ? "them" : "it"}
                  </button>
                ) : undefined
              }
            >
              {left && <>Left open on the form: {left}. </>}
              {!named && of && !askAuditor(formYear) && (
                <>
                  The auditor&apos;s name comes from{" "}
                  <Link className="link" href={`/society/${societyId}/year/${of.id}/accounts`}>
                    Final accounts
                  </Link>
                  .
                </>
              )}
            </Alert>
          )}
        </div>
      )}
      {paper && <PaperView paper={paper} />}

      {editing && "audit" in editing && (
        <AuditDialog
          societyId={societyId}
          yearId={yearId}
          label={editing.audit}
          audit={auditOf(records, editing.audit, inApp(editing.audit)?.auditor || null)}
          askAuditor={askAuditor(editing.audit)}
          records={records}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setSaved(`Audit of FY ${editing.audit} saved.`);
            data.reload();
          }}
        />
      )}
      {editing && "remark" in editing && (
        <RemarkDialog
          societyId={societyId}
          yearId={yearId}
          yearLabel={auditedLast}
          remark={editing.remark}
          ready={readyRemarks(records, auditedLast, { all: members.length, nominated })}
          onClose={() => setEditing(null)}
          onSaved={(text) => {
            setEditing(null);
            setSaved(text);
            data.reload();
          }}
        />
      )}
      {saved && <SavedNote text={saved} onClose={() => setSaved("")} />}
    </div>
  );
}
