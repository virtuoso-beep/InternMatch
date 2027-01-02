import { useTermChoice } from "./useSemester";
import { pageRows } from "@/lib/smallScreen";
import { byProgram } from "@/lib/programOrder";
import { AddStudentButton } from "./AddStudent";
import { MoreMenu } from "./MoreMenu";
import { termName, termWithDates } from "@/lib/term";
import { TermSlot, TermTabs } from "./TermBar";
import { Select } from "./Select";
import { useEffect, useState } from "react";
import { ArrowRight, History } from "lucide-react";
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
  PageHeader,
  Row,
  Table,
  Pill,
  statusTone,
  studentName,
} from "./ui";
import { inputClass, selectClass, toFormError, type FormError } from "./formUtils";

import { StudentHistory } from "./StudentHistory";
import { ExtendInternshipDialog, MoveToTermDialog, type MoveCandidate } from "./MoveToTerm";

import { endAfter } from "@/lib/schedule";

/** Filter tab: students who have not recorded their sex in their Profile (male-only and female-only companies). */
const NO_SEX = "Gender not confirmed";
type Enrollment = {
  id: number;
  status: string;
  year_level?: number | null;
  enrolled_on?: string | null;
  target_completion_on?: string | null;
  student: {
    student_number: string;
    /** As recorded by the school; decides male-only and female-only companies. */
    sex?: string | null;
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
export function CoordinatorStudents() {
  const [rows, setRows] = useState<Enrollment[] | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const { period, setPeriod, historyTerm, setHistoryTerm } = useTermChoice();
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
    // Not a placement status: students who have not recorded their sex in their Profile yet.
    NO_SEX,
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
        (option === "All" || (option === NO_SEX ? !r.student.sex : label(r) === option)) &&
        (!term || r.program_term.academic_term.name === term) &&
        (!program || r.program_term.program.code === program) &&
        `${studentName(r.student.user)} ${r.student.student_number} ${r.student.user?.email ?? ""} ${r.program_term.academic_term.name} ${r.current_placement?.host_establishment.name ?? ""}`
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
    ).length;
  const filtered = (rows ?? [])
    .filter(
      (r) =>
        (filter === "All" || (filter === NO_SEX ? !r.student.sex : label(r) === filter)) &&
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
  // The semester is in the page header; it needs a column only when the list mixes several.
  const oneTerm =
    !history && new Set(filtered.map((r) => r.program_term.academic_term.name)).size < 2;
  const pages = Math.max(1, Math.ceil(filtered.length / 20));
  const visible = pageRows(filtered, page, 20);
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
        title="Students"
        subtitle={
          period === "history"
            ? "Students of earlier semesters. Kept for reference and reports."
            : "Click View to see everything about a student."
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
              placeholder: "Search by name, student ID or company",
            }}
            filtered={program || (term ? "One term" : undefined)}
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
          {inviting && (
            <div className="mb-3 flex min-h-9 flex-wrap items-center gap-3 text-sm">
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
              {invited.length > 0 && (
                <ConfirmButton
                  size="sm"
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
                  Send {invited.length} activation {invited.length === 1 ? "link" : "links"}
                </ConfirmButton>
              )}
            </div>
          )}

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
                  "Company",
                  "Internship",
                  "",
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
                      <div className="min-w-0">
                        <button
                          type="button"
                          className="text-left hover:text-brand hover:underline"
                          onClick={() => setSelectedStudent(r.id)}
                        >
                          {studentName(r.student.user)}
                        </button>
                        <span className="block text-xs font-normal text-muted-foreground">
                          {r.student.student_number}
                          {programs.length > 1 && `, ${r.program_term.program.code}`}
                          {!oneTerm &&
                            `, ${r.term_label ?? termName(r.program_term.academic_term)}`}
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
                          </span>
                        )}
                      </div>
                    </td>
                    <td>
                      {r.current_placement?.host_establishment.name ??
                        r.finished_placement?.host_establishment.name ?? (
                          <span className="text-muted-foreground">No company yet</span>
                        )}
                    </td>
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
                        <span className="mt-1 block max-w-md text-xs text-muted-foreground">
                          Moved to {r.moved_to_term}
                        </span>
                      ) : r.term_outcome === "not_continuing" ? (
                        <span className="mt-1 block max-w-md text-xs text-muted-foreground">
                          Reason: {r.term_outcome_reason}
                        </span>
                      ) : (
                        r.status_note && (
                          <span
                            title={r.status_note}
                            className="mt-1 line-clamp-1 max-w-xs text-xs text-muted-foreground max-md:line-clamp-none"
                          >
                            {r.status_note}
                          </span>
                        )
                      )}
                    </td>
                    <td>
                      {(() => {
                        const past = history || r.term_ended;
                        const enrolled = r.status === "enrolled";
                        const invited =
                          r.student.user.status === "pending" && !!r.student.user.email;
                        const open = !past && (enrolled || r.status === "withdrawn");
                        const stop = open && enrolled && !r.current_placement;
                        const mistake = open && !r.current_placement;
                        const link = invited && (past || open);
                        return (
                          <div className="flex items-center gap-2 max-md:flex-wrap md:justify-end">
                            {r.needs_extension && r.extend_placement_id && (
                              <Button size="sm" onClick={() => setExtending(r)}>
                                Extend internship
                              </Button>
                            )}
                            {past && r.can_move && (
                              <Button size="sm" onClick={() => setMoving([candidate(r)])}>
                                Move to next term
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setSelectedStudent(r.id)}
                            >
                              View <span className="sr-only">{studentName(r.student.user)}</span>
                            </Button>
                            {(enrolled || link || mistake || (past && r.can_move)) && (
                              <MoreMenu
                                icon
                                size="sm"
                                label={`More for ${studentName(r.student.user)}`}
                              >
                                {enrolled && (
                                  <Button size="sm" variant="outline" onClick={() => setEditing(r)}>
                                    Edit enrollment
                                  </Button>
                                )}
                                {link && (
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
                                {past && r.can_move && (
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
                                )}
                                {stop && (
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
                                {mistake && (
                                  <ReasonButton
                                    size="sm"
                                    title={`Remove ${studentName(r.student.user)}? (added by mistake)`}
                                    description="Only for a student entered by mistake who has done nothing yet: the account was never activated and there are no documents, placement, time logs, endorsement or evaluations. The enrollment is deleted, and the student record and account too when this is their only enrollment, so the Student ID and e-mail can be entered again correctly. Test and real records stay separate. This cannot be undone; it is kept in the audit trail."
                                    label="Reason (for example: wrong Student ID, entered twice)"
                                    minLength={3}
                                    submitLabel="Remove student"
                                    success="Student removed"
                                    onSubmit={(reason) =>
                                      mutate(`/enrollments/${r.id}/remove`, { reason })
                                    }
                                    onDone={() => setRevision((v) => v + 1)}
                                  >
                                    Remove
                                  </ReasonButton>
                                )}
                              </MoreMenu>
                            )}
                          </div>
                        );
                      })()}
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
          <details className="mt-3 text-xs text-muted-foreground">
            <summary className="w-fit cursor-pointer font-medium">What the statuses mean</summary>
            <p className="mt-2">
              Deployed: interning now. Pending approval: a company is proposed. Approved: placed,
              not started yet. Completed: finished all required hours. Incomplete: ended before
              finishing the hours; use Extend internship so the student can finish (they stay in the
              current term until then, even after their own term has ended). Not placed: no company
              yet; the line under it says why (usually documents still waiting for review or
              returned to the student, the same students as on the Requirements page). Withdrawn: no
              longer in the program this term.
              {history &&
                " History is view-only. A student who was not placed can be moved to the next term (Not placed tab: tick students, then Move to next term) or marked Not continuing (graduated, dropped or stopped). Moved: the student continues in the term shown under it."}
            </p>
          </details>
        </>
      }
    </>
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
      sex: record.student.sex ?? "",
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
              sex: value.sex || null,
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
            required
            className={inputClass}
            value={value.year_level}
            onChange={(event) => setValue((v) => ({ ...v, year_level: event.target.value }))}
          />
        </FormField>
        <FormField
          label="Gender"
          helper="As recorded by the school. Male-only and female-only companies accept only students with this filled in."
        >
          <Select
            aria-label="Gender"
            value={value.sex}
            onChange={(event) => setValue((v) => ({ ...v, sex: event.target.value }))}
          >
            <option value="">Not recorded</option>
            <option value="male">Male</option>
            <option value="female">Female</option>
          </Select>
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
