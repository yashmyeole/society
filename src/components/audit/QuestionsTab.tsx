"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AutoDownload } from "@/components/AutoDownload";
import { Icon } from "@/components/Icon";
import { PaperView } from "@/components/PaperView";
import { SavedNote } from "@/components/SavedNote";
import { FactsDialog } from "@/components/audit/FactsDialog";
import type { AuditTabProps } from "@/components/audit/types";
import { Alert, Badge, Section } from "@/components/ui";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { answersInput } from "@/lib/auditAnswers";
import { AUDIT_FORMS, type Answered, type AuditForm, type Need, PLACES, answerToKeep, answersOf, formPaper, openAt } from "@/lib/auditForms";
import { factsFilled } from "@/lib/factsForm";
import { yearLabelBefore } from "@/lib/format";
import { downloadPapers } from "@/lib/paper";
import { type Answers, recordPath, yearKey } from "@/lib/societyRecords";
import { fileName } from "@/lib/tableExcel";

/**
 * The questions of the audit forms with their answers, drafted from the
 * books: read through, corrected, printed and handed to the auditor.
 */
export function QuestionsTab({ societyId, yearId, base, data, accounts, previous, chart, records, canEdit }: AuditTabProps) {
  const label = data.year?.year || "";
  /** Kept since the page was opened; null: back to the draft. The books aren't read again for every answer. */
  const [kept, setKept] = useState<Record<string, string | null>>({});
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [askFacts, setAskFacts] = useState(false);

  // The other tabs read the answers from the page's data.
  const { reload } = data;
  const touched = useRef(false);
  useEffect(
    () => () => {
      if (touched.current) reload();
    },
    [reload],
  );

  const input = useMemo(() => answersInput(data, { accounts, previous, chart, records }), [data, accounts, previous, chart, records]);
  const answers = useMemo(() => {
    const own: Answers = {};
    Object.entries({ ...records.answers[yearKey(label)], ...kept }).forEach(([id, text]) => {
      if (text) own[id] = text;
    });
    return input && answersOf(input, own);
  }, [input, records, label, kept]);
  if (!input || !answers) return <Alert tone="warning">The dates of this financial year couldn&apos;t be read from its name.</Alert>;

  const lastYear = records.answers[yearKey(yearLabelBefore(label))] || {};
  const papers = AUDIT_FORMS.map((form) => formPaper(form, answers, input));
  const word = () => downloadPapers(papers, fileName(data.society.name, "Audit forms 1 and 28", label));
  const open = Array.from(answers.values()).filter((a) => a.open).length;
  const { filled, of } = factsFilled(records.facts);

  const keep = async (form: AuditForm, { question, draft, text, changed }: Answered, typed: string) => {
    const { id, no } = question;
    const before = changed ? text : null;
    const next = answerToKeep(typed, draft);
    if (next === before && !failed[id]) return;
    touched.current = true;
    setKept((all) => ({ ...all, [id]: next }));
    const problem = (message: string) => setFailed((all) => ({ ...all, [id]: message }));
    try {
      await saveChanges(
        { [recordPath(societyId, "answers", yearKey(label), id)]: next },
        {
          societyId,
          yearId,
          action: next ? "update" : "delete",
          entity: "audit",
          entityId: id,
          summary: `Answer for the auditor, FY ${label}, ${form.short}, question ${no}${next ? `: ${next}` : ": back to the one from the books"}`,
          before: before && { answer: before },
          after: next && { answer: next },
        },
      );
      problem("");
      setNote(`Saved: ${form.short}, question ${no}`);
    } catch (e) {
      problem(saveErrorMessage(e));
    }
  };

  const place = (to: NonNullable<Need["place"]>) =>
    to === "facts" ? (
      canEdit ? (
        <button type="button" className="link" onClick={() => setAskFacts(true)}>
          {PLACES[to]}
        </button>
      ) : (
        PLACES[to]
      )
    ) : (
      <Link className="link" href={to === "society" ? `/society/${societyId}` : `${base}${to}`}>
        {PLACES[to]}
      </Link>
    );

  return (
    <>
      <div className="no-print space-y-6">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <p className="max-w-2xl text-sm text-slate-600">
            What the auditor has to answer in Forms No. 1 and No. 28 (Maharashtra), answered from the books as far as they go.
            {canEdit && " Correct what isn't right: it is saved when you leave the box. Empty a box, and the answer from the books comes back."}
          </p>
          <div className="flex flex-wrap gap-2 lg:shrink-0">
            {canEdit && (
              <button type="button" className="btn btn-secondary" onClick={() => setAskFacts(true)}>
                <Icon name="edit" /> Facts about the society ({filled} of {of})
              </button>
            )}
            <button type="button" className="btn btn-secondary" onClick={word} title="A file you can open and change in Microsoft Word or Google Docs">
              <Icon name="file" /> Word file
            </button>
            <button type="button" className="btn btn-primary" onClick={() => window.print()}>
              <Icon name="printer" /> Print
            </button>
          </div>
        </div>

        {open > 0 ? (
          <Alert tone="info" title={`${open} of ${answers.size} questions still need an answer`}>
            <ul className="mt-1 space-y-1">
              {openAt(answers).map(({ place: at, forms }) => (
                <li key={at || "own"}>
                  {at ? place(at) : <span className="font-semibold">Only the society knows</span>}
                  {" – "}
                  {forms.map(({ form, questions }, i) => (
                    <span key={form.id}>
                      {i > 0 && "; "}
                      {form.short}:{" "}
                      {questions.map((q, n) => (
                        <span key={q.id}>
                          {n > 0 && ", "}
                          <a className="whitespace-nowrap underline" href={`#${q.id}`}>
                            {q.no}
                          </a>
                        </span>
                      ))}
                    </span>
                  ))}
                </li>
              ))}
            </ul>
          </Alert>
        ) : (
          <Alert tone="success" title="Every question has an answer">
            Read them through once more, then print them for the auditor.
          </Alert>
        )}

        {AUDIT_FORMS.map((form) => (
          <Section key={form.id} title={form.name} description={form.about} flush>
            {form.groups.map((group) => (
              <div key={group.title}>
                <h3 className="border-b border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold text-slate-700 sm:px-5">
                  {group.no && `${group.no}. `}
                  {group.title}
                </h3>
                <div className="divide-y divide-slate-100 border-b border-slate-200">
                  {group.questions.map(({ id, need }) => {
                    const answered = answers.get(id) as Answered;
                    return (
                      <Answer
                        key={id}
                        answered={answered}
                        lastYear={lastYear[id]}
                        canEdit={canEdit}
                        failed={failed[id]}
                        need={
                          need?.place ? (
                            <>
                              In {place(need.place)}, {need.text}
                            </>
                          ) : (
                            need?.text
                          )
                        }
                        onKeep={(typed) => keep(form, answered, typed)}
                      />
                    );
                  })}
                </div>
              </div>
            ))}
          </Section>
        ))}
      </div>

      <div className="print-only">
        {papers.map((paper, i) => (
          <PaperView key={i} paper={paper} first={i === 0} />
        ))}
      </div>

      <AutoDownload run={word} />
      {askFacts && (
        <FactsDialog
          societyId={societyId}
          yearId={yearId}
          label={label}
          records={records}
          onClose={() => setAskFacts(false)}
          onSaved={() => {
            setAskFacts(false);
            setNote("Facts about the society saved");
            reload();
          }}
        />
      )}
      {note && <SavedNote text={note} onClose={() => setNote("")} />}
    </>
  );
}

/** One question: what is asked, the answer to correct, and where it comes from. */
function Answer({
  answered: { question, draft, text, changed, open },
  lastYear,
  canEdit,
  failed,
  need,
  onKeep,
}: {
  answered: Answered;
  /** What was typed for the same question last year. */
  lastYear?: string;
  canEdit: boolean;
  failed?: string;
  need: React.ReactNode;
  onKeep: (typed: string) => void;
}) {
  const [typed, setTyped] = useState(text);
  const [shown, setShown] = useState(text);
  // A new answer from outside (the facts were saved), unless something is being typed.
  if (shown !== text) {
    setShown(text);
    if (typed === shown) setTyped(text);
  }
  const leave = (value: string) => {
    setTyped(answerToKeep(value, draft) ?? draft);
    onKeep(value);
  };
  const boxId = `answer-${question.id}`;
  const choices = question.choices?.filter((choice) => choice !== lastYear);

  return (
    <div id={question.id} className="grid scroll-mt-40 gap-x-6 gap-y-2 px-4 py-3 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:px-5">
      <label htmlFor={canEdit ? boxId : undefined} className="flex gap-3 text-sm text-slate-700 md:pt-2">
        <span className="shrink-0 font-semibold text-slate-900 md:w-20">{question.no}</span>
        <span>{question.question}</span>
      </label>
      <div className="min-w-0 space-y-1.5">
        {canEdit ? (
          <textarea
            id={boxId}
            className="input min-h-10 [field-sizing:content]"
            rows={Math.max(1, Math.ceil(typed.length / 60))}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onBlur={(e) => leave(e.target.value)}
          />
        ) : (
          text && <p className="whitespace-pre-line text-sm text-slate-900 md:pt-2">{text}</p>
        )}
        {failed && (
          <p className="text-sm font-medium text-red-700">
            Not saved: {failed}{" "}
            <button type="button" className="link" onClick={() => leave(typed)}>
              Try again
            </button>
          </p>
        )}
        {question.auditors && <p className="text-xs text-slate-500">The auditor fills this in.</p>}
        {changed && draft && (
          <p className="text-sm text-slate-600">
            <Badge tone="blue">Changed</Badge> From the books: {draft}
          </p>
        )}
        {open && (
          <p className="text-sm text-amber-800">
            {text ? "Not complete yet." : "No answer yet."} {canEdit && need}
          </p>
        )}
        {canEdit && lastYear && lastYear !== text && (
          <p className="text-sm text-slate-600">
            Last year: “{lastYear}”{" "}
            <button type="button" className="link" onClick={() => leave(lastYear)}>
              Use this
            </button>
          </p>
        )}
        {canEdit && open && choices && choices.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {choices.map((choice) => (
              <button key={choice} type="button" className="btn btn-secondary btn-sm py-1 text-left whitespace-normal" onClick={() => leave(choice)}>
                {choice}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
