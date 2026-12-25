/**
 * A letter, a notice, a form or a certificate, written once as a list of
 * lines: the page shows and prints them (PaperView.tsx), and Word opens them,
 * so that the Secretary can change a word before it is signed.
 */
import {
  isLandscape,
  para,
  saveWordFile,
  sectionProps,
  signatures as wordSignatures,
  table as wordTable,
  wordDocument,
} from "@/lib/docx";
import type { SocietyProfile } from "@/lib/society";
import type { ExcelTable } from "@/lib/tableExcel";

/** Where somebody signs: a post, or a name with lines above and below it. */
export type PlaceToSign = string | NonNullable<ExcelTable["signatures"]>[number];

export type PaperLine =
  /** A paragraph; "\n" starts a new line in it (an address). */
  | { kind: "text"; text: string; bold?: boolean; small?: boolean; align?: "center" | "right" }
  | { kind: "heading"; text: string }
  | { kind: "list"; items: string[]; numbered?: boolean }
  /** What it is and what it says, side by side: "Regd. No." – "…". An empty answer prints a line to write on. */
  | { kind: "facts"; rows: Array<[label: string, value: string]> }
  | { kind: "table"; table: ExcelTable }
  /** Room to write by hand: the words, then a ruled line, and more ruled lines below it. */
  | { kind: "fill"; label: string; lines?: number }
  | { kind: "sign"; places: PlaceToSign[] }
  /** Room between two parts; "cut" with a dotted line for the scissors, "page" on a new page. */
  | { kind: "gap"; as?: "cut" | "page" };

export interface Paper {
  society: SocietyProfile;
  title: string;
  /** Under the title: the date, the financial year. */
  subtitle?: string;
  lines: PaperLine[];
  /** Printed sideways: a table with many columns. */
  landscape?: boolean;
  /** Without the society's name on top: slips that carry their own (several on a page). */
  noHead?: boolean;
}

export const placeToSign = (place: PlaceToSign): Exclude<PlaceToSign, string> =>
  typeof place === "string" ? { above: [], name: place, below: [] } : place;

/** The lines under the society's name. */
export const societyLines = (s: SocietyProfile): string[] =>
  [[s.registrationNo && `Regd. No. ${s.registrationNo}`, s.gstin && `GSTIN ${s.gstin}`].filter(Boolean).join(" · "), s.address].filter(Boolean);

const TEXT = 21; // half-points
const SMALL = 18;

function lineXml(line: PaperLine, landscape: boolean): string {
  switch (line.kind) {
    case "text":
      return para(line.text, { bold: line.bold, align: line.align, size: line.small ? SMALL : TEXT, after: 140 });
    case "heading":
      return para(line.text, { bold: true, size: 23, before: 160, after: 80, keepNext: true });
    case "list":
      return line.items
        .map((item, i) => para(`${line.numbered ? `${i + 1}.` : "•"}  ${item}`, { size: TEXT, after: 80, indent: { left: 480, hanging: 340 } }))
        .join("");
    case "facts":
      return line.rows.map(([label, value]) => para(`${label}: ${value || "_".repeat(40)}`, { size: TEXT, after: 60 })).join("") + para("", { after: 60 });
    case "table":
      // Without the line after it, Word joins two tables into one.
      return [
        ...line.table.title.map((t) => para(t, { bold: true, size: TEXT, after: 60, keepNext: true })),
        wordTable({ ...line.table, landscape }),
        ...(line.table.notes || []).map((n) => para(n, { size: SMALL, before: 60 })),
        para("", { after: 140 }),
      ].join("");
    case "fill":
      return [line.label ? `${line.label} ${"_".repeat(50)}` : "_".repeat(78), ...Array.from({ length: line.lines || 0 }, () => "_".repeat(78))]
        .map((text) => para(text, { size: TEXT, after: 160 }))
        .join("");
    case "sign":
      return para("", { after: 200, keepNext: true }) + wordSignatures(line.places.map(placeToSign), landscape) + para("", { after: 60 });
    case "gap":
      return line.as === "page" ? para("", { newPage: true }) : para("", { after: line.as === "cut" ? 240 : 120, rule: line.as === "cut" ? "dashed" : undefined });
  }
}

/** document.xml of some papers, each on a page of its own. */
export function papersXml(papers: Paper[]): string {
  const sideways = (p: Paper) => p.landscape ?? p.lines.some((l) => l.kind === "table" && isLandscape(l.table));
  const body = papers.map((paper, i) => {
    const landscape = sideways(paper);
    const head = paper.noHead
      ? []
      : [
          para(paper.society.name || "Society", { bold: true, size: 30, align: "center", after: 20, keepNext: true }),
          ...societyLines(paper.society).map((t) => para(t.replace(/[\s,]*\n\s*/g, ", "), { size: SMALL, align: "center", keepNext: true })),
          para("", { rule: "single", after: 160 }),
        ];
    return [
      ...head,
      ...(paper.title ? [para(paper.title, { bold: true, size: 25, align: "center", after: paper.subtitle ? 30 : 200, keepNext: true })] : []),
      ...(paper.subtitle ? [para(paper.subtitle, { size: TEXT, align: "center", after: 200, keepNext: true })] : []),
      ...paper.lines.map((line) => lineXml(line, landscape)),
      // Every paper but the last ends its own section, so that each lies the way its table needs.
      ...(i < papers.length - 1 ? [para("", { section: sectionProps(landscape) })] : []),
    ].join("");
  });
  return wordDocument(body.join(""), papers.length > 0 && sideways(papers[papers.length - 1]));
}

/** Download them as one Word file (name without or with ".docx"). */
export const downloadPapers = (papers: Paper[], filename: string) => saveWordFile(papersXml(papers), filename);
