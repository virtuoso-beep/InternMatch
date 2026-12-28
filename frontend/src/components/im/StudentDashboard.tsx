import { useEffect, useMemo, useState } from "react";
import { PlanBadge, ThisWeekLine, type HoursPlan, type ThisWeek } from "./HoursPlan";
import { shortDate } from "./shortDate";
import { Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  Building2,
  FileX,
  ListOrdered,
  PartyPopper,
  Sparkles,
  Upload,
} from "lucide-react";
import { api } from "@/lib/api";
import { useSessionUser } from "./SessionGuard";
import { FilterTabs, PageHeader, Pill, formatSimilarity, statusTone } from "./ui";
import { EmptyState, ErrorState, LoadingBlock } from "./ds";
import { SimilarityScoreLabel } from "./SimilarityScoreLabel";
import { GettingStarted } from "./GettingStarted";
import {
  Donut,
  Panel,
  PanelLink,
  PanelMessage,
  PanelSkeleton,
  ProgressRing,
  TaskQueue,
  type Task,
} from "./DashboardKit";
import { greeting, todayLabel } from "./dashboardUtils";

type Enrollment = {
  id: number;
  year_level: number | null;
  status: string;
  program_term: {
    program: { code: string; name: string; required_ojt_hours: number | null };
    academic_term: { name: string; academic_year: string };
  };
  current_placement: {
    id: number;
    status: string;
    host_establishment: { name: string };
    opportunity: { title: string };
  } | null;
};
type PastPlacement = {
  id: number;
  status: string;
  student_enrollment_id: number;
  host_establishment: { name: string };
  opportunity: { title: string };
};
type Recommendation = {
  id: number;
  rank: number;
  similarity_score: number;
  distance_km: number | null;
  generated_at: string;
  snapshot: { host_name?: string; opportunity_title?: string; city?: string };
};
type Checklist = {
  requirements: {
    id: number;
    is_required: boolean;
    due_at: string | null;
    requirement_type: {
      code?: string;
      name: string;
      kind: string;
      coordinator_provided?: boolean;
    };
  }[];
  submissions: { program_term_requirement_id: number; revision: number; status: string }[];
  attendances: { program_term_requirement_id: number; confirmed_at: string | null }[];
  // The endorsement letter comes from the coordinator; it counts once an approved letter covers the student.
  endorsement: { id: number; received_on: string | null } | null;
  // Finished internship with every weekly report approved: that requirement is met without a file.
  weekly_reports_done_on?: string | null;
};
type Monitoring = {
  progress: {
    completed_minutes: number;
    required_hours: number | null;
    remaining_minutes: number | null;
    flags: { code: string; description: string }[];
    plan?: HoursPlan;
    this_week?: ThisWeek | null;
  };
};

const number = (value: number) => value.toLocaleString("en-PH", { maximumFractionDigits: 2 });
const manila = (value: string) =>
  new Date(value).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium" });

export function StudentDashboard() {
  const user = useSessionUser();
  const [enrollments, setEnrollments] = useState<Enrollment[] | null>(null);
  const [selected, setSelected] = useState("");
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setError("");
    api<{ data: Enrollment[] }>("/enrollments")
      .then(({ data }) => {
        if (!active) return;
        setEnrollments(data);
        setSelected((current) =>
          data.some((e) => String(e.id) === current)
            ? current
            : String(
                data.find((e) => e.current_placement?.status === "active")?.id ?? data[0]?.id ?? "",
              ),
        );
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message);
      });
    return () => {
      active = false;
    };
  }, [revision]);
  const enrollment = enrollments?.find((e) => String(e.id) === selected);
  return (
    <div className="space-y-5">
      <PageHeader
        title={greeting(user.name)}
        subtitle={
          enrollment
            ? `${enrollment.program_term.program.name}${enrollment.year_level ? `, year ${enrollment.year_level}` : ""} · ${enrollment.program_term.academic_term.name} ${enrollment.program_term.academic_term.academic_year}`
            : todayLabel()
        }
      />
      {enrollments && enrollments.length > 1 && (
        <FilterTabs
          label="Enrollment"
          options={enrollments.map(
            (e) =>
              [
                String(e.id),
                `${e.program_term.program.code} · ${e.program_term.academic_term.name}`,
                undefined,
              ] as const,
          )}
          value={selected}
          onChange={setSelected}
        />
      )}
      {error && (
        <ErrorState
          title="Could not load your enrollment"
          message={error}
          onRetry={() => setRevision((v) => v + 1)}
        />
      )}
      {!enrollments && !error && <LoadingBlock label="Loading your enrollment" rows={4} />}
      {enrollments?.length === 0 && (
        <EmptyState
          title="No enrollment is linked to your account yet"
          description="Your practicum coordinator links your enrollment after the class roster is imported. Contact them if this persists."
        />
      )}
      {enrollment && (
        <EnrollmentDashboard key={`${enrollment.id}-${revision}`} enrollment={enrollment} />
      )}
    </div>
  );
}

function EnrollmentDashboard({ enrollment }: { enrollment: Enrollment }) {
  const [recommendations, setRecommendations] = useState<Recommendation[] | null>(null);
  const [checklist, setChecklist] = useState<Checklist | null>(null);
  const [monitoring, setMonitoring] = useState<Monitoring | null>(null);
  const [failed, setFailed] = useState<{ matches: string; requirements: string; progress: string }>(
    { matches: "", requirements: "", progress: "" },
  );
  const [loading, setLoading] = useState(true);
  // A completed or ended placement is not "current"; fall back to the student's latest own placement.
  const [past, setPast] = useState<PastPlacement | null>(null);
  useEffect(() => {
    if (enrollment.current_placement) return;
    let active = true;
    api<{ data: PastPlacement[] }>("/placements")
      .then(({ data }) => {
        if (active) setPast(data.find((p) => p.student_enrollment_id === enrollment.id) ?? null);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [enrollment.id, enrollment.current_placement]);
  const placement = enrollment.current_placement ?? past;
  const placementId = placement?.id;
  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.allSettled([
      api<{ data: Recommendation[] }>(`/enrollments/${enrollment.id}/recommendations`),
      api<Checklist>(`/enrollments/${enrollment.id}/requirements`),
      placementId
        ? api<Monitoring>(`/placements/${placementId}/monitoring`)
        : Promise.resolve(null),
    ]).then(([matches, requirements, progress]) => {
      if (!active) return;
      const message = (r: PromiseSettledResult<unknown>) =>
        r.status === "rejected"
          ? r.reason instanceof Error
            ? r.reason.message
            : "Request failed."
          : "";
      if (matches.status === "fulfilled") setRecommendations(matches.value.data);
      if (requirements.status === "fulfilled") setChecklist(requirements.value);
      if (progress.status === "fulfilled") setMonitoring(progress.value);
      setFailed({
        matches: message(matches),
        requirements: message(requirements),
        progress: message(progress),
      });
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [enrollment.id, placementId]);

  const rows = useMemo(
    () =>
      checklist?.requirements.map((requirement) => {
        const submission = checklist.submissions
          .filter((s) => s.program_term_requirement_id === requirement.id)
          .sort((a, b) => b.revision - a.revision)[0];
        const attendance = checklist.attendances.find(
          (a) => a.program_term_requirement_id === requirement.id,
        );
        const status = requirement.requirement_type.coordinator_provided
          ? checklist.endorsement
            ? "approved"
            : "not submitted"
          : requirement.requirement_type.kind === "event"
            ? attendance?.confirmed_at
              ? "confirmed"
              : attendance
                ? "awaiting confirmation"
                : "not attended"
            : (submission?.status ??
              (requirement.requirement_type.code === "dae-req-003" &&
              checklist.weekly_reports_done_on
                ? "approved"
                : "not submitted"));
        const done = ["approved", "confirmed"].includes(status);
        const waiting = ["submitted", "under_review", "awaiting confirmation"].includes(status);
        return { ...requirement, status, done, waiting };
      }),
    [checklist],
  );
  const required = rows?.filter((r) => r.is_required);
  const finished = required?.filter((r) => r.done).length ?? 0;
  const waiting = required?.filter((r) => r.waiting).length ?? 0;
  const todo = (required?.length ?? 0) - finished - waiting;
  const returned = rows?.filter((r) => r.status === "rejected").length ?? 0;
  const progress = monitoring?.progress;
  const hours = progress ? progress.completed_minutes / 60 : null;
  const target = progress?.required_hours ?? enrollment.program_term.program.required_ojt_hours;
  const percent = hours !== null && target ? Math.min(100, (hours / target) * 100) : null;
  const shownRows = [...(rows ?? [])]
    .sort(
      (a, b) => Number(a.done) - Number(b.done) || Number(b.is_required) - Number(a.is_required),
    )
    .slice(0, 6);

  const tasks: Task[] = [];
  progress?.flags.forEach((flag) =>
    tasks.push({
      id: `flag-${flag.code}`,
      tone: "danger",
      icon: AlertTriangle,
      title: flag.description,
      to: "/student/internship",
      action: "Open",
    }),
  );
  if (returned)
    tasks.push({
      id: "returned",
      count: returned,
      tone: "danger",
      icon: FileX,
      title: `${returned === 1 ? "Document" : "Documents"} returned for correction`,
      detail: "Fix and upload again",
      to: "/student/requirements",
      action: "Fix",
    });
  if (todo > 0)
    tasks.push({
      id: "todo",
      count: todo,
      tone: "warn",
      icon: Upload,
      title: `Required ${todo === 1 ? "item" : "items"} not yet submitted or attended`,
      detail: "Your coordinator needs these before you can be placed",
      to: "/student/requirements",
      action: "Submit",
    });
  if (placement?.status === "approved")
    tasks.push({
      id: "approved",
      tone: "success",
      icon: PartyPopper,
      title: "Your placement is approved",
      detail: "Time logs open when your coordinator marks the internship active",
      to: "/student/internship",
      action: "View",
    });
  if (!placement && recommendations?.length === 0)
    tasks.push({
      id: "recommend",
      tone: "info",
      icon: Sparkles,
      title: "No saved recommendations yet",
      detail: "Update your competencies, then generate recommendations",
      to: "/student/recommendations",
      action: "Start",
    });

  const requirementSlices = [
    { label: "Done", value: finished, color: "var(--chart-1)" },
    { label: "Waiting for review", value: waiting, color: "var(--chart-3)" },
    { label: "To do", value: Math.max(0, todo), color: "var(--chart-5)" },
  ];

  return (
    <>
      {!loading && (
        <GettingStarted
          documentsUploaded={(checklist?.submissions.length ?? 0) > 0}
          hasRecommendations={(recommendations?.length ?? 0) > 0}
          placed={!!placement}
        />
      )}
      {placement && progress?.this_week ? (
        <div className="mb-5">
          <ThisWeekLine week={progress.this_week} />
        </div>
      ) : null}
      <div className="grid gap-5 lg:grid-cols-3">
        <Panel
          title="Internship hours"
          description="Certified by your company supervisor"
          action={<PanelLink to="/student/internship">Time logs</PanelLink>}
        >
          {loading ? (
            <PanelSkeleton />
          ) : failed.progress ? (
            <PanelMessage>Certified hours could not be loaded.</PanelMessage>
          ) : (
            <div className="flex flex-col items-center gap-3 p-5 text-center">
              <ProgressRing
                percent={placement ? percent : 0}
                label={!placement ? "0%" : percent === null ? "—" : `${Math.round(percent)}%`}
                sublabel={
                  !placement
                    ? "not started"
                    : target === null
                      ? "target not set"
                      : `of ${number(target)} hours`
                }
              />
              {placement && progress?.plan?.status ? (
                <div className="flex flex-col items-center gap-1">
                  <PlanBadge plan={progress.plan} />
                  {progress.plan.status !== "completed" && progress.plan.projected_on ? (
                    <p className="text-xs text-muted-foreground">
                      Projected to finish {shortDate(progress.plan.projected_on)}
                    </p>
                  ) : null}
                </div>
              ) : null}
              {placement ? (
                <p className="text-sm">
                  <span className="font-semibold tabular-nums">
                    {hours === null ? "—" : number(hours)}
                  </span>{" "}
                  hours certified
                  {progress?.remaining_minutes !== null && progress?.remaining_minutes !== undefined
                    ? ` · ${number(progress.remaining_minutes / 60)} to go`
                    : ""}
                </p>
              ) : null}
              <p className="text-xs text-muted-foreground">
                {placement
                  ? "Time logs still waiting for your supervisor are not counted yet."
                  : "Hours are counted once a placement is recorded."}
              </p>
            </div>
          )}
        </Panel>
        <Panel
          title="Requirements"
          description="Required documents and events"
          action={<PanelLink to="/student/requirements">Open</PanelLink>}
        >
          {loading ? (
            <PanelSkeleton />
          ) : failed.requirements ? (
            <PanelMessage>{failed.requirements}</PanelMessage>
          ) : !required?.length ? (
            <PanelMessage>Your coordinator has not set requirements yet.</PanelMessage>
          ) : (
            <Donut slices={requirementSlices} totalLabel="required" unit="items" size={140} />
          )}
        </Panel>
        <Panel
          title="Placement"
          description="Where you will do your internship"
          action={<PanelLink to="/student/internship">Details</PanelLink>}
        >
          {loading ? (
            <PanelSkeleton />
          ) : !placement ? (
            <div className="flex flex-col items-center gap-2 p-6 text-center">
              <span className="rounded-full bg-muted p-3 text-muted-foreground">
                <Building2 size={22} aria-hidden="true" />
              </span>
              <p className="text-sm font-medium">Not placed yet</p>
              <p className="text-xs text-muted-foreground">
                Your coordinator records your placement after reviewing your recommendations.
              </p>
            </div>
          ) : (
            <div className="space-y-4 p-5">
              <div className="flex items-start gap-3">
                <span className="rounded-lg bg-brand-soft p-2.5 text-brand">
                  <Building2 size={20} aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block font-semibold">{placement.host_establishment.name}</span>
                  <span className="block text-sm text-muted-foreground">
                    {placement.opportunity.title}
                  </span>
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-border pt-3 text-sm">
                <span className="text-muted-foreground">Status</span>
                <Pill tone={statusTone(placement.status)}>{placement.status}</Pill>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">Required items done</span>
                <span className="font-semibold tabular-nums">
                  {required ? `${finished} of ${required.length}` : "—"}
                </span>
              </div>
            </div>
          )}
        </Panel>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <TaskQueue className="lg:col-span-2" tasks={tasks} ready={!loading} />
        <Panel
          title="Checklist"
          description="Outstanding items first"
          action={<PanelLink to="/student/requirements">All</PanelLink>}
        >
          {loading ? (
            <PanelSkeleton rows={4} />
          ) : !rows?.length ? (
            <PanelMessage>No requirements for this cohort yet.</PanelMessage>
          ) : (
            <ul className="divide-y divide-border">
              {shownRows.map((row) => (
                <li key={row.id} className="flex items-center gap-3 px-5 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {row.requirement_type.name}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {row.is_required ? "Required" : "Optional"}
                      {row.due_at ? ` · due ${manila(row.due_at)}` : ""}
                    </span>
                  </span>
                  <Pill tone={row.done ? "success" : row.status === "rejected" ? "brand" : "warn"}>
                    {row.status.replaceAll("_", " ")}
                  </Pill>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel
        title="Top recommendations"
        description="Your latest saved matches, ranked by similarity score"
        action={<PanelLink to="/student/recommendations">All recommendations</PanelLink>}
      >
        {failed.matches ? (
          <PanelMessage>{failed.matches}</PanelMessage>
        ) : loading ? (
          <PanelSkeleton rows={2} />
        ) : !recommendations?.length ? (
          <div className="flex flex-col items-center gap-2 p-8 text-center">
            <span className="rounded-full bg-info-soft p-3 text-info">
              <ListOrdered size={22} aria-hidden="true" />
            </span>
            <p className="text-sm font-medium">No saved recommendations yet</p>
            <p className="text-xs text-muted-foreground">
              Recommendations use your competencies. Update them, then generate recommendations.
            </p>
          </div>
        ) : (
          <>
            <ul className="grid gap-3 p-5 md:grid-cols-3">
              {recommendations.slice(0, 3).map((item) => (
                <li key={item.id}>
                  <Link
                    to="/student/$section"
                    params={{ section: "recommendations" }}
                    className="block h-full rounded-xl border border-border p-4 transition-colors hover:border-brand/40 hover:bg-brand-soft/30"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex size-7 items-center justify-center rounded-full bg-brand-solid text-xs font-semibold text-brand-solid-foreground">
                        {item.rank}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        <SimilarityScoreLabel align="end" />{" "}
                        <span className="font-semibold text-foreground tabular-nums">
                          {formatSimilarity(item.similarity_score)}
                        </span>
                      </span>
                    </div>
                    <p className="mt-3 font-semibold">
                      {item.snapshot.host_name ?? "Host not recorded"}
                    </p>
                    <p className="mt-0.5 text-sm text-muted-foreground">
                      {item.snapshot.opportunity_title ?? "Internship opportunity"}
                    </p>
                    <p className="mt-3 text-xs text-muted-foreground">
                      {item.distance_km === null
                        ? "Distance not recorded"
                        : `${Number(item.distance_km).toFixed(1)} km straight-line`}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
            <p className="border-t border-border px-5 py-3 text-xs text-muted-foreground">
              Saved {manila(recommendations[0]!.generated_at)}. Slots may have changed since then; a
              similarity score is not a placement decision.
            </p>
          </>
        )}
      </Panel>
    </>
  );
}
