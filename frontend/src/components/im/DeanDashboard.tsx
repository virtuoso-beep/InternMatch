import { useState } from "react";
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  ChartColumn,
  Download,
  FileText,
  Flag,
  GraduationCap,
  ListChecks,
  MapPinOff,
  Stamp,
  UserCheck,
} from "lucide-react";
import { withSynthetic } from "@/lib/synthetic";
import { termName } from "@/lib/term";
import { useSessionUser } from "./SessionGuard";
import { AppLink, ErrorState, Skeleton } from "./ds";
import { FilterTabs, Pill } from "./ui";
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
import { counted, greeting, num, todayLabel, useEndpoint } from "./dashboardUtils";
import type { Data as Analytics } from "./ProgramAnalytics";
import { forBatch, useBatch } from "./useBatch";
import { useIncludeSynthetic } from "./useIncludeSynthetic";

type Dashboard = {
  stats: { label: string; value: number }[];
  programs: { id: number; code: string }[];
};
type Decisions = { counts?: Record<string, number> };
type ReportIndex = {
  reports: {
    data: {
      id: number;
      kind: string;
      program_term_id: number;
      approved_at: string | null;
      contains_synthetic?: boolean;
    }[];
  };
  cohorts: { id: number; program: { code: string }; academic_term: { name: string } }[];
};

const BASE = "/dean";
const KIND: Record<string, string> = {
  placement: "Placements",
  progress: "Student progress",
  hours: "Internship hours",
  requirements: "Requirements",
  evaluation: "Supervisor evaluations",
  recommendation: "Recommendations",
  summary: "Program summary",
  terminal: "OJT terminal report",
};
const SHORTCUTS = [
  { label: "Companies", to: `${BASE}/hosts`, icon: Building2 },
  { label: "Reports", to: `${BASE}/analytics`, icon: ChartColumn },
  { label: "Accreditation", to: `${BASE}/accreditation`, icon: FileText },
  { label: "Export data", to: `${BASE}/export`, icon: Download },
];

/**
 * Dean dashboard: how far the semester is, what waits for a decision, and each program. Figures come from
 * GET /dashboard and GET /program-analytics (the dean's programs, for the semester picked here); approvals and
 * lists are everything that waits, whatever its semester.
 */
export function DeanDashboard() {
  const user = useSessionUser();
  const [revision, setRevision] = useState(0);
  const [program, setProgram] = useState("");
  const [includeSynthetic] = useIncludeSynthetic();
  const batch = useBatch();
  const dashboard = useEndpoint<Dashboard>(
    batch.ready
      ? forBatch(
          withSynthetic(`/dashboard${program ? `?program_id=${program}` : ""}`, includeSynthetic),
          batch.selected,
        )
      : null,
    revision,
  );
  const analytics = useEndpoint<Analytics>(
    batch.ready
      ? forBatch(withSynthetic("/program-analytics", includeSynthetic), batch.selected)
      : null,
    revision,
  );
  const approvals = useEndpoint<Decisions>("/dean-approvals?status=pending&page=1", revision);
  const lists = useEndpoint<Decisions>("/placement-lists?tab=pending&page=1", revision);
  const reports = useEndpoint<ReportIndex>("/reports", revision);
  const retry = () => setRevision((v) => v + 1);
  const parts = [analytics, approvals, lists, reports];
  const settled = batch.ready && !!dashboard.data && parts.every((p) => p.data || p.error);
  const problem = parts.find((p) => p.error)?.error;

  const choices = dashboard.data?.programs ?? [];
  const code = choices.find((p) => String(p.id) === program)?.code ?? "";
  const programs = (analytics.data?.programs ?? []).filter((p) => !code || p.code === code);
  const students = programs.reduce((sum, p) => sum + p.enrollments, 0);
  const placed = programs.reduce((sum, p) => sum + p.placed, 0);
  const finished = programs.reduce((sum, p) => sum + p.completed, 0);
  const loaded = !!analytics.data;

  const toDecide = approvals.data?.counts?.["pending"] ?? 0;
  const listsWaiting = lists.data?.counts?.["pending"] ?? 0;
  const hosts = analytics.data?.hosts ?? [];
  const expiring = hosts.reduce((n, h) => n + h.agreements_expiring_90_days, 0);
  const uncovered = hosts.filter((h) => h.is_active && h.current_agreements === 0).length;
  const missing = analytics.data?.equity.missing_coordinates ?? 0;
  const tasks = (
    [
      {
        id: "approvals",
        count: toDecide,
        title: toDecide === 1 ? "request needs your approval" : "requests need your approval",
        about: "Agreements, endorsement letters and documents.",
        action: "Review",
        to: `${BASE}/approvals`,
        icon: Stamp,
        tone: "warn",
      },
      {
        id: "lists",
        count: listsWaiting,
        title:
          listsWaiting === 1 ? "final list needs your approval" : "final lists need your approval",
        about: "The students and their companies for a semester.",
        action: "Review lists",
        to: `${BASE}/placement-lists`,
        icon: ListChecks,
        tone: "warn",
      },
      {
        id: "uncovered",
        count: uncovered,
        title: uncovered === 1 ? "company has no agreement" : "companies have no agreement",
        about: "Students cannot be placed there until it has one.",
        action: "See companies",
        to: `${BASE}/hosts`,
        icon: AlertTriangle,
        tone: "problem",
      },
      {
        id: "expiring",
        count: expiring,
        title: expiring === 1 ? "agreement ends soon" : "agreements end soon",
        about: "Coordinators should renew before the next placements.",
        action: "See companies",
        to: `${BASE}/hosts`,
        icon: CalendarClock,
        tone: "warn",
      },
      {
        id: "locations",
        count: missing,
        title: missing === 1 ? "placement has no location" : "placements have no location",
        about: "Their distance cannot be measured.",
        action: "View",
        to: `${BASE}/equity`,
        icon: MapPinOff,
        tone: "info",
      },
    ] satisfies NextTask[]
  ).filter((task) => task.count > 0);

  const decision = (
    part: { data: Decisions | null },
    waiting: number,
  ): Pick<Step, "note" | "state"> =>
    !part.data
      ? { note: "Not loaded", state: "idle" }
      : waiting
        ? { note: `${num(waiting)} to approve`, state: "wait" }
        : { note: "None waiting", state: "done" };
  const steps: Step[] = [
    {
      label: "Students",
      note: !loaded ? "Not loaded" : students ? `${num(students)} enrolled` : "None yet",
      state: students ? "done" : "idle",
      to: `${BASE}/performance`,
      icon: GraduationCap,
    },
    {
      label: "Companies",
      ...counted(loaded, placed, students, "placed"),
      to: `${BASE}/performance`,
      icon: UserCheck,
    },
    {
      label: "Internship",
      ...counted(loaded, finished, students, "completed"),
      to: `${BASE}/performance`,
      icon: Flag,
    },
    {
      label: "Approvals",
      ...decision(approvals, toDecide),
      to: `${BASE}/approvals`,
      icon: Stamp,
    },
    {
      label: "Final lists",
      ...decision(lists, listsWaiting),
      to: `${BASE}/placement-lists`,
      icon: ListChecks,
    },
  ];
  const everyone = students > 0 && finished >= students;
  const latest = (reports.data?.reports.data ?? []).slice(0, 4);

  if (dashboard.error)
    return (
      <ErrorState title="Could not load the dashboard" message={dashboard.error} onRetry={retry} />
    );
  return (
    <div className="space-y-8" aria-busy={!settled}>
      <div className="space-y-6">
        <DashboardHeader
          name={greeting(user.name)}
          about={`${code || choices.map((p) => p.code).join(", ") || "No program assigned yet"} · ${todayLabel()}`}
        />
        {choices.length > 1 && (
          <FilterTabs
            label="Program"
            options={[
              ["", "All programs", undefined] as const,
              ...choices.map((p) => [String(p.id), p.code, undefined] as const),
            ]}
            value={program}
            onChange={setProgram}
          />
        )}
        <StepsCard
          title={
            !loaded
              ? "This semester"
              : !students
                ? "No students in this semester yet"
                : everyone
                  ? "All students finished their internship"
                  : "This semester is in progress"
          }
          about={
            !students
              ? "Figures appear once a coordinator adds students."
              : `${num(finished)} of ${num(students)} students completed their internship.`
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
        <Skeleton className="h-48 w-full rounded-2xl" />
      ) : (
        <div className="grid items-start gap-[18px] lg:grid-cols-2">
          <InfoCard title="Programs" link={{ to: `${BASE}/performance`, label: "See more" }}>
            {programs.length === 0 ? (
              <p className="px-6 py-5 text-[0.9375rem] text-muted-foreground max-sm:px-5">
                No programs are assigned to you yet.
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {programs.map((p) => (
                  <li key={p.code} className="px-6 py-4 max-sm:px-5">
                    <div className="mb-2 flex items-baseline justify-between gap-4 text-[0.9375rem]">
                      <span className="font-medium">{p.code}</span>
                      <span className="text-sm text-muted-foreground tabular-nums">
                        {p.enrollments
                          ? `${num(p.completed)} of ${num(p.enrollments)} completed`
                          : "No students yet"}
                      </span>
                    </div>
                    <ProgressBar done={p.completed} of={p.enrollments} />
                  </li>
                ))}
              </ul>
            )}
          </InfoCard>
          <InfoCard
            title="Approved reports"
            link={{ to: `${BASE}/accreditation`, label: "See all" }}
          >
            {latest.length === 0 ? (
              <p className="px-6 py-5 text-[0.9375rem] text-muted-foreground max-sm:px-5">
                Reports appear here after a coordinator approves them.
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {latest.map((r) => {
                  const cohort = reports.data?.cohorts.find((c) => c.id === r.program_term_id);
                  return (
                    <li key={r.id}>
                      <AppLink
                        to={`${BASE}/accreditation`}
                        className="flex items-center gap-3 px-6 py-3.5 transition-colors hover:bg-muted max-sm:px-5"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[0.9375rem] font-medium">
                            {KIND[r.kind] ?? r.kind}
                          </span>
                          <span className="block truncate text-sm text-muted-foreground">
                            {cohort
                              ? `${cohort.program.code} · ${termName(cohort.academic_term)}`
                              : "Assigned program"}
                            {r.approved_at &&
                              ` · approved ${new Date(r.approved_at).toLocaleDateString("en-PH", {
                                timeZone: "Asia/Manila",
                                dateStyle: "medium",
                              })}`}
                          </span>
                        </span>
                        {r.contains_synthetic && <Pill tone="warn">Contains test data</Pill>}
                      </AppLink>
                    </li>
                  );
                })}
              </ul>
            )}
          </InfoCard>
        </div>
      )}
      <Shortcuts items={SHORTCUTS} />
    </div>
  );
}
