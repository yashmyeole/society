"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon, type IconName } from "@/components/Icon";
import { PageHeader } from "@/components/ui";
import { useYearAccess } from "@/context/SocietyAccess";
import { downloadWord } from "@/lib/docx";
import { sampleReportTables } from "@/lib/sampleReport";

interface ReportLink {
  title: string;
  description: string;
  icon: IconName;
  /** Page of the year ("/cashbook"), or of the society ("society:/activity"). */
  path: string;
  /** The page makes a Word file (opening it with ?download=word starts it). */
  word: boolean;
}

/** Every report, grouped by when it's needed, in plain words. */
const GROUPS: Array<{ title: string; description: string; reports: ReportLink[] }> = [
  {
    title: "Every month",
    description: "To keep track of money and dues.",
    reports: [
      {
        title: "Cash book and bank book",
        description: "Every amount received and paid, with the balance after each.",
        icon: "book",
        path: "/cashbook",
        word: true,
      },
      {
        title: "Each member's account",
        description: "What each flat was charged and paid this year, with a summary on top.",
        icon: "ledger",
        path: "/ledger",
        word: true,
      },
      {
        title: "Pending dues",
        description: "Who still has to pay, how much and since when.",
        icon: "clock",
        path: "/defaulters",
        word: true,
      },
      {
        title: "Bank check",
        description: "The society's bank book matched with the bank statement.",
        icon: "bank",
        path: "/bank",
        word: true,
      },
      {
        title: "Maintenance bills",
        description: "Bills for every flat – print, save as PDF or send on WhatsApp.",
        icon: "printer",
        path: "/bills",
        word: false,
      },
    ],
  },
  {
    title: "For committee meetings",
    description: "To show where the money came from and where it went.",
    reports: [
      {
        title: "Statements and checks",
        description: "Receipts and payments account, member dues, demand register, receipt numbers, and checks for common mistakes.",
        icon: "chart",
        path: "/statements",
        word: true,
      },
      {
        title: "Budget against actual",
        description: "What was planned and what was spent, head by head.",
        icon: "wallet",
        path: "/budget",
        word: true,
      },
      {
        title: "Funds and fixed deposits",
        description: "What each fund received and spent, and the society's fixed deposits.",
        icon: "bank",
        path: "/funds",
        word: true,
      },
    ],
  },
  {
    title: "At the year-end and for the audit",
    description: "What the auditor and the general body meeting ask for.",
    reports: [
      {
        title: "Final accounts",
        description: "Receipt & payment, income & expenditure and balance sheet. “Print all” there prints them with the schedules, the members' dues, every ledger and the monthly bank and cash books.",
        icon: "file",
        path: "/accounts",
        word: true,
      },
      {
        title: "Assets and depreciation",
        description: "Each fixed asset with its rate, what was bought, and the depreciation of the year. Its schedule is part of the final accounts.",
        icon: "building",
        path: "/assets",
        word: false,
      },
      {
        title: "Registers",
        description: "The registers the society must keep: members (I and J), shares and nominations.",
        icon: "users",
        path: "/registers",
        word: true,
      },
      {
        title: "Vendors and TDS",
        description: "Payments to vendors and the tax deducted from them.",
        icon: "receipt",
        path: "/vendors",
        word: true,
      },
      {
        title: "Activity",
        description: "Every change made to the books: who made it and when.",
        icon: "clock",
        path: "society:/activity",
        word: true,
      },
    ],
  },
];

export default function AllReportsPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const { yearLabel } = useYearAccess();
  const hrefOf = (path: string) =>
    path.startsWith("society:") ? `/society/${societyId}${path.slice(8)}` : `/society/${societyId}/year/${yearId}${path}`;

  return (
    <div className="page">
      <PageHeader
        title="All reports"
        description={`Every report${yearLabel ? ` of FY ${yearLabel}` : ""} in one place. "Word file" makes a file you can open in Microsoft Word or Google Docs, print, or send to the committee.`}
      />

      <div className="space-y-8">
        {GROUPS.map((group) => (
          <section key={group.title}>
            <h2 className="text-base font-semibold text-slate-900">{group.title}</h2>
            <p className="mb-3 text-sm text-slate-500">{group.description}</p>
            <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {group.reports.map((r) => (
                <li key={r.path} className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                    <Icon name={r.icon} className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-slate-900">{r.title}</span>
                    <span className="mt-0.5 block text-sm text-slate-500">{r.description}</span>
                  </span>
                  <span className="flex shrink-0 gap-2">
                    {r.word && (
                      <Link href={`${hrefOf(r.path)}?download=word`} className="btn btn-primary btn-sm" title={`Open ${r.title.toLowerCase()} and download it as a Word file`}>
                        <Icon name="file" /> Word file
                      </Link>
                    )}
                    <Link href={hrefOf(r.path)} className="btn btn-secondary btn-sm">
                      Open
                    </Link>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}

        <section className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-slate-900">See a sample</span>
            <span className="mt-0.5 block text-sm text-slate-500">
              A Word file with made-up figures, to see what the reports look like before your own entries are in.
            </span>
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm shrink-0"
            onClick={() => downloadWord(sampleReportTables(), "Sample reports (made-up figures)")}
          >
            <Icon name="file" /> Sample Word file
          </button>
        </section>
      </div>
    </div>
  );
}
