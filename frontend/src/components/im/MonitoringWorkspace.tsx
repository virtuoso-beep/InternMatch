import { useTermChoice } from "./useSemester";
import { Select } from "./Select";
import type { HoursPlan, ThisWeek } from "./HoursPlan";
import { useEffect, useRef, useState } from "react";
import { listApi, api, mutate } from "@/lib/api";
import {
  Button,
  Card,
  CardTitle,
  FormField,
  FormGrid,
  FormModal,
  PageHeader,
  Pill,
  statusTone,
  studentName,
  ListPager,
  type Tone,
  cx,
} from "./ui";
import { CheckCircle2, Flag, Plus } from "lucide-react";
import { toast } from "sonner";
import { useSessionUser } from "./SessionGuard";
import { TermSlot, TermTabs } from "./TermBar";
import { ConfirmButton, ReasonButton } from "./actions";
import { inputClass, toFormError, type FormError } from "./formUtils";
import { EvaluationPanel } from "./EvaluationPanel";
import { InternProgress } from "./SupervisorMonitoring";
import { InternProfile } from "./InternProfile";
import { TimeLogTable } from "./TimeLogTable";
import { Paged } from "./Paged";
import { RotationAreasCard, type AreasDone } from "./RotationAreasCard";
import { FormationNote, type FormationInfo } from "./FormationAttendance";

export type Placement = {
  id: number;
  status: string;
  starts_on: string | null;
  ends_on: string | null;
  host_establishment: { name: string };
  opportunity: { title: string; description?: string | null };
  student_enrollment: {
    student: { student_number?: string; user: { name: string } };
    program_term: { program: { code: string } };
  };
  supervisor: { name: string } | null;
  /** Present when the list was requested with include=progress,evaluations. */
  progress?: Monitoring["progress"];
  evaluations?: { period: string; status: string; weighted_percentage: number | null }[];
  moa?: {
    status: string;
    lifecycle_status?: string;
    expires_on: string;
    effective_on: string;
  } | null;
};
export type Log = {
  id: number;
  time_in: string;
  time_out: string;
  break_minutes: number;
  credited_minutes: number | null;
  status: string;
  notes: string | null;
  dispute_reason?: string | null;
};
export type Journal = {
  id: number;
  week_starts_on: string;
  content: string;
  status: string;
  review_comments?: string | null;
};
export type FinishCheck = {
  hours: { done: boolean; minutes: number; required: number };
  attendance: { done: boolean; disputed: number; pending: number; to_correct: number };
  documents: { done: boolean; missing: string[] };
  supervisor_evaluation: { done: boolean };
  student_evaluation: { done: boolean };
  certified: boolean;
};
export type Monitoring = {
  placement?: {
    status: string;
    /** Why the deployment ended before the required hours (status incomplete). */
    closure_reason?: string | null;
    hours_certified_at?: string | null;
    certified_minutes?: number | null;
    rotation_areas_done?: AreasDone;
  };
  time_logs: Log[];
  /** Program features: one report every 1 or 2 weeks, and the areas the intern must cover. */
  features?: { report_every_weeks: number; rotation_areas: string[] };
  /** Monday formation at UMTC (BSCRIM only). */
  formation?: FormationInfo | null;
  journals: Journal[];
  /** Coordinator: what is still needed to complete the internship; null while it is going on. */
  finish?: FinishCheck | null;
  progress: {
    required_hours: number | null;
    completed_minutes: number;
    remaining_minutes: number | null;
    remaining_days: number | null;
    hours_rule_configured: boolean;
    flags: { code: string; description: string }[];
    method: string;
    /** Hours plan with the batch's settings (every program). */
    plan?: HoursPlan;
    /** This week's station (programs with station rotation). */
    this_week?: ThisWeek | null;
  };
};
const localInput = (value: string) => {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

export function MonitoringWorkspace({
  view = "all",
}: {
  view?: "all" | "interns" | "attendance" | "evaluations";
}) {
  const user = useSessionUser();
  const [result, setResult] = useState<{
    data: Placement[];
    last_page: number;
    total: number;
  } | null>(null);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [detail, setDetail] = useState("Weekly journals");
  // Supervisors: the current term's interns, or earlier ones under History.
  const { period, setPeriod, historyTerm, setHistoryTerm } = useTermChoice();
  const termQuery =
    user.role === "supervisor" && period === "history"
      ? `&period=history${historyTerm ? `&history_term_id=${historyTerm}` : ""}`
      : "";
  useEffect(() => {
    let active = true;
    setError("");
    // Keep what is on screen until the new results arrive, so nothing jumps.
    listApi<{ data: Placement[]; last_page: number; total: number }>(
      `/placements?page=${page}&include=progress,evaluations${termQuery}`,
    )
      .then((value) => {
        if (active) {
          setResult(value);
          setSelected(view === "interns" ? null : (value.data[0]?.id ?? null));
        }
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message);
      });
    return () => {
      active = false;
    };
  }, [page, revision, view, termQuery, user.role]);
  const placement = result?.data.find((item) => item.id === selected);
  return (
    <>
      <PageHeader
        title={
          view === "interns"
            ? "Assigned interns"
            : view === "attendance"
              ? "Hours"
              : view === "evaluations"
                ? "Evaluations"
                : "Internship monitoring"
        }
        subtitle={
          view === "evaluations"
            ? "Choose an intern, then fill in the form."
            : view === "attendance"
              ? "Choose an intern to check and approve their time logs."
              : "Placement records, certified hours, and weekly journals."
        }
        aside={
          user.role === "supervisor" ? (
            <TermSlot
              value={period}
              historyTerm={historyTerm}
              onHistoryTerm={(value) => {
                setHistoryTerm(value);
                setPage(1);
              }}
            />
          ) : undefined
        }
        action={
          <>
            {user.role === "supervisor" && (
              <TermTabs
                value={period}
                onChange={(value) => {
                  setPeriod(value);
                  setPage(1);
                }}
              />
            )}
          </>
        }
      />
      {error && (
        <p role="alert">
          {error}{" "}
          <Button variant="outline" onClick={() => setRevision((v) => v + 1)}>
            Try again
          </Button>
        </p>
      )}
      {!result && !error && <p role="status">Loading placements…</p>}
      {result?.data.length === 0 && <Card>No placement records are available.</Card>}
      {view === "interns" && result && (
        <div className="mb-5 grid gap-5 lg:grid-cols-2">
          {result.data.map((item) => (
            <Card key={item.id}>
              <div className="flex items-start justify-between gap-3">
                <CardTitle>{studentName(item.student_enrollment.student.user)}</CardTitle>
                <Pill tone={statusTone(item.status)}>{item.status}</Pill>
              </div>
              <p className="text-sm text-muted-foreground">
                {item.student_enrollment.program_term.program.code} · {item.opportunity.title}
              </p>
              <p className="my-4 text-sm">
                {item.host_establishment.name} · {item.starts_on?.slice(0, 10) ?? "Start unset"} –{" "}
                {item.ends_on?.slice(0, 10) ?? "End unset"}
              </p>
              <InternProgress
                placementId={item.id}
                progress={item.progress}
                evaluations={item.evaluations}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  onClick={() => {
                    setSelected(item.id);
                    setDetail("Evaluations");
                  }}
                >
                  Log evaluation
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    setSelected(item.id);
                    setDetail("Weekly journals");
                  }}
                >
                  View journal
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    setSelected(item.id);
                    setDetail("Time logs");
                  }}
                >
                  View hours
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
      {view === "interns" && placement && (
        <Button variant="outline" onClick={() => setSelected(null)}>
          Close intern details
        </Button>
      )}
      {!!result?.data.length && view !== "interns" && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(16rem,22rem)_minmax(0,1fr)]">
          <InternPicker items={result.data} selected={selected} view={view} onPick={setSelected} />
          <div className="min-w-0">
            {placement && (
              <PlacementMonitoring
                key={`${placement.id}-${view}-${detail}`}
                placement={placement}
                slim
                section={
                  view === "attendance"
                    ? "Time logs"
                    : view === "evaluations"
                      ? "Evaluations"
                      : "all"
                }
              />
            )}
          </div>
        </div>
      )}
      {view === "interns" && placement && (
        <PlacementMonitoring
          key={`${placement.id}-${view}-${detail}`}
          placement={placement}
          section={detail}
        />
      )}
      {result && result.total > 0 && (
        <ListPager
          page={page}
          lastPage={result.last_page}
          total={result.total}
          perPage={30}
          noun="placements"
          loose
          onPage={setPage}
        />
      )}
    </>
  );
}

/**
 * Supervisor: the records of one intern. Student: one section of My internship (StudentInternship shows the rest).
 * The coordinator has PlacementRecords.
 */
export function PlacementMonitoring({
  placement,
  section = "all",
  startAttendance = false,
  startWeek,
  slim = false,
}: {
  placement: Placement;
  section?: string;
  /** Supervisor's Hours and Evaluations pages: a short header with the name and the hours bar. */
  slim?: boolean;
  /** Student: opens the attendance form at once. */
  startAttendance?: boolean;
  /** Student: opens the journal of this week (its Monday) at once. */
  startWeek?: string | undefined;
}) {
  const user = useSessionUser();
  const [data, setData] = useState<Monitoring | null>(null);
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState("");
  const [timeEditor, setTimeEditor] = useState<(typeof EMPTY_TIME & { reason?: string }) | null>(
    null,
  );
  const [journalEditor, setJournalEditor] = useState<JournalDraft | null>(null);
  // Supervisor: the intern's profile window.
  const [showProfile, setShowProfile] = useState(false);
  const refresh = () => setRevision((value) => value + 1);
  const started = useRef(false);
  useEffect(() => {
    let active = true;
    api<Monitoring>(`/placements/${placement.id}/monitoring`)
      .then((value) => {
        if (!active) return;
        setData(value);
        if (started.current) return;
        started.current = true;
        if (startAttendance) setTimeEditor(EMPTY_TIME);
        if (startWeek) {
          const written = value.journals.find(
            (entry) => entry.week_starts_on.slice(0, 10) === startWeek,
          );
          setJournalEditor(
            written ? draftOf(written) : { ...NEW_JOURNAL, week_starts_on: startWeek, isNew: true },
          );
        }
      })
      .catch((cause: Error) => {
        if (active) setMessage(cause.message);
      });
    return () => {
      active = false;
    };
  }, [placement.id, revision, startAttendance, startWeek]);
  const current = data?.placement ?? placement;
  const certified = Boolean(data?.placement?.hours_certified_at);
  const canSubmit = user.role === "student" && current.status === "active" && !certified;
  const progress = data?.progress;
  const every = data?.features?.report_every_weeks === 2 ? 2 : 1;
  const areas = data?.features?.rotation_areas ?? [];
  return (
    <div className="space-y-5">
      {user.role === "student" && !data && !message && <p role="status">Loading your records…</p>}
      {user.role === "student" && data && !canSubmit && section !== "Evaluations" && (
        <p className="text-sm text-muted-foreground">
          {certified
            ? "Your hours here are certified, so records can no longer be added."
            : "Attendance and journals can be added only while the internship is going on."}
        </p>
      )}
      {slim && user.role !== "student" && (
        <div className="space-y-4 rounded-2xl border border-border bg-card p-6 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-xl font-semibold">
                {studentName(placement.student_enrollment.student.user)}
              </h2>
              <p className="text-sm text-muted-foreground">
                {placement.opportunity.title} · {niceDate(placement.starts_on)}
                {placement.ends_on ? ` to ${niceDate(placement.ends_on)}` : ""}
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={() => setShowProfile(true)}>
              View intern profile
            </Button>
          </div>
          {showProfile && (
            <InternProfile placementId={placement.id} onClose={() => setShowProfile(false)} />
          )}
          {progress && (
            <div>
              <div className="mb-1.5 flex items-baseline justify-between text-sm">
                <span className="text-muted-foreground">Approved hours</span>
                <span>
                  <span className="font-semibold tabular-nums">
                    {formatHours(progress.completed_minutes)}
                  </span>
                  <span className="text-muted-foreground">
                    {" "}
                    of {progress.required_hours ?? "?"}
                  </span>
                </span>
              </div>
              {progress.required_hours ? (
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div
                    className={cx(
                      "h-full rounded-full",
                      progress.remaining_minutes === 0
                        ? "bg-[var(--bar-done)]"
                        : "bg-[var(--bar-part)]",
                    )}
                    style={{
                      width: `${Math.min(100, (progress.completed_minutes / 60 / progress.required_hours) * 100)}%`,
                    }}
                  />
                </div>
              ) : null}
            </div>
          )}
          {data?.placement?.status === "incomplete" && (
            <p className="flex items-center gap-2 rounded-xl bg-muted/70 px-4 py-3 text-sm">
              <Flag size={16} aria-hidden="true" className="shrink-0" />
              <span>
                <strong>This internship ended early.</strong> The{" "}
                {formatHours(progress?.completed_minutes ?? 0)} approved hours still count at the
                next company.
              </span>
            </p>
          )}
          {progress?.remaining_minutes === 0 && data?.placement?.status !== "incomplete" && (
            <p className="flex items-center gap-2 rounded-xl bg-success-soft px-4 py-3 text-sm font-medium text-success">
              <CheckCircle2 size={16} aria-hidden="true" className="shrink-0" />
              All {progress.required_hours} hours are approved.
            </p>
          )}
          {progress?.flags.map((flag) => (
            <p key={flag.code} className="rounded-xl bg-warn-soft px-4 py-3 text-sm text-warn">
              <strong>Needs attention:</strong> {flag.description}
            </p>
          ))}
          {certified && (
            <p className="text-sm">
              Hours certified by the coordinator:{" "}
              {((data?.placement?.certified_minutes ?? 0) / 60).toFixed(2)} hours.
            </p>
          )}
        </div>
      )}
      {!slim && user.role !== "student" && (
        <Card>
          <CardTitle
            right={
              user.role === "supervisor" ? (
                <Button size="sm" variant="outline" onClick={() => setShowProfile(true)}>
                  View intern profile
                </Button>
              ) : undefined
            }
          >
            {placement.opportunity.title} · {placement.host_establishment.name}
          </CardTitle>
          {showProfile && (
            <InternProfile placementId={placement.id} onClose={() => setShowProfile(false)} />
          )}
          <p className="text-sm text-muted-foreground">
            {placement.student_enrollment.program_term.program.code} ·{" "}
            {PLACEMENT_STATE[current.status] ?? current.status} · Supervisor:{" "}
            {placement.supervisor?.name ?? "not assigned yet"} · {niceDate(placement.starts_on)} to{" "}
            {niceDate(placement.ends_on)}
          </p>
          {data?.placement?.status === "incomplete" && (
            <p className="mt-2 rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
              Ended before the required hours
              {data.placement.closure_reason ? `: ${data.placement.closure_reason}` : "."} The
              certified hours still count when the student finishes at another placement.
            </p>
          )}
          {progress && (
            <div className="mt-3 space-y-2">
              <div>
                <div className="flex flex-wrap justify-between gap-2 text-sm">
                  <span className="font-medium">
                    {formatHours(progress.completed_minutes)} of {progress.required_hours ?? "?"}{" "}
                    hours done
                  </span>
                  <span className="text-muted-foreground">
                    {progress.remaining_minutes === null
                      ? "Required hours not confirmed"
                      : `${formatHours(progress.remaining_minutes)} hours left`}
                    {" · "}
                    {progress.remaining_days === null
                      ? "no end date"
                      : `${progress.remaining_days} days left in the period`}
                  </span>
                </div>
                {progress.required_hours ? (
                  <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted">
                    <div
                      className={cx(
                        "h-full rounded-full",
                        progress.remaining_minutes === 0
                          ? "bg-[var(--bar-done)]"
                          : "bg-[var(--bar-part)]",
                      )}
                      style={{
                        width: `${Math.min(100, (progress.completed_minutes / 60 / progress.required_hours) * 100)}%`,
                      }}
                    />
                  </div>
                ) : null}
              </div>
              {!progress.hours_rule_configured && (
                <p className="text-sm text-muted-foreground">
                  The program alert levels for hours have not been set.
                </p>
              )}
              {progress.flags.map((flag) => (
                <p key={flag.code} className="rounded border border-warn/40 bg-warn/10 p-3">
                  Attention required: {flag.description}
                </p>
              ))}
            </div>
          )}
          {certified && (
            <p className="mt-3 text-sm">
              Hours certified by the coordinator:{" "}
              {((data?.placement?.certified_minutes ?? 0) / 60).toFixed(2)} hours.
            </p>
          )}
        </Card>
      )}
      {message && <p role="status">{message}</p>}
      {(section === "all" || section === "Time logs") && (
        <Card>
          <CardTitle>Attendance</CardTitle>
          {canSubmit && (
            <div className="mb-4">
              <Button variant="outline" onClick={() => setTimeEditor(EMPTY_TIME)}>
                <Plus size={16} aria-hidden="true" />
                Record attendance
              </Button>
            </div>
          )}
          {user.role === "supervisor" &&
            data &&
            (() => {
              const pending = data.time_logs.filter((log) => log.status === "pending");
              return (
                pending.length > 1 && (
                  <div className="mb-4">
                    <ConfirmButton
                      variant="primary"
                      title={`Approve all ${pending.length} pending records?`}
                      description="Approve only if you checked that the intern attended on each of these days. Approved hours count toward the intern's progress and cannot be changed afterwards."
                      confirmLabel={`Approve ${pending.length} records`}
                      success="Attendance approved"
                      onConfirm={async () => {
                        for (const log of pending)
                          await mutate(`/time-logs/${log.id}/verify`, { status: "verified" });
                      }}
                      onDone={refresh}
                    >
                      Approve all pending ({pending.length})
                    </ConfirmButton>
                  </div>
                )
              );
            })()}
          {data && (
            <TimeLogTable
              logs={data.time_logs}
              viewer={user.role === "student" ? "student" : "supervisor"}
              actions={(log) => {
                const when = niceDate(log.time_in);
                if (user.role === "student") {
                  if (!canSubmit) return null;
                  if (log.status === "disputed")
                    return (
                      <span className="text-xs text-muted-foreground">With your coordinator</span>
                    );
                  if (log.status === "verified") return null;
                  return (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setTimeEditor({
                            id: log.id,
                            time_in: localInput(log.time_in),
                            time_out: localInput(log.time_out),
                            break_minutes: String(log.break_minutes),
                            notes: log.status === "pending" ? (log.notes ?? "") : "",
                            ...(log.status !== "pending" && log.notes ? { reason: log.notes } : {}),
                          })
                        }
                      >
                        {log.status === "pending" ? "Edit" : "Correct and resubmit"}
                      </Button>
                      {log.status === "flagged" && (
                        <ReasonButton
                          size="sm"
                          variant="outline"
                          title={`Dispute the rejection of ${when}?`}
                          description="Use this only if the record is correct. Your coordinator reads your reason and decides."
                          label="Why is the record correct?"
                          minLength={10}
                          field="reason"
                          submitLabel="Send to coordinator"
                          success="Sent to your coordinator"
                          onSubmit={(reason) => mutate(`/time-logs/${log.id}/dispute`, { reason })}
                          onDone={refresh}
                        >
                          Dispute
                        </ReasonButton>
                      )}
                    </>
                  );
                }
                if (log.status !== "pending")
                  return log.status === "disputed" || log.status === "returned" ? (
                    <span className="text-xs text-muted-foreground">With the coordinator</span>
                  ) : null;
                return (
                  <>
                    <ConfirmButton
                      size="sm"
                      title={`Approve the attendance of ${when}?`}
                      description="Approve only if the intern attended at these times. Approved hours count toward the intern's progress and cannot be changed afterwards."
                      confirmLabel="Approve"
                      success="Attendance approved"
                      onConfirm={() =>
                        mutate(`/time-logs/${log.id}/verify`, { status: "verified" })
                      }
                      onDone={refresh}
                    >
                      Approve
                    </ConfirmButton>
                    <ReasonButton
                      size="sm"
                      variant="outline"
                      title={`Reject the attendance of ${when}?`}
                      description="The intern sees your reason and corrects the record, or disputes it with the coordinator."
                      label="What needs correcting?"
                      field="notes"
                      submitLabel="Reject"
                      tone="danger"
                      success="Attendance rejected"
                      onSubmit={(notes) =>
                        mutate(`/time-logs/${log.id}/verify`, { status: "flagged", notes })
                      }
                      onDone={refresh}
                    >
                      Reject
                    </ReasonButton>
                  </>
                );
              }}
            />
          )}
        </Card>
      )}
      {(section === "all" || section === "Weekly journals") && (
        <Card>
          <CardTitle>{every === 2 ? "Reports (one every two weeks)" : "Weekly journals"}</CardTitle>
          {canSubmit && (
            <div className="mb-4">
              <Button variant="outline" onClick={() => setJournalEditor(NEW_JOURNAL)}>
                <Plus size={16} aria-hidden="true" />
                {every === 2 ? "Add report" : "Add journal"}
              </Button>
            </div>
          )}
          {data?.journals.length === 0 && <p>No journals recorded.</p>}
          <Paged
            items={[...(data?.journals ?? [])].sort((a, b) =>
              b.week_starts_on.localeCompare(a.week_starts_on),
            )}
            noun="journals"
            perPage={5}
          >
            {(journals) => (
              <div className="divide-y">
                {journals.map((entry) => (
                  <section key={entry.id} className="space-y-2 py-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold">{weekLabel(entry.week_starts_on, every)}</p>
                      <Pill tone={JOURNAL_STATE[entry.status]?.tone ?? "muted"}>
                        {JOURNAL_STATE[entry.status]?.label ?? entry.status}
                      </Pill>
                    </div>
                    <p className="whitespace-pre-wrap rounded-lg bg-muted/30 p-3 leading-relaxed">
                      {entry.content}
                    </p>
                    {entry.status === "rejected" && entry.review_comments && (
                      <p className="rounded-lg border border-warn/40 bg-warn-soft p-3">
                        Returned for correction: {entry.review_comments}
                      </p>
                    )}
                    {canSubmit && ["draft", "rejected"].includes(entry.status) && (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setJournalEditor(draftOf(entry))}
                        >
                          {entry.status === "rejected" ? "Revise journal" : "Edit journal"}
                        </Button>
                        {entry.status === "draft" && (
                          <ConfirmButton
                            size="sm"
                            variant="primary"
                            title={`Submit the journal for the week of ${entry.week_starts_on.slice(0, 10)}?`}
                            description="Your coordinator reviews it. A submitted journal cannot be edited unless it is returned."
                            confirmLabel="Submit journal"
                            success="Journal submitted"
                            onConfirm={() =>
                              mutate(`/placements/${placement.id}/journals`, {
                                week_starts_on: entry.week_starts_on.slice(0, 10),
                                content: entry.content,
                                status: "submitted",
                              })
                            }
                            onDone={refresh}
                          >
                            Submit journal
                          </ConfirmButton>
                        )}
                      </div>
                    )}
                  </section>
                ))}
              </div>
            )}
          </Paged>
        </Card>
      )}
      {data?.formation && section === "all" && (
        <FormationNote info={data.formation} role={user.role} />
      )}
      {areas.length > 0 &&
        user.role !== "student" &&
        ["active", "completed", "incomplete"].includes(current.status) &&
        (section === "all" || section === "Evaluations") && (
          <RotationAreasCard
            placementId={placement.id}
            areas={areas}
            done={data?.placement?.rotation_areas_done}
            canEdit={user.role === "supervisor"}
            onSaved={refresh}
          />
        )}
      {(section === "all" || section === "Evaluations") && (
        <EvaluationPanel placementId={placement.id} placementStatus={current.status} />
      )}
      {timeEditor && (
        <TimeLogModal
          placementId={placement.id}
          initial={timeEditor}
          onClose={() => setTimeEditor(null)}
          onSaved={() => {
            setTimeEditor(null);
            refresh();
          }}
        />
      )}
      {journalEditor && (
        <JournalModal
          placementId={placement.id}
          initial={journalEditor}
          every={every}
          startsOn={placement.starts_on}
          endsOn={placement.ends_on}
          onClose={() => setJournalEditor(null)}
          onSaved={() => {
            setJournalEditor(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

const PLACEMENT_STATE: Record<string, string> = {
  pending: "Waiting for approval",
  approved: "Approved, not started",
  active: "Interning now",
  completed: "Completed",
  incomplete: "Incomplete",
  cancelled: "Cancelled",
  rejected: "Not approved",
};
const niceDate = (value: string | null | undefined) =>
  value
    ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString("en-PH", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "not set";
/** 152 → "152", 151.5 → "151.5" (hours from minutes, no trailing zeros). */
const formatHours = (minutes: number) => String(Math.round((minutes / 60) * 10) / 10);
const JOURNAL_STATE: Record<string, { label: string; tone: Tone }> = {
  draft: { label: "Draft (not sent yet)", tone: "muted" },
  submitted: { label: "Sent, waiting for review", tone: "warn" },
  approved: { label: "Approved", tone: "success" },
  rejected: { label: "Returned for correction", tone: "warn" },
};
/** "Week of Aug 10 – 16, 2026" (or "Weeks of Aug 10 – 23, 2026" for a 2-week report) from the Monday it starts. */
function weekLabel(start: string, weeks = 1) {
  const from = new Date(`${start.slice(0, 10)}T00:00:00`);
  const to = new Date(from);
  to.setDate(from.getDate() + 7 * weeks - 1);
  const month = (d: Date) => d.toLocaleDateString("en-PH", { month: "short" });
  const word = weeks === 2 ? "Weeks" : "Week";
  return from.getMonth() === to.getMonth()
    ? `${word} of ${month(from)} ${from.getDate()} – ${to.getDate()}, ${to.getFullYear()}`
    : `${word} of ${month(from)} ${from.getDate()} – ${month(to)} ${to.getDate()}, ${to.getFullYear()}`;
}

/** The first Monday of each 2-week report period, from the deployment's first week up to today. */
function reportPeriods(startsOn: string | null, endsOn: string | null): string[] {
  if (!startsOn) return [];
  const first = new Date(`${startsOn.slice(0, 10)}T00:00:00`);
  first.setDate(first.getDate() - ((first.getDay() + 6) % 7));
  const last = new Date();
  if (endsOn) {
    const end = new Date(`${endsOn.slice(0, 10)}T00:00:00`);
    if (end < last) last.setTime(end.getTime());
  }
  const out: string[] = [];
  for (const d = new Date(first); d <= last && out.length < 60; d.setDate(d.getDate() + 14)) {
    out.push(
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
    );
  }
  return out.reverse();
}

type JournalDraft = {
  week_starts_on: string;
  content: string;
  status: string;
  reason?: string;
  /** Not saved before: the week is filled in, but can still be changed. */
  isNew?: boolean;
};
const NEW_JOURNAL: JournalDraft = { week_starts_on: "", content: "", status: "draft" };
const draftOf = (entry: Journal): JournalDraft => ({
  week_starts_on: entry.week_starts_on.slice(0, 10),
  content: entry.content,
  status: "draft",
  ...(entry.review_comments ? { reason: entry.review_comments } : {}),
});
const EMPTY_TIME = {
  id: null as number | null,
  time_in: "",
  time_out: "",
  break_minutes: "0",
  notes: "",
};

function TimeLogModal({
  placementId,
  initial,
  onClose,
  onSaved,
}: {
  placementId: number;
  initial: {
    id: number | null;
    time_in: string;
    time_out: string;
    break_minutes: string;
    notes: string;
    reason?: string;
  };
  onClose: () => void;
  onSaved: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  return (
    <FormModal
      open
      onClose={onClose}
      title={
        initial.reason
          ? "Correct and resubmit attendance"
          : initial.id
            ? "Edit attendance"
            : "Record attendance"
      }
      description="Enter your time in and time out. Your supervisor checks and approves it."
      submitLabel={initial.id ? "Resubmit" : "Submit for approval"}
      busy={busy}
      error={error}
      onSubmit={async () => {
        setBusy(true);
        setError(null);
        try {
          await mutate(`/placements/${placementId}/time-logs`, {
            ...(value.id ? { id: value.id } : {}),
            time_in: new Date(value.time_in).toISOString(),
            time_out: new Date(value.time_out).toISOString(),
            break_minutes: Number(value.break_minutes),
            notes: value.notes || null,
          });
          onSaved();
          toast.success(
            initial.id ? "Attendance resubmitted" : "Attendance submitted for approval",
          );
        } catch (cause) {
          setError(toFormError(cause, "Unable to save the attendance."));
        } finally {
          setBusy(false);
        }
      }}
    >
      {initial.reason && (
        <p className="rounded-lg border border-warn/40 bg-warn-soft p-3 text-sm">
          Returned for correction: {initial.reason}
        </p>
      )}
      <FormGrid>
        <FormField label="Start (local time)" required>
          <input
            type="datetime-local"
            name="time_in"
            required
            className={inputClass}
            value={value.time_in}
            onChange={(event) => setValue((v) => ({ ...v, time_in: event.target.value }))}
          />
        </FormField>
        <FormField label="End (local time)" required>
          <input
            type="datetime-local"
            name="time_out"
            required
            className={inputClass}
            value={value.time_out}
            onChange={(event) => setValue((v) => ({ ...v, time_out: event.target.value }))}
          />
        </FormField>
        <FormField label="Break minutes" required>
          <input
            type="number"
            name="break_minutes"
            min="0"
            required
            className={inputClass}
            value={value.break_minutes}
            onChange={(event) => setValue((v) => ({ ...v, break_minutes: event.target.value }))}
          />
        </FormField>
      </FormGrid>
      <FormField label="Work notes">
        <textarea
          name="notes"
          rows={3}
          maxLength={5000}
          className={inputClass}
          value={value.notes}
          onChange={(event) => setValue((v) => ({ ...v, notes: event.target.value }))}
        />
      </FormField>
    </FormModal>
  );
}

function JournalModal({
  placementId,
  initial,
  every,
  startsOn,
  endsOn,
  onClose,
  onSaved,
}: {
  placementId: number;
  initial: JournalDraft;
  every: number;
  startsOn: string | null;
  endsOn: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const periods = every === 2 ? reportPeriods(startsOn, endsOn) : [];
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const editing = Boolean(initial.week_starts_on) && !initial.isNew;
  return (
    <FormModal
      open
      size="lg"
      onClose={onClose}
      title={
        initial.reason
          ? `Revise journal: week of ${initial.week_starts_on}`
          : editing
            ? `Edit journal: week of ${initial.week_starts_on}`
            : "Add journal"
      }
      description="Save a draft to keep working on it, or submit it for your coordinator's review."
      submitLabel={value.status === "submitted" ? "Submit journal" : "Save draft"}
      busy={busy}
      error={error}
      onSubmit={async () => {
        setBusy(true);
        setError(null);
        try {
          await mutate(`/placements/${placementId}/journals`, {
            week_starts_on: value.week_starts_on,
            content: value.content,
            status: value.status,
          });
          onSaved();
          toast.success(value.status === "submitted" ? "Journal submitted" : "Draft saved");
        } catch (cause) {
          setError(toFormError(cause, "Unable to save the journal."));
        } finally {
          setBusy(false);
        }
      }}
    >
      {initial.reason && (
        <p className="rounded-lg border border-warn/40 bg-warn-soft p-3 text-sm">
          Returned for correction: {initial.reason}
        </p>
      )}
      {every === 2 && !editing ? (
        <FormField
          label="Report period (two weeks)"
          required
          helper="This program has one report every two weeks."
        >
          <Select
            name="week_starts_on"
            required
            className={inputClass}
            value={value.week_starts_on}
            onChange={(event) => setValue((v) => ({ ...v, week_starts_on: event.target.value }))}
          >
            <option value="">Choose a period</option>
            {periods.map((monday) => (
              <option key={monday} value={monday}>
                {weekLabel(monday, 2)}
              </option>
            ))}
          </Select>
        </FormField>
      ) : (
        <FormField
          label={every === 2 ? "Report period starts (Monday)" : "Week beginning (Monday)"}
          required
        >
          <input
            type="date"
            name="week_starts_on"
            required
            disabled={editing}
            className={inputClass}
            value={value.week_starts_on}
            onChange={(event) => setValue((v) => ({ ...v, week_starts_on: event.target.value }))}
          />
        </FormField>
      )}
      <FormField label="Journal content" required>
        <textarea
          name="content"
          required
          rows={8}
          maxLength={30000}
          className={inputClass}
          value={value.content}
          onChange={(event) => setValue((v) => ({ ...v, content: event.target.value }))}
        />
      </FormField>
      <FormField label="Save as">
        <Select
          name="status"
          className={inputClass}
          value={value.status}
          onChange={(event) => setValue((v) => ({ ...v, status: event.target.value }))}
        >
          <option value="draft">Draft</option>
          <option value="submitted">Submit for review</option>
        </Select>
      </FormField>
    </FormModal>
  );
}

/** The interns of the Hours and Evaluations pages, one under another; the chosen one opens on the right. */
function InternPicker({
  items,
  selected,
  view,
  onPick,
}: {
  items: Placement[];
  selected: number | null;
  view: "all" | "interns" | "attendance" | "evaluations";
  onPick: (id: number) => void;
}) {
  const line = (item: Placement) => {
    const progress = item.progress;
    const hours = progress ? progress.completed_minutes / 60 : null;
    const required = progress?.required_hours ?? null;
    const final = (item.evaluations ?? []).filter((e) => e.status === "submitted").at(-1);
    const done = hours !== null && required !== null && hours >= required;
    if (view === "evaluations") {
      if (final)
        return final.weighted_percentage != null
          ? `Submitted, ${Number(final.weighted_percentage).toFixed(0)}%`
          : "Submitted";
      return done ? "Needs your evaluation" : "Not ready yet";
    }
    if (done) return "All approved";
    if (progress?.flags.length)
      return `${progress.flags.length} ${progress.flags.length === 1 ? "thing needs" : "things need"} attention`;
    return hours === null ? "" : `${Math.round(hours * 10) / 10} of ${required ?? "?"} hours`;
  };
  return (
    <ul
      aria-label="Interns"
      className="space-y-1 rounded-2xl border border-border bg-card p-2 shadow-xs"
    >
      {items.map((item) => {
        const name = studentName(item.student_enrollment.student.user);
        const chosen = item.id === selected;
        const initials = name
          .split(" ")
          .filter(Boolean)
          .map((part) => part[0])
          .slice(0, 2)
          .join("")
          .toUpperCase();
        return (
          <li key={item.id}>
            <button
              type="button"
              aria-current={chosen ? "true" : undefined}
              onClick={() => onPick(item.id)}
              className={cx(
                "flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors",
                chosen ? "bg-brand-soft" : "hover:bg-muted/60",
              )}
            >
              <span
                className={cx(
                  "flex size-11 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-brand",
                  chosen ? "bg-card" : "bg-brand-soft",
                )}
              >
                {initials}
              </span>
              <span className="min-w-0">
                <span className={cx("block truncate font-semibold", chosen && "text-brand")}>
                  {name}
                </span>
                <span className="block truncate text-sm text-muted-foreground">{line(item)}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
