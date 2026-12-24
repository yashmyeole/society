import type { ReactNode } from "react";
import { type Book, entryDetails, isMoneyOut } from "@/lib/books";
import { formatDate } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";

/*
 * The Cash & bank page turns this table into a picture for its PDF
 * (html2canvas), which cannot read Tailwind's oklch colours (it throws). So
 * it only uses the design-system classes (.table, .text-in, .text-out),
 * which are plain hex, or hex values.
 */

function Dash() {
  return <span className="text-[#94a3b8]">—</span>;
}

/**
 * A bank book or the cash book for a period. Its amounts are "Paid" and
 * "Received", not "debit" and "credit": a passbook uses those words the
 * other way round from the society's own ledgers.
 */
export function BookTable({
  book,
  emptyText,
  title,
}: {
  book: Book;
  emptyText: string;
  /** Name of the book, repeated on every page it takes in print. */
  title?: ReactNode;
}) {
  const { entries, opening, closing } = book;
  return (
    <div className="overflow-x-auto print:overflow-visible">
      <table className="table book min-w-[46rem] print:min-w-0">
        <colgroup>
          <col className="col-date" />
          <col className="col-number" />
          <col className="col-number" />
          <col />
          <col className="col-money" />
          <col className="col-money" />
          <col className="col-balance" />
        </colgroup>
        <thead>
          {title && (
            <tr>
              <th colSpan={7} className="table-title">
                {title}
              </th>
            </tr>
          )}
          <tr>
            <th>Date</th>
            <th>Receipt no.</th>
            <th>Cheque no.</th>
            <th>Details</th>
            <th className="num">Paid</th>
            <th className="num">Received</th>
            <th className="num">Balance</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td colSpan={6} className="font-semibold">
              Opening balance
            </td>
            <td className="num font-bold">{formatMoney(opening)}</td>
          </tr>
          {entries.length === 0 ? (
            <tr>
              <td colSpan={7} className="py-6 text-center text-[#64748b]">
                {emptyText}
              </td>
            </tr>
          ) : (
            entries.map((trans, index) => {
              const balance = book.balances[index];
              return (
                <tr key={trans.id}>
                  <td className="whitespace-nowrap">
                    {formatDate(trans.date)}
                  </td>
                  <td>{trans.receiptNumber || <Dash />}</td>
                  <td>{trans.chequeNumber || <Dash />}</td>
                  <td>{entryDetails(trans) || <Dash />}</td>
                  <td className="num">
                    {isMoneyOut(trans) ? (
                      <span className="text-out">
                        {formatMoney(trans.amount)}
                      </span>
                    ) : (
                      <Dash />
                    )}
                  </td>
                  <td className="num">
                    {!isMoneyOut(trans) ? (
                      <span className="text-in">
                        {formatMoney(trans.amount)}
                      </span>
                    ) : (
                      <Dash />
                    )}
                  </td>
                  <td
                    className={`num font-bold ${balance < 0 ? "text-out" : ""}`}
                  >
                    {formatMoney(balance)}
                  </td>
                </tr>
              );
            })
          )}
          {/*
           * The totals are lines of the same body, not a <tfoot>: only so
           * does a browser keep them with the last entries when the book
           * runs over to another page.
           */}
          {entries.length > 0 && (
            <tr className="closing table-total">
              <td colSpan={4}>Total</td>
              <td className="num text-out">{formatMoney(book.expense)}</td>
              <td className="num text-in">{formatMoney(book.income)}</td>
              <td className="num">{formatMoney(closing)}</td>
            </tr>
          )}
          <tr className="closing table-total">
            <td colSpan={6}>Closing balance</td>
            <td className={`num ${closing < 0 ? "text-out" : ""}`}>
              {formatMoney(closing)}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
