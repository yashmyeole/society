/**
 * Income and expense heads of the society's own. The entry forms list the
 * usual heads; one that isn't there ("Water tanker", "Terrace shed rent") is
 * simply typed. Nothing is stored for it but the entry itself: this year's
 * entries and last year's account say which names to offer again.
 *
 * Not every payment is an expense, though. A loan to the watchman comes back,
 * a recurring deposit is still the society's money, a deposit taken from a
 * contractor has to be returned, a pump is bought to last for years. Such a
 * head gets an item in the balance sheet (accounts.ts: ChartConfig.custom,
 * .heads), and both what is paid and what is received under its name go there.
 */
import {
  type AccountsResult,
  type AccountsTransaction,
  type ChartConfig,
  type HeadKind,
  FD_HEADS,
  SHARES_HEAD,
  accountInfo,
  defaultHeadAccount,
  headAccount,
  headKey,
  isFixedAsset,
} from "@/lib/accounts";
import { BOUGHT, neverWearsOut, soundsBought } from "@/lib/assetNames";
import { isBadDebts } from "@/lib/badDebts";
import { hasPayer } from "@/lib/entryDetails";
import { DEFAULT_PAID_VIA, INTEREST_HEAD_NAME, getFinancialYearRange } from "@/lib/memberDues";
import { SaveDataError } from "@/lib/updatePaths";
import { FD_INTEREST_HEAD, FD_INTEREST_OLD_HEAD, PREVIOUS_DUES_HEAD, expenseTypeOptions, incomeTypeOptions, isPay } from "@/lib/transactionHeads";

export type EntryKind = "income" | "expense";

/** Longest name of a head: it has to fit a column of the printed account. */
export const HEAD_LENGTH = 60;

export const tidyHead = (s: string) => s.trim().replace(/\s+/g, " ");
export const sameHead = (a: string, b: string) => tidyHead(a).toLowerCase() === tidyHead(b).toLowerCase();

const USUAL = { income: incomeTypeOptions, expense: expenseTypeOptions };
/** The usual head a name is, in its own spelling. */
export const usualHead = (kind: EntryKind, name: string): string | undefined =>
  USUAL[kind].find((o) => sameHead(o.value, name) || sameHead(o.label, name))?.value;

/** Names the society gave a place of their own, on "Income & expense heads" or when they were added. */
export function headsWithPlace(chart: ChartConfig | null | undefined, kind: HeadKind): string[] {
  return Object.keys(chart?.heads || {}).flatMap((key) => {
    const name = decodeURIComponent(key).match(/^(income|expense|demand):([\s\S]+)$/);
    return name && name[1] === kind ? [name[2]] : [];
  });
}

/** Adds names to a list, each once and none of the usual ones. */
export function namesOf(kind: EntryKind): { names: string[]; add: (name: string) => void } {
  const names: string[] = [];
  return {
    names,
    add: (name) => {
      if (name.trim() && !usualHead(kind, name) && !names.some((n) => sameHead(n, name))) names.push(tidyHead(name));
    },
  };
}

// ---- income ------------------------------------------------------------------

/** What members are billed: their money goes against their dues. */
const MEMBERS_MONEY =
  /\b(maintenance|contributions?|outgoings?|arrears|dues|sinking|members?|subscriptions?)\b|\brepair(s|ing)?\s+fund\b|\b(service|parking|water|lift|monthly|society|occupancy)\s+charges?\b/i;
/** Lines of the income account that no money is received under. */
const NOT_RECEIVED = /^(excess of|surplus|deficit|liabilities written back|depreciation)\b/i;

/** Words that say members pay what they owe. */
const DUES_WORD = /^(maint\w*|contributions?|dues?|arr?ears?|outstandings?|unpaid|pending|overdue|outgoings?)$/;
/** … and those around them that name no other thing: who, when, how. */
const BESIDE_DUES =
  /^(the|and|of|for|from|by|to|till|until|upto|up|in|on|as|per|against|towards|this|current|regular|common|received|recd|receipts?|recover(ed|y)|collect(ed|ions?)|paid|pay|payments?|payable|amounts?|money|total|balance|bills?|charges?|fees?|accounts?|ac|members?|society|flats?|owners?|wing|monthly|months?|quarter(ly)?|yearly|annual|half|years?|fy|q[1-4]|jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?)$/;
const AHEAD = /^advances?$/;
const BEFORE = /^(last|previous|prev|old|earlier|past|opening)$/;
/** "A-101", "2025". */
const NUMBER = /^([a-z]|[a-z]?\d+[a-z]?)$/;
/** "N.O.C." and "a/c" are one word each. */
const wordsIn = (name: string) => name.toLowerCase().replace(/\ba\/c\b/g, "ac").replace(/\b([a-z])\.(?=[a-z]\b)/g, "$1").replace(/['’]s?\b/g, "").split(/[^a-z\d]+/).filter(Boolean);
/** What is left of a name without those words: the thing it is for. */
const restOf = (words: string[]) => words.filter((w) => ![DUES_WORD, BESIDE_DUES, AHEAD, BEFORE].some((like) => like.test(w)));

/** The usual head of a name that only says that members pay what they owe, or a charge they are billed; null for any other. */
function duesHead(name: string, charges: Charge[]): TypedHead | null {
  let words = wordsIn(name);
  const has = (like: RegExp) => words.some((w) => like.test(w));
  let said = has(DUES_WORD) || has(AHEAD);
  // An advance to somebody that came back.
  if (has(AHEAD) && has(/^recover/) && !has(DUES_WORD)) return null;
  const interest = has(/^interest$/);
  if (interest) {
    // Interest that is outstanding may be a bank's; interest on what is outstanding is a member's.
    const late = has(/^(late|delay(ed)?)$/);
    if (!late && !has(/^(maint\w*|contributions?|dues|arr?ears?|overdue|outgoings?|members?)$/) && !(said && has(/^on$/))) return null;
    said = said || late;
    words = words.filter((w) => !/^(interest|late|delay(ed)?)$/.test(w));
  }
  const rest = restOf(words);
  const charge = rest.length ? charges.find((c) => restOf(wordsIn(c.name)).join(" ") === rest.join(" ")) : undefined;
  if (!charge) {
    if (rest.some((w) => !NUMBER.test(w))) return null;
    // "Collection from members", "Society charges"; but a new member's fee is an entrance fee.
    const paidByAll = (has(/^members?$/) && !has(/^fees?$/)) || (has(/^(society|monthly|quarterly|yearly)$/) && has(/^(charges?|bills?|payments?|collections?)$/));
    if (!said && !paidByAll) return null;
  }
  if (has(AHEAD)) return { use: "Advance A/C", why: "Money paid ahead stays in the member's account until it is due.", add: false };
  if (has(BEFORE) && !interest && !has(/^(months?|quarter)$/)) return { use: PREVIOUS_DUES_HEAD, why: "Dues of last year that came in.", add: false };
  if (charge) return { use: charge.incomeHead, why: `Members are billed for “${charge.name}”: money for it has to clear their dues.`, add: false };
  return { use: DEFAULT_PAID_VIA, why: "What members pay for maintenance clears their dues.", add: false };
}

/** What the society charges its members for, and the income head its receipts go under. */
export interface Charge {
  name: string;
  incomeHead: string;
}

/**
 * The society's own income names, for "Add income": those of last year's
 * account, this year's entries and the ones with a place of their own. Lines
 * that are the members' contribution are left out: money for them clears
 * the members' dues, and has its usual heads.
 */
export function ownIncomeNames({
  chart,
  lastYear,
  used,
  charges,
}: {
  chart: ChartConfig;
  /** Last year's income (finalStatements.ts: lastYearIncome). */
  lastYear: Array<{ label: string }>;
  /** The heads of this year's receipts. */
  used: string[];
  charges: Charge[];
}): string[] {
  const { names, add } = namesOf("income");
  const charged = (name: string) => sameHead(name, INTEREST_HEAD_NAME) || charges.some((c) => sameHead(c.name, name));
  // Members pay some of their charges under a head of the society's own.
  charges.forEach((c) => add(c.incomeHead));
  lastYear
    .map((l) => l.label)
    .filter((name) => !MEMBERS_MONEY.test(name) && !duesHead(name, []) && !NOT_RECEIVED.test(name.trim()) && !charged(name) && headAccount(chart, "income", name, []) === `inc:${name}`)
    .forEach(add);
  headsWithPlace(chart, "income").filter((name) => !charged(name)).forEach(add);
  used.forEach(add);
  return names;
}

// ---- a name typed for a new head ---------------------------------------------

/** What a typed name leads to. */
export interface TypedHead {
  /** The usual head that means the same, or that the money has to go under. */
  use?: string;
  /** Why `use`, or where the thing is entered instead. */
  why?: string;
  /** The name can be a head of its own. */
  add: boolean;
}

/** "Cash withdrawn for audit fees", "FD for property tax": without what the money is for. */
const withoutWhatFor = (name: string) => name.replace(/\sfor\s.*$/i, "");
/** The society's own money, moved between cash and its banks. */
const OWN_MONEY =
  /\b(cash|money|amount)\s+(withdraw\w*|d[ei]posite?[ds]?|transfer(red)?)\b|\bwithdraw(n|a?ls?)?\b|\b(d[ei]posit(ed?)?|transfer(red)?)\s+(in|into|to|from)\s+((the|other|another)\s+)?(bank|cash|savings?|current\s+a\/?c\w*)\b|^cash\s+(\w+\s+)?(from|to|in|into)\s+(the\s+)?bank$|^bank\s+to\s+(bank|cash)$|^(bank|funds?|money)\s+transfers?$|\bself\s+cheque\b/i;
/** The same words for what the bank takes for it, or for a deposit from somebody. */
const NOT_OWN_MONEY = /\b(charges?|fees?|commission|court|tenants?)\b|\b(ea?rnest|security|caution|tender|key|booking|token|retention)\s+(money|amount)\b/i;
/** Somebody else may have paid it in or got it: "Amount deposited with the municipality", "Rent deposited in bank". */
const PERHAPS_OWN_MONEY =
  /\b(d[ei]posit\w*|transfer\w*)\s+(by|with)\b|\btransfer\w*\s+to\s+(?!.*\b(bank|cash|savings?|current|fund|a\/?c|account)\b)|^(?!.*\b(cash|money|amount|funds?)\b|(bank|d[ei]posit|transfer|withdraw|self)).*\b(d[ei]posit|transfer)/i;
function ownMoney(name: string): "own" | "perhaps" | null {
  const moved = withoutWhatFor(name);
  if (!OWN_MONEY.test(name) || NOT_OWN_MONEY.test(moved) || isPutAway(moved)) return null;
  return PERHAPS_OWN_MONEY.test(moved) ? "perhaps" : "own";
}

/** "#" stands for "F.D." or "RD" in a name. It is a deposit when the name begins with it, by the words before it, … */
const BEFORE_DEPOSIT =
  /^#|\b(bank|sbi|hdfc|icici|idbi|axis|kotak|canara|pnb|bo[bim]|uco|lic|dcb|svc|tjsb|nkgsb|[a-z]?dcc|cosmos|saraswat|janata|po|post office|funds?|reserve|sinking|matured|monthly|new|against|(tds|intt?|inte?re?st)( (from|of|on))?|loan on|deposit\w* in(to)?|(amount|clos\w*|instal+ments?|invest\w*|kept|matur\w*|money|open\w*|placed|principal|proceeds|purchase|put|refund|renewal|withdr\w*) (in|into|of)|(money|transf\w*|withdr\w*) (from|to|in|into)) #/i;
/** … or by those after it. */
const AFTER_DEPOSIT =
  /# \W*((\d+|a\/?c|acc(oun)?ts?|am(oun)?t|auto|balance|funds?|intt?|inte?re?st|kept|lien|loan|made|margin|mat|money|new|nos?\d*|number|paid|payment|placed|premium|principal|reserve|sinking|slip|top|year\w*)\b|br(ea|o)k|cancel|clos|creat|credit|debit|deduct|deposit|differ|encash|increas|instal|invest|liquid|matur|month|open|premat|proceed|purchas|quarter|re(cei|deem|fund|-?inv|new|pa|turn)|transf|withdr)|#.*\bbank\b/i;
/** Somebody's initials: "R.D. Electricals", "F. D. Demo painter". */
const AFTER_INITIALS =
  /# (\S+ ){0,2}(advocate|agenc(y|ies)|architect|associates|builders?|carpenter|caterers?|constructions?|contractors?|decorators?|donation|electric(als?|ian)|elevators?|engineer(s|ing)?|enterprises?|flat|gardener|interiors?|lawyer|mason|painter|plumber|rent|services|stores|traders?|transports?|works|& (co|sons))\b/i;
/** "RD" for a road, whatever else the name says. */
const ROAD =
  /\b(access|approach|compound|internal|link|station|mg|sv|lbs|(repair\w*|work) (of|on|to)( .*)?) #|# (board|clean|concret|cut|dig|drain|hump|level|light|mark|patch|pav|repair|sid|sign|sweep|tar|widen|work)/i;
/**
 * A name without what only looks like a deposit: a road ("Nehru Rd") and
 * somebody's initials ("Painter F. D. Demo"). At the beginning of a name the
 * letters stay: "F.D. Demo" can't be told from "F.D. Kotak", at a bank.
 */
function asMeant(name: string): string {
  // Typed all small or all in capitals, the case of a letter says nothing.
  const cased = /[a-z]/.test(name) && /[A-Z]/.test(name.slice(1));
  // "F.D.", "R. D." (typed apart) and "RD"; "FD" is always the deposit.
  return name.replace(/\b(?:([fr](?:\.\s?|\s))d|rd)\.?(?:\s?r\.?)?['’]?s?(?![a-z'’])/gi, (letters: string, apart: string | undefined, at: number) => {
    const said = `${name.slice(0, at)} # ${name.slice(at + letters.length)}`.replace(/\./g, "").replace(/\s+/g, " ").trim();
    const next = /# (?!(?:and|as|at|by|due|for|from|in|of|on|per|the|to|with)\b)([a-z]\w*)/i.exec(said)?.[1] || "";
    if (!apart && ROAD.test(said)) return " ";
    if (AFTER_DEPOSIT.test(said) || (BEFORE_DEPOSIT.test(said) && !(next && AFTER_INITIALS.test(said)))) return letters;
    // "Society F.D." and "Society RD" are deposits; "Nehru Rd" and "NEHRU RD" aren't, nor is what stands before a name.
    const meant = apart || (cased && /D/.test(letters));
    return meant && !(next && (!cased || /^[A-Z][a-z]/.test(next))) ? letters : " ";
  });
}

/** Also "intrest" and "int."; but "Int. work" is the interior's. */
const INTEREST = /\b(inte?re?st|intt?(?!\.?\s+(work|paint\w*|deco\w*|deposits?)\b))\b/i;
/** A fixed deposit, wherever a name says it ("SBI FD", "Purchase of F.D.") and also misspelt; not a recurring one. */
const FIXED_DEPOSIT = /(^|[^a-z.])(f\.?\s?d\.?(\s?r\.?)?['’]?s?|stdr|(fix(ed)?|term)[\s-]*d[ei]p(os\w*)?)(?![a-z'’])/i;
/** A loan against it, its tax, what it costs; or somebody's initials. */
const NOT_THE_DEPOSIT =
  /\b(loans?|overdraft|o\.?d|t\.?\s?d\.?\s?s|tax|stamp|duty|charges?|fees?|penalt\w*|commission|registers?|forms?|xerox|(against|by)\s+(the\s+)?(f\.?\s?d|fix\w*|term))\b/i;
/** What a name says of a fixed deposit: the deposit itself, its interest, or neither. */
function fixedDeposit(typed: string): "itself" | "interest" | null {
  const name = asMeant(typed);
  if (!FIXED_DEPOSIT.test(name)) return null;
  if (INTEREST.test(name.replace(WITH_INTEREST, " "))) return "interest";
  return NOT_THE_DEPOSIT.test(withoutWhatFor(name)) || isPay(name) ? null : "itself";
}

/** What comes with TDS: a late fee, its return, the consultant. After "TDS on" it is only what the tax was taken from. */
const BESIDE_TDS =
  /\b(late|delay(ed)?|penalt\w*|fines?|234e|e?fil+(ing|ed?)|re?tu?r?ne?s?|statements?|cert\w*|forms?|prepar\w*|upload\w*|corrections?|registration|complian\w*)\b|\btds ((consult|advis)\w*|software|works?|fees?|charges?|expenses?)\b|\b(consult\w*|software|fees?|charges?|expenses?) (for|of) tds\b/;
/** What the bank took from the society's own interest. */
const TDS_BY_BANK = /\btds (on|of) (.* )?interest\b|\bbank (\w+ )?tds\b|\b(tds|deducted|cut|taken|debited|recovered) by (the )?(\w+ )?bank\b(?! transfer)|\breceivable\b/;
/**
 * TDS in a name: the tax that is paid to the government, or perhaps something
 * else, too ("TDS professional fees" may be a fee for the work on it); or
 * what the bank took from the society's interest, which comes back.
 */
function tdsIn(name: string): "tax" | "perhaps" | "bank" | null {
  const plain = name.replace(WITH_INTEREST, " ");
  const words = wordsIn(plain).join(" ").replace(/\bt d s\b|\btax deducted at source\b/, "tds");
  if (!/\btds\b/.test(words) || BESIDE_TDS.test(words)) return null;
  if (FIXED_DEPOSIT.test(asMeant(name)) || TDS_BY_BANK.test(words)) return "bank";
  if (INTEREST.test(words)) return null;
  const more = /\b(fees?|charges?|software|ca|gst|2[46]q|demand|default|notice|assessment)\b/.test(words) && !/\btds (\w+ )?(on|of|for|from)\b/.test(words);
  return more || plain !== name ? "perhaps" : "tax";
}

interface Rule {
  like: Pick<RegExp, "test">;
  use?: string;
  why?: string;
  /** Another name for the same thing: it may still be added. */
  add?: boolean;
}

const BOTH: Rule[] = [
  { like: /^contra\b/i, use: "Contra" },
  { like: { test: (name) => ownMoney(name) === "own" }, use: "Contra", why: "The society's own money, moved between cash and bank." },
  { like: { test: (name) => ownMoney(name) === "perhaps" }, use: "Contra", why: "If it is the society's own money, moved between cash and bank.", add: true },
  { like: /^(opening|closing)\s+(balance|cash|bank)/i, why: "An opening balance isn't an entry. It is set on the Cash & bank page." },
];
const RULES: Record<EntryKind, Rule[]> = {
  expense: [
    { like: /^depreciation\b/i, why: "Depreciation isn't paid to anybody. It is worked out on the Assets page." },
    { like: /^(provision|prov\.?)(?=\s|$)/i, why: "Provisions aren't paid to anybody. They are entered in Adjustments." },
    { like: { test: (name) => tdsIn(name) === "tax" }, use: "TDS Paid", why: "TDS paid to the government." },
    { like: { test: (name) => tdsIn(name) === "perhaps" }, use: "TDS Paid", why: "If it is the tax itself, paid to the government.", add: true },
    { like: /^(advance\s+(return\w*|refund\w*|paid\s+back)|(return|refund)\s+of\s+(member'?s?\s+)?advance)\b/i, use: "Advance Return", why: "An advance given back to a member." },
    {
      like: /^refunds?$|^(refund\w*|return\w*|(money|amount)\s+(returned|given\s+back|refunded))\s+(of|to)\s+(the\s+)?(excess|extra|members?|maintenance|contribution)\b|^(excess|extra|members?'?s?|maintenance|contribution)\b.*\b(refund\w*|return\w*)$/i,
      use: "Advance Return",
      why: "Money given back to a member: it goes to their account.",
      add: true,
    },
    { like: /^(auditor|(audit|auditor'?s?|accounts?|accountant'?s?|accounting|a\/?c)\s+(fees?|charges?))$/i, use: "Audit Fee & A/C Fee", add: true },
    { like: /^(watch\s*m[ae]n|security(\s+guards?)?)(('?s)?\s+(salary|wages|charges?|payment))?$|^(salary|wages)\s+(of|to)\s+(the\s+)?(watch\s*m[ae]n|security)/i, use: "Security Guard Salary", add: true },
    { like: /^(a\.?\s?g\.?\s?m\b|(annual\s+)?general\s+(body\s+)?meeting)/i, use: "A.G.M. Expenses", add: true },
    { like: /^(plumb\w*|electricians?|carpent\w*|mason\w*|repairs?(\s+work)?)$/i, use: "Repair & Maintenance", add: true },
    { like: /^lift\s+(a\.?m\.?c\b|repair\w*|servic\w*)/i, use: "Lift Maintenance", add: true },
    { like: /^((bank|cheque|sms)\s+(commission|return\w*|bounc\w*|book|sms)|sms)(\s+(charges?|fees?))?$|^(cash|money|bank|atm)\s+(deposit|withdrawa?l|transfer)\s+(charges?|fees?|commission)$/i, use: "Bank Charges", add: true },
    { like: /^((building|society)\s+)?insurance\s+(premium|policy)$/i, use: "Insurance", add: true },
    { like: /^(municipal\w*|corporation|house)\s+tax(es)?$/i, use: "Property Tax", add: true },
    { like: /^(n\.?\s?a\.?|non[\s-]?agricultur\w*)\s?(tax|assessment)$/i, use: "N.A.Tax", add: true },
    { like: /^((district|housing)\s+)?federation(\s+(fees?|charges?|subscription))?$/i, use: "Subscription", add: true },
    { like: /^(housekeeping|cleaning|cleaner|sweeping|safai)\b/i, use: "Sweeper Salary", add: true },
    { like: /^(electricity|light|mseb|msedcl)(\s+(bill|charges?))?$/i, use: "Electric Bill", add: true },
    { like: /^(postage|xerox|photocop\w*|stationery|printing)\b/i, use: "Printing & Stationary", add: true },
    { like: /^(travel\w*|petrol|auto(\s*rickshaw)?|rickshaw|bus|taxi)(\s+(fares?|exp\w*|charges?|allowance))?$/i, use: "Conveyance", add: true },
  ],
  income: [
    { like: /^(?!.*\b(rent|tower|lift)\b).*\b(last|previous|prev\.?|old|earlier)\s+(year'?s?\s+)?.*\b(dues|arrears|maintenance|contribution)\b/i, use: PREVIOUS_DUES_HEAD, why: "Dues of last year that came in.", add: true },
    { like: /^((monthly|quarterly|yearly|annual|society|members?'?s?)\s+)*maintenance\b|^(cash|cheque|money|amount)\s+(\w+\s+)?(in(to)?\s+(the\s+)?bank\s+)?(by|from)\s+(the\s+|a\s+)?members?$/i, use: DEFAULT_PAID_VIA, why: "What members pay for maintenance clears their dues.", add: true },
    { like: /^(member'?s?\s+)?shares?(\s+(money|capital|amount|value|fees?|contribution))?$/i, use: SHARES_HEAD, why: "Money for shares is the society's share capital." },
    { like: /^(admission|entry|entrance)\s+fees?$/i, use: "Entrance Fee", add: true },
    { like: /^transfer\s+(charges?|fees?)$/i, use: "Transfer Fee", add: true },
    { like: /^mobile\s+tower\b/i, use: "Tower Rent", add: true },
    { like: /^matur(ity|ed)(\s+(amount|proceeds|value|received))*$/i, use: FD_HEADS.closed, why: "If a fixed deposit came back. Enter its interest separately.", add: true },
    { like: /^(savings?|s\.?\s?b\.?|bank)(\s+(bank|a\/?c\.?|account))?\s+int(\.|erest)?\b/i, use: "Bank Interest", add: true },
  ],
};

/** What to offer for a name that isn't in the list. */
export function typedHead(kind: EntryKind, typed: string, charges: Charge[] = []): TypedHead {
  const name = tidyHead(typed);
  if (!name) return { add: false };
  const usual = usualHead(kind, name);
  // The old head for F.D. interest isn't offered any more where it was never used.
  if (usual) return { use: kind === "income" && usual === FD_INTEREST_OLD_HEAD ? FD_INTEREST_HEAD : usual, add: false };
  if (kind === "expense" && isBadDebts(name)) return { why: "Bad debts aren't paid to anybody. They are entered in Adjustments.", add: false };
  if (kind === "income") {
    const charge = charges.find((c) => sameHead(c.name, name));
    if (charge) return { use: charge.incomeHead, why: `Members are billed for “${charge.name}”: money for it has to clear their dues.`, add: false };
  }
  const deposit = fixedDeposit(name);
  if (deposit === "interest") return kind === "income" ? { use: FD_INTEREST_HEAD, add: true } : { add: true };
  if (deposit) {
    // With more to its name ("SBI FD") it may still be added: it goes to the same line.
    const add = /[a-z\d]/i.test(name.replace(FIXED_DEPOSIT, " ").replace(/\b(matured|closed)\b/i, " "));
    return kind === "expense"
      ? { use: FD_HEADS.placed, why: "Its receipt can be entered with it, for the F.D. register.", add }
      : { use: FD_HEADS.closed, why: "The deposit that came back. Enter its interest separately.", add };
  }
  const dues = kind === "income" && !BOTH.some((r) => r.like.test(name)) && duesHead(name, charges);
  if (dues) return dues;
  // "TDS deposited in bank" is the tax before it is money moved.
  const rule = [...RULES[kind], ...BOTH].find((r) => r.like.test(name));
  return rule ? { use: rule.use, why: rule.why, add: !!rule.add } : { add: true };
}

// ---- where a new head goes ---------------------------------------------------

/**
 *   ie                      the year's income or expenditure
 *   custom:<id>, fund:<id>  an item or fund the society has
 *   new:asset               a new fixed asset: a thing bought to last
 *   new:advance             a new item under "Deposits & advances"
 *   new:investment          a new item under "Investments"
 *   new:owed                a new liability
 *   new:fund                a new fund
 *   depositsPaid, …         a usual line of the balance sheet
 *   ask, ask:<option>       the name doesn't say it: the form asks what it is, or for the line
 */
export type HeadPlace = string;
export const OF_THE_YEAR: HeadPlace = "ie";
const ASK: HeadPlace = "ask";
/** Still to be chosen. */
export const isAsked = (place: HeadPlace) => place === ASK || place.startsWith(`${ASK}:`);

export interface PlaceOption {
  id: "ie" | "asset" | "advance" | "investment" | "owed" | "fund";
  label: string;
  /** What it means for the accounts. */
  hint: string;
  /** What the society has of it, then a new one. */
  places: Array<{ place: HeadPlace; label: string }>;
}

const LABELS: Record<EntryKind, Record<PlaceOption["id"], string>> = {
  expense: {
    ie: "An expense of the year",
    asset: "Something bought to last for years: a pump, furniture, a computer",
    advance: "Money that will come back: a loan or advance to staff, a deposit",
    investment: "Money put away: a recurring deposit, shares of a bank or federation",
    owed: "Giving back money the society had taken: a deposit or a loan",
    fund: "Paid out of a fund",
  },
  income: {
    ie: "Income of the year",
    asset: "",
    advance: "Money given earlier that has come back: a loan, an advance, a deposit, an income-tax refund",
    investment: "Money put away earlier that has come back: a recurring deposit",
    owed: "Money the society has to give back: a deposit or a loan it took",
    fund: "Kept in a fund until it is spent, such as a contribution for building repairs",
  },
};
const HINTS: Record<PlaceOption["id"], string> = {
  ie: "",
  asset: "It isn't in the Income & Expenditure A/c. The balance sheet shows it under Fixed assets, and only its depreciation is an expense each year. Set its rate on Year-end & setup → Assets.",
  advance: "It isn't in the Income & Expenditure A/c. The balance sheet shows it under Deposits & advances until it has come back; enter what comes back under the same head, and any interest as interest.",
  investment: "It isn't in the Income & Expenditure A/c. The balance sheet shows it under Investments; enter what comes back under the same head, and its interest as interest.",
  owed: "It isn't in the Income & Expenditure A/c. The balance sheet shows it as owed until it is given back under the same head.",
  fund: "It isn't in the Income & Expenditure A/c. It is added to the fund, or taken from it, in the balance sheet.",
};
const NEW_ITEM: Record<string, { side: "asset" | "liability"; group: string | null; fixed?: boolean }> = {
  "new:asset": { side: "asset", group: null, fixed: true },
  "new:advance": { side: "asset", group: "Deposits and advances" },
  "new:investment": { side: "asset", group: "Investments" },
  "new:owed": { side: "liability", group: null },
};

/** The balance-sheet lines a head can go to, by kind, the society's own first; members' dues are no such place. */
function ownPlaces(kind: EntryKind, chart: ChartConfig): Record<Exclude<PlaceOption["id"], "ie">, Array<{ place: HeadPlace; label: string }>> {
  const things = Object.entries(chart.custom || {}).filter(([, c]) => isFixedAsset(c) && !neverWearsOut(c.name));
  const items = Object.entries(chart.custom || {})
    .filter(([, c]) => !isFixedAsset(c) && neverWearsOut(c.name) !== "members" && !isBadDebts(c.name))
    .map(([id, c]) => ({ place: `custom:${id}`, label: c.name, side: c.side, group: accountInfo(`custom:${id}`, chart).group }));
  const of = (test: (i: (typeof items)[number]) => boolean) => items.filter(test).map(({ place, label }) => ({ place, label }));
  const usual = (...ids: string[]) => ids.map((id) => ({ place: id, label: accountInfo(id, chart).name }));
  return {
    asset: things.map(([id, c]) => ({ place: `custom:${id}`, label: c.name })),
    advance: of((i) => i.side !== "liability" && ["Deposits and advances", "Current assets", "Other assets"].includes(i.group)).concat(usual("depositsPaid", "otherReceivables", ...(kind === "income" ? ["tdsReceivable"] : []))),
    investment: of((i) => i.side !== "liability" && i.group === "Investments"),
    owed: of((i) => i.side === "liability" && i.group !== "Capital").concat(usual("depositsReceived")),
    fund: Object.entries(chart.funds || {})
      .filter(([, f]) => !isBadDebts(f.name))
      .map(([id, f]) => ({ place: `fund:${id}`, label: f.name })),
  };
}

const CAME_BACK_AT_END = /\s+(?:(?:received|taken|paid|given|got|come)\s+back|recover(?:ed|y)|return(?:ed)?|refund(?:ed)?|re-?paid|re-?payment|closed|matured)$/i;
const CAME_BACK_AT_START = /^(?:recovery|return|refund|re-?payment)\s+of\s+/i;
/**
 * What the balance sheet calls it: money that came back belongs to the loan or
 * deposit itself, so "Watchman loan recovered" and "Watchman loan" are one line.
 */
export function itemName(name: string): string {
  const title = tidyHead(name);
  const bare = tidyHead(title.replace(CAME_BACK_AT_START, "").replace(CAME_BACK_AT_END, ""));
  return bare.length > 2 ? bare[0].toUpperCase() + bare.slice(1) : title;
}
/** "Purchase of water pump": the thing itself. */
export function thingName(name: string): string {
  const title = tidyHead(name);
  const bare = tidyHead(title.replace(BOUGHT, ""));
  return bare.length > 1 ? bare[0].toUpperCase() + bare.slice(1) : title;
}

/** Everywhere a new head can go, the year's income or expenditure first. */
export function headPlaces(kind: EntryKind, name: string, chart: ChartConfig): PlaceOption[] {
  const own = ownPlaces(kind, chart);
  /** A usual line that only such a name goes to. */
  const usual = (id: string, fits: boolean) => (fits ? [{ place: id, label: accountInfo(id, chart).name }] : []);
  const fresh = (id: string, label: string) => ({ place: `new:${id}`, label });
  const title = itemName(name);
  const options: PlaceOption[] = [
    { id: "ie", label: LABELS[kind].ie, hint: HINTS.ie, places: [{ place: OF_THE_YEAR, label: LABELS[kind].ie }] },
    ...(kind === "expense"
      ? [{ id: "asset" as const, label: LABELS[kind].asset, hint: HINTS.asset, places: [...own.asset, fresh("asset", `A new asset “${thingName(name)}”`)] }]
      : []),
    { id: "advance", label: LABELS[kind].advance, hint: HINTS.advance, places: [...own.advance, ...usual("tdsReceivable", kind === "expense" && tdsIn(name) === "bank"), fresh("advance", `A new line “${title}”`)] },
    { id: "investment", label: LABELS[kind].investment, hint: HINTS.investment, places: [...own.investment, ...usual("investments", fixedDeposit(name) === "itself"), fresh("investment", `A new line “${title}”`)] },
    // Giving something back needs what was taken first.
    { id: "owed", label: LABELS[kind].owed, hint: HINTS.owed, places: [...own.owed, ...(kind === "income" ? [fresh("owed", `A new line “${title}”`)] : [])] },
    { id: "fund", label: LABELS[kind].fund, hint: HINTS.fund, places: [...own.fund, ...(kind === "income" ? [fresh("fund", `A new fund “${tidyHead(name)}”`)] : [])] },
  ];
  return options.filter((o) => o.places.length);
}

const LOAN = /\b(loans?|e\.?m\.?i|overdraft|o\.?d)\b/i;
const DEPOSIT = /\bd[ei]posite?s?\b|\bdeposited\s+(with|in\s+(the\s+)?court)\b|\be\.?m\.?d\b|\b(ea?rnest|caution|security|tender)\s+money\b/i;
const ADVANCE = /\b(advances?|imprest)\b/i;
/** The kinds of money put away: one doesn't stand for another. */
const SAVINGS = [/\br\.?\s?ds?\b|\brecurring\b/i, /\bshares?\b/i, /\bbonds?\b/i, /\bmutual\s+funds?\b/i, /\bn\.?s\.?c\b/i, /\binvest(ed|ments?)\b/i, /\bmaturity\b|\bmatured(\s+(amount|proceeds|value|received))*$/i];
const savingIn = (name: string) => SAVINGS.find((s) => s.test(asMeant(name)));
/** Also out of a fund ("Sinking fund investment"), but not a share in one; and "Bond paper" is stamp paper. */
const NOT_PUT_AWAY = /\bfund\b.*\bshares?\b|\bshares?\b.*\bfund\b|\bbonds?\s+(papers?|for)\b|\b(agreement|indemnity|surety)\s+bonds?\b|\bby\s+r\.?\s?d\b/i;
const isPutAway = (name: string) => !!savingIn(name) && !NOT_PUT_AWAY.test(name) && !isPay(name);
/** Something that is paid or received every year, though the name has "loan" or "deposit" in it. */
const YEARLY = /\b(income|profit|loss|charges?|fees?|dividends?|commission|penalty|fine|tax|stamp|expenses?|certificates?|printing|forms?|books?|registers?|contribution)\b/i;
const GIVEN_BACK = /\b(refund(?!able)\w*|return\w*|re-?paid|re-?payments?|e\.?m\.?i|instal\w*|principal|overdraft|o\.?d)\b/i;
const COME_BACK = /\b(refund(?!able)\w*|return\w*|recover\w*|received\s+back|back|closed|matured)\b/i;
/** "Loan EMI with interest" is more than interest; "Interest on loan EMI" isn't. */
const WITH_INTEREST = /\b(with|and|plus|incl\w*\.?)\s+int(t|e?re?st)?\b|[&+]\s*int(t|e?re?st)?\b|\bint(t|e?re?st)?\.?\s*(and\b|[&+])/gi;
const isYearly = (name: string) => [INTEREST, YEARLY].some((like) => like.test(name.replace(WITH_INTEREST, " ")));
const isPrincipal = (name: string) => LOAN.test(name) && GIVEN_BACK.test(name) && !isYearly(name);

/** Income tax that comes back: not the property tax. */
const INCOME_TAX = /\bincome[\s-]*tax\b|\bt\.?\s?d\.?\s?s\b|\bi\.?t\.?\s+(dep\w*\.?\s+)?refund|^(refund\s+of\s+)?tax\b/i;
const isTaxRefund = (name: string) =>
  INCOME_TAX.test(name) && COME_BACK.test(name) && !/\b(interest|fees?|charges?|filing|penalty|property|municipal|house|water)\b/i.test(name.replace(WITH_INTEREST, " "));

/** Words that are in the name of any loan or deposit; the others say whose it is. */
const ANY_LOAN =
  /^(loans?|emis?|od|overdraft|d[ei]pos\w*|fix(ed)?|term|fd(r|rs|s)?|advances?|imprest|refund\w*|return\w*|recover\w*|repa\w*|re|instal\w*|principal|interest|received|back|closed|matured|given|taken|paid|payments?|of|to|from|by|the|for|on|with|and|incl\w*|plus|money|amounts?|ac|accounts?|cheque|sold|sale|monthly|month|first|second|third|last|final|full|part|society|our|other|recurring|rd|shares?|bonds?|mutual|funds?|investments?|nsc|[a-z]|\d+(st|nd|rd|th)?)$/;
const whose = (name: string, like: RegExp) => wordsIn(name).filter((w) => !ANY_LOAN.test(w) && !(w === "bank" && [LOAN, FIXED_DEPOSIT].includes(like)));
/** Also "electric" and "electricity". */
const sameWord = (a: string, b: string) => a === b || (Math.min(a.length, b.length) > 3 && (a.startsWith(b) || b.startsWith(a)));

/**
 * Of the lines of one kind the one a name means: by the words they share, or
 * the only one when the name says nothing more than "Loan EMI". Asks between
 * two that fit as well; null when none does.
 */
function lineMeant(name: string, places: Array<{ place: HeadPlace; label: string }>, like: RegExp): HeadPlace | null {
  const lines = places.filter((p) => like.test(p.label));
  const said = whose(name, like);
  if (!said.length) return lines.length > 1 ? ASK : (lines[0]?.place ?? null);
  const shared = lines.map((p) => (p.place.startsWith("custom:") ? whose(p.label, like).filter((w) => said.some((x) => sameWord(x, w))).length : 0));
  const most = Math.max(0, ...shared);
  if (!most) return null;
  return shared.filter((n) => n === most).length > 1 ? ASK : lines[shared.indexOf(most)].place;
}

/**
 * The place a new head most likely has, from its name: an item or fund of the
 * same name first, then what the words say ("Watchman loan"). Money that goes
 * back or comes back belongs to a line that is there: when the name doesn't
 * say which, the form asks. Everything else is income or expenditure of the
 * year. The form shows it to be changed.
 */
export function likelyPlace(kind: EntryKind, name: string, chart: ChartConfig): HeadPlace {
  const own = ownPlaces(kind, chart);
  const all = [...own.advance, ...own.investment, ...own.owed, ...own.fund];
  const named = all.find((p) => sameHead(p.label, name)) || all.find((p) => sameHead(itemName(p.label), itemName(name)));
  if (named) return named.place;
  const thing = kind === "expense" && own.asset.find((p) => sameHead(p.label, name) || sameHead(p.label, thingName(name)));
  if (thing) return thing.place;
  // "Watchman loan recovered" belongs to the item "Watchman loan".
  const partOf = (list: Array<{ place: HeadPlace; label: string }>) =>
    list.find((p) => tidyHead(name).toLowerCase().startsWith(`${tidyHead(p.label).toLowerCase()} `))?.place;
  // Where "Fixed Deposit" and "F.D. Closed" go: the F.D. register is compared with that line.
  if (fixedDeposit(name) === "itself") return partOf(own.investment) || lineMeant(name, own.investment, FIXED_DEPOSIT) || "investments";
  if (kind === "income" ? isTaxRefund(name) : tdsIn(name) === "bank") return own.advance.find((p) => p.place.startsWith("custom:") && INCOME_TAX.test(p.label))?.place || "tdsReceivable";
  if (kind === "income" && /\bfund\b/i.test(name) && !/\binterest\b/i.test(name) && !isPutAway(name)) return "new:fund";
  if (isYearly(name)) return OF_THE_YEAR;
  if (kind === "expense" && soundsBought(name)) return "new:asset";
  if (isPutAway(name)) {
    const like = savingIn(name) as RegExp;
    return partOf(own.investment) || (kind === "expense" ? "new:investment" : lineMeant(name, own.investment, like) || ASK);
  }
  if (![LOAN, DEPOSIT, ADVANCE].some((lent) => lent.test(name))) return OF_THE_YEAR;
  const [like, usual] = LOAN.test(name) ? [LOAN, ASK] : DEPOSIT.test(name) ? [DEPOSIT, kind === "expense" ? "depositsReceived" : "depositsPaid"] : [ADVANCE, kind === "expense" ? ASK : "otherReceivables"];
  if (kind === "expense") {
    // The society took it, too, when it is a loan against its fixed deposit.
    if (GIVEN_BACK.test(name) || (like === LOAN && FIXED_DEPOSIT.test(asMeant(name)))) return partOf(own.owed) || lineMeant(name, own.owed, like) || usual;
    return partOf(own.advance) || partOf(own.owed) || "new:advance";
  }
  if (COME_BACK.test(name)) return partOf(own.advance) || lineMeant(name, own.advance, like) || usual;
  return partOf(own.owed) || partOf(own.advance) || "new:owed";
}

/** The line to begin with when an option is chosen by hand: the one the name means, a new one, or the only one; else it is asked for. */
export function placeWithin(option: PlaceOption, kind: EntryKind, name: string, chart: ChartConfig): HeadPlace {
  const { id, places } = option;
  const likely = likelyPlace(kind, name, chart);
  if (places.some((p) => p.place === likely)) return likely;
  if (places.length === 1) return places[0].place;
  // What comes back was there before, and so may the fund be.
  const wasThere = id === "fund" || (kind === "income" && id !== "owed");
  return (!wasThere && places.find((p) => p.place.startsWith("new:"))?.place) || `${ASK}:${id}`;
}

/** What to know about a place besides what its option says; "" for most. */
export function placeNote(kind: EntryKind, name: string, place: HeadPlace, chart: ChartConfig): string {
  if (kind === "income") {
    if (place === "tdsReceivable") {
      return "The refund is taken off the tax that the balance sheet shows as still to come back. If the balance sheet has no such tax, the refund is income of the year. Interest paid with the refund is income: enter it separately, under “Interest on tax refund”.";
    }
    if (place === "investments") return `This is taken off the fixed deposits in the balance sheet. The interest that came with it is income: enter it separately, under “${FD_INTEREST_HEAD}”.`;
    const given = place.startsWith("custom:") ? accountInfo(place, chart) : null;
    if (given?.type !== "asset") return "";
    return `This is taken off “${given.name}”, which the balance sheet shows among the assets.${
      /\b(deposits?|advances?)\b/i.test(name) ? " For one the society takes from somebody and has to give back, type a name of its own, such as “Deposit from contractor”." : ""
    }`;
  }
  if (place === OF_THE_YEAR) return "";
  if (isPrincipal(name) && !ownPlaces(kind, chart).owed.some((p) => LOAN.test(p.label))) {
    return "The balance sheet has no line for the loan yet. Add the loan first, under “Year-end & setup” → “Last year's figures”, and then enter what was paid back.";
  }
  const line = place.startsWith("custom:") ? accountInfo(place, chart) : null;
  return isPrincipal(name) || (line?.type === "liability" && LOAN.test(line.name))
    ? "Enter here only the part of the instalment that pays back the loan. The interest in it is an expense of the year: enter it separately, under “Interest on loan”. The bank's loan statement shows both."
    : "";
}

/**
 * Whether a receipt is given for what comes in under a head. The bank pays in
 * a deposit that ended, or other money put away, just as it does its interest,
 * also when the head is the society's own ("SBI FD matured").
 * `place`: where a new head goes.
 */
export function givesReceipt(head: string, chart?: ChartConfig, place: HeadPlace = OF_THE_YEAR): boolean {
  const account = place === OF_THE_YEAR ? headAccount(chart, "income", head, []) : place;
  return hasPayer(head) && (NEW_ITEM[account]?.group ?? accountInfo(account, chart).group) !== "Investments";
}

/** The option a place belongs to. */
export const optionOf = (options: PlaceOption[], place: HeadPlace): PlaceOption =>
  options.find((o) => o.places.some((p) => p.place === place)) || options[0];

/**
 * What to save with the first entry of a new head, below societies/{id}/accounts
 * (nothing for one of the year), and how it reads in the activity log. Both
 * directions of a balance-sheet head go to the same item, unless the name
 * means something else on the other side already.
 */
export function newHeadRecords(
  kind: EntryKind,
  name: string,
  place: HeadPlace,
  chart: ChartConfig,
  id: string,
  now = Date.now(),
): { updates: Record<string, unknown>; note: string } {
  const title = tidyHead(name);
  if (!title || place === OF_THE_YEAR) return { updates: {}, note: "" };
  const updates: Record<string, unknown> = {};
  if (isAsked(place)) throw new SaveDataError(`Choose what “${title}” is.`);
  let account = place;
  let label = "";
  const fresh = NEW_ITEM[place];
  if (fresh) {
    account = `custom:${id}`;
    label = fresh.fixed ? thingName(title) : itemName(title);
    updates[`custom/${id}`] = { name: label, side: fresh.side, ...(fresh.group ? { group: fresh.group } : {}), ...(fresh.fixed ? { fixed: true, rate: null } : {}), createdAt: now };
  } else if (place === "new:fund") {
    account = `fund:${id}`;
    label = title;
    updates[`funds/${id}`] = { name: title, kind: "other", createdAt: now };
  } else {
    label = accountInfo(account, chart).name;
  }
  updates[`heads/${headKey(kind, title)}`] = account;
  const other: EntryKind = kind === "income" ? "expense" : "income";
  const free = !usualHead(other, title) && !chart.heads?.[headKey(other, title)] && defaultHeadAccount(other, title, chart) === OF_THE_YEAR;
  if (free) updates[`heads/${headKey(other, title)}`] = account;
  return { updates, note: `new head “${title}”, in the balance sheet under ${label}` };
}

// ---- another place for a head ------------------------------------------------

/** What of a year decides whether a change reaches it. */
export interface HeadYear {
  id: string;
  year?: string;
  lock?: unknown;
  headPlaces?: Record<string, string> | null;
}

const startOf = (y?: HeadYear) => getFinancialYearRange(y?.year)?.start ?? 0;

/** The open years before a year, whose accounts a change there could alter, the oldest first. */
export function openYearsBefore<T extends HeadYear>(years: T[], yearId: string): T[] {
  const from = startOf(years.find((y) => y.id === yearId));
  return years.filter((y) => !y.lock && startOf(y) < from).sort((a, b) => startOf(a) - startOf(b));
}

/** Where a head goes in an open year; without a year, in the society's setup. */
const placeIn = (chart: ChartConfig, kind: HeadKind, name: string, year?: HeadYear) =>
  (!year?.lock && year?.headPlaces?.[headKey(kind, name)]) || chart.heads?.[headKey(kind, name)] || defaultHeadAccount(kind, name, chart);

/** The open years after a year that have another place for a head than that year, and that a new place there would change too. */
export function laterYearsApart<T extends HeadYear>(years: T[], yearId: string, kind: HeadKind, name: string, value: string, chart: ChartConfig): T[] {
  const year = years.find((y) => y.id === yearId);
  const here = placeIn(chart, kind, name, year);
  return years
    .filter((y) => !y.lock && startOf(y) > startOf(year) && ![here, value].includes(placeIn(chart, kind, name, y)))
    .sort((a, b) => startOf(a) - startOf(b));
}

/**
 * What to save (below the database root) when a head gets another place from
 * a year on. The setup is the society's, one for all years, and goes by the
 * last open one; so the open years before keep the old place in their own
 * record, unless `earlierToo`, and later ones with another place keep theirs,
 * unless `laterToo`. Locked years have a setup of their own.
 */
export function headChange({
  societyId,
  years,
  yearId,
  kind,
  name,
  value,
  chart,
  earlierToo = false,
  laterToo = false,
}: {
  societyId: string;
  years: HeadYear[];
  yearId: string;
  kind: HeadKind;
  name: string;
  value: string;
  /** The society's setup, not a year's. */
  chart: ChartConfig;
  earlierToo?: boolean;
  laterToo?: boolean;
}): Record<string, unknown> {
  const key = headKey(kind, name);
  const keep = [...(earlierToo ? [] : openYearsBefore(years, yearId)), ...(laterToo ? [] : laterYearsApart(years, yearId, kind, name, value, chart))];
  const placeThen = (y: HeadYear) => (keep.includes(y) ? placeIn(chart, kind, name, y) : value);
  const year = years.find((y) => y.id === yearId);
  const open = years.filter((y) => !y.lock).sort((a, b) => startOf(a) - startOf(b));
  const setup = year?.lock || !open.length ? value : placeThen(open[open.length - 1]);
  const updates: Record<string, unknown> = {
    [`societies/${societyId}/accounts/heads/${key}`]: setup === defaultHeadAccount(kind, name, chart) ? null : setup,
  };
  open.forEach((y) => {
    const own = y.headPlaces?.[key];
    const then = placeThen(y);
    if (then === setup ? own : own !== then) updates[`financialYears/${y.id}/headPlaces/${key}`] = then === setup ? null : then;
  });
  return updates;
}

/**
 * The heads that had another place when a year was locked than the society's
 * setup gives them now, with that place. A year that is unlocked goes by the
 * society's setup again: kept in its own record (headPlaces), unlocking alone
 * moves nothing in its accounts. A fund or an item that is gone can't be kept.
 */
export function placesAsLocked(
  year: { chartSnapshot?: ChartConfig | null; headPlaces?: Record<string, string> | null },
  society: ChartConfig | null | undefined,
): Record<string, string> {
  const locked = year.chartSnapshot;
  if (!locked) return {};
  const then: ChartConfig = { ...locked, defaults: locked.defaults ?? 1 };
  const now: ChartConfig = { ...society, heads: { ...society?.heads, ...year.headPlaces } };
  const place = (chart: ChartConfig, key: string) => {
    const [, kind, name] = decodeURIComponent(key).match(/^(income|expense|demand):([\s\S]+)$/) || [];
    return chart.heads?.[key] || defaultHeadAccount(kind as HeadKind, name || "", chart);
  };
  const isThere = (account: string) => {
    const [kind, id] = [account.slice(0, account.indexOf(":")), account.slice(account.indexOf(":") + 1)];
    return kind === "fund" ? !!society?.funds?.[id] : kind === "custom" ? !!society?.custom?.[id] : true;
  };
  return Object.fromEntries(
    [...new Set([...Object.keys(then.heads || {}), ...Object.keys(now.heads || {})])]
      .map((key) => [key, place(then, key)] as const)
      .filter(([key, was]) => was !== place(now, key) && isThere(was)),
  );
}

/**
 * Each head's figure as the final accounts have it: what is income or
 * expenditure from the account itself, the rest from the entries and bills
 * up to that day, payments before TDS.
 */
export function headFigures({
  accounts,
  transactions,
  charges,
  chart,
  duesHeads = [],
}: {
  accounts: AccountsResult;
  transactions: AccountsTransaction[];
  /** Billed to members so far, by charge. */
  charges: Map<string, number>;
  chart: ChartConfig;
  /** What comes in under them clears members' dues (countedIncomeHeads): shown as it came in. */
  duesHeads?: string[];
}): (kind: HeadKind, name: string) => number {
  const entered = new Map<string, number>();
  const add = (key: string, amount: number) => entered.set(key, Math.round(((entered.get(key) || 0) + amount) * 100) / 100);
  charges.forEach((amount, name) => add(`demand:${name}`, amount));
  transactions.forEach((t) => {
    if (t.date > accounts.asOf) return;
    const amount = Number(t.amount) || 0;
    if (t.transactionType === "income") add(`income:${t.incomeType || ""}`, t.type === "debit" ? -amount : amount);
    else add(`expense:${t.expenseType || ""}`, amount + Math.max(Number(t.tdsAmount) || 0, 0));
  });
  return (kind, name) => {
    const own = entered.get(`${kind}:${name}`) || 0;
    // Billed and received under one name: one line of the account, so each shows its own part.
    const shared = kind !== "expense" && entered.has(`demand:${name}`) && entered.has(`income:${name}`);
    if (shared || (kind === "income" && duesHeads.includes(name)) || name === PREVIOUS_DUES_HEAD || (chart.heads?.[headKey(kind, name)] || defaultHeadAccount(kind, name, chart)) !== OF_THE_YEAR) return own;
    const account = `${kind === "expense" ? "exp" : "inc"}:${name}`;
    // A charge under this name has the line: nothing came in under the income head.
    if (kind === "income" && entered.has(`demand:${name}`)) return own;
    return (kind === "expense" ? accounts.expenditure : accounts.income).find((l) => l.account === account)?.amount || 0;
  };
}
