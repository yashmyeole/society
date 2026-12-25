/**
 * Word files (.docx) made in the browser, with no extra packages: a .docx is
 * a zip of a few XML files. Reports pass the same tables they give to Excel
 * (ExcelTable from tableExcel.ts), so the figures match. Each table gets its
 * own page: the society's name and the report's title on top, the table
 * (its heading row repeats on every page), totals in bold and notes below.
 * Opens in Microsoft Word, Google Docs, WPS Office and LibreOffice.
 */
import type { ExcelCell, ExcelTable } from "@/lib/tableExcel";

// ---- zip (stored, no compression: small files, simple and safe) --------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A zip of the given files, uncompressed. */
export function zipFiles(files: Array<{ name: string; data: string | Uint8Array }>, date = new Date()): Uint8Array {
  const enc = new TextEncoder();
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const dosDate = ((Math.max(1980, date.getFullYear()) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = typeof f.data === "string" ? enc.encode(f.data) : f.data;
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true); // version needed
    local.setUint16(6, 0x0800, true); // names are UTF-8
    local.setUint16(8, 0, true); // stored
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), name, data);

    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true); // made by
    entry.setUint16(6, 20, true); // needed
    entry.setUint16(8, 0x0800, true);
    entry.setUint16(10, 0, true);
    entry.setUint16(12, dosTime, true);
    entry.setUint16(14, dosDate, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, data.length, true);
    entry.setUint32(24, data.length, true);
    entry.setUint16(28, name.length, true);
    entry.setUint32(42, offset, true); // where its local header starts
    central.push(new Uint8Array(entry.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const centralSize = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of all) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// ---- document --------------------------------------------------------------------

const esc = (s: string) =>
  s
    // Characters XML doesn't allow (control codes) would make Word refuse the file.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const inr = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 123456.5 -> "1,23,456.50" (amount columns; the heading says ₹). */
export const wordAmount = (v: number) => (Number.isFinite(v) ? inr.format(Math.abs(v) >= 0.005 ? v : 0) : "");

const cellText = (v: ExcelCell, money: boolean) =>
  v === null || v === undefined ? "" : typeof v === "number" ? (money ? wordAmount(v) : String(v)) : v;

export interface RunStyle {
  bold?: boolean;
  size?: number; // half-points
  color?: string;
}

function run(text: string, style: RunStyle = {}): string {
  const props = [
    '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>',
    style.bold ? "<w:b/>" : "",
    style.color ? `<w:color w:val="${style.color}"/>` : "",
    style.size ? `<w:sz w:val="${style.size}"/><w:szCs w:val="${style.size}"/>` : "",
  ].join("");
  const lines = text.split("\n");
  return lines
    .map(
      (line, i) =>
        `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}${i ? "<w:br/>" : ""}<w:t xml:space="preserve">${esc(line)}</w:t></w:r>`,
    )
    .join("");
}

/** One paragraph. */
export function para(
  text: string,
  opts: RunStyle & {
    align?: "left" | "center" | "right";
    before?: number;
    after?: number;
    keepNext?: boolean;
    section?: string;
    /** Begins a new page. */
    newPage?: boolean;
    /** Set in from the left margin, its first line by less (a list). Twips. */
    indent?: { left: number; hanging: number };
    /** A line under it. */
    rule?: "single" | "dashed";
  } = {},
): string {
  const pPr = [
    opts.keepNext ? "<w:keepNext/>" : "",
    opts.newPage ? "<w:pageBreakBefore/>" : "",
    opts.rule ? `<w:pBdr><w:bottom w:val="${opts.rule}" w:sz="6" w:space="4" w:color="64748B"/></w:pBdr>` : "",
    `<w:spacing w:before="${opts.before ?? 0}" w:after="${opts.after ?? 0}"/>`,
    opts.indent ? `<w:ind w:left="${opts.indent.left}" w:hanging="${opts.indent.hanging}"/>` : "",
    opts.align && opts.align !== "left" ? `<w:jc w:val="${opts.align}"/>` : "",
    // A section ends with this paragraph (its page size and direction).
    opts.section || "",
  ].join("");
  return `<w:p><w:pPr>${pPr}</w:pPr>${text ? run(text, opts) : ""}</w:p>`;
}

const A4 = { w: 11906, h: 16838 }; // twips
const MARGIN = 850; // 1.5 cm

export function sectionProps(landscape: boolean): string {
  const [w, h] = landscape ? [A4.h, A4.w] : [A4.w, A4.h];
  return `<w:sectPr><w:pgSz w:w="${w}" w:h="${h}"${landscape ? ' w:orient="landscape"' : ""}/><w:pgMar w:top="${MARGIN}" w:right="${MARGIN}" w:bottom="${MARGIN}" w:left="${MARGIN}" w:header="425" w:footer="425" w:gutter="0"/></w:sectPr>`;
}

export const isLandscape = (t: ExcelTable) => t.landscape ?? t.columns.length > 6;

/** A table with its columns, rows and totals. */
export function table(t: ExcelTable): string {
  const usable = (isLandscape(t) ? A4.h : A4.w) - 2 * MARGIN;
  const weights = t.columns.map((c) => c.width ?? (c.money ? 15 : 20));
  const total = weights.reduce((s, w) => s + w, 0) || 1;
  const widths = weights.map((w) => Math.floor((usable * w) / total));
  const border = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="94A3B8"/>`;
  const tblPr = `<w:tblPr><w:tblW w:w="${widths.reduce((s, w) => s + w, 0)}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(border).join("")}</w:tblBorders><w:tblCellMar><w:left w:w="70" w:type="dxa"/><w:right w:w="70" w:type="dxa"/></w:tblCellMar></w:tblPr>`;
  const grid = `<w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>`;
  const cell = (text: string, i: number, o: { bold?: boolean; shade?: boolean; header?: boolean; keepNext?: boolean }) => {
    const money = !!t.columns[i]?.money;
    const tcPr = `<w:tcPr><w:tcW w:w="${widths[i]}" w:type="dxa"/>${o.shade ? '<w:shd w:val="clear" w:color="auto" w:fill="E2E8F0"/>' : ""}</w:tcPr>`;
    const negative = !o.header && money && text.startsWith("-");
    return `<w:tc>${tcPr}${para(text, { bold: o.bold, keepNext: o.keepNext, align: money ? "right" : "left", size: 18, color: negative ? "B91C1C" : undefined })}</w:tc>`;
  };
  const row = (cells: string[], o: { bold?: boolean; shade?: boolean; header?: boolean; keepNext?: boolean }) =>
    `<w:tr>${o.header ? "<w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>" : "<w:trPr><w:cantSplit/></w:trPr>"}${cells.map((c, i) => cell(c, i, o)).join("")}</w:tr>`;
  const body = (values: ExcelCell[][], bold: boolean, headings?: number[]) =>
    values
      .map((r, n) => {
        const heads = !!headings?.includes(n);
        return row(t.columns.map((c, i) => cellText(r[i] ?? null, !!c.money)), { bold: bold || heads, shade: bold, keepNext: heads });
      })
      .join("");
  return `<w:tbl>${tblPr}${grid}${row(
    t.columns.map((c) => c.header),
    { bold: true, shade: true, header: true },
  )}${body(t.rows, false, t.headings)}${body(t.footer || [], true)}</w:tbl>`;
}

/** Places to sign side by side: a table without lines, with room for the signature. */
export function signatures(places: NonNullable<ExcelTable["signatures"]>, landscape: boolean): string {
  const width = Math.floor(((landscape ? A4.h : A4.w) - 2 * MARGIN) / places.length);
  const center = (text: string, bold = false) => para(text, { align: "center", size: 18, bold, keepNext: true });
  const cells = (content: (place: (typeof places)[number]) => string, extra = "") =>
    `<w:tr><w:trPr><w:cantSplit/>${extra}</w:trPr>${places
      .map((p) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/><w:vAlign w:val="${extra ? "bottom" : "top"}"/></w:tcPr>${content(p)}</w:tc>`)
      .join("")}</w:tr>`;
  const lines = (texts: string[]) => (texts.length ? texts : [""]).map((t) => center(t)).join("");
  return `<w:tbl><w:tblPr><w:tblW w:w="${width * places.length}" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${places
    .map(() => `<w:gridCol w:w="${width}"/>`)
    .join("")}</w:tblGrid>${cells((p) => lines(p.above), '<w:trHeight w:val="280"/>')}${cells(() => center(""), '<w:trHeight w:val="850"/>')}${cells(
    (p) => center(p.name, true) + p.below.map((t) => center(t)).join(""),
  )}</w:tbl>`;
}

export interface WordReportOptions {
  /** Printed small at the end of each report, e.g. "Prepared on 21/12/2026". */
  preparedNote?: string;
}

/** document.xml for the tables, one report per page. */
export function documentXml(tables: ExcelTable[], opts: WordReportOptions = {}): string {
  const blocks: string[] = [];
  tables.forEach((t, index) => {
    t.title.forEach((line, i) =>
      blocks.push(para(line, { bold: true, size: i === 0 ? 30 : 22, align: "center", after: i === t.title.length - 1 ? 200 : 40, keepNext: true })),
    );
    blocks.push(t.columns.length ? table(t) : "");
    // Each report ends its own section, in its last paragraph: the next
    // report starts on a new page, each in the direction that fits its
    // columns. The last report's section closes the body instead.
    const last = index === tables.length - 1;
    const ending = [
      ...(t.notes || []).map((n) => ({ text: n, style: { size: 18, after: 40 } as RunStyle & { after?: number } })),
      ...(opts.preparedNote ? [{ text: opts.preparedNote, style: { size: 16, color: "64748B" } }] : []),
    ];
    if (t.signatures?.length) {
      // Two tables need a line between them, or Word makes them one.
      (t.notes || []).forEach((n) => blocks.push(para(n, { size: 18, after: 40, keepNext: true })));
      blocks.push(para("", { after: 120, keepNext: true }), signatures(t.signatures, isLandscape(t)));
      ending.splice(0, t.notes?.length || 0);
    }
    if (!ending.length) ending.push({ text: "", style: {} });
    ending.forEach((p, i) =>
      blocks.push(para(p.text, { ...p.style, section: !last && i === ending.length - 1 ? sectionProps(isLandscape(t)) : undefined })),
    );
  });
  const lastTable = tables[tables.length - 1];
  return wordDocument(blocks.join(""), lastTable ? isLandscape(lastTable) : false);
}

/** document.xml around the paragraphs and tables of a file. */
export const wordDocument = (body: string, landscape = false) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body}${sectionProps(landscape)}</w:body></w:document>`;

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`;

const DOCUMENT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;

// Plain, readable defaults: Arial 10 pt, no extra spacing.
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="en-IN"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>`;

const coreXml = (title: string, date: Date) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(title)}</dc:title><dc:creator>Housing Society Manager</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${date.toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>`;

/** The .docx file's bytes. */
export const buildWordFile = (tables: ExcelTable[], title: string, opts: WordReportOptions = {}, date = new Date()): Uint8Array =>
  wordFile(documentXml(tables, opts), title, date);

/** The .docx file around a document.xml. */
export function wordFile(documentXml: string, title: string, date = new Date()): Uint8Array {
  return zipFiles(
    [
      { name: "[Content_Types].xml", data: CONTENT_TYPES },
      { name: "_rels/.rels", data: ROOT_RELS },
      { name: "docProps/core.xml", data: coreXml(title, date) },
      { name: "word/document.xml", data: documentXml },
      { name: "word/_rels/document.xml.rels", data: DOCUMENT_RELS },
      { name: "word/styles.xml", data: STYLES },
    ],
    date,
  );
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Download the tables as a Word file (name without or with ".docx"). */
export function downloadWord(tables: ExcelTable[], filename: string) {
  const now = new Date();
  saveWordFile(
    documentXml(tables, {
      preparedNote: `Prepared on ${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()} with Housing Society Manager.`,
    }),
    filename,
  );
}

/** Download a document.xml as a Word file (name without or with ".docx"). */
export function saveWordFile(xml: string, filename: string) {
  const name = filename.replace(/\.(xlsx|docx)$/i, "") + ".docx";
  const bytes = wordFile(xml, name.replace(/\.docx$/, ""));
  const blob = new Blob([bytes as BlobPart], {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Some browsers start the download after this tick.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
