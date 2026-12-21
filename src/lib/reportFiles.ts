import { downloadWord } from "@/lib/docx";
import { type ExcelTable, downloadTables } from "@/lib/tableExcel";

/** The two kinds of file a report downloads as. */
export type FileKind = "excel" | "word";

/** Download a report's tables as an Excel or a Word file (same figures). */
export async function saveTables(kind: FileKind, tables: ExcelTable[], filename: string) {
  if (kind === "word") downloadWord(tables, filename);
  else await downloadTables(tables, filename);
}
