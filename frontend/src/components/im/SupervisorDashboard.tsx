import { useState } from "react";
import {
  AlertTriangle,
  Briefcase,
  ClipboardCheck,
  ClipboardList,
  Clock,
  FileSignature,
  Flag,
  GraduationCap,
  Hourglass,
} from "lucide-react";
import { useSessionUser } from "./SessionGuard";
import { AppLink, ErrorState, Skeleton } from "./ds";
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
import { counted, greeting, num, todayLabel, useAllPages, useEndpoint } from "./dashboardUtils";
import type { Placement } from "./MonitoringWorkspace";
import { studentName } from "./ui";
import { forBatch, useBatch } from "./useBatch";

type Dashboard = { stats: { label: string; value: number }[] };
type Counts = { counts?: { attention?: number } };

const BASE = "/supervisor";
const SHORTCUTS = [
  { label: "Interns", to: `${BASE}/interns`, icon: GraduationCap },
  { label: "Hours", to: `${BASE}/attendance`, icon: Clock },
  { label: "Openings", to: `${BASE}/opportunities`, icon: Briefcase },
  { label: "Agreements", to: `${BASE}/moa`, icon: FileSignature },
];
const FIRST_INTERNS = 5;
const minutesOf = (p: Placement) => p.progress?.completed_minutes ?? 0;
const requiredOf = (p: Placement) => (p.progress?.required_hours ?? 0) * 60;

/**
 * Host supervisor dashboard: the steps of the internship, what to do next, and each intern's hours. Counts come from
 * GET /dashboard and GET /placements (the supervisor's own interns, for the semester picked here).
 */
export function SupervisorDashboard() {
  const user = useSessionUser();
  const [revision, setRevision] = useState(0);
  const batch = useBatch();
  // Asked again once the semester is known; until then nothing is shown.
  const dashboard = useEndpoint<Dashboard>(
    batch.ready ? forBatch("/dashboard", batch.selected) : null,
    revision,
  );
  const alerts = useEndpoint<Counts>(
    batch.ready ? forBatch("/placements?page=1", batch.selected) : null,
    revision,
  );
  const placements = useAllPages<Placement>(
    batch.ready ? forBatch("/placements?include=progress,evaluations", batch.selected) : null,
    revision,
  );
  const settled =
    batch.ready &&
    !!dashboard.data &&
    !!(alerts.data || alerts.error) &&
    !!(placements.rows || placements.error);
  const retry = () => setRevision((v) => v + 1);

  // Placements that were turned down or cancelled are not the supervisor's interns.
  const interns = (placements.rows ?? []).filter(
    (p) => !["pending", "rejected", "cancelled"].includes(p.status),
  );
  const total = interns.length;
  const loaded = !!placements.rows;
  const hoursDone = interns.filter(
    (p) => requiredOf(p) > 0 && minutesOf(p) >= requiredOf(p),
  ).length;
  const evaluated = interns.filter((p) => (p.evaluations?.length ?? 0) > 0).length;
  const finished = interns.filter((p) => p.status === "completed").length;
  const logs =
    dashboard.data?.stats.find((s) => s.label === "Time logs awaiting verification")?.value ?? 0;
  const attention = alerts.data?.counts?.attention ?? 0;
  const toEvaluate = total - evaluated;

  const tasks = (
    [
      {
        id: "logs",
        count: logs,
        title: logs === 1 ? "time log to approve" : "time logs to approve",
        about: "Hours count only after you approve them.",
        action: "Check hours",
        to: `${BASE}/attendance`,
        icon: Hourglass,
        tone: "warn",
      },
      {
        id: "evaluations",
        count: loaded ? toEvaluate : 0,
        title: toEvaluate === 1 ? "intern has no evaluation" : "interns have no evaluation",
        about: "Score each intern before the internship ends.",
        action: "Evaluate",
        to: `${BASE}/evaluations`,
        icon: ClipboardCheck,
        tone: "warn",
      },
      {
        id: "attention",
        count: attention,
        title: attention === 1 ? "intern needs attention" : "interns need attention",
        about: "There is an alert about their internship.",
        action: "See interns",
        to: `${BASE}/interns`,
        icon: AlertTriangle,
        tone: "problem",
      },
    ] satisfies NextTask[]
  ).filter((task) => task.count > 0);

  const steps: Step[] = [
    {
      label: "Interns",
      note: !loaded ? "Not loaded" : total ? `${num(total)} assigned` : "None yet",
      state: total ? "done" : "idle",
      to: `${BASE}/interns`,
      icon: GraduationCap,
    },
    {
      label: "Time logs",
      note: logs ? `${num(logs)} to approve` : total ? "All checked" : "None yet",
      state: logs ? "wait" : total ? "done" : "idle",
      to: `${BASE}/attendance`,
      icon: Clock,
    },
    {
      label: "Hours",
      ...counted(loaded, hoursDone, total, "finished"),
      to: `${BASE}/attendance`,
      icon: Hourglass,
    },
    {
      label: "Evaluations",
      ...counted(loaded, evaluated, total, "submitted"),
      to: `${BASE}/evaluations`,
      icon: ClipboardList,
    },
    {
      label: "Internship",
      ...counted(loaded, finished, total, "completed"),
      to: `${BASE}/interns`,
      icon: Flag,
    },
  ];
  const everyone = total > 0 && finished === total;
  const problem = placements.error || alerts.error;

  if (dashboard.error)
    return (
      <ErrorState title="Could not load the dashboard" message={dashboard.error} onRetry={retry} />
    );
  return (
    <div className="space-y-8" aria-busy={!settled}>
      <div className="space-y-6">
        <DashboardHeader
          name={greeting(user.name)}
          about={`${(user.companies ?? []).map((c) => c.name).join(", ") || "Company supervisor"} · ${todayLabel()}`}
        />
        <StepsCard
          title={
            !loaded
              ? "Your interns"
              : !total
                ? "No interns in this semester yet"
                : everyone
                  ? "All your interns are finished"
                  : `You have ${num(total)} ${total === 1 ? "intern" : "interns"} this semester`
          }
          about={
            !loaded
              ? ""
              : !total
                ? "Interns appear here after a coordinator places them with you."
                : `${num(hoursDone)} of ${num(total)} finished their hours.`
          }
          good={everyone}
          steps={steps}
          settled={settled}
        />
      </div>
      <NextTasks tasks={tasks} settled={settled} />
      {settled && problem && (
        <ErrorState title="Some figures could not be loaded" message={problem} onRetry={retry} />
      )}
      {!settled ? (
        <Skeleton className="h-40 w-full rounded-2xl" />
      ) : (
        total > 0 && (
          <InfoCard title="Your interns" link={{ to: `${BASE}/interns`, label: "See all" }}>
            <ul className="divide-y divide-border">
              {interns.slice(0, FIRST_INTERNS).map((p) => {
                const required = requiredOf(p);
                return (
                  <li key={p.id}>
                    <AppLink
                      to={`${BASE}/interns`}
                      className="flex items-center gap-x-8 gap-y-2 px-6 py-4 transition-colors hover:bg-muted max-sm:flex-col max-sm:items-stretch max-sm:px-5"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[0.9375rem] font-medium">
                          {studentName(p.student_enrollment.student.user)}
                        </span>
                        <span className="block truncate text-sm text-muted-foreground">
                          {p.opportunity.title}
                        </span>
                      </span>
                      <span className="w-72 max-w-full shrink-0 max-sm:w-full">
                        <span className="mb-1.5 block text-sm tabular-nums">
                          {required
                            ? `${num(minutesOf(p) / 60)} of ${num(required / 60)} hours`
                            : `${num(minutesOf(p) / 60)} hours`}
                        </span>
                        <ProgressBar done={minutesOf(p)} of={required} />
                      </span>
                    </AppLink>
                  </li>
                );
              })}
            </ul>
          </InfoCard>
        )
      )}
      <Shortcuts items={SHORTCUTS} />
    </div>
  );
}
