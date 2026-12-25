"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AutoDownload } from "@/components/AutoDownload";
import { Icon } from "@/components/Icon";
import { PaperView } from "@/components/PaperView";
import type { AuditTabProps } from "@/components/audit/types";
import { Alert, Badge, Section } from "@/components/ui";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { type AuditPaper, type Marks, type Standing, auditFile, auditIndexPaper, countPapers, inWords, marksOf, standingOf } from "@/lib/auditFile";
import { formatDate } from "@/lib/dateFormat";
import { getFinancialYearRange } from "@/lib/memberDues";
import { downloadPapers } from "@/lib/paper";
import { type PaperState, recordPath, yearKey } from "@/lib/societyRecords";
import { fileName } from "@/lib/tableExcel";

const STANDINGS: Record<Standing, { word: string; tone: "green" | "slate" | "amber" }> = {
  in: { word: "In the file", tone: "green" },
  none: { word: "Not needed here", tone: "slate" },
  open: { word: "Still to come", tone: "amber" },
};

/** The audit file: which papers go in, in which order, and what is still to come. */
export function PapersTab({ societyId, yearId, base, data, accounts, chart, records, canEdit }: AuditTabProps) {
  const label = data.year?.year || "";
  const { reload } = data;
  /** What was marked here: shown at once, before it is saved. */
  const [marked, setMarked] = useState<Marks>({});
  const [failed, setFailed] = useState<{ id: string; text: string } | null>(null);
  const changed = useRef(false);
  // Many are marked one after the other: the year is read again only once, when this list is left.
  useEffect(
    () => () => {
      if (changed.current) reload();
    },
    [reload],
  );

  const marks: Marks = { ...marksOf(records, label), ...marked };
  const input = { data, chart, accounts, records };
  const { folders, leftOut, printed } = auditFile(input);
  const counts = countPapers(folders, marks, printed);
  const paper = auditIndexPaper(input, marks);
  const word = () => downloadPapers([paper], fileName(data.society.name, "Papers for the auditor", label));
  const range = getFinancialYearRange(label);

  const mark = async ({ id, name }: AuditPaper, state: PaperState) => {
    const before = marks[id] || null;
    const after = before === state ? null : state;
    setMarked((all) => ({ ...all, [id]: after }));
    setFailed(null);
    changed.current = true;
    try {
      await saveChanges(
        { [recordPath(societyId, "papers", yearKey(label), id)]: after },
        {
          societyId,
          yearId,
          action: "update",
          entity: "audit",
          entityId: id,
          summary: `${STANDINGS[after || "open"].word}: ${name}`,
          before: STANDINGS[before || "open"].word,
          after: STANDINGS[after || "open"].word,
        },
      );
    } catch (e) {
      setMarked((all) => ({ ...all, [id]: before }));
      setFailed({ id, text: saveErrorMessage(e) });
    }
  };

  return (
    <>
      <div className="no-print space-y-6">
        {!printed && range && (
          <Alert
            tone="info"
            title={accounts.yearOver ? `Nothing is entered in FY ${label} yet` : `The papers of FY ${label} go to the auditor after ${formatDate(range.end - 1)}`}
          >
            What the app prints is ready {accounts.yearOver ? "once the year is entered" : "then"}. A paper that is there already can be ticked now.
          </Alert>
        )}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-slate-900">
              {counts.open ? `${counts.in} of ${counts.in + counts.open} papers are ready` : `All ${counts.in} papers are ready`}
            </h2>
            <p className="mt-0.5 max-w-2xl text-sm text-slate-600">
              Put them in folders in this order, with the printed list on top. The grey text names the question of the audit forms that a paper answers.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <button type="button" className="btn btn-secondary" onClick={word} title="A file you can open and change in Microsoft Word or Google Docs">
              <Icon name="file" /> Word file
            </button>
            <button type="button" className="btn btn-primary" onClick={() => window.print()}>
              <Icon name="printer" /> Print the list
            </button>
          </div>
        </div>
        {folders.map((folder) => {
          const open = countPapers([folder], marks, printed).open;
          return (
            <Section
              key={folder.no}
              title={`${folder.no}. ${folder.name}`}
              actions={<Badge tone={open ? "amber" : "green"}>{open ? `${open} still to come` : "Complete"}</Badge>}
              flush
            >
              <ul className="divide-y divide-slate-200">
                {folder.papers.map((p, i) => (
                  <li key={p.id} className="grid gap-x-6 gap-y-1 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_16.5rem] sm:items-center sm:px-5">
                    <div className="flex gap-3">
                      <span className="tabular w-9 shrink-0 text-slate-500">
                        {folder.no}.{i + 1}
                      </span>
                      <div className="min-w-0">
                        <p className={standingOf(p, marks, printed) === "none" ? "text-slate-500" : "text-slate-900"}>{p.name}</p>
                        <p className="text-sm text-slate-500">
                          {p.question}
                          {p.help && (
                            <>
                              {" · "}
                              <Link href={`${base}${p.help.path}`} className="link">
                                {p.help.label}
                              </Link>
                            </>
                          )}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-6 pl-12 sm:pl-0">
                      {p.path ? (
                        <Link href={`${base}${p.path}`} className="link inline-flex min-h-10 items-center gap-2 text-sm">
                          <Icon name="printer" className="h-4 w-4" /> Print from the app
                        </Link>
                      ) : canEdit ? (
                        (["in", "none"] as const).map((state) => (
                          <label key={state} className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
                            <input type="checkbox" className="h-5 w-5" checked={marks[p.id] === state} onChange={() => mark(p, state)} />
                            {STANDINGS[state].word}
                          </label>
                        ))
                      ) : (
                        <Badge tone={STANDINGS[marks[p.id] || "open"].tone}>{STANDINGS[marks[p.id] || "open"].word}</Badge>
                      )}
                      {failed?.id === p.id && (
                        <p role="alert" className="basis-full text-sm text-red-700">
                          {failed.text}
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </Section>
          );
        })}
        {leftOut.length > 0 && (
          <p className="text-sm text-slate-600">
            The books show {inWords(leftOut.map((what) => `no ${what}`))}, so nothing about {leftOut.length > 1 ? "them" : "it"} is in the list.
          </p>
        )}
      </div>
      <div className="print-only">
        <PaperView paper={paper} />
      </div>
      <AutoDownload run={word} />
    </>
  );
}
