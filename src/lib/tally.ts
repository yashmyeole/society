/**
 * Export to Tally (TallyPrime / Tally.ERP 9) as XML for Gateway of Tally →
 * Import: first the ledgers with opening balances, then the vouchers.
 *
 * Built from the same double entries as the final accounts, so Tally's
 * trial balance matches the app's. Members get a ledger each under Sundry
 * Debtors; bills are one journal per bill date and head.
 *
 * In Tally XML a debit is a negative amount with ISDEEMEDPOSITIVE Yes, a
 * credit a positive amount with ISDEEMEDPOSITIVE No (also for opening
 * balances).
 */
import { type AccountsResult, type ChartConfig, accountInfo, chargeAccountOf } from "@/lib/accounts";
import { isBankLedger } from "@/lib/banks";
import type { DemandHead, MemberStatement } from "@/lib/memberDues";

export interface TallyLedger {
  name: string;
  parent: string;
  /** + debit, − credit. */
  opening: number;
}

export interface TallyLine {
  ledger: string;
  /** + debit, − credit. */
  amount: number;
}

export type TallyVoucherType = "Receipt" | "Payment" | "Journal";

export interface TallyVoucher {
  type: TallyVoucherType;
  date: number;
  number?: string;
  party?: string;
  narration: string;
  lines: TallyLine[];
}

export interface TallyBooks {
  ledgers: TallyLedger[];
  vouchers: TallyVoucher[];
  warnings: string[];
  /** Account id (see accounts.ts) → ledger name; members by member id. */
  ledgerNames: Map<string, string>;
}

const GROUPS: Record<string, string> = {
  fixedAssets: "Fixed Assets",
  investments: "Investments",
  depositsPaid: "Deposits (Asset)",
  otherReceivables: "Loans & Advances (Asset)",
  accruedIncome: "Loans & Advances (Asset)",
  prepaid: "Loans & Advances (Asset)",
  tdsReceivable: "Loans & Advances (Asset)",
  bank: "Bank Accounts",
  cash: "Cash-in-Hand",
  contra: "Suspense A/c",
  openingDifference: "Suspense A/c",
  shareCapital: "Capital Account",
  depositsReceived: "Current Liabilities",
  payables: "Current Liabilities",
  tdsPayable: "Duties & Taxes",
  incomeInAdvance: "Current Liabilities",
  generalFund: "Reserves & Surplus",
};

function tallyGroup(account: string, chart?: ChartConfig): string {
  if (isBankLedger(account)) return GROUPS.bank;
  if (GROUPS[account]) return GROUPS[account];
  const info = accountInfo(account, chart);
  // The society's own assets kept for years (pump, furniture, CCTV …).
  if (info.group === "Fixed assets") return GROUPS.fixedAssets;
  // … and what it added under another heading of the balance sheet.
  if (info.group === "Capital") return GROUPS.shareCapital;
  if (info.group === "Investments") return GROUPS.investments;
  if (info.group === "Deposits and advances") return GROUPS.depositsPaid;
  switch (info.type) {
    case "income":
      return "Indirect Incomes";
    case "expense":
      return "Indirect Expenses";
    case "fund":
      return "Reserves & Surplus";
    case "liability":
    case "equity":
      return "Current Liabilities";
    default:
      return "Current Assets";
  }
}

const SPECIAL_NAMES: Record<string, string> = {
  cash: "Cash",
  contra: "Cash and bank transfers (contra)",
  generalFund: "General Fund (Income & Expenditure A/c)",
};

const r2 = (n: number) => Math.round(n * 100) / 100;

export function buildTallyBooks(input: {
  result: AccountsResult;
  chart?: ChartConfig;
  demands: DemandHead[];
  statements: Map<string, MemberStatement>;
  transactions: Array<{ id: string; receiptNumber?: string; chequeNumber?: string; type?: string; transactionType: string }>;
  /** Name of each bank account's ledger, e.g. { bank: "SBI Current A/c 1234" } (see bankLedger() in banks.ts). */
  bankLedgers: Record<string, string>;
  /** Ledger name of a member, e.g. "A-101 Asha Patil". */
  memberLedger: (st: MemberStatement) => string;
  yearStart: number;
}): TallyBooks {
  const { result, chart, statements } = input;
  const warnings: string[] = [];
  const taken = new Set<string>();
  // Tally names are unique regardless of case.
  const unique = (wanted: string, kind?: string) => {
    const base = wanted.replace(/\s+/g, " ").trim().slice(0, 90) || "Ledger";
    let name = base;
    if (taken.has(name.toLowerCase()) && kind) name = `${base} (${kind})`;
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base} (${kind ? `${kind} ` : ""}${i})`;
    taken.add(name.toLowerCase());
    return name;
  };
  // An asset is often named like the expense head it was bought under ("Water Pump").
  const KIND: Record<string, string> = { income: "income", expense: "expense", fund: "fund", asset: "asset", liability: "liability" };

  // Ledgers ---------------------------------------------------------------------
  const ledgerOf = new Map<string, TallyLedger>();
  const accountLedger = (account: string): TallyLedger => {
    let l = ledgerOf.get(account);
    if (!l) {
      const info = accountInfo(account, chart);
      const name = input.bankLedgers[account] || SPECIAL_NAMES[account] || info.name;
      l = { name: unique(name, KIND[info.type]), parent: tallyGroup(account, chart), opening: 0 };
      ledgerOf.set(account, l);
    }
    return l;
  };
  const memberLedgers = new Map<string, TallyLedger>();
  statements.forEach((st, id) => {
    memberLedgers.set(id, { name: unique(input.memberLedger(st)), parent: "Sundry Debtors", opening: r2(st.openingDue) });
  });
  let unlinked: TallyLedger | null = null;
  const unlinkedLedger = () => {
    if (!unlinked) unlinked = { name: unique("Members – not linked to a flat"), parent: "Sundry Debtors", opening: 0 };
    return unlinked;
  };

  let otherOpenings = 0;
  result.balances.forEach((row, account) => {
    if (account === "members" || account === "generalFund") return;
    if (Math.abs(row.opening) < 0.005) return;
    accountLedger(account).opening = r2(row.opening);
    otherOpenings += row.opening;
  });
  memberLedgers.forEach((l) => (otherOpenings += l.opening));
  // The general fund balances the opening trial balance.
  accountLedger("generalFund").opening = r2(-otherOpenings);

  // Which member an entry belongs to (from the member statements) ----------
  const memberOfEntry = new Map<string, string>();
  statements.forEach((st, id) =>
    st.rows.forEach((row) => {
      if (row.kind === "payment" || row.kind === "reversal" || row.kind === "refund") memberOfEntry.set(row.key, id);
    }),
  );
  const txById = new Map(input.transactions.map((t) => [t.id, t]));

  // Vouchers ---------------------------------------------------------------------
  const vouchers: TallyVoucher[] = [];
  let unlinkedCount = 0;
  let journalMembers = 0;
  result.postings.forEach((p) => {
    if (p.source === "charge") return; // member by member below
    if (p.source === "entry") {
      const t = txById.get(p.ref);
      const memberId = memberOfEntry.get(p.ref);
      let party: string | undefined;
      const lines = p.lines.map((l) => {
        if (l.account !== "members") return { ledger: accountLedger(l.account).name, amount: r2(l.amount) };
        const ledger = memberId ? memberLedgers.get(memberId) : null;
        if (!ledger) unlinkedCount++;
        party = (ledger || unlinkedLedger()).name;
        return { ledger: party, amount: r2(l.amount) };
      });
      const money = p.lines.find((l) => isBankLedger(l.account) || l.account === "cash");
      const type: TallyVoucherType = money ? (money.amount > 0 ? "Receipt" : "Payment") : "Journal";
      // A payment's own number is its voucher's.
      const numbered = t && (t.transactionType === "expense" || t.type !== "debit");
      vouchers.push({
        type,
        date: p.date,
        number: numbered && t.receiptNumber ? String(t.receiptNumber) : undefined,
        party,
        narration: `${p.narration}${t?.chequeNumber ? ` · Cheque ${t.chequeNumber}` : ""}`,
        lines,
      });
      return;
    }
    // Dues written off, adjustments and last year's accruals turning around.
    vouchers.push({
      type: "Journal",
      date: p.date,
      narration: p.narration,
      lines: p.lines.map((l) => {
        const ledger = p.memberId ? memberLedgers.get(p.memberId) : null;
        if (l.account === "members" && ledger) return { ledger: ledger.name, amount: r2(l.amount) };
        if (l.account === "members") {
          journalMembers++;
          return { ledger: unlinkedLedger().name, amount: r2(l.amount) };
        }
        return { ledger: accountLedger(l.account).name, amount: r2(l.amount) };
      }),
    });
  });

  // Bills: one journal per bill date and head --------------------------------------
  const chargeAccount = chargeAccountOf(input.demands, chart);
  const bills = new Map<string, { date: number; account: string; lines: TallyLine[]; total: number }>();
  statements.forEach((st, id) => {
    const ledger = memberLedgers.get(id) as TallyLedger;
    st.rows.forEach((row) => {
      if (row.kind !== "demand" || !row.debit) return;
      if (!result.yearOver && row.upcoming) return;
      const account = chargeAccount(row.headId);
      const date = row.date ?? input.yearStart;
      const key = `${date}|${account}`;
      let bill = bills.get(key);
      if (!bill) {
        bill = { date, account, lines: [], total: 0 };
        bills.set(key, bill);
      }
      bill.lines.push({ ledger: ledger.name, amount: r2(row.debit) });
      bill.total = r2(bill.total + row.debit);
    });
  });
  bills.forEach((bill) => {
    const head = accountLedger(bill.account).name;
    const month = new Date(bill.date).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
    vouchers.push({
      type: "Journal",
      date: bill.date,
      narration: `Bills for ${month} – ${head}`,
      lines: [...bill.lines, { ledger: head, amount: -bill.total }],
    });
  });

  // Flats sold with the balance taken over by the buyer ---------------------------
  statements.forEach((st, id) => {
    const out = st.transferredOut;
    const row = st.rows.find((r) => r.kind === "transfer-out");
    if (!out || !row) return;
    const amount = r2(row.credit - row.debit);
    if (Math.abs(amount) < 0.005) return;
    const buyer = out.toMemberId ? memberLedgers.get(out.toMemberId) : null;
    const seller = memberLedgers.get(id) as TallyLedger;
    if (!buyer) {
      warnings.push(`The buyer of ${seller.name}'s flat isn't a member this year; the balance moved on transfer isn't in the export.`);
      return;
    }
    vouchers.push({
      type: "Journal",
      date: row.date ?? out.date,
      narration: `Flat transferred – balance of ${seller.name} taken over by ${buyer.name}`,
      lines: [
        { ledger: buyer.name, amount },
        { ledger: seller.name, amount: -amount },
      ],
    });
  });

  vouchers.sort((a, b) => a.date - b.date);
  vouchers.forEach((v) => {
    const sum = r2(v.lines.reduce((s, l) => s + l.amount, 0));
    if (Math.abs(sum) > 0.005) warnings.push(`Unbalanced voucher on ${new Date(v.date).toDateString()}: ${v.narration}`);
  });
  if (unlinkedCount) {
    warnings.push(
      `${unlinkedCount} dues receipt${unlinkedCount === 1 ? "" : "s"} not linked to a member go to “${unlinkedLedger().name}”. Link them in Transactions first for member-wise ledgers.`,
    );
  }
  if (journalMembers) warnings.push(`Adjustments to members go to “${unlinkedLedger().name}”.`);

  const ledgers = [...ledgerOf.values(), ...memberLedgers.values(), ...(unlinked ? [unlinked] : [])];
  const ledgerNames = new Map<string, string>();
  ledgerOf.forEach((l, account) => ledgerNames.set(account, l.name));
  memberLedgers.forEach((l, id) => ledgerNames.set(`member:${id}`, l.name));
  return { ledgers, vouchers, warnings, ledgerNames };
}

// ---- XML ---------------------------------------------------------------------------

const esc = (s: string) =>
  s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

/** Tally amount: debit negative. */
const amountXml = (debitPositive: number) => (-r2(debitPositive)).toFixed(2);

const dateXml = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
};

function envelope(report: string, messages: string[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<ENVELOPE>",
    "  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>",
    "  <BODY>",
    "    <IMPORTDATA>",
    `      <REQUESTDESC><REPORTNAME>${report}</REPORTNAME></REQUESTDESC>`,
    "      <REQUESTDATA>",
    ...messages,
    "      </REQUESTDATA>",
    "    </IMPORTDATA>",
    "  </BODY>",
    "</ENVELOPE>",
    "",
  ].join("\n");
}

export function tallyMastersXml(books: TallyBooks): string {
  return envelope(
    "All Masters",
    books.ledgers.map((l) =>
      [
        '        <TALLYMESSAGE xmlns:UDF="TallyUDF">',
        `          <LEDGER NAME="${esc(l.name)}">`,
        `            <NAME.LIST TYPE="String"><NAME>${esc(l.name)}</NAME></NAME.LIST>`,
        `            <PARENT>${esc(l.parent)}</PARENT>`,
        "            <ISBILLWISEON>No</ISBILLWISEON>",
        "            <AFFECTSSTOCK>No</AFFECTSSTOCK>",
        `            <OPENINGBALANCE>${amountXml(l.opening)}</OPENINGBALANCE>`,
        "          </LEDGER>",
        "        </TALLYMESSAGE>",
      ].join("\n"),
    ),
  );
}

export function tallyVouchersXml(books: TallyBooks): string {
  return envelope(
    "Vouchers",
    books.vouchers.map((v) =>
      [
        '        <TALLYMESSAGE xmlns:UDF="TallyUDF">',
        `          <VOUCHER VCHTYPE="${v.type}" ACTION="Create" OBJVIEW="Accounting Voucher View">`,
        `            <DATE>${dateXml(v.date)}</DATE>`,
        `            <VOUCHERTYPENAME>${v.type}</VOUCHERTYPENAME>`,
        v.number ? `            <VOUCHERNUMBER>${esc(v.number)}</VOUCHERNUMBER>` : "",
        v.party ? `            <PARTYLEDGERNAME>${esc(v.party)}</PARTYLEDGERNAME>` : "",
        "            <PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>",
        `            <NARRATION>${esc(v.narration)}</NARRATION>`,
        ...v.lines.map((l) =>
          [
            "            <ALLLEDGERENTRIES.LIST>",
            `              <LEDGERNAME>${esc(l.ledger)}</LEDGERNAME>`,
            `              <ISDEEMEDPOSITIVE>${l.amount > 0 ? "Yes" : "No"}</ISDEEMEDPOSITIVE>`,
            `              <AMOUNT>${amountXml(l.amount)}</AMOUNT>`,
            "            </ALLLEDGERENTRIES.LIST>",
          ].join("\n"),
        ),
        "          </VOUCHER>",
        "        </TALLYMESSAGE>",
      ]
        .filter(Boolean)
        .join("\n"),
    ),
  );
}

/** Closing balance of every ledger (+ debit) – to compare with the app's trial balance. */
export function tallyClosing(books: TallyBooks): Map<string, number> {
  const out = new Map<string, number>();
  books.ledgers.forEach((l) => out.set(l.name, l.opening));
  books.vouchers.forEach((v) => v.lines.forEach((l) => out.set(l.ledger, r2((out.get(l.ledger) || 0) + l.amount))));
  return out;
}
