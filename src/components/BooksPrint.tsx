"use client";

import { useLayoutEffect } from "react";
import { BookTable } from "@/components/BookTable";
import { DocumentHeader } from "@/components/DocumentHeader";
import { type MonthBooks, monthStart } from "@/lib/books";
import { formatMoney, monthName } from "@/lib/format";
import type { SocietyProfile } from "@/lib/society";
import { pageFootText } from "@/lib/yearEndReport";

/**
 * The bank and cash books as they are printed: every month on its own pages,
 * laid out like those of the year-end report (FullReport). The heading of a
 * table comes again on each page it takes, so it names the society, the book
 * and the month.
 */
export function BooksPrint({
  society,
  yearLabel,
  period,
  months,
}: {
  society: SocietyProfile;
  yearLabel: string;
  period: string;
  months: MonthBooks[];
}) {
  // "Save as PDF" suggests the page's title as the file's name.
  useLayoutEffect(() => {
    const before = document.title;
    document.title = [society.name, "Cash book", yearLabel, period].filter(Boolean).join(" - ");
    return () => {
      document.title = before;
    };
  }, [society.name, yearLabel, period]);

  const fy = `FY ${yearLabel}`;
  const several = months.some((m) => m.banks.length > 1);
  const foot = pageFootText([society.name, `Bank and cash books ${fy}`].filter(Boolean).join(" · "));

  return (
    <div className="print-only">
      <div className="report">
        {months.map((m) => {
          const month = monthName(monthStart(m.month));
          const books = [
            ...m.banks.map(({ bank, book }) => ({ id: bank.id, title: several ? `Bank book – ${bank.name}` : "Bank book", book })),
            { id: "cash", title: "Cash book", book: m.cash },
          ];
          const idle = books.filter((b) => !b.book.entries.length);
          return (
            <article key={m.month} className="print-part">
              <div className="print-head">
                <DocumentHeader society={society} title={month} subtitle={`Bank and cash books · ${fy}`} />
              </div>
              <div className="mt-4 space-y-6">
                {idle.length > 0 && (
                  <div className="space-y-1 text-sm text-slate-700">
                    {idle.map((b) => (
                      <p key={b.id}>
                        <span className="font-semibold text-slate-900">{b.title}:</span> no entries this month, balance{" "}
                        {formatMoney(b.book.closing)}.
                      </p>
                    ))}
                  </div>
                )}
                {books
                  .filter((b) => b.book.entries.length > 0)
                  .map((b, i, shown) => (
                    <section key={b.id} className={`print-unit ${b.book.entries.length <= 12 ? "print-keep" : ""}`}>
                      <BookTable
                        title={
                          <>
                            {b.title} – {month}
                            <span className="block text-xs font-normal text-slate-500">
                              {society.name} · {fy}
                            </span>
                          </>
                        }
                        book={b.book}
                        emptyText=""
                        signatures={
                          i === shown.length - 1 && (
                            <div className="flex justify-between gap-10 pt-10">
                              <span className="w-44 border-t border-slate-500 pt-1">Prepared by</span>
                              <span className="w-44 border-t border-slate-500 pt-1 text-center">{society.signatory || "Treasurer"}</span>
                              <span className="w-44 border-t border-slate-500 pt-1 text-right">Auditor</span>
                            </div>
                          )
                        }
                      />
                    </section>
                  ))}
              </div>
            </article>
          );
        })}
      </div>
      <style>{`@media print { @page report { @bottom-left { content: "${foot}"; font-family: sans-serif; font-size: 8pt; color: #475569; } } }`}</style>
    </div>
  );
}
