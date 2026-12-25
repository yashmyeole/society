"use client";

import { Fragment, type ReactNode } from "react";
import { AutoDownload } from "@/components/AutoDownload";
import { DocumentHeader } from "@/components/DocumentHeader";
import { Icon } from "@/components/Icon";
import { ReportTable } from "@/components/ReportTable";
import { PageHeader } from "@/components/ui";
import { type Paper, type PaperLine, downloadPapers, placeToSign } from "@/lib/paper";
import { fileName } from "@/lib/tableExcel";

function Line({ line }: { line: PaperLine }) {
  switch (line.kind) {
    case "text":
      return (
        <p className={`whitespace-pre-line ${line.bold ? "font-semibold" : ""} ${line.small ? "paper-small text-sm" : ""} ${line.align === "center" ? "text-center" : line.align === "right" ? "text-right" : ""}`}>
          {line.text}
        </p>
      );
    case "heading":
      return <h2 className="paper-heading pt-2 font-semibold text-slate-900">{line.text}</h2>;
    case "list": {
      const items = line.items.map((item, i) => <li key={i}>{item}</li>);
      return line.numbered ? <ol className="list-decimal space-y-1 pl-6">{items}</ol> : <ul className="list-disc space-y-1 pl-6">{items}</ul>;
    }
    case "facts":
      return (
        <dl className="paper-facts grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[minmax(9rem,34%)_1fr]">
          {line.rows.map(([label, value], i) => (
            <Fragment key={i}>
              <dt className="text-slate-600">{label}</dt>
              <dd className={`whitespace-pre-line pb-1 font-medium text-slate-900 sm:pb-0 ${value ? "" : "min-h-[1.5em] border-b border-dotted border-slate-400"}`}>{value}</dd>
            </Fragment>
          ))}
        </dl>
      );
    case "table":
      return (
        <div>
          {line.table.title.map((t, i) => (
            <p key={i} className="mb-1 font-semibold text-slate-900">
              {t}
            </p>
          ))}
          <ReportTable table={line.table} />
        </div>
      );
    case "fill":
      return (
        <div>
          <p className="flex items-end gap-2">
            <span>{line.label}</span>
            <span className="min-w-16 flex-1 border-b border-dotted border-slate-500" />
          </p>
          {Array.from({ length: line.lines || 0 }, (_, i) => (
            <p key={i} className="h-8 border-b border-dotted border-slate-500" />
          ))}
        </div>
      );
    case "sign":
      return (
        <div className="paper-sign grid gap-x-6 pt-2 text-center text-sm" style={{ gridTemplateColumns: `repeat(${Math.max(line.places.length, 2)}, minmax(0, 1fr))` }}>
          {line.places.map(placeToSign).map((place, i) => (
            // Three rows shared by all places, so that the lines to sign on are level.
            <div key={i} className={`row-span-3 grid grid-rows-subgrid gap-y-0 ${line.places.length === 1 ? "col-start-2" : ""}`}>
              <div>
                {place.above.map((text, n) => (
                  <p key={n}>{text}</p>
                ))}
              </div>
              <div className="h-12 border-b border-slate-500" />
              <div className="pt-1">
                <p className="font-semibold text-slate-900">{place.name}</p>
                {place.below.map((text, n) => (
                  <p key={n} className="text-slate-600">
                    {text}
                  </p>
                ))}
              </div>
            </div>
          ))}
        </div>
      );
    case "gap":
      return line.as === "cut" ? (
        <div className="paper-cut border-t border-dashed border-slate-400" />
      ) : (
        <div className={line.as === "page" ? "print-new-page" : "h-2"} />
      );
  }
}

/** A paper as it prints. */
export function PaperView({ paper, first = true }: { paper: Paper; first?: boolean }) {
  return (
    <article
      className={`paper card print-part mx-auto w-full p-5 text-[0.95rem] leading-relaxed text-slate-900 sm:p-8 ${paper.landscape ? "print-wide max-w-5xl" : "max-w-3xl"} ${first ? "" : "print-new-page"}`}
    >
      {!paper.noHead && <DocumentHeader society={paper.society} title={paper.title} subtitle={paper.subtitle} />}
      <div className={paper.noHead ? "space-y-3" : "mt-5 space-y-3"}>
        {paper.lines.map((line, i) => (
          <Line key={i} line={line} />
        ))}
      </div>
    </article>
  );
}

/**
 * The page of a paper: what it is, the few things to choose or type for it,
 * then the paper itself as it prints. `papers` is empty while something it
 * needs is missing; the children say what.
 */
export function PaperPage({
  title,
  description,
  back,
  papers,
  file,
  actions,
  children,
}: {
  title: string;
  description: ReactNode;
  back?: { href: string; label: string };
  papers: Paper[];
  /** Words of the Word file's name; without them there is no Word file. */
  file?: string[];
  /** Other buttons, before "Word file" and "Print". */
  actions?: ReactNode;
  /** The choices for it and any notice. Not printed. */
  children?: ReactNode;
}) {
  const word = () => {
    if (file && papers.length) downloadPapers(papers, fileName(...file));
  };
  return (
    <div className="page">
      <div className="no-print">
        <PageHeader
          title={title}
          description={description}
          back={back}
          actions={
            <>
              {actions}
              {file && (
                <button type="button" className="btn btn-secondary" disabled={!papers.length} onClick={word} title="A file you can open and change in Microsoft Word or Google Docs">
                  <Icon name="file" /> Word file
                </button>
              )}
              <button type="button" className="btn btn-primary" disabled={!papers.length} onClick={() => window.print()}>
                <Icon name="printer" /> Print
              </button>
            </>
          }
        />
        {children}
      </div>
      <div className="space-y-6 print:space-y-0">
        {papers.map((paper, i) => (
          <PaperView key={i} paper={paper} first={i === 0} />
        ))}
      </div>
      {file && papers.length > 0 && <AutoDownload run={word} />}
    </div>
  );
}
