"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon, type IconName } from "@/components/Icon";
import { PageHeader } from "@/components/ui";

interface PaperLink {
  title: string;
  description: string;
  icon: IconName;
  /** Page of the year. */
  path: string;
}

/** Every letter, form and slip the society hands out, by who it is for. */
const GROUPS: Array<{ title: string; description: string; papers: PaperLink[] }> = [
  {
    title: "For the committee",
    description: "For its meetings and the general body.",
    papers: [
      {
        title: "Month's report",
        description: "One page for the committee meeting: money in and out, balances, who still owes, and the payments to approve.",
        icon: "chart",
        path: "/papers/month",
      },
      {
        title: "Notice of a meeting",
        description: "Date, place and what will be decided. Enter the meeting first; its notice prints from there.",
        icon: "calendar",
        path: "/meetings",
      },
      {
        title: "Committee's yearly report",
        description: "The report that goes to the annual general meeting with the accounts, written from the books, for you to complete.",
        icon: "file",
        path: "/papers/annual-report",
      },
    ],
  },
  {
    title: "For members",
    description: "Letters and slips for one flat or for all.",
    papers: [
      {
        title: "Balance slips",
        description: "A slip for every flat with what the books say it owes on a day, to sign and give back.",
        icon: "receipt",
        path: "/papers/slips",
      },
      {
        title: "Reminder letters",
        description: "For members with old dues. Open Pending dues and choose the member.",
        icon: "message",
        path: "/defaulters",
      },
      {
        title: "Papers to recover dues",
        description: "The notice, the certified account and the list of papers for the Registrar (Form Y-6), for a member who doesn't pay.",
        icon: "alert",
        path: "/papers/recovery",
      },
      {
        title: "No dues letter",
        description: "That a member owes the society nothing on a day.",
        icon: "check",
        path: "/no-dues",
      },
      {
        title: "No-objection letter",
        description: "For a member who sells or mortgages the flat, or gives it on rent.",
        icon: "file",
        path: "/papers/noc",
      },
      {
        title: "Share certificate",
        description: "With the numbers in the share register, and the transfers on the back.",
        icon: "users",
        path: "/papers/share-certificate",
      },
    ],
  },
  {
    title: "For the bank, the auditor and the accountant",
    description: "To confirm the figures of the year.",
    papers: [
      {
        title: "Letter to the bank",
        description: "Asks each bank to certify the balance of the society's accounts, deposits and loans on the last day.",
        icon: "bank",
        path: "/papers/bank-letter",
      },
      {
        title: "Every flat, month by month",
        description: "Old dues, the month's bill, what was received and what is left, one line for each flat.",
        icon: "ledger",
        path: "/papers/flats",
      },
      {
        title: "Journal vouchers",
        description: "One for each adjustment (unpaid bills, depreciation …), to sign and file with the payment vouchers.",
        icon: "edit",
        path: "/papers/journal-vouchers",
      },
      {
        title: "Property register",
        description: "Land, building and other property in the official Form X-1.",
        icon: "building",
        path: "/papers/property",
      },
      {
        title: "Working for the income-tax return",
        description: "Income from members apart from interest and other income, and the tax the bank deducted, deposit by deposit.",
        icon: "wallet",
        path: "/papers/income-tax",
      },
      {
        title: "For the auditor",
        description: "The checks, the list of papers to hand over, and the questions of the audit forms with their answers.",
        icon: "check",
        path: "/audit",
      },
    ],
  },
  {
    title: "When the committee changes, and for safety",
    description: "So that nothing depends on one person or one computer.",
    papers: [
      {
        title: "Handing over charge",
        description: "What the old office bearers hand to the new ones, with every balance on that day, for both to sign.",
        icon: "swap",
        path: "/papers/handover",
      },
      {
        title: "Full copy of the books",
        description: "One Excel file with every entry, account and list of the year. Keep it on a pen drive.",
        icon: "download",
        path: "/papers/copy",
      },
    ],
  },
];

export default function PapersPage() {
  const params = useParams();
  const base = `/society/${params.id as string}/year/${params.yearId as string}`;
  return (
    <div className="page">
      <PageHeader
        title="Letters & papers"
        description="Ready to print and sign, filled in from the books. Most can also be opened in Word to change the words."
      />
      <div className="space-y-8">
        {GROUPS.map((group) => (
          <section key={group.title}>
            <h2 className="text-base font-semibold text-slate-900">{group.title}</h2>
            <p className="mb-3 text-sm text-slate-500">{group.description}</p>
            <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {group.papers.map((p) => (
                <li key={p.title}>
                  <Link href={`${base}${p.path}`} className="card flex h-full items-center gap-3 p-4 transition-colors hover:border-blue-300 hover:bg-blue-50/40">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                      <Icon name={p.icon} className="h-5 w-5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold text-slate-900">{p.title}</span>
                      <span className="mt-0.5 block text-sm text-slate-500">{p.description}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
