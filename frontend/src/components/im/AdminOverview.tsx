import { BatchSelect, TestDataSwitch } from "./BatchControls";
import { forBatch, useBatch } from "./useBatch";
import { useIncludeSynthetic } from "./useIncludeSynthetic";
import { useState } from "react";
import {
  BookOpen,
  Briefcase,
  Building2,
  CalendarX,
  CircleCheck,
  GraduationCap,
  UserX,
  Users,
} from "lucide-react";
import { withSynthetic } from "@/lib/synthetic";
import { useSessionUser } from "./SessionGuard";
import { PageHeader, Pill, formatAction, formatDateTime } from "./ui";
import { ErrorState } from "./ds";
import {
  Donut,
  KpiStrip,
  Panel,
  PanelLink,
  PanelMessage,
  PanelSkeleton,
  TaskQueue,
  type Task,
} from "./DashboardKit";
import { greeting, todayLabel, useEndpoint } from "./dashboardUtils";

type Overview = {
  total_users: number;
  users_by_role: { role: string | null; total: number }[];
  programs: { id: number; code: string; name: string; cluster: string; is_active: boolean }[];
  programs_without_coordinator?: { id: number; code: string }[];
  terms: { id: number; is_active: boolean }[];
  chat_enabled: boolean;
  recent_activity: { id: number; action: string; created_at: string }[];
};
type SystemStats = { stats: { label: string; value: number }[]; generated_at: string };

const ROLES: [string, string, string][] = [
  ["student", "Students", "var(--chart-1)"],
  ["coordinator", "Coordinators", "var(--chart-2)"],
  ["supervisor", "Supervisors", "var(--chart-3)"],
  ["dean", "Deans", "var(--chart-4)"],
  ["admin", "Administrators", "var(--chart-5)"],
];

/**
 * Administrator overview. Account and program figures come from GET /admin/overview; placement,
 * host and opportunity counts from the system-wide GET /dashboard. Nothing is hard-coded.
 */
export function AdminOverview() {
  const user = useSessionUser();
  const [revision, setRevision] = useState(0);
  const [includeSynthetic] = useIncludeSynthetic();
  const overview = useEndpoint<Overview>(
    withSynthetic("/admin/overview", includeSynthetic),
    revision,
  );
  // Batch and "Include test data" filter the placement figures together; the batch opens on the current term.
  const batch = useBatch();
  const system = useEndpoint<SystemStats>(
    batch.ready ? forBatch(withSynthetic("/dashboard", includeSynthetic), batch.selected) : null,
    revision,
  );
  const retry = () => setRevision((v) => v + 1);
  const data = overview.data;
  const count = (role: string) => data?.users_by_role.find((r) => r.role === role)?.total ?? 0;
  const stat = (label: string) =>
    system.data ? (system.data.stats.find((x) => x.label === label)?.value ?? 0) : null;
  const noCoordinator = data?.programs_without_coordinator ?? [];
  const noOpenTerm = !!data && !data.terms.some((t) => t.is_active);

  const tasks: Task[] = [];
  if (noCoordinator.length)
    tasks.push({
      id: "coordinator",
      count: noCoordinator.length,
      tone: "danger",
      icon: UserX,
      title: `${noCoordinator.map((p) => p.code).join(", ")} ${noCoordinator.length === 1 ? "has" : "have"} no active coordinator`,
      detail: "No one can review or place students until a coordinator is assigned",
      to: "/admin/users",
      action: "Assign",
    });
  if (noOpenTerm)
    tasks.push({
      id: "term",
      tone: "warn",
      icon: CalendarX,
      title: "No academic term is open",
      detail: "Recommendations and placements need an active term",
      to: "/admin/terms",
      action: "Open a term",
    });

  const roles = ROLES.map(([role, label, color]) => ({ label, value: count(role), color }));
  const status = [
    { label: "Pending decision", value: stat("Pending placements") ?? 0, color: "var(--chart-3)" },
    { label: "Active", value: stat("Active placements") ?? 0, color: "var(--chart-4)" },
    { label: "Completed", value: stat("Completed placements") ?? 0, color: "var(--chart-1)" },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title={greeting(user.name)}
        subtitle={`System administrator · ${batch.batch?.label_with_dates ?? todayLabel()}`}
        aside={<BatchSelect state={batch} />}
        action={
          <>
            <TestDataSwitch />
          </>
        }
      />
      {overview.error && (
        <ErrorState title="Could not load the overview" message={overview.error} onRetry={retry} />
      )}

      <KpiStrip
        loading={!data || !system.data}
        items={[
          {
            label: "Accounts",
            value: data?.total_users ?? null,
            icon: Users,
            to: "/admin/users",
            hint: "All roles",
          },
          {
            label: "Students",
            value: data ? count("student") : null,
            icon: GraduationCap,
            to: "/admin/students",
            hint: "Student accounts",
          },
          {
            label: "Programs",
            value: data ? data.programs.filter((x) => x.is_active).length : null,
            icon: BookOpen,
            to: "/admin/programs",
            hint: "Active",
          },
          {
            label: "Companies",
            value: stat("Active hosts (system-wide)"),
            icon: Building2,
            to: "/admin/hosts",
            hint: "Active host establishments",
          },
          {
            label: "Opportunities",
            value: stat("Published opportunities (system-wide)"),
            icon: Briefcase,
            to: "/admin/opportunities",
            hint: "Published",
          },
          {
            label: "Active interns",
            value: stat("Active placements"),
            icon: CircleCheck,
            hint: "System-wide",
          },
        ]}
      />

      <div className="grid gap-5 lg:grid-cols-3">
        <TaskQueue className="lg:col-span-2" tasks={tasks} ready={!!data} />
        <Panel title="Accounts by role" description="Every account in the system">
          {!data ? (
            <PanelSkeleton />
          ) : (
            <Donut slices={roles} totalLabel="accounts" unit="accounts" size={150} />
          )}
        </Panel>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Panel title="Placement status" description="All placements in the system">
          {system.error ? (
            <PanelMessage>{system.error}</PanelMessage>
          ) : !system.data ? (
            <PanelSkeleton />
          ) : (
            <Donut slices={status} totalLabel="placements" unit="placements" size={150} />
          )}
        </Panel>
        <Panel
          title="Programs"
          description="Active programs and their coordinator"
          action={<PanelLink to="/admin/programs">Manage</PanelLink>}
        >
          {!data ? (
            <PanelSkeleton rows={4} />
          ) : data.programs.filter((x) => x.is_active).length === 0 ? (
            <PanelMessage>No programs yet.</PanelMessage>
          ) : (
            <ul className="divide-y divide-border">
              {data.programs
                .filter((x) => x.is_active)
                .map((x) => (
                  <li key={x.id} className="flex items-center gap-3 px-5 py-2.5">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{x.code}</span>
                      <span className="block truncate text-xs text-muted-foreground">{x.name}</span>
                    </span>
                    {noCoordinator.some((c) => c.id === x.id) ? (
                      <Pill tone="danger">No coordinator</Pill>
                    ) : (
                      <Pill tone="success">Ready</Pill>
                    )}
                  </li>
                ))}
            </ul>
          )}
        </Panel>
        <Panel
          title="Recent activity"
          description="Latest administrative actions"
          action={<PanelLink to="/admin/audit">Audit trail</PanelLink>}
        >
          {!data ? (
            <PanelSkeleton rows={4} />
          ) : data.recent_activity.length === 0 ? (
            <PanelMessage>No recorded activity.</PanelMessage>
          ) : (
            <ol className="space-y-0 px-5 py-3">
              {data.recent_activity.slice(0, 6).map((a, index, list) => (
                <li key={a.id} className="relative flex gap-3 pb-3 last:pb-0">
                  {index < list.length - 1 && (
                    <span
                      aria-hidden="true"
                      className="absolute top-3 left-[5px] h-full w-px bg-border"
                    />
                  )}
                  <span className="relative mt-1.5 size-[11px] shrink-0 rounded-full border-2 border-card bg-brand" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm">{formatAction(a.action)}</span>
                    <span className="block text-xs text-muted-foreground" title={a.created_at}>
                      {formatDateTime(a.created_at)}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          )}
          {data && (
            <div className="mt-auto flex items-center justify-between gap-3 border-t border-border px-5 py-3 text-sm">
              <span className="flex items-center gap-2">
                Chat
                <Pill tone={data.chat_enabled ? "success" : "muted"}>
                  {data.chat_enabled ? "On" : "Off"}
                </Pill>
              </span>
              <PanelLink to="/admin/chat-settings">Chat availability</PanelLink>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
