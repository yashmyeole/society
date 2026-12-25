/**
 * What a name says about a balance-sheet item: does it wear out? Only things
 * the society uses for years (pump, furniture, shed …) are depreciated.
 * Money owed to the society, money kept somewhere and money paid ahead stay
 * at their full amount until they are received, taken back or used up.
 */
export type NotAnAsset = "members" | "money";

const MEMBERS_DUES = /\bmembers?\b['’]?s?.*\b(dues?|arrears?|outstandings?|receivables?|pending|balances?)\b|\b(dues?|arrears?|outstandings?|receivables?)\b.*\bmembers?\b|\bmaintenance\s+(dues?|arrears?|outstandings?|receivables?|pending)\b|^\s*(dues|arrears)\s*$/i;

const MONEY = [
  // Owed to the society, or paid ahead.
  /\b(dues?|arrears?|outstandings?|receivables?|recoverables?|debtors?|advances?|pre-?paid|loans?|accrued|refunds?|t\.?d\.?s|gst|income\s+tax|property\s+tax)\b/i,
  // Kept somewhere: comes back in full.
  /\b(deposits?|investments?|shares|bonds?|debentures?|mutual\s+funds?|n\.?s\.?c|k\.?v\.?p|f\.?\s?d\.?\s?r?s?|interest|funds?)\b/i,
  /\bcash\b\s*($|in\b|at\b|on\b|balance|a\/?c|account)/i,
  /\bbank\b\s*($|balance|a\/?c|account|current|saving)/i,
  // Balances of the books themselves.
  /\b(surplus|deficit|suspense|difference)\b|^\s*income\b/i,
];

/** Why an item of this name can't be depreciated; null when it may wear out. */
export function neverWearsOut(name: string | null | undefined): NotAnAsset | null {
  const text = (name || "").trim();
  if (!text) return null;
  if (MEMBERS_DUES.test(text)) return "members";
  return MONEY.some((like) => like.test(text)) ? "money" : null;
}

/** Land by itself, or land and building as one figure: land never wears out. */
export const hasLand = (name: string) => /\b(land|plot)\b/i.test(name);
const isBuilding = (name: string) => /\bbuildings?\b/i.test(name);
export const isLandOrBuilding = (name: string) => hasLand(name) || isBuilding(name);

/**
 * Things a small society usually owns, by the words their names have, and
 * the kind they are for a usual rate (usualRates in assets.ts).
 */
export type AssetKind = "fittings" | "plant" | "computer" | "solar";
const USUAL_ASSETS: Array<{ like: RegExp; kind: AssetKind }> = [
  { like: /\bsolar\b/i, kind: "solar" },
  { like: /\b(computers?|laptops?|printers?|software)\b/i, kind: "computer" },
  { like: /\b(fire\s?fighting|extinguishers?|intercoms?|epabx)\b/i, kind: "fittings" },
  {
    like: /\b(pumps?|motors?|lifts?|elevators?|generators?|gensets?|d\.?g\.?\s?sets?|inverters?|batter(y|ies)|u\.?p\.?s|machines?|machinery|bore\s?wells?|tube\s?wells?|purifiers?|c\.?c\.?t\.?v\.?['’]?s?|cameras?|dvrs?|monitors?|t\.?\s?v\.?['’]?s?|televisions?|fridges?|refrigerators?|(water\s+)?coolers?)\b/i,
    kind: "plant",
  },
  {
    like: /\b(furnitures?|fixtures?|fittings?|tables?|chairs?|cupboards?|almirahs?|fans?|sheds?|gates?|compound\s+walls?|cabins?|notice\s?boards?|letter\s?box(es)?|playground|gym|equipments?|office)\b/i,
    kind: "fittings",
  },
];

/** What kind of thing an item of this name is; null when the name doesn't say. */
export const assetKind = (name: string): AssetKind | null =>
  neverWearsOut(name) || isLandOrBuilding(name) ? null : (USUAL_ASSETS.find((a) => a.like.test(name))?.kind ?? null);

/** Names to choose from when an asset is added; any other can be written. Each has a usual rate. */
export const READY_ASSETS = [
  "Battery",
  "Borewell pump",
  "CCTV & camera",
  "Compound gate",
  "Computer & printer",
  "Cupboard",
  "Fire-fighting equipment",
  "Furniture & fixtures",
  "Generator",
  "Intercom",
  "Inverter",
  "Lift",
  "Lift inverter machine",
  "Notice board",
  "Office equipment",
  "Parking shed",
  "Solar system",
  "Water pump",
];

/** Work and running costs, though the name has the thing in it ("Lift Maintenance", "Cable TV"). */
const RUNNING_COST = /\b((cab(le|el)|dish|dth)[\s-]*t\.?\s?v|maintenance|repairs?|repairing|salary|salaries|wages?|charges?|service|servicing|a\.?m\.?c|rent|bills?|fuel|diesel|expenses?|operators?|cleaning|electricity|refilling|insurance|hire|winding|re-?winding|painting|replacements?|inspections?|testing|licen[cs]es?)\b/i;

/** Money spent on upkeep ("Building repairs"), not a thing by itself. */
export const isRunningCost = (name: string) => RUNNING_COST.test(name);

/** Said before the thing itself, or after it: "Purchase of water pump". */
export const BOUGHT = /^(?:purchase\s+of|purchased?|bought|buying(?:\s+of)?)\s+(?:a\s+|new\s+)?|\s+(?:purchased?|bought)$/gi;
/** Said after it: "for B wing", "(3 nos.)", "2 HP". */
const DETAILS = /\s*(?:[(,;:]|\s[-–]\s|\s\d|\b(?:for|of|in|at|on|from|with|near)\b).*$/i;
const WHOLE = /\s+(?:systems?|sets?|units?|installation|items?)$/i;
// Not every office or programme lasts: the office may be painted, the software is mostly paid by the year.
const THINGS = USUAL_ASSETS.filter((a) => a.kind !== "solar").map((a) => new RegExp(`(?:${a.like.source.replace("|office", "").replace("|software", "")})\\W*$`, "i"));

/**
 * An expense head named like something bought: the thing is what the name
 * ends with. "Office table" is one, "Office tea" and "Lift man" are not.
 */
export function soundsBought(head: string): boolean {
  if (assetKind(head) === null || isRunningCost(head)) return false;
  if (assetKind(head) === "solar") return true;
  const thing = head.trim().replace(BOUGHT, "").replace(/^\d+\s*/, "").replace(DETAILS, "");
  return [thing, thing.replace(WHOLE, "")].some((name) => THINGS.some((like) => like.test(name)));
}
