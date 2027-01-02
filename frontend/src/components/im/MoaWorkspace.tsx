import { useSimpleLook } from "./look";
import { expiryText, neverExpires } from "@/lib/agreement";
import { FilePreview } from "./FilePreview";
import { AddAgreementButton } from "./AddAgreement";
import { ArchiveTabs } from "./TermBar";
import { Select } from "./Select";
import { useEffect, useState } from "react";
import { listApi, api, mutate, upload } from "@/lib/api";
import type { PlacementReference } from "@/lib/placement";
import { useSessionUser } from "./SessionGuard";
import { Plus, Upload } from "lucide-react";
import { ConfirmButton } from "./actions";
import { toast } from "sonner";
import {
  Button,
  Card,
  CardTitle,
  FormField,
  FormGrid,
  FormModal,
  FormSection,
  FilterTabs,
  ListPager,
  Notice,
  ListToolbar,
  PageHeader,
  Pill,
  Row,
  Table,
  ViewModal,
  statusTone,
} from "./ui";
import { inputClass, toFormError, type FormError } from "./formUtils";

type Moa = {
  id: number;
  host_establishment_id: number;
  host_establishment: { name: string };
  reference_number: string;
  status: string;
  /** Spec §5 status computed on the server from the dates: pending, active, expiring, expired, terminated. */
  lifecycle_status?: string;
  effective_on: string | null;
  expires_on: string | null;
  programs: { id: number; code: string }[];
  notes: string | null;
  document: { original_name: string; mime_type?: string | null } | null;
  document_versions_count?: number;
  /** The Dean's approval of this agreement, when there is one: opens the approval slip. */
  dean_approval_id?: number | null;
  archived_at?: string | null;
};
const PDF_ONLY = "The agreement must be a PDF file.";
const isPdf = (file: File) => file.type === "application/pdf" || /\.pdf$/i.test(file.name);
type Version = {
  id: number;
  original_name: string;
  replaced_at: string;
  replaced_by: string | null;
};
const when = (value: string) =>
  new Date(value.replace(" ", "T")).toLocaleString("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
export function MoaWorkspace() {
  const [data, setData] = useState<{
    data: Moa[];
    last_page: number;
    total?: number;
    counts?: Record<string, number>;
  } | null>(null);
  const [reference, setReference] = useState<PlacementReference | null>(null);
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState("");
  const [editing, setEditing] = useState<Moa | null | undefined>(undefined);
  const user = useSessionUser();
  const isAdmin = user.role === "admin";
  const [search, setSearch] = useState("");
  // The dashboard opens the page on the agreements that need work.
  const [filter, setFilter] = useState(() => {
    const show = new URLSearchParams(window.location.search).get("show") ?? "";
    return ["no_document", "expiring"].includes(show) ? show : "";
  });
  const simple = useSimpleLook();
  const [selected, setSelected] = useState<number | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const dateState = (item: Moa) => {
    if (item.lifecycle_status) return item.lifecycle_status;
    const expiry = item.expires_on?.slice(0, 10);
    if (expiry && expiry < today) return "expired";
    if (item.status !== "active") return item.status;
    if (!item.effective_on || item.effective_on.slice(0, 10) > today || !expiry) return "other";
    return (Date.parse(`${expiry}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000 <= 60
      ? "expiring"
      : "active";
  };
  // Tabs and search are applied by the server to every agreement, not only this page.
  const visible = data?.data;
  const [term, setTerm] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => {
      setTerm(search.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    let active = true;
    // Keep what is on screen until the new results arrive, so nothing jumps.
    setMessage("");
    const params = new URLSearchParams({ page: String(page) });
    if (showArchived) params.set("archived", "1");
    if (filter) params.set("status", filter);
    if (term) params.set("search", term);
    Promise.all([
      listApi<{
        data: Moa[];
        last_page: number;
        total?: number;
        counts?: Record<string, number>;
      }>(`/moas?${params}`),
      api<PlacementReference>("/placement-reference"),
    ])
      .then(([records, refs]) => {
        if (active) {
          setData(records);
          setReference(refs);
        }
      })
      .catch((cause: Error) => {
        if (active) setMessage(cause.message);
      });
    return () => {
      active = false;
    };
  }, [page, revision, showArchived, filter, term]);
  const archiveTabs = (
    <ArchiveTabs
      label="Agreements"
      value={showArchived ? "archive" : "current"}
      onChange={(next) => {
        setSelected(null);
        setPage(1);
        setShowArchived(next === "archive");
      }}
    />
  );
  const noFile = data?.counts?.["no_document"] ?? 0;
  return (
    <>
      <PageHeader
        title={simple ? "Agreements" : "Memorandum of Agreement"}
        subtitle={
          user.role === "supervisor"
            ? "Your company's agreement with UM Tagum College. The practicum coordinator records it; you can view and download it."
            : simple
              ? "Signed Memorandum of Agreement with each company."
              : "Signed agreements with your companies. Recording one here does not sign it."
        }
        action={
          <>
            {!simple && archiveTabs}
            {user.role === "supervisor" ? null : reference ? (
              <AddAgreementButton
                reference={reference}
                onAdded={() => setRevision((value) => value + 1)}
              />
            ) : (
              <Button
                variant={simple ? "primary" : "outline"}
                disabled={!reference}
                onClick={() => setEditing(null)}
              >
                <Plus size={16} aria-hidden="true" />
                {simple ? "Add agreement" : "Add Memorandum of Agreement"}
              </Button>
            )}
          </>
        }
      />
      {message && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          {message}
        </p>
      )}
      {simple && !showArchived && !filter && !term && noFile > 0 && (
        <Notice
          tone="problem"
          action={
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setFilter("no_document");
                setPage(1);
              }}
            >
              Show them
            </Button>
          }
        >
          <strong>
            {noFile === 1 ? "1 agreement has no file." : `${noFile} agreements have no file.`}
          </strong>
        </Notice>
      )}
      <ListToolbar
        tabs={
          <FilterTabs
            label="Agreement status"
            value={filter}
            onChange={(value) => {
              setFilter(value);
              setPage(1);
              setSelected(null);
            }}
            options={[
              ["", "All", data?.counts?.["all"]],
              ["active", "Active", data?.counts?.["active"] ?? 0],
              ["expiring", "Expiring soon", data?.counts?.["expiring"] ?? 0],
              ["expired", "History (expired)", data?.counts?.["expired"] ?? 0],
              ["pending", "Pending", data?.counts?.["pending"] ?? 0],
              [
                "no_document",
                simple ? "No file" : "No document",
                data?.counts?.["no_document"] ?? 0,
              ],
            ]}
          />
        }
        search={{
          value: search,
          onChange: setSearch,
          placeholder: simple ? "Search by company or reference" : "Find a reference or company",
        }}
        filtered={showArchived ? "Archive" : undefined}
      >
        {simple && archiveTabs}
      </ListToolbar>
      {!data && !message && (
        <p role="status" className="py-10 text-center text-sm text-muted-foreground">
          Loading agreements…
        </p>
      )}
      {data && (
        <Card>
          {!visible?.length ? (
            <p className="text-sm text-muted-foreground">
              {term || filter
                ? "No agreements match."
                : "No agreements are available in your scope."}{" "}
              {(term || filter) && (
                <button
                  type="button"
                  className="font-semibold text-brand hover:underline"
                  onClick={() => {
                    setSearch("");
                    setFilter("");
                  }}
                >
                  Show all agreements
                </button>
              )}
            </p>
          ) : simple ? (
            <Table head={["Company", "Valid until", "File", ""]}>
              {visible.map((item) => {
                const state = dateState(item);
                return (
                  <Row key={item.id}>
                    <td>
                      <div>
                        <span className="font-semibold">{item.host_establishment.name}</span>{" "}
                        {item.archived_at && <Pill tone="muted">Archived</Pill>}
                        <span className="block text-xs text-muted-foreground">
                          {item.reference_number}
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className="inline-flex flex-wrap items-center gap-2">
                        {neverExpires(item.expires_on)
                          ? "No expiration"
                          : expiryText(item.expires_on, "Not recorded")}
                        {/* Said only when it is not simply valid. */}
                        {state !== "active" && <Pill tone={statusTone(state)}>{state}</Pill>}
                      </span>
                    </td>
                    <td>
                      <Pill
                        tone={
                          item.document
                            ? "success"
                            : neverExpires(item.expires_on)
                              ? "muted"
                              : "danger"
                        }
                      >
                        {item.document
                          ? "Uploaded"
                          : neverExpires(item.expires_on)
                            ? "Not needed"
                            : "Missing"}
                      </Pill>
                    </td>
                    <td className="text-right">
                      <Button size="sm" variant="outline" onClick={() => setSelected(item.id)}>
                        View <span className="sr-only">{item.reference_number}</span>
                      </Button>
                    </td>
                  </Row>
                );
              })}
            </Table>
          ) : (
            <Table head={["Reference", "Company", "Effective / expiry", "Status", "Document", ""]}>
              {visible.map((item) => (
                <Row key={item.id}>
                  <td className="font-semibold">{item.reference_number}</td>
                  <td>{item.host_establishment.name}</td>
                  <td className="whitespace-nowrap">
                    {item.effective_on?.slice(0, 10) ?? "Not recorded"}
                    <span className="block text-xs text-muted-foreground">
                      {neverExpires(item.expires_on)
                        ? "No expiration"
                        : `until ${expiryText(item.expires_on, "not recorded")}`}
                    </span>
                  </td>
                  <td>
                    <Pill tone={statusTone(dateState(item))}>{dateState(item)}</Pill>
                    {item.archived_at && (
                      <span className="ml-1">
                        <Pill tone="muted">Archived</Pill>
                      </span>
                    )}
                  </td>
                  <td>
                    {item.document
                      ? "Uploaded"
                      : neverExpires(item.expires_on)
                        ? "Not needed"
                        : "Missing"}
                  </td>
                  <td className="text-right">
                    <Button size="sm" variant="outline" onClick={() => setSelected(item.id)}>
                      View <span className="sr-only">{item.reference_number}</span>
                    </Button>
                  </td>
                </Row>
              ))}
            </Table>
          )}
        </Card>
      )}
      {data && (
        <ListPager
          page={page}
          lastPage={data.last_page}
          total={data.total ?? data.data.length}
          perPage={30}
          noun="agreements"
          onPage={(next) => {
            setSelected(null);
            setEditing(undefined);
            setPage(next);
          }}
        />
      )}
      {editing !== undefined && reference && (
        <MoaEditor
          key={editing?.id ?? "new"}
          record={editing}
          reference={reference}
          onClose={() => setEditing(undefined)}
          done={() => {
            setEditing(undefined);
            setRevision((value) => value + 1);
          }}
        />
      )}
      {(() => {
        const item = data?.data.find((entry) => entry.id === selected);
        return (
          <ViewModal
            open={!!item}
            onClose={() => setSelected(null)}
            size="lg"
            title={item ? `${item.reference_number} · ${item.host_establishment.name}` : ""}
          >
            {item && (
              <div>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <CardTitle>
                    {item.reference_number} · {item.host_establishment.name}
                  </CardTitle>
                  <div className="flex gap-2">
                    {item.archived_at && <Pill tone="muted">Archived</Pill>}
                    <Pill tone={statusTone(dateState(item))}>{dateState(item)}</Pill>
                  </div>
                </div>
                <div className="my-5 grid gap-4 sm:grid-cols-2">
                  <div>
                    <p className="text-xs text-muted-foreground">Effective date</p>
                    <p>{item.effective_on?.slice(0, 10) ?? "Not recorded"}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Expiry date</p>
                    <p>{expiryText(item.expires_on)}</p>
                  </div>
                </div>
                {item.expires_on &&
                  item.expires_on.slice(0, 10) <
                    new Intl.DateTimeFormat("en-CA", {
                      timeZone: "Asia/Manila",
                      year: "numeric",
                      month: "2-digit",
                      day: "2-digit",
                    }).format(new Date()) && (
                    <p className="my-3 rounded border border-warn p-3 text-sm">
                      This agreement is past its expiry date and is not eligible for new placements.
                    </p>
                  )}
                {!item.document && (
                  <p className="my-3 text-sm text-muted-foreground">
                    {neverExpires(item.expires_on)
                      ? "No document is needed: this training is in the university itself."
                      : "No executed document has been uploaded."}
                  </p>
                )}
                <p>
                  Coverage:{" "}
                  {item.programs.map((program) => program.code).join(", ") ||
                    "No programs recorded"}
                </p>
                <p>{item.notes}</p>
                {item.dean_approval_id && (
                  <p className="my-2 text-sm">
                    Approved by the Dean.{" "}
                    <a
                      className="font-medium text-primary underline"
                      href={`/api/v1/dean-approvals/${item.dean_approval_id}/slip`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open the approval slip (PDF)
                    </a>
                  </p>
                )}
                {item.document && (
                  // The stored agreement, shown whole (fit to the width of the window); Download is in its header.
                  <div className="my-3">
                    <FilePreview
                      path={`/moas/${item.id}/document`}
                      fileName={item.document.original_name}
                      mimeType={item.document.mime_type}
                    />
                  </div>
                )}
                {(user.role === "admin" ||
                  (user.role === "coordinator" &&
                    item.programs.every((program) =>
                      reference?.programs.some((own) => own.id === program.id),
                    ))) && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {!item.archived_at && (
                      <Button variant="outline" onClick={() => setEditing(item)}>
                        Edit agreement
                      </Button>
                    )}
                    {!item.archived_at && item.status !== "active" && (
                      <AgreementUpload
                        record={item}
                        done={() => setRevision((value) => value + 1)}
                      />
                    )}
                    {!item.archived_at && (
                      <ConfirmButton
                        tone="danger"
                        title={`Archive MOA ${item.reference_number}?`}
                        description={`The agreement with ${item.host_establishment.name} is hidden from lists and no longer covers new placements. Its history is kept, and you can restore it later. Agreements still used by pending, approved or active placements cannot be archived.`}
                        confirmLabel="Archive"
                        success="Agreement archived"
                        onConfirm={() => mutate(`/moas/${item.id}/archive`, {})}
                        onDone={() => setRevision((value) => value + 1)}
                      >
                        Archive
                      </ConfirmButton>
                    )}
                    {item.archived_at && (
                      <ConfirmButton
                        title={`Restore MOA ${item.reference_number}?`}
                        description={`The agreement with ${item.host_establishment.name} returns to the lists and can cover new placements while its dates are valid.`}
                        confirmLabel="Restore"
                        success="Agreement restored"
                        onConfirm={() => mutate(`/moas/${item.id}/restore`, {})}
                        onDone={() => setRevision((value) => value + 1)}
                      >
                        Restore
                      </ConfirmButton>
                    )}
                    {
                      <ConfirmButton
                        tone="danger"
                        variant="outline"
                        title={`Delete MOA ${item.reference_number}?`}
                        description="Only an agreement with no uploaded document and no placements can be deleted. This cannot be undone. Anything with history must be archived instead."
                        confirmLabel="Delete"
                        success="Agreement deleted"
                        onConfirm={() => mutate(`/moas/${item.id}`, undefined, "DELETE")}
                        onDone={() => setRevision((value) => value + 1)}
                      >
                        Delete
                      </ConfirmButton>
                    }
                  </div>
                )}
              </div>
            )}
          </ViewModal>
        );
      })()}
    </>
  );
}

function AgreementUpload({ record, done }: { record: Moa; done: () => void }) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setFile(null);
          setError(null);
          setOpen(true);
        }}
      >
        <Upload size={16} aria-hidden="true" />
        Upload executed agreement
      </Button>
      <FormModal
        open={open}
        onClose={() => setOpen(false)}
        title={`Upload executed agreement: ${record.reference_number}`}
        description={`Signed agreement with ${record.host_establishment.name}. PDF only, up to 10 MB.`}
        submitLabel="Upload document"
        busyLabel="Uploading…"
        busy={busy}
        error={error}
        onSubmit={async () => {
          if (!file || file.size === 0) {
            setError({
              message: "Choose a non-empty file.",
              fields: { file: ["Choose a non-empty file."] },
            });
            return;
          }
          if (!isPdf(file)) {
            setError({ message: PDF_ONLY, fields: { file: [PDF_ONLY] } });
            return;
          }
          if (file.size > 10 * 1024 * 1024) {
            setError({
              message: "Choose a file no larger than 10 MB.",
              fields: { file: ["Choose a file no larger than 10 MB."] },
            });
            return;
          }
          const payload = new FormData();
          payload.set("file", file);
          setBusy(true);
          setError(null);
          try {
            await upload(`/moas/${record.id}/document`, payload);
            setOpen(false);
            toast.success("Agreement document uploaded");
            done();
          } catch (cause) {
            setError(toFormError(cause, "Upload failed."));
          } finally {
            setBusy(false);
          }
        }}
      >
        <FormField label="Executed agreement document" required helper="PDF only. Maximum 10 MB.">
          <input
            type="file"
            name="file"
            required
            accept=".pdf,application/pdf"
            className={inputClass}
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
        </FormField>
      </FormModal>
    </>
  );
}

function MoaEditor({
  record,
  reference,
  done,
  onClose,
}: {
  record: Moa | null;
  reference: PlacementReference;
  done: () => void;
  onClose: () => void;
}) {
  const user = useSessionUser();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [created, setCreated] = useState<number | null>(null);
  const [versions, setVersions] = useState<Version[]>([]);
  useEffect(() => {
    if (!record?.document_versions_count) return;
    api<{ data: Version[] }>(`/moas/${record.id}/versions`)
      .then((result) => setVersions(result.data))
      .catch(() => setVersions([]));
  }, [record]);
  const [form, setForm] = useState({
    host_establishment_id: record ? String(record.host_establishment_id) : "",
    reference_number: record?.reference_number ?? "",
    status: record?.status ?? "draft",
    effective_on: record?.effective_on?.slice(0, 10) ?? "",
    expires_on: record?.expires_on?.slice(0, 10) ?? "",
    notes: record?.notes ?? "",
    program_ids:
      record?.programs.map((item) => item.id) ??
      (reference.programs.length === 1 ? [reference.programs[0]!.id] : ([] as number[])),
  });
  return (
    <FormModal
      open
      onClose={onClose}
      title={
        record
          ? `Edit Memorandum of Agreement: ${record.host_establishment.name}`
          : "Add Memorandum of Agreement"
      }
      size="lg"
      description={
        record
          ? "Change the agreement file and its details. A replaced file is kept under Earlier versions."
          : "Save the draft, upload the executed agreement, then record active status with valid dates."
      }
      submitLabel={record ? "Save changes" : "Save"}
      busy={busy}
      error={error}
      onSubmit={async () => {
        // A new agreement is added by uploading its signed PDF.
        if (!record && !file) {
          setError({
            message: "Upload the agreement PDF.",
            fields: { file: ["Upload the agreement PDF."] },
          });
          return;
        }
        if (file && !isPdf(file)) {
          setError({ message: PDF_ONLY, fields: { file: [PDF_ONLY] } });
          return;
        }
        if (file && file.size > 10 * 1024 * 1024) {
          setError({
            message: "Choose a file no larger than 10 MB.",
            fields: { file: ["Choose a file no larger than 10 MB."] },
          });
          return;
        }
        setBusy(true);
        setError(null);
        try {
          // After a first try that created the record but failed on the file, save into that record again
          // (never a second agreement).
          const target = record?.id ?? created;
          const saved = await mutate<{ data: { id: number } }>(
            target ? `/moas/${target}` : "/moas",
            {
              ...form,
              host_establishment_id: Number(form.host_establishment_id),
              effective_on: form.effective_on || null,
              expires_on: form.expires_on || null,
            },
            target ? "PUT" : "POST",
          );
          if (!target) setCreated(saved.data.id);
          if (file) {
            const payload = new FormData();
            payload.set("file", file);
            await upload(`/moas/${target ?? saved.data.id}/replace-document`, payload);
          }
          done();
          toast.success(
            file && record?.document
              ? "Agreement updated; the new file replaced the old one (kept under Earlier versions)"
              : record
                ? "Memorandum of Agreement updated"
                : "Memorandum of Agreement added",
          );
        } catch (cause) {
          setError(toFormError(cause, "Unable to save the agreement."));
        } finally {
          setBusy(false);
        }
      }}
    >
      <FormSection title="Agreement file">
        {record?.document ? (
          <div className="space-y-2">
            <p className="text-sm">
              Current file: <span className="font-medium">{record.document.original_name}</span>
            </p>
            <FilePreview
              path={`/moas/${record.id}/document`}
              fileName={record.document.original_name}
              mimeType={record.document.mime_type}
            />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No file uploaded yet.</p>
        )}
        <FormField
          label={record?.document ? "Replace with a corrected PDF" : "Agreement PDF"}
          required={!record}
          helper={
            record?.document
              ? "PDF only, up to 10 MB. Leave empty to keep the current file."
              : "The signed agreement as a PDF, up to 10 MB."
          }
        >
          <input
            type="file"
            name="file"
            required={!record}
            accept=".pdf,application/pdf"
            className={inputClass}
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
        </FormField>
        {file && record?.document && (
          <p className="rounded-lg bg-info-soft px-3 py-2 text-sm">
            When you save, <span className="font-medium">{file.name}</span> becomes the agreement
            file. {record.document.original_name} is kept under Earlier versions.
          </p>
        )}
        {versions.length > 0 && (
          <div>
            <p className="mb-1 text-sm font-medium">Earlier versions ({versions.length})</p>
            <ul className="divide-y divide-border rounded-lg border border-border text-sm">
              {versions.map((v) => (
                <li
                  key={v.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                >
                  <span className="min-w-0 truncate">{v.original_name}</span>
                  <span className="text-xs text-muted-foreground">
                    Replaced {when(v.replaced_at)}
                    {v.replaced_by ? ` by ${v.replaced_by}` : ""}
                  </span>
                  <a
                    className="text-sm text-brand underline"
                    href={`/api/v1/moas/${record?.id}/versions/${v.id}`}
                  >
                    Download
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}
      </FormSection>
      <FormSection title="Agreement details">
        <FormField label="Host establishment" required>
          <Select
            required
            name="host_establishment_id"
            disabled={!!record}
            value={form.host_establishment_id}
            onChange={(event) =>
              setForm((current) => ({ ...current, host_establishment_id: event.target.value }))
            }
            className={inputClass}
          >
            <option value="">Select host</option>
            {reference.hosts.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormGrid>
          <FormField label="Agreement reference" required>
            <input
              required
              name="reference_number"
              type="text"
              value={form.reference_number}
              onChange={(event) =>
                setForm((current) => ({ ...current, reference_number: event.target.value }))
              }
              className={inputClass}
            />
          </FormField>
          <FormField label="Agreement status">
            <Select
              name="status"
              value={form.status}
              onChange={(event) =>
                setForm((current) => ({ ...current, status: event.target.value }))
              }
              className={inputClass}
            >
              {(user.role === "supervisor"
                ? ["draft"]
                : ["draft", "pending_signature", "active", "expired", "terminated"]
              ).map((status) => (
                <option key={status} value={status}>
                  {status.replaceAll("_", " ")}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Effective date">
            <input
              name="effective_on"
              type="date"
              value={form.effective_on}
              onChange={(event) =>
                setForm((current) => ({ ...current, effective_on: event.target.value }))
              }
              className={inputClass}
            />
          </FormField>
          <FormField label="Expiry date">
            <input
              name="expires_on"
              type="date"
              value={form.expires_on}
              onChange={(event) =>
                setForm((current) => ({ ...current, expires_on: event.target.value }))
              }
              className={inputClass}
            />
          </FormField>
        </FormGrid>
        <FormField label="Notes">
          <input
            name="notes"
            type="text"
            value={form.notes}
            onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))}
            className={inputClass}
          />
        </FormField>
      </FormSection>
      {reference.programs.length > 1 && (
        <FormSection title="Coverage">
          <fieldset data-field="program_ids" className="grid gap-2 border-0 p-0 sm:grid-cols-3">
            <legend className="mb-2 text-sm font-medium">Covered programs</legend>
            {reference.programs.map((program) => (
              <label key={program.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={form.program_ids.includes(program.id)}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      program_ids: event.target.checked
                        ? [...current.program_ids, program.id]
                        : current.program_ids.filter((id) => id !== program.id),
                    }))
                  }
                />
                {program.code}
              </label>
            ))}
          </fieldset>
        </FormSection>
      )}
    </FormModal>
  );
}
