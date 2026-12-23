"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ref, get } from "firebase/database";
import { db } from "@/lib/firebase";
import { useYearAccess } from "@/context/SocietyAccess";
import { loadSocietyRecords, loadYearTransactions } from "@/lib/access";
import { activeEntries } from "@/lib/entries";
import { formatDate } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";
import {
  type DuesMember,
  type DuesTransaction,
  type MemberDuesRecord,
  buildYearStatements,
  decodeDbKey,
  hasAnyDemand,
  isMemberActiveInYear,
  isStatementRelevant,
  normaliseDemands,
  normaliseInterest,
} from "@/lib/memberDues";
import { type ChartConfig, chartOfYear } from "@/lib/accounts";
import { type BankYear, bankAccountsOf, bankBalances, bankOpenings, bankTotal } from "@/lib/banks";
import { cashEffect, isBankMethod } from "@/lib/cash";
import { Icon, type IconName } from "@/components/Icon";
import {
  Badge,
  EmptyState,
  PageHeader,
  PageLoader,
  Section,
  StatCard,
} from "@/components/ui";

interface YearRecord extends BankYear {
  year?: string;
  cashOpeningBalance?: number;
  lock?: unknown;
  chartSnapshot?: ChartConfig | null;
  demands?: Record<string, unknown>;
  maintenance?: unknown;
  memberDues?: Record<string, MemberDuesRecord>;
  interest?: unknown;
}

interface MemberRecord {
  name?: string;
  wing?: string;
  flatNumber?: string;
  societyId?: string;
  userId?: string;
  joinDate?: number | null;
  exitDate?: number | null;
  previousMemberId?: string | null;
  nextMemberId?: string | null;
  transferBalance?: DuesMember["transferBalance"];
}

interface OverviewTransaction extends DuesTransaction {
  userId?: string;
}

// Shortcuts, in the order they're used. "society:" paths are the society's
// own pages (members are the same for every year).
const SECTIONS: Array<{
  path: string;
  title: string;
  description: string;
  icon: IconName;
}> = [
  {
    path: "/transactions",
    title: "Money in & out",
    description: "Write down money received and money paid. Print or send a receipt.",
    icon: "transactions",
  },
  {
    path: "/bills",
    title: "Bills",
    description: "Monthly maintenance bills for every flat – print, save as PDF or send on WhatsApp.",
    icon: "printer",
  },
  {
    path: "/defaulters",
    title: "Pending dues",
    description: "Who still has to pay, how much and since when, with ready reminders.",
    icon: "clock",
  },
  {
    path: "/ledger",
    title: "Each member's account",
    description: "What each flat was charged and what it paid.",
    icon: "ledger",
  },
  {
    path: "/cashbook",
    title: "Cash & bank",
    description: "Cash book and bank book with balances.",
    icon: "book",
  },
  {
    path: "/reports",
    title: "Reports",
    description: "Every report in one place, as a Word file, Excel or print.",
    icon: "chart",
  },
  {
    path: "society:/members",
    title: "Members",
    description: "Flats and owners – the same list for every year.",
    icon: "users",
  },
  {
    path: "/demands",
    title: "Charges & interest",
    description: "What each flat is charged, and interest on late payment.",
    icon: "receipt",
  },
];

export default function YearOverviewPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const { ownerId } = useYearAccess();

  const [loading, setLoading] = useState(true);
  const [year, setYear] = useState<YearRecord | null>(null);
  /** The society's accounts setup, for the names of its bank accounts. */
  const [chart, setChart] = useState<ChartConfig | null>(null);
  const [members, setMembers] = useState<DuesMember[]>([]);
  const [transactions, setTransactions] = useState<OverviewTransaction[]>([]);
  const [legacyOpening, setLegacyOpening] = useState<Record<string, number>>(
    {},
  );

  useEffect(() => {
    if (!ownerId || !societyId || !yearId) return;
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        const [yearSnap, chartSnap, memberRecords, records] = await Promise.all([
          get(ref(db, `financialYears/${yearId}`)),
          get(ref(db, `societies/${societyId}/accounts`)),
          loadSocietyRecords<MemberRecord>("members", societyId, ownerId),
          loadYearTransactions<Omit<OverviewTransaction, "id">>([yearId], ownerId),
        ]);
        if (cancelled) return;

        setYear(yearSnap.exists() ? (yearSnap.val() as YearRecord) : null);
        setChart(chartSnap.exists() ? (chartSnap.val() as ChartConfig) : null);

        setMembers(
          memberRecords.map((m) => ({
            id: m.id,
            name: m.name || "",
            wing: m.wing || "",
            flatNumber: m.flatNumber || "",
            joinDate: m.joinDate ?? null,
            exitDate: m.exitDate ?? null,
            previousMemberId: m.previousMemberId ?? null,
            nextMemberId: m.nextMemberId ?? null,
            transferBalance: m.transferBalance ?? null,
          })),
        );

        const list: OverviewTransaction[] = activeEntries(records).map((t) => ({
          ...t,
          amount: Number(t.amount) || 0,
          date: t.date || 0,
        }));
        list.sort((a, b) => a.date - b.date);
        setTransactions(list);

        // Older opening balances (kept for members not yet re-saved)
        try {
          const legacySnap = await get(
            ref(db, `personOpeningBalances/${societyId}/${yearId}`),
          );
          const legacy: Record<string, number> = {};
          if (legacySnap.exists()) {
            Object.entries(legacySnap.val() as Record<string, number>).forEach(
              ([name, value]) => {
                legacy[decodeDbKey(name)] = Number(value) || 0;
              },
            );
          }
          if (!cancelled) setLegacyOpening(legacy);
        } catch {
          // Not readable with the current rules: nothing to use.
        }
      } catch (error) {
        console.error("Error loading overview:", error);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ownerId, societyId, yearId]);

  const yearLabel = year?.year || "";
  const demands = useMemo(() => normaliseDemands(year), [year]);

  const totals = useMemo(() => {
    let income = 0;
    let expense = 0;
    let cash = Number(year?.cashOpeningBalance) || 0;
    transactions.forEach((t) => {
      if (t.transactionType === "income") {
        income += t.type === "debit" ? -t.amount : t.amount;
      } else {
        expense += t.amount;
      }
      // Same rule as the Cashbook page (a reversed receipt takes money off)
      if (!isBankMethod(t.paymentMethod)) cash += cashEffect(t);
    });
    const byBank = bankBalances(transactions, bankOpenings(year));
    const banks = bankAccountsOf(chartOfYear(year, chart), transactions, byBank).map((b) => ({
      ...b,
      balance: byBank[b.id] || 0,
    }));
    return { income, expense, banks, bank: bankTotal(byBank), cash };
  }, [transactions, year, chart]);

  const dues = useMemo(() => {
    const statements = buildYearStatements({
      members,
      yearLabel,
      demands,
      memberDues: year?.memberDues || {},
      legacyOpeningByName: legacyOpening,
      transactions,
      interest: normaliseInterest(year?.interest),
    });
    let due = 0;
    let advance = 0;
    let membersDue = 0;
    statements.forEach((s) => {
      if (!isStatementRelevant(s, yearLabel)) return;
      if (s.dueAsOfToday > 0.004) {
        due += s.dueAsOfToday;
        membersDue += 1;
      } else if (s.dueAsOfToday < -0.004) {
        advance += -s.dueAsOfToday;
      }
    });
    return { due, advance, membersDue };
  }, [members, yearLabel, demands, year, legacyOpening, transactions]);

  const activeMembers = members.filter((m) =>
    isMemberActiveInYear(m, yearLabel),
  ).length;
  const anyDemand = hasAnyDemand(demands);
  const openingSet =
    typeof year?.bankOpeningBalance === "number" ||
    typeof year?.cashOpeningBalance === "number" ||
    !!year?.bankOpenings;

  const steps: Array<{
    done: boolean;
    title: string;
    description: string;
    href: string;
    cta: string;
  }> = [
    {
      done: activeMembers > 0,
      title: "Add members",
      description: "Add every flat and its owner.",
      href: `/society/${societyId}/members`,
      cta: "Add members",
    },
    {
      done: anyDemand,
      title: "Set up demands",
      description: "Maintenance and other charges per flat, so dues can be worked out.",
      href: `${base}/demands`,
      cta: "Add demands",
    },
    {
      done: openingSet,
      title: "Enter opening balances",
      description: "Bank and cash balance at the start of the year.",
      href: `${base}/cashbook`,
      cta: "Open cashbook",
    },
    {
      done: transactions.length > 0,
      title: "Record your first entry",
      description: "A receipt from a member or an expense.",
      href: `${base}/transactions?add=income`,
      cta: "Add income",
    },
  ];
  const stepsDone = steps.filter((s) => s.done).length;

  const recent = useMemo(
    () => [...transactions].sort((a, b) => b.date - a.date).slice(0, 6),
    [transactions],
  );

  if (loading) {
    return (
      <div className="page">
        <PageLoader />
      </div>
    );
  }

  return (
    <div className="page">
      <PageHeader
        title={yearLabel ? `FY ${yearLabel}` : "Financial year"}
        description="Summary of this financial year and quick links to everything you need."
        actions={
          <>
            <Link href={`${base}/transactions?add=income`} className="btn btn-primary">
              <Icon name="plus" /> Add income
            </Link>
            <Link href={`${base}/transactions?add=expense`} className="btn btn-secondary">
              <Icon name="minus" /> Add expense
            </Link>
          </>
        }
      />

      <div className="space-y-6">
        {stepsDone < steps.length && (
          <Section
            title="Get started"
            description={`${stepsDone} of ${steps.length} done. These steps make the cashbook and member dues correct.`}
          >
            <ol className="grid gap-3 sm:grid-cols-2">
              {steps.map((step, i) => (
                <li
                  key={step.title}
                  className={`flex items-start gap-3 rounded-lg border p-3 ${
                    step.done
                      ? "border-emerald-200 bg-emerald-50/60"
                      : "border-slate-200 bg-white"
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
                      step.done
                        ? "bg-emerald-600 text-white"
                        : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {step.done ? <Icon name="check" className="h-4 w-4" /> : i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-slate-900">{step.title}</p>
                    <p className="text-sm text-slate-500">{step.description}</p>
                    {!step.done && (
                      <Link href={step.href} className="link mt-1 inline-flex items-center gap-1 text-sm">
                        {step.cta} <Icon name="arrowRight" className="h-4 w-4" />
                      </Link>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </Section>
        )}

        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
          <StatCard
            label="Income"
            value={formatMoney(totals.income)}
            tone="green"
            icon="arrowDownIn"
            hint="Received this year"
          />
          <StatCard
            label="Expenses"
            value={formatMoney(totals.expense)}
            tone="red"
            icon="arrowUpOut"
            hint="Paid out this year"
          />
          <StatCard
            label="Bank balance"
            value={formatMoney(totals.bank)}
            tone="blue"
            icon="bank"
            hint={openingSet ? "Opening + bank entries" : "Opening balance not set"}
          >
            {totals.banks.length > 1 && (
              <dl className="mt-3 space-y-1 border-t border-slate-100 pt-3 text-xs">
                {totals.banks.map((b) => (
                  <div key={b.id} className="flex flex-wrap justify-between gap-x-3">
                    <dt className="text-slate-500">{b.name}</dt>
                    <dd className={`tabular font-medium ${b.balance < 0 ? "text-out" : "text-slate-700"}`}>
                      {formatMoney(b.balance)}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </StatCard>
          <StatCard
            label="Cash balance"
            value={formatMoney(totals.cash)}
            tone="blue"
            icon="cash"
            hint={openingSet ? "Opening + cash entries" : "Opening balance not set"}
          />
          <StatCard
            label="Dues to collect"
            value={anyDemand ? formatMoney(dues.due) : "—"}
            tone={anyDemand && dues.due > 0 ? "red" : "default"}
            icon="wallet"
            hint={
              anyDemand
                ? `${dues.membersDue} ${dues.membersDue === 1 ? "member owes" : "members owe"}, as of today`
                : "Set up demands to see dues"
            }
          >
            {anyDemand && dues.membersDue > 0 && (
              <Link href={`${base}/defaulters`} className="link mt-2 inline-flex items-center gap-1 text-sm">
                See defaulters <Icon name="arrowRight" className="h-4 w-4" />
              </Link>
            )}
          </StatCard>
          <StatCard
            label="Advance received"
            value={anyDemand ? formatMoney(dues.advance) : "—"}
            tone={anyDemand && dues.advance > 0 ? "green" : "default"}
            icon="check"
            hint="Paid ahead by members"
          />
        </div>

        <div className="grid gap-6 lg:grid-cols-5">
          <Section
            title="Recent entries"
            className="lg:col-span-3"
            flush
            actions={
              transactions.length > 0 ? (
                <Link href={`${base}/transactions`} className="btn btn-ghost btn-sm">
                  View all <Icon name="arrowRight" />
                </Link>
              ) : undefined
            }
          >
            {recent.length === 0 ? (
              <EmptyState
                icon="transactions"
                title="No entries yet"
                description="Income and expenses you record will show up here."
                action={
                  <Link href={`${base}/transactions?add=income`} className="btn btn-primary btn-sm">
                    <Icon name="plus" /> Add income
                  </Link>
                }
              />
            ) : (
              <ul className="divide-y divide-slate-100">
                {recent.map((t) => {
                  const isIncome = t.transactionType === "income";
                  const reversal = isIncome && t.type === "debit";
                  return (
                    <li key={t.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                      <span
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                          isIncome ? "bg-emerald-50 text-emerald-600" : "bg-red-50 text-red-600"
                        }`}
                      >
                        <Icon name={isIncome ? "arrowDownIn" : "arrowUpOut"} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-slate-900">
                          {isIncome ? t.memberName || "Income" : t.reason || t.expenseType || "Expense"}
                        </p>
                        <p className="truncate text-xs text-slate-500">
                          {formatDate(t.date)} · {isIncome ? t.incomeType || "Income" : t.expenseType || "Expense"}
                          {reversal ? " · reversal" : ""}
                        </p>
                      </div>
                      <span
                        className={`tabular text-sm font-semibold ${
                          isIncome && !reversal ? "text-in" : "text-out"
                        }`}
                      >
                        {isIncome && !reversal ? "+" : "−"}
                        {formatMoney(t.amount)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          <Section title="This year at a glance" className="lg:col-span-2">
            <dl className="space-y-3 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Members this year</dt>
                <dd className="font-semibold text-slate-900">{activeMembers}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Demands</dt>
                <dd className="text-right font-semibold text-slate-900">
                  {demands.length > 0 ? demands.map((d) => d.name).join(", ") : <Badge tone="amber">Not set</Badge>}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Entries recorded</dt>
                <dd className="font-semibold text-slate-900">{transactions.length}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Net (income − expenses)</dt>
                <dd
                  className={`tabular font-semibold ${
                    totals.income - totals.expense >= 0 ? "text-in" : "text-out"
                  }`}
                >
                  {formatMoney(totals.income - totals.expense)}
                </dd>
              </div>
            </dl>
          </Section>
        </div>

        <div>
          <h2 className="mb-3 text-base font-semibold text-slate-900">Go to</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {SECTIONS.map((s) => (
              <Link
                key={s.path}
                href={s.path.startsWith("society:") ? `/society/${societyId}${s.path.slice(8)}` : `${base}${s.path}`}
                className="card card-link flex items-start gap-3 p-4"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                  <Icon name={s.icon} className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2 font-semibold text-slate-900">
                    {s.title}
                    <Icon name="chevronRight" className="h-4 w-4 text-slate-400" />
                  </span>
                  <span className="mt-0.5 block text-sm text-slate-500">{s.description}</span>
                </span>
              </Link>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
