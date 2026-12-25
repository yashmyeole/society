import type { ReactNode } from "react";
import { formatAmount } from "@/lib/format";
import type { ExcelCell, ExcelTable } from "@/lib/tableExcel";

/**
 * A report table on the page and on paper: the same columns, rows and
 * totals that go to Word and Excel (tableExcel.ts).
 */
export function ReportTable({
  table,
  title,
}: {
  table: ExcelTable;
  /** Name of the table, repeated on every page it takes in print. */
  title?: ReactNode;
}) {
  const { columns } = table;
  const cell = (value: ExcelCell, i: number, key: number) => {
    const money = !!columns[i]?.money;
    return (
      <td key={key} className={money ? "num" : columns[i]?.nowrap ? "whitespace-nowrap" : ""}>
        {value === null ? "" : typeof value === "number" && money ? formatAmount(value) : value}
      </td>
    );
  };
  return (
    <div className="overflow-x-auto print:overflow-visible">
      <table className="table report-table text-sm">
        <thead>
          {title && (
            <tr>
              <th colSpan={columns.length} className="table-title">
                {title}
              </th>
            </tr>
          )}
          <tr>
            {columns.map((c, i) => (
              <th key={i} className={c.money ? "num" : ""}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, r) => (
            <tr key={r} className={table.headings?.includes(r) ? "keep-next" : undefined}>{row.map((value, i) => cell(value, i, i))}</tr>
          ))}
          {/*
           * The totals and the remarks are lines of the same body, not a
           * <tfoot> and paragraphs after the table: only so does a browser
           * keep them with the last lines when the table runs over to
           * another page.
           */}
          {table.footer?.map((row, r) => (
            <tr key={`total-${r}`} className="closing table-total">
              {row.map((value, i) => cell(value, i, i))}
            </tr>
          ))}
          {table.notes && table.notes.length > 0 && (
            <tr className="closing table-notes">
              <td colSpan={columns.length}>
                {table.notes.map((note, i) => (
                  <p key={i}>{note}</p>
                ))}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
