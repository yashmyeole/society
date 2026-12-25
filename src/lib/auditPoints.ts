/**
 * Points of a year an auditor asks about that no figure of the accounts shows
 * by itself: dues nobody recovered for a year, the committee's own repairs,
 * the least a fund must get, honorarium. They are guidance: the limits are
 * those of the Maharashtra rules of June 2026 and the Audit Manual, and a
 * society's own bye-laws may say otherwise.
 */
import type { AccountInfo, AccountsResult, ChartConfig } from "@/lib/accounts";
import { formatMoney } from "@/lib/format";
import { formatMemberLocation } from "@/lib/memberDues";
import type { ComplianceCheck, DuesAgeing } from "@/lib/reports";
import { factNumber, societyRecords } from "@/lib/societyRecords";

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;

/** The new rules for housing societies (rule 106C) came into force. */
const RULES_OF_2026 = new Date(2026, 5, 22).getTime();

/** What the committee may spend on repairs once a year without the general body, by the number of members (rule 106C-13). */
export const REPAIRS_WITHOUT_MEETING: Array<{ members: number; amount: number }> = [
  { members: 25, amount: 100000 },
  { members: 50, amount: 200000 },
  { members: 100, amount: 300000 },
  { members: 1000, amount: 400000 },
  { members: Infinity, amount: 500000 },
];

/** Least contribution a year, in % of the certified cost of construction (rule 106C). */
export const LEAST_FOR_FUND = { sinking: 0.25, repair: 0.75 };

/** Sinking or repair fund: as it was set up, else by its name. */
const isFundFor = (kind: "sinking" | "repair", { id, name, type }: AccountInfo, chart: ChartConfig): boolean => {
  if (type !== "fund") return false;
  const setUp = chart.funds?.[id.replace(/^fund:/, "")]?.kind;
  return setUp && setUp !== "other" ? setUp === kind : (kind === "sinking" ? /sinking/i : /repair/i).test(name);
};

interface Points {
  ageing: DuesAgeing[];
  accounts: AccountsResult;
  chart: ChartConfig;
  /** The society's setup as it is now: the facts about it are kept there, also for a locked year. */
  society?: ChartConfig | null;
  /** Members on the last day. */
  members: number;
  /** Payments that count, up to today. */
  payments: Array<{ expenseType?: string; amount?: number | string; tdsAmount?: number | string | null }>;
  yearStart: number;
}

export function auditPoints({ ageing, accounts, chart, society, members, payments, yearStart }: Points): ComplianceCheck[] {
  const out: ComplianceCheck[] = [];

  const day = new Date(accounts.asOf);
  const yearAgo = new Date(day.getFullYear() - 1, day.getMonth(), day.getDate() + 1).getTime() - 1;
  const old = ageing
    .map((a) => ({
      name: [formatMemberLocation(a.statement.member), a.statement.member.name].filter(Boolean).join(" "),
      // What is owed from last year, nobody knows since when, is from its last day at the latest.
      amount: round2(a.lots.reduce((sum, lot) => ((lot.known === "unknown" ? null : lot.date) ?? yearStart - 1) <= yearAgo ? sum + lot.amount : sum, 0)),
    }))
    .filter((a) => a.amount > 0.004)
    .sort((a, b) => b.amount - a.amount);
  if (old.length) {
    const more = old.length - 3;
    out.push({
      id: "old-dues",
      tone: "warning",
      title: `${old.length === 1 ? "One member owes" : `${old.length} members owe`} ${formatMoney(old.reduce((s, a) => s + a.amount, 0))} for more than a year`,
      detail: `${old
        .slice(0, 3)
        .map((a) => `${a.name} ${formatMoney(a.amount)}`)
        .join("; ")}${more > 0 ? ` and ${more} more` : ""}. The auditor asks what was done to recover it. Letters & papers has the notices, and the papers for the Registrar.`,
      link: { label: "Recovering dues", path: "/papers/recovery" },
    });
  }

  const honorarium = round2(Array.from(accounts.balances.values()).reduce((sum, r) => (r.info.type === "expense" && /honorari/i.test(r.info.name) ? sum + r.closing : sum), 0));
  if (honorarium > 0.004) {
    out.push({
      id: "honorarium",
      tone: "info",
      title: "Honorarium is shown as an expense",
      detail: `${formatMoney(honorarium)}. The Audit Manual wants it paid out of the surplus, once the general body has agreed (the model bye-laws allow 15% of the net surplus). Keep the resolution ready. If your auditor wants it so, choose “Out of the society's surplus” for this head.`,
      link: { label: "Income & expense heads", path: "/heads" },
    });
  }

  if (accounts.asOf < RULES_OF_2026) return out;

  const repairs = round2(
    payments.reduce((sum, t) => (/\brepairs?\b/i.test(t.expenseType || "") && !/deposit|refund/i.test(t.expenseType || "") ? sum + (Number(t.amount) || 0) + (Number(t.tdsAmount) || 0) : sum), 0),
  );
  const limit = REPAIRS_WITHOUT_MEETING.find((l) => members <= l.members)?.amount ?? 0;
  if (members && repairs > limit) {
    out.push({
      id: "repairs",
      tone: "info",
      title: `Repairs came to ${formatMoney(repairs)}`,
      detail: `With ${members} members the committee may spend ${formatMoney(limit)} a year on repairs by itself (rule 106C-13; your bye-laws may allow less). For more, keep the general body's resolution with the vouchers.`,
      link: { label: "Meetings", path: "/meetings" },
    });
  }

  const cost = factNumber(societyRecords(society ?? chart).facts, "constructionCost") || 0;
  if (cost > 0 && accounts.yearOver) {
    (["sinking", "repair"] as const).forEach((kind) => {
      const least = round2((cost * LEAST_FOR_FUND[kind]) / 100);
      const added = round2(Array.from(accounts.balances.values()).reduce((sum, r) => (isFundFor(kind, r.info, chart) ? sum + r.credit : sum), 0));
      if (added >= least - 0.005) return;
      const name = kind === "sinking" ? "sinking fund" : "repair fund";
      out.push({
        id: `least-${kind}`,
        tone: "info",
        title: `Less than the rules ask went into the ${name}`,
        detail: `${formatMoney(added)} was added this year. The least is ${LEAST_FOR_FUND[kind]}% of the cost of construction (${formatMoney(cost)}): ${formatMoney(least)}. The general body fixes the rate; the charge is set in Bills → Charges & interest.`,
        link: { label: "Charges & interest", path: "/demands" },
      });
    });
  }
  return out;
}
