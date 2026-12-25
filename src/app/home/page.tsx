"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { newKey, saveChanges, under, saveErrorMessage } from "@/lib/audit";
import { removePublicCopies } from "@/lib/publicCopies";
import { Modal } from "@/components/Modal";
import { type SharedSociety, SharedSocieties, useSharedSocieties } from "@/components/SharedSocieties";
import { loadSocietyRecords, loadYearTransactions, readWhere } from "@/lib/access";
import { useAdmin } from "@/lib/useAdmin";
import { MemberFlats, VerifyEmailPrompt, useMemberPortal } from "@/components/MemberPortal";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { AppShell } from "@/components/AppShell";
import { Icon } from "@/components/Icon";
import { Alert, EmptyState, Field, PageHeader, PageLoader } from "@/components/ui";

interface Society {
  id: string;
  name: string;
  address: string;
  contactNumber: string;
  ownerName: string;
  createdAt: number;
  invites?: Record<string, unknown>;
}

interface SocietyRecord {
  name: string;
  address: string;
  contactNumber: string;
  ownerName: string;
  userId: string;
  createdAt?: number;
  invites?: Record<string, unknown>;
}

/** Where someone who helps run one society starts: its newest financial year. */
async function societyStart(society: SharedSociety): Promise<string> {
  try {
    const years = await loadSocietyRecords<{ year?: string }>("financialYears", society.id, society.ownerId);
    years.sort((a, b) => (b.year || "").localeCompare(a.year || ""));
    return years[0] ? `/society/${society.id}/year/${years[0].id}` : `/society/${society.id}`;
  } catch {
    return `/society/${society.id}`;
  }
}

export default function HomePage() {
  const [societies, setSocieties] = useState<Society[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  const [editingSocietyId, setEditingSocietyId] = useState<string | null>(null);
  const [deletingSocietyId, setDeletingSocietyId] = useState<string | null>(
    null,
  );
  const [formData, setFormData] = useState({
    name: "",
    address: "",
    contactNumber: "",
    ownerName: "",
  });
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  /** The years of the society to delete; null while they are being read. */
  const [yearsToDelete, setYearsToDelete] = useState<{ societyId: string; locked: string[]; withEntries: string[]; empty: string[] } | null>(null);
  const [typedName, setTypedName] = useState("");
  const { user } = useAuth();
  const portal = useMemberPortal();
  const flats = portal.status === "ready" ? portal.flats : [];
  const router = useRouter();
  const admin = useAdmin();
  const shared = useSharedSocieties();

  useEffect(() => {
    fetchSocieties();
  }, [user]);

  const fetchSocieties = async () => {
    if (!user) return;

    try {
      setLoading(true);
      // Through readWhere: it still works where the published database
      // rules don't have the userId index.
      const allSocieties = await readWhere("societies", "userId", user.uid);

      if (Object.keys(allSocieties).length) {
        const userSocieties: Society[] = [];

        Object.entries(allSocieties).forEach(([key, value]) => {
          const societyValue = value as SocietyRecord;
          userSocieties.push({
            id: key,
            name: societyValue.name,
            address: societyValue.address,
            contactNumber: societyValue.contactNumber,
            ownerName: societyValue.ownerName,
            createdAt: societyValue.createdAt || Date.now(),
            invites: societyValue.invites,
          });
        });

        setSocieties(userSocieties);
      } else {
        setSocieties([]);
      }
    } catch (error) {
      console.error("Error fetching societies:", error);
      setSocieties([]);
    } finally {
      setLoading(false);
    }
  };

  const handleAddSociety = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;

    setSubmitting(true);
    setSubmitError("");
    try {
      const id = newKey("societies");
      const record = { ...formData, userId: user.uid, createdAt: Date.now() };
      await saveChanges(
        { [`societies/${id}`]: record },
        {
          societyId: id,
          action: "create",
          entity: "society",
          entityId: id,
          summary: `Created society ${formData.name}`,
          after: record,
        },
      );

      setFormData({
        name: "",
        address: "",
        contactNumber: "",
        ownerName: "",
      });
      setIsModalOpen(false);
      fetchSocieties();
    } catch (error) {
      const errorMessage =
        (error as Error).message ||
        "Failed to create society. Please try again.";
      console.error("Error adding society:", error);
      setSubmitError(errorMessage);
    } finally {
      setSubmitting(false);
    }
  };

  const handleEditSociety = (society: Society) => {
    setEditingSocietyId(society.id);
    setFormData({
      name: society.name,
      address: society.address,
      contactNumber: society.contactNumber,
      ownerName: society.ownerName,
    });
    setIsEditModalOpen(true);
  };

  const handleUpdateSociety = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !editingSocietyId) return;

    setSubmitting(true);
    setSubmitError("");

    try {
      const values = {
        name: formData.name,
        address: formData.address,
        contactNumber: formData.contactNumber,
        ownerName: formData.ownerName,
      };
      const previous = societies.find((x) => x.id === editingSocietyId);
      await saveChanges(under(`societies/${editingSocietyId}`, values), {
        societyId: editingSocietyId,
        action: "update",
        entity: "society",
        entityId: editingSocietyId,
        summary: `Changed society ${values.name}`,
        before: previous
          ? {
              name: previous.name,
              address: previous.address,
              contactNumber: previous.contactNumber,
              ownerName: previous.ownerName,
            }
          : null,
        after: values,
      });

      setIsEditModalOpen(false);
      setEditingSocietyId(null);
      setFormData({
        name: "",
        address: "",
        contactNumber: "",
        ownerName: "",
      });
      fetchSocieties();
    } catch (error) {
      console.error("Error updating society:", error);
      setSubmitError(saveErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteSociety = async (societyId: string) => {
    if (!user) return;
    setSubmitError("");
    setTypedName("");
    setYearsToDelete(null);
    setDeletingSocietyId(societyId);
    setIsDeleteConfirmOpen(true);
    try {
      const years = await loadSocietyRecords<{ year?: string; lock?: unknown }>("financialYears", societyId, user.uid);
      const entries = await loadYearTransactions<{ yearId?: string }>(years.map((y) => y.id), user.uid);
      const label = (y: { year?: string }) => y.year || "a year without a name";
      const open = years.filter((y) => !y.lock);
      setYearsToDelete({
        societyId,
        locked: years.filter((y) => y.lock).map(label).sort(),
        withEntries: open.filter((y) => entries.some((t) => t.yearId === y.id)).map(label).sort(),
        empty: open.filter((y) => !entries.some((t) => t.yearId === y.id)).map(label).sort(),
      });
    } catch (error) {
      console.error("Error reading the society to delete:", error);
      setSubmitError("Couldn't read what is in this society, so it can't be deleted now. Please try again.");
    }
  };

  const confirmDeleteSociety = async () => {
    if (!user || !deletingSocietyId || !toDelete || hasBooks) return;
    if (!sameName(typedName, deletingSociety?.name || "")) {
      setSubmitError("Type the name of the society in the box to delete it.");
      return;
    }

    setSubmitting(true);
    setSubmitError("");

    try {
      const deleting = societies.find((x) => x.id === deletingSocietyId);
      const updates: Record<string, null> = { [`societies/${deletingSocietyId}`]: null };
      // People it was shared with no longer see it.
      Object.keys(deleting?.invites || {}).forEach((key) => {
        updates[`userInvites/${key}/${deletingSocietyId}`] = null;
      });
      // Members' statement links and member-portal copies stop working.
      Object.assign(updates, await removePublicCopies({ kind: "society", societyId: deletingSocietyId }));
      await saveChanges(
        updates,
        {
          societyId: deletingSocietyId,
          action: "delete",
          entity: "society",
          entityId: deletingSocietyId,
          summary: `Deleted society ${deleting?.name || ""}`.trim(),
          before: deleting ? { ...deleting, invites: null } : null,
        },
      );

      setIsDeleteConfirmOpen(false);
      setDeletingSocietyId(null);
      fetchSocieties();
    } catch (error) {
      console.error("Error deleting society:", error);
      setSubmitError(saveErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };


  const emptyForm = { name: "", address: "", contactNumber: "", ownerName: "" };

  const closeCreate = () => {
    setIsModalOpen(false);
    setSubmitError("");
  };

  const closeEdit = () => {
    setIsEditModalOpen(false);
    setEditingSocietyId(null);
    setSubmitError("");
    setFormData(emptyForm);
  };

  const closeDelete = () => {
    setIsDeleteConfirmOpen(false);
    setDeletingSocietyId(null);
    setYearsToDelete(null);
    setTypedName("");
    setSubmitError("");
  };

  const deletingSociety = societies.find((s) => s.id === deletingSocietyId);
  const toDelete = yearsToDelete && yearsToDelete.societyId === deletingSocietyId ? yearsToDelete : null;
  const hasBooks = !!toDelete && toDelete.locked.length + toDelete.withEntries.length > 0;
  const sameName = (a: string, b: string) => a.trim().replace(/\s+/g, " ").toLowerCase() === b.trim().replace(/\s+/g, " ").toLowerCase();

  const renderSocietyFields = () => (
    <>
      <Field label="Society name" htmlFor="society-name" required>
        <input
          id="society-name"
          type="text"
          required
          value={formData.name}
          onChange={(e) => setFormData({ ...formData, name: e.target.value })}
          className="input"
          placeholder="e.g. Shanti Co-operative Housing Society"
          disabled={submitting}
        />
      </Field>
      <Field label="Address" htmlFor="society-address" required>
        <input
          id="society-address"
          type="text"
          required
          value={formData.address}
          onChange={(e) => setFormData({ ...formData, address: e.target.value })}
          className="input"
          placeholder="e.g. Plot 12, Sector 5, Pune"
          disabled={submitting}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Secretary / contact person"
          htmlFor="society-owner"
          required
        >
          <input
            id="society-owner"
            type="text"
            required
            value={formData.ownerName}
            onChange={(e) =>
              setFormData({ ...formData, ownerName: e.target.value })
            }
            className="input"
            placeholder="Full name"
            disabled={submitting}
          />
        </Field>
        <Field label="Contact number" htmlFor="society-contact" required>
          <input
            id="society-contact"
            type="tel"
            required
            value={formData.contactNumber}
            onChange={(e) =>
              setFormData({ ...formData, contactNumber: e.target.value })
            }
            className="input"
            placeholder="e.g. 98765 43210"
            disabled={submitting}
          />
        </Field>
      </div>
    </>
  );

  const pageLoading =
    loading || admin.status === "loading" || shared.status === "loading" || portal.status === "loading";
  // Only the admin adds societies; whoever owns one keeps its list here.
  const keepsBooks = admin.isAdmin || societies.length > 0;
  // Everyone else goes straight in: to the one society they help run, or
  // to their own flat's account.
  const startAt: "society" | "flat" | null =
    pageLoading || keepsBooks
      ? null
      : shared.list.length === 1
        ? "society"
        : shared.list.length === 0 && flats.length === 1
          ? "flat"
          : null;
  const memberOnly = !pageLoading && !keepsBooks && shared.list.length === 0 && flats.length > 0;
  const noAccess = !pageLoading && !keepsBooks && shared.list.length === 0 && flats.length === 0;

  const flatHref = startAt === "flat" && flats[0] ? `/my/${flats[0].societyId}/${flats[0].memberId}` : "";
  const startSociety = startAt === "society" ? shared.list[0] : undefined;
  useEffect(() => {
    if (flatHref) {
      router.replace(flatHref);
      return;
    }
    if (!startSociety) return;
    let cancelled = false;
    societyStart(startSociety).then((href) => {
      if (!cancelled) router.replace(href);
    });
    return () => {
      cancelled = true;
    };
  }, [flatHref, startSociety, router]);

  return (
    <ProtectedRoute>
      <AppShell crumbs={[{ label: keepsBooks ? "Your societies" : "Home" }]}>
        <div className="page">
          {!keepsBooks && !memberOnly ? (
            <PageHeader
              title="Home"
              description={
                noAccess
                  ? "Nothing is shared with this account yet."
                  : "Open the society you help run, or your flat's account."
              }
            />
          ) : memberOnly ? (
            <PageHeader
              title={flats.length === 1 ? "Your flat" : "Your flats"}
              description="Your maintenance account as your society published it: bills, payments and what is due."
            />
          ) : (
          <PageHeader
            title="Your societies"
            description="Open a society to see its financial years, members and accounts."
            actions={
              admin.isAdmin &&
              societies.length > 0 && (
                <button
                  onClick={() => {
                    setFormData(emptyForm);
                    setIsModalOpen(true);
                  }}
                  className="btn btn-primary"
                >
                  <Icon name="plus" /> Add society
                </button>
              )
            }
          />
          )}

          {!pageLoading && societies.length === 0 && !admin.isAdmin && <VerifyEmailPrompt prominent />}
          {noAccess && portal.status === "ready" && (
            <div className="mb-6">
              <Alert tone="info" title="Waiting for your society">
                This account opens only what your society&apos;s admin shared with your e-mail. Office bearers and committee
                members get the society&apos;s books; members see their own flat once the society publishes its account.
                Make sure you signed in with the e-mail your invitation went to.
              </Alert>
            </div>
          )}

          {pageLoading || startAt ? (
            <PageLoader />
          ) : memberOnly ? (
            <MemberFlats flats={flats} heading={false} />
          ) : !keepsBooks ? null : societies.length === 0 ? (
            <div className="card">
              <EmptyState
                icon="building"
                title="Add your first society"
                description="Start with the society's name and address. You can then add financial years, members and entries."
                action={
                  <button
                    onClick={() => {
                      setFormData(emptyForm);
                      setIsModalOpen(true);
                    }}
                    className="btn btn-primary"
                  >
                    <Icon name="plus" /> Add society
                  </button>
                }
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {societies.map((society) => (
                <div
                  key={society.id}
                  className="card card-link flex flex-col overflow-hidden"
                >
                  <Link
                    href={`/society/${society.id}`}
                    className="flex flex-1 items-start gap-3 p-5"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                      <Icon name="building" className="h-5 w-5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-base font-semibold text-slate-900">
                        {society.name}
                      </span>
                      {society.address && (
                        <span className="mt-0.5 block text-sm text-slate-500">
                          {society.address}
                        </span>
                      )}
                      {(society.ownerName || society.contactNumber) && (
                        <span className="mt-2 block text-xs text-slate-500">
                          {[society.ownerName, society.contactNumber]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      )}
                    </span>
                    <Icon
                      name="chevronRight"
                      className="mt-2 h-5 w-5 text-slate-400"
                    />
                  </Link>
                  <div className="flex items-center justify-end gap-1 border-t border-slate-100 px-3 py-2">
                    <button
                      onClick={() => handleEditSociety(society)}
                      className="btn btn-ghost btn-sm"
                    >
                      <Icon name="edit" /> Edit
                    </button>
                    <button
                      onClick={() => handleDeleteSociety(society.id)}
                      className="btn btn-danger-ghost btn-sm"
                    >
                      <Icon name="trash" /> Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {!pageLoading && !startAt && !memberOnly && <MemberFlats flats={flats} />}
          {!pageLoading && !startAt && (
            <SharedSocieties list={shared.list} heading={keepsBooks ? "Shared with you" : "Your societies"} />
          )}
          {/* The super admin owns their societies by account: no e-mail check needed. */}
          {!pageLoading && societies.length > 0 && !admin.isAdmin && <VerifyEmailPrompt />}
          {!pageLoading && societies.length > 0 && !admin.isAdmin && (
            <p className="mt-8 text-xs text-slate-500">Only the super admin adds societies.</p>
          )}
        </div>

        {/* Add society */}
        <Modal
          isOpen={isModalOpen}
          onClose={closeCreate}
          title="Add society"
          description="You can change these details later."
        >
          <form onSubmit={handleAddSociety} className="space-y-4">
            {submitError && <Alert tone="danger">{submitError}</Alert>}
            {renderSocietyFields()}
            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={closeCreate}
                disabled={submitting}
                className="btn btn-secondary"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="btn btn-primary"
              >
                {submitting ? "Saving…" : "Add society"}
              </button>
            </div>
          </form>
        </Modal>

        {/* Edit society */}
        <Modal isOpen={isEditModalOpen} onClose={closeEdit} title="Edit society">
          <form onSubmit={handleUpdateSociety} className="space-y-4">
            {submitError && <Alert tone="danger">{submitError}</Alert>}
            {renderSocietyFields()}
            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={closeEdit}
                disabled={submitting}
                className="btn btn-secondary"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="btn btn-primary"
              >
                {submitting ? "Saving…" : "Save changes"}
              </button>
            </div>
          </form>
        </Modal>

        {/* Delete society */}
        <Modal
          isOpen={isDeleteConfirmOpen}
          onClose={closeDelete}
          title={hasBooks ? "This society can't be deleted" : "Delete society?"}
          unsaved={typedName !== ""}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              confirmDeleteSociety();
            }}
            className="space-y-4"
          >
            {!toDelete ? (
              !submitError && <PageLoader label="Looking at what is in it…" />
            ) : hasBooks ? (
              <div className="space-y-2 text-sm text-slate-700">
                <p>
                  <span className="font-semibold">{deletingSociety?.name || "This society"}</span> has its books here.
                </p>
                <ul className="list-disc space-y-1 pl-5">
                  {toDelete.locked.length > 0 && <li>Audited and locked: FY {toDelete.locked.join(", FY ")}</li>}
                  {toDelete.withEntries.length > 0 && <li>With entries: FY {toDelete.withEntries.join(", FY ")}</li>}
                </ul>
                <p>If it really has to go, open the society and delete these years first. A locked year has to be unlocked before.</p>
              </div>
            ) : (
              <>
                <p className="text-sm text-slate-700">
                  This erases <span className="font-semibold">{deletingSociety?.name || "this society"}</span>: its members,
                  funds, bank accounts, deposits and vendors
                  {toDelete.empty.length ? `, and FY ${toDelete.empty.join(", FY ")} (no entries)` : ""}. They can&apos;t be
                  brought back.
                </p>
                <Field label={`To delete it, type its name: ${deletingSociety?.name || ""}`} htmlFor="delete-society" required>
                  <input
                    id="delete-society"
                    className="input"
                    autoComplete="off"
                    value={typedName}
                    onChange={(e) => setTypedName(e.target.value)}
                  />
                </Field>
              </>
            )}
            {submitError && <Alert tone="danger">{submitError}</Alert>}
            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <button type="button" onClick={closeDelete} disabled={submitting} className="btn btn-secondary">
                {hasBooks ? "Close" : "Cancel"}
              </button>
              {!hasBooks && (
                <button type="submit" disabled={submitting || !toDelete} className="btn btn-danger">
                  {submitting ? "Deleting…" : "Delete society"}
                </button>
              )}
            </div>
          </form>
        </Modal>
      </AppShell>
    </ProtectedRoute>
  );
}
