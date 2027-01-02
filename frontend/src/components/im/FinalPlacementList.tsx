import { useEffect, useState, type ReactNode } from "react";
import { CircleCheck, Clock, FileText, Send } from "lucide-react";
import { toast } from "sonner";
import { api, upload } from "@/lib/api";
import { Button, Card, FormField, FormModal, Modal, PageHeader, Pill, cx } from "./ui";
import { PlacementListTables } from "./PlacementListTables";
import { Select } from "./Select";
import { inputClass, toFormError, type FormError } from "./formUtils";
import { BatchSelect } from "./BatchControls";
import { useBatch } from "./useBatch";
import {
  LIST_TONE,
  changeSummary,
  fileUrl,
  notReadyRows,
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
              <td className="px-3 py-2">
                Version {v.version}
                {!!v.changes?.length && (
                  <span className="block text-xs text-muted-foreground">
                    {changeSummary(v.changes)}
                  </span>
                )}
              </td>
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

/** Where the list stands and what to do now, in one or two short sentences. */
function sentence(state: BatchState): string {
  const list = state.list!;
  const sent = state.versions.find((v) => v.status === "pending");
  const approved = state.versions.find((v) => v.status === "approved");
  const records = state.finished ? "For records: internship already finished. " : "";
  if (sent) return `Waiting for the Dean. You sent this list on ${when(sent.submitted_at)}.`;
  if (state.status === "returned")
    return list.changes.length
      ? "The Dean returned your changes. Correct them, then send them again."
      : "The Dean returned the list. Correct it, then send it again.";
  if (approved) {
    const done = `Approved by ${approved.reviewed_by} on ${when(approved.reviewed_at)}.`;
    if (!list.changes.length) return `${records}${done}`;
    return `${done} Since then: ${changeSummary(list.changes)}. Send the changes so the Dean can approve them.`;
  }
  if (!list.students.length)
    return "No student has an approved company yet. Approve placements first, then the list fills itself.";
  if (state.finished) return `${records}Send the list so the Dean can sign it.`;
  const problems = notReadyRows(list.not_ready).length;
  if (problems)
    return `${problems === 1 ? "1 thing is" : `${problems} things are`} not ready yet. Look at Not ready, then send the list to the Dean.`;
  return "Check the list, then send it to the Dean.";
}

const linkClass = "text-sm font-semibold underline underline-offset-2";

/** Where the list stands: green once the Dean approved everything in it, yellow until then. */
function ListStatus({
  done,
  text,
  children,
}: {
  done: boolean;
  text: string;
  children: ReactNode;
}) {
  const Icon = done ? CircleCheck : Clock;
  return (
    <div
      role="status"
      className={cx(
        "mb-4 flex gap-3 rounded-xl border border-current/20 px-5 py-3.5 text-[0.9375rem]",
        done ? "bg-success-soft text-success" : "bg-warn-soft text-warn",
      )}
    >
      <Icon size={19} strokeWidth={1.8} aria-hidden="true" className="mt-0.5 shrink-0" />
      <div className="min-w-0 space-y-1">
        <p className="font-medium">{text}</p>
        {children}
      </div>
    </div>
  );
}

/**
 * Coordinator: the final placement list of the program for a batch. The system fills it from the approved placements;
 * the coordinator checks it and sends it. After approval, only the changes are sent.
 */
export function FinalPlacementList() {
  const batch = useBatch();
  const [program, setProgram] = useState<number | null>(null);
  const [state, setState] = useState<BatchState | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [sending, setSending] = useState(false);
  const [earlier, setEarlier] = useState(false);
  useEffect(() => {
    if (batch.selected === null) return;
    let active = true;
    setState(null);
    setError("");
    api<BatchState>(
      `/placement-lists/batch?with=list&academic_term_id=${batch.selected}${program ? `&program_id=${program}` : ""}`,
    )
      .then((r) => active && setState(r))
      .catch((e: Error) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, [batch.selected, program, revision]);
  const latest = state?.versions[0];
  const approved = state?.versions.find((v) => v.status === "approved");
  // The file that counts: the one waiting for the Dean, else the approved one, else the last one sent.
  const file = state?.versions.find((v) => v.status === "pending") ?? approved ?? latest;
  const list = state?.list;
  const changing = !!list?.changes.length && !!approved;
  return (
    <>
      <PageHeader
        title="Final list"
        subtitle={
          state?.finished
            ? "Your students and where they had their internship."
            : "Your students and their companies. The Dean must approve the list before the internship starts."
        }
        aside={
          <div className="flex w-full flex-wrap items-center gap-2">
            <BatchSelect state={batch} />
            {state && state.programs.length > 1 && (
              <Select
                aria-label="Program"
                className="h-9 rounded-lg border-0 bg-muted px-2.5 text-xs font-medium text-foreground"
                value={String(state.program_id)}
                onChange={(e) => setProgram(Number(e.target.value))}
              >
                {state.programs.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code}
                  </option>
                ))}
              </Select>
            )}
          </div>
        }
        action={
          <>
            {file && (
              <a
                href={fileUrl(file.id, !file.is_pdf)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-input bg-card px-5 text-sm font-semibold hover:bg-muted"
              >
                <FileText size={16} aria-hidden="true" />
                {file.is_pdf ? "Open PDF" : "Download list"}
              </a>
            )}
            {state?.can_submit && (
              <Button onClick={() => setSending(true)}>
                <Send size={16} aria-hidden="true" />
                {changing ? "Send changes to Dean" : "Send to Dean"}
              </Button>
            )}
          </>
        }
      />
      {error && <p role="alert">{error}</p>}
      {batch.batches?.length === 0 && (
        <Card className="py-10 text-center text-sm text-muted-foreground">No batch yet.</Card>
      )}
      {!state && !error && batch.batches?.length !== 0 && <p role="status">Loading…</p>}
      {state && list && (
        <>
          <ListStatus
            done={state.status === "approved" && !list.changes.length}
            text={sentence(state)}
          >
            {state.status === "returned" && latest?.dean_remarks && (
              <p className="whitespace-pre-wrap">
                {latest.reviewed_by}, {when(latest.reviewed_at)}: {latest.dean_remarks}
              </p>
            )}
            {(approved || state.versions.length > 1 || (!list.students.length && !file)) && (
              <p className="flex flex-wrap gap-x-4 gap-y-1">
                {!list.students.length && !file && (
                  <a href="/coordinator/approvals" className={linkClass}>
                    Go to To approve
                  </a>
                )}
                {approved && (
                  <a
                    href={slipUrl(approved.id)}
                    target="_blank"
                    rel="noreferrer"
                    className={linkClass}
                  >
                    Approval slip (PDF)
                  </a>
                )}
                {state.versions.length > 1 && (
                  <button type="button" className={linkClass} onClick={() => setEarlier(true)}>
                    All lists sent ({state.versions.length})
                  </button>
                )}
              </p>
            )}
          </ListStatus>
          {list.students.length > 0 && (
            <PlacementListTables
              key={`${state.program_id}-${batch.selected}-${revision}`}
              students={list.students}
              changes={list.changes}
              notReady={list.not_ready}
              links
            />
          )}
        </>
      )}
      {earlier && state && (
        <Modal open size="xl" onClose={() => setEarlier(false)} title="All lists sent">
          <VersionHistory versions={state.versions} />
        </Modal>
      )}
      {sending && state && list && batch.selected !== null && (
        <SendForm
          state={state}
          termId={batch.selected}
          changing={changing}
          onClose={() => setSending(false)}
          onDone={() => {
            setSending(false);
            setRevision((v) => v + 1);
          }}
        />
      )}
    </>
  );
}

function SendForm({
  state,
  termId,
  changing,
  onClose,
  onDone,
}: {
  state: BatchState;
  termId: number;
  changing: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const list = state.list!;
  const [file, setFile] = useState<File | null>(null);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const problems = notReadyRows(list.not_ready).length;
  return (
    <FormModal
      open
      size="md"
      onClose={onClose}
      title={changing ? "Send changes to Dean" : "Send to Dean"}
      description={
        changing
          ? `${changeSummary(list.changes)}. Students already approved are not affected.`
          : `${list.students.length} ${list.students.length === 1 ? "student" : "students"}. The list stays as it is while the Dean reviews it.`
      }
      submitLabel="Send"
      busyLabel="Sending…"
      busy={busy}
      error={error}
      onSubmit={async () => {
        if (file && file.size > 10 * 1024 * 1024) {
          setError({ message: "The file must be 10 MB or smaller.", fields: {} });
          return;
        }
        setBusy(true);
        setError(null);
        try {
          const payload = new FormData();
          payload.append("program_id", String(state.program_id));
          payload.append("academic_term_id", String(termId));
          payload.append("fingerprint", list.fingerprint);
          if (file) payload.append("file", file);
          if (notes.trim()) payload.append("notes", notes.trim());
          await upload("/placement-lists", payload);
          toast.success("Sent to the Dean");
          onDone();
        } catch (cause) {
          setError(toFormError(cause, "Could not send the list."));
        } finally {
          setBusy(false);
        }
      }}
    >
      {problems > 0 && (
        <p className="text-sm">
          {problems === 1 ? "1 thing is" : `${problems} things are`} not ready yet. You can still
          send the list. Students you place later are sent as changes.
        </p>
      )}
      <FormField label="Note to the Dean (optional)">
        <textarea
          name="notes"
          rows={3}
          maxLength={2000}
          className={inputClass}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </FormField>
      <FormField
        label="Signed copy (optional)"
        helper="Only if your school needs one: PDF, Word or Excel, up to 10 MB. Without it, the system makes the PDF for you."
      >
        <input
          name="file"
          type="file"
          accept=".pdf,.docx,.xlsx"
          className={inputClass}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      </FormField>
    </FormModal>
  );
}
