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
  /** Bold row(s) at the end, e.g. totals. */
  footer?: ExcelCell[][];
  /** Notes below the table. */
  notes?: string[];
  /** Print sideways (otherwise only tables with more than 6 columns are). */
  landscape?: boolean;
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
      const row = sheet.addRow(values.map((v) => (v === null ? "" : v)));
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
    t.rows.forEach((r) => addRow(r));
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
  });
  await downloadWorkbook(workbook, filename);
}

/** "Sample Society - Defaulters - 2025-2026.xlsx" style names, safe for files. */
export function fileName(...parts: string[]): string {
  return `${parts
    .filter(Boolean)
    .join(" - ")
    .replace(/[\\/:*?"<>|]/g, "-")}.xlsx`;
}
