import { useSimpleLook } from "./look";
import { expiryText } from "@/lib/agreement";
import { useEffect, useState } from "react";
import {
  CheckCircle2,
  FileText,
  Handshake,
  Hourglass,
  ListChecks,
  Mail,
  Paperclip,
  Send,
  Undo2,
} from "lucide-react";
import { toast } from "sonner";
import { listApi, api, mutate, upload } from "@/lib/api";
import { useSessionUser } from "./SessionGuard";
import {
  Button,
  Card,
  FilterTabs,
  FormField,
  FormModal,
  ListPager,
  PageHeader,
  Pill,
  Row as TableRow,
  Table,
  ViewModal,
} from "./ui";
import { ConfirmButton } from "./actions";
import { Select } from "./Select";
import { inputClass, selectClass, toFormError, type FormError } from "./formUtils";

type Record =
  | {
      kind: "moa";
      reference: string;
      company: string | null;
      effective_on: string | null;
      expires_on: string | null;
      programs: string[];
      status: string;
    }
  | {
      kind: "endorsement";
      company: string | null;
      received_on: string | null;
      students: { name: string | null; student_number: string | null }[];
    }
  | {
      kind: "placement_list";
      term: string | null;
      placements: {
        name: string | null;
        student_number: string;
        company: string;
        starts_on: string | null;
      }[];
    };
type Row = {
  id: number;
  program: string;
  type: string;
  type_label: string;
  title: string;
  details: string;
  status: "pending" | "approved" | "returned";
  requested_by_name: string | null;
  decided_by_name: string | null;
  dean_note: string | null;
  has_file: boolean;
  record: Record | null;
  files: ApprovalFile[];
  can_resend: boolean;
  created_at: string;
  decided_at: string | null;
};
type ApprovalFile = {
  id: number;
  kind: "list" | "supporting" | "signed" | "corrected" | "replaced";
  name: string;
  uploaded_by: string | null;
  created_at: string;
};
const FILE_LABEL: { [K in ApprovalFile["kind"]]: string } = {
  list: "Placement list file",
  supporting: "Supporting file",
  signed: "Signed by the Dean",
  corrected: "Corrected file",
  replaced: "Earlier file (replaced)",
};
const LIST_TYPES = ".pdf,.xlsx,.xls,.csv,.jpg,.jpeg,.png";
const SUPPORTING_TYPES = ".pdf,.jpg,.jpeg,.png,.doc,.docx,.xlsx,.xls";
/** File types for the request's own document (signed or corrected copy). */
const mainTypes = (type: string) =>
  type === "moa"
    ? ".pdf"
    : type === "endorsement"
      ? ".pdf,.jpg,.jpeg,.png"
      : type === "document"
        ? SUPPORTING_TYPES
        : LIST_TYPES;
const mainTypesLabel = (type: string) =>
  type === "moa"
    ? "PDF"
    : type === "endorsement"
      ? "PDF or photo"
      : type === "document"
        ? "PDF, Word, Excel or photo"
        : "PDF, Excel or photo";

/** A file picker that keeps the chosen files (one, or up to `max`). */
function FilePicker({
  accept,
  multiple = false,
  max = 1,
  files,
  onChange,
}: {
  accept: string;
  multiple?: boolean;
  max?: number;
  files: File[];
  onChange: (files: File[]) => void;
}) {
  return (
    <div className="space-y-1">
      <input
        type="file"
        accept={accept}
        multiple={multiple}
        className={inputClass}
        onChange={(e) => {
          const chosen = Array.from(e.target.files ?? []);
          if (chosen.length > max) toast.error(`Choose up to ${max} files.`);
          onChange(chosen.slice(0, max));
        }}
      />
      {files.length > 1 && (
        <p className="text-xs text-muted-foreground">{files.map((f) => f.name).join(", ")}</p>
      )}
    </div>
  );
}

type Page = { data: Row[]; last_page: number; total: number; counts: { [status: string]: number } };

const STATE: { [K in Row["status"]]: { label: string; tone: "warn" | "success" | "danger" } } = {
  pending: { label: "Waiting for the Dean", tone: "warn" },
  approved: { label: "Approved", tone: "success" },
  returned: { label: "Returned", tone: "danger" },
};
/** Times come from the server in UTC; a plain date has no time and is read as it is. */
const utc = (value: string) => new Date(`${value.replace(" ", "T").slice(0, 19)}Z`);
const day = (value: string | null) =>
  value
    ? (value.length > 10 ? utc(value) : new Date(`${value}T00:00:00Z`)).toLocaleDateString(
        "en-PH",
        {
          timeZone: value.length > 10 ? "Asia/Manila" : "UTC",
          month: "short",
          day: "numeric",
          year: "numeric",
        },
      )
    : "—";

const TYPE_ICON: { [key: string]: typeof FileText } = {
  moa: Handshake,
  endorsement: Mail,
  placement_list: ListChecks,
};
const EDGE: { [K in Row["status"]]: string } = {
  pending: "before:bg-warn",
  approved: "before:bg-chart-5",
  returned: "before:bg-brand",
};
/** Whole days since a request was sent. */
const waited = (value: string) =>
  Math.max(0, Math.floor((Date.now() - utc(value).getTime()) / 86400000));

/** The note of a request. A letter's record already lists its students, so the generated name list is left out. */
const noteOf = (r: Row) =>
  r.record?.kind === "endorsement" && r.record.students.length > 0
    ? r.details.replace(/(^|\s)\d+ students?: [\s\S]*$/, "").trim()
    : r.details;

/** What the request is about, shown in full so the Dean decides without opening other pages. */
function RecordView({ record }: { record: Record }) {
  if (record.kind === "moa")
    return (
      <div className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm">
        <p className="font-medium">
          {record.reference} · {record.company}
        </p>
        <p className="text-xs text-muted-foreground">
          {day(record.effective_on)} – {expiryText(record.expires_on, "—", day)} · Programs:{" "}
          {record.programs.join(", ")}
        </p>
      </div>
    );
  if (record.kind === "endorsement")
    return (
      <div className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm">
        <p className="font-medium">
          {record.company} · received {day(record.received_on)}
        </p>
        <p className="text-xs text-muted-foreground">
          {record.students.map((s) => `${s.name} (${s.student_number})`).join(", ")}
        </p>
      </div>
    );
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-sm">
        <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-1.5 font-medium">Student</th>
            <th className="px-3 py-1.5 font-medium">Company</th>
            <th className="px-3 py-1.5 font-medium">Starts</th>
          </tr>
        </thead>
        <tbody>
          {record.placements.map((p, i) => (
            <tr key={i} className="border-t border-border">
              <td className="px-3 py-1.5">
                {p.name} <span className="text-muted-foreground">({p.student_number})</span>
              </td>
              <td className="px-3 py-1.5">{p.company}</td>
              <td className="px-3 py-1.5 whitespace-nowrap">{day(p.starts_on)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type WaitingList = {
  id: number;
  program: string;
  batch: string | null;
  submitted_by: string | null;
  submitted_at: string | null;
};

/** Final placement lists have their own page; the ones still waiting are listed here too, so none is missed. */
function WaitingLists({ lists, dean }: { lists: WaitingList[]; dean: boolean }) {
  if (lists.length === 0) return null;
  return (
    <Card className="mb-4 space-y-3 p-5">
      <p className="font-semibold">
        {dean ? "Final placement lists to approve" : "Final placement lists waiting for the Dean"} (
        {lists.length})
      </p>
      <ul className="divide-y divide-border border-y border-border">
        {lists.map((l) => (
          <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
            <span className="min-w-0">
              <span className="block font-medium">
                {l.program} · {l.batch}
              </span>
              <span className="text-xs text-muted-foreground">
                Sent by {l.submitted_by ?? "the coordinator"} · {day(l.submitted_at)}
              </span>
            </span>
            <a
              href={`/api/v1/placement-lists/${l.id}/file`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-muted/60 px-2.5 py-1 text-xs font-medium hover:bg-muted"
            >
              <FileText size={14} aria-hidden="true" />
              Open the list
            </a>
          </li>
        ))}
      </ul>
      <a
        href={dean ? "/dean/placement-lists" : "/coordinator/placement-list"}
        className="inline-block text-sm font-semibold text-brand hover:underline"
      >
        {dean ? "Approve or return them in Final Placement Lists" : "Go to Final Placement List"}
      </a>
    </Card>
  );
}

/**
 * Dean approvals, linked to the real record. Agreements and endorsement letters reach the Dean automatically when the
 * coordinator records them; the coordinator sends a semester's placement list here. Dean: approve, or return with a
 * note. An approved agreement becomes Active, an approved letter counts for its students, and deployment starts
 * only for placements in an approved list.
 */
export function DeanApprovals() {
  const user = useSessionUser();
  const dean = user.role === "dean";
  const simple = useSimpleLook();
  const [openId, setOpenId] = useState<number | null>(null);
  const [status, setStatus] = useState("pending");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [sending, setSending] = useState(false);
  const [returning, setReturning] = useState<Row | null>(null);
  const [approving, setApproving] = useState<Row | null>(null);
  const [adding, setAdding] = useState<Row | null>(null);
  const [resending, setResending] = useState<Row | null>(null);
  const [lists, setLists] = useState<WaitingList[]>([]);
  useEffect(() => {
    let active = true;
    // Ten to a page: every page is read, so the number shown is the real number.
    const load = async () => {
      const all: WaitingList[] = [];
      for (let next = 1, last = 1; next <= last; next++) {
        const result = await api<{ data: WaitingList[]; last_page: number }>(
          `/placement-lists?tab=pending&page=${next}`,
        );
        all.push(...result.data);
        last = result.last_page;
      }
      if (active) setLists(all);
    };
    load().catch((e: Error) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, [revision]);
  useEffect(() => {
    let active = true;
    listApi<Page>(`/dean-approvals?status=${status}&page=${page}`)
      .then((r) => active && setData(r))
      .catch((e: Error) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, [status, page, revision]);
  const refresh = () => setRevision((v) => v + 1);
  const counts = data?.counts ?? {};
  const waiting = (counts["pending"] ?? 0) + lists.length;
  // Final placement lists have their own page; the ones still waiting are rows here too.
  const listsShown = page === 1 && ["pending", "all"].includes(status) ? lists : [];
  const details = (r: Row) => {
    const TypeIcon = TYPE_ICON[r.type] ?? FileText;
    const days = waited(r.created_at);
    return (
      <>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-brand/10 text-brand">
              <TypeIcon size={18} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-medium text-muted-foreground">
                {r.type_label}
                <span className="ml-2 rounded bg-muted px-1.5 py-0.5 font-semibold text-foreground">
                  {r.program}
                </span>
              </p>
              <p className="mt-0.5 font-semibold break-words">{r.title}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {r.status === "pending" && (
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-medium ${days > 3 ? "bg-warn-soft text-warn" : "bg-muted text-muted-foreground"}`}
              >
                {days === 0 ? "Sent today" : `Waiting ${days} ${days === 1 ? "day" : "days"}`}
              </span>
            )}
            <Pill tone={STATE[r.status].tone}>{STATE[r.status].label}</Pill>
          </div>
        </div>
        {r.record ? <RecordView record={r.record} /> : null}
        {noteOf(r) && (
          <p className="text-sm whitespace-pre-wrap break-words text-muted-foreground">
            {noteOf(r)}
          </p>
        )}
        {r.has_file && (
          <a
            href={`/api/v1/dean-approvals/${r.id}/file`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg bg-muted/60 px-2.5 py-1 text-xs font-medium hover:bg-muted"
          >
            <FileText size={14} aria-hidden="true" />
            Open the document
          </a>
        )}
        {r.status === "approved" && (
          <a
            href={`/api/v1/dean-approvals/${r.id}/slip`}
            target="_blank"
            rel="noreferrer"
            className="ml-2 inline-flex items-center gap-1.5 rounded-lg bg-success-soft px-2.5 py-1 text-xs font-medium text-success hover:opacity-80"
          >
            <FileText size={14} aria-hidden="true" />
            Approval slip (PDF)
          </a>
        )}
        {r.files.length > 0 && (
          <ul className="flex flex-wrap gap-1.5">
            {r.files.map((f) => (
              <li key={f.id}>
                <a
                  href={`/api/v1/dean-approvals/files/${f.id}`}
                  target="_blank"
                  rel="noreferrer"
                  title={`${FILE_LABEL[f.kind]}${f.uploaded_by ? ` · ${f.uploaded_by}` : ""} · ${day(f.created_at)}`}
                  className="inline-flex max-w-72 items-center gap-1.5 rounded-lg border border-border px-2.5 py-1 text-xs hover:bg-muted"
                >
                  <Paperclip size={13} aria-hidden="true" />
                  <span className="font-medium">{FILE_LABEL[f.kind]}:</span>
                  <span className="truncate">{f.name}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
        <ol className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <li className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-info" aria-hidden="true" />
            Sent by {r.requested_by_name ?? "the system"} · {day(r.created_at)}
          </li>
          <li aria-hidden="true" className="h-px w-6 bg-border" />
          <li className="inline-flex items-center gap-1.5">
            <span
              className={`size-2 rounded-full ${r.status === "approved" ? "bg-success" : r.status === "returned" ? "bg-brand" : "bg-muted-foreground/40"}`}
              aria-hidden="true"
            />
            {r.decided_at
              ? `${r.status === "approved" ? "Approved" : "Returned"} by ${r.decided_by_name ?? "the Dean"} · ${day(r.decided_at)}`
              : "Dean's decision"}
          </li>
        </ol>
        {r.dean_note && (
          <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
            Dean's note: {r.dean_note}
          </p>
        )}
        {r.status === "pending" && (
          <div className="flex flex-wrap gap-2">
            {dean ? (
              <>
                <Button size="sm" onClick={() => setApproving(r)}>
                  Approve
                </Button>
                <Button size="sm" variant="outline" onClick={() => setReturning(r)}>
                  Return with a note
                </Button>
              </>
            ) : (
              <>
                <Button size="sm" variant="outline" onClick={() => setAdding(r)}>
                  <Paperclip size={14} aria-hidden="true" />
                  Add supporting files
                </Button>
                {r.type !== "endorsement" && (
                  <ConfirmButton
                    size="sm"
                    variant="outline"
                    tone="danger"
                    title="Withdraw this request?"
                    description="The Dean will no longer see it. You can send it again later."
                    confirmLabel="Withdraw"
                    success="Request withdrawn"
                    onConfirm={() => mutate(`/dean-approvals/${r.id}`, undefined, "DELETE")}
                    onDone={refresh}
                  >
                    Withdraw
                  </ConfirmButton>
                )}
              </>
            )}
          </div>
        )}
        {!dean && r.status === "returned" && r.can_resend && (
          <div>
            <Button size="sm" onClick={() => setResending(r)}>
              <Send size={14} aria-hidden="true" />
              Resend with corrected file
            </Button>
          </div>
        )}
      </>
    );
  };
  const opened = data?.data.find((r) => r.id === openId);
  return (
    <>
      <PageHeader
        title={dean ? "Approvals" : "Sent to the Dean"}
        subtitle={
          dean
            ? "Agreements, endorsement letters, placement lists and documents waiting for your approval."
            : !data
              ? "Loading…"
              : waiting === 0
                ? "Nothing is waiting for approval."
                : `${waiting} ${waiting === 1 ? "item is" : "items are"} waiting for approval.`
        }
        action={
          !dean && (
            <Button onClick={() => setSending(true)}>
              <Send size={16} aria-hidden="true" />
              Send a document
            </Button>
          )
        }
      />
      <div className="mb-3">
        <FilterTabs
          label="Show requests"
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={[
            ["pending", dean ? "Needs my approval" : "Waiting", counts["pending"] ?? 0],
            ["approved", "Approved", counts["approved"] ?? 0],
            ["returned", "Returned", counts["returned"] ?? 0],
            ["all", "All", Object.values(counts).reduce((a, b) => a + b, 0)],
          ]}
        />
      </div>
      {!simple && (status === "pending" || status === "all") && (
        <WaitingLists lists={lists} dean={dean} />
      )}
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading requests…</p>}
      {data && data.data.length === 0 && !(simple && listsShown.length) && (
        <Card className="py-10 text-center text-sm text-muted-foreground">
          {status === "pending"
            ? dean
              ? "No agreement, letter or document needs your approval right now."
              : "No agreement, letter or document is waiting for the Dean."
            : "No requests here."}
        </Card>
      )}
      {simple && data && data.data.length + listsShown.length > 0 && (
        <>
          <Card>
            <Table head={["Document", "Sent on", "Status", ""]}>
              {listsShown.map((l) => (
                <TableRow key={`list-${l.id}`}>
                  <td>
                    <div>
                      <span className="font-semibold">Final placement list</span>
                      <span className="block text-xs text-muted-foreground">
                        {l.program} · {l.batch}
                      </span>
                    </div>
                  </td>
                  <td className="whitespace-nowrap">{day(l.submitted_at)}</td>
                  <td>
                    <Pill tone="warn">Waiting</Pill>
                  </td>
                  <td className="text-right">
                    <a
                      href={`/api/v1/placement-lists/${l.id}/file`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-9 items-center rounded-lg border border-input bg-card px-3.5 text-[0.8125rem] font-semibold hover:bg-muted"
                    >
                      Open <span className="sr-only">the final placement list, {l.batch}</span>
                    </a>
                  </td>
                </TableRow>
              ))}
              {data.data.map((r) => (
                <TableRow key={r.id}>
                  <td>
                    <div>
                      <span className="font-semibold break-words">{r.title}</span>
                      <span className="block text-xs text-muted-foreground">
                        {r.type_label} · {r.program}
                      </span>
                    </div>
                  </td>
                  <td className="whitespace-nowrap">{day(r.created_at)}</td>
                  <td>
                    <Pill tone={STATE[r.status].tone}>
                      {r.status === "pending" ? "Waiting" : STATE[r.status].label}
                    </Pill>
                  </td>
                  <td className="text-right">
                    <Button size="sm" variant="outline" onClick={() => setOpenId(r.id)}>
                      Open <span className="sr-only">{r.title}</span>
                    </Button>
                  </td>
                </TableRow>
              ))}
            </Table>
          </Card>
          <ListPager
            page={page}
            lastPage={data.last_page}
            total={data.total}
            perPage={10}
            noun="requests"
            onPage={setPage}
          />
        </>
      )}
      {simple && (
        <p className="mt-4 text-sm text-muted-foreground">
          Agreements and endorsement letters are sent to the Dean automatically and also appear in
          this list.
        </p>
      )}
      {simple && opened && (
        <ViewModal open size="lg" onClose={() => setOpenId(null)} title={opened.title}>
          <div className="space-y-3">{details(opened)}</div>
        </ViewModal>
      )}
      {!simple && data && data.data.length > 0 && (
        <div>
          <ul className="space-y-3">
            {data.data.map((r) => {
              return (
                <li
                  key={r.id}
                  className={`relative space-y-3 overflow-hidden rounded-xl border border-border bg-card px-5 py-4 shadow-sm before:absolute before:inset-y-0 before:left-0 before:w-1 ${EDGE[r.status]}`}
                >
                  {details(r)}
                </li>
              );
            })}
          </ul>
          <div className="mt-3 px-1">
            <ListPager
              page={page}
              lastPage={data.last_page}
              total={data.total}
              perPage={10}
              noun="requests"
              onPage={setPage}
            />
          </div>
        </div>
      )}
      {sending && (
        <SendToDean
          onClose={() => setSending(false)}
          onSent={() => {
            setSending(false);
            setStatus("pending");
            refresh();
          }}
        />
      )}
      {approving && (
        <ApproveForm
          row={approving}
          onClose={() => setApproving(null)}
          onDone={() => {
            setApproving(null);
            refresh();
          }}
        />
      )}
      {adding && (
        <AddFilesForm
          row={adding}
          onClose={() => setAdding(null)}
          onDone={() => {
            setAdding(null);
            refresh();
          }}
        />
      )}
      {resending && (
        <ResendForm
          row={resending}
          onClose={() => setResending(null)}
          onDone={() => {
            setResending(null);
            setStatus("pending");
            refresh();
          }}
        />
      )}
      {returning && (
        <ReturnForm
          row={returning}
          onClose={() => setReturning(null)}
          onDone={() => {
            setReturning(null);
            refresh();
          }}
        />
      )}
    </>
  );
}

type Options = { programs: { id: number; code: string }[] };

/**
 * Coordinator: send the Dean a document. Type what it is and attach the files. Agreements and endorsement letters
 * reach the Dean by themselves when you record them.
 */
function SendToDean({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
  const [programs, setPrograms] = useState<Options["programs"] | null>(null);
  const [program, setProgram] = useState("");
  const [title, setTitle] = useState("");
  const [supporting, setSupporting] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  useEffect(() => {
    api<Options>("/dean-approvals/options")
      .then((r) => {
        setPrograms(r.programs);
        if (r.programs[0]) setProgram(String(r.programs[0].id));
      })
      .catch((e: Error) => setError({ message: e.message, fields: {} }));
  }, []);
  return (
    <FormModal
      open
      size="md"
      onClose={onClose}
      confirmDiscard={false}
      title="Send to the Dean"
      description="Agreements and endorsement letters go to the Dean by themselves when you record them."
      submitLabel="Send to the Dean"
      busy={busy}
      error={error}
      submitDisabled={!programs || title.trim().length < 3 || supporting.length === 0}
      onSubmit={async () => {
        setBusy(true);
        setError(null);
        try {
          const payload = new FormData();
          payload.append("type", "document");
          payload.append("title", title.trim());
          if (program) payload.append("program_id", program);
          supporting.forEach((file) => payload.append("supporting[]", file));
          await upload("/dean-approvals", payload);
          toast.success("Sent to the Dean");
          onSent();
        } catch (cause) {
          setError(toFormError(cause, "Could not send it to the Dean."));
        } finally {
          setBusy(false);
        }
      }}
    >
      {!programs && !error && <p role="status">Loading…</p>}
      {programs && programs.length > 1 && (
        <FormField label="Program">
          <Select
            className={selectClass}
            value={program}
            onChange={(e) => setProgram(e.target.value)}
          >
            {programs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code}
              </option>
            ))}
          </Select>
        </FormField>
      )}
      <FormField
        label="What to send"
        required
        helper="For example: Final placement list, 1st Semester"
      >
        <input
          className={inputClass}
          maxLength={255}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </FormField>
      <FormField
        label="Supporting files"
        required
        helper="Up to 5 files: PDF, Word, Excel or photo, up to 10 MB each."
      >
        <FilePicker
          accept={SUPPORTING_TYPES}
          multiple
          max={5}
          files={supporting}
          onChange={setSupporting}
        />
      </FormField>
    </FormModal>
  );
}

/** Dean: approve, optionally with the signed copy, which then becomes the official file. */
function ApproveForm({
  row,
  onClose,
  onDone,
}: {
  row: Row;
  onClose: () => void;
  onDone: () => void;
}) {
  const [signed, setSigned] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  return (
    <FormModal
      open
      size="md"
      onClose={onClose}
      confirmDiscard={false}
      title={`Approve "${row.title}"?`}
      description={
        row.type === "moa"
          ? "The agreement becomes Active (if its dates do not overlap another active agreement of the company)."
          : row.type === "endorsement"
            ? "The letter counts for its students: their Endorsement Letter becomes Completed."
            : row.type === "placement_list"
              ? "The coordinator can start the deployment of these students."
              : "The coordinator is told right away."
      }
      submitLabel="Approve"
      busy={busy}
      error={error}
      onSubmit={async () => {
        setBusy(true);
        setError(null);
        try {
          const payload = new FormData();
          payload.append("decision", "approved");
          if (signed[0]) payload.append("signed_file", signed[0]);
          const result = await upload<{ effect: string | null }>(
            `/dean-approvals/${row.id}/decide`,
            payload,
          );
          toast.success(result.effect ?? "Approved");
          onDone();
        } catch (cause) {
          setError(toFormError(cause, "Could not approve the request."));
        } finally {
          setBusy(false);
        }
      }}
    >
      <FormField
        label="Signed copy (optional)"
        helper={`If you signed it, upload the signed copy (${mainTypesLabel(row.type)}). It becomes the official file; the earlier one is kept.`}
      >
        <FilePicker accept={mainTypes(row.type)} files={signed} onChange={setSigned} />
      </FormField>
    </FormModal>
  );
}

/** Coordinator: add supporting files to a request the Dean has not decided yet. */
function AddFilesForm({
  row,
  onClose,
  onDone,
}: {
  row: Row;
  onClose: () => void;
  onDone: () => void;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  return (
    <FormModal
      open
      size="md"
      onClose={onClose}
      confirmDiscard={false}
      title="Add supporting files"
      description={row.title}
      submitLabel="Add files"
      busy={busy}
      error={error}
      submitDisabled={files.length === 0}
      onSubmit={async () => {
        setBusy(true);
        setError(null);
        try {
          const payload = new FormData();
          files.forEach((file) => payload.append("supporting[]", file));
          await upload(`/dean-approvals/${row.id}/files`, payload);
          toast.success(files.length === 1 ? "File added" : `${files.length} files added`);
          onDone();
        } catch (cause) {
          setError(toFormError(cause, "Could not add the files."));
        } finally {
          setBusy(false);
        }
      }}
    >
      <FormField
        label="Files"
        required
        helper="Up to 5 at a time (10 per request): PDF, Word, Excel or photo."
      >
        <FilePicker accept={SUPPORTING_TYPES} multiple max={5} files={files} onChange={setFiles} />
      </FormField>
    </FormModal>
  );
}

/** Coordinator: send a returned request back with the corrected file, in one step. */
function ResendForm({
  row,
  onClose,
  onDone,
}: {
  row: Row;
  onClose: () => void;
  onDone: () => void;
}) {
  const [file, setFile] = useState<File[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  return (
    <FormModal
      open
      size="md"
      onClose={onClose}
      confirmDiscard={false}
      title="Resend with corrected file"
      description={row.dean_note ? `Dean's note: ${row.dean_note}` : row.title}
      submitLabel="Send to the Dean"
      busy={busy}
      error={error}
      submitDisabled={!file[0]}
      onSubmit={async () => {
        setBusy(true);
        setError(null);
        try {
          const payload = new FormData();
          payload.append("file", file[0]!);
          if (note.trim()) payload.append("note", note.trim());
          await upload(`/dean-approvals/${row.id}/resend`, payload);
          toast.success("Sent back to the Dean");
          onDone();
        } catch (cause) {
          setError(toFormError(cause, "Could not send it again."));
        } finally {
          setBusy(false);
        }
      }}
    >
      <FormField
        label="Corrected file"
        required
        helper={`${mainTypesLabel(row.type)}, up to 10 MB. ${row.type === "placement_list" ? "" : "It replaces the current file; the earlier one is kept."}`}
      >
        <FilePicker accept={mainTypes(row.type)} files={file} onChange={setFile} />
      </FormField>
      <FormField label="What you changed (optional)">
        <textarea
          rows={3}
          maxLength={2000}
          className={inputClass}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </FormField>
    </FormModal>
  );
}

function ReturnForm({
  row,
  onClose,
  onDone,
}: {
  row: Row;
  onClose: () => void;
  onDone: () => void;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  return (
    <FormModal
      open
      size="md"
      onClose={onClose}
      confirmDiscard={false}
      title={`Return "${row.title}"`}
      description="The coordinator sees your note, corrects it, and it comes back to you."
      submitLabel="Return with this note"
      busy={busy}
      error={error}
      submitDisabled={note.trim().length < 3}
      onSubmit={async () => {
        setBusy(true);
        try {
          await mutate(`/dean-approvals/${row.id}/decide`, {
            decision: "returned",
            note: note.trim(),
          });
          toast.success("Returned to the coordinator");
          onDone();
        } catch (cause) {
          setError(toFormError(cause, "Could not return the request."));
        } finally {
          setBusy(false);
        }
      }}
    >
      <FormField label="What is needed" required>
        <textarea
          rows={4}
          maxLength={2000}
          className={inputClass}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </FormField>
    </FormModal>
  );
}
