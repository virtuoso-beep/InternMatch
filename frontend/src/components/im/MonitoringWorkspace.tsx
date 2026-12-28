import { Select } from "./Select";
import { PlanSummary, ThisWeekLine, type HoursPlan, type ThisWeek } from "./HoursPlan";
import { useEffect, useState } from "react";
import { listApi, api, mutate } from "@/lib/api";
import {
  Button,
  Card,
  CardTitle,
  Field,
  FormField,
  FormGrid,
  FormModal,
  PageHeader,
  Pill,
  StatCard,
  StatGrid,
  statusTone,
  studentName,
  formatRating,
  ListPager,
  type Tone,
} from "./ui";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { useSessionUser } from "./SessionGuard";
import { TermSlot, TermTabs } from "./TermBar";
import { ConfirmButton, ReasonButton } from "./actions";
import { inputClass, toFormError, type FormError } from "./formUtils";
import { EvaluationPanel } from "./EvaluationPanel";
import { VisitLog } from "./VisitLog";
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
  opportunity: { title: string };
  student_enrollment: {
    student: { user: { name: string } };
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
type Log = {
  id: number;
  time_in: string;
  time_out: string;
  break_minutes: number;
  credited_minutes: number | null;
  status: string;
  notes: string | null;
  dispute_reason?: string | null;
};
type Journal = {
  id: number;
  week_starts_on: string;
  content: string;
  status: string;
  review_comments?: string | null;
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
  // Supervisors: the current term's interns, or earlier ones under History (students always see their own).
  const [period, setPeriod] = useState<"current" | "history">("current");
  const [historyTerm, setHistoryTerm] = useState("");
  const termQuery =
    user.role === "supervisor" && period === "history"
      ? `&period=history${historyTerm ? `&history_term_id=${historyTerm}` : ""}`
      : "";
  useEffect(() => {
    let active = true;
    setError("");
    // Keep what is on screen until the new results arrive, so nothing jumps.
    listApi<{ data: Placement[]; last_page: number; total: number }>(
      `/placements?page=${page}${view === "interns" ? "&include=progress,evaluations" : ""}${termQuery}`,
    )
      .then((value) => {
        if (active) {
          setResult(value);
          // A student opens the placement they are on now (rotations have one per week), else the latest one.
          const current =
            user.role === "student"
              ? (value.data.find((item) => item.status === "active") ??
                [...value.data].sort((a, b) =>
                  (b.starts_on ?? "").localeCompare(a.starts_on ?? ""),
                )[0])
              : value.data[0];
          setSelected(view === "interns" ? null : (current?.id ?? null));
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
              ? "Attendance & hours"
              : view === "evaluations"
                ? "Evaluations"
                : user.role === "student"
                  ? "My internship"
                  : "Internship monitoring"
        }
        subtitle={
          user.role === "student" && placement
            ? `${placement.host_establishment.name} · ${placement.opportunity.title}`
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
      {!!result?.data.length &&
        view !== "interns" &&
        (user.role !== "student" || result.data.length > 1) && (
          <label className="mb-4 block text-sm">
            Placement
            <Select
              className="mt-1 block w-full rounded border bg-card p-2"
              value={selected ?? ""}
              onChange={(event) => setSelected(Number(event.target.value))}
            >
              {result.data.map((item) => (
                <option key={item.id} value={item.id}>
                  {studentName(item.student_enrollment.student.user)} ·{" "}
                  {item.host_establishment.name} · {item.status}
                </option>
              ))}
            </Select>
          </label>
        )}
      {view === "interns" && placement && (
        <Button variant="outline" onClick={() => setSelected(null)}>
          Close intern details
        </Button>
      )}
      {placement && (
        <PlacementMonitoring
          key={`${placement.id}-${view}-${detail}`}
          placement={placement}
          section={
            view === "attendance"
              ? "Time logs"
              : view === "evaluations"
                ? "Evaluations"
                : view === "interns"
                  ? detail
                  : "all"
          }
        />
      )}
      {result && (
        <ListPager
          page={page}
          lastPage={result.last_page}
          total={result.total}
          perPage={30}
          noun="placements"
          onPage={setPage}
        />
      )}
    </>
  );
}

function weekKey(value: string) {
  const day =
    value.includes("T") || value.includes(" ")
      ? new Intl.DateTimeFormat("en-CA", {
          timeZone: "Asia/Manila",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(new Date(value))
      : value.slice(0, 10);
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

function StudentInternshipSummary({
  placement,
  data,
  onOpen,
}: {
  placement: Placement;
  data: Monitoring;
  onOpen: (section: string) => void;
}) {
  const [rating, setRating] = useState<string>("Loading…");
  useEffect(() => {
    let active = true;
    api<{ data: { status: string; weighted_percentage: number | null }[] }>(
      `/placements/${placement.id}/evaluations`,
    )
      .then(({ data: evaluations }) => {
        const submitted = evaluations.filter(
          (item) => item.status === "submitted" && item.weighted_percentage !== null,
        );
        if (active)
          setRating(
            submitted.length
              ? formatRating(
                  submitted.reduce((sum, item) => sum + Number(item.weighted_percentage), 0) /
                    submitted.length,
                )
              : "Not rated",
          );
      })
      .catch(() => {
        if (active) setRating("Unavailable");
      });
    return () => {
      active = false;
    };
  }, [placement.id]);
  const weeks = new Map<string, { minutes: number; pending: number; journal?: Journal }>();
  for (const log of data.time_logs) {
    const key = weekKey(log.time_in);
    const row = weeks.get(key) ?? { minutes: 0, pending: 0 };
    if (log.status === "verified") row.minutes += log.credited_minutes ?? 0;
    else row.pending++;
    weeks.set(key, row);
  }
  for (const journal of data.journals) {
    const key = weekKey(journal.week_starts_on.slice(0, 10));
    const row = weeks.get(key) ?? { minutes: 0, pending: 0 };
    row.journal = journal;
    weeks.set(key, row);
  }
  const progress = data.progress;
  const percent = progress.required_hours
    ? Math.min(
        100,
        Math.max(0, (progress.completed_minutes / (progress.required_hours * 60)) * 100),
      )
    : null;
  const dateLabel = (value: string | null | undefined) =>
    value
      ? new Date(value.slice(0, 10) + "T00:00:00Z").toLocaleDateString("en-PH", {
          timeZone: "UTC",
          month: "short",
          day: "numeric",
          year: "numeric",
        })
      : "Not recorded";
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const moaStatus = !placement.moa
    ? "Not recorded"
    : placement.moa.lifecycle_status
      ? placement.moa.lifecycle_status
      : placement.moa.expires_on.slice(0, 10) < today
        ? "expired"
        : placement.moa.effective_on.slice(0, 10) > today
          ? "Not yet effective"
          : placement.moa.status;
  return (
    <>
      <StatGrid>
        <StatCard label="Certified hours" value={(progress.completed_minutes / 60).toFixed(1)} />
        <StatCard
          label="Hours remaining"
          value={
            progress.remaining_minutes === null
              ? "Unconfirmed"
              : (progress.remaining_minutes / 60).toFixed(1)
          }
          tone="warn"
        />
        <StatCard
          label="Weeks with certified hours"
          value={String([...weeks.values()].filter((row) => row.minutes > 0).length)}
        />
        <StatCard label="Average submitted evaluation" value={rating} tone="success" />
      </StatGrid>
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card className="p-6">
          <CardTitle
            right={
              <Button variant="outline" onClick={() => onOpen("Time logs")}>
                View attendance
              </Button>
            }
          >
            Weekly attendance
          </CardTitle>
          {weeks.size === 0 ? (
            <p className="py-8 text-sm text-muted-foreground">
              No attendance or journals yet. Your weekly progress will appear here after submission.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b text-xs text-muted-foreground">
                    <th scope="col" className="py-3 pr-4 font-medium">
                      Week beginning
                    </th>
                    <th scope="col" className="py-3 pr-4 font-medium">
                      Certified hours
                    </th>
                    <th scope="col" className="py-3 font-medium">
                      Journal
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {[...weeks.entries()]
                    .sort(([a], [b]) => b.localeCompare(a))
                    .map(([key, row]) => (
                      <tr key={key} className="border-b last:border-0">
                        <th scope="row" className="py-4 pr-4 font-normal">
                          {dateLabel(key)}
                        </th>
                        <td className="py-4 pr-4">
                          {(row.minutes / 60).toFixed(1)}
                          {row.pending > 0 && (
                            <span className="mt-1 block text-xs text-muted-foreground">
                              {row.pending} uncertified {row.pending === 1 ? "log" : "logs"}
                            </span>
                          )}
                        </td>
                        <td className="py-4">
                          <button
                            type="button"
                            aria-label={`Open journals for week ${key}`}
                            onClick={() => onOpen("Weekly journals")}
                            className="rounded-full focus-visible:outline-2 focus-visible:outline-brand"
                          >
                            <Pill tone={row.journal ? statusTone(row.journal.status) : "muted"}>
                              {row.journal?.status ?? "Not submitted"}
                            </Pill>
                          </button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-4 text-xs text-muted-foreground">
            Weeks start on Monday in Asia/Manila. Pending and flagged logs do not count toward
            completed hours.
          </p>
        </Card>
        <Card className="space-y-5 p-6">
          <CardTitle>Placement details</CardTitle>
          <Field label="Supervisor" value={placement.supervisor?.name ?? "Unassigned"} />
          <Field label="Program" value={placement.student_enrollment.program_term.program.code} />
          <Field label="Internship role" value={placement.opportunity.title} />
          <Field label="Start date" value={dateLabel(placement.starts_on)} />
          <Field label="Target completion" value={dateLabel(placement.ends_on)} />
          <div>
            <p className="mb-2 text-xs text-muted-foreground">Placement status</p>
            <Pill tone={statusTone(placement.status)}>{placement.status}</Pill>
          </div>
          <div>
            <p className="mb-2 text-xs text-muted-foreground">Memorandum of Agreement status</p>
            <Pill tone={statusTone(moaStatus)}>{moaStatus}</Pill>
          </div>
        </Card>
      </div>
      <Card>
        <CardTitle>Internship progress</CardTitle>
        <div className="mb-3 space-y-3">
          <ThisWeekLine week={progress.this_week} />
          <PlanSummary
            plan={progress.plan}
            hideWarning={progress.flags.some((f) => f.code === "cannot_finish")}
          />
        </div>
        <p className="mb-3 text-sm text-muted-foreground">
          {(progress.completed_minutes / 60).toFixed(1)} of{" "}
          {progress.required_hours ?? "unconfirmed"} required hours certified
          {percent === null ? "" : ` (${percent.toFixed(0)}%)`}
        </p>
        {percent !== null && (
          <div
            role="progressbar"
            aria-label="Certified internship hours"
            aria-valuenow={Number(percent.toFixed(1))}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-2.5 overflow-hidden rounded-full bg-muted"
          >
            <div className="h-full rounded-full bg-success" style={{ width: `${percent}%` }} />
          </div>
        )}
        {progress.flags.map((flag) => (
          <p
            key={flag.code}
            role="status"
            className="mt-3 rounded-lg border border-warn/30 bg-warn/10 p-3 text-sm"
          >
            Attention required: {flag.description}
          </p>
        ))}
        {!progress.hours_rule_configured && (
          <p className="mt-3 text-xs text-muted-foreground">
            Program hours-attention thresholds await coordinator configuration.
          </p>
        )}
        {placement.status !== "active" && (
          <p className="mt-3 text-sm text-muted-foreground">
            Attendance and journals can be submitted only during an active placement.
          </p>
        )}
      </Card>
    </>
  );
}

export function PlacementMonitoring({
  placement,
  section = "all",
}: {
  placement: Placement;
  section?: string;
}) {
  const user = useSessionUser();
  const [data, setData] = useState<Monitoring | null>(null);
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState("Overview");
  const emptyTime = {
    id: null as number | null,
    time_in: "",
    time_out: "",
    break_minutes: "0",
    notes: "",
  };
  const [timeEditor, setTimeEditor] = useState<(typeof emptyTime & { reason?: string }) | null>(
    null,
  );
  const [journalEditor, setJournalEditor] = useState<JournalDraft | null>(null);
  // Supervisor: the intern's profile window.
  const [showProfile, setShowProfile] = useState(false);
  const refresh = () => setRevision((value) => value + 1);
  useEffect(() => {
    let active = true;
    api<Monitoring>(`/placements/${placement.id}/monitoring`)
      .then((value) => {
        if (active) setData(value);
      })
      .catch((cause: Error) => {
        if (active) setMessage(cause.message);
      });
    return () => {
      active = false;
    };
  }, [placement.id, revision]);
  const action = async (url: string, payload: unknown) => {
    setBusy(true);
    setMessage("");
    try {
      await mutate(url, payload);
      setRevision((value) => value + 1);
      setMessage("Record saved.");
      return true;
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Unable to save record.");
      return false;
    } finally {
      setBusy(false);
    }
  };
  const current = data?.placement ?? placement;
  const certified = Boolean(data?.placement?.hours_certified_at);
  const canSubmit = user.role === "student" && current.status === "active" && !certified;
  const canClose =
    (user.role === "coordinator" || user.role === "admin") && current.status === "active";
  const progress = data?.progress;
  const every = data?.features?.report_every_weeks === 2 ? 2 : 1;
  const areas = data?.features?.rotation_areas ?? [];
  return (
    <div className="space-y-5">
      {user.role === "student" && (
        <div role="group" aria-label="Internship sections" className="flex flex-wrap gap-2">
          {["Overview", "Time logs", "Weekly journals", "Evaluations"].map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={tab === name}
              onClick={() => setTab(name)}
              className={`rounded-full border px-4 py-2 text-sm font-medium ${tab === name ? "border-brand bg-brand-solid text-brand-solid-foreground" : "bg-card hover:bg-muted"}`}
            >
              {name === "Time logs" ? "Attendance" : name}
            </button>
          ))}
        </div>
      )}
      {user.role === "student" && tab === "Overview" && data && (
        <StudentInternshipSummary placement={placement} data={data} onOpen={setTab} />
      )}
      {user.role === "student" && !data && !message && (
        <p role="status">Loading internship progress…</p>
      )}
      {user.role !== "student" && (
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
                      className="h-full rounded-full bg-brand"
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
          {(user.role === "coordinator" || user.role === "admin") &&
            current.status === "approved" && (
              <div className="mt-4">
                <ConfirmButton
                  variant="primary"
                  title={`Start the deployment of ${studentName(placement.student_enrollment.student.user)}?`}
                  description={`The placement at ${placement.host_establishment.name} becomes active${placement.starts_on ? ` (start date ${placement.starts_on.slice(0, 10)})` : ""}. The intern can then record attendance and submit journals.`}
                  confirmLabel="Start deployment"
                  success="Deployment started"
                  onConfirm={() => mutate(`/placements/${placement.id}/start`, {})}
                  onDone={refresh}
                >
                  Start deployment
                </ConfirmButton>
              </div>
            )}
          {canClose && progress && (
            <div className="mt-4 flex flex-wrap gap-2">
              {!certified && (
                <ConfirmButton
                  title={`Certify hours for ${studentName(placement.student_enrollment.student.user)}?`}
                  description={`Certify ${(progress.completed_minutes / 60).toFixed(2)} supervisor-certified hours at ${placement.host_establishment.name}. Every attendance record must already be approved or rejected, and no record may be disputed. After this, the intern cannot add or change logs.`}
                  confirmLabel="Certify hours"
                  success="Hours certified"
                  onConfirm={() => mutate(`/placements/${placement.id}/certify-hours`, {})}
                  onDone={refresh}
                >
                  Certify hours
                </ConfirmButton>
              )}
              {current.status === "active" && (
                <ReasonButton
                  variant="outline"
                  title={`End ${studentName(placement.student_enrollment.student.user)}'s deployment as incomplete?`}
                  description={`Use this when the student stops before the required ${progress.required_hours ?? ""} hours (stopped attending, company closed, term ended). The ${(progress.completed_minutes / 60).toFixed(1)} certified hours are kept and still count. The student can be placed again to finish the remaining hours. Attendance not yet approved is left out.`}
                  label="Why is it ending early?"
                  minLength={5}
                  submitLabel="End as incomplete"
                  success="Deployment ended as incomplete"
                  onSubmit={(reason) =>
                    mutate(`/placements/${placement.id}/end-incomplete`, { reason })
                  }
                  onDone={refresh}
                >
                  End as incomplete
                </ReasonButton>
              )}
              {certified && (
                <ConfirmButton
                  tone="danger"
                  title={`End the deployment of ${studentName(placement.student_enrollment.student.user)}?`}
                  description={`The placement at ${placement.host_establishment.name} becomes completed. Chat for this deployment becomes read-only, and the supervisor can no longer send messages. This cannot be undone.`}
                  confirmLabel="End deployment"
                  success="Deployment ended"
                  onConfirm={() => mutate(`/placements/${placement.id}/end`, {})}
                  onDone={refresh}
                >
                  End deployment
                </ConfirmButton>
              )}
            </div>
          )}
        </Card>
      )}
      {message && <p role="status">{message}</p>}
      {(user.role === "student"
        ? tab === "Time logs"
        : section === "all" || section === "Time logs") && (
        <Card>
          <CardTitle>Attendance</CardTitle>
          {canSubmit && (
            <div className="mb-4">
              <Button variant="outline" onClick={() => setTimeEditor(emptyTime)}>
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
                      disabled={busy}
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
              viewer={
                user.role === "student"
                  ? "student"
                  : user.role === "supervisor"
                    ? "supervisor"
                    : "coordinator"
              }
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
                if (user.role === "supervisor") {
                  if (log.status !== "pending")
                    return log.status === "disputed" || log.status === "returned" ? (
                      <span className="text-xs text-muted-foreground">With the coordinator</span>
                    ) : null;
                  return (
                    <>
                      <ConfirmButton
                        size="sm"
                        disabled={busy}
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
                        disabled={busy}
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
                }
                if (user.role !== "coordinator" || log.status !== "disputed") return null;
                return (
                  <>
                    <ReasonButton
                      size="sm"
                      title={`Approve the disputed attendance of ${when}?`}
                      description="The hours count toward the intern's progress. Write why you approve it (for example: confirmed with the supervisor)."
                      label="Reason"
                      minLength={5}
                      field="note"
                      submitLabel="Approve"
                      success="Attendance approved"
                      onSubmit={(note) =>
                        mutate(`/time-logs/${log.id}/resolve`, { decision: "approve", note })
                      }
                      onDone={refresh}
                    >
                      Approve
                    </ReasonButton>
                    <ReasonButton
                      size="sm"
                      variant="outline"
                      title={`Return the attendance of ${when} to the intern?`}
                      description="The intern reads your reason and corrects the record."
                      label="What should the intern correct?"
                      minLength={5}
                      field="note"
                      submitLabel="Return"
                      success="Returned to the intern"
                      onSubmit={(note) =>
                        mutate(`/time-logs/${log.id}/resolve`, { decision: "return", note })
                      }
                      onDone={refresh}
                    >
                      Return
                    </ReasonButton>
                  </>
                );
              }}
            />
          )}
        </Card>
      )}
      {(user.role === "student"
        ? tab === "Weekly journals"
        : section === "all" || section === "Weekly journals") && (
        <Card>
          <CardTitle>{every === 2 ? "Reports (one every two weeks)" : "Weekly journals"}</CardTitle>
          {canSubmit && (
            <div className="mb-4">
              <Button
                variant="outline"
                onClick={() =>
                  setJournalEditor({ week_starts_on: "", content: "", status: "draft" })
                }
              >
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
                        {entry.status === "submitted" && user.role === "coordinator"
                          ? "Waiting for your review"
                          : (JOURNAL_STATE[entry.status]?.label ?? entry.status)}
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
                          onClick={() =>
                            setJournalEditor({
                              week_starts_on: entry.week_starts_on.slice(0, 10),
                              content: entry.content,
                              status: "draft",
                              ...(entry.review_comments ? { reason: entry.review_comments } : {}),
                            })
                          }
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
                    {user.role === "coordinator" && entry.status === "submitted" && (
                      <div className="flex flex-wrap gap-2">
                        <ConfirmButton
                          size="sm"
                          title={`Approve the journal for the week of ${entry.week_starts_on.slice(0, 10)}?`}
                          description={`Approve the weekly journal from ${studentName(placement.student_enrollment.student.user)}. The intern is notified.`}
                          confirmLabel="Approve"
                          success="Journal approved"
                          onConfirm={() =>
                            mutate(`/journals/${entry.id}/review`, {
                              status: "approved",
                              comments: null,
                            })
                          }
                          onDone={refresh}
                        >
                          Approve journal
                        </ConfirmButton>
                        <ReasonButton
                          size="sm"
                          title={`Return the journal for the week of ${entry.week_starts_on.slice(0, 10)}`}
                          description="The intern sees this reason and can revise and resubmit the journal."
                          submitLabel="Return journal"
                          field="comments"
                          success="Journal returned for correction"
                          onSubmit={(reason) =>
                            mutate(`/journals/${entry.id}/review`, {
                              status: "rejected",
                              comments: reason,
                            })
                          }
                          onDone={refresh}
                        >
                          Return for correction
                        </ReasonButton>
                      </div>
                    )}
                  </section>
                ))}
              </div>
            )}
          </Paged>
        </Card>
      )}
      {data?.formation && (user.role === "student" ? tab === "Overview" : section === "all") && (
        <FormationNote info={data.formation} role={user.role} />
      )}
      {areas.length > 0 &&
        ["active", "completed", "incomplete"].includes(current.status) &&
        (user.role === "student"
          ? tab === "Overview"
          : section === "all" || section === "Evaluations") && (
          <RotationAreasCard
            placementId={placement.id}
            areas={areas}
            done={data?.placement?.rotation_areas_done}
            canEdit={user.role === "supervisor" || user.role === "coordinator"}
            onSaved={refresh}
          />
        )}
      {(user.role === "student"
        ? tab === "Evaluations"
        : section === "all" || section === "Evaluations") && (
        <EvaluationPanel placementId={placement.id} placementStatus={current.status} />
      )}
      {user.role !== "student" &&
        user.role !== "supervisor" &&
        (section === "all" || section === "Evaluations") && <VisitLog placementId={placement.id} />}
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

type JournalDraft = { week_starts_on: string; content: string; status: string; reason?: string };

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
  const editing = Boolean(initial.week_starts_on);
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
