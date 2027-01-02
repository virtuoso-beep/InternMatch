import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Award,
  Building2,
  CalendarCheck,
  CircleCheck,
  FileCheck2,
  FileX,
  Hourglass,
  Lightbulb,
  Map,
  UserRound,
} from "lucide-react";
import { api } from "@/lib/api";
import { PlanBadge, ThisWeekLine, type HoursPlan, type ThisWeek } from "./HoursPlan";
import { shortDate } from "./shortDate";
import { useSessionUser } from "./SessionGuard";
import { FilterTabs, Pill, formatSimilarity } from "./ui";
import { AppLink, EmptyState, ErrorState, LoadingBlock, Skeleton } from "./ds";
import { SimilarityScoreLabel } from "./SimilarityScoreLabel";
import {
  DashboardHeader,
  InfoCard,
  NextTasks,
  ProgressBar,
  Shortcuts,
  StepsCard,
  type NextTask,
  type Step,
} from "./DashboardSteps";
import { counted, greeting, todayLabel, useEndpoint } from "./dashboardUtils";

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

const SHORTCUTS = [
  { label: "My internship", to: "/student/internship", icon: CalendarCheck },
  { label: "Requirements", to: "/student/requirements", icon: FileCheck2 },
  { label: "Suggestions", to: "/student/recommendations", icon: Building2 },
  { label: "Map", to: "/student/map", icon: Map },
];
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
    <div className="space-y-6">
      <DashboardHeader
        name={greeting(user.name)}
        about={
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
  const openRows = [...(rows ?? [])]
    .filter((row) => !row.done)
    .sort((a, b) => Number(b.is_required) - Number(a.is_required))
    .slice(0, 5);
  const profile = useEndpoint<{
    data: { contact_number: string | null; latitude: string | null };
  }>("/profile", 0);
  const skills = useEndpoint<{ data: unknown[] }>("/competencies", 0);
  const settled = !loading && !!(profile.data || profile.error) && !!(skills.data || skills.error);
  const details = !!profile.data?.data.contact_number && !!profile.data.data.latitude;
  const skillCount = skills.data?.data.length ?? 0;
  const status = placement?.status;
  const completed = status === "completed";

  const tasks: NextTask[] = [];
  progress?.flags.forEach((flag) =>
    tasks.push({
      id: `flag-${flag.code}`,
      tone: "problem",
      icon: AlertTriangle,
      title: "Your internship has an alert",
      about: flag.description,
      to: "/student/internship",
      action: "Open",
    }),
  );
  if (returned)
    tasks.push({
      id: "returned",
      count: returned,
      tone: "problem",
      icon: FileX,
      title: returned === 1 ? "document was returned" : "documents were returned",
      about: "Fix it and upload it again.",
      to: "/student/requirements",
      action: "Fix",
    });
  if (profile.data && !details)
    tasks.push({
      id: "profile",
      tone: "warn",
      icon: UserRound,
      title: "Add your phone number and home location",
      about: "So your coordinator can reach you, and companies near you come first.",
      to: "/student/profile",
      action: "Open my profile",
    });
  if (skills.data && !skillCount)
    tasks.push({
      id: "skills",
      tone: "warn",
      icon: Award,
      title: "Add your skills",
      about: "Pick the skills you have and how good you are at each.",
      to: "/student/competencies",
      action: "Add skills",
    });
  if (todo > 0)
    tasks.push({
      id: "todo",
      count: todo,
      tone: "warn",
      icon: FileCheck2,
      title: todo === 1 ? "requirement to submit" : "requirements to submit",
      about: placement
        ? "Your coordinator still needs them."
        : "Your coordinator needs them before you can be placed.",
      to: "/student/requirements",
      action: "Submit",
    });
  if (status === "approved")
    tasks.push({
      id: "approved",
      tone: "success",
      icon: CircleCheck,
      title: "Your placement is approved",
      about: "You can log your hours once your coordinator starts your internship.",
      to: "/student/internship",
      action: "View",
    });
  if (!placement && recommendations?.length === 0)
    tasks.push({
      id: "recommend",
      tone: "info",
      icon: Lightbulb,
      title: "See which companies fit you",
      about: "Suggestions are based on your skills.",
      to: "/student/recommendations",
      action: "Get suggestions",
    });

  const steps: Step[] = [
    {
      label: "My details",
      note: !profile.data ? "Not loaded" : details ? "Complete" : "Incomplete",
      state: !profile.data ? "idle" : details ? "done" : "wait",
      to: "/student/profile",
      icon: UserRound,
    },
    {
      label: "Skills",
      note: !skills.data ? "Not loaded" : skillCount ? `${skillCount} added` : "None yet",
      state: skillCount ? "done" : "idle",
      to: "/student/competencies",
      icon: Award,
    },
    {
      label: "Requirements",
      ...counted(!!checklist, finished, required?.length ?? 0, "approved"),
      to: "/student/requirements",
      icon: FileCheck2,
    },
    {
      label: "Company",
      note: !placement
        ? "Not placed yet"
        : status === "pending"
          ? "Waiting for approval"
          : ["active", "approved", "completed"].includes(status ?? "")
            ? "Placed"
            : (status ?? "").replace(/^./, (c) => c.toUpperCase()),
      state: !placement
        ? "idle"
        : ["active", "approved", "completed"].includes(status ?? "")
          ? "done"
          : "wait",
      to: "/student/internship",
      icon: Building2,
    },
    {
      label: "Hours",
      note:
        placement && failed.progress
          ? "Not loaded"
          : !placement || hours === null
            ? "Not started"
            : target
              ? `${number(hours)} of ${number(target)}`
              : `${number(hours)} hours`,
      state: !hours ? "idle" : target && hours >= target ? "done" : "wait",
      to: "/student/internship",
      icon: Hourglass,
    },
  ];
  const headline = completed
    ? "You finished your internship"
    : status === "active"
      ? "Your internship is in progress"
      : status === "approved"
        ? "Your placement is approved"
        : status === "pending"
          ? "Your placement is waiting for approval"
          : "Get ready for your internship";
  const problem = failed.requirements || failed.matches || failed.progress;

  return (
    <div className="space-y-8" aria-busy={!settled}>
      <StepsCard
        title={headline}
        about={
          placement
            ? `${placement.host_establishment.name} · ${placement.opportunity.title}.`
            : "Your coordinator chooses your company after reviewing your requirements."
        }
        good={completed}
        steps={steps}
        settled={settled}
      />
      {placement && progress?.this_week ? <ThisWeekLine week={progress.this_week} /> : null}
      <NextTasks tasks={tasks} settled={settled} />
      {settled && problem && (
        <p role="alert" className="text-[0.9375rem] text-[var(--problem)]">
          Some of your records could not be loaded: {problem}
        </p>
      )}
      {!settled ? (
        <Skeleton className="h-48 w-full rounded-2xl" />
      ) : (
        <div className="grid items-start gap-[18px] lg:grid-cols-2">
          {placement ? (
            <InfoCard
              title="Internship hours"
              link={{ to: "/student/internship", label: "Time logs" }}
            >
              <div className="space-y-3 px-6 py-5 max-sm:px-5">
                <p className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-[2rem] leading-none font-semibold tabular-nums">
                    {hours === null ? "—" : number(hours)}
                  </span>
                  <span className="text-[0.9375rem] text-muted-foreground">
                    {target ? `of ${number(target)} hours` : "hours"}
                  </span>
                  {progress?.plan?.status ? (
                    <span className="ml-auto">
                      <PlanBadge plan={progress.plan} />
                    </span>
                  ) : null}
                </p>
                <ProgressBar done={hours ?? 0} of={target ?? 0} />
                <p className="text-sm text-muted-foreground">
                  {progress?.remaining_minutes
                    ? `${number(progress.remaining_minutes / 60)} hours to go. `
                    : ""}
                  {progress?.plan?.status &&
                  progress.plan.status !== "completed" &&
                  progress.plan.projected_on
                    ? `You may finish on ${shortDate(progress.plan.projected_on)}. `
                    : ""}
                  {completed ? "" : "Hours count after your supervisor approves them."}
                </p>
              </div>
            </InfoCard>
          ) : (
            <InfoCard
              title="Suggested companies"
              link={{ to: "/student/recommendations", label: "See all" }}
            >
              {!recommendations?.length ? (
                <p className="px-6 py-5 text-[0.9375rem] text-muted-foreground max-sm:px-5">
                  No suggestions yet. Add your skills, then get suggestions.
                </p>
              ) : (
                <>
                  <ul className="divide-y divide-border">
                    {recommendations.slice(0, 3).map((item) => (
                      <li key={item.id}>
                        <AppLink
                          to="/student/recommendations"
                          className="flex items-center gap-4 px-6 py-3.5 transition-colors hover:bg-muted max-sm:px-5"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[0.9375rem] font-medium">
                              {item.snapshot.host_name ?? "Company not recorded"}
                            </span>
                            <span className="block truncate text-sm text-muted-foreground">
                              {item.snapshot.opportunity_title ?? "Internship"}
                              {item.distance_km !== null &&
                                ` · ${Number(item.distance_km).toFixed(1)} km`}
                            </span>
                          </span>
                          <span className="shrink-0 text-right text-sm text-muted-foreground">
                            <SimilarityScoreLabel align="end" />{" "}
                            <span className="font-semibold text-foreground tabular-nums">
                              {formatSimilarity(item.similarity_score)}
                            </span>
                          </span>
                        </AppLink>
                      </li>
                    ))}
                  </ul>
                  <p className="border-t border-border px-6 py-3 text-sm text-muted-foreground max-sm:px-5">
                    Saved {manila(recommendations[0]!.generated_at)}. Your coordinator makes the
                    decision.
                  </p>
                </>
              )}
            </InfoCard>
          )}
          <InfoCard title="Requirements" link={{ to: "/student/requirements", label: "See all" }}>
            {!rows?.length ? (
              <p className="px-6 py-5 text-[0.9375rem] text-muted-foreground max-sm:px-5">
                Your coordinator has not set requirements yet.
              </p>
            ) : !openRows.length ? (
              <p className="flex items-center gap-3 px-6 py-5 text-[0.9375rem] max-sm:px-5">
                <CircleCheck size={21} aria-hidden="true" className="shrink-0 text-success" />
                All your requirements are approved.
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {openRows.map((row) => (
                  <li key={row.id}>
                    <AppLink
                      to="/student/requirements"
                      className="flex items-center gap-3 px-6 py-3.5 transition-colors hover:bg-muted max-sm:px-5"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-[0.9375rem] font-medium">
                          {row.requirement_type.name}
                        </span>
                        <span className="block text-sm text-muted-foreground">
                          {row.is_required ? "Required" : "Optional"}
                          {row.due_at ? ` · due ${manila(row.due_at)}` : ""}
                        </span>
                      </span>
                      <Pill tone={row.status === "rejected" ? "danger" : "warn"}>
                        {row.status === "rejected" ? "returned" : row.status.replaceAll("_", " ")}
                      </Pill>
                    </AppLink>
                  </li>
                ))}
              </ul>
            )}
          </InfoCard>
        </div>
      )}
      <Shortcuts items={SHORTCUTS} />
    </div>
  );
}
