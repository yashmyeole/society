import ExcelJS from "exceljs";
import { isLandscape } from "@/lib/docx";
import { downloadWorkbook } from "@/lib/ledgerExcel";

export interface ExcelColumn {
  header: string;
  width?: number;
  /** Amount column: number format with 2 decimals, right aligned. */
  money?: boolean;
  /** Kept on one line in print, like a flat number. */
  nowrap?: boolean;
}

export type ExcelCell = string | number | null;

export interface ExcelTable {
  sheet: string;
  /** Lines above the table (society, report name, period). */
  title: string[];
  columns: ExcelColumn[];
  rows: ExcelCell[][];
  /** Which rows only head the ones after them: bold, and never the last on a page. */
  headings?: number[];
  /** Bold row(s) at the end, e.g. totals. */
  footer?: ExcelCell[][];
  /** Notes below the table. */
  notes?: string[];
  /** Print sideways (otherwise only tables with more than 6 columns are). */
  landscape?: boolean;
  /** Places to sign side by side under the notes, each with the lines above and below the signature. */
  signatures?: Array<{ above: string[]; name: string; below: string[] }>;
}

const border = {
  top: { style: "thin" as const },
  left: { style: "thin" as const },
  bottom: { style: "thin" as const },
  right: { style: "thin" as const },
};

/**
 * Excel sheet names: at most 31 characters, none of \\ / * ? : [ ], no apostrophe at either end,
 * each used once (in any case).
 */
export function sheetName(wanted: string, used: Set<string>): string {
  const clean = wanted.replace(/[\\/*?:[\]]/g, " ");
  const cut = (length: number) => clean.slice(0, length).replace(/^'+|'+$/g, "");
  let name = cut(31) || "Sheet";
  let n = 2;
  while (used.has(name.toLowerCase())) name = `${cut(28)} ${n++}`;
  used.add(name.toLowerCase());
  return name;
}

/** One sheet per table, plain and printable. */
export async function downloadTables(tables: ExcelTable[], filename: string) {
  const workbook = new ExcelJS.Workbook();
  const used = new Set<string>();
  tables.forEach((t) => {
    const sheet = workbook.addWorksheet(sheetName(t.sheet, used), {
      pageSetup: { paperSize: 9, orientation: isLandscape(t) ? "landscape" : "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });
    sheet.columns = t.columns.map((c) => ({ width: c.width ?? (c.money ? 15 : 20) }));

    t.title.forEach((line, i) => {
      const row = sheet.addRow([line]);
      sheet.mergeCells(row.number, 1, row.number, t.columns.length);
      row.getCell(1).font = { bold: true, size: i === 0 ? 14 : 11 };
      row.getCell(1).alignment = { horizontal: "center" };
    });
    if (t.title.length) sheet.addRow([]);

    const header = sheet.addRow(t.columns.map((c) => c.header));
    header.eachCell((cell, col) => {
      cell.font = { bold: true };
      cell.border = border;
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } };
      cell.alignment = { vertical: "middle", wrapText: true, horizontal: t.columns[col - 1]?.money ? "right" : "left" };
    });

    const addRow = (values: ExcelCell[], bold = false) => {
      const row = sheet.addRow(values.map((v) => (v === null ? "" : typeof v === "number" && Math.abs(v) < 0.005 ? 0 : v)));
      t.columns.forEach((c, i) => {
        const cell = row.getCell(i + 1);
        cell.border = border;
        if (bold) cell.font = { bold: true };
        if (c.money) {
          cell.numFmt = "#,##,##0.00;[Red]-#,##,##0.00";
          cell.alignment = { horizontal: "right" };
        } else {
          cell.alignment = { wrapText: true, vertical: "top" };
        }
      });
    };
    t.rows.forEach((r, i) => addRow(r, t.headings?.includes(i)));
    t.footer?.forEach((r) => addRow(r, true));

    if (t.notes?.length) {
      sheet.addRow([]);
      t.notes.forEach((note) => {
        const row = sheet.addRow([note]);
        sheet.mergeCells(row.number, 1, row.number, t.columns.length);
        row.getCell(1).font = { italic: true, size: 9 };
        row.getCell(1).alignment = { wrapText: true };
      });
    }
    addSignatures(sheet, t);
  });
  await downloadWorkbook(workbook, filename);
}

/** The places to sign share the table's columns, about evenly by their widths. */
export function signatureColumns(widths: number[], places: number): Array<[number, number]> {
  const total = widths.reduce((s, w) => s + w, 0);
  const out: Array<[number, number]> = [];
  let from = 0;
  let done = 0;
  for (let i = 0; i < places; i++) {
    let to = from;
    done += widths[to] ?? 0;
    // On to the next column while that comes nearer to an even share, leaving one for each place to come.
    while (to + 1 < widths.length - (places - 1 - i) && done + widths[to + 1] / 2 <= (total * (i + 1)) / places) done += widths[++to];
    if (i === places - 1) to = widths.length - 1;
    out.push([from + 1, to + 1]);
    from = to + 1;
  }
  return out;
}

function addSignatures(sheet: ExcelJS.Worksheet, t: ExcelTable) {
  const places = t.signatures || [];
  if (!places.length || places.length > t.columns.length) return;
  const spans = signatureColumns(t.columns.map((c) => c.width ?? (c.money ? 15 : 20)), places.length);
  const line = (texts: string[], look: { bold?: boolean; top?: boolean } = {}) => {
    const row = sheet.addRow([]);
    spans.forEach(([from, to], i) => {
      if (to > from) sheet.mergeCells(row.number, from, row.number, to);
      const cell = row.getCell(from);
      cell.value = texts[i] || "";
      cell.font = { size: 10, bold: look.bold };
      cell.alignment = { horizontal: "center", vertical: "top", wrapText: true };
    });
    return row;
  };
  sheet.addRow([]);
  const above = Math.max(...places.map((p) => p.above.length));
  // The last lines above a signature stand right over it.
  for (let i = 0; i < above; i++) line(places.map((p) => p.above[i - (above - p.above.length)] || ""));
  sheet.addRow([]).height = 42;
  line(places.map((p) => p.name), { bold: true });
  const below = Math.max(...places.map((p) => p.below.length));
  for (let i = 0; i < below; i++) line(places.map((p) => p.below[i] || ""));
}

/** "Sample Society - Defaulters - 2025-2026.xlsx" style names, safe for files. */
export function fileName(...parts: string[]): string {
  return `${parts
    .filter(Boolean)
    .join(" - ")
    .replace(/[\\/:*?"<>|]/g, "-")}.xlsx`;
}
