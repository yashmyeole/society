import type { ReactNode } from "react";
import type { AuthorisedCapital } from "@/lib/accounts";
import { formatDate } from "@/lib/dateFormat";
import { amountInWords, formatMoney, numberInWords } from "@/lib/format";
import { formatMemberLocation } from "@/lib/memberDues";
import type { ShareCertificate } from "@/lib/shareCertificate";
import { type SocietyProfile, isMaharashtra } from "@/lib/society";

const SHEET = "paper card print-part print-wide mx-auto w-full max-w-5xl p-2 text-slate-900 sm:p-3";
/** One A4 page, landscape, inside its margins. */
const FRAME = "border-2 border-slate-800 p-1 print:min-h-[184mm]";
const INNER = "flex flex-col gap-5 border border-slate-500 p-4 sm:p-8 print:min-h-[181mm] print:gap-[3mm] print:p-[6mm]";
/** Lines on the back, the ones for later transfers included. */
const ROWS = 10;

const Blank = ({ wide }: { wide?: boolean }) => <span className={`inline-block border-b border-dotted border-slate-600 ${wide ? "w-72 max-w-full" : "w-28"}`}>&nbsp;</span>;

function Corner({ label, value }: { label: string; value: ReactNode }) {
  return (
    <p>
      <span className="text-slate-600">{label}</span> <span className="font-semibold">{value || <Blank />}</span>
    </p>
  );
}

/** A share certificate as it prints: the front, and the record of transfers on its back. */
export function ShareCertificateView({
  certificate: c,
  society,
  registeredOn,
  capital,
  duplicate = false,
  first = true,
}: {
  certificate: ShareCertificate;
  society: SocietyProfile;
  registeredOn: number | null;
  capital?: AuthorisedCapital | null;
  /** For one that was lost or damaged. */
  duplicate?: boolean;
  first?: boolean;
}) {
  const flat = formatMemberLocation(c.holder);
  const numbers = c.from === null || c.to === null ? "" : `${c.from} to ${c.to}`;
  const facts: Array<[string, ReactNode, string?]> = [
    ["Number of shares", c.shares, c.shares ? numberInWords(c.shares) : ""],
    ["Value of each share", c.face && formatMoney(c.face)],
    ["Numbers of the shares", numbers],
    ["Paid in full", c.paid && formatMoney(c.paid), c.paid ? amountInWords(c.paid) : ""],
  ];
  return (
    <>
      <article className={`${SHEET} ${first ? "" : "print-new-page"}`}>
        <div className={FRAME}>
          <div className={`justify-between ${INNER}`}>
            <div className="flex flex-wrap justify-between gap-x-6 gap-y-1">
              <Corner label="Certificate no." value={c.certificateNo} />
              {duplicate && <p className="font-bold uppercase tracking-[0.18em]">Duplicate</p>}
              <Corner label="Member's no. in the register" value={c.memberNo} />
            </div>
            <div className="text-center">
              <p className="font-serif text-2xl font-bold uppercase tracking-wide">{society.name || <Blank wide />}</p>
              {isMaharashtra(society.state) && <p className="mt-1">Registered under the Maharashtra Co-operative Societies Act, 1960</p>}
              <p>
                Registration no. {society.registrationNo || <Blank />} of {registeredOn ? formatDate(registeredOn) : <Blank />}
              </p>
              {society.address && <p>{society.address.replace(/[,\s]*\n\s*/g, ", ")}</p>}
              <h2 className="mt-5 font-serif text-3xl font-bold uppercase tracking-[0.18em] print:mt-[4mm]">Share certificate</h2>
              {!!capital?.shares && !!capital.shareValue && (
                <p className="mt-1 text-sm">
                  Authorised share capital {formatMoney(capital.shares * capital.shareValue)}: {capital.shares.toLocaleString("en-IN")} shares of {formatMoney(capital.shareValue)} each
                </p>
              )}
            </div>
            <div className="text-center">
              <p>This is to certify that</p>
              <p className="my-1 font-serif text-2xl font-bold">{c.name || <Blank wide />}</p>
              <p>
                {flat && (
                  <>
                    of flat <span className="font-semibold">{flat}</span>{" "}
                  </>
                )}
                is the registered holder of these shares of the society, subject to its bye-laws.
              </p>
            </div>
            <dl className="grid grid-cols-1 border-l border-t border-slate-500 text-center sm:grid-cols-4">
              {facts.map(([label, value, words]) => (
                <div key={label} className="border-b border-r border-slate-500 px-2 py-2">
                  <dt className="text-sm text-slate-600">{label}</dt>
                  <dd className="font-semibold">{value || <Blank />}</dd>
                  {words && <dd className="text-sm text-slate-600">{words}</dd>}
                </div>
              ))}
            </dl>
            <p className="text-center">
              Given under the common seal of the society on <span className="font-semibold">{c.issuedOn ? formatDate(c.issuedOn) : <Blank />}</span>
              {duplicate && (
                <>
                  ; this duplicate on <Blank />
                </>
              )}
            </p>
            <div className="grid grid-cols-2 items-end gap-x-6 gap-y-4 text-center text-sm sm:grid-cols-4">
              <div className="mx-auto flex size-28 items-center justify-center rounded-full border border-dashed border-slate-400 text-slate-500">
                Seal of
                <br />
                the society
              </div>
              {["Chairman", "Secretary", "Treasurer or authorised committee member"].map((who) => (
                <div key={who}>
                  <div className="h-14 border-b border-slate-700" />
                  <p className="min-h-[3.3em] pt-1 font-semibold">{who}</p>
                  <p className="border-b border-dotted border-slate-500 text-left text-slate-600">Name</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </article>

      <article className={`${SHEET} print-new-page`}>
        <div className={FRAME}>
          <div className={INNER}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
              <h2 className="font-serif text-2xl font-bold">Record of transfers</h2>
              <Corner label="Certificate no." value={c.certificateNo} />
            </div>
            <p>
              {society.name && <span className="block font-semibold">{society.name}</span>}
              Transfers of the {c.shares ? `${c.shares} ` : ""}shares{numbers ? ` numbered ${numbers}` : ""}. Each one is signed when the committee has admitted the new member.
            </p>
            <div className="overflow-x-auto">
              <table className="table w-full min-w-[56rem] table-fixed print:min-w-0 [&_th]:whitespace-normal">
                <thead>
                  <tr>
                    <th className="w-[11%]">Date of transfer</th>
                    <th className="w-[9%]">Transfer no.</th>
                    <th className="w-[9%]">From member no.</th>
                    <th className="w-[9%]">To member no.</th>
                    <th>Transferred to</th>
                    <th className="w-[14%]">Chairman</th>
                    <th className="w-[14%]">Secretary</th>
                    <th className="w-[14%]">Committee member</th>
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: Math.max(ROWS, c.transfers.length + 3) }, (_, i) => {
                    const t = c.transfers[i];
                    return (
                      <tr key={i} className="h-12 print:h-[12mm]">
                        <td className="whitespace-nowrap">{t?.date ? formatDate(t.date) : ""}</td>
                        <td />
                        <td>{t?.from}</td>
                        <td>{t?.to}</td>
                        <td className="font-semibold">{t?.name}</td>
                        <td />
                        <td />
                        <td />
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </article>
    </>
  );
}
