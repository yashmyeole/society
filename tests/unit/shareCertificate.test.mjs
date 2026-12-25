// Share certificates (shareCertificate.ts): whose name is on the front, the
// transfers on the back, who has a certificate at all, and what is missing.
// All made up.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { missingIn, shareCertificate, shareHolders } from "../../src/lib/shareCertificate.ts";

const at = (d, m, y) => new Date(y, m - 1, d).getTime();
const NOW = at(25, 12, 2026);
const ISSUED = at(1, 6, 1995);
const shares = { shareCertificateNo: "3", shareFrom: 21, shareTo: 30, shares: 10, shareValue: 500, shareIssuedOn: ISSUED };
const asha = { id: "a", name: "Asha Demo", wing: "A", flatNumber: "103", register: { memberNo: 3, admissionDate: at(1, 4, 1995), ...shares } };
/** Asha sold to Bharat, who sold to Charu. */
const chain = (more = {}) => [
  { ...asha, exitDate: at(10, 5, 2019), nextMemberId: "b" },
  { id: "b", name: "Bharat Demo", joinDate: at(10, 5, 2019), exitDate: at(15, 8, 2026), previousMemberId: "a", nextMemberId: "c", register: { memberNo: 15, ...shares }, ...more.b },
  { id: "c", name: "Charu Demo", joinDate: at(15, 8, 2026), previousMemberId: "b", register: { memberNo: 16, ...shares }, ...more.c },
];
const of = (members, id) => shareCertificate(members.find((m) => m.id === id), members);

describe("the front of a share certificate", () => {
  it("has the member, the shares, their value and numbers, and the day of issue", () => {
    const c = of([asha], "a");
    assert.deepEqual(
      { ...c, holder: c.holder.id },
      { certificateNo: "3", name: "Asha Demo", memberNo: 3, holder: "a", shares: 10, face: 50, from: 21, to: 30, paid: 500, issuedOn: ISSUED, transfers: [] },
    );
    assert.deepEqual(missingIn(c), []);
  });
  it("takes the value of a share from the bye-laws when the amount paid isn't entered", () => {
    const some = { ...asha, register: { shares: 10 } };
    assert.equal(shareCertificate(some, [some], 50).face, 50);
    assert.equal(shareCertificate(some, [some]).face, null);
    assert.deepEqual(missingIn(shareCertificate(some, [some])), ["the certificate number", "the member's number", "the numbers of the shares", "the amount paid", "the date of issue"]);
  });
});

describe("a flat that was sold", () => {
  it("keeps the first holder on the front, and has every later one on the back", () => {
    const c = of(chain(), "c");
    assert.equal(c.name, "Asha Demo");
    assert.equal(c.memberNo, 3);
    assert.deepEqual(c.transfers, [
      { date: at(10, 5, 2019), from: 3, to: 15, name: "Bharat Demo" },
      { date: at(15, 8, 2026), from: 15, to: 16, name: "Charu Demo" },
    ]);
  });
  it("has the day on which the new member was admitted, when that is in the register", () => {
    const members = chain({ c: { register: { memberNo: 16, admissionDate: at(1, 9, 2026), ...shares } } });
    assert.equal(of(members, "c").transfers[1].date, at(1, 9, 2026));
  });
  it("goes from one holder of the shares to the next, as the share register has them", () => {
    // They were never entered for Bharat: from Asha straight to Charu.
    const c = of(chain({ b: { register: { memberNo: 15 } } }), "c");
    assert.deepEqual(c.transfers, [{ date: at(15, 8, 2026), from: 3, to: 16, name: "Charu Demo" }]);
  });
  it("starts again with a certificate that was issued after the sale, or has another number", () => {
    const anew = of(chain({ c: { register: { memberNo: 16, ...shares, shareIssuedOn: at(1, 9, 2026) } } }), "c");
    assert.deepEqual([anew.name, anew.transfers.length], ["Charu Demo", 0]);
    const other = of(chain({ c: { register: { memberNo: 16, ...shares, shareCertificateNo: "31" } } }), "c");
    assert.equal(other.transfers.some((t) => t.name === "Bharat Demo"), false);
  });
  it("leaves the first name open when the certificate is older than every owner in the books", () => {
    const late = [{ ...asha, register: { ...asha.register, admissionDate: at(1, 2, 2001) } }];
    const c = of(late, "a");
    assert.deepEqual([c.name, c.memberNo], ["", null]);
    assert.deepEqual(c.transfers, [{ date: at(1, 2, 2001), from: null, to: 3, name: "Asha Demo" }]);
  });
  it("doesn't go round in circles when the books do", () => {
    const [a, b] = [
      { ...asha, previousMemberId: "b" },
      { ...asha, id: "b", name: "Bharat Demo", previousMemberId: "a" },
    ];
    assert.deepEqual(of([a, b], "a").transfers.map((t) => t.name), ["Asha Demo"]);
  });
});

describe("who has a certificate", () => {
  const names = (members, on = NOW) => shareHolders(members, on).map((m) => m.name);
  it("is the owner of the day", () => {
    assert.deepEqual(names(chain()), ["Charu Demo"]);
    assert.deepEqual(names(chain(), at(1, 1, 2020)), ["Bharat Demo"]);
  });
  it("is the seller as long as the shares aren't passed on", () => {
    assert.deepEqual(names(chain({ c: { register: { memberNo: 16 } } })), ["Bharat Demo"]);
  });
  it("is nobody without shares, and the certificates are in the order of their numbers", () => {
    const with_ = (id, no) => ({ ...asha, id, name: id, register: { shares: 10, shareCertificateNo: no } });
    assert.deepEqual(names([with_("x", "10"), with_("w", ""), with_("y", "9"), { id: "n", name: "n", register: null }]), ["y", "x", "w"]);
  });
});
