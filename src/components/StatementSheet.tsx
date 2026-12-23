import { Fragment, type ReactNode } from "react";
import { SIGNATORIES, type Statement, type StatementRow, pairedRows } from "@/lib/finalStatements";
import { formatAmount } from "@/lib/format";
import type { SocietyProfile } from "@/lib/society";

const money = (n?: number) => (n === undefined ? "" : formatAmount(n));

type OpenAccount = (account: string) => void;

function RowLabel({ row, onOpen }: { row: StatementRow; onOpen?: OpenAccount }) {
  const look = row.heading ? "font-semibold underline underline-offset-2" : "";
  const { account } = row;
  if (!account || !onOpen) return <span className={look}>{row.label}</span>;
  return (
    <button type="button" className={`text-left hover:underline ${look}`} onClick={() => onOpen(account)}>
      {row.label}
    </button>
  );
}

/** Both sides next to each other, as on paper. */
function TwoSidedTable({ statement: s, onOpen }: { statement: Statement; onOpen?: OpenAccount }) {
  const sides = [s.left, s.right];
  // Amounts take the room they need; the names share the rest evenly.
  const nameWidth = s.inner ? "24%" : s.previous ? "30%" : "34%";
  const cells = (row?: StatementRow) => (
    <>
      {s.previous && <td className="num">{money(row?.previous)}</td>}
      <td className={row?.indent ? "indent" : ""}>{row && <RowLabel row={row} onOpen={onOpen} />}</td>
      {s.inner && (
        // The last amount before a total is underlined, like a sum on paper.
        <td className={`num ${row?.amount !== undefined ? "underline underline-offset-2" : ""}`}>{money(row?.inner)}</td>
      )}
      <td className="num">{money(row?.amount)}</td>
    </>
  );
  return (
    <table className="statement">
      <thead>
        <tr>
          {sides.map((side) => (
            <Fragment key={side.title}>
              {s.previous && <th scope="col">{s.previous}</th>}
              <th scope="col" style={{ width: nameWidth }}>
                {side.title}
              </th>
              {s.inner && <th className="min-w-20" />}
              <th scope="col">{s.current}</th>
            </Fragment>
          ))}
        </tr>
      </thead>
      <tbody>
        {pairedRows(s).map(([left, right], i) => (
          <tr key={i}>
            {cells(left)}
            {cells(right)}
          </tr>
        ))}
        <tr className="total">
          {sides.map((side) => (
            <Fragment key={side.title}>
              {s.previous && <td className="num">{money(side.previousTotal)}</td>}
              <td>Total ₹</td>
              {s.inner && <td />}
              <td className="num">{money(side.total)}</td>
            </Fragment>
          ))}
        </tr>
      </tbody>
    </table>
  );
}

/** One side below the other, for a phone's screen. */
function StackedTables({ statement: s, onOpen }: { statement: Statement; onOpen?: OpenAccount }) {
  return (
    <div className="space-y-5">
      {[s.left, s.right].map((side) => (
        <table key={side.title} className="statement">
          <thead>
            <tr>
              <th scope="col" className="w-full">
                {side.title}
              </th>
              {s.previous && <th scope="col">{s.previous}</th>}
              <th scope="col">{s.current}</th>
            </tr>
          </thead>
          <tbody>
            {side.rows.map((row, i) => (
              <tr key={i}>
                <td className={row.indent ? "indent" : ""}>
                  <RowLabel row={row} onOpen={onOpen} />
                </td>
                {s.previous && <td className="num text-slate-500">{money(row.previous)}</td>}
                <td className="num">
                  {row.inner !== undefined && <span className="block text-slate-500">{money(row.inner)}</span>}
                  {row.amount !== undefined && (
                    <span className={row.inner !== undefined ? "block font-semibold" : ""}>{money(row.amount)}</span>
                  )}
                </td>
              </tr>
            ))}
            <tr className="total">
              <td>Total ₹</td>
              {s.previous && <td className="num">{money(side.previousTotal)}</td>}
              <td className="num">{money(side.total)}</td>
            </tr>
          </tbody>
        </table>
      ))}
    </div>
  );
}

/**
 * A year-end statement as the auditor and the general body know it: the
 * society's name on top, both sides in one table, and places to sign.
 */
export function StatementSheet({
  society,
  statement,
  onOpen,
  children,
}: {
  society: SocietyProfile;
  statement: Statement;
  /** Opens the ledger of an account (its name becomes a link). */
  onOpen?: OpenAccount;
  /** Remarks under the table. */
  children?: ReactNode;
}) {
  const details = [society.address.replace(/[\s,]*\n\s*/g, ", "), society.registrationNo && `Regd. No. ${society.registrationNo}`]
    .filter(Boolean)
    .join(" · ");
  return (
    <article className={`card print-part p-4 sm:p-6 ${statement.previous ? "print-wide" : ""}`}>
      <header className="mb-4 text-center text-slate-900">
        <p className="text-lg font-bold uppercase leading-tight tracking-wide">{society.name || "Society"}</p>
        {details && <p className="mt-0.5 text-xs text-slate-600">{details}</p>}
        <h2 className="mt-2 font-bold uppercase tracking-wide">{statement.title}</h2>
      </header>
      <div className={`print:block ${statement.inner ? "hidden lg:block" : "hidden md:block"}`}>
        <TwoSidedTable statement={statement} onOpen={onOpen} />
      </div>
      <div className={`print:hidden ${statement.inner ? "lg:hidden" : "md:hidden"}`}>
        <StackedTables statement={statement} onOpen={onOpen} />
      </div>
      {children}
      <footer className="signatures ml-auto mt-8 max-w-xl text-center text-sm text-slate-900">
        <p className="uppercase">For {society.name || "the society"}</p>
        <div className="mt-14 grid grid-cols-3 gap-6">
          {SIGNATORIES.map((post) => (
            <span key={post} className="border-t border-slate-400 pt-1">
              {post}
            </span>
          ))}
        </div>
      </footer>
    </article>
  );
}
