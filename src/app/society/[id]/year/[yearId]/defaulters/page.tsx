"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { DocumentHeader } from "@/components/DocumentHeader";
import { Alert, Badge, EmptyState, PageHeader, PageLoader, StatCard } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import { formatDate } from "@/lib/dateFormat";
import {
  formatMemberLocation,
  hasAnyDemand,
  isStatementRelevant,
  orderMembersByFlat,
} from "@/lib/memberDues";
import { AGE_BUCKETS, type DuesAgeing, ageDues, reminderMessage, yearAsOf } from "@/lib/reports";
import { whatsappLink, whatsappNumber } from "@/lib/society";
import { downloadTables, fileName } from "@/lib/tableExcel";
import { useYearData } from "@/lib/useYearData";

type Filter = "all" | "old";

export default function DefaultersPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const data = useYearData(societyId, yearId);
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [exporting, setExporting] = useState(false);

  const yearLabel = data.year?.year;
  const asOf = yearAsOf(yearLabel);

  const ageing = useMemo(() => {
    const list: DuesAgeing[] = [];
    orderMembersByFlat(data.members).forEach((m) => {
      const s = data.statements.get(m.id);
      if (!s || !isStatementRelevant(s, yearLabel)) return;
      const a = ageDues(s, yearLabel, asOf);
      if (a) list.push(a);
    });
    return list.sort((a, b) => b.total - a.total);
  }, [data.members, data.statements, yearLabel, asOf]);

  const contacts = useMemo(
    () => new Map(data.members.map((m) => [m.id, m.contactNumber])),
    [data.members],
  );

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ageing.filter((a) => {
      if (filter === "old" && !a.overThreeMonths) return false;
      if (!q) return true;
      const m = a.statement.member;
      return m.name.toLowerCase().includes(q) || formatMemberLocation(m).toLowerCase().includes(q);
    });
  }, [ageing, filter, search]);

  const sum = (list: DuesAgeing[], pick: (a: DuesAgeing) => number) =>
    list.reduce((s, a) => s + pick(a), 0);
  const old = ageing.filter((a) => a.overThreeMonths);
  const hasBroughtForward = ageing.some((a) => a.buckets.broughtForward > 0);
  const buckets = AGE_BUCKETS.filter((b) => b.key !== "broughtForward" || hasBroughtForward);

  const exportExcel = async () => {
    setExporting(true);
    try {
      await downloadTables(
        [
          {
            sheet: "Defaulters",
            title: [
              data.society.name || "Society",
              `Outstanding dues as on ${formatDate(asOf)} – FY ${yearLabel || ""}`,
            ],
            columns: [
              { header: "Flat", width: 10 },
              { header: "Member", width: 26 },
              { header: "Phone", width: 14 },
              ...buckets.map((b) => ({ header: b.label, money: true })),
              { header: "Total", money: true },
              { header: "Of which interest", money: true },
              { header: "Unpaid since", width: 13 },
            ],
            rows: shown.map((a) => [
              formatMemberLocation(a.statement.member),
              a.statement.member.name,
              contacts.get(a.statement.member.id) || "",
              ...buckets.map((b) => a.buckets[b.key] || null),
              a.total,
              a.interest || null,
              a.oldestDate ? formatDate(a.oldestDate) : "",
            ]),
            footer: [
              [
                "Total",
                `${shown.length} members`,
                "",
                ...buckets.map((b) => sum(shown, (a) => a.buckets[b.key])),
                sum(shown, (a) => a.total),
                sum(shown, (a) => a.interest),
                "",
              ],
            ],
            notes: [
              "Payments are set off against the oldest dues first. Brought forward = arrears from earlier years or taken over on a flat transfer.",
              "Confidential – for the managing committee. Do not circulate in member groups.",
            ],
          },
        ],
        fileName(data.society.name, "Defaulters", `FY ${yearLabel || ""}`),
      );
    } finally {
      setExporting(false);
    }
  };

  if (data.loading) return <div className="page"><PageLoader /></div>;
  if (data.error) {
    return (
      <div className="page">
        <Alert tone="danger">{data.error}</Alert>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="no-print">
        <PageHeader
          title="Defaulters"
          description={`Who owes the society and for how long, as on ${formatDate(asOf)}. Send a reminder in one tap.`}
          actions={
            ageing.length > 0 && (
              <>
                <button type="button" className="btn btn-secondary" onClick={() => window.print()}>
                  <Icon name="printer" /> Print
                </button>
                <button type="button" className="btn btn-secondary" onClick={exportExcel} disabled={exporting}>
                  <Icon name="download" /> {exporting ? "Preparing…" : "Excel"}
                </button>
              </>
            )
          }
        />
      </div>

      {!hasAnyDemand(data.demands) ? (
        <div className="card">
          <EmptyState
            icon="receipt"
            title="Set up demands first"
            description="Dues are worked out from what each flat is charged."
            action={
              <Link href={`${base}/demands`} className="btn btn-primary">
                Go to Demands
              </Link>
            }
          />
        </div>
      ) : (
        <div className="space-y-5">
          <div className="no-print grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <StatCard
              label="Outstanding"
              value={formatMoney(sum(ageing, (a) => a.total))}
              tone={ageing.length ? "red" : "green"}
              icon="wallet"
              hint={`${ageing.length} member${ageing.length === 1 ? " owes" : "s owe"}`}
            />
            <StatCard
              label="Older than 3 months"
              value={formatMoney(sum(old, (a) => a.total))}
              tone={old.length ? "amber" : "default"}
              icon="clock"
              hint={`${old.length} member${old.length === 1 ? "" : "s"}`}
            />
            <StatCard
              label="Of which interest"
              value={formatMoney(sum(ageing, (a) => a.interest))}
              icon="info"
              hint="Interest on late payment"
            />
            <StatCard
              label="Up to 1 month"
              value={formatMoney(sum(ageing, (a) => a.buckets.upTo1))}
              icon="calendar"
              hint="Recent bills not yet paid"
            />
          </div>

          <div className="no-print flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="segmented" role="group" aria-label="Show">
              <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
                Everyone who owes ({ageing.length})
              </button>
              <button type="button" aria-pressed={filter === "old"} onClick={() => setFilter("old")}>
                Over 3 months ({old.length})
              </button>
            </div>
            <div className="relative">
              <Icon
                name="search"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              />
              <input
                className="input pl-9 sm:w-64"
                placeholder="Find flat or member"
                aria-label="Find flat or member"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          <section className="card print-sheet overflow-hidden">
            <div className="print-only p-4">
              <DocumentHeader
                society={data.society}
                title="Outstanding dues"
                subtitle={`As on ${formatDate(asOf)} · FY ${yearLabel || ""}`}
              />
            </div>
            {shown.length === 0 ? (
              <EmptyState
                icon="check"
                title={ageing.length === 0 ? "Nobody owes anything" : "Nobody matches"}
                description={
                  ageing.length === 0
                    ? "Every member has paid what is due up to today."
                    : "Try another filter or search."
                }
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="table min-w-[52rem]">
                  <thead>
                    <tr>
                      <th>Flat</th>
                      <th>Member</th>
                      {buckets.map((b) => (
                        <th key={b.key} className="num">
                          {b.label}
                        </th>
                      ))}
                      <th className="num">Total</th>
                      <th className="no-print">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((a) => {
                      const m = a.statement.member;
                      const phone = contacts.get(m.id);
                      return (
                        <tr key={m.id}>
                          <td className="whitespace-nowrap font-semibold text-slate-900">
                            {formatMemberLocation(m) || "—"}
                          </td>
                          <td>
                            <span className="text-slate-900">{m.name}</span>
                            <span className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                              {a.oldestDate && <>Unpaid since {formatDate(a.oldestDate)}</>}
                              {a.overThreeMonths && <Badge tone="amber">3+ months</Badge>}
                              {a.interest > 0 && <span>· incl. interest {formatMoney(a.interest)}</span>}
                            </span>
                          </td>
                          {buckets.map((b) => (
                            <td key={b.key} className="num">
                              {a.buckets[b.key] > 0 ? (
                                formatMoney(a.buckets[b.key])
                              ) : (
                                <span className="text-slate-300">—</span>
                              )}
                            </td>
                          ))}
                          <td className="num font-bold text-red-600">{formatMoney(a.total)}</td>
                          <td className="no-print">
                            <div className="flex justify-end gap-1">
                              <a
                                className="btn btn-ghost btn-sm"
                                href={whatsappLink(
                                  reminderMessage(a, data.society, asOf, formatMoney, formatDate),
                                  phone,
                                )}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={whatsappNumber(phone) ? `Send to ${phone}` : "No mobile number saved – pick the chat in WhatsApp"}
                              >
                                <Icon name="message" /> Remind
                              </a>
                              <Link
                                className="btn btn-ghost btn-sm"
                                href={`${base}/ledger?member=${encodeURIComponent(m.id)}`}
                              >
                                Ledger
                              </Link>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={2}>
                        Total · {shown.length} member{shown.length === 1 ? "" : "s"}
                      </td>
                      {buckets.map((b) => (
                        <td key={b.key} className="num">
                          {formatMoney(sum(shown, (a) => a.buckets[b.key]))}
                        </td>
                      ))}
                      <td className="num">{formatMoney(sum(shown, (a) => a.total))}</td>
                      <td className="no-print" />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>

          <div className="no-print space-y-1 text-xs text-slate-500">
            <p>
              Payments are set off against the oldest dues first; what is left is shown by age.
              &ldquo;Brought forward&rdquo; is arrears from earlier years or taken over when a flat
              was bought. Bills dated after today are not counted.
            </p>
            <p>
              &ldquo;3+ months&rdquo; is a reminder, not a ruling – check your bye-laws before treating
              a member as a defaulter. Send reminders one-to-one; don&apos;t share this list in group
              chats (Digital Personal Data Protection Act, 2023).
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
