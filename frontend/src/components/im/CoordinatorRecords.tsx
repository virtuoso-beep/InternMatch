import { byProgram } from "@/lib/programOrder";
import { AddStudentButton } from "./AddStudent";
import { termName, termWithDates } from "@/lib/term";
import { TermSlot, TermTabs } from "./TermBar";
import { Select } from "./Select";
import { useEffect, useState } from "react";
import { ArrowRight, History, Search } from "lucide-react";
import { toast } from "sonner";
import { ConfirmButton, ReasonButton } from "./actions";
import { api, mutate, clearApiCache } from "@/lib/api";
import { activationLabel } from "@/lib/activation";
import {
  Button,
  Card,
  FilterTabs,
  ListToolbar,
  ListPager,
  FormField,
  FormGrid,
  FormModal,
  FormSection,
  PageHeader,
  Row,
  Table,
  Pill,
  statusTone,
  formatStatus,
  type Tone,
  formatSimilarity,
  studentName,
} from "./ui";
import { inputClass, selectClass, toFormError, type FormError } from "./formUtils";
import { RecommendationBatch } from "./RecommendationBatch";
import { RankingSummary } from "./RankingSummary";
import { ExcelImportButton } from "./ExcelImportButton";

import { AppLink } from "./ds";
import { StudentHistory } from "./StudentHistory";
import { ExtendInternshipDialog, MoveToTermDialog, type MoveCandidate } from "./MoveToTerm";
import { SimilarityScoreLabel } from "./SimilarityScoreLabel";
import { endAfter } from "@/lib/schedule";

type Enrollment = {
  id: number;
  status: string;
  year_level?: number | null;
  enrolled_on?: string | null;
  target_completion_on?: string | null;
  student: {
    student_number: string;
    user: {
      id: number;
      name: string;
      email: string | null;
      status?: string;
      /** Spec §17A-B: link_sent | activated | expired (absent when no link was ever sent). */
      activation?: string | null;
    };
  };
  program_term: {
    program: { code: string; required_ojt_hours?: number | null };
    academic_term: { name: string };
    monitoring_rules?: { max_daily_hours?: number } | null;
  };
  current_placement: null | { status: string; host_establishment: { name: string } };
  /** A completed or unfinished placement (not "current", but the student is not unplaced either). */
  finished_placement?: null | { status: string; host_establishment: { name: string | null } };
  /** Why the student is not placed (where their documents stand), or the hours an unfinished internship reached. */
  status_note?: string | null;
  /** History: moved to another term, or not continuing (graduated, dropped, stopped), with the reason. */
  term_outcome?: "moved" | "not_continuing" | null;
  term_outcome_reason?: string | null;
  moved_to_term?: string | null;
  moved_from_term?: string | null;
  term_label?: string | null;
  term_ended?: boolean;
  /** The server accepts Move to next term / Not continuing for this record. */
  can_move?: boolean;
  requirements_incomplete?: boolean;
  /** The internship ended before the required hours: advise to extend (the student stays in the current lists). */
  needs_extension?: boolean;
  extend_placement_id?: number;
  hours_left?: number;
};
type ReviewPage = {
  data: Review[];
  last_page: number;
  total?: number;
  counts?: { all: number; unreviewed: number; reviewed: number };
  programs?: string[];
};
type Review = {
  host_name?: string | null;
  opportunity_title?: string | null;
  similarity_score?: number;
  rank?: number;
  past_results?: { rating: number; count: number } | null;
  skills?: { name: string; has: boolean }[];
  distance_km?: number | null;
  available_slots?: number;
  moa_status?: string;
  generation_id?: string;
  generated_at?: string | null;
  id: number;
  student_name: string;
  program: string;
  explanation: string;
  history: { id: number; judgment: string; reason: string; approved_at: string }[];
};

export function CoordinatorStudents() {
  const [rows, setRows] = useState<Enrollment[] | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [period, setPeriod] = useState<"current" | "history">("current");
  const [historyTerm, setHistoryTerm] = useState("");
  // Official holidays, so a calculated Target completion skips them.
  const [holidays, setHolidays] = useState<string[]>([]);
  useEffect(() => {
    api<{ holidays?: string[] }>("/batches")
      .then((value) => setHolidays(value.holidays ?? []))
      .catch(() => setHolidays([]));
  }, []);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All");
  const [term, setTerm] = useState("");
  const [selectedStudent, setSelectedStudent] = useState<number | null>(null);
  const [editing, setEditing] = useState<Enrollment | null>(null);
  const [program, setProgram] = useState("");
  const [sort, setSort] = useState("name");
  const [page, setPage] = useState(1);
  // History: students ticked for Move to next term, and the move dialog.
  const [picked, setPicked] = useState<Set<number>>(new Set());
  // Current term: students ticked to get an activation link (user ids).
  const [invite, setInvite] = useState<Set<number>>(new Set());
  const [moving, setMoving] = useState<MoveCandidate[] | null>(null);
  const [extending, setExtending] = useState<Enrollment | null>(null);
  const history = period === "history";
  useEffect(() => {
    let active = true;
    setError("");
    setPicked(new Set());
    setInvite(new Set());
    // Keep what is on screen until the new results arrive, so nothing jumps.
    api<{ data: Enrollment[] }>(
      period === "history"
        ? `/enrollments?period=history${historyTerm ? `&history_term_id=${historyTerm}` : ""}`
        : "/enrollments",
    )
      .then((r) => {
        if (active) {
          setRows(r.data);
          setPage(1);
        }
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [revision, period, historyTerm]);
  // One status per student, from the placement (Withdrawn when the enrollment was withdrawn).
  const label = (r: Enrollment) =>
    r.needs_extension
      ? "Needs extension"
      : r.term_outcome === "moved"
        ? "Moved"
        : r.term_outcome === "not_continuing"
          ? "Not continuing"
          : r.status === "withdrawn"
            ? "Withdrawn"
            : r.current_placement?.status === "active"
              ? "Deployed"
              : r.current_placement?.status === "pending"
                ? "Pending approval"
                : r.current_placement?.status === "approved"
                  ? "Approved"
                  : r.finished_placement?.status === "completed"
                    ? "Completed"
                    : r.finished_placement?.status === "incomplete"
                      ? "Incomplete"
                      : "Not placed";
  const options = [
    "All",
    "Deployed",
    "Pending approval",
    "Approved",
    "Needs extension",
    "Completed",
    "Incomplete",
    "Not placed",
    "Moved",
    "Not continuing",
    "Withdrawn",
  ];
  // "Not activated first": accounts that need a new link (expired, e-mail failed, never sent), then links still
  // waiting to be used, then activated accounts.
  const activationRank = (r: Enrollment) =>
    r.student.user.status !== "pending"
      ? 3
      : r.student.user.activation === "link_sent"
        ? 2
        : r.student.user.activation === "expired" || r.student.user.activation === "email_failed"
          ? 0
          : 1;
  // Status order for "Sort by status": in progress first, then finished, then not placed.
  const rank = (r: Enrollment) => options.indexOf(label(r));
  const byName = (a: Enrollment, b: Enrollment) =>
    studentName(a.student.user).localeCompare(studentName(b.student.user));
  const programs = [...new Set((rows ?? []).map((r) => r.program_term.program.code))].sort(
    byProgram,
  );
  const terms = [...new Set((rows ?? []).map((r) => r.program_term.academic_term.name))];
  // Counts for the filter bar cover every record (the other filters and the search applied).
  const countOf = (option: string) =>
    (rows ?? []).filter(
      (r) =>
        (option === "All" || label(r) === option) &&
        (!term || r.program_term.academic_term.name === term) &&
        (!program || r.program_term.program.code === program) &&
        `${studentName(r.student.user)} ${r.student.student_number} ${r.student.user?.email ?? ""} ${r.program_term.academic_term.name} ${r.current_placement?.host_establishment.name ?? ""}`
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
    ).length;
  const filtered = (rows ?? [])
    .filter(
      (r) =>
        (filter === "All" || label(r) === filter) &&
        (!term || r.program_term.academic_term.name === term) &&
        (!program || r.program_term.program.code === program) &&
        `${studentName(r.student.user)} ${r.student.student_number} ${r.student.user?.email ?? ""} ${r.program_term.academic_term.name} ${r.current_placement?.host_establishment.name ?? ""}`
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
    )
    .sort((a, b) =>
      sort === "activation"
        ? activationRank(a) - activationRank(b) || byName(a, b)
        : sort === "extension"
          ? Number(Boolean(b.needs_extension)) - Number(Boolean(a.needs_extension)) || byName(a, b)
          : sort === "status"
            ? rank(a) - rank(b) || byName(a, b)
            : sort === "program"
              ? byProgram(a.program_term.program.code, b.program_term.program.code) || byName(a, b)
              : byName(a, b),
    );
  const pages = Math.max(1, Math.ceil(filtered.length / 20));
  const visible = filtered.slice((page - 1) * 20, page * 20);
  // Move to next term: History → Not placed, many students at once.
  const selecting = history && filter === "Not placed";
  const movable = filtered.filter((r) => r.can_move);
  const candidate = (r: Enrollment): MoveCandidate => ({
    id: r.id,
    name: studentName(r.student.user),
    studentNumber: r.student.student_number,
    requirementsIncomplete: Boolean(r.requirements_incomplete),
  });
  const toggle = (id: number) =>
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allPicked = movable.length > 0 && movable.every((r) => picked.has(r.id));
  // Send activation links: students not activated yet, many at once (outside Move to next term).
  const invitable = selecting
    ? []
    : filtered.filter((r) => r.student.user.status === "pending" && !!r.student.user.email);
  const inviting = invitable.length > 0;
  const allInvited = inviting && invitable.every((r) => invite.has(r.student.user.id));
  const toggleInvite = (id: number) =>
    setInvite((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const invited = invitable.filter((r) => invite.has(r.student.user.id));
  const reset = () => {
    setSearch("");
    setFilter("All");
    setTerm("");
    setProgram("");
    setSort("name");
    setPage(1);
  };
  return (
    <>
      <PageHeader
        title="Student profiles"
        subtitle={
          period === "history"
            ? "Students of earlier semesters. Kept for reference and reports."
            : "Students of the current semester in your assigned programs."
        }
        aside={<TermSlot value={period} historyTerm={historyTerm} onHistoryTerm={setHistoryTerm} />}
        action={
          <>
            <TermTabs
              value={period}
              onChange={(value) => {
                setPeriod(value);
                setTerm("");
                setPage(1);
              }}
            />
            <AddStudentButton onAdded={() => setRevision((v) => v + 1)} />
            <ExcelImportButton module="student" onImported={() => setRevision((v) => v + 1)} />
          </>
        }
      />
      {selectedStudent !== null && (
        <StudentHistory enrollment={selectedStudent} onClose={() => setSelectedStudent(null)} />
      )}
      {error && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          {error}{" "}
          <Button size="sm" variant="outline" onClick={() => setRevision((v) => v + 1)}>
            Try again
          </Button>
        </p>
      )}
      {/* The toolbar is drawn straight away; the list fills in below it, so nothing shifts. */}
      {
        <>
          <ListToolbar
            tabs={
              <FilterTabs
                label="Placement status"
                value={filter}
                onChange={(value) => {
                  setFilter(value);
                  setPage(1);
                }}
                options={options.map((option) => [option, option, countOf(option)] as const)}
              />
            }
            search={{
              value: search,
              onChange: (value) => {
                setSearch(value);
                setPage(1);
              },
              placeholder: "Find a name, student ID, email or company",
            }}
          >
            {programs.length > 1 && (
              <Select
                aria-label="Program"
                className={selectClass}
                value={program}
                onChange={(e) => {
                  setProgram(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All programs</option>
                {programs.map((code) => (
                  <option key={code}>{code}</option>
                ))}
              </Select>
            )}
            {period === "current" && terms.length > 1 && (
              <Select
                aria-label="Academic term"
                className={selectClass}
                value={term}
                onChange={(e) => {
                  setTerm(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All terms</option>
                {terms.map((t) => (
                  <option key={t} value={t}>
                    {termWithDates(
                      rows?.find((r) => r.program_term.academic_term.name === t)?.program_term
                        .academic_term,
                    ) || t}
                  </option>
                ))}
              </Select>
            )}
            <Select
              aria-label="Sort by"
              className={selectClass}
              value={sort}
              onChange={(e) => {
                setSort(e.target.value);
                setPage(1);
              }}
            >
              <option value="name">Sort: Name (A to Z)</option>
              <option value="status">Sort: Status</option>
              <option value="extension">Sort: Needs extension first</option>
              <option value="program">Sort: Program, then name</option>
              <option value="activation">Sort: Not activated first</option>
            </Select>
            {(search || filter !== "All" || term || program || sort !== "name") && (
              <Button size="sm" variant="ghost" onClick={reset}>
                Clear
              </Button>
            )}
          </ListToolbar>

          {selecting && movable.length > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card px-4 py-3 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={allPicked}
                  onChange={() =>
                    setPicked(allPicked ? new Set() : new Set(movable.map((r) => r.id)))
                  }
                />
                Select all {movable.length} not placed
              </label>
              <span className="text-muted-foreground">{picked.size} selected</span>
              <Button
                size="sm"
                disabled={picked.size === 0}
                onClick={() => setMoving(movable.filter((r) => picked.has(r.id)).map(candidate))}
              >
                <ArrowRight size={14} aria-hidden="true" />
                Move to next term
              </Button>
            </div>
          )}
          {inviting && (
            <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card px-4 py-3 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={allInvited}
                  onChange={() =>
                    setInvite(
                      allInvited ? new Set() : new Set(invitable.map((r) => r.student.user.id)),
                    )
                  }
                />
                Select all {invitable.length} not activated
              </label>
              <span className="text-muted-foreground">{invited.length} selected</span>
              <ConfirmButton
                size="sm"
                disabled={invited.length === 0}
                title={`Send activation links to ${invited.length} ${invited.length === 1 ? "student" : "students"}?`}
                description={`Each one gets an email with a new one-time link to set a password. Any earlier link stops working. ${invited
                  .slice(0, 5)
                  .map((r) => studentName(r.student.user))
                  .join(", ")}${invited.length > 5 ? ` and ${invited.length - 5} more` : ""}.`}
                confirmLabel="Send links"
                success="Activation links sent"
                onConfirm={async () => {
                  const result = await mutate<{
                    data: { sent: number; skipped: { name: string; reason: string }[] };
                  }>(
                    "/users/activation",
                    { user_ids: invited.map((r) => r.student.user.id) },
                    "POST",
                  );
                  if (result.data.skipped.length > 0)
                    toast.warning(
                      `${result.data.sent} sent. Not sent: ${result.data.skipped
                        .map((x) => `${x.name} (${x.reason})`)
                        .join(", ")}.`,
                    );
                }}
                onDone={() => setRevision((v) => v + 1)}
              >
                Send activation links
              </ConfirmButton>
            </div>
          )}
          <Card>
            {visible.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {!rows
                  ? "Loading students…"
                  : rows.length
                    ? "No students match these filters."
                    : "No enrollment records in your assigned programs."}{" "}
                {!!rows?.length && (
                  <button
                    type="button"
                    className="font-semibold text-brand hover:underline"
                    onClick={reset}
                  >
                    Show all students
                  </button>
                )}
              </p>
            ) : (
              <Table
                head={[
                  ...(selecting || inviting
                    ? [
                        <span key="pick" className="sr-only">
                          Select
                        </span>,
                      ]
                    : []),
                  "Student",
                  "Program",
                  "Academic term",
                  "Status",
                  "Host establishment",
                  "Actions",
                ]}
              >
                {visible.map((r) => (
                  <Row key={r.id}>
                    {inviting && (
                      <td className="w-8">
                        {r.student.user.status === "pending" && !!r.student.user.email && (
                          <input
                            type="checkbox"
                            aria-label={`Select ${studentName(r.student.user)} for an activation link`}
                            checked={invite.has(r.student.user.id)}
                            onChange={() => toggleInvite(r.student.user.id)}
                          />
                        )}
                      </td>
                    )}
                    {selecting && (
                      <td className="w-8">
                        {r.can_move && (
                          <input
                            type="checkbox"
                            aria-label={`Select ${studentName(r.student.user)}`}
                            checked={picked.has(r.id)}
                            onChange={() => toggle(r.id)}
                          />
                        )}
                      </td>
                    )}
                    <td className="font-semibold">
                      <button
                        className="text-brand underline"
                        onClick={() => setSelectedStudent(r.id)}
                      >
                        {studentName(r.student.user)}
                      </button>
                      <span className="block text-xs font-normal text-muted-foreground">
                        {r.student.student_number}
                      </span>
                      {r.requirements_incomplete && label(r) === "Not placed" && (
                        <span className="mt-1 block">
                          <Pill tone="warn">Requirements incomplete</Pill>
                        </span>
                      )}
                      {r.student.user.status === "pending" && (
                        <span className="mt-1 flex flex-wrap items-center gap-2 text-xs font-normal">
                          <Pill tone="warn">
                            {r.student.user.activation
                              ? `Not activated · ${activationLabel(r.student.user.activation)}`
                              : "Not activated"}
                          </Pill>
                          {r.student.user.email && (
                            <ConfirmButton
                              size="sm"
                              title={`${r.student.user.activation ? "Re-send" : "Send"} the activation link to ${studentName(r.student.user)}?`}
                              description={`An email with a one-time activation link goes to ${r.student.user.email}. Any earlier link stops working.`}
                              confirmLabel={
                                r.student.user.activation ? "Re-send link" : "Send link"
                              }
                              success="Activation link sent"
                              onConfirm={() =>
                                mutate(`/users/${r.student.user.id}/activation`, {}, "POST")
                              }
                              onDone={() => setRevision((v) => v + 1)}
                            >
                              {r.student.user.activation
                                ? "Re-send activation link"
                                : "Send activation link"}
                            </ConfirmButton>
                          )}
                        </span>
                      )}
                    </td>
                    <td>{r.program_term.program.code}</td>
                    <td>{r.term_label ?? termName(r.program_term.academic_term)}</td>
                    <td>
                      <Pill
                        tone={statusTone(
                          r.status === "withdrawn"
                            ? "withdrawn"
                            : (r.current_placement?.status ?? r.finished_placement?.status ?? ""),
                        )}
                      >
                        {label(r)}
                      </Pill>
                      {r.term_outcome === "moved" ? (
                        <span className="mt-1 block max-w-64 text-xs text-muted-foreground">
                          Moved to {r.moved_to_term}
                        </span>
                      ) : r.term_outcome === "not_continuing" ? (
                        <span className="mt-1 block max-w-64 text-xs text-muted-foreground">
                          Reason: {r.term_outcome_reason}
                        </span>
                      ) : (
                        r.status_note && (
                          <span className="mt-1 block max-w-64 text-xs text-muted-foreground">
                            {r.status_note}
                          </span>
                        )
                      )}
                    </td>
                    <td>
                      {r.current_placement?.host_establishment.name ??
                        r.finished_placement?.host_establishment.name ??
                        "Not assigned"}
                    </td>
                    <td>
                      {r.needs_extension && r.extend_placement_id && (
                        <div className="mb-2">
                          <Button size="sm" onClick={() => setExtending(r)}>
                            Extend internship
                          </Button>
                        </div>
                      )}
                      {(history || r.term_ended) && (
                        // Past terms are view-only: View, and for a student never placed, Move or Not continuing.
                        <div className="flex flex-wrap gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setSelectedStudent(r.id)}
                          >
                            View
                          </Button>
                          {r.can_move && (
                            <>
                              <Button size="sm" onClick={() => setMoving([candidate(r)])}>
                                Move to next term
                              </Button>
                              <ReasonButton
                                size="sm"
                                tone="primary"
                                title={`${studentName(r.student.user)} is not continuing`}
                                description="For a student who graduated, dropped or stopped. The record stays in History as Not continuing, with your reason. It is not moved to another term."
                                label="Reason (for example: graduated, dropped, stopped)"
                                minLength={3}
                                submitLabel="Mark as not continuing"
                                success="Marked as not continuing"
                                onSubmit={(reason) =>
                                  mutate(`/enrollments/${r.id}/not-continuing`, { reason })
                                }
                                onDone={() => setRevision((v) => v + 1)}
                              >
                                Not continuing
                              </ReasonButton>
                            </>
                          )}
                        </div>
                      )}
                      {!history && !r.term_ended && r.status === "enrolled" && (
                        <div className="flex flex-wrap gap-2">
                          <Button size="sm" variant="outline" onClick={() => setEditing(r)}>
                            Edit enrollment
                          </Button>
                          {!r.current_placement && (
                            <ReasonButton
                              size="sm"
                              title={`Withdraw ${studentName(r.student.user)} from ${r.program_term.program.code} · ${termName(r.program_term.academic_term)}`}
                              description="The enrollment becomes withdrawn. Its records and audit history are kept. Only students with no placement history can be withdrawn."
                              submitLabel="Withdraw"
                              success="Enrollment withdrawn"
                              onSubmit={(reason) =>
                                mutate(`/enrollments/${r.id}/withdraw`, { reason })
                              }
                              onDone={() => setRevision((v) => v + 1)}
                            >
                              Withdraw
                            </ReasonButton>
                          )}
                        </div>
                      )}
                    </td>
                  </Row>
                ))}
              </Table>
            )}
          </Card>
          {extending?.extend_placement_id && (
            <ExtendInternshipDialog
              placementId={extending.extend_placement_id}
              name={studentName(extending.student.user)}
              hoursLeft={extending.hours_left ?? 0}
              holidays={holidays}
              onClose={() => setExtending(null)}
              onDone={() => {
                setExtending(null);
                clearApiCache();
                setRevision((v) => v + 1);
              }}
            />
          )}
          {moving && (
            <MoveToTermDialog
              students={moving}
              onClose={() => setMoving(null)}
              onDone={() => {
                setMoving(null);
                setPicked(new Set());
                clearApiCache();
                setRevision((v) => v + 1);
              }}
            />
          )}
          {editing && (
            <EnrollmentEditor
              record={editing}
              holidays={holidays}
              onClose={() => setEditing(null)}
              onSaved={() => {
                setEditing(null);
                setRevision((v) => v + 1);
              }}
            />
          )}
          <ListPager
            page={page}
            lastPage={pages}
            total={filtered.length}
            perPage={20}
            noun="students"
            onPage={setPage}
          />
          <p className="mt-3 text-xs text-muted-foreground">
            Deployed: interning now. Pending approval: a company is proposed. Approved: placed, not
            started yet. Completed: finished all required hours. Incomplete: ended before finishing
            the hours; use Extend internship so the student can finish (they stay in the current
            term until then, even after their own term has ended). Not placed: no company yet; the
            line under it says why (usually documents still waiting for review or returned to the
            student, the same students as on the Requirements page). Withdrawn: no longer in the
            program this term.
            {history &&
              " History is view-only. A student who was not placed can be moved to the next term (Not placed tab: tick students, then Move to next term) or marked Not continuing (graduated, dropped or stopped). Moved: the student continues in the term shown under it."}
          </p>
        </>
      }
    </>
  );
}
export function CoordinatorRecommendations() {
  // Opens on what still needs your review.
  const [reviewStatus, setReviewStatus] = useState("unreviewed");
  const [reviewPeriod, setReviewPeriod] = useState<"current" | "history">("current");
  const [reviewTerm, setReviewTerm] = useState("");
  const [notice, setNotice] = useState("");
  const [data, setData] = useState<ReviewPage | null>(null);
  const [page, setPage] = useState(1),
    [revision, setRevision] = useState(0),
    [error, setError] = useState("");
  const [search, setSearch] = useState(""),
    [program, setProgram] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  // Quick review: the judgment chosen on the row, so the dialog opens with it (and a suggested reason) filled in.
  const [quick, setQuick] = useState<"suitable" | "unsuitable" | "uncertain" | null>(null);
  // Typing waits a moment before searching, so each key press does not start a request.
  const [term, setTerm] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => {
      setTerm(search.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [search]);
  // Tabs, search and program are applied by the server to every recommendation, not only this page.
  useEffect(() => {
    let active = true;
    setError("");
    setSelected(null);
    const params = new URLSearchParams({ page: String(page) });
    if (reviewStatus) params.set("status", reviewStatus);
    if (reviewPeriod === "history") params.set("period", "history");
    if (reviewPeriod === "history" && reviewTerm) params.set("history_term_id", reviewTerm);
    if (term) params.set("search", term);
    if (program) params.set("program", program);
    api<ReviewPage>(`/recommendation-reviews?${params}`)
      .then((value) => {
        if (active) setData(value);
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message);
      });
    return () => {
      active = false;
    };
  }, [page, revision, reviewStatus, term, program, reviewPeriod, reviewTerm]);
  const rows = data?.data ?? [];
  const reviewed = (r: Review) => r.history.length > 0;
  const programs = data?.programs ?? [...new Set(rows.map((r) => r.program))];
  const visible = rows;
  // One block per student: students with something to review first, then each student's matches by score.
  const groups = [...new Set(visible.map((r) => r.student_name))]
    .map((name) => ({
      name,
      items: visible
        .filter((r) => r.student_name === name)
        .sort(
          (x, y) =>
            (x.rank ?? 999) - (y.rank ?? 999) ||
            Number(y.similarity_score ?? 0) - Number(x.similarity_score ?? 0),
        ),
    }))
    .sort(
      (x, y) =>
        Number(x.items.every(reviewed)) - Number(y.items.every(reviewed)) ||
        x.name.localeCompare(y.name),
    );
  const record = rows.find((r) => r.id === selected);
  // Each student shows the top three matches; the rest open with "Show more".
  const [expanded, setExpanded] = useState<string[]>([]);
  const shown = (group: { name: string; items: Review[] }) =>
    expanded.includes(group.name) ? group.items : group.items.slice(0, SHOWN_MATCHES);
  const toggle = (name: string) =>
    setExpanded((value) =>
      value.includes(name) ? value.filter((n) => n !== name) : [...value, name],
    );
  const moreButton = (group: { name: string; items: Review[] }) =>
    group.items.length > SHOWN_MATCHES && (
      <button
        type="button"
        className="text-xs font-semibold text-brand hover:underline"
        aria-expanded={expanded.includes(group.name)}
        onClick={() => toggle(group.name)}
      >
        {expanded.includes(group.name)
          ? "Show fewer"
          : `Show ${group.items.length - SHOWN_MATCHES} more ${group.items.length - SHOWN_MATCHES === 1 ? "match" : "matches"}`}
      </button>
    );
  const status = (r: Review) => {
    const last = r.history[r.history.length - 1];
    return last ? (
      <Pill tone={JUDGMENT_TONE[last.judgment] ?? "muted"}>{formatStatus(last.judgment)}</Pill>
    ) : (
      <Pill tone="warn">Needs review</Pill>
    );
  };
  const reviewButton = (r: Review) =>
    r.history.length ? (
      <Button
        size="sm"
        variant="ghost"
        aria-label={`Open recommendation #${r.id}`}
        onClick={() => {
          setQuick(null);
          setSelected(r.id);
        }}
      >
        Open
      </Button>
    ) : (
      <span
        className="inline-flex gap-1"
        role="group"
        aria-label={`Review recommendation #${r.id}`}
      >
        {(
          [
            ["suitable", "Suitable"],
            ["unsuitable", "Not suitable"],
            ["uncertain", "Unsure"],
          ] as const
        ).map(([value, label]) => (
          <Button
            key={value}
            size="sm"
            variant="outline"
            onClick={() => {
              setQuick(value);
              setSelected(r.id);
            }}
          >
            {label}
          </Button>
        ))}
      </span>
    );
  const filtered = !!(search || program);
  return (
    <>
      <PageHeader
        title="Recommendations"
        subtitle="1. Students get a list of matching companies. 2. You mark each one Suitable, Not suitable or Unsure. 3. You approve placements in Pending Approvals."
        aside={
          <TermSlot
            value={reviewPeriod}
            historyTerm={reviewTerm}
            onHistoryTerm={(value) => {
              setReviewTerm(value);
              setPage(1);
            }}
          />
        }
        action={
          <>
            <TermTabs
              value={reviewPeriod}
              onChange={(value) => {
                setReviewPeriod(value);
                setPage(1);
              }}
            />
            <RecommendationBatch done={() => setRevision((value) => value + 1)} />
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
        <div className="min-w-0 basis-full md:basis-0 md:flex-1">
          <RankingSummary />
        </div>
        <a
          className="inline-flex items-center gap-1 text-sm font-semibold text-brand hover:underline"
          href="/coordinator/approvals"
        >
          Go to pending approvals
          <ArrowRight size={15} aria-hidden="true" />
        </a>
      </div>
      {notice && (
        <p
          role="status"
          className="mb-4 rounded-lg border border-success/30 bg-success-soft px-4 py-2.5 text-sm text-success"
        >
          {notice}
        </p>
      )}
      <ListToolbar
        tabs={
          <FilterTabs
            label="Review status"
            value={reviewStatus}
            onChange={(value) => {
              setReviewStatus(value);
              setPage(1);
            }}
            options={[
              ["unreviewed", "Needs review", data?.counts?.unreviewed],
              ["reviewed", "Reviewed", data?.counts?.reviewed],
              ["", "All", data?.counts?.all],
            ]}
          />
        }
        search={{
          value: search,
          onChange: (value) => setSearch(value),
          placeholder: "Find a student, company or opportunity",
        }}
      >
        {programs.length > 1 && (
          <Select
            aria-label="Program"
            className={selectClass}
            value={program}
            onChange={(e) => {
              setProgram(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All programs</option>
            {programs.map((code) => (
              <option key={code}>{code}</option>
            ))}
          </Select>
        )}
        {filtered && (
          <Button
            variant="ghost"
            className="h-9 min-h-0"
            onClick={() => {
              setSearch("");
              setProgram("");
            }}
          >
            Clear
          </Button>
        )}
      </ListToolbar>
      <Card>
        {error ? (
          <p role="alert" className="py-6 text-sm">
            {error} <Button onClick={() => setRevision((v) => v + 1)}>Try again</Button>
          </p>
        ) : !data ? (
          <p role="status" className="py-10 text-center text-sm text-muted-foreground">
            Loading recommendations…
          </p>
        ) : !groups.length ? (
          <div className="py-10 text-center">
            <p className="font-medium">
              {data.counts?.all || reviewStatus
                ? "No recommendations match these filters."
                : "No recommendations yet."}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {data.counts?.all || reviewStatus
                ? "Try another tab or clear the search."
                : "Use Regenerate batch to create recommendations for your students."}
            </p>
          </div>
        ) : (
          <>
            {/* Phones: one card per student. */}
            <ul className="space-y-3 md:hidden">
              {groups.map((group) => (
                <li key={group.name} className="rounded-lg border">
                  <div className="border-b bg-muted/30 px-3 py-2">
                    <p className="font-semibold">{group.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {group.items[0]?.program} · {group.items.length}{" "}
                      {group.items.length === 1 ? "match" : "matches"}
                    </p>
                  </div>
                  <ul className="divide-y">
                    {shown(group).map((r) => (
                      <li key={r.id} className="flex items-start justify-between gap-3 px-3 py-2.5">
                        <div className="min-w-0 text-sm">
                          <p className="font-medium">{r.host_name ?? "Company not recorded"}</p>
                          <p className="text-xs text-muted-foreground">{r.opportunity_title}</p>
                          <SkillFit skills={r.skills} />
                          <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                            Score{" "}
                            <span className="font-semibold text-foreground">
                              {formatSimilarity(r.similarity_score)}
                            </span>{" "}
                            ·{" "}
                            {r.distance_km == null
                              ? "distance unknown"
                              : `${r.distance_km.toFixed(1)} km`}{" "}
                            {r.past_results
                              ? `· past results ${r.past_results.rating.toFixed(2)} of 5 `
                              : ""}
                            · {r.available_slots ?? "—"} slots · Memorandum of Agreement{" "}
                            {r.moa_status ?? "unknown"}
                          </p>
                          <div className="mt-1.5">{status(r)}</div>
                        </div>
                        {reviewButton(r)}
                      </li>
                    ))}
                  </ul>
                  {group.items.length > SHOWN_MATCHES && (
                    <div className="border-t px-3 py-2">{moreButton(group)}</div>
                  )}
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[760px] text-sm">
                <thead>
                  <tr className="border-b text-left text-xs font-semibold text-muted-foreground">
                    <th scope="col" className="pr-4 pb-2.5">
                      Student
                    </th>
                    <th scope="col" className="pr-4 pb-2.5">
                      Recommended placement
                    </th>
                    <th scope="col" className="pr-4 pb-2.5 text-right">
                      <SimilarityScoreLabel />
                    </th>
                    <th scope="col" className="pr-4 pb-2.5 text-right">
                      Distance
                    </th>
                    <th scope="col" className="pr-4 pb-2.5">
                      Slots · Agreement
                    </th>
                    <th scope="col" className="pr-4 pb-2.5">
                      Status
                    </th>
                    <th scope="col" className="pb-2.5">
                      <span className="sr-only">Action</span>
                    </th>
                  </tr>
                </thead>
                {groups.map((group) => (
                  <tbody key={group.name} className="border-b last:border-0">
                    {shown(group).map((r, index) => {
                      return (
                        <tr key={r.id} className="transition-colors hover:bg-muted/40">
                          <td className="py-2 pr-4 align-top">
                            {index === 0 && (
                              <>
                                <p className="font-semibold">{r.student_name}</p>
                                <p className="text-xs text-muted-foreground">
                                  {r.program} · {group.items.length}{" "}
                                  {group.items.length === 1 ? "match" : "matches"}
                                </p>
                              </>
                            )}
                          </td>
                          <td className="py-2 pr-4 align-top">
                            <p className="font-medium">{r.host_name ?? "Company not recorded"}</p>
                            <p className="text-xs text-muted-foreground">{r.opportunity_title}</p>
                            <SkillFit skills={r.skills} />
                            {r.past_results ? (
                              <p className="text-xs text-muted-foreground">
                                Past results {r.past_results.rating.toFixed(2)} of 5
                              </p>
                            ) : null}
                          </td>
                          <td className="py-2 pr-4 text-right align-top font-semibold tabular-nums">
                            {formatSimilarity(r.similarity_score)}
                          </td>
                          <td className="py-2 pr-4 text-right align-top whitespace-nowrap tabular-nums text-muted-foreground">
                            {r.distance_km == null ? "Unknown" : `${r.distance_km.toFixed(1)} km`}
                          </td>
                          <td className="py-2 pr-4 align-top whitespace-nowrap text-muted-foreground">
                            {r.available_slots ?? "—"} slots ·{" "}
                            {r.moa_status === "active"
                              ? "valid agreement"
                              : r.moa_status
                                ? `agreement ${r.moa_status}`
                                : "agreement unknown"}
                          </td>
                          <td className="py-2 pr-4 align-top whitespace-nowrap">{status(r)}</td>
                          <td className="py-2 text-right align-top">{reviewButton(r)}</td>
                        </tr>
                      );
                    })}
                    {group.items.length > SHOWN_MATCHES && (
                      <tr>
                        <td />
                        <td colSpan={6} className="pb-2.5">
                          {moreButton(group)}
                        </td>
                      </tr>
                    )}
                  </tbody>
                ))}
              </table>
            </div>
          </>
        )}
        {data && (
          <ListPager
            page={page}
            lastPage={data.last_page}
            total={data.total}
            perPage={30}
            noun="recommendations"
            onPage={setPage}
          />
        )}
      </Card>
      <p className="mt-3 text-xs text-muted-foreground">
        The score shows how closely the student's skills match the opportunity (0 to 1). It is not a
        chance of being placed. Distance is a straight line. Slots and Memorandum of Agreement are
        as of when the list was made.
      </p>
      {record && (
        <RecommendationReview
          key={`${record.id}-${quick ?? ""}`}
          record={record}
          initial={quick}
          close={() => setSelected(null)}
          saved={() => {
            setNotice(
              "Judgment saved. Placement approval remains a separate action in Pending approvals.",
            );
            setRevision((v) => v + 1);
          }}
        />
      )}
    </>
  );
}

const SHOWN_MATCHES = 3;
const JUDGMENT_TONE: Record<string, Tone> = {
  suitable: "success",
  unsuitable: "danger",
  uncertain: "info",
};

const SUGGESTED_REASON: Record<string, string> = {
  suitable: "Suitable: the student's skills and location fit this internship.",
  unsuitable: "Not suitable: the internship does not fit the student's skills or location.",
  uncertain: "Unsure: more information is needed before deciding.",
};

function RecommendationReview({
  record,
  saved,
  close,
  initial = null,
}: {
  record: Review;
  saved: () => void;
  close: () => void;
  /** Chosen on the row (quick review): preselected, with a suggested reason you can edit. */
  initial?: "suitable" | "unsuitable" | "uncertain" | null;
}) {
  const fields = record.explanation
    .split("\n")
    .map((line) => {
      const split = line.indexOf(":");
      return split < 0 ? null : [line.slice(0, split).trim(), line.slice(split + 1).trim()];
    })
    .filter((field): field is string[] => !!field);
  const keyFields = fields.filter(([key]) =>
    [
      "Opportunity",
      "Host",
      "Straight-line distance",
      "Available slots at generation",
      "Agreement status at generation",
      "Tasks",
    ].includes(key ?? ""),
  );
  const [judgment, setJudgment] = useState<string>(initial ?? "uncertain"),
    [reason, setReason] = useState(initial ? (SUGGESTED_REASON[initial] ?? "") : ""),
    [confirm, setConfirm] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<FormError | null>(null);
  return (
    <FormModal
      open
      size="lg"
      onClose={close}
      title={`Review recommendation for ${record.student_name}`}
      description={record.program}
      submitLabel="Save judgment"
      busy={busy}
      submitDisabled={!confirm || reason.trim().length < 10}
      error={error}
      onSubmit={async () => {
        setBusy(true);
        setError(null);
        try {
          await mutate(`/recommendation-reviews/${record.id}`, {
            judgment,
            reason: reason.trim(),
            confirm,
          });
          saved();
          toast.success("Judgment saved");
        } catch (cause) {
          setError(toFormError(cause, "Unable to save judgment."));
        } finally {
          setBusy(false);
        }
      }}
    >
      <FormSection title="Recommended placement">
        {keyFields.length > 0 && (
          <dl className="grid gap-x-6 gap-y-3 rounded-xl bg-muted/40 p-4 sm:grid-cols-2">
            {keyFields.map(([key, value]) => (
              <div key={key} className={key === "Tasks" ? "sm:col-span-2" : ""}>
                <dt className="text-xs text-muted-foreground">
                  {key === "Available slots at generation"
                    ? "Slots when generated"
                    : key === "Agreement status at generation"
                      ? "Memorandum of Agreement when generated"
                      : key}
                </dt>
                <dd className="mt-1 break-words text-sm font-medium">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer text-sm font-medium">Full match explanation</summary>
          <p className="mt-3 whitespace-pre-wrap break-words text-sm text-muted-foreground">
            {record.explanation || "No explanation recorded."}
          </p>
        </details>
        <p className="text-xs text-muted-foreground">
          Saved when the list was made. Check current slots and the Memorandum of Agreement before
          approving a placement.
        </p>
      </FormSection>
      <FormSection title="Your judgment">
        <fieldset>
          <legend className="mb-2 text-sm font-medium">
            Is this a good placement for the student? <span className="text-brand">*</span>
          </legend>
          <div className="grid gap-2 sm:grid-cols-3" role="radiogroup">
            {[
              ["suitable", "Suitable", "A good fit for the student."],
              ["unsuitable", "Unsuitable", "Not a good fit."],
              ["uncertain", "Uncertain", "Needs more information."],
            ].map(([value, label, hint]) => (
              <label
                key={value}
                className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm transition-colors ${judgment === value ? "border-brand bg-brand-soft/40" : "hover:bg-muted/50"}`}
              >
                <input
                  type="radio"
                  name="judgment"
                  value={value}
                  disabled={busy}
                  checked={judgment === value}
                  onChange={() => setJudgment(value ?? "uncertain")}
                  className="mt-0.5 accent-[var(--brand)]"
                />
                <span>
                  <span className="block font-medium">{label}</span>
                  <span className="text-xs text-muted-foreground">{hint}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <FormField
          label="Supporting reason"
          required
          helper={`${reason.trim().length} / 5000 characters. Minimum 10.`}
        >
          <textarea
            required
            name="reason"
            disabled={busy}
            minLength={10}
            maxLength={5000}
            className={inputClass}
            rows={4}
            placeholder="Explain why this recommendation is suitable, unsuitable, or needs more information."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </FormField>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            name="confirm"
            required
            disabled={busy}
            className="mt-1"
            checked={confirm}
            onChange={(e) => setConfirm(e.target.checked)}
          />
          I confirm this judgment and its supporting reason.
        </label>
      </FormSection>
      <details className="border-t pt-4">
        <summary className="cursor-pointer text-sm font-semibold">
          Previous reviews ({record.history.length})
        </summary>
        {record.history.length === 0 ? (
          <p className="mt-2 text-sm">No judgments recorded.</p>
        ) : (
          <ul className="mt-2 space-y-2 text-sm">
            {record.history.map((h) => (
              <li key={h.id}>
                <span className="font-semibold capitalize">{h.judgment}</span>
                <p className="whitespace-pre-wrap break-words">{h.reason}</p>
                <time className="text-xs text-muted-foreground">
                  {new Date(h.approved_at).toLocaleString("en-PH", { timeZone: "Asia/Manila" })} ·
                  Manila time
                </time>
              </li>
            ))}
          </ul>
        )}
      </details>
    </FormModal>
  );
}

function EnrollmentEditor({
  record,
  holidays,
  onClose,
  onSaved,
}: {
  record: Enrollment;
  holidays: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  // Target completion fills itself from the start date: the program's required hours at the daily limit,
  // Monday to Friday, skipping official holidays. It follows the start date until the coordinator types a date
  // of their own.
  const hours = record.program_term.program.required_ojt_hours ?? null;
  const perDay = record.program_term.monitoring_rules?.max_daily_hours || 8;
  const planned = (start: string) =>
    hours && start ? endAfter(start, { hours, perDay, holidays }).end : "";
  const [value, setValue] = useState(() => {
    const enrolled = record.enrolled_on?.slice(0, 10) ?? "";
    return {
      year_level: String(record.year_level ?? ""),
      enrolled_on: enrolled,
      target_completion_on: record.target_completion_on?.slice(0, 10) || planned(enrolled),
    };
  });
  // A saved date that differs from the calculation counts as the coordinator's own (kept, with an offer to recalculate).
  const [ownDate, setOwnDate] = useState(
    () =>
      !!record.target_completion_on &&
      record.target_completion_on.slice(0, 10) !== planned(record.enrolled_on?.slice(0, 10) ?? ""),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  return (
    <FormModal
      open
      onClose={onClose}
      title={`Edit enrollment: ${studentName(record.student.user)}`}
      description={`${record.program_term.program.code} · ${termName(record.program_term.academic_term)}. Identity, program and placement are not changed here.`}
      submitLabel="Save changes"
      busy={busy}
      error={error}
      onSubmit={async () => {
        setBusy(true);
        setError(null);
        try {
          await mutate(
            `/enrollments/${record.id}`,
            {
              year_level: Number(value.year_level),
              enrolled_on: value.enrolled_on,
              target_completion_on: value.target_completion_on || null,
            },
            "PATCH",
          );
          onSaved();
          toast.success("Enrollment updated");
        } catch (cause) {
          setError(toFormError(cause, "Unable to update the enrollment."));
        } finally {
          setBusy(false);
        }
      }}
    >
      <FormGrid>
        <FormField label="Year level" required>
          <input
            type="number"
            name="year_level"
            min="1"
            max="10"
            required
            className={inputClass}
            value={value.year_level}
            onChange={(event) => setValue((v) => ({ ...v, year_level: event.target.value }))}
          />
        </FormField>
        <FormField label="Enrolled on" required>
          <input
            type="date"
            name="enrolled_on"
            required
            className={inputClass}
            value={value.enrolled_on}
            onChange={(event) => {
              const enrolled = event.target.value;
              setValue((v) => ({
                ...v,
                enrolled_on: enrolled,
                target_completion_on: ownDate ? v.target_completion_on : planned(enrolled),
              }));
            }}
          />
        </FormField>
        <FormField
          label="Target completion"
          helper={
            hours
              ? `Filled in for you: ${hours} hours at ${perDay} hours a day, Monday to Friday, skipping holidays, from the enrollment date. You can change it.`
              : "Set the program's required hours to fill this in automatically."
          }
        >
          <input
            type="date"
            name="target_completion_on"
            className={inputClass}
            value={value.target_completion_on}
            onChange={(event) => {
              setOwnDate(true);
              setValue((v) => ({ ...v, target_completion_on: event.target.value }));
            }}
          />
          {ownDate && hours && value.enrolled_on && (
            <button
              type="button"
              className="mt-1 text-xs font-semibold text-brand hover:underline"
              onClick={() => {
                setOwnDate(false);
                setValue((v) => ({ ...v, target_completion_on: planned(v.enrolled_on) }));
              }}
            >
              Use the calculated date ({planned(value.enrolled_on)})
            </button>
          )}
        </FormField>
      </FormGrid>
    </FormModal>
  );
}

/** Required versus available skills for one recommendation: how many the student has, and which are missing. */
function SkillFit({ skills }: { skills?: { name: string; has: boolean }[] | undefined }) {
  if (!skills?.length) return null;
  const missing = skills.filter((skill) => !skill.has).map((skill) => skill.name);
  return (
    <p className="text-xs text-muted-foreground">
      Has {skills.length - missing.length} of {skills.length} skills
      {missing.length ? ` · missing: ${missing.join(", ")}` : ""}
    </p>
  );
}
