/**
 * The property register: land and building in the official Form X-1
 * (rule 65), one page each, and everything else the society owns in one
 * list, which is also the one to walk round with once a year: it has room
 * for the day each thing was seen.
 *
 * Values and depreciation come from the books (assets.ts), the rest from the
 * facts about the society. What neither knows prints as a line to write on.
 */
import { type AccountsResult, type AccountType, type ChartConfig } from "@/lib/accounts";
import { type AssetLine, type Movement, type RatesOfYear, assetRegister, movementOf } from "@/lib/assets";
import { hasLand, isLandOrBuilding } from "@/lib/assetNames";
import { formatDate } from "@/lib/dateFormat";
import { formatMoney, plainWords } from "@/lib/format";
import type { Paper, PaperLine } from "@/lib/paper";
import type { SocietyProfile } from "@/lib/society";
import { type SocietyFacts, factNumber, factText } from "@/lib/societyRecords";
import type { ExcelCell, ExcelColumn } from "@/lib/tableExcel";

export interface PropertyInput {
  society: SocietyProfile;
  /** "2025-2026", and its first moment. */
  yearLabel: string;
  start: number;
  accounts: AccountsResult;
  /** The year before, when it is in the app. */
  previous: { label: string; accounts: AccountsResult } | null;
  /** What the year had (assetsOfYear). */
  assets: AssetLine[];
  facts: SocietyFacts;
  transactions: Array<{ id: string; date: number; payee?: string | null; vendorId?: string | null }>;
  vendors: Array<{ id: string; name: string }>;
}

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;
const total = <T>(list: T[], amount: (item: T) => number) => round2(list.reduce((sum, item) => sum + amount(item), 0));
const same = (a: number, b: number) => Math.abs(a - b) < 0.005;
/** Nothing prints as an empty cell. */
const orNone = (n: number) => (same(n, 0) ? null : n);
const isBuilding = (name: string) => /\bbuildings?\b/i.test(name);

/** The fixed assets a year had, with its movements. */
export const assetsOfYear = (accounts: AccountsResult, chart: ChartConfig, rates: RatesOfYear): AssetLine[] =>
  assetRegister(accounts, chart, rates).filter((a) => a.opening || a.added || a.closing);

// ---- the facts, in words ----------------------------------------------------------

/** "in 1991", "on 15/06/1991". */
export function completedWhen(facts: SocietyFacts): string {
  const on = factText(facts, "completed");
  return on && `${/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(on) ? "on" : "in"} ${on}`;
}

/** In whose name the land is, in a sentence. */
export function titleInWords(facts: SocietyFacts): string {
  const [no, on] = [factText(facts, "titleNo"), factNumber(facts, "titleOn")];
  const deed = no || on ? `, deed${no ? ` no. ${no}` : ""}${on ? ` dated ${formatDate(on)}` : ""}` : "";
  switch (facts.title) {
    case "society":
      return `The conveyance is in the society's name${deed}.`;
    case "lease":
      return `The society has the land on lease${deed}.`;
    case "applied":
      return "Deemed conveyance is applied for.";
    case "builder":
      return "The land is still in the name of the builder or the owner.";
    default:
      return "";
  }
}

/** "with …, policy no. …, for ₹…". */
export function insuredInWords(facts: SocietyFacts): string {
  const [insurer, policy, sum] = [factText(facts, "insurer"), factText(facts, "policyNo"), factNumber(facts, "insuredSum")];
  return [insurer && `with ${insurer}`, policy && `policy no. ${policy}`, sum && `for ${formatMoney(sum)}`].filter(Boolean).join(", ");
}

/** Accounts of loans the year had, taken ("liability") or given ("asset"). */
export const loansIn = (accounts: AccountsResult, type: Extract<AccountType, "liability" | "asset">): Array<{ name: string } & Movement> =>
  Array.from(accounts.balances.values())
    .filter((r) => r.info.type === type && /\b(loans?|borrowings?)\b/i.test(r.info.name) && (r.opening || r.debit || r.credit))
    .map((r) => ({ name: r.info.name, ...movementOf(accounts, r.info.id) }));

/** "Water pump, 1, pump room": what it is, and the rest as it was typed. */
export interface Thing {
  name: string;
  details: string;
}
export const thingsTyped = (facts: SocietyFacts): Thing[] =>
  factText(facts, "things")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const comma = line.indexOf(",");
      return comma < 0 ? { name: line, details: "" } : { name: line.slice(0, comma).trim(), details: line.slice(comma + 1).trim() };
    });

const LAND_FACTS: Array<[keys: string[], words: string]> = [
  [["village"], "village"],
  [["taluka"], "taluka"],
  [["district"], "district"],
  [["survey"], "survey or CTS number"],
  [["land"], "area of the land"],
  [["landPrice", "leaseRent"], "price of the land"],
  [["seller"], "whom it came from"],
  [["constructionCost"], "cost of construction"],
  [["titleOn", "completed"], "when it was bought or completed"],
  [["insurer", "policyNo", "insuredSum"], "insurance"],
  [["title"], "in whose name the land is"],
];

/** What Form X-1 asks for and nobody has typed yet. */
export const factsMissing = (facts: SocietyFacts): string[] =>
  LAND_FACTS.filter(([keys]) => keys.every((key) => !factText(facts, key) && factNumber(facts, key) === null)).map(([, words]) => words);

// ---- land and building: Form X-1 -----------------------------------------------------

interface Entry {
  name: string;
  /** Missing: the books have no land or building, the facts alone say what there is. */
  asset?: AssetLine;
  /** The land, or the building, that the facts are about. */
  land: boolean;
  building: boolean;
}

function landAndBuilding(assets: AssetLine[]): Entry[] {
  const own = assets.filter((a) => isLandOrBuilding(a.name));
  if (!own.length) return [{ name: "Land and building", land: true, building: true }];
  const land = Math.max(own.findIndex((a) => hasLand(a.name)), 0);
  const building = Math.max(own.findIndex((a) => isBuilding(a.name)), 0);
  return own.map((asset, i) => ({ name: asset.name, asset, land: i === land, building: i === building }));
}

/** What was put to an asset in the year: when, and from whom, if one payment alone can have been for it. */
function bought({ accounts, transactions, vendors }: PropertyInput, account: string): string[] {
  const on = (lines: Array<{ account: string; amount: number }>, key: string) => total(lines.filter((l) => l.account === key), (l) => l.amount);
  return accounts.postings
    .filter((p) => on(p.lines, account) > 0.004)
    .map((p) => {
      // Moved there out of an expense: the payment entered under that head for the same amount.
      const head = p.lines.find((l) => l.account.startsWith("exp:") && l.amount < 0);
      const paid = p.source === "entry" ? [p] : accounts.postings.filter((e) => head && e.source === "entry" && same(on(e.lines, head.account), -head.amount));
      const entry = paid.length === 1 && transactions.find((t) => t.id === paid[0].ref);
      if (!entry) return "bought in the year";
      const from = (entry.payee || vendors.find((v) => v.id === entry.vendorId)?.name || "").trim();
      return `bought ${formatDate(entry.date)}${from ? ` from ${from}` : ""}`;
    });
}

const sentence = (text: string) => (text ? `${text[0].toUpperCase()}${text.slice(1)}.` : "");
const upTo = ({ yearLabel, accounts }: PropertyInput) => `${yearLabel}${accounts.yearOver ? "" : `, up to ${formatDate(accounts.asOf)}`}`;

function formX1(x: PropertyInput, entry: Entry, landAt: string): Paper {
  const { facts, accounts, previous } = x;
  const { asset } = entry;
  const words = (key: string) => factText(facts, key);
  const money = (key: string) => (factNumber(facts, key) === null ? "" : formatMoney(factNumber(facts, key) as number));
  /** Only for the land; the building standing on it points there. */
  const land = (value: string) => (entry.land ? value : hasLand(landAt) ? `as for ${landAt}` : "");
  const building = (value: string) => (entry.building ? value : hasLand(entry.name) ? "–" : "");
  const paidFor = (like: RegExp) =>
    accounts.expenditure
      .filter((l) => like.test(l.label) && l.amount > 0.004)
      .map((l) => `${l.label} ${formatMoney(l.amount)} in FY ${upTo(x)}`)
      .join("; ");
  const deedOn = factNumber(facts, "titleOn");
  const when = [entry.land && deedOn && `deed dated ${formatDate(deedOn)}`, entry.building && completedWhen(facts) && `completed ${completedWhen(facts)}`];
  const flats = factNumber(facts, "flats");
  const till = factNumber(facts, "insuredTill");
  const loans = loansIn(accounts, "liability");

  const years = asset ? [...(previous ? [{ label: previous.label, ...movementOf(previous.accounts, asset.account) }] : []), { ...asset, label: upTo(x) }] : [];
  const withLess = years.some((y) => y.less > 0.004);
  const lines: PaperLine[] = [
    {
      kind: "facts",
      rows: [
        ["(1) Village or town", words("village")],
        ["(2) Taluka", words("taluka")],
        ["(3) District", words("district")],
        ["(4), (7) Survey and city survey number", land(words("survey"))],
        ["(5) Area", land(words("land"))],
        ["(6) Land revenue or N.A. tax", land(paidFor(/\bland\s+revenue\b|\bn\.?\s?a\.?\s+(tax|assessment)|\bnon[\s-]?agricultur/i))],
        ["(8) Taxes", building(paidFor(/\b(property|municipal|house)\s+tax/i))],
        ["(9) Price of the land", land([money("landPrice"), money("leaseRent") && `lease rent ${money("leaseRent")} a year`].filter(Boolean).join(", "))],
        ["(10) From whom", land(words("seller"))],
        ["(11) Cost of construction", building(money("constructionCost"))],
        ["(12) Bought or completed", when.filter(Boolean).join("; ")],
      ],
    },
    years.length
      ? {
          kind: "table",
          table: {
            sheet: "Form X-1",
            title: [],
            columns: [
              { header: "(13) Year", width: 24 },
              { header: "Value on the first day (₹)", width: 18, money: true },
              { header: "Added (₹)", width: 14, money: true },
              ...(withLess ? [{ header: "Taken off (₹)", width: 14, money: true }] : []),
              { header: "(14) Depreciation (₹)", width: 16, money: true },
              { header: "(15) Value after depreciation (₹)", width: 18, money: true },
            ],
            rows: years.map((y) => [y.label, y.opening, orNone(y.added), ...(withLess ? [orNone(y.less)] : []), orNone(y.depreciation), y.closing]),
            landscape: false,
          },
        }
      : { kind: "facts", rows: [["(13)–(15) Value in the books", "None: the books have no land or building."]] },
    {
      kind: "facts",
      rows: [
        ["(16) Insured", building([insuredInWords(facts), till && `until ${formatDate(till)}`].filter(Boolean).join(", "))],
        ["(17) Loans or charges on it", loans.length ? loans.map((l) => `${l.name} ${formatMoney(l.closing)}`).join("; ") : "The books have no loan."],
        ["(18), (19) If sold: when, for how much", asset?.less ? `${formatMoney(asset.less)} taken off in FY ${x.yearLabel}` : "–"],
        [
          "(20) Remarks",
          [
            entry.building && sentence([words("building"), flats && `${flats} flats and shops`].filter(Boolean).join(", ")),
            entry.land && titleInWords(facts),
            asset && sentence(bought(x, asset.account).join("; ").replace(/\bbought\b/g, "added")),
          ]
            .filter(Boolean)
            .join(" "),
        ],
      ],
    },
    { kind: "sign", places: ["Secretary", "Chairman"] },
  ];
  return { society: x.society, title: "Property register: Form X-1 (rule 65)", subtitle: `${entry.name}, FY ${upTo(x)}`, lines };
}

// ---- everything else --------------------------------------------------------------------

/** "Water pump 2 HP" is the "Water Pump" of the books. */
const alike = (a: string, b: string) => {
  const [x, y] = [plainWords(a), plainWords(b)];
  return !!x && !!y && (` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `));
};

/** What the list names: the things in the books, each with what was typed about it, then the typed ones the books don't have. */
export function furnitureOf(assets: AssetLine[], facts: SocietyFacts): { inBooks: Array<{ asset: AssetLine; typed: Thing[] }>; others: Thing[] } {
  const inBooks = assets.filter((a) => !isLandOrBuilding(a.name)).map((asset) => ({ asset, typed: [] as Thing[] }));
  const others: Thing[] = [];
  for (const thing of thingsTyped(facts)) (inBooks.find((e) => alike(e.asset.name, thing.name))?.typed ?? others).push(thing);
  return { inBooks, others };
}

/** Room for what isn't in the list yet. */
const EMPTY_ROWS = 5;
const NBSP = "\u00A0";

function furnitureList(x: PropertyInput): Paper {
  const { accounts, assets, start } = x;
  const { inBooks, others } = furnitureOf(assets, x.facts);
  const property = assets.filter((a) => isLandOrBuilding(a.name));
  const withLess = inBooks.some(({ asset }) => asset.less > 0.004);
  const columns: ExcelColumn[] = [
    { header: "No.", width: 5, nowrap: true },
    { header: "What it is", width: 24 },
    { header: "How many, where, when bought and for how much", width: 30 },
    { header: "Rate", width: 7, nowrap: true },
    { header: `Value on ${formatDate(start)} (₹)`, width: 14, money: true },
    { header: "Bought (₹)", width: 12, money: true },
    ...(withLess ? [{ header: "Sold or written off (₹)", width: 12, money: true }] : []),
    { header: "Depreciation (₹)", width: 13, money: true },
    { header: `Value on ${formatDate(accounts.asOf)} (₹)`, width: 14, money: true },
    // On one line, so that the columns are wide enough to write in.
    { header: "Seen on (day)".replace(/ /g, NBSP), width: 14 },
    { header: "In what state".replace(/ /g, NBSP), width: 16 },
  ];
  const figures = (m: Movement): ExcelCell[] => [orNone(m.opening), orNone(m.added), ...(withLess ? [orNone(m.less)] : []), orNone(m.depreciation), m.closing];
  const row = (cells: ExcelCell[]): ExcelCell[] => [...cells, ...columns.slice(cells.length).map(() => "")];
  const listed: ExcelCell[][] = [
    ...inBooks.map(({ asset: a, typed }) => {
      const known = typed.map((t) => (plainWords(t.name) === plainWords(a.name) ? t.details : [t.name, t.details].filter(Boolean).join(", ")));
      return [a.name, [...known, ...bought(x, a.account)].filter(Boolean).join("; "), a.rate ? `${a.rate}%` : "", ...figures(a)];
    }),
    ...others.map((t) => [t.name, t.details]),
  ];
  const sum = (pick: (a: AssetLine) => number) => total(inBooks, ({ asset }) => pick(asset));
  const charged = sum((a) => a.depreciation) > 0;
  const due = inBooks.some(({ asset }) => asset.worked > 0.004);
  return {
    society: x.society,
    title: "Furniture and equipment",
    subtitle: `As on ${formatDate(accounts.asOf)}`,
    landscape: true,
    lines: [
      { kind: "text", small: true, text: "For the yearly check: look at each thing, write the day and its state, add what is missing here, and sign." },
      // On top: at the end of a long list it would come to lie on a page of its own.
      { kind: "fill", label: "Checked by (names and signatures):" },
      {
        kind: "table",
        table: {
          sheet: "Furniture and equipment",
          title: [],
          columns,
          // The space gives an empty line the height of a written one.
          rows: [...listed.map((cells, i) => row([i + 1, ...cells])), ...Array.from({ length: EMPTY_ROWS }, () => row([NBSP]))],
          ...(inBooks.length
            ? {
                footer: [
                  row([
                    "",
                    "Total in the books",
                    "",
                    "",
                    ...figures({
                      opening: sum((a) => a.opening),
                      added: sum((a) => a.added),
                      depreciation: sum((a) => a.depreciation),
                      less: sum((a) => a.less),
                      closing: sum((a) => a.closing),
                    }),
                  ]),
                ],
              }
            : {}),
          notes: [
            ...(inBooks.length
              ? [
                  property.length
                    ? `With land and building (${formatMoney(total(property, (a) => a.closing))}) the fixed assets of the balance sheet come to ${formatMoney(total(assets, (a) => a.closing))}.`
                    : "The fixed assets of the balance sheet come to the same.",
                ]
              : ["The books have no furniture or equipment."]),
            ...(others.length ? ["Without a value: part of another line, or paid for as an expense."] : []),
            ...(due && !charged ? [accounts.yearOver ? "No depreciation is charged in the year's accounts." : "The year's depreciation is worked out after its last day."] : []),
          ],
          landscape: true,
        },
      },
    ],
  };
}

export function propertyPapers(x: PropertyInput): Paper[] {
  const entries = landAndBuilding(x.assets);
  const landAt = entries.find((e) => e.land)?.name || "";
  return [...entries.map((entry) => formX1(x, entry, landAt)), furnitureList(x)];
}
