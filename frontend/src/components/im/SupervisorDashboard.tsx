import { BatchSelect, TestDataSwitch } from "./BatchControls";
import { forBatch, useBatch } from "./useBatch";
import { useState } from "react";
import { Briefcase, CircleCheck, ClipboardCheck, Clock, Hourglass, Star } from "lucide-react";
import { useSessionUser } from "./SessionGuard";
import { PageHeader, Pill, statusTone, studentName } from "./ui";
import { ErrorState } from "./ds";
import type { Placement } from "./MonitoringWorkspace";
import {
  Columns,
  Donut,
  KpiStrip,
  Panel,
  PanelLink,
  PanelMessage,
  PanelSkeleton,
  TaskQueue,
  type Task,
} from "./DashboardKit";
import { greeting, num, timeLabel, todayLabel, useEndpoint } from "./dashboardUtils";

type Dashboard = {
  stats: { label: string; value: number }[];
  generated_at: string;
};

const BASE = "/supervisor";
const day = (value: string | null) =>
  value
    ? new Date(value).toLocaleDateString("en-PH", {
        timeZone: "Asia/Manila",
        month: "short",
        day: "numeric",
      })
    : "Not set";

/**
 * Host supervisor dashboard. Counts come from the role-scoped GET /dashboard (the supervisor's own
 * interns only) and the intern list, with hours, from GET /placements (same scoping).
 */
export function SupervisorDashboard() {
  const user = useSessionUser();
  const [revision, setRevision] = useState(0);
  // The Batch selector: the supervisor's interns of one term, opening on the current term.
  const batch = useBatch();
  const dashboard = useEndpoint<Dashboard>(
    batch.ready ? forBatch("/dashboard", batch.selected) : null,
    revision,
  );
  const placements = useEndpoint<{ data: Placement[] }>(
    batch.ready ? forBatch("/placements?include=progress", batch.selected) : null,
    revision,
  );
  const ready = !!dashboard.data;
  const stat = (label: string) => dashboard.data?.stats.find((s) => s.label === label)?.value ?? 0;
  const value = (label: string) => (ready ? stat(label) : null);

  const logs = stat("Time logs awaiting verification");
  const active = stat("Active placements");
  const evaluations = stat("Submitted evaluations");
  const tasks: Task[] = [];
  if (logs)
    tasks.push({
      id: "logs",
      count: logs,
      tone: "warn",
      icon: Hourglass,
      title: "Time logs waiting for your verification",
      detail: "Interns' hours count only after you certify them",
      to: `${BASE}/attendance`,
      action: "Verify",
    });
  if (active > 0 && evaluations === 0)
    tasks.push({
      id: "evaluations",
      tone: "info",
      icon: Star,
      title: "No evaluation has been submitted yet",
      detail: `${num(active)} ${active === 1 ? "intern is" : "interns are"} on active placement`,
      to: `${BASE}/evaluations`,
      action: "Evaluate",
    });

  const status = [
    { label: "Pending", value: stat("Pending placements"), color: "var(--chart-3)" },
    { label: "Active", value: active, color: "var(--chart-4)" },
    { label: "Completed", value: stat("Completed placements"), color: "var(--chart-1)" },
  ];
  const interns = placements.data?.data ?? [];
  // Hours toward the requirement, one bar per intern (certified hours only).
  const hours = interns
    .filter((p) => p.progress)
    .map((p) => ({
      intern: studentName(p.student_enrollment.student.user).split(" ")[0] ?? "Intern",
      certified: Math.round((p.progress?.completed_minutes ?? 0) / 60),
      required: p.progress?.required_hours ?? 0,
    }))
    .slice(0, 8);
  const updated = timeLabel(dashboard.data?.generated_at);
  const listLoading = placements.loading && !placements.data;

  return (
    <div className="space-y-5">
      <PageHeader
        title={greeting(user.name)}
        subtitle={`${(user.companies ?? []).map((c) => c.name).join(", ") || "Company supervisor"} · ${todayLabel()}${updated ? ` · updated ${updated}` : ""}`}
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
            label: "Active interns",
            value: value("Active placements"),
            icon: Briefcase,
            to: `${BASE}/interns`,
            hint: "On placement now",
          },
          {
            label: "Completed",
            value: value("Completed placements"),
            icon: CircleCheck,
            to: `${BASE}/interns`,
            hint: "Finished placements",
          },
          {
            label: "Logs to verify",
            value: value("Time logs awaiting verification"),
            icon: Hourglass,
            to: `${BASE}/attendance`,
            ...(logs
              ? { accent: { text: "Waiting for you", tone: "warn" as const } }
              : { hint: "All verified" }),
          },
          {
            label: "Certified hours",
            value: value("Certified hours"),
            icon: Clock,
            to: `${BASE}/attendance`,
            hint: "Verified by you",
          },
          {
            label: "Evaluations",
            value: value("Submitted evaluations"),
            icon: ClipboardCheck,
            to: `${BASE}/evaluations`,
            hint: "Submitted",
          },
        ]}
      />

      <div className="grid gap-5 lg:grid-cols-3">
        <TaskQueue className="lg:col-span-2" tasks={tasks} ready={ready} />
        <Panel title="Your interns" description="Placements by status">
          {!ready ? (
            <PanelSkeleton />
          ) : (
            <Donut slices={status} totalLabel="interns" unit="interns" size={150} />
          )}
        </Panel>
      </div>

      <div className="grid gap-5 lg:grid-cols-5">
        <Panel
          className="lg:col-span-3"
          title="Hours per intern"
          description="Certified hours against the required hours"
          action={<PanelLink to={`${BASE}/attendance`}>Attendance</PanelLink>}
        >
          {listLoading ? (
            <PanelSkeleton rows={4} />
          ) : hours.length === 0 ? (
            <PanelMessage>Hours appear here once your interns start logging time.</PanelMessage>
          ) : (
            <Columns
              data={hours}
              xKey="intern"
              unit="hours"
              height={250}
              series={[
                { key: "certified", label: "Certified", color: "var(--chart-1)" },
                { key: "required", label: "Required", color: "var(--muted)" },
              ]}
            />
          )}
        </Panel>
        <Panel
          className="lg:col-span-2"
          title="Assigned interns"
          description="Most recent placements"
          action={<PanelLink to={`${BASE}/interns`}>All interns</PanelLink>}
        >
          {placements.error ? (
            <PanelMessage>{placements.error}</PanelMessage>
          ) : listLoading ? (
            <PanelSkeleton rows={4} />
          ) : interns.length === 0 ? (
            <PanelMessage>No interns are assigned to you yet.</PanelMessage>
          ) : (
            <ul className="divide-y divide-border">
              {interns.slice(0, 6).map((p) => (
                <li key={p.id} className="flex items-center gap-3 px-5 py-2.5">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">
                    {studentName(p.student_enrollment.student.user)
                      .split(" ")
                      .map((part) => part[0])
                      .slice(0, 2)
                      .join("")}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {studentName(p.student_enrollment.student.user)}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {p.opportunity.title} · {day(p.starts_on)} to {day(p.ends_on)}
                    </span>
                  </span>
                  <Pill tone={statusTone(p.status)}>{p.status}</Pill>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
