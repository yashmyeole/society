import { Fragment, type ReactNode } from "react";
import { AUDITOR, SIGNATORIES, type Statement, type StatementRow, pairedRows, shownFigures, tiedLines } from "@/lib/finalStatements";
import { formatAmount } from "@/lib/format";
import type { SocietyProfile } from "@/lib/society";

const money = (n?: number) => (n === undefined ? "" : formatAmount(n));


type OpenAccount = (account: string) => void;

/** The two dates of a deposit stay on one line where there is room for them. */
function Words({ text }: { text: string }) {
  const term = text.match(/\d\d\/\d\d\/\d{4} to \d\d\/\d\d\/\d{4}$/);
  if (!term) return text;
  return (
    <>
      {text.slice(0, term.index)}
      <span className="inline-block">{term[0]}</span>
    </>
  );
}

function RowLabel({ row, onOpen }: { row: StatementRow; onOpen?: OpenAccount }) {
  const look = row.heading ? "font-semibold underline underline-offset-2" : "";
  const { account } = row;
  if (!account || !onOpen) {
    return (
      <span className={look}>
        <Words text={row.label} />
      </span>
    );
  }
  return (
    <button type="button" className={`text-left hover:underline ${look}`} onClick={() => onOpen(account)}>
      <Words text={row.label} />
    </button>
  );
}

/** Where the auditor (on the left) and the office bearers (on the right) sign. */
function Signatures({ society }: { society: SocietyProfile }) {
  return (
    <div className="signatures mt-8 flex items-end justify-between gap-6 text-center text-sm text-slate-900 sm:gap-10">
      <span className="w-24 shrink-0 border-t border-slate-400 pt-1 sm:w-40">{AUDITOR}</span>
      <div className="max-w-xl flex-1">
        <p className="uppercase">For {society.name || "the society"}</p>
        <div className="signature-space mt-14 grid grid-cols-3 gap-3 sm:gap-6">
          {SIGNATORIES.map((post) => (
            <span key={post} className="border-t border-slate-400 pt-1">
              {post}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Both sides next to each other, as on paper. */
function TwoSidedTable({
  statement: s,
  onOpen,
  signatures,
}: {
  statement: Statement;
  onOpen?: OpenAccount;
  /** Printed as the table's last line. */
  signatures: ReactNode;
}) {
  const sides = [s.left, s.right];
  // Amounts take the room they need; the names share the rest evenly.
  const nameWidth = s.inner ? "24%" : s.previous ? "30%" : "34%";
  const cells = (row?: StatementRow) => (
    <>
      {s.previous && <td className="num">{money(row?.previous)}</td>}
      <td className={row?.indent ? "indent" : ""}>{row && <RowLabel row={row} onOpen={onOpen} />}</td>
      {s.inner && (
        // The last amount before a total is underlined, like a sum on paper.
        <td className={`num ${row?.amount !== undefined ? "underline underline-offset-2" : ""}`}>{money(shownFigures(row).inner)}</td>
      )}
      <td className="num">{money(shownFigures(row).amount)}</td>
    </>
  );
  const rows = pairedRows(s);
  const { next: keepNext, prev: keepPrev } = tiedLines(rows);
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
        {rows.map(([left, right], i) => {
          const keep = [keepNext[i] && "keep-next", keepPrev[i] && "keep-prev"].filter(Boolean);
          return (
            <tr key={i} className={keep.length ? keep.join(" ") : undefined}>
              {cells(left)}
              {cells(right)}
            </tr>
          );
        })}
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
        {/*
         * Only on paper. As a line of the table the signatures go where its
         * closing lines go: a statement that runs over to a second sheet
         * takes its last lines, the total and the signatures along in one
         * piece (a block after the table can be cut in two there).
         */}
        <tr className="signature-row">
          <td colSpan={2 * ((s.previous ? 1 : 0) + (s.inner ? 1 : 0) + 2)}>{signatures}</td>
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
                  {row.inner !== undefined && <span className="block text-slate-500">{money(shownFigures(row).inner)}</span>}
                  {row.amount !== undefined && (
                    <span className={row.inner !== undefined ? "block font-semibold" : ""}>{money(shownFigures(row).amount)}</span>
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
      <header className="statement-head mb-4 text-center text-slate-900">
        <p className="text-lg font-bold uppercase leading-tight tracking-wide">{society.name || "Society"}</p>
        {details && <p className="mt-0.5 text-xs text-slate-600">{details}</p>}
        <h2 className="mt-2 font-bold uppercase tracking-wide">{statement.title}</h2>
      </header>
      <div className={`print:block ${statement.inner ? "hidden lg:block" : "hidden md:block"}`}>
        <TwoSidedTable statement={statement} onOpen={onOpen} signatures={<Signatures society={society} />} />
      </div>
      <div className={`print:hidden ${statement.inner ? "lg:hidden" : "md:hidden"}`}>
        <StackedTables statement={statement} onOpen={onOpen} />
      </div>
      {children}
      {/* On the screen under the table (and its remarks); on paper they are the table's last line. */}
      <footer className="print:hidden">
        <Signatures society={society} />
      </footer>
    </article>
  );
}
