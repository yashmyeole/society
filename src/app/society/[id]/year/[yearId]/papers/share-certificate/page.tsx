"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { SearchableSelect } from "@/components/SearchableSelect";
import { ShareCertificateView } from "@/components/ShareCertificate";
import { Alert, EmptyState, Field, PageHeader, PageLoader } from "@/components/ui";
import { formatDate } from "@/lib/dateFormat";
import { formatMemberLocation, formatMemberOptionLabel, orderMembersByFlat } from "@/lib/memberDues";
import { isCurrent, sharesOfFlat } from "@/lib/registers";
import { yearAsOf } from "@/lib/reports";
import { missingIn, shareCertificate, shareHolders } from "@/lib/shareCertificate";
import { factNumber, societyRecords } from "@/lib/societyRecords";
import { useYearData } from "@/lib/useYearData";

const ALL = "all";

/** Share certificates of one member or of all, front and back, from the registers. */
export default function ShareCertificatePage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const data = useYearData(societyId, yearId);
  if (!data.ready || !data.year) return <div className="page">{data.error ? <Alert tone="danger">{data.error}</Alert> : <PageLoader />}</div>;
  return <Certificates societyId={societyId} yearId={yearId} data={data} />;
}

function Certificates({ societyId, yearId, data }: { societyId: string; yearId: string; data: ReturnType<typeof useYearData> }) {
  const base = `/society/${societyId}/year/${yearId}`;
  const { societyNow: society, members, chart } = data;
  const [now] = useState(() => Date.now());
  // The page shows a loader first, so reading the address here is safe.
  const [chosen, setChosen] = useState(() => new URLSearchParams(window.location.search).get("member") || "");
  const [duplicate, setDuplicate] = useState(false);

  const on = yearAsOf(data.year?.year, now);
  const holders = shareHolders(members, on);
  const asked = members.find((m) => m.id === chosen);
  // Somebody whose shares are still in the name of the seller is asked for by the flat.
  const holder = asked && holders.find((m) => m.id === sharesOfFlat(asked, members)?.id);
  const certificates = (chosen === ALL ? holders : holder ? [holder] : []).map((m) => shareCertificate(m, members, chart.capital?.shareValue));
  const one = certificates.length === 1 && chosen !== ALL ? certificates[0] : null;
  const registeredOn = factNumber(societyRecords(chart).facts, "registeredOn");

  // ---- what is missing, and what isn't as one expects ---------------------------------

  const registers = <Link href={`${base}/registers`} className="link">Registers</Link>;
  const counts = new Map<string, number>();
  certificates.forEach((c) => missingIn(c).forEach((what) => counts.set(what, (counts.get(what) || 0) + 1)));
  const missing = [...counts].map(([what, n]) => (one || n === certificates.length ? what : `${what} (${n} of ${certificates.length})`));
  const unknown = certificates.filter((c) => !c.name);
  const sold = certificates.filter((c) => !isCurrent(c.holder, on));
  const transferred = certificates.filter((c) => c.name && c.transfers.length && !sold.includes(c));
  const without = members.filter((m) => isCurrent(m, on) && !sharesOfFlat(m, members));

  return (
    <div className="page">
      <div className="no-print">
        <PageHeader
          title="Share certificates"
          description="A member gets it within six months of getting the shares (Model bye-laws, no. 9). It has a front and a back: print on both sides and flip on the short edge."
          back={{ href: `${base}/papers`, label: "Letters & papers" }}
          actions={
            <button type="button" className="btn btn-primary" disabled={!certificates.length} onClick={() => window.print()}>
              <Icon name="printer" /> Print
            </button>
          }
        />
        {holders.length === 0 ? (
          <div className="card">
            <EmptyState icon="file" title="No shares are in the register yet" description={<>Enter each member&apos;s shares under {registers}; the certificates print from there.</>} />
          </div>
        ) : (
          <div className="card mb-4 grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 sm:p-5">
            <Field label="Member">
              <SearchableSelect
                value={chosen === ALL ? ALL : holder?.id || ""}
                onChange={setChosen}
                options={[
                  { value: ALL, label: `All members with shares (${holders.length})` },
                  ...orderMembersByFlat(holders).map((m) => ({ value: m.id, label: `${formatMemberOptionLabel(m)}${m.register?.shareCertificateNo ? ` · certificate ${m.register.shareCertificateNo}` : ""}` })),
                ]}
                placeholder="Choose a member, or all"
                searchPlaceholder="Flat or name"
              />
            </Field>
            {one && (
              <label className="flex items-start gap-2 text-sm text-slate-700 sm:pt-8">
                <input type="checkbox" className="mt-1" checked={duplicate} onChange={(e) => setDuplicate(e.target.checked)} />
                Duplicate, for one that was lost or damaged
              </label>
            )}
          </div>
        )}
        {certificates.length > 0 && (
          <div className="mb-4 space-y-4 empty:hidden">
            {(missing.length > 0 || unknown.length > 0 || !society.registrationNo || !registeredOn) && (
              <Alert tone="info" title="Lines to fill in by hand">
                <ul className="space-y-1">
                  {missing.length > 0 && (
                    <li>
                      The register doesn&apos;t have {missing.join(", ")}. {registers}
                    </li>
                  )}
                  {unknown.map((c) => (
                    <li key={c.holder.id}>
                      Who first had {c.certificateNo ? `certificate ${c.certificateNo}` : "this certificate"}: it was issued on {c.issuedOn && formatDate(c.issuedOn)}, before {c.transfers[0].name} became a member on{" "}
                      {c.transfers[0].date && formatDate(c.transfers[0].date)}. {registers}
                    </li>
                  ))}
                  {!society.registrationNo && (
                    <li>
                      The society&apos;s registration number.{" "}
                      <Link href={`/society/${societyId}`} className="link">
                        Society details
                      </Link>
                    </li>
                  )}
                  {!registeredOn && (
                    <li>
                      The day the society was registered.{" "}
                      <Link href={`${base}/audit?tab=questions`} className="link">
                        Auditor&apos;s questions
                      </Link>
                    </li>
                  )}
                </ul>
              </Alert>
            )}
            {(transferred.length > 0 || sold.length > 0 || (chosen === ALL && without.length > 0)) && (
              <Alert tone="info">
                <ul className="space-y-1">
                  {transferred.length > 0 && (
                    <li>
                      {one
                        ? `This certificate was first issued to ${one.name}, so the front has that name and the back the transfers. For a new one in the name of ${one.holder.name}, enter its date of issue under `
                        : `${transferred.length === 1 ? "1 certificate was" : `${transferred.length} certificates were`} first issued to an earlier owner: the front has that name, and the back the transfers. For a new one in the present name, enter its date of issue under `}
                      {registers}.
                    </li>
                  )}
                  {sold.map((c) => {
                    const buyer = members.find((m) => m.id === c.holder.nextMemberId);
                    return (
                      <li key={c.holder.id}>
                        Flat {formatMemberLocation(c.holder)} was sold{buyer ? ` to ${buyer.name}` : ""}, but the shares are still in the name of {c.holder.name}. Enter them for the new owner under {registers}: the transfer then prints on the back.
                      </li>
                    );
                  })}
                  {chosen === ALL && without.length > 0 && (
                    <li>
                      {without.length === 1 ? `${without[0].name} has` : `${without.length} members have`} no shares in the register, so there is no certificate. {registers}
                    </li>
                  )}
                </ul>
              </Alert>
            )}
          </div>
        )}
      </div>
      <div className="space-y-6 print:space-y-0">
        {certificates.map((c, i) => (
          <ShareCertificateView key={c.holder.id} certificate={c} society={society} registeredOn={registeredOn} capital={chart.capital} duplicate={!!one && duplicate} first={i === 0} />
        ))}
      </div>
    </div>
  );
}
