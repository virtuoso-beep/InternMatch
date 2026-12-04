import { termName, termWithDates } from "@/lib/term";
import { Select } from "./Select";
import { type ReactNode, useEffect, useState } from "react";
import {
  CheckCircle2,
  CircleAlert,
  ClipboardCheck,
  Search,
  Sparkles,
  UserPlus,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { api, mutate } from "@/lib/api";
import {
  Button,
  Card,
  CurrentTerm,
  Field,
  FilterTabs,
  ListToolbar,
  FormField,
  FormGrid,
  Modal,
  PageHeader,
  Pill,
  ViewModal,
  cx,
  formatSimilarity,
  type Tone,
} from "./ui";
import { inputClass, selectClass } from "./formUtils";
import { endAfter, type Plan as SchedulePlan } from "@/lib/schedule";

const PAGE_SIZE = 15;
const STATUS_TABS: Array<[string, string]> = [
  ["pending", "Needs decision"],
  ["nocompany", "No company yet"],
  ["history", "History"],
];
const yearLabel = (y?: number | null) =>
  y ? `${y}${y === 1 ? "st" : y === 2 ? "nd" : y === 3 ? "rd" : "th"} year` : "Year not set";
const STATUS_LABEL: Record<string, [string, Tone]> = {
  pending: ["Needs decision", "warn"],
  approved: ["Approved", "success"],
  rejected: ["Rejected", "danger"],
};

/** Plain words for one PlacementReadiness or batch reason; the full sentence stays as a tooltip. */
function shortReason(reason: string): string {
  if (reason.startsWith("Enrollment is not active")) return "Enrollment not active";
  if (reason.startsWith("Program OJT hours")) return "Program hours not set";
  if (reason.startsWith("BSIT placement requires")) return "Not fourth year";
  if (reason.startsWith("Coordinator academic eligibility")) return "Academic check needed";
  if (reason.includes("already has a current or completed placement")) return "Already placed";
  if (reason.startsWith("No pre-deployment requirements")) return "No requirements set up";
  if (reason.startsWith("Generate current recommendations")) return "No recommendations yet";
  if (reason.startsWith("No eligible recommendation")) return "No open slot at a matching company";
  const pending = reason.match(/^(.+) requires approval or confirmed attendance\.?$/);
  if (pending) return `${pending[1]} not approved`;
  return reason.replace(/\.$/, "");
}
/** A batch item's reason holds several sentences; split them back into reasons. */
const splitReasons = (text: string) =>
  text
    .split(/(?<=\.)\s+/)
    .map((r) => r.trim())
    .filter(Boolean);
const isAcademic = (r: string) => r.startsWith("Coordinator academic eligibility");
const isDocument = (r: string) => / requires approval or confirmed attendance\.?$/.test(r);
const isPlaced = (r: string) => r.includes("already has a current or completed placement");

/** What the coordinator checks in the department's records before a student may be placed. */
const academicChecks = (program?: string) => [
  "Enrolled in the practicum (OJT) course this term",
  "Passed the required subjects (no failing major subject)",
  program === "BSIT" ? "4th year student" : "Right year level for the internship",
];
const ACADEMIC_OK =
  "Checked department records: enrolled in the practicum course, required subjects passed, year level correct.";

function AcademicChecklist({
  ticked,
  onChange,
  busy,
  program,
}: {
  ticked: boolean[];
  onChange: (ticked: boolean[]) => void;
  busy: boolean;
  program?: string | undefined;
}) {
  return (
    <fieldset className="rounded-lg border p-3">
      <legend className="px-1 text-sm font-medium">I checked the department records:</legend>
      <div className="space-y-2">
        {academicChecks(program).map((label, i) => (
          <label key={label} className="flex cursor-pointer items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-[var(--brand)]"
              checked={!!ticked[i]}
              disabled={busy}
              onChange={(e) => onChange(ticked.map((v, j) => (j === i ? e.target.checked : v)))}
            />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** "Needs academic check and 3 documents to approve" style summary. */
function whatIsMissing(reasons: string[]): string {
  const parts: string[] = [];
  if (reasons.some(isAcademic)) parts.push("academic check");
  const docs = reasons.filter(isDocument).length;
  if (docs) parts.push(`${docs} ${docs === 1 ? "document" : "documents"} to approve`);
  for (const r of reasons)
    if (!isAcademic(r) && !isDocument(r) && !isPlaced(r)) parts.push(shortReason(r).toLowerCase());
  if (!parts.length) return "Ready";
  const last = parts.pop();
  return `Needs ${parts.length ? `${parts.join(", ")} and ${last}` : last}`;
}

function Pager({
  label,
  page,
  total,
  onPage,
}: {
  label: string;
  page: number;
  total: number;
  onPage: (page: number) => void;
}) {
  if (total <= PAGE_SIZE) return null;
  const last = Math.ceil(total / PAGE_SIZE);
  return (
    <nav
      aria-label={label}
      className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3 text-sm"
    >
      <p className="text-muted-foreground">
        Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(total, page * PAGE_SIZE)} of {total}
      </p>
      <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous
        </Button>
        <span aria-live="polite">
          Page {page} of {last}
        </span>
        <Button
          size="sm"
          variant="outline"
          disabled={page >= last}
          onClick={() => onPage(page + 1)}
        >
          Next
        </Button>
      </div>
    </nav>
  );
}

type Item = {
  id: number;
  student_name: string;
  student_enrollment_id: number;
  opportunity_id: number | null;
  opportunity_title: string | null;
  host_name: string | null;
  similarity_score: number | null;
  distance_km: number | null;
  reason: string;
  review_status: string;
  review_reason: string | null;
  manual?: boolean;
  year_level?: number | null;
  /** A later batch (or a manual placement) replaced this entry: it is History, not something to decide. */
  superseded?: boolean;
};
type Student = {
  id: number;
  name: string;
  program_term_id: number;
  academic_eligibility_confirmed: boolean | null;
  reasons: string[];
  is_synthetic?: boolean;
  /** Hours already certified at earlier placements, and the program's required hours. */
  hours_done?: number;
  hours_required?: number | null;
};
/** Requirements page filtered to one student (test students need "Include test data"). */
const documentsLink = (name: string, test?: boolean) =>
  `/coordinator/requirements?student=${encodeURIComponent(name)}${test ? "&test=1" : ""}`;
type Opportunity = {
  id: number;
  title: string;
  host_establishment_id: number;
  academic_term_id?: number | null;
  host_name?: string | null;
};
type Data = {
  holidays?: string[];
  cohorts: {
    id: number;
    program: { code: string; required_ojt_hours?: number | null };
    academic_term: { id?: number; name: string; academic_year?: string };
    monitoring_rules?: { max_daily_hours?: number } | null;
  }[];
  students: Student[];
  proposals: {
    id: number;
    program_term_id: number;
    status: string;
    source?: string | null;
    items: Item[];
  }[];
  opportunities: Opportunity[];
  supervisors: { id: number; name: string; host_establishments: { id: number }[] }[];
};
type Outcome = { name: string; ok: boolean; message: string };

/** Runs one request per record, in order, and reports each result (used by the "selected" actions). */
async function runEach<T>(
  list: T[],
  name: (t: T) => string,
  call: (t: T) => Promise<unknown>,
  progress: (done: number) => void,
): Promise<Outcome[]> {
  const out: Outcome[] = [];
  for (const t of list) {
    try {
      await call(t);
      out.push({ name: name(t), ok: true, message: "" });
    } catch (e) {
      out.push({ name: name(t), ok: false, message: e instanceof Error ? e.message : "Failed." });
    }
    progress(out.length);
  }
  return out;
}

function Outcomes({ list }: { list: Outcome[] }) {
  const failed = list.filter((o) => !o.ok);
  return (
    <div className="space-y-3">
      <p className="flex items-center gap-2 font-medium">
        <CheckCircle2 size={18} aria-hidden="true" className="text-success" />
        {list.length - failed.length} of {list.length} done.
      </p>
      {failed.length > 0 && (
        <div className="rounded-lg border border-warn/40 bg-warn-soft p-3 text-sm">
          <p className="mb-1 font-medium">These could not be saved:</p>
          <ul className="space-y-1">
            {failed.map((o) => (
              <li key={o.name}>
                <span className="font-medium">{o.name}</span>: {o.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Opportunity, supervisor, dates and note: shared by "Review placement" and "Place student manually". */
type Choice = {
  opportunity: string;
  supervisor: string;
  start: string;
  end: string;
  note: string;
};
const EMPTY_CHOICE: Choice = { opportunity: "", supervisor: "", start: "", end: "", note: "" };
/** The note is optional; the decision still needs a reason on record, so a plain default is used. */
const noteOr = (note: string, fallback: string) =>
  note.trim().length >= 5 ? note.trim() : fallback;

/** How long the internship lasts: the program's required hours at the daily limit, Monday to Friday. */
type Plan = SchedulePlan | null;

function Dates({
  start,
  end,
  busy,
  plan,
  onChange,
}: {
  start: string;
  end: string;
  busy: boolean;
  plan: Plan;
  onChange: (start: string, end: string) => void;
}) {
  const auto = plan && start ? endAfter(start, plan) : null;
  return (
    <div className="space-y-2">
      <FormGrid>
        <FormField label="Start date" required>
          <input
            className={inputClass}
            type="date"
            value={start}
            disabled={busy}
            onChange={(e) =>
              onChange(
                e.target.value,
                plan && e.target.value ? endAfter(e.target.value, plan).end : end,
              )
            }
          />
        </FormField>
        <FormField label="End date" required>
          <input
            className={inputClass}
            type="date"
            value={end}
            min={start || undefined}
            disabled={busy}
            onChange={(e) => onChange(start, e.target.value)}
          />
        </FormField>
      </FormGrid>
      {start && end && end < start ? (
        <p role="alert" className="text-sm text-destructive">
          The end date must be on or after the start date.
        </p>
      ) : plan ? (
        <p className="text-xs text-muted-foreground">
          {auto && end === auto.end
            ? `End date filled in for you: ${auto.days} working days (${plan.hours} hours at ${plan.perDay} hours a day, Monday to Friday${plan.holidays.length ? ", holidays skipped" : ""}). You can change it.`
            : auto
              ? `Suggested end date: ${auto.end} (${plan.hours} hours at ${plan.perDay} hours a day).`
              : `Pick the start date; the end date is filled in from the program's ${plan.hours} hours.`}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          The program's internship hours are not set, so enter the end date yourself.
        </p>
      )}
    </div>
  );
}

function SupervisorButtons({
  list,
  value,
  busy,
  onChange,
  company,
}: {
  list: Data["supervisors"];
  value: string;
  busy: boolean;
  onChange: (id: string) => void;
  company: string;
}) {
  if (!list.length)
    return (
      <p className="rounded-lg border border-warn/40 bg-warn-soft p-3 text-sm">
        No active supervisor is assigned to {company}. Add one in Host Establishments first.
      </p>
    );
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={`Supervisor at ${company}`}>
      {list.map((s) => {
        const on = String(s.id) === value;
        return (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={busy}
            onClick={() => onChange(String(s.id))}
            className={cx(
              "rounded-lg border px-3.5 py-2 text-sm font-medium",
              on
                ? "border-brand bg-brand text-brand-foreground"
                : "border-input bg-card hover:bg-muted",
            )}
          >
            {s.name}
          </button>
        );
      })}
    </div>
  );
}

function PlacementFields({
  data,
  opportunities,
  value,
  onChange,
  busy,
  plan,
  suggestion,
  notePlaceholder,
}: {
  data: Data;
  opportunities: Opportunity[];
  value: Choice;
  onChange: (value: Choice) => void;
  busy: boolean;
  plan: Plan;
  /** Shown on the company card when the system suggested it. */
  suggestion?: string | undefined;
  notePlaceholder: string;
}) {
  const [find, setFind] = useState("");
  const [changing, setChanging] = useState(!value.opportunity);
  const selected = data.opportunities.find((o) => String(o.id) === value.opportunity);
  const supervisorsHere = selected
    ? data.supervisors.filter((s) =>
        s.host_establishments.some((h) => h.id === selected.host_establishment_id),
      )
    : [];
  // A company with only one supervisor: choose them automatically.
  const only = supervisorsHere.length === 1 ? String(supervisorsHere[0]?.id) : "";
  useEffect(() => {
    if (only && !value.supervisor) onChange({ ...value, supervisor: only });
  }, [only, value, onChange]);
  const term = find.trim().toLowerCase();
  const shown = opportunities.filter((o) =>
    `${o.host_name ?? ""} ${o.title}`.toLowerCase().includes(term),
  );
  const set = (patch: Partial<Choice>) => onChange({ ...value, ...patch });
  return (
    <div className="space-y-5">
      <fieldset>
        <legend className="mb-2 text-sm font-medium">
          Company <span className="text-brand">*</span>
        </legend>
        {selected && !changing ? (
          <div className="flex items-start justify-between gap-3 rounded-lg border border-brand/40 bg-brand-soft/40 p-3 text-sm">
            <div className="min-w-0">
              <p className="font-semibold">{selected.host_name ?? "Company"}</p>
              <p className="text-xs text-muted-foreground">{selected.title}</p>
              {String(selected.id) === value.opportunity && suggestion && (
                <p className="mt-1 text-xs text-muted-foreground">{suggestion}</p>
              )}
            </div>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setChanging(true)}>
              Change
            </Button>
          </div>
        ) : opportunities.length === 0 ? (
          <p className="rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">
            No published opportunity for this term yet. Add one in Opportunities first.
          </p>
        ) : (
          <>
            {opportunities.length > 5 && (
              <div className="relative mb-2">
                <Search
                  size={16}
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
                />
                <input
                  type="search"
                  aria-label="Find a company"
                  placeholder="Find a company"
                  className={inputClass + " pl-9"}
                  value={find}
                  onChange={(e) => setFind(e.target.value)}
                />
              </div>
            )}
            <div
              role="radiogroup"
              aria-label="Opportunity"
              className="max-h-56 divide-y overflow-y-auto rounded-lg border"
            >
              {shown.map((o) => {
                const on = String(o.id) === value.opportunity;
                return (
                  <label
                    key={o.id}
                    className={cx(
                      "flex cursor-pointer items-start gap-3 px-3 py-2.5 text-sm",
                      on ? "bg-brand-soft/50" : "hover:bg-muted/50",
                    )}
                  >
                    <input
                      type="radio"
                      name="opportunity"
                      className="mt-1 accent-[var(--brand)]"
                      checked={on}
                      disabled={busy}
                      onChange={() => {
                        set({ opportunity: String(o.id), supervisor: "" });
                        setChanging(false);
                        setFind("");
                      }}
                    />
                    <span>
                      <span className="block font-medium">{o.host_name ?? "Company"}</span>
                      <span className="text-xs text-muted-foreground">{o.title}</span>
                    </span>
                  </label>
                );
              })}
              {shown.length === 0 && (
                <p className="p-3 text-sm text-muted-foreground">No company matches your search.</p>
              )}
            </div>
            {selected && (
              <button
                type="button"
                className="mt-1.5 text-xs font-semibold text-brand hover:underline"
                onClick={() => setChanging(false)}
              >
                Keep {selected.host_name ?? "the current company"}
              </button>
            )}
          </>
        )}
      </fieldset>
      {selected && (
        <fieldset>
          <legend className="mb-2 text-sm font-medium">
            Supervisor <span className="text-brand">*</span>
          </legend>
          <SupervisorButtons
            list={supervisorsHere}
            value={value.supervisor}
            busy={busy}
            onChange={(supervisor) => set({ supervisor })}
            company={selected.host_name ?? "this company"}
          />
        </fieldset>
      )}
      <Dates
        start={value.start}
        end={value.end}
        busy={busy}
        plan={plan}
        onChange={(start, end) => set({ start, end })}
      />
      <FormField label="Note (optional)" helper="Saved with the decision.">
        <input
          className={inputClass}
          placeholder={notePlaceholder}
          value={value.note}
          disabled={busy}
          onChange={(e) => set({ note: e.target.value })}
          maxLength={2000}
        />
      </FormField>
    </div>
  );
}

const complete = (c: Choice) =>
  !!c.opportunity && !!c.supervisor && !!c.start && !!c.end && c.end >= c.start;

function Step({
  n,
  title,
  text,
  done,
  children,
}: {
  n: number;
  title: string;
  text: ReactNode;
  done?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="flex gap-3 rounded-xl border bg-card p-4">
      <span
        className={cx(
          "flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold",
          done ? "bg-success-soft text-success" : "bg-brand-soft text-brand",
        )}
        aria-hidden="true"
      >
        {n}
      </span>
      <div className="min-w-0 text-sm">
        <p className="font-semibold">{title}</p>
        <div className="mt-0.5 text-muted-foreground">{text}</div>
        {children && <div className="mt-2">{children}</div>}
      </div>
    </div>
  );
}

export function AllocationWorkspace({ studentProposals }: { studentProposals?: ReactNode }) {
  const [data, setData] = useState<Data | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [cohort, setCohort] = useState("");
  const [review, setReview] = useState<Item | null>(null);
  const [rejecting, setRejecting] = useState(false),
    [rejectReason, setRejectReason] = useState("");
  const [choice, setChoice] = useState<Choice>(EMPTY_CHOICE);
  const [manual, setManual] = useState(false),
    [manualStudent, setManualStudent] = useState(""),
    [studentFind, setStudentFind] = useState(""),
    [showNotReady, setShowNotReady] = useState(false);
  const [assessment, setAssessment] = useState<Student | null>(null),
    [eligible, setEligible] = useState(true),
    [assessReason, setAssessReason] = useState("");
  const [detail, setDetail] = useState<Item | null>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("pending");
  const [page, setPage] = useState(1);
  const [eligPage, setEligPage] = useState(1);
  const [eligSearch, setEligSearch] = useState("");
  const [eligFilter, setEligFilter] = useState("not_ready");
  // Selections for the "selected" actions.
  const [picked, setPicked] = useState<number[]>([]);
  const [pickedStudents, setPickedStudents] = useState<number[]>([]);
  // Create proposal batch: "ask" before, then the result.
  const [batchStep, setBatchStep] = useState<"" | "ask" | "done">("");
  // Students who still need placement, and whether their saved recommendations are current.
  const [recStatus, setRecStatus] = useState<
    { id: number; name: string; state: string; reasons: string[] }[] | null
  >(null);
  const [prep, setPrep] = useState<{ done: number; total: number } | null>(null);
  const [batchResult, setBatchResult] = useState<{
    suggested: number;
    total: number;
    why: [string, number][];
  } | null>(null);
  // Approve selected.
  const [bulk, setBulk] = useState(false),
    [bulkSupervisors, setBulkSupervisors] = useState<Record<number, string>>({}),
    [bulkStart, setBulkStart] = useState(""),
    [bulkEnd, setBulkEnd] = useState(""),
    [bulkReason, setBulkReason] = useState("Approved after review.");
  // Academic check for selected.
  const [bulkReview, setBulkReview] = useState(false),
    [bulkReviewReason, setBulkReviewReason] = useState(""),
    [bulkTicks, setBulkTicks] = useState([false, false, false]);
  const [ticks, setTicks] = useState([false, false, false]);
  const [done, setDone] = useState(0),
    [outcomes, setOutcomes] = useState<Outcome[] | null>(null);

  async function load() {
    const next = await api<Data>("/allocation");
    setData(next);
    setCohort((current) => current || String(next.cohorts[0]?.id ?? ""));
    return next;
  }
  useEffect(() => {
    void load().catch((e: Error) => setError(e.message));
  }, []);
  async function perform(action: () => Promise<unknown>, success: string, placed = false) {
    setBusy(true);
    setError("");
    try {
      await action();
      await load();
      closeAll();
      toast.success(
        success,
        placed ? { description: "Next: start the internship in Internship Progress." } : undefined,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save the decision.");
    } finally {
      setBusy(false);
    }
  }
  function closeAll() {
    setReview(null);
    setRejecting(false);
    setRejectReason("");
    setManual(false);
    setAssessment(null);
    setError("");
  }

  const current = data?.cohorts.find((t) => String(t.id) === cohort);
  // A batch belongs to one program, semester and academic year.
  const cohortLabel = current ? `${current.program.code} · ${termName(current.academic_term)}` : "";
  const plan: Plan = current?.program.required_ojt_hours
    ? {
        hours: current.program.required_ojt_hours,
        perDay: current.monitoring_rules?.max_daily_hours || 8,
        holidays: data?.holidays ?? [],
      }
    : null;
  const batchOf = (d: Data | null) =>
    d?.proposals.find((p) => String(p.program_term_id) === cohort && p.source !== "manual");
  const batch = batchOf(data);
  // Every batch and manual placement of this program term: each student's newest entry is current, older
  // ones are History, so a student appears once in the current list however many batches there were.
  const allItems: Item[] =
    data?.proposals
      .filter((p) => String(p.program_term_id) === cohort)
      .flatMap((p) => p.items.map((item) => ({ ...item, manual: p.source === "manual" }))) ?? [];
  // A suggestion left open for a student who has since been placed some other way is not a decision to make.
  const stateOf = (item: Item) =>
    item.review_status === "pending" &&
    !item.host_name &&
    data?.students.find((s) => s.id === item.student_enrollment_id)?.reasons.some(isPlaced)
      ? "placed"
      : item.review_status;
  // Which tab an entry belongs to.
  const tabOf = (item: Item) => {
    const placedNow = stateOf(item) === "placed";
    if (item.superseded || item.review_status === "approved" || placedNow) return "history";
    if (item.review_status === "pending" && item.host_name) return "pending";
    // No company found, or the suggestion was rejected: the student goes into the next batch.
    return data?.students.some((s) => s.id === item.student_enrollment_id)
      ? "nocompany"
      : "history";
  };
  const count = (value: string) => allItems.filter((item) => tabOf(item) === value).length;
  const approvedCount = allItems.filter(
    (i) => i.review_status === "approved" && !i.superseded,
  ).length;
  const term = search.trim().toLowerCase();
  // Students with a suggested company come first; those the system could not place go last.
  const visibleItems = allItems
    .filter(
      (item) =>
        tabOf(item) === status &&
        `${item.student_name} ${item.host_name ?? ""}`.toLowerCase().includes(term),
    )
    // Highest year level first, then by name; History shows the newest first.
    .sort((a, b) =>
      status === "history"
        ? b.id - a.id
        : (b.year_level ?? 0) - (a.year_level ?? 0) || a.student_name.localeCompare(b.student_name),
    );
  const pagedItems = visibleItems.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  // What a student without a company still needs, from today's records (not from when the batch was made).
  const nowMissing = (item: Item) => {
    const live = data?.students.find((s) => s.id === item.student_enrollment_id);
    const reasons = live ? live.reasons : splitReasons(item.reason);
    if (reasons.some(isPlaced)) return "Already placed";
    return reasons.length === 0
      ? "Ready now: create a new batch or place manually"
      : whatIsMissing(reasons);
  };
  const canBulk = (item: Item) =>
    item.review_status === "pending" && !!item.host_name && !item.manual && !item.superseded;
  const waitingWithCompany = allItems.filter(canBulk);
  const pickedItems = allItems.filter((i) => !i.manual && picked.includes(i.id));

  const cohortStudents = data?.students.filter((s) => String(s.program_term_id) === cohort) ?? [];
  const unplaced = cohortStudents.filter((s) => !s.reasons.some(isPlaced));
  const ready = unplaced.filter((s) => s.reasons.length === 0);
  // Reasons every student shares (for example no requirements set up) are shown once, not per row.
  const shared =
    unplaced.length > 1
      ? (unplaced[0]?.reasons ?? []).filter(
          (r) => !isAcademic(r) && !isDocument(r) && unplaced.every((s) => s.reasons.includes(r)),
        )
      : [];
  const needReview = unplaced.filter((s) => s.reasons.some(isAcademic));
  const needDocs = unplaced.filter((s) => s.reasons.some(isDocument));
  const eligTerm = eligSearch.trim().toLowerCase();
  const visibleStudents = cohortStudents.filter(
    (s) =>
      s.name.toLowerCase().includes(eligTerm) &&
      (eligFilter === "all"
        ? true
        : eligFilter === "ready"
          ? s.reasons.length === 0
          : eligFilter === "review"
            ? s.reasons.some(isAcademic) && !s.reasons.some(isPlaced)
            : eligFilter === "documents"
              ? s.reasons.some(isDocument) && !s.reasons.some(isPlaced)
              : eligFilter === "placed"
                ? s.reasons.some(isPlaced)
                : s.reasons.length > 0 && !s.reasons.some(isPlaced)),
  );
  const pagedStudents = visibleStudents.slice((eligPage - 1) * PAGE_SIZE, eligPage * PAGE_SIZE);

  const termOpportunities =
    data?.opportunities.filter(
      (o) =>
        !current?.academic_term.id ||
        o.academic_term_id == null ||
        o.academic_term_id === current.academic_term.id,
    ) ?? [];
  const studentTerm = studentFind.trim().toLowerCase();
  const manualReady = ready.filter((s) => s.name.toLowerCase().includes(studentTerm));
  const manualNotReady = unplaced
    .filter((s) => s.reasons.length > 0)
    .filter((s) => s.name.toLowerCase().includes(studentTerm));
  const chosenStudent = cohortStudents.find((s) => String(s.id) === manualStudent);

  // Approve selected: one supervisor per company (picked automatically when the company has only one).
  const hostOf = (item: Item) =>
    data?.opportunities.find((o) => o.id === item.opportunity_id)?.host_establishment_id ?? 0;
  const supervisorsAt = (host: number) =>
    data?.supervisors.filter((s) => s.host_establishments.some((h) => h.id === host)) ?? [];
  const pickedHosts = [...new Set(pickedItems.map(hostOf))];
  const bulkReady =
    pickedItems.length > 0 &&
    pickedHosts.every((h) => !!bulkSupervisors[h]) &&
    !!bulkStart &&
    !!bulkEnd &&
    bulkEnd >= bulkStart &&
    bulkReason.trim().length >= 5;

  const resetFilters = () => {
    setSearch("");
    setStatus("pending");
    setPage(1);
    setEligPage(1);
    setEligSearch("");
    setEligFilter("not_ready");
    setPicked([]);
    setPickedStudents([]);
  };
  const openManual = () => {
    setManual(true);
    setManualStudent("");
    setStudentFind("");
    setShowNotReady(false);
    setChoice(EMPTY_CHOICE);
    setError("");
  };
  const openBulk = () => {
    const auto: Record<number, string> = {};
    for (const h of pickedHosts) {
      const list = supervisorsAt(h);
      if (list.length === 1 && list[0]) auto[h] = String(list[0].id);
    }
    setBulkSupervisors(auto);
    setBulkStart("");
    setBulkEnd("");
    setDone(0);
    setOutcomes(null);
    setBulk(true);
  };
  async function openBatch() {
    setBatchStep("ask");
    setError("");
    setRecStatus(null);
    try {
      const status = await api<{
        data: { id: number; name: string; state: string; reasons: string[] }[];
      }>(`/program-terms/${cohort}/recommendation-status`);
      setRecStatus(status.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not check the students' recommendations.");
    }
  }
  async function createBatch() {
    setBusy(true);
    setError("");
    try {
      // 1. Bring every student's list up to date (same ranking as always), 10 students per request.
      const update = (recStatus ?? [])
        .filter((r) => r.state === "missing" || r.state === "outdated")
        .map((r) => r.id);
      setPrep({ done: 0, total: update.length });
      for (let i = 0; i < update.length; i += 10) {
        await mutate("/recommendations/batch", { enrollment_ids: update.slice(i, i + 10) });
        setPrep({ done: Math.min(update.length, i + 10), total: update.length });
      }
      // 2. Build the batch from everyone who still needs placement.
      await mutate(`/program-terms/${cohort}/allocation`, {});
      const next = await load();
      const items = batchOf(next)?.items ?? [];
      const missing = new Map<string, number>();
      for (const item of items.filter((i) => !i.opportunity_id))
        for (const r of splitReasons(item.reason))
          if (!isPlaced(r)) {
            const key = isDocument(r) ? "Documents not approved yet" : shortReason(r);
            missing.set(key, (missing.get(key) ?? 0) + 1);
          }
      setBatchResult({
        suggested: items.filter((i) => i.opportunity_id).length,
        total: items.filter((i) => !splitReasons(i.reason).some(isPlaced)).length,
        why: [...missing.entries()].sort((a, b) => b[1] - a[1]),
      });
      setBatchStep("done");
      setPrep(null);
      setStatus("pending");
      setSearch("");
      setPage(1);
      setPicked([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The batch could not be created.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Pending Approvals"
        subtitle="Pick a company for each student, then approve it."
        aside={<CurrentTerm />}
        action={
          <>
            <Button
              variant="outline"
              disabled={busy || !cohort}
              onClick={() => {
                void openBatch();
              }}
            >
              <Sparkles size={16} aria-hidden="true" />
              Create proposal batch
            </Button>
            <Button disabled={busy || !cohort} onClick={openManual}>
              <UserPlus size={16} aria-hidden="true" />
              Place student manually
            </Button>
          </>
        }
      />
      {error && !review && !manual && !assessment && !batchStep && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          {error}
        </p>
      )}
      {!data && !error && (
        <p role="status" className="py-10 text-center text-sm text-muted-foreground">
          Loading…
        </p>
      )}

      {data && (
        <>
          {/* Program and term: text for one, a dropdown (like the others) for several. */}
          <div className="mb-4 text-sm">
            {data.cohorts.length <= 1 ? (
              <p>
                <span className="text-muted-foreground">Program and term: </span>
                <span className="font-semibold">{cohortLabel || "None assigned"}</span>
              </p>
            ) : (
              <label className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground">Program and term</span>
                <Select
                  aria-label="Program and term"
                  className={selectClass + " min-w-64"}
                  value={cohort}
                  disabled={busy}
                  onChange={(event) => {
                    setCohort(event.target.value);
                    resetFilters();
                  }}
                >
                  {data.cohorts.map((t) => (
                    <option key={t.id} value={String(t.id)}>
                      {t.program.code} · {termWithDates(t.academic_term)}
                    </option>
                  ))}
                </Select>
              </label>
            )}
          </div>

          {/* Where things stand, in one line: each number opens its list. */}
          <div className="mb-4 grid grid-cols-2 overflow-hidden rounded-xl border border-border bg-card text-sm sm:grid-cols-4">
            {(
              [
                [
                  "Not ready yet",
                  unplaced.length - ready.length,
                  "#readiness",
                  "Documents or academic check missing",
                ],
                [
                  "No company yet",
                  count("nocompany"),
                  "nocompany",
                  "Use Create proposal batch or Place manually",
                ],
                ["Needs your decision", count("pending"), "pending", "Review, then approve"],
                ["Approved", approvedCount, "history", "Next: start them in Internship Progress"],
              ] as const
            ).map(([label, value, target, hint], index) => (
              <button
                key={label}
                type="button"
                onClick={() => {
                  if (target.startsWith("#")) {
                    document.querySelector(target)?.scrollIntoView({ behavior: "smooth" });
                    return;
                  }
                  setStatus(target);
                  setPage(1);
                }}
                className={cx(
                  "border-border px-4 py-3 text-left transition-colors hover:bg-muted/50",
                  index > 0 && "sm:border-l",
                  index < 2 && "border-b sm:border-b-0",
                )}
              >
                <span className="block text-xs text-muted-foreground">{label}</span>
                <span className="block text-xl font-semibold tabular-nums">{value}</span>
                <span className="block truncate text-xs text-muted-foreground">{hint}</span>
              </button>
            ))}
          </div>

          <Card>
            <h2 className="mb-3 text-base font-semibold">Placements</h2>
            {allItems.length === 0 ? (
              <div className="rounded-lg bg-muted/40 p-6 text-center">
                <p className="font-medium">Nothing here yet</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Click Create proposal batch (the system suggests a company for each ready student)
                  or Place student manually. They will appear here for you to approve.
                </p>
              </div>
            ) : (
              <>
                <ListToolbar
                  tabs={
                    <FilterTabs
                      label="Placement decisions"
                      value={status}
                      onChange={(value) => {
                        setStatus(value);
                        setPage(1);
                      }}
                      options={STATUS_TABS.map(
                        ([value, label]) => [value, label, count(value)] as const,
                      )}
                    />
                  }
                  search={{
                    value: search,
                    onChange: (value) => {
                      setSearch(value);
                      setPage(1);
                    },
                    placeholder: "Find a student or company",
                  }}
                />

                {/* Select several and approve them together. */}
                {status === "pending" && waitingWithCompany.length > 0 && (
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/40 px-3 py-2 text-sm">
                    <label className="flex items-center gap-2 font-medium">
                      <input
                        type="checkbox"
                        className="size-4 accent-[var(--brand)]"
                        checked={
                          waitingWithCompany.length > 0 &&
                          waitingWithCompany.every((i) => picked.includes(i.id))
                        }
                        onChange={(e) =>
                          setPicked(e.target.checked ? waitingWithCompany.map((i) => i.id) : [])
                        }
                      />
                      Select all with a suggested company ({waitingWithCompany.length})
                    </label>
                    <Button size="sm" disabled={busy || !pickedItems.length} onClick={openBulk}>
                      Approve selected ({pickedItems.length})
                    </Button>
                  </div>
                )}

                {visibleItems.length === 0 ? (
                  <div className="rounded-lg bg-muted/40 p-6 text-center">
                    <CheckCircle2
                      size={22}
                      aria-hidden="true"
                      className="mx-auto mb-2 text-success"
                    />
                    <p className="font-medium">
                      {search
                        ? "No students match your search."
                        : status === "pending"
                          ? "Nothing is waiting for a decision."
                          : status === "nocompany"
                            ? "Every student in the list has a company or a decision."
                            : "No earlier decisions yet."}
                    </p>
                  </div>
                ) : (
                  <ul className="divide-y divide-border" aria-label="Proposed placements">
                    {pagedItems.map((item) => {
                      const placedElsewhere = stateOf(item) === "placed";
                      const notReady =
                        item.review_status === "pending" && !item.host_name && !placedElsewhere;
                      const [label, tone] = item.superseded
                        ? ["Replaced by a newer batch", "muted" as Tone]
                        : placedElsewhere
                          ? ["Already placed", "info" as Tone]
                          : notReady
                            ? ["No company yet", "muted" as Tone]
                            : (STATUS_LABEL[item.review_status] ?? [
                                item.review_status,
                                "muted" as Tone,
                              ]);
                      const selectable = canBulk(item);
                      return (
                        <li
                          key={`${item.manual ? "m" : "b"}${item.id}`}
                          className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-2 gap-y-2 py-3 sm:grid-cols-[1.5rem_minmax(0,13rem)_minmax(0,1fr)_auto] sm:items-center sm:gap-x-4"
                        >
                          <span>
                            {selectable && (
                              <input
                                type="checkbox"
                                className="size-4 accent-[var(--brand)]"
                                aria-label={`Select ${item.student_name}`}
                                checked={picked.includes(item.id)}
                                onChange={(e) =>
                                  setPicked((v) =>
                                    e.target.checked
                                      ? [...v, item.id]
                                      : v.filter((x) => x !== item.id),
                                  )
                                }
                              />
                            )}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate font-semibold">{item.student_name}</p>
                            <p className="text-xs text-muted-foreground">
                              {yearLabel(item.year_level)}
                            </p>
                            <Pill tone={tone}>{label}</Pill>
                          </div>
                          <div className="col-start-2 min-w-0 text-sm sm:col-start-auto">
                            {item.host_name ? (
                              <>
                                <p className="truncate font-medium">{item.host_name}</p>
                                <p className="truncate text-xs text-muted-foreground">
                                  {item.opportunity_title}
                                  {item.manual
                                    ? " · Placed manually"
                                    : item.similarity_score !== null
                                      ? ` · Score ${formatSimilarity(item.similarity_score)}${item.distance_km === null ? "" : ` · ${Number(item.distance_km).toFixed(1)} km`}`
                                      : ""}
                                </p>
                              </>
                            ) : (
                              <p className="text-muted-foreground" title={item.reason}>
                                {tabOf(item) === "history"
                                  ? "No company in this batch"
                                  : nowMissing(item)}
                              </p>
                            )}
                          </div>
                          <div className="col-start-2 sm:col-start-auto sm:text-right">
                            {placedElsewhere ? null : item.review_status === "pending" &&
                              !item.superseded ? (
                              <Button
                                size="sm"
                                variant={notReady ? "ghost" : "primary"}
                                disabled={busy}
                                onClick={() => {
                                  setReview(item);
                                  setChoice({
                                    ...EMPTY_CHOICE,
                                    opportunity: String(item.opportunity_id ?? ""),
                                  });
                                  setError("");
                                }}
                              >
                                {notReady ? "Open" : "Review placement"}
                              </Button>
                            ) : (
                              <Button size="sm" variant="outline" onClick={() => setDetail(item)}>
                                View decision
                              </Button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <Pager
                  label="Proposal pages"
                  page={page}
                  total={visibleItems.length}
                  onPage={setPage}
                />
              </>
            )}
          </Card>

          {studentProposals && <div className="mt-5">{studentProposals}</div>}

          {/* Step 1 in detail: who is not ready, and what each still needs. */}
          <Card className="mt-5">
            <div id="readiness" className="scroll-mt-20">
              <h2 className="text-base font-semibold">Students not ready yet</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                A student can be placed when the academic check is done ({needReview.length} to do)
                and all documents are approved ({needDocs.length} waiting).
              </p>
              <details className="mt-2 text-sm">
                <summary className="cursor-pointer font-semibold text-brand">
                  How does this work?
                </summary>
                <ul className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
                  <li className="rounded-lg border p-3">
                    <p className="font-medium">
                      Academic check{" "}
                      <span className="font-normal text-muted-foreground">
                        · {needReview.length} still to do
                      </span>
                    </p>
                    <p className="text-muted-foreground">
                      You look at the department's records and confirm the student may start the
                      internship this term:
                    </p>
                    <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                      {academicChecks(current?.program.code).map((c) => (
                        <li key={c}>{c}</li>
                      ))}
                    </ul>
                    <p className="mt-1 text-muted-foreground">
                      Tick the students below and click Confirm academic check, or use Academic
                      check on one student.
                    </p>
                  </li>
                  <li className="rounded-lg border p-3">
                    <p className="font-medium">
                      Documents approved{" "}
                      <span className="font-normal text-muted-foreground">
                        · {needDocs.length} students waiting
                      </span>
                    </p>
                    <p className="text-muted-foreground">
                      The student uploads them; you approve them on the{" "}
                      <a
                        className="font-semibold text-brand hover:underline"
                        href="/coordinator/requirements"
                      >
                        Requirements
                      </a>{" "}
                      page. The endorsement letter counts here too: you upload it on the
                      Requirements page (button Upload endorsement letter), one letter for many
                      students.
                    </p>
                  </li>
                </ul>
              </details>
              {shared.length > 0 && (
                <div className="mt-3 rounded-lg border border-warn/40 bg-warn-soft p-3 text-sm">
                  <p className="font-semibold">For every student in this program and term:</p>
                  <ul className="mt-1 list-disc pl-5">
                    {shared.map((r) => (
                      <li key={r}>{shortReason(r)}</li>
                    ))}
                  </ul>
                </div>
              )}

              <ListToolbar
                tabs={
                  <FilterTabs
                    label="Eligibility filter"
                    value={eligFilter}
                    onChange={(value) => {
                      setEligFilter(value);
                      setEligPage(1);
                      setPickedStudents([]);
                    }}
                    options={[
                      ["not_ready", "Not ready", unplaced.length - ready.length],
                      ["review", "Needs academic check", needReview.length],
                      ["documents", "Waiting for documents", needDocs.length],
                      ["ready", "Ready", ready.length],
                      ["placed", "Already placed", cohortStudents.length - unplaced.length],
                      ["all", "All", cohortStudents.length],
                    ]}
                  />
                }
                search={{
                  value: eligSearch,
                  onChange: (value) => {
                    setEligSearch(value);
                    setEligPage(1);
                  },
                  placeholder: "Find a student",
                }}
              />

              {(() => {
                const reviewable = visibleStudents.filter(
                  (s) => s.reasons.some(isAcademic) && !s.reasons.some(isPlaced),
                );
                return (
                  reviewable.length > 0 && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/40 px-3 py-2 text-sm">
                      <label className="flex items-center gap-2 font-medium">
                        <input
                          type="checkbox"
                          className="size-4 accent-[var(--brand)]"
                          checked={reviewable.every((s) => pickedStudents.includes(s.id))}
                          onChange={(e) =>
                            setPickedStudents(e.target.checked ? reviewable.map((s) => s.id) : [])
                          }
                        />
                        Select all who need academic check ({reviewable.length})
                      </label>
                      <Button
                        size="sm"
                        disabled={busy || !pickedStudents.length}
                        onClick={() => {
                          setDone(0);
                          setOutcomes(null);
                          setBulkTicks([false, false, false]);
                          setBulkReviewReason("");
                          setBulkReview(true);
                        }}
                      >
                        <ClipboardCheck size={15} aria-hidden="true" />
                        Confirm academic check ({pickedStudents.length})
                      </Button>
                    </div>
                  )
                );
              })()}

              {visibleStudents.length === 0 ? (
                <p className="mt-4 rounded-lg bg-muted/40 p-4 text-center text-sm">
                  No students in this list.
                </p>
              ) : (
                <ul className="mt-2 divide-y divide-border" aria-label="Student eligibility">
                  {pagedStudents.map((student) => {
                    const placed = student.reasons.some(isPlaced);
                    const academicDone = !student.reasons.some(isAcademic);
                    const docs = student.reasons.filter(isDocument);
                    const other = student.reasons.filter(
                      (r) =>
                        !isAcademic(r) && !isDocument(r) && !isPlaced(r) && !shared.includes(r),
                    );
                    return (
                      <li
                        key={student.id}
                        className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-2 gap-y-2 py-3 md:grid-cols-[1.5rem_minmax(0,13rem)_minmax(0,1fr)_auto] md:items-center md:gap-x-4"
                      >
                        <span>
                          {!academicDone && !placed && (
                            <input
                              type="checkbox"
                              className="size-4 accent-[var(--brand)]"
                              aria-label={`Select ${student.name}`}
                              checked={pickedStudents.includes(student.id)}
                              onChange={(e) =>
                                setPickedStudents((v) =>
                                  e.target.checked
                                    ? [...v, student.id]
                                    : v.filter((x) => x !== student.id),
                                )
                              }
                            />
                          )}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-medium">{student.name}</p>
                          {!!student.hours_done && !!student.hours_required && (
                            <p className="text-xs text-warn">
                              Needs{" "}
                              {Math.max(0, student.hours_required - student.hours_done).toFixed(1)}{" "}
                              more hours ({student.hours_done} of {student.hours_required} done)
                            </p>
                          )}
                          {placed ? (
                            <Pill tone="info">Already placed</Pill>
                          ) : student.reasons.length === 0 ? (
                            <Pill tone="success">Ready</Pill>
                          ) : (
                            <Pill tone="warn">Not ready</Pill>
                          )}
                        </div>
                        {placed ? (
                          <span className="col-start-2 md:col-start-auto" />
                        ) : (
                          <ul className="col-start-2 flex flex-wrap gap-x-4 gap-y-1 text-sm md:col-start-auto">
                            <li className="flex items-center gap-1.5">
                              {academicDone ? (
                                <CheckCircle2
                                  size={15}
                                  aria-hidden="true"
                                  className="text-success"
                                />
                              ) : (
                                <XCircle size={15} aria-hidden="true" className="text-warn" />
                              )}
                              Academic check {academicDone ? "done" : "to do"}
                            </li>
                            <li
                              className="flex items-center gap-1.5"
                              title={docs.map(shortReason).join(", ")}
                            >
                              {docs.length === 0 ? (
                                <CheckCircle2
                                  size={15}
                                  aria-hidden="true"
                                  className="text-success"
                                />
                              ) : (
                                <XCircle size={15} aria-hidden="true" className="text-warn" />
                              )}
                              {docs.length === 0 ? (
                                "Documents approved"
                              ) : (
                                <a
                                  href={documentsLink(student.name, student.is_synthetic)}
                                  className="font-medium text-brand underline-offset-2 hover:underline"
                                >
                                  Waiting:{" "}
                                  {docs
                                    .map((r) =>
                                      r.replace(
                                        / requires approval or confirmed attendance\.?$/,
                                        "",
                                      ),
                                    )
                                    .join(", ")}{" "}
                                  · Open documents
                                </a>
                              )}
                            </li>
                            {other.map((r) => (
                              <li key={r} className="flex items-center gap-1.5" title={r}>
                                <CircleAlert size={15} aria-hidden="true" className="text-warn" />
                                {shortReason(r)}
                              </li>
                            ))}
                          </ul>
                        )}
                        <div className="col-start-2 md:col-start-auto md:text-right">
                          {!placed && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => {
                                setAssessment(student);
                                setTicks([false, false, false]);
                                setEligible(student.academic_eligibility_confirmed !== false);
                                setAssessReason("");
                                setError("");
                              }}
                            >
                              Academic check
                            </Button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              <Pager
                label="Eligibility pages"
                page={eligPage}
                total={visibleStudents.length}
                onPage={setEligPage}
              />
            </div>
          </Card>
        </>
      )}

      {/* Create proposal batch: explain first, then show what happened. */}
      <Modal
        open={batchStep !== ""}
        onClose={() => setBatchStep("")}
        size="md"
        dismissible={!busy}
        title={batchStep === "done" ? "Proposal batch created" : "Create proposal batch"}
        description={cohortLabel}
        footer={
          batchStep === "done" ? undefined : (
            <>
              <Button variant="outline" disabled={busy} onClick={() => setBatchStep("")}>
                Cancel
              </Button>
              <Button disabled={busy || ready.length === 0} onClick={() => void createBatch()}>
                {busy ? "Creating…" : "Create proposal batch"}
              </Button>
            </>
          )
        }
      >
        {batchStep === "ask" && (
          <div className="space-y-4 text-sm">
            <p>
              The system looks at every <strong>ready</strong> student and picks the best company
              for them from their recommendations, if that company still has a free slot.
            </p>
            <p>
              Nothing is approved yet. The suggestions appear in the Placements list, where you
              approve them one by one or several at once.
            </p>
            {ready.length === 0 ? (
              <div className="rounded-lg border border-warn/40 bg-warn-soft p-3">
                <p className="font-semibold">No student is ready yet</p>
                <p className="mt-1">
                  So no company can be suggested. First finish step 1: the academic check and the
                  documents. {needReview.length} students still need an academic check and{" "}
                  {needDocs.length} are waiting for documents.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg bg-muted/40 p-3">
                  <p className="text-xs text-muted-foreground">Ready students</p>
                  <p className="text-xl font-semibold tabular-nums">{ready.length}</p>
                </div>
                <div className="rounded-lg bg-muted/40 p-3">
                  <p className="text-xs text-muted-foreground">Not ready (will be skipped)</p>
                  <p className="text-xl font-semibold tabular-nums">
                    {unplaced.length - ready.length}
                  </p>
                </div>
              </div>
            )}
            {recStatus === null ? (
              <p role="status" className="text-xs text-muted-foreground">
                Checking the students' recommendations…
              </p>
            ) : (
              <div className="rounded-lg border p-3">
                <p className="font-semibold">
                  {recStatus.length} {recStatus.length === 1 ? "student needs" : "students need"} a
                  placement in {cohortLabel}
                </p>
                <ul className="mt-1 space-y-0.5 text-muted-foreground">
                  <li>
                    {(() => {
                      const n = recStatus.filter((r) => r.state === "current").length;
                      return `${n} ${n === 1 ? "has" : "have"} current recommendations`;
                    })()}
                  </li>
                  <li>
                    {
                      recStatus.filter((r) => r.state === "missing" || r.state === "outdated")
                        .length
                    }{" "}
                    will get updated recommendations first (same ranking as always)
                  </li>
                  {recStatus.some((r) => r.state === "no_skills") && (
                    <li>
                      {(() => {
                        const n = recStatus.filter((r) => r.state === "no_skills").length;
                        return `${n} ${n === 1 ? "has" : "have"} no skills yet,`;
                      })()}{" "}
                      so they cannot get a company from a batch. Ask them to add skills, or place
                      them manually.
                    </li>
                  )}
                </ul>
                <p className="mt-2 text-xs text-muted-foreground">
                  Internships with no listed skills are included; they are matched on their title,
                  description and tasks. Students already placed or finished are left out.
                </p>
              </div>
            )}
            {prep && (
              <p role="status" className="font-medium">
                Updating recommendations: {prep.done} of {prep.total}…
              </p>
            )}
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
          </div>
        )}
        {batchStep === "done" && batchResult && (
          <div className="space-y-4 text-sm">
            <p className="flex items-start gap-2 text-base">
              <CheckCircle2 size={20} aria-hidden="true" className="mt-0.5 shrink-0 text-success" />
              <span>
                <strong>{batchResult.suggested}</strong> of {batchResult.total} students got a
                suggested company.
              </span>
            </p>
            {batchResult.suggested > 0 && (
              <p>
                They are in the Placements list under <strong>Needs decision</strong>. Click Review
                placement, or tick several and click Approve selected.
              </p>
            )}
            {batchResult.why.length > 0 && (
              <div className="rounded-lg border p-3">
                <p className="font-semibold">
                  {batchResult.total - batchResult.suggested} students did not get a company yet,
                  because:
                </p>
                <ul className="mt-2 space-y-1">
                  {batchResult.why.map(([why, n]) => (
                    <li key={why} className="flex justify-between gap-3">
                      <span>{why}</span>
                      <span className="tabular-nums text-muted-foreground">{n}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-muted-foreground">
                  Fix these in step 1, then create a new batch.
                </p>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Approve several at once */}
      <Modal
        open={bulk}
        onClose={() => {
          setBulk(false);
          if (outcomes) setPicked([]);
        }}
        size="lg"
        dismissible={!busy}
        title={outcomes ? "Approval finished" : `Approve ${pickedItems.length} placements`}
        description={
          outcomes
            ? undefined
            : "Each student goes to their suggested company. Choose a supervisor for each company and the dates."
        }
        footer={
          outcomes ? undefined : (
            <>
              <Button variant="outline" disabled={busy} onClick={() => setBulk(false)}>
                Cancel
              </Button>
              <Button
                disabled={busy || !bulkReady}
                onClick={async () => {
                  setBusy(true);
                  const result = await runEach(
                    pickedItems,
                    (i) => i.student_name,
                    (i) =>
                      mutate(`/allocation-items/${i.id}/decision`, {
                        decision: "approve",
                        opportunity_id: i.opportunity_id,
                        supervisor_id: Number(bulkSupervisors[hostOf(i)]),
                        starts_on: bulkStart,
                        ends_on: bulkEnd,
                        reason: bulkReason.trim(),
                      }),
                    setDone,
                  );
                  setOutcomes(result);
                  await load().catch(() => undefined);
                  setBusy(false);
                }}
              >
                {busy
                  ? `Approving ${done} of ${pickedItems.length}…`
                  : `Approve ${pickedItems.length}`}
              </Button>
            </>
          )
        }
      >
        {outcomes ? (
          <Outcomes list={outcomes} />
        ) : (
          <div className="space-y-5">
            {pickedHosts.map((host) => {
              const students = pickedItems.filter((i) => hostOf(i) === host);
              const company = students[0]?.host_name ?? "Company";
              return (
                <div key={host} className="rounded-lg border p-3">
                  <p className="font-semibold">{company}</p>
                  <p className="mb-2 text-xs text-muted-foreground">
                    {students.map((s) => s.student_name).join(", ")}
                  </p>
                  <p className="mb-1.5 text-sm font-medium">Supervisor</p>
                  <SupervisorButtons
                    list={supervisorsAt(host)}
                    value={bulkSupervisors[host] ?? ""}
                    busy={busy}
                    onChange={(id) => setBulkSupervisors((v) => ({ ...v, [host]: id }))}
                    company={company}
                  />
                </div>
              );
            })}
            <Dates
              start={bulkStart}
              end={bulkEnd}
              busy={busy}
              plan={plan}
              onChange={(s, e) => {
                setBulkStart(s);
                setBulkEnd(e);
              }}
            />
            <FormField label="Reason" required helper="Saved with each decision.">
              <input
                className={inputClass}
                value={bulkReason}
                disabled={busy}
                maxLength={2000}
                onChange={(e) => setBulkReason(e.target.value)}
              />
            </FormField>
            <p className="text-xs text-muted-foreground">
              The usual checks run for each student. If one fails, the others are still approved and
              you will see which one failed and why.
            </p>
          </div>
        )}
      </Modal>

      {/* Academic check for several at once */}
      <Modal
        open={bulkReview}
        onClose={() => {
          setBulkReview(false);
          if (outcomes) setPickedStudents([]);
        }}
        size="md"
        dismissible={!busy}
        title={
          outcomes
            ? "Academic check saved"
            : `Confirm academic check for ${pickedStudents.length} students`
        }
        description={
          outcomes
            ? undefined
            : "Confirm that the department allows these students to take the internship."
        }
        footer={
          outcomes ? undefined : (
            <>
              <Button variant="outline" disabled={busy} onClick={() => setBulkReview(false)}>
                Cancel
              </Button>
              <Button
                disabled={busy || !bulkTicks.every(Boolean)}
                onClick={async () => {
                  setBusy(true);
                  const list = cohortStudents.filter((s) => pickedStudents.includes(s.id));
                  const result = await runEach(
                    list,
                    (s) => s.name,
                    (s) =>
                      mutate(`/enrollments/${s.id}/academic-eligibility`, {
                        eligible: true,
                        reason: noteOr(bulkReviewReason, ACADEMIC_OK),
                      }),
                    setDone,
                  );
                  setOutcomes(result);
                  await load().catch(() => undefined);
                  setBusy(false);
                }}
              >
                {busy ? `Saving ${done} of ${pickedStudents.length}…` : "Confirm"}
              </Button>
            </>
          )
        }
      >
        {outcomes ? (
          <Outcomes list={outcomes} />
        ) : (
          <div className="space-y-4 text-sm">
            <p className="text-muted-foreground">
              {cohortStudents
                .filter((s) => pickedStudents.includes(s.id))
                .map((s) => s.name)
                .join(", ")}
            </p>
            <AcademicChecklist
              ticked={bulkTicks}
              onChange={setBulkTicks}
              busy={busy}
              program={current?.program.code}
            />
            <p className="text-xs text-muted-foreground">
              Tick all three only if they are true for every student listed above. If a student does
              not meet them, untick that student, or use Academic check on that student and choose
              Not allowed.
            </p>
            <FormField label="Note (optional)" helper="Saved with each student's check.">
              <input
                className={inputClass}
                value={bulkReviewReason}
                disabled={busy}
                maxLength={2000}
                placeholder="For example: checked the grade sheet from the registrar."
                onChange={(e) => setBulkReviewReason(e.target.value)}
              />
            </FormField>
          </div>
        )}
      </Modal>

      {/* Review one suggested placement */}
      <Modal
        open={Boolean(review)}
        onClose={closeAll}
        size="md"
        dismissible={!busy}
        isDirty={() => Boolean(choice.start || choice.note.trim() || rejectReason.trim())}
        title={
          rejecting
            ? `Reject the suggestion for ${review?.student_name ?? ""}?`
            : `Place ${review?.student_name ?? ""}`
        }
        description={
          rejecting
            ? "The student stays unplaced and can be placed later."
            : "Check the company, pick the supervisor and the start date, then approve."
        }
        footer={
          rejecting ? (
            <>
              <Button variant="outline" disabled={busy} onClick={() => setRejecting(false)}>
                Back
              </Button>
              <Button
                variant="danger"
                disabled={busy || rejectReason.trim().length < 5}
                onClick={() =>
                  void perform(
                    () =>
                      mutate(`/allocation-items/${review!.id}/decision`, {
                        decision: "reject",
                        reason: rejectReason.trim(),
                      }),
                    "Suggestion rejected",
                  )
                }
              >
                Reject
              </Button>
            </>
          ) : (
            <>
              {review?.host_name && (
                <Button
                  variant="ghost"
                  className="mr-auto"
                  disabled={busy}
                  onClick={() => setRejecting(true)}
                >
                  Reject suggestion
                </Button>
              )}
              <Button variant="outline" disabled={busy} onClick={closeAll}>
                Cancel
              </Button>
              <Button
                disabled={busy || !complete(choice)}
                onClick={() =>
                  void perform(
                    () =>
                      mutate(`/allocation-items/${review!.id}/decision`, {
                        decision: "approve",
                        opportunity_id: Number(choice.opportunity),
                        supervisor_id: Number(choice.supervisor),
                        starts_on: choice.start,
                        ends_on: choice.end,
                        reason: noteOr(choice.note, "Approved after review."),
                      }),
                    "Placement approved",
                    true,
                  )
                }
              >
                Approve placement
              </Button>
            </>
          )
        }
      >
        {review && data && rejecting && (
          <div className="space-y-3">
            <FormField
              label="Why?"
              required
              helper="At least 5 characters. Saved with the decision."
            >
              <textarea
                className={inputClass}
                rows={3}
                placeholder="For example: the company asked for a different student."
                value={rejectReason}
                disabled={busy}
                onChange={(e) => setRejectReason(e.target.value)}
                maxLength={2000}
              />
            </FormField>
            <p className="text-xs text-muted-foreground">
              The student is not notified automatically; tell them through Chat.
            </p>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
        )}
        {review && data && !rejecting && (
          <div className="space-y-5">
            {!review.host_name && (
              <div className="rounded-lg border border-warn/40 bg-warn-soft p-3 text-sm">
                <p className="font-medium">The system could not suggest a company.</p>
                <p className="mt-1">{nowMissing(review)}.</p>
              </div>
            )}
            <PlacementFields
              key={review.id}
              data={data}
              opportunities={termOpportunities}
              value={choice}
              onChange={setChoice}
              busy={busy}
              plan={plan}
              suggestion={
                review.host_name && review.similarity_score !== null
                  ? `Suggested by the system · score ${formatSimilarity(review.similarity_score)}${review.distance_km === null ? "" : ` · ${Number(review.distance_km).toFixed(1)} km away`}`
                  : review.host_name
                    ? "Suggested by the system"
                    : undefined
              }
              notePlaceholder="For example: confirmed with the company."
            />
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
        )}
      </Modal>

      {/* Place a student manually */}
      <Modal
        open={manual}
        onClose={closeAll}
        size="lg"
        dismissible={!busy}
        isDirty={() => Boolean(manualStudent || choice.opportunity || choice.note.trim())}
        title="Place student manually"
        description="Choose the student, company, supervisor and dates. No recommendations needed."
        footer={
          <>
            <Button variant="outline" disabled={busy} onClick={closeAll}>
              Cancel
            </Button>
            <Button
              disabled={busy || !manualStudent || !complete(choice)}
              onClick={() =>
                void perform(
                  () =>
                    mutate(`/enrollments/${manualStudent}/manual-placement`, {
                      opportunity_id: Number(choice.opportunity),
                      supervisor_id: Number(choice.supervisor),
                      starts_on: choice.start,
                      ends_on: choice.end,
                      reason: noteOr(choice.note, "Placed manually by the coordinator."),
                    }),
                  `${chosenStudent?.name ?? "Student"} placed`,
                  true,
                )
              }
            >
              {busy ? "Saving…" : "Place and approve"}
            </Button>
          </>
        }
      >
        {data && (
          <div className="space-y-5">
            <fieldset>
              <legend className="mb-2 text-sm font-medium">
                Student <span className="text-brand">*</span>
              </legend>
              {ready.length === 0 ? (
                <div className="rounded-lg border border-warn/40 bg-warn-soft p-3 text-sm">
                  <p className="font-semibold">No student is ready yet</p>
                  <p className="mt-1">
                    Finish step 1 first (academic check and approved documents). Close this window
                    and see "Step 1: Students who are not ready yet" on the page.
                  </p>
                </div>
              ) : (
                <>
                  <div className="relative mb-2">
                    <Search
                      size={16}
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
                    />
                    <input
                      type="search"
                      aria-label="Find a student"
                      placeholder="Find a student"
                      className={inputClass + " pl-9"}
                      value={studentFind}
                      onChange={(e) => setStudentFind(e.target.value)}
                    />
                  </div>
                  <div
                    role="radiogroup"
                    aria-label="Student"
                    className="max-h-52 divide-y overflow-y-auto rounded-lg border"
                  >
                    {manualReady.length === 0 && (
                      <p className="p-3 text-sm text-muted-foreground">
                        No ready student matches your search.
                      </p>
                    )}
                    {manualReady.map((s) => {
                      const on = String(s.id) === manualStudent;
                      return (
                        <label
                          key={s.id}
                          className={cx(
                            "flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm hover:bg-muted/50",
                            on && "bg-brand-soft/50",
                          )}
                        >
                          <input
                            type="radio"
                            name="student"
                            className="accent-[var(--brand)]"
                            checked={on}
                            disabled={busy}
                            onChange={() => setManualStudent(String(s.id))}
                          />
                          <span className="font-medium">{s.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </>
              )}
              {manualNotReady.length > 0 && (
                <div className="mt-2">
                  <button
                    type="button"
                    className="text-xs font-semibold text-brand hover:underline"
                    aria-expanded={showNotReady}
                    onClick={() => setShowNotReady((v) => !v)}
                  >
                    {showNotReady
                      ? "Hide students who are not ready"
                      : `Why are ${manualNotReady.length} students not listed?`}
                  </button>
                  {showNotReady && (
                    <ul className="mt-2 max-h-40 divide-y overflow-y-auto rounded-lg border bg-muted/20 text-xs">
                      {manualNotReady.map((s) => (
                        <li key={s.id} className="flex justify-between gap-3 px-3 py-2">
                          <span className="font-medium">{s.name}</span>
                          <span className="text-right text-muted-foreground">
                            {whatIsMissing(s.reasons)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </fieldset>
            {ready.length > 0 && (
              <PlacementFields
                data={data}
                opportunities={termOpportunities}
                value={choice}
                onChange={setChoice}
                busy={busy}
                plan={plan}
                notePlaceholder="For example: arranged with the company directly."
              />
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
        )}
      </Modal>

      <ViewModal
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        size="sm"
        title={`Decision for ${detail?.student_name ?? ""}`}
      >
        {detail && (
          <div className="space-y-3">
            <Field
              label="Status"
              value={
                <Pill tone={STATUS_LABEL[detail.review_status]?.[1] ?? "muted"}>
                  {STATUS_LABEL[detail.review_status]?.[0] ?? detail.review_status}
                </Pill>
              }
            />
            <Field
              label="Placement"
              value={`${detail.host_name ?? "No company"}${detail.opportunity_title ? ` · ${detail.opportunity_title}` : ""}`}
            />
            <Field
              label="How"
              value={detail.manual ? "Placed manually" : "Suggested by the system"}
            />
            <Field label="Reason" value={detail.review_reason ?? "No reason recorded."} />
          </div>
        )}
      </ViewModal>

      {/* Academic check for one student */}
      <Modal
        open={Boolean(assessment)}
        onClose={closeAll}
        size="sm"
        dismissible={!busy}
        isDirty={() => Boolean(assessReason.trim())}
        title={`Academic check for ${assessment?.name ?? ""}`}
        description="Check the department's records, then record the result."
        footer={
          <>
            <Button variant="outline" disabled={busy} onClick={closeAll}>
              Cancel
            </Button>
            <Button
              disabled={busy || (eligible ? !ticks.every(Boolean) : assessReason.trim().length < 5)}
              onClick={() =>
                void perform(
                  () =>
                    mutate(`/enrollments/${assessment!.id}/academic-eligibility`, {
                      eligible,
                      reason: eligible ? noteOr(assessReason, ACADEMIC_OK) : assessReason.trim(),
                    }),
                  "Academic check saved",
                )
              }
            >
              Save
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Academic check">
            {(
              [
                [true, "Allowed", "May start the internship."],
                [false, "Not allowed", "Cannot be placed for now."],
              ] as const
            ).map(([value, label, hint]) => (
              <label
                key={label}
                className={cx(
                  "flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm",
                  eligible === value ? "border-brand bg-brand-soft/40" : "hover:bg-muted/50",
                )}
              >
                <input
                  type="radio"
                  name="eligible"
                  className="mt-0.5 accent-[var(--brand)]"
                  checked={eligible === value}
                  onChange={() => setEligible(value)}
                />
                <span>
                  <span className="block font-medium">{label}</span>
                  <span className="text-xs text-muted-foreground">{hint}</span>
                </span>
              </label>
            ))}
          </div>
          {eligible && (
            <AcademicChecklist
              ticked={ticks}
              onChange={setTicks}
              busy={busy}
              program={current?.program.code}
            />
          )}
          <FormField
            label={eligible ? "Note (optional)" : "Why not?"}
            required={!eligible}
            helper={
              eligible ? "Saved with the check." : "At least 5 characters. Saved with the check."
            }
          >
            <textarea
              className={inputClass}
              rows={2}
              placeholder={
                eligible
                  ? "For example: checked the grade sheet from the registrar."
                  : "For example: failing grade in a major subject."
              }
              value={assessReason}
              onChange={(e) => setAssessReason(e.target.value)}
              maxLength={2000}
            />
          </FormField>
          {assessment && error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      </Modal>
    </>
  );
}
