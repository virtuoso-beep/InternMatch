import { useEffect, useState } from "react";
import { Download, FileText, Upload } from "lucide-react";
import { toast } from "sonner";
import { api, upload } from "@/lib/api";
import { Button, Card, FormField, FormModal, PageHeader, Pill } from "./ui";
import { Select } from "./Select";
import { inputClass, selectClass, toFormError, type FormError } from "./formUtils";
import { BatchSelect } from "./BatchControls";
import { useBatch } from "./useBatch";
import {
  LIST_TONE,
  fileUrl,
  slipUrl,
  when,
  type BatchState,
  type ListVersion,
} from "./placementListShared";

/** Every version of one program and batch, newest first. */
export function VersionHistory({ versions }: { versions: ListVersion[] }) {
  if (versions.length === 0) return null;
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-sm">
        <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">Version</th>
            <th className="px-3 py-2 font-medium">File</th>
            <th className="px-3 py-2 font-medium">Submitted by</th>
            <th className="px-3 py-2 font-medium">Date</th>
            <th className="px-3 py-2 font-medium">Status</th>
            <th className="px-3 py-2 font-medium">Remarks</th>
          </tr>
        </thead>
        <tbody>
          {versions.map((v) => (
            <tr key={v.id} className="border-t border-border align-top">
              <td className="px-3 py-2">Version {v.version}</td>
              <td className="px-3 py-2">
                <a
                  href={fileUrl(v.id, !v.is_pdf)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline"
                >
                  <FileText size={14} aria-hidden="true" />
                  {v.file_name}
                </a>
              </td>
              <td className="px-3 py-2">{v.submitted_by}</td>
              <td className="px-3 py-2 whitespace-nowrap">{when(v.submitted_at)}</td>
              <td className="px-3 py-2">
                <Pill tone={LIST_TONE[v.status]}>{v.status_label}</Pill>
                {v.status === "approved" && (
                  <a
                    href={slipUrl(v.id)}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 block text-xs font-medium text-primary hover:underline"
                  >
                    Approval slip (PDF)
                  </a>
                )}
              </td>
              <td className="px-3 py-2 whitespace-pre-wrap">{v.dean_remarks ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Coordinator: the final placement list of the program for a batch. Upload and submit it to the Dean; when the
 * Dean returns it, the remarks show at the top and a new version can be submitted; once approved it is locked.
 */
export function FinalPlacementList() {
  const batch = useBatch();
  const [program, setProgram] = useState<number | null>(null);
  const [state, setState] = useState<BatchState | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [uploading, setUploading] = useState(false);
  useEffect(() => {
    if (batch.selected === null) return;
    let active = true;
    setState(null);
    api<BatchState>(
      `/placement-lists/batch?academic_term_id=${batch.selected}${program ? `&program_id=${program}` : ""}`,
    )
      .then((r) => active && setState(r))
      .catch((e: Error) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, [batch.selected, program, revision]);
  const latest = state?.versions[0];
  const approved = state?.versions.find((v) => v.status === "approved");
  return (
    <>
      <PageHeader
        title="Final Placement List"
        subtitle="Upload the final placement list of your program for the batch. The Dean approves it or returns it with remarks. Deployment starts after approval."
        aside={<BatchSelect state={batch} />}
        action={
          state?.can_submit && (
            <Button onClick={() => setUploading(true)}>
              <Upload size={16} aria-hidden="true" />
              Upload & Submit
            </Button>
          )
        }
      />
      {error && <p role="alert">{error}</p>}
      {batch.batches?.length === 0 && (
        <Card className="py-10 text-center text-sm text-muted-foreground">No batch yet.</Card>
      )}
      {!state && !error && batch.batches?.length !== 0 && <p role="status">Loading…</p>}
      {state && (
        <div className="space-y-4">
          {state.programs.length > 1 && (
            <div className="max-w-xs">
              <FormField label="Program">
                <Select
                  className={selectClass}
                  value={String(state.program_id)}
                  onChange={(e) => setProgram(Number(e.target.value))}
                >
                  {state.programs.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code}
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>
          )}
          {state.status === "returned" && latest?.dean_remarks && (
            <div
              role="alert"
              className="rounded-lg border border-warn/40 bg-warn-soft px-4 py-3 text-sm text-warn"
            >
              <p className="font-semibold">
                Returned for Revision by {latest.reviewed_by} on {when(latest.reviewed_at)}
              </p>
              <p className="mt-1 whitespace-pre-wrap">Dean's remarks: {latest.dean_remarks}</p>
              <p className="mt-1">
                Correct the list, then use Upload & Submit to send a new version.
              </p>
            </div>
          )}
          <Card className="space-y-3 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold">Status</p>
              <Pill tone={LIST_TONE[state.status]}>{state.status_label}</Pill>
            </div>
            {approved ? (
              <p className="text-sm">
                Approved by {approved.reviewed_by} on {when(approved.reviewed_at)}. The list for
                this batch is locked.
              </p>
            ) : state.status === "pending" ? (
              <p className="text-sm text-muted-foreground">
                Version {latest?.version} is waiting for the Dean. You can upload again after the
                Dean decides.
              </p>
            ) : state.status === "not_submitted" ? (
              <p className="text-sm text-muted-foreground">Nothing submitted for this batch yet.</p>
            ) : null}
            {latest && (
              <div className="flex flex-wrap gap-2">
                {latest.is_pdf && (
                  <a
                    href={fileUrl(latest.id)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted"
                  >
                    <FileText size={15} aria-hidden="true" />
                    Open version {latest.version}
                  </a>
                )}
                <a
                  href={fileUrl(latest.id, true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted"
                >
                  <Download size={15} aria-hidden="true" />
                  Download
                </a>
              </div>
            )}
          </Card>
          {state.versions.length > 0 && (
            <Card className="space-y-3 p-5">
              <p className="font-semibold">Version history</p>
              <VersionHistory versions={state.versions} />
            </Card>
          )}
        </div>
      )}
      {uploading && state && batch.selected !== null && (
        <UploadForm
          programId={state.program_id}
          termId={batch.selected}
          nextVersion={(latest?.version ?? 0) + 1}
          onClose={() => setUploading(false)}
          onDone={() => {
            setUploading(false);
            setRevision((v) => v + 1);
          }}
        />
      )}
    </>
  );
}

function UploadForm({
  programId,
  termId,
  nextVersion,
  onClose,
  onDone,
}: {
  programId: number;
  termId: number;
  nextVersion: number;
  onClose: () => void;
  onDone: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  return (
    <FormModal
      open
      size="md"
      onClose={onClose}
      title="Upload & Submit"
      description={`This sends version ${nextVersion} to the Dean for approval.`}
      submitLabel="Submit to the Dean"
      busy={busy}
      error={error}
      submitDisabled={!file}
      onSubmit={async () => {
        if (!file) return;
        if (file.size > 10 * 1024 * 1024) {
          setError({ message: "The file must be 10 MB or smaller.", fields: {} });
          return;
        }
        setBusy(true);
        setError(null);
        try {
          const payload = new FormData();
          payload.append("program_id", String(programId));
          payload.append("academic_term_id", String(termId));
          payload.append("file", file);
          if (notes.trim()) payload.append("notes", notes.trim());
          await upload("/placement-lists", payload);
          toast.success("Submitted to the Dean");
          onDone();
        } catch (cause) {
          setError(toFormError(cause, "Could not submit the list."));
        } finally {
          setBusy(false);
        }
      }}
    >
      <FormField
        label="Final placement list file"
        required
        helper="PDF, Word (DOCX) or Excel (XLSX), up to 10 MB."
      >
        <input
          type="file"
          accept=".pdf,.docx,.xlsx"
          className={inputClass}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      </FormField>
      <FormField label="Notes to the Dean">
        <textarea
          rows={3}
          maxLength={2000}
          className={inputClass}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </FormField>
    </FormModal>
  );
}
