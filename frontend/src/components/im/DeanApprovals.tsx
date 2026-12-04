import { useEffect, useState } from "react";
import { FileText, Send } from "lucide-react";
import { toast } from "sonner";
import { api, mutate } from "@/lib/api";
import { useSessionUser } from "./SessionGuard";
import { Button, Card, FilterTabs, FormField, FormModal, ListPager, PageHeader, Pill } from "./ui";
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
  created_at: string;
  decided_at: string | null;
};
type Page = { data: Row[]; last_page: number; total: number; counts: { [status: string]: number } };

const STATE: { [K in Row["status"]]: { label: string; tone: "info" | "success" | "warn" } } = {
  pending: { label: "Waiting for the Dean", tone: "info" },
  approved: { label: "Approved", tone: "success" },
  returned: { label: "Returned", tone: "warn" },
};
const day = (value: string | null) =>
  value
    ? new Date(value.replace(" ", "T").slice(0, 19)).toLocaleDateString("en-PH", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "—";

/** What the request is about, shown in full so the Dean decides without opening other pages. */
function RecordView({ record }: { record: Record }) {
  if (record.kind === "moa")
    return (
      <div className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm">
        <p className="font-medium">
          {record.reference} · {record.company}
        </p>
        <p className="text-xs text-muted-foreground">
          {day(record.effective_on)} – {day(record.expires_on)} · Programs:{" "}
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

/**
 * Dean approvals, linked to the real record. Agreements and endorsement letters reach the Dean automatically when the
 * coordinator records them; the coordinator sends a semester's placement list here. Dean: approve, or return with a
 * note. An approved agreement becomes Active, an approved letter counts for its students, and deployment starts
 * only for placements in an approved list.
 */
export function DeanApprovals() {
  const user = useSessionUser();
  const dean = user.role === "dean";
  const [status, setStatus] = useState("pending");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [sending, setSending] = useState(false);
  const [returning, setReturning] = useState<Row | null>(null);
  useEffect(() => {
    let active = true;
    api<Page>(`/dean-approvals?status=${status}&page=${page}`)
      .then((r) => active && setData(r))
      .catch((e: Error) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, [status, page, revision]);
  const refresh = () => setRevision((v) => v + 1);
  const counts = data?.counts ?? {};
  return (
    <>
      <PageHeader
        title={dean ? "Approvals" : "Dean approvals"}
        subtitle={
          dean
            ? "Agreements, endorsement letters and placement lists waiting for your approval."
            : "Agreements and endorsement letters go to the Dean automatically. Send the semester's placement list here before deployment."
        }
        action={
          !dean && (
            <Button onClick={() => setSending(true)}>
              <Send size={16} aria-hidden="true" />
              Send to the Dean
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
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading requests…</p>}
      {data && data.data.length === 0 && (
        <Card className="py-10 text-center text-sm text-muted-foreground">
          {status === "pending"
            ? dean
              ? "Nothing needs your approval right now."
              : "Nothing is waiting for the Dean."
            : "No requests here."}
        </Card>
      )}
      {data && data.data.length > 0 && (
        <Card className="overflow-hidden p-0">
          <ul className="divide-y divide-border">
            {data.data.map((r) => (
              <li key={r.id} className="space-y-2 px-4 py-3.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-muted-foreground">
                      {r.type_label} · {r.program}
                    </p>
                    <p className="font-semibold break-words">{r.title}</p>
                  </div>
                  <Pill tone={STATE[r.status].tone}>{STATE[r.status].label}</Pill>
                </div>
                {r.record ? <RecordView record={r.record} /> : null}
                {r.details && (
                  <p className="text-sm whitespace-pre-wrap break-words text-muted-foreground">
                    {r.details}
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
                <p className="text-xs text-muted-foreground">
                  Sent by {r.requested_by_name} on {day(r.created_at)}
                  {r.decided_at &&
                    ` · ${r.status === "approved" ? "Approved" : "Returned"} by ${r.decided_by_name} on ${day(r.decided_at)}`}
                </p>
                {r.dean_note && (
                  <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
                    Dean's note: {r.dean_note}
                  </p>
                )}
                {r.status === "pending" && (
                  <div className="flex flex-wrap gap-2">
                    {dean ? (
                      <>
                        <ConfirmButton
                          size="sm"
                          variant="primary"
                          title={`Approve "${r.title}"?`}
                          description={
                            r.type === "moa"
                              ? "The agreement becomes Active (if its dates do not overlap another active agreement of the company)."
                              : r.type === "endorsement"
                                ? "The letter counts for its students: their Endorsement Letter becomes Completed."
                                : r.type === "placement_list"
                                  ? "The coordinator can start the deployment of these students."
                                  : "The coordinator is told right away."
                          }
                          confirmLabel="Approve"
                          success="Approved"
                          onConfirm={() =>
                            mutate(`/dean-approvals/${r.id}/decide`, { decision: "approved" })
                          }
                          onDone={refresh}
                        >
                          Approve
                        </ConfirmButton>
                        <Button size="sm" variant="outline" onClick={() => setReturning(r)}>
                          Return with a note
                        </Button>
                      </>
                    ) : (
                      r.type !== "endorsement" && (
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
                      )
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
          <div className="border-t border-border px-4 py-2">
            <ListPager
              page={page}
              lastPage={data.last_page}
              total={data.total}
              perPage={10}
              noun="requests"
              onPage={setPage}
            />
          </div>
        </Card>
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

type Options = {
  moas: { id: number; label: string }[];
  terms: { program_id: number; academic_term_id: number; placements: number; label: string }[];
};

function SendToDean({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
  const [options, setOptions] = useState<Options | null>(null);
  const [type, setType] = useState<"placement_list" | "moa">("placement_list");
  const [term, setTerm] = useState("");
  const [moa, setMoa] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  useEffect(() => {
    api<Options>("/dean-approvals/options")
      .then((r) => {
        setOptions(r);
        if (r.terms[0]) setTerm(`${r.terms[0].program_id}:${r.terms[0].academic_term_id}`);
        if (r.moas[0]) setMoa(String(r.moas[0].id));
        if (!r.terms.length && r.moas.length) setType("moa");
      })
      .catch((e: Error) => setError({ message: e.message, fields: {} }));
  }, []);
  const chosen = options?.terms.find((t) => `${t.program_id}:${t.academic_term_id}` === term);
  const nothing = options && options.terms.length === 0 && options.moas.length === 0;
  return (
    <FormModal
      open
      size="md"
      onClose={onClose}
      confirmDiscard={false}
      title="Send to the Dean"
      description="Endorsement letters go to the Dean by themselves when you upload them."
      submitLabel="Send to the Dean"
      busy={busy}
      error={error}
      submitDisabled={!options || nothing || (type === "placement_list" ? !chosen : !moa)}
      onSubmit={async () => {
        setBusy(true);
        setError(null);
        try {
          await mutate(
            "/dean-approvals",
            type === "placement_list"
              ? {
                  type,
                  program_id: chosen!.program_id,
                  academic_term_id: chosen!.academic_term_id,
                  note: note.trim() || null,
                }
              : { type, moa_id: Number(moa) },
          );
          toast.success("Sent to the Dean");
          onSent();
        } catch (cause) {
          setError(toFormError(cause, "Could not send it to the Dean."));
        } finally {
          setBusy(false);
        }
      }}
    >
      {!options && !error && <p role="status">Loading…</p>}
      {nothing && (
        <p className="rounded-lg bg-muted/40 px-3 py-2 text-sm">
          Nothing to send: no approved placement is waiting for the Dean, and every agreement has
          been sent.
        </p>
      )}
      {options && !nothing && (
        <>
          <FormField label="What to send">
            <Select
              className={selectClass}
              value={type}
              onChange={(e) => setType(e.target.value as "placement_list" | "moa")}
            >
              {options.terms.length > 0 && (
                <option value="placement_list">Placement list (before deployment)</option>
              )}
              {options.moas.length > 0 && <option value="moa">Memorandum of Agreement</option>}
            </Select>
          </FormField>
          {type === "placement_list" ? (
            <>
              <FormField
                label="Semester"
                helper={
                  chosen
                    ? `${chosen.placements} approved placements will be listed for the Dean.`
                    : ""
                }
              >
                {options.terms.length === 1 ? (
                  <p className="flex min-h-10 items-center rounded-lg border border-border bg-muted/40 px-3 text-sm font-medium">
                    {options.terms[0]!.label}
                  </p>
                ) : (
                  <Select
                    className={selectClass}
                    value={term}
                    onChange={(e) => setTerm(e.target.value)}
                  >
                    {options.terms.map((t) => (
                      <option
                        key={`${t.program_id}:${t.academic_term_id}`}
                        value={`${t.program_id}:${t.academic_term_id}`}
                      >
                        {t.label} ({t.placements})
                      </option>
                    ))}
                  </Select>
                )}
              </FormField>
              <FormField label="Note to the Dean (optional)">
                <textarea
                  rows={3}
                  maxLength={2000}
                  className={inputClass}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </FormField>
            </>
          ) : (
            <FormField label="Agreement" helper="Agreements waiting for the Dean (with their PDF).">
              <Select className={selectClass} value={moa} onChange={(e) => setMoa(e.target.value)}>
                {options.moas.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </Select>
            </FormField>
          )}
        </>
      )}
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
