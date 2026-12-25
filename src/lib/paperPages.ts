/**
 * About how high the lines of a paper print, so that a long paper that is
 * signed on every page can be cut into its pages beforehand, and two slips
 * share a page only when both fit on it. The sizes are those of the print
 * styles (.paper in globals.css) and of the app's font, a little on the large
 * side: a page may end early, it must not run over.
 */
import { formatAmount } from "@/lib/format";
import { type Paper, type PaperLine, placeToSign } from "@/lib/paper";
import type { SocietyProfile } from "@/lib/society";
import type { ExcelCell, ExcelTable } from "@/lib/tableExcel";

/** All in mm. An A4 page inside its margins, less a little for safety. */
export const PAGE_HEIGHT = 270;
const WIDTH = 186;
/** The size of the letters and the height of a line. */
type Type = { size: number; line: number };
const TEXT: Type = { size: 3.9, line: 5.65 };
/** In a table. */
const SMALL: Type = { size: 3.4, line: 4.85 };
/** Between two lines of a paper. */
export const BETWEEN = 3.2;

/** How wide characters are against the size of the letters; those that aren't here take 0.6. */
const WIDTHS = new Map(
  (
    [
      [" ", 0.2],
      ["Iijl|.'’·", 0.26],
      [",:;!", 0.33],
      ["frt1/-()[]\"“”*", 0.42],
      ["csvxyzkFJL7?", 0.53],
      ["CDGHNOQU&=", 0.72],
      ["mwMW@%", 0.92],
    ] as Array<[string, number]>
  ).flatMap(([characters, width]) => [...characters].map((c): [string, number] => [c, width])),
);
const widthOf = (text: string, size: number): number => [...text].reduce((mm, c) => mm + (WIDTHS.get(c) ?? 0.6), 0) * size;

/** A text in pieces between which a line may end, each with the space after it. */
const pieces = (text: string): string[] => text.match(/\S+?(?:[-/–](?=\p{L})|\s+|$)|\s+/gu) || [];

/** How many lines a text takes in a column of `room` mm. */
function lineCount(text: string, room: number, type: Type): number {
  return text.split("\n").reduce((lines, part) => {
    let at = 0;
    let count = 1;
    pieces(part).forEach((piece) => {
      const width = widthOf(piece.trimEnd(), type.size);
      if (at && at + width > room) {
        count += 1;
        at = 0;
      }
      // A word that is longer than the line is broken.
      count += Math.max(0, Math.ceil(width / room) - 1);
      at += widthOf(piece, type.size);
    });
    return lines + count;
  }, 0);
}

const shown = (value: ExcelCell | undefined, money?: boolean): string =>
  value === null || value === undefined ? "" : typeof value === "number" && money ? formatAmount(value) : String(value);

/** The height of a table's rows, its columns sharing the width by what is in them, as browsers do it. */
function tableHeights(table: ExcelTable): { head: number; rows: number[]; foot: number } {
  const { columns } = table;
  const all = [columns.map((c) => c.header), ...table.rows, ...(table.footer || [])].map((row) => columns.map((c, i) => shown(row[i], c.money)));
  const widest = (texts: string[]) => Math.max(1, ...texts.map((text) => widthOf(text.trimEnd(), SMALL.size)));
  const most = columns.map((_, i) => widest(all.flatMap((row) => row[i].split("\n"))));
  const least = columns.map((c, i) => widest(all.flatMap((row, r) => (c.nowrap && r > 0 ? [row[i]] : pieces(row[i])))));
  const sum = (n: number[]) => n.reduce((a, b) => a + b, 0);
  const room = WIDTH - 5 * columns.length;
  const share = sum(most) <= room ? 1 : Math.max(0, (room - sum(least)) / (sum(most) - sum(least) || 1));
  const widths = most.map((m, i) => least[i] + (m - least[i]) * share);
  const heights = all.map((row) => Math.max(...row.map((text, i) => lineCount(text, widths[i] + 0.01, SMALL))) * SMALL.line + 2.8);
  return { head: heights[0], rows: heights.slice(1, 1 + table.rows.length), foot: sum(heights.slice(1 + table.rows.length)) + noteHeight(table.notes) };
}

const noteHeight = (notes: string[] | undefined): number =>
  notes?.length ? 4 + notes.reduce((mm, note) => mm + lineCount(note, WIDTH - 5, SMALL) * SMALL.line, 0) : 0;

const titleHeight = (table: ExcelTable): number => table.title.reduce((mm, text) => mm + lineCount(text, WIDTH, TEXT) * TEXT.line + 1.1, 0);

export function lineHeight(line: PaperLine): number {
  switch (line.kind) {
    case "text": {
      const type = line.small ? SMALL : TEXT;
      return lineCount(line.text, WIDTH, type) * type.line;
    }
    case "heading":
      return TEXT.line + 2.2;
    case "list":
      return line.items.reduce((mm, item) => mm + lineCount(item, WIDTH - 7, TEXT) * TEXT.line + 1.1, 0);
    case "facts":
      return line.rows.reduce(
        (mm, [label, value]) => mm + Math.max(lineCount(label, WIDTH * 0.34, TEXT), value ? lineCount(value, WIDTH * 0.63, TEXT) : 1.1) * TEXT.line + 1.1,
        0,
      );
    case "table": {
      const { head, rows, foot } = tableHeights(line.table);
      return titleHeight(line.table) + head + rows.reduce((a, b) => a + b, 0) + foot;
    }
    case "fill":
      return lineCount(line.label, WIDTH, TEXT) * TEXT.line + (line.lines || 0) * 8.5;
    case "sign": {
      const places = line.places.map(placeToSign);
      const most = (texts: (p: (typeof places)[number]) => string[]) =>
        Math.max(0, ...places.map((p) => texts(p).reduce((n, text) => n + lineCount(text, WIDTH / places.length - 6, SMALL), 0)));
      return 18 + (most((p) => p.above) + most((p) => [p.name]) + most((p) => p.below)) * SMALL.line;
    }
    case "gap":
      return line.as === "cut" ? 0.3 : 2.2;
  }
}

export const linesHeight = (lines: PaperLine[]): number =>
  lines.reduce((mm, line) => mm + lineHeight(line), 0) + Math.max(0, lines.length - 1) * BETWEEN;

/** The society's name, number and address on top of a paper, beside its title, and the room under them. */
function headHeight({ name, address }: SocietyProfile, title: string, subtitle: string): number {
  const [large, small]: Type[] = [
    { size: 5.3, line: 6 },
    { size: 3.25, line: 4.3 },
  ];
  const room = WIDTH - 5 - Math.max(widthOf(title.toUpperCase(), 4.8), widthOf(subtitle, small.size));
  return 15 + lineCount((name || "Society").toUpperCase(), room, large) * large.line + (address ? lineCount(address, room, small) * small.line : 0);
}

/** The fewest rows of a table that stand alone at the foot or the top of a page. */
const FEWEST = 2;
/** A table of so many rows isn't cut at all. */
const IN_ONE_PIECE = 9;

/**
 * Cuts a paper into pages that all end with the same lines: the places to
 * sign. A table that doesn't fit goes on on the next page under the same
 * title and column headings; a heading stays with what is under it. Every
 * page says which one it is, so that none can be left out or exchanged; the
 * pages after the first have the society's name in one line.
 */
export function signedPages({ foot, ...paper }: Omit<Paper, "landscape" | "noHead"> & { foot: PaperLine[] }): Paper[] {
  const { society, title, subtitle } = paper;
  const topLine = (page: string): PaperLine => ({ kind: "text", text: [society.name, title, subtitle, page].filter(Boolean).join(" · "), bold: true, small: true });
  const footHeight = linesHeight(foot) + BETWEEN;
  const first = PAGE_HEIGHT - headHeight(society, title, `${subtitle || ""} · Page 1 of 10`) - footHeight;
  const later = PAGE_HEIGHT - lineHeight(topLine("Page 10 of 10")) - BETWEEN - footHeight;

  const pages: PaperLine[][] = [[]];
  let left = first;
  const page = () => pages[pages.length - 1];
  const put = (line: PaperLine) => {
    page().push(line);
    left -= lineHeight(line) + BETWEEN;
  };
  const turn = () => {
    // A heading goes along to the next page with what it is for.
    let from = page().length;
    while (from > 1 && page()[from - 1].kind === "heading") from -= 1;
    const along = page().splice(from);
    pages.push([]);
    left = later;
    along.forEach(put);
  };
  const isEmpty = () => page().every((l) => l.kind === "heading");

  paper.lines.forEach((line, i) => {
    if (line.kind === "gap" && line.as === "page") {
      if (page().length) turn();
      return;
    }
    if (line.kind !== "table") {
      // What is written under a heading stays together, up to a table.
      const end = line.kind === "heading" ? paper.lines.findIndex((l, n) => n > i && ["heading", "table", "gap"].includes(l.kind)) : i + 1;
      if (linesHeight(paper.lines.slice(i, end < 0 ? undefined : end)) > left && !isEmpty()) turn();
      put(line);
      return;
    }
    let table = line.table;
    while (lineHeight({ kind: "table", table }) > left) {
      const { head, rows } = tableHeights(table);
      let height = titleHeight(table) + head;
      let fits = 0;
      while (fits < rows.length && height + rows[fits] <= left) height += rows[fits++];
      // The last rows and the totals stay together.
      fits = Math.min(fits, rows.length - FEWEST);
      if (fits >= FEWEST && (rows.length > IN_ONE_PIECE || isEmpty())) {
        put({ kind: "table", table: { ...table, rows: table.rows.slice(0, fits), footer: undefined, notes: undefined } });
        const [name, ...more] = table.title;
        table = { ...table, title: name ? [name.endsWith(" (continued)") ? name : `${name} (continued)`, ...more] : [], rows: table.rows.slice(fits) };
      } else if (isEmpty()) break;
      turn();
    }
    put({ kind: "table", table });
  });

  return pages.map((lines, i) => {
    const no = `Page ${i + 1} of ${pages.length}`;
    return i === 0
      ? { ...paper, subtitle: [subtitle, pages.length > 1 ? no : ""].filter(Boolean).join(" · "), lines: [...lines, ...foot] }
      : { society, title: "", noHead: true, lines: [topLine(no), ...lines, ...foot] };
  });
}
