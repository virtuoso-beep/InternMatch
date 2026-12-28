import { termName } from "@/lib/term";
import { BatchSelect, TestDataSwitch } from "./BatchControls";
import { forBatch, useBatch } from "./useBatch";
import { useIncludeSynthetic } from "./useIncludeSynthetic";
import { useState } from "react";
import {
  AlertTriangle,
  Briefcase,
  CircleCheck,
  Clock,
  FileSignature,
  GraduationCap,
  MapPinOff,
  Percent,
  TrendingUp,
} from "lucide-react";
import { withSynthetic } from "@/lib/synthetic";
import { useSessionUser } from "./SessionGuard";
import { FilterTabs, PageHeader, Pill } from "./ui";
import { ErrorState } from "./ds";
import type { Data as Analytics } from "./ProgramAnalytics";
import {
  Columns,
  Donut,
  KpiStrip,
  Legend,
  Panel,
  PanelLink,
  PanelMessage,
  PanelSkeleton,
  TaskQueue,
  TrendChart,
  type Task,
} from "./DashboardKit";
import { greeting, num, timeLabel, todayLabel, useEndpoint } from "./dashboardUtils";

type Dashboard = {
  stats: { label: string; value: number }[];
  programs: { id: number; code: string }[];
  generated_at: string;
};
type ReportRow = {
  id: number;
  kind: string;
  program_term_id: number;
  approved_at: string | null;
  contains_synthetic?: boolean;
};
type ReportIndex = {
  reports: { data: ReportRow[] };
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
const rate = (part: number, whole: number) =>
  whole ? `${((part / whole) * 100).toFixed(1)}%` : null;

/**
 * Dean executive dashboard. Every figure comes from the role-scoped endpoints GET /dashboard,
 * GET /program-analytics (the dean's assigned programs only) and GET /reports (approved
 * reports only); nothing is computed from downloaded record lists.
 */
export function DeanDashboard() {
  const user = useSessionUser();
  const [revision, setRevision] = useState(0);
  const [program, setProgram] = useState("");
  const [includeSynthetic] = useIncludeSynthetic();
  // Batch and "Include test data" filter every figure together; the batch opens on the current term.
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
  const reports = useEndpoint<ReportIndex>("/reports", revision);
  const retry = () => setRevision((v) => v + 1);
  const ready = !!dashboard.data;
  const stat = (label: string) => dashboard.data?.stats.find((s) => s.label === label)?.value ?? 0;
  const value = (label: string) => (ready ? stat(label) : null);
  const code = dashboard.data?.programs.find((p) => String(p.id) === program)?.code ?? "";
  const programs = (analytics.data?.programs ?? []).filter((p) => !code || p.code === code);
  const enrollments = programs.reduce((sum, p) => sum + p.enrollments, 0);
  const placed = programs.reduce((sum, p) => sum + p.placed, 0);
  const completed = programs.reduce((sum, p) => sum + p.completed, 0);

  const hosts = analytics.data?.hosts ?? [];
  const expiring = hosts.reduce((n, h) => n + h.agreements_expiring_90_days, 0);
  const uncovered = hosts.filter((h) => h.is_active && h.current_agreements === 0).length;
  const missing = analytics.data?.equity.missing_coordinates ?? 0;
  const tasks: Task[] = (
    [
      {
        id: "uncovered",
        count: uncovered,
        tone: "danger",
        icon: AlertTriangle,
        title: "Active companies without a current agreement",
        detail: "Students cannot be placed there until one is recorded",
        to: `${BASE}/hosts`,
        action: "View",
      },
      {
        id: "expiring",
        count: expiring,
        tone: "warn",
        icon: FileSignature,
        title: "Memorandum of Agreement expiring within 60 days",
        detail: "Coordinators should renew them before the next placements",
        to: `${BASE}/hosts`,
        action: "View",
      },
      {
        id: "coords",
        count: missing,
        tone: "info",
        icon: MapPinOff,
        title: "Placements without saved locations",
        detail: "Distance cannot be measured for these",
        to: `${BASE}/equity`,
        action: "View",
      },
    ] satisfies Task[]
  ).filter((task) => task.count > 0);

  const status = [
    { label: "Pending decision", value: stat("Pending placements"), color: "var(--chart-3)" },
    { label: "Active", value: stat("Active placements"), color: "var(--chart-4)" },
    { label: "Completed", value: stat("Completed placements"), color: "var(--chart-1)" },
  ];
  const comparison = programs.map((p) => ({
    program: p.code,
    placement: p.placement_rate === null ? 0 : Number(p.placement_rate.toFixed(1)),
    completion: p.completion_rate === null ? 0 : Number(p.completion_rate.toFixed(1)),
  }));
  const weekly = (analytics.data?.weekly ?? []).map((w) => ({
    week: w.label,
    hours: w.certified_hours,
    interns: w.interns,
  }));
  const weeklyTotal = weekly.reduce((n, w) => n + w.hours, 0);
  const distance = (analytics.data?.equity.bands ?? []).map((b) => ({
    band: b.label,
    placements: b.value,
  }));
  const cohorts = reports.data?.cohorts ?? [];
  const latest = (reports.data?.reports.data ?? []).slice(0, 5);
  const updated = timeLabel(dashboard.data?.generated_at);
  const analyticsLoading = analytics.loading && !analytics.data;

  return (
    <div className="space-y-5">
      <PageHeader
        title={greeting(user.name)}
        subtitle={`${code ? `Program ${code}` : "All assigned programs"} · ${batch.batch?.label_with_dates ?? todayLabel()}${updated ? ` · updated ${updated}` : ""}`}
        aside={<BatchSelect state={batch} />}
        action={
          <>
            <TestDataSwitch />
          </>
        }
      />
      {(dashboard.data?.programs.length ?? 0) > 1 && (
        <FilterTabs
          label="Program"
          options={[
            ["", "All programs", undefined] as const,
            ...(dashboard.data?.programs ?? []).map(
              (p) => [String(p.id), p.code, undefined] as const,
            ),
          ]}
          value={program}
          onChange={setProgram}
        />
      )}
      {dashboard.error && (
        <ErrorState
          title="Could not load the dashboard"
          message={dashboard.error}
          onRetry={retry}
        />
      )}

      <KpiStrip
        loading={!ready}
        items={[
          {
            label: "Students",
            value: value("Enrollment records"),
            icon: GraduationCap,
            hint: "Enrollment records",
          },
          {
            label: "Active interns",
            value: value("Active placements"),
            icon: Briefcase,
            hint: "On placement now",
          },
          {
            label: "Completed",
            value: value("Completed placements"),
            icon: CircleCheck,
            hint: "Finished placements",
          },
          {
            label: "Certified hours",
            value: value("Certified hours"),
            icon: Clock,
            hint: "Supervisor-verified",
          },
          {
            label: "Placement rate",
            value: analytics.data ? (rate(placed, enrollments) ?? "—") : null,
            icon: Percent,
            to: `${BASE}/performance`,
            hint: "Of enrollment records",
          },
          {
            label: "Completion rate",
            value: analytics.data ? (rate(completed, enrollments) ?? "—") : null,
            icon: TrendingUp,
            to: `${BASE}/performance`,
            hint: "Of enrollment records",
          },
        ]}
      />

      <div className="grid gap-5 lg:grid-cols-3">
        <TaskQueue className="lg:col-span-2" tasks={tasks} ready={!analyticsLoading} />
        <Panel title="Placement status" description="Placement records right now">
          {!ready ? (
            <PanelSkeleton />
          ) : (
            <Donut slices={status} totalLabel="placements" unit="placements" size={150} />
          )}
        </Panel>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Panel
          className="lg:col-span-2"
          title="Placement and completion by program"
          description="Share of enrollment records"
          action={<PanelLink to={`${BASE}/performance`}>Program performance</PanelLink>}
        >
          {analyticsLoading ? (
            <PanelSkeleton rows={4} />
          ) : comparison.length === 0 || enrollments === 0 ? (
            <PanelMessage>Rates appear once students are enrolled in your programs.</PanelMessage>
          ) : (
            <>
              <Columns
                data={comparison}
                xKey="program"
                unit="%"
                max={100}
                height={240}
                series={[
                  { key: "placement", label: "Placement rate", color: "var(--chart-4)" },
                  { key: "completion", label: "Completion rate", color: "var(--chart-1)" },
                ]}
              />
              <Legend
                items={[
                  { label: "Placement rate", color: "var(--chart-4)" },
                  { label: "Completion rate", color: "var(--chart-1)" },
                ]}
              />
            </>
          )}
        </Panel>
        <Panel
          title="Distance to the company"
          description={
            analytics.data?.equity.median_km !== null &&
            analytics.data?.equity.median_km !== undefined
              ? `Straight line · median ${analytics.data.equity.median_km} km`
              : "Straight line, not travel time"
          }
          action={<PanelLink to={`${BASE}/equity`}>Placement equity</PanelLink>}
        >
          {analyticsLoading ? (
            <PanelSkeleton rows={4} />
          ) : distance.every((d) => d.placements === 0) ? (
            <PanelMessage>
              Distances appear once placed students and companies have locations.
            </PanelMessage>
          ) : (
            <Columns
              data={distance}
              xKey="band"
              unit="placements"
              height={230}
              series={[{ key: "placements", label: "Placements", color: "var(--brand)" }]}
            />
          )}
        </Panel>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Panel
          className="lg:col-span-2"
          title="Certified hours per week"
          description={
            analytics.data ? `Last 16 weeks · ${num(weeklyTotal)} hours certified` : "Last 16 weeks"
          }
        >
          {analyticsLoading ? (
            <PanelSkeleton rows={4} />
          ) : weeklyTotal === 0 ? (
            <PanelMessage>Hours appear here once supervisors certify time logs.</PanelMessage>
          ) : (
            <TrendChart
              data={weekly}
              xKey="week"
              unit="hours"
              height={240}
              series={[{ key: "hours", label: "Certified hours", color: "var(--brand)" }]}
            />
          )}
        </Panel>
        <Panel
          title="Approved reports"
          description="Latest coordinator-approved snapshots"
          action={<PanelLink to={`${BASE}/accreditation`}>All reports</PanelLink>}
        >
          {reports.error ? (
            <PanelMessage>{reports.error}</PanelMessage>
          ) : reports.loading && !reports.data ? (
            <PanelSkeleton rows={4} />
          ) : latest.length === 0 ? (
            <PanelMessage>Reports appear here after a coordinator approves them.</PanelMessage>
          ) : (
            <ul className="divide-y divide-border">
              {latest.map((r) => {
                const cohort = cohorts.find((c) => c.id === r.program_term_id);
                return (
                  <li key={r.id} className="flex items-center gap-3 px-5 py-2.5">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">
                        {KIND[r.kind] ?? r.kind} · #{r.id}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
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
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
