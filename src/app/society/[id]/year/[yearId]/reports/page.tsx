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
  /** Page of the year ("/cashbook", "/statements?tab=given"), or of the society ("society:/activity"). */
  path: string;
  /** The page makes a Word file (opening it with ?download=word starts it). */
  word: boolean;
}

/** Every report once, in the order an auditor asks for them, in plain words. */
const GROUPS: Array<{ title: string; description: string; reports: ReportLink[] }> = [
  {
    title: "The year's accounts",
    description: "What the auditor and the general body meeting ask for first.",
    reports: [
      {
        title: "Final accounts",
        description: "Receipt and payment, income and expenditure, and balance sheet. “Print all” adds the trial balance, schedules, members' dues, every ledger and the monthly books.",
        icon: "file",
        path: "/accounts",
        word: true,
      },
      {
        title: "Assets and depreciation",
        description: "What the society owns, and how much its value went down in the year.",
        icon: "building",
        path: "/assets",
        word: false,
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
    title: "Cash, bank and papers",
    description: "To compare the books with the bank, the receipt books and the bills.",
    reports: [
      {
        title: "Cash book and bank book",
        description: "Every amount received and paid, with the balance after each.",
        icon: "book",
        path: "/cashbook",
        word: true,
      },
      {
        title: "Bank reconciliation (Bank check)",
        description: "The bank book compared with the bank statement: cheques still on the way, and the difference.",
        icon: "bank",
        path: "/bank",
        word: true,
      },
      {
        title: "Receipts given",
        description: "Every receipt in the order of its number, to compare with the receipt books.",
        icon: "receipt",
        path: "/statements?tab=given",
        word: true,
      },
      {
        title: "List of payment vouchers",
        description: "Every payment in the order of its voucher number, to compare with the vouchers and bills.",
        icon: "ledger",
        path: "/statements?tab=vouchers",
        word: true,
      },
      {
        title: "Payment vouchers to sign",
        description: "A voucher for each payment, to print, sign and file with its bill.",
        icon: "printer",
        path: "/transactions/vouchers",
        word: false,
      },
    ],
  },
  {
    title: "Members",
    description: "What the members were charged, paid and still owe, and the registers about them.",
    reports: [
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
        title: "Maintenance bills",
        description: "Bills for every flat, to print, save as PDF or send on WhatsApp.",
        icon: "printer",
        path: "/bills",
        word: false,
      },
      {
        title: "Registers and members' shares",
        description: "The registers the society must keep: members (I and J), shares and nominations.",
        icon: "users",
        path: "/registers",
        word: true,
      },
      {
        title: "No dues letter",
        description: "A letter that a member owes the society nothing on a date, e.g. before a flat is sold.",
        icon: "file",
        path: "/no-dues",
        word: false,
      },
    ],
  },
  {
    title: "For committee meetings",
    description: "To show where the money came from, where it went, and what is still open.",
    reports: [
      {
        title: "Statements and checks",
        description: "Receipts and payments of a month or the year, dues of all members together, demand register, receipt numbers, and checks for common mistakes.",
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
    ],
  },
  {
    title: "Tax, and changes to the books",
    description: "For the TDS return, and to see who changed what.",
    reports: [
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
                      <Link href={`${hrefOf(r.path)}${r.path.includes("?") ? "&" : "?"}download=word`} className="btn btn-primary btn-sm" title={`Open ${r.title.toLowerCase()} and download it as a Word file`}>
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
