import { Fold } from "./ds";
import { Paged } from "./Paged";
import { displayPhone } from "@/lib/phone";
import { PhoneInput } from "./PhoneInput";
import { Select } from "./Select";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, mutate, upload } from "@/lib/api";
import {
  Button,
  Card,
  CardTitle,
  ConfirmDialog,
  FilterTabs,
  FormField,
  FormModal,
  Pill,
  ViewModal,
} from "./ui";
import { inputClass, toFormError, type FormError } from "./formUtils";

/**
 * Student-proposed internship places. A student proposes a company; the program's coordinator approves,
 * declines or asks for more information. Approval does not place the student: the coordinator still adds the
 * company as a host, registers the agreement, opens a slot and approves the placement (the usual rules).
 */

export type Proposal = {
  id: number;
  student_enrollment_id: number;
  company_name: string;
  address: string;
  city: string;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  role_description: string;
  how_found: string | null;
  attachment_name: string | null;
  has_attachment: boolean;
  status: "submitted" | "needs_info" | "approved" | "declined" | "withdrawn";
  coordinator_note: string | null;
  reviewed_at: string | null;
  created_at: string;
  student: { name: string | null; student_number: string };
  program: string;
  term: string;
  host: { id: number; name: string; city: string } | null;
  progress: { stage: string; placement_status: string | null };
};

const STEPS = ["Submitted", "Approved", "Company added", "Agreement", "Slot", "Placed"];
/** The step being worked on now: earlier steps are done (6 = every step done). */
const STEP_OF: Record<string, number> = {
  submitted: 1,
  needs_info: 1,
  add_host: 2,
  register_agreement: 3,
  create_opportunity: 4,
  approve_placement: 5,
  placed: 6,
};

/** Plain-language status for the student. */
const STUDENT_STAGE: Record<string, [string, "info" | "warn" | "success" | "danger" | "muted"]> = {
  submitted: ["Waiting for your coordinator", "info"],
  needs_info: ["More information needed", "warn"],
  declined: ["Declined", "danger"],
  withdrawn: ["Withdrawn", "muted"],
  add_host: ["Approved · your coordinator is adding the company", "success"],
  register_agreement: ["Approved · waiting for the Memorandum of Agreement", "success"],
  create_opportunity: ["Agreement ready · a slot is being opened", "success"],
  approve_placement: ["Slot ready · waiting for your placement approval", "success"],
  placed: ["Placed", "success"],
};

function Steps({ stage }: { stage: string }) {
  const at = STEP_OF[stage];
  if (at === undefined) return null;
  return (
    <ol className="mt-3 flex flex-wrap items-center gap-x-1 gap-y-2 text-xs" aria-label="Progress">
      {STEPS.map((step, i) => (
        <li key={step} className="flex items-center gap-1">
          <span
            className={
              "rounded-full px-2 py-0.5 " +
              (i < at
                ? "bg-success-soft text-success"
                : i === at
                  ? "bg-brand-solid text-brand-solid-foreground"
                  : "bg-muted text-muted-foreground")
            }
            aria-current={i === at ? "step" : undefined}
          >
            {step}
          </span>
          {i < STEPS.length - 1 && (
            <span aria-hidden="true" className="text-muted-foreground">
              ›
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

function Details({ proposal }: { proposal: Proposal }) {
  return (
    <dl className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
      <div>
        <dt className="inline text-muted-foreground">Address: </dt>
        <dd className="inline">
          {proposal.address}, {proposal.city}
        </dd>
      </div>
      <div>
        <dt className="inline text-muted-foreground">Contact: </dt>
        <dd className="inline">
          {[proposal.contact_name, proposal.contact_email, displayPhone(proposal.contact_phone)]
            .filter(Boolean)
            .join(" · ") || "Not given"}
        </dd>
      </div>
      <div className="sm:col-span-2">
        <dt className="inline text-muted-foreground">Work: </dt>
        <dd className="inline">{proposal.role_description}</dd>
      </div>
      {proposal.how_found && (
        <div className="sm:col-span-2">
          <dt className="inline text-muted-foreground">How found: </dt>
          <dd className="inline">{proposal.how_found}</dd>
        </div>
      )}
      {proposal.has_attachment && (
        <div className="sm:col-span-2">
          <a
            className="text-brand underline"
            href={`/api/v1/place-proposals/${proposal.id}/attachment`}
          >
            {proposal.attachment_name || "Attachment"}
          </a>
        </div>
      )}
    </dl>
  );
}

/* ───────────────────────── Student ───────────────────────── */

function ProposalForm({
  enrollmentId,
  editing,
  onClose,
  onSaved,
}: {
  enrollmentId: number;
  editing: Proposal | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const field = (name: keyof Proposal, label: string, required = false, type = "text") => (
    <FormField label={label} required={required}>
      <input
        name={name}
        type={type}
        required={required}
        defaultValue={(editing?.[name] as string | null) ?? ""}
        maxLength={name === "city" ? 120 : 255}
        className={inputClass}
      />
    </FormField>
  );
  return (
    <FormModal
      open
      onClose={onClose}
      size="lg"
      title={editing ? `Update: ${editing.company_name}` : "Propose an internship place"}
      description={
        editing
          ? "Add what your coordinator asked for, then send it again."
          : "Found a company yourself? Tell your coordinator about it. If they approve, they arrange the agreement and a slot before your placement."
      }
      submitLabel={editing ? "Send again" : "Send proposal"}
      busy={busy}
      error={error}
      onSubmit={async () => {
        // The fields sit inside the modal's own <form>; send everything it holds (including the file).
        const form = document.getElementById("place-proposal-form")?.closest("form");
        if (!form) return;
        setBusy(true);
        setError(null);
        try {
          await upload(
            editing
              ? `/place-proposals/${editing.id}/resubmit`
              : `/enrollments/${enrollmentId}/place-proposals`,
            new FormData(form),
          );
          toast.success(editing ? "Proposal sent again" : "Proposal sent to your coordinator");
          onSaved();
        } catch (cause) {
          setError(toFormError(cause, "Could not send the proposal. Please try again."));
        } finally {
          setBusy(false);
        }
      }}
    >
      <div id="place-proposal-form" role="group" className="grid gap-4 sm:grid-cols-2">
        {field("company_name", "Company or office name", true)}
        {field("city", "City or municipality", true)}
        <div className="sm:col-span-2">{field("address", "Address", true)}</div>
        {field("contact_name", "Contact person")}
        {field("contact_email", "Contact e-mail", false, "email")}
        <FormField label="Contact number">
          <PhoneInput kind="any" name="contact_phone" defaultValue={editing?.contact_phone ?? ""} />
        </FormField>
        <FormField label="How did you find it?">
          <input
            name="how_found"
            defaultValue={editing?.how_found ?? ""}
            maxLength={1000}
            className={inputClass}
          />
        </FormField>
        <div className="sm:col-span-2">
          <FormField
            label="What would you do there?"
            required
            helper="Tasks or role, in a few sentences."
          >
            <textarea
              name="role_description"
              required
              rows={3}
              maxLength={2000}
              defaultValue={editing?.role_description ?? ""}
              className={inputClass}
            />
          </FormField>
        </div>
        <div className="sm:col-span-2">
          <FormField
            label="Supporting document (optional)"
            helper="For example an acceptance letter. PDF, JPG or PNG, up to 10 MB."
          >
            <input
              name="attachment"
              type="file"
              accept=".pdf,.jpg,.jpeg,.png"
              className="mt-1 block text-sm"
            />
          </FormField>
        </div>
      </div>
    </FormModal>
  );
}

/** "Propose a place" for the student's current enrollment, with their proposals and where each stands. */
export function StudentPlaceProposals() {
  const [enrollmentId, setEnrollmentId] = useState<number | null>(null);
  const [placed, setPlaced] = useState(false);
  const [items, setItems] = useState<Proposal[] | null>(null);
  const [editing, setEditing] = useState<Proposal | "new" | null>(null);
  const [withdrawing, setWithdrawing] = useState<Proposal | null>(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api<{ data: { id: number; status: string; current_placement: unknown }[] }>("/enrollments")
      .then(({ data }) => {
        const current = data.find((e) => e.status === "enrolled") ?? null;
        if (!active || !current) return;
        setEnrollmentId(current.id);
        setPlaced(!!current.current_placement);
        return api<{ data: Proposal[] }>(`/enrollments/${current.id}/place-proposals`).then((r) => {
          if (active) setItems(r.data);
        });
      })
      .catch((cause: Error) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, [revision]);
  if (!enrollmentId) return null;
  const open =
    items?.filter((p) => p.status === "submitted" || p.status === "needs_info").length ?? 0;
  if (placed && !items?.length) return null;
  return (
    <Card className="mb-6 p-6">
      <CardTitle
        right={
          !placed && (
            <Button
              size="sm"
              variant="outline"
              disabled={open >= 3}
              onClick={() => setEditing("new")}
            >
              Propose a place
            </Button>
          )
        }
      >
        Your proposed internship places
      </CardTitle>
      <p className="mt-1 text-sm text-muted-foreground">
        Found a company yourself that is not in the Opportunities list? Propose it here.
        {open >= 3 ? " You have 3 proposals waiting, the most allowed." : ""}
      </p>
      <ol className="mt-2 list-decimal space-y-0.5 pl-5 text-sm text-muted-foreground">
        <li>Click Propose a place and fill in the company's name, address and contact person.</li>
        <li>Your coordinator approves it, asks you for more information, or declines it.</li>
        <li>
          If approved, the coordinator arranges the Memorandum of Agreement and a slot with the
          company, then approves your placement. You will see each step below.
        </li>
      </ol>
      {error && (
        <p role="alert" className="mt-3 text-sm text-brand">
          {error}
        </p>
      )}
      {items && items.length === 0 && (
        <p className="mt-4 text-sm text-muted-foreground">No proposals yet.</p>
      )}
      <ul className="mt-4 space-y-4">
        {items?.map((p) => {
          const [label, tone] = STUDENT_STAGE[p.progress.stage] ?? [p.status, "muted"];
          return (
            <li key={p.id} className="rounded-lg border p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold">{p.company_name}</p>
                  <p className="text-sm text-muted-foreground">{p.city}</p>
                </div>
                <Pill tone={tone}>{label}</Pill>
              </div>
              <Steps stage={p.progress.stage} />
              {p.coordinator_note && (
                <p className="mt-3 rounded-md bg-muted/60 p-3 text-sm">
                  <span className="font-medium">Coordinator: </span>
                  {p.coordinator_note}
                </p>
              )}
              {(p.status === "submitted" || p.status === "needs_info") && (
                <div className="mt-3 flex gap-2">
                  {p.status === "needs_info" && (
                    <Button variant="outline" size="sm" onClick={() => setEditing(p)}>
                      Add information
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => setWithdrawing(p)}>
                    Withdraw
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {editing && (
        <ProposalForm
          enrollmentId={enrollmentId}
          editing={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setRevision((v) => v + 1);
          }}
        />
      )}
      {withdrawing && (
        <ConfirmDialog
          open
          title={`Withdraw ${withdrawing.company_name}?`}
          description="Your coordinator will no longer review this proposal. You can propose it again later."
          confirmLabel="Withdraw"
          onCancel={() => setWithdrawing(null)}
          onConfirm={async () => {
            try {
              await mutate(`/place-proposals/${withdrawing.id}/withdraw`, {});
              toast.success("Proposal withdrawn");
              setWithdrawing(null);
              setRevision((v) => v + 1);
            } catch (cause) {
              toast.error(toFormError(cause, "Could not withdraw.").message);
            }
          }}
        />
      )}
    </Card>
  );
}

/* ───────────────────────── Coordinator ───────────────────────── */

const NEXT_STEP: Record<string, string> = {
  add_host: "Add the company as a host establishment (below), or link it to an existing one.",
  register_agreement:
    "Register the company's Memorandum of Agreement covering this program, in Memorandum of Agreement.",
  create_opportunity:
    "Open a published opportunity with a slot for this program and term, in Opportunities.",
  approve_placement:
    "On this page, approve the student's placement and choose this company's opportunity.",
  placed: "The student is placed here.",
};

function HostStep({ proposal, onDone }: { proposal: Proposal; onDone: () => void }) {
  const [hosts, setHosts] = useState<{ id: number; name: string; city: string }[]>([]);
  const [hostId, setHostId] = useState("");
  const [capacity, setCapacity] = useState("1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    api<{ hosts: { id: number; name: string; city: string }[] }>("/coordinator-imports/reference")
      .then((r) => setHosts(r.hosts))
      .catch(() => setHosts([]));
  }, []);
  const send = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError("");
    try {
      await mutate(`/place-proposals/${proposal.id}/host`, body);
      toast.success("Company linked to a host establishment");
      onDone();
    } catch (cause) {
      const e = toFormError(cause, "Could not save.");
      setError(Object.values(e.fields).flat()[0] ?? e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-3 grid gap-3 rounded-lg bg-muted/40 p-3 text-sm sm:grid-cols-2">
      <div>
        <p className="font-medium">Add as a new host establishment</p>
        <label className="mt-2 block">
          Interns it can take this term
          <input
            type="number"
            min={1}
            max={100}
            value={capacity}
            onChange={(e) => setCapacity(e.target.value)}
            className="mt-1 block w-28 rounded-md border bg-background p-1.5"
          />
        </label>
        <Button
          variant="outline"
          className="mt-2"
          size="sm"
          disabled={busy || !capacity}
          onClick={() => void send({ capacity: Number(capacity) })}
        >
          Add host establishment
        </Button>
      </div>
      <div>
        <p className="font-medium">Or link an existing host</p>
        <Select
          aria-label="Existing host establishment"
          value={hostId}
          onChange={(e) => setHostId(e.target.value)}
          className="mt-2 block w-full rounded-md border bg-background p-1.5"
        >
          <option value="">Choose a host</option>
          {hosts.map((h) => (
            <option key={h.id} value={h.id}>
              {h.name}
              {h.city ? ` · ${h.city}` : ""}
            </option>
          ))}
        </Select>
        <Button
          className="mt-2"
          size="sm"
          variant="outline"
          disabled={busy || !hostId}
          onClick={() => void send({ host_establishment_id: Number(hostId) })}
        >
          Link host
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-brand sm:col-span-2">
          {error}
        </p>
      )}
    </div>
  );
}

/** Coordinator: students' proposed places (decide, then follow the usual steps) and students' interests. */
export function CoordinatorPlaceProposals() {
  const [items, setItems] = useState<Proposal[] | null>(null);
  const [interests, setInterests] = useState<
    {
      enrollment_id: number;
      student: string;
      student_number: string;
      opportunity: string;
      host: string;
      city: string | null;
      expressed_at: string;
    }[]
  >([]);
  const [revision, setRevision] = useState(0);
  const [deciding, setDeciding] = useState<{
    proposal: Proposal;
    decision: "decline" | "needs_info";
  } | null>(null);
  const [note, setNote] = useState("");
  const [tab, setTab] = useState("new");
  const [open, setOpen] = useState<Proposal | null>(null);
  useEffect(() => {
    let active = true;
    Promise.all([
      api<{ data: Proposal[] }>("/place-proposals"),
      api<{ data: typeof interests }>("/opportunity-interests"),
    ])
      .then(([p, i]) => {
        if (!active) return;
        setItems(p.data);
        setInterests(i.data);
      })
      .catch(() => active && setItems([]));
    return () => {
      active = false;
    };
  }, [revision]);
  if (!items) return null;
  const waiting = items.filter((p) => p.status === "submitted");
  const inProgress = items.filter(
    (p) => p.status === "needs_info" || (p.status === "approved" && p.progress.stage !== "placed"),
  );
  const closed = items.filter((p) => !waiting.includes(p) && !inProgress.includes(p));
  const approve = async (p: Proposal) => {
    try {
      await mutate(`/place-proposals/${p.id}/review`, { decision: "approve" });
      toast.success(`${p.company_name} approved`);
      setRevision((v) => v + 1);
    } catch (cause) {
      toast.error(toFormError(cause, "Could not approve.").message);
    }
  };
  const lists: Record<string, Proposal[]> = { new: waiting, progress: inProgress, done: closed };
  const shown = lists[tab] ?? [];
  const stateOf = (
    p: Proposal,
  ): { label: string; tone: "info" | "warn" | "success" | "muted" | "danger" } =>
    p.status === "submitted"
      ? { label: "New", tone: "info" }
      : p.status === "needs_info"
        ? { label: "Waiting for the student", tone: "warn" }
        : p.status === "approved"
          ? p.progress.stage === "placed"
            ? { label: "Placed", tone: "success" }
            : { label: "Approved", tone: "success" }
          : p.status === "declined"
            ? { label: "Declined", tone: "danger" }
            : { label: "Withdrawn", tone: "muted" };
  return (
    <Fold plain title={`Companies proposed by students (${waiting.length + inProgress.length})`}>
      <Card className="mb-6 p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div>
            <h2 className="text-base font-semibold">Places proposed by students</h2>
            <p className="text-xs text-muted-foreground">
              Companies students found themselves (My Internship → Propose a place). Approve, then
              follow the steps until the student is placed.
            </p>
          </div>
          <FilterTabs
            label="Show proposals"
            value={tab}
            onChange={setTab}
            options={[
              ["new", "New", waiting.length],
              ["progress", "In progress", inProgress.length],
              ["done", "Finished", closed.length],
              ["interest", "Interest", interests.length],
            ]}
          />
        </div>
        {tab === "interest" ? (
          <div className="px-5 py-4">
            <p className="mb-2 text-xs text-muted-foreground">
              Students who marked interest in an opportunity you already listed.
            </p>
            {interests.length === 0 ? (
              <p className="text-sm text-muted-foreground">No student has marked interest yet.</p>
            ) : (
              <Paged items={interests} noun="students" perPage={6}>
                {(page) => (
                  <ul className="divide-y divide-border rounded-lg border border-border">
                    {page.map((i, n) => (
                      <li
                        key={n}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
                      >
                        <span className="min-w-0">
                          <span className="font-medium">{i.student}</span>{" "}
                          <span className="text-muted-foreground">({i.student_number})</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {i.opportunity} · {i.host}
                            {i.city ? `, ${i.city}` : ""}
                          </span>
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {new Date(i.expressed_at).toLocaleDateString("en-PH", {
                            month: "short",
                            day: "numeric",
                          })}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Paged>
            )}
          </div>
        ) : shown.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-muted-foreground">
            {tab === "new"
              ? "Nothing new. When a student proposes a place, it appears here."
              : tab === "progress"
                ? "No approved place is waiting for a next step."
                : "No finished or declined proposals yet."}
          </p>
        ) : (
          <div className="px-5 py-4">
            <Paged key={tab} items={shown} noun="proposals" perPage={6}>
              {(page) => (
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {page.map((p) => {
                    const state = stateOf(p);
                    const at = STEP_OF[p.progress.stage] ?? 0;
                    return (
                      <li key={p.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                        <span
                          aria-hidden="true"
                          className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-sm font-semibold text-brand"
                        >
                          {p.company_name.slice(0, 1).toUpperCase()}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold">
                            {p.company_name}
                            <span className="font-normal text-muted-foreground"> · {p.city}</span>
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {p.student.name} ({p.student.student_number}) · {p.program}
                          </span>
                        </span>
                        {p.status === "approved" && (
                          <span
                            className="hidden items-center gap-1 sm:flex"
                            aria-label={`Step ${Math.min(at + 1, 6)} of 6`}
                          >
                            {STEPS.map((step, i) => (
                              <span
                                key={step}
                                title={step}
                                className={
                                  "h-1.5 w-5 rounded-full " +
                                  (i < at ? "bg-success" : i === at ? "bg-brand" : "bg-muted")
                                }
                              />
                            ))}
                          </span>
                        )}
                        <Pill tone={state.tone}>{state.label}</Pill>
                        <Button size="sm" variant="outline" onClick={() => setOpen(p)}>
                          {p.status === "submitted" ? "Review" : "View"}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Paged>
          </div>
        )}
        {open && (
          <ViewModal
            open
            size="lg"
            onClose={() => setOpen(null)}
            title={`${open.company_name} · ${open.city}`}
            description={`Proposed by ${open.student.name} (${open.student.student_number}) · ${open.program} · ${open.term}`}
          >
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <Pill tone={stateOf(open).tone}>{stateOf(open).label}</Pill>
                <span className="text-xs text-muted-foreground">
                  Sent{" "}
                  {new Date(open.created_at).toLocaleDateString("en-PH", {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  })}
                </span>
              </div>
              <div className="rounded-lg border border-border p-3">
                <Details proposal={open} />
              </div>
              {open.coordinator_note && (
                <p className="rounded-lg bg-muted/40 px-3 py-2 text-sm">
                  Your note: {open.coordinator_note}
                </p>
              )}
              {open.status === "approved" && (
                <div className="rounded-lg border border-border p-3">
                  <p className="text-sm font-semibold">Steps until the student is placed</p>
                  <Steps stage={open.progress.stage} />
                  <p className="mt-2 text-sm">
                    <span className="font-medium">Next: </span>
                    {NEXT_STEP[open.progress.stage]}
                    {open.host &&
                      open.progress.stage !== "add_host" &&
                      ` (company: ${open.host.name})`}
                  </p>
                  {open.progress.stage === "add_host" && (
                    <HostStep
                      proposal={open}
                      onDone={() => {
                        setOpen(null);
                        setRevision((v) => v + 1);
                      }}
                    />
                  )}
                </div>
              )}
              {open.status === "submitted" && (
                <div className="flex flex-wrap gap-2 border-t border-border pt-4">
                  <Button
                    onClick={() => {
                      const p = open;
                      setOpen(null);
                      void approve(p);
                    }}
                  >
                    Approve
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setNote("");
                      setDeciding({ proposal: open, decision: "needs_info" });
                      setOpen(null);
                    }}
                  >
                    Ask for more information
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setNote("");
                      setDeciding({ proposal: open, decision: "decline" });
                      setOpen(null);
                    }}
                  >
                    Decline
                  </Button>
                </div>
              )}
            </div>
          </ViewModal>
        )}
        {deciding && (
          <FormModal
            open
            onClose={() => setDeciding(null)}
            title={
              deciding.decision === "decline"
                ? `Decline ${deciding.proposal.company_name}?`
                : `Ask about ${deciding.proposal.company_name}`
            }
            description={
              deciding.decision === "decline"
                ? "The student sees your reason."
                : "Say what the student should add. They can update the proposal and send it again."
            }
            submitLabel={deciding.decision === "decline" ? "Decline" : "Send request"}
            tone={deciding.decision === "decline" ? "danger" : "primary"}
            submitDisabled={note.trim().length < 5}
            onSubmit={async () => {
              try {
                await mutate(`/place-proposals/${deciding.proposal.id}/review`, {
                  decision: deciding.decision,
                  note,
                });
                toast.success(
                  deciding.decision === "decline"
                    ? "Proposal declined"
                    : "Request sent to the student",
                );
                setDeciding(null);
                setRevision((v) => v + 1);
              } catch (cause) {
                toast.error(toFormError(cause, "Could not save.").message);
              }
            }}
          >
            <FormField
              label={deciding.decision === "decline" ? "Reason" : "What is needed"}
              required
            >
              <textarea
                name="note"
                required
                rows={3}
                maxLength={1000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className={inputClass}
              />
            </FormField>
          </FormModal>
        )}
      </Card>
    </Fold>
  );
}
