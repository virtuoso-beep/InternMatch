import { BatchSelect, TestDataSwitch } from "./BatchControls";
import { forBatch, useBatch } from "./useBatch";
import { useIncludeSynthetic } from "./useIncludeSynthetic";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  CalendarX,
  Briefcase,
  CircleCheck,
  ClipboardCheck,
  Clock,
  FileSignature,
  GraduationCap,
  Hourglass,
  Ticket,
  UserSearch,
} from "lucide-react";
import { withSynthetic } from "@/lib/synthetic";
import { useSessionUser } from "./SessionGuard";
import { PageHeader, Pill } from "./ui";
import { ErrorState } from "./ds";
import type { Data as Analytics } from "./ProgramAnalytics";
import {
  BarList,
  Columns,
  Donut,
  KpiStrip,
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
  generated_at: string;
};

const BASE = "/coordinator";
const ADMIN_TOOLS: [string, string][] = [
  ["User accounts", "users"],
  ["Roles & permissions", "roles"],
  ["Student import", "student-import"],
  ["Programs & curriculum", "programs"],
  ["Academic terms", "terms"],
  ["Chat availability", "chat-settings"],
  ["Backup & recovery", "backup"],
  ["System settings", "settings"],
];

/**
 * Practicum Coordinator dashboard. Every figure comes from the role-scoped endpoints
 * GET /dashboard and GET /program-analytics (the coordinator's assigned program only);
 * nothing is computed from downloaded record lists and nothing is hard-coded.
 */
export function CoordinatorDashboard() {
  const user = useSessionUser();
  const [revision, setRevision] = useState(0);
  const [includeSynthetic] = useIncludeSynthetic();
  // Batch and "Include test data" filter every figure together; the batch opens on the current term.
  const batch = useBatch();
  const dashboard = useEndpoint<Dashboard>(
    batch.ready ? forBatch(withSynthetic("/dashboard", includeSynthetic), batch.selected) : null,
    revision,
  );
  const analytics = useEndpoint<Analytics>(
    batch.ready
      ? forBatch(withSynthetic("/program-analytics", includeSynthetic), batch.selected)
      : null,
    revision,
  );
  const ready = !!dashboard.data;
  const stat = (label: string) => dashboard.data?.stats.find((s) => s.label === label)?.value ?? 0;
  const value = (label: string) => (ready ? stat(label) : null);
  const expiring =
    analytics.data?.hosts.reduce((sum, h) => sum + h.agreements_expiring_90_days, 0) ?? 0;

  const tasks: Task[] = (
    [
      {
        id: "flags",
        count: stat("Students needing attention (open monitoring flags)"),
        tone: "danger",
        icon: AlertTriangle,
        title: "Students with a monitoring flag",
        detail: "Behind schedule, missing logs or at risk of not finishing hours",
        to: `${BASE}/progress`,
        action: "Check progress",
      },
      {
        id: "pending",
        count: stat("Pending placements"),
        tone: "warn",
        icon: Hourglass,
        title: "Placements waiting for your decision",
        detail: "Approve or decline the proposed company",
        to: `${BASE}/approvals`,
        action: "Decide",
      },
      {
        id: "submissions",
        count: stat("Submissions awaiting review"),
        tone: "warn",
        icon: ClipboardCheck,
        title: "Documents to review",
        detail: "Student requirement submissions",
        to: `${BASE}/requirements`,
        action: "Review",
      },
      {
        id: "logs",
        count: stat("Time logs awaiting verification"),
        tone: "info",
        icon: Clock,
        title: "Time logs waiting for the supervisor",
        detail: "Hours count only after the company supervisor certifies them",
        to: `${BASE}/progress`,
        action: "View",
      },
      {
        id: "owed",
        count: stat("Students who still owe internship hours"),
        tone: "warn",
        icon: Clock,
        title: "Students who still owe internship hours",
        detail: "Their deployment ended early. Place them again to finish the remaining hours",
        to: `${BASE}/approvals`,
        action: "Place",
      },
      {
        id: "open-closed-term",
        count: stat("Deployments still open in a closed term"),
        tone: "danger",
        icon: CalendarX,
        title: "Deployments still open after the term closed",
        detail: "End them, or end them as incomplete if the hours are not done",
        to: `${BASE}/progress`,
        action: "Review",
      },
      {
        id: "overdue",
        count: stat("Approved placements past their end date"),
        tone: "danger",
        icon: CalendarX,
        title: "Approved placements whose end date has passed",
        detail: "They never started. Set new dates or decide again",
        to: `${BASE}/progress`,
        action: "Fix dates",
      },
      {
        id: "incomplete",
        count: stat("Awaiting students with incomplete requirements"),
        tone: "info",
        icon: FileSignature,
        title: "Unplaced students with missing requirements",
        detail: "They cannot be placed until these are complete",
        to: `${BASE}/requirements`,
        action: "Open",
      },
      {
        id: "moa",
        count: expiring,
        tone: "warn",
        icon: FileSignature,
        title: "Memorandum of Agreement expiring within 60 days",
        detail: "Renew them before placing more students",
        to: `${BASE}/moa`,
        action: "Open",
      },
    ] satisfies Task[]
  ).filter((task) => (task.count ?? 0) > 0);

  const awaiting = stat("Students awaiting placement");
  const status = [
    { label: "Awaiting placement", value: awaiting, color: "var(--muted-foreground)" },
    { label: "Pending decision", value: stat("Pending placements"), color: "var(--chart-3)" },
    { label: "Active", value: stat("Active placements"), color: "var(--chart-4)" },
    { label: "Completed", value: stat("Completed placements"), color: "var(--chart-1)" },
  ];
  const programs = analytics.data?.programs ?? [];
  const enrolled = programs.reduce((n, p) => n + p.enrollments, 0);
  const placed = programs.reduce((n, p) => n + p.placed, 0);
  const completed = programs.reduce((n, p) => n + p.completed, 0);
  const rate = (part: number) => (enrolled ? `${Math.round((part / enrolled) * 100)}%` : "—");
  const evaluated = programs.filter((p) => p.evaluation_percent !== null);
  const evaluationAverage = evaluated.length
    ? evaluated.reduce((n, p) => n + (p.evaluation_percent ?? 0), 0) / evaluated.length
    : null;

  const weekly = (analytics.data?.weekly ?? []).map((w) => ({
    week: w.label,
    hours: w.certified_hours,
    interns: w.interns,
  }));
  const weeklyTotal = weekly.reduce((n, w) => n + w.hours, 0);
  const lastWeek = weekly.at(-1)?.hours ?? 0;
  const shortBand: Record<string, string> = {
    "0.90 to 1.00": "0.90+",
    "0.80 to under 0.90": "0.80-0.89",
    "0.70 to under 0.80": "0.70-0.79",
    "Below 0.70": "Below 0.70",
  };
  const similarity = (analytics.data?.similarity_bands ?? []).map((b) => ({
    band: shortBand[b.label] ?? b.label,
    students: b.value,
  }));
  const distance = (analytics.data?.equity.bands ?? []).map((b) => ({
    band: b.label,
    placements: b.value,
  }));
  const demand = (analytics.data?.competency_demand ?? []).slice(0, 6);
  const hosts = [...(analytics.data?.hosts ?? [])]
    .sort(
      (a, b) =>
        b.agreements_expiring_90_days - a.agreements_expiring_90_days ||
        a.current_agreements - b.current_agreements,
    )
    .slice(0, 5);
  const updated = timeLabel(dashboard.data?.generated_at);
  const analyticsLoading = analytics.loading && !analytics.data;

  return (
    <div className="space-y-5">
      <PageHeader
        title={greeting(user.name)}
        subtitle={`${user.program_label ?? "Your assigned program"} · ${batch.batch?.label_with_dates ?? todayLabel()}${updated ? ` · updated ${updated}` : ""}`}
        aside={<BatchSelect state={batch} />}
        action={
          <>
            <TestDataSwitch />
          </>
        }
      />

      {dashboard.error && (
        <ErrorState
          title="Could not load the dashboard"
          message={dashboard.error}
          onRetry={() => setRevision((v) => v + 1)}
        />
      )}

      <KpiStrip
        loading={!ready}
        items={[
          {
            label: "Students",
            value: value("Enrollment records"),
            icon: GraduationCap,
            to: `${BASE}/students`,
            hint: "Enrollment records",
          },
          {
            label: "Awaiting placement",
            value: ready ? awaiting : null,
            icon: UserSearch,
            to: `${BASE}/recommendations`,
            hint: "Not yet placed",
          },
          {
            label: "Active interns",
            value: value("Active placements"),
            icon: Briefcase,
            to: `${BASE}/progress`,
            hint: "Placements in progress",
          },
          {
            label: "Certified hours",
            value: value("Certified hours"),
            icon: Clock,
            to: `${BASE}/progress`,
            ...(weekly.length && lastWeek
              ? { accent: { text: `+${num(lastWeek)} this week`, tone: "success" as const } }
              : { hint: "Verified by supervisors" }),
          },
          {
            label: "Open slots",
            value: value("Available placement slots"),
            icon: Ticket,
            to: `${BASE}/opportunities`,
            hint: "With a valid agreement",
          },
        ]}
      />

      <div className="grid gap-5 lg:grid-cols-3">
        <TaskQueue className="lg:col-span-2" tasks={tasks} ready={ready} />
        <Panel
          title="Placement status"
          description="Where your students are right now"
          action={<PanelLink to={`${BASE}/approvals`}>Approvals</PanelLink>}
        >
          {!ready ? (
            <PanelSkeleton />
          ) : (
            <>
              <Donut slices={status} totalLabel="students" unit="students" size={150} />
              <dl className="grid grid-cols-3 gap-2 border-t border-border px-5 py-3.5 text-center">
                {[
                  ["Placed", rate(placed)],
                  ["Completed", rate(completed)],
                  [
                    "Evaluation",
                    evaluationAverage === null ? "—" : `${evaluationAverage.toFixed(0)}%`,
                  ],
                ].map(([label, figure]) => (
                  <div key={label}>
                    <dt className="text-[11px] text-muted-foreground">{label}</dt>
                    <dd className="text-base font-semibold tabular-nums">{figure}</dd>
                  </div>
                ))}
              </dl>
            </>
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
          action={<PanelLink to={`${BASE}/progress`}>Internship progress</PanelLink>}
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
          title="How well students match"
          description="Saved recommendations by similarity score"
          action={<PanelLink to={`${BASE}/recommendations`}>Recommendations</PanelLink>}
        >
          {analyticsLoading ? (
            <PanelSkeleton rows={4} />
          ) : similarity.every((b) => b.students === 0) ? (
            <PanelMessage>Scores appear once recommendations are generated.</PanelMessage>
          ) : (
            <Columns
              data={similarity}
              xKey="band"
              unit="recommendations"
              height={240}
              series={[{ key: "students", label: "Recommendations", color: "var(--chart-4)" }]}
            />
          )}
        </Panel>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Panel
          title="Skills companies ask for"
          description="Open opportunities listing each skill"
          action={<PanelLink to={`${BASE}/opportunities`}>Opportunities</PanelLink>}
        >
          {analyticsLoading ? (
            <PanelSkeleton rows={4} />
          ) : demand.length === 0 ? (
            <PanelMessage>No open opportunity lists a skill yet.</PanelMessage>
          ) : (
            <BarList rows={demand} />
          )}
        </Panel>
        <Panel
          title="Distance to the company"
          description={
            analytics.data?.equity.median_km !== null &&
            analytics.data?.equity.median_km !== undefined
              ? `Straight line · median ${analytics.data.equity.median_km} km`
              : "Straight line from the student's home"
          }
          action={<PanelLink to={`${BASE}/map`}>Map</PanelLink>}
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
        <Panel
          title="Company agreements"
          description="Expiring soonest first"
          action={<PanelLink to={`${BASE}/hosts`}>All companies</PanelLink>}
        >
          {analytics.error ? (
            <PanelMessage>{analytics.error}</PanelMessage>
          ) : analyticsLoading ? (
            <PanelSkeleton rows={4} />
          ) : hosts.length === 0 ? (
            <PanelMessage>No companies are linked to your program yet.</PanelMessage>
          ) : (
            <ul className="divide-y divide-border">
              {hosts.map((h) => (
                <li key={h.id} className="flex items-center gap-3 px-5 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{h.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {h.city || "City not recorded"}
                      {!h.is_active && " · Inactive"}
                    </span>
                  </span>
                  {h.current_agreements === 0 ? (
                    <Pill tone="danger">No agreement</Pill>
                  ) : h.agreements_expiring_90_days > 0 ? (
                    <Pill tone="warn">Expiring soon</Pill>
                  ) : (
                    <Pill tone="success">Valid</Pill>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="Administration" description="System tools for the practicum office">
        <div className="grid gap-2 p-5 sm:grid-cols-2 lg:grid-cols-4">
          {ADMIN_TOOLS.map(([label, section]) => (
            <Link
              key={section}
              to="/coordinator/$section"
              params={{ section }}
              className="rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted"
            >
              {label}
            </Link>
          ))}
        </div>
      </Panel>

      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <CircleCheck size={13} aria-hidden="true" />
        Certified hours count supervisor-verified time logs only. Figures cover your assigned
        program{includeSynthetic ? " and include test data" : ""}.
      </p>
    </div>
  );
}
