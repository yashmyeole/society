"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { PaperPage } from "@/components/PaperView";
import { SavedNote } from "@/components/SavedNote";
import { Alert, PageLoader } from "@/components/ui";
import { useYearAccess } from "@/context/SocietyAccess";
import { fdsOfBooks } from "@/lib/accounts";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { bankAccountsOf, bankOpenings } from "@/lib/banks";
import { formatMoney } from "@/lib/format";
import {
  type HeadChoice,
  type IncomeTaxInput,
  PLACE_NAMES,
  type TaxChoices,
  type TaxGap,
  incomeTaxPapers,
  incomeTaxTables,
  incomeTaxWorking,
  taxGaps,
} from "@/lib/incomeTax";
import { getFinancialYearRange } from "@/lib/memberDues";
import { recordPath, societyRecords } from "@/lib/societyRecords";
import { downloadTables, fileName } from "@/lib/tableExcel";
import type { TdsEntry } from "@/lib/tds";
import { chartFor, useAccounts } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

/** The working for the society's own income-tax return, for the accountant who files it. */
export default function IncomeTaxPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  // Every year's entries: the tax deducted in March is paid in the next one.
  const data = useYearData(societyId, yearId, { bank: "all" });
  const accounts = useAccounts(data);
  const { canEdit, canEditSociety } = useYearAccess();
  const [now] = useState(() => Date.now());
  /** Chosen just now: shown at once, before it is saved and read again. */
  const [chosen, setChosen] = useState<Record<"heads" | "banks", Record<string, string | null>>>({ heads: {}, banks: {} });
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");

  const range = getFinancialYearRange(data.year?.year);
  if (!data.ready || !data.year || !accounts || !range) {
    return <div className="page">{data.error ? <Alert tone="danger">{data.error}</Alert> : <PageLoader />}</div>;
  }

  const { year, society } = data;
  const chart = chartFor(data);
  // Always from the society as it is now: a locked year's own setup has no records.
  const stored = societyRecords(data.chart).tax;
  const input: IncomeTaxInput = {
    society,
    year: year.year,
    range,
    accounts,
    transactions: data.transactions,
    members: data.members,
    opening: year.openingBalances,
    journals: year.journals,
    chart,
    deposits: fdsOfBooks(chart, data.fds),
    bankAccounts: bankAccountsOf(chart, data.transactions, bankOpenings(year)),
    choices: { heads: { ...stored.heads, ...chosen.heads }, banks: { ...stored.banks, ...chosen.banks } } as TaxChoices,
    later: (data.otherYears.find((y) => y.year.id === data.nextYear?.id)?.entries || []) as TdsEntry[],
    now,
  };
  const working = incomeTaxWorking(input);
  const empty = !accounts.postings.length;
  const papers = empty ? [] : incomeTaxPapers(input, working);
  const gaps = empty ? [] : taxGaps(input, working, canEdit);
  const file = [society.name, "Income-tax working", year.year];

  const save = async (part: "heads" | "banks", key: string, value: string, before: string | null, summary: string) => {
    const show = (choice: string | null) => setChosen((all) => ({ ...all, [part]: { ...all[part], [key]: choice } }));
    show(value);
    setError("");
    try {
      await saveChanges(
        { [recordPath(societyId, "tax", part, key)]: value },
        { societyId, yearId, action: "update", entity: "society", entityId: societyId, summary: `Income-tax working: ${summary}`, before, after: value },
      );
      setSaved(`Saved: ${summary}`);
      data.reload();
    } catch (err) {
      show(before);
      setError(saveErrorMessage(err));
    }
  };

  const places: Record<NonNullable<TaxGap["page"]>, [href: string, label: string]> = {
    details: [`/society/${societyId}`, "Society details"],
    funds: [`${base}/funds`, "Funds & FDs"],
    adjustments: [`${base}/adjustments`, "Adjustments"],
    transactions: [`${base}/transactions`, "Money in & out"],
  };

  return (
    <PaperPage
      title="Working for the income-tax return"
      description="For the accountant who files the society's return: what members paid apart from interest and other income, the tax the banks deducted, and an estimate of the tax."
      back={{ href: `${base}/papers`, label: "Letters & papers" }}
      papers={papers}
      file={file}
      actions={
        <button type="button" className="btn btn-secondary" disabled={empty} onClick={() => downloadTables(incomeTaxTables(input, working), fileName(...file))}>
          <Icon name="download" /> Excel
        </button>
      }
    >
      {empty && (
        <Alert tone="info" title="Nothing is entered in this year yet">
          The sheet is made from the entries of the year.{" "}
          <Link href={`${base}/transactions`} className="link">
            Money in &amp; out
          </Link>
        </Alert>
      )}
      {gaps.length > 0 && (
        <div className="mb-6">
          <Alert tone="warning" title="Still missing">
            <ul className="list-disc space-y-1 pl-5">
              {gaps.map((g) => (
                <li key={g.text}>
                  {g.text}{" "}
                  {g.page && canEditSociety && (
                    <Link href={places[g.page][0]} className="link">
                      {places[g.page][1]}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </Alert>
        </div>
      )}
      {error && (
        <div className="mb-6">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      {canEditSociety && !empty && (
        <div className="card mb-6 grid gap-6 p-4 sm:p-5 lg:grid-cols-2">
          <Choices
            title="Where does each income belong?"
            hint="Proposed from the name and from who paid. Change what is wrong."
            rows={working.heads.map((h) => ({
              key: h.key,
              label: h.label,
              amount: h.amount,
              value: h.choice,
              options: h.options.map((o) => [o, PLACE_NAMES[o]]),
              onChange: (value) => save("heads", h.key, value, h.choice, `${h.label} – ${PLACE_NAMES[value as HeadChoice]}`),
            }))}
          />
          <Choices
            title="Which banks are co-operative?"
            hint="It is written on the passbook. Interest from them may be taken off the taxed income."
            rows={working.banks.map((b) => ({
              key: b.key,
              label: b.name,
              value: b.coop === null ? "" : b.coop ? "coop" : "other",
              options: [...(b.coop === null ? [["", "Not known"] as [string, string]] : []), ["coop", "Co-operative bank or society"], ["other", "Other bank"]],
              onChange: (value) => save("banks", b.key, value, b.coop === null ? null : b.coop ? "coop" : "other", `${b.name} – ${value === "coop" ? "co-operative" : "not co-operative"}`),
            }))}
          />
        </div>
      )}
      {saved && <SavedNote text={saved} onClose={() => setSaved("")} />}
    </PaperPage>
  );
}

interface Choice {
  key: string;
  label: string;
  amount?: number;
  value: string;
  options: Array<[value: string, label: string]>;
  onChange: (value: string) => void;
}

/** A list with a choice beside each line, saved as soon as it is made. */
function Choices({ title, hint, rows }: { title: string; hint: string; rows: Choice[] }) {
  const id = useId();
  return (
    <section>
      <h2 className="font-semibold text-slate-900">{title}</h2>
      <p className="hint">{hint}</p>
      <ul className="mt-3 divide-y divide-slate-100">
        {rows.map((r) => (
          <li key={r.key} className="flex flex-col gap-1 py-2 text-sm sm:flex-row sm:items-center sm:gap-3">
            <label htmlFor={`${id}-${r.key}`} className="min-w-0 flex-1 text-slate-900">
              {r.label}
              {r.amount !== undefined && <span className="block text-slate-500">{formatMoney(r.amount)}</span>}
            </label>
            <select id={`${id}-${r.key}`} className="input sm:w-80" value={r.value} onChange={(e) => r.onChange(e.target.value)}>
              {r.options.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </li>
        ))}
      </ul>
    </section>
  );
}
