import { useEffect, useState } from "react";
import {
  Activity,
  BarChart3,
  Building2,
  CalendarClock,
  CalendarX2,
  ClipboardCheck,
  Clock,
  FileClock,
  FileX2,
  GraduationCap,
  HeartPulse,
  Hourglass,
  MapPinOff,
  Upload,
  UserCheck,
} from "lucide-react";
import { api } from "@/lib/api";
import { neverExpires } from "@/lib/agreement";
import { withSynthetic } from "@/lib/synthetic";
import { useSessionUser } from "./SessionGuard";
import { ErrorState } from "./ds";
import {
  DashboardHeader,
  NextTasks,
  Shortcuts,
  StepsCard,
  type NextTask,
  type Step,
} from "./DashboardSteps";
import type { Data as Analytics } from "./ProgramAnalytics";
import { counted, greeting, num, todayLabel, useEndpoint, type Counted } from "./dashboardUtils";
import { useBatch } from "./useBatch";
import { useIncludeSynthetic } from "./useIncludeSynthetic";
import { useTermChoice } from "./useSemester";

type Dashboard = { stats: { label: string; value: number }[] };
type Counts = { counts?: Record<string, number> };
const BASE = "/coordinator";
const SHORTCUTS = [
  { label: "Students", to: `${BASE}/students`, icon: GraduationCap },
  { label: "Import from Excel", to: `${BASE}/student-import`, icon: Upload },
  { label: "Companies", to: `${BASE}/hosts`, icon: Building2 },
  { label: "Reports", to: `${BASE}/analytics`, icon: BarChart3 },
];
/** All documents, students with some to submit, and the document's name when it is the same single one for all of them. */
function useMissing(path: string, revision: number) {
  const [state, setState] = useState<{
    count: number;
    only: string;
    documents: number;
  } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setState(null);
    setError("");
    type Page = Parameters<typeof import("./RequirementWorkspace").missingNames>[0][];
    const load = async () => {
      const page = (n: number) =>
        api<{
          data: Page;
          last_page: number;
          total: number;
          summary: { total: number };
        }>(`${path}&page=${n}`);
      const first = await page(1);
      let only = "";
      // Only said when every student was looked at.
      if (first.total > 0 && first.last_page <= 3) {
        const rest = await Promise.all(
          Array.from({ length: first.last_page - 1 }, (_, i) => page(i + 2)),
        );
        const { missingNames } = await import("./RequirementWorkspace");
        const names = [first, ...rest].flatMap((p) => p.data).map(missingNames);
        const name = names[0]?.[0];
        if (name && names.every((list) => list.length === 1 && list[0] === name)) only = name;
      }
      if (active)
        setState({
          count: first.total,
          only,
          documents: first.summary.total,
        });
    };
    load().catch((cause: Error) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, [path, revision]);
  return { state, error };
}

type ProgressPage = {
  data: {
    step: { code: string };
    progress: { required_hours: number | null; completed_minutes: number };
  }[];
  last_page: number;
  counts: { all: number };
};

/** Of the students with a company: how many there are, reached their hours, and finished. */
function useProgress(path: string, revision: number) {
  const [state, setState] = useState<{ placed: number; hours: number; finished: number } | null>(
    null,
  );
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setState(null);
    setError("");
    const page = (n: number) => api<ProgressPage>(`${path}page=${n}`);
    const load = async () => {
      const first = await page(1);
      const rest = await Promise.all(
        Array.from({ length: first.last_page - 1 }, (_, i) => page(i + 2)),
      );
      const rows = [first, ...rest].flatMap((p) => p.data);
      if (active)
        setState({
          placed: first.counts.all,
          hours: rows.filter(
            ({ progress: p }) => !!p.required_hours && p.completed_minutes >= p.required_hours * 60,
          ).length,
          finished: rows.filter((row) => row.step.code === "done").length,
        });
    };
    load().catch((cause: Error) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, [path, revision]);
  return { state, error };
}

/**
 * Practicum Coordinator dashboard: the steps of the semester, and what to do next. Every figure comes from the coordinator's own
 * endpoints for the semester picked here; charts are in Reports.
 */
export function CoordinatorDashboard() {
  const user = useSessionUser();
  const [revision, setRevision] = useState(0);
  const [includeSynthetic] = useIncludeSynthetic();
  const { period, historyTerm } = useTermChoice();
  // "All past semesters" is for lists; here it means the current one, like the rest of this page.
  const past = period === "history" && historyTerm;
  const dashboard = useEndpoint<Dashboard>(
    withSynthetic(`/dashboard${past ? `?academic_term_id=${historyTerm}` : ""}`, includeSynthetic),
    revision,
  );
  const analytics = useEndpoint<Analytics>(
    withSynthetic("/program-analytics", includeSynthetic),
    revision,
  );
  const scope = past ? `period=history&history_term_id=${historyTerm}&` : "";
  const progress = useProgress(`/internship-progress?${scope}`, revision);
  const evaluations = useEndpoint<Counts>(
    `/placements?${scope}page=1&include=evaluations`,
    revision,
  );
  const missing = useMissing(
    withSynthetic(
      `/requirement-tracking?show=missing${past ? `&period=history&history_term_id=${historyTerm}` : ""}`,
      includeSynthetic,
    ),
    revision,
  );
  const moas = useEndpoint<
    Counts & { data: { expires_on: string | null }[]; last_page: number; total?: number }
  >("/moas?page=1&status=no_document", revision);
  const hosts = useEndpoint<Counts>("/hosts?page=1", revision);
  const dean = useEndpoint<Counts>("/dean-approvals?status=pending&page=1", revision);
  const lists = useEndpoint<{ data: unknown[]; total?: number }>(
    "/placement-lists?tab=pending&page=1",
    revision,
  );

  // The final placement list of this semester, which the Dean approves.
  const batch = useBatch();
  const list = useEndpoint<{ status: string }>(
    batch.selected ? `/placement-lists/batch?academic_term_id=${batch.selected}` : null,
    revision,
  );

  const stat = (label: string) => dashboard.data?.stats.find((s) => s.label === label)?.value ?? 0;
  const expiring =
    analytics.data?.hosts.reduce((sum, h) => sum + h.agreements_expiring_90_days, 0) ?? 0;
  // Training inside the university never expires and needs no signed file.
  const noFile = !moas.data
    ? 0
    : moas.data.last_page > 1
      ? (moas.data.counts?.["no_document"] ?? 0)
      : moas.data.data.filter((item) => !neverExpires(item.expires_on)).length;
  const unmapped = hosts.data?.counts?.["missing"] ?? 0;
  const withDean =
    (dean.data?.counts?.["pending"] ?? 0) + (lists.data?.total ?? lists.data?.data.length ?? 0);
  const owing = missing.state?.count ?? 0;
  const only = missing.state?.only;

  const flags = stat("Students needing attention (open monitoring flags)");
  const pending = stat("Pending placements");
  const review = stat("Submissions awaiting review");
  const logs = stat("Time logs awaiting verification");
  const hours = stat("Students who still owe internship hours");
  const open = stat("Deployments still open in a closed term");
  const overdue = stat("Approved placements past their end date");
  const tasks = (
    [
      {
        id: "review",
        count: review,
        title: review === 1 ? "document needs your review" : "documents need your review",
        about: "Approve each one, or return it.",
        action: "Review",
        to: `${BASE}/requirements`,
        icon: ClipboardCheck,
        tone: "warn",
      },
      {
        id: "pending",
        count: pending,
        title: pending === 1 ? "placement needs your approval" : "placements need your approval",
        about: "Check the company, then approve.",
        action: "Decide",
        to: `${BASE}/approvals`,
        icon: UserCheck,
        tone: "warn",
      },
      {
        id: "flags",
        count: flags,
        title: flags === 1 ? "student needs attention" : "students need attention",
        about: "There is an alert about their internship.",
        action: "Check",
        to: `${BASE}/progress`,
        icon: Activity,
        tone: "problem",
      },
      {
        id: "documents",
        count: owing,
        title: only
          ? `${owing === 1 ? "student needs" : "students need"} ${/^[AEIOU]/i.test(only) ? "an" : "a"} ${only}`
          : owing === 1
            ? "student has missing documents"
            : "students have missing documents",
        about: only
          ? "It is the last document they have to submit."
          : "They still have to submit them.",
        action: "See students",
        to: `${BASE}/requirements?show=missing`,
        icon: only && /medical|health/i.test(only) ? HeartPulse : FileClock,
        tone: "warn",
      },
      {
        id: "no-file",
        count: noFile,
        title: noFile === 1 ? "agreement has no file" : "agreements have no file",
        about: "Upload the signed copy for each one.",
        action: "Upload files",
        to: `${BASE}/moa?show=no_document`,
        icon: FileX2,
        tone: "problem",
      },
      {
        id: "unmapped",
        count: unmapped,
        title: unmapped === 1 ? "company is not on the map" : "companies are not on the map",
        about: "Add where they are located.",
        action: "Add locations",
        to: `${BASE}/hosts?show=missing`,
        icon: MapPinOff,
        tone: "problem",
      },
      {
        id: "owed",
        count: hours,
        title: hours === 1 ? "student still owes hours" : "students still owe hours",
        about: "Give them a company to finish their hours.",
        action: "Place students",
        to: `${BASE}/approvals`,
        icon: Hourglass,
        tone: "warn",
      },
      {
        id: "overdue",
        count: overdue,
        title:
          overdue === 1 ? "placement is past its end date" : "placements are past their end date",
        about: "They were approved but never started.",
        action: "Fix dates",
        to: `${BASE}/progress`,
        icon: CalendarX2,
        tone: "problem",
      },
      {
        id: "open-closed-term",
        count: open,
        title: open === 1 ? "internship is still open" : "internships are still open",
        about: "The semester has ended. Complete or extend each one.",
        action: "Review",
        to: `${BASE}/progress`,
        icon: CalendarX2,
        tone: "warn",
      },
      {
        id: "moa",
        count: expiring,
        title: expiring === 1 ? "agreement ends soon" : "agreements end soon",
        about: "Renew before the end date.",
        action: "See agreements",
        to: `${BASE}/moa?show=expiring`,
        icon: CalendarClock,
        tone: "warn",
      },
      // Someone else's turn, so it comes last.
      {
        id: "logs",
        count: logs,
        title:
          logs === 1 ? "time log waits for the supervisor" : "time logs wait for the supervisor",
        about: "You can remind the supervisors.",
        action: "View",
        to: `${BASE}/progress`,
        icon: Clock,
        tone: "info",
      },
    ] satisfies NextTask[]
  ).filter((task) => task.count > 0);

  const parts = [dashboard, analytics, evaluations, moas, hosts, dean, lists];
  const problem =
    missing.error || progress.error || list.error || parts.find((part) => part.error)?.error;
  // Shown once every part has answered, so nothing appears one after another.
  const settled =
    !!dashboard.data &&
    !!(missing.state || missing.error) &&
    !!(progress.state || progress.error) &&
    batch.ready &&
    !!(!batch.selected || list.data || list.error) &&
    parts.every((p) => p.data || p.error);

  const students = stat("Enrollment records");
  const { placed = 0, hours: hoursDone = 0, finished = 0 } = progress.state ?? {};
  const placements = evaluations.data?.counts?.["all"] ?? 0;
  const documents = missing.state?.documents ?? 0;
  const requirements: Counted = !missing.state
    ? { note: "Not loaded", state: "idle" }
    : owing
      ? { note: `${num(owing)} incomplete`, state: "wait" }
      : review
        ? { note: `${num(review)} to review`, state: "wait" }
        : documents
          ? { note: "All complete", state: "done" }
          : { note: "None yet", state: "idle" };
  const listStatus = list.data?.status;
  // What the Dean still has is not split by semester, so it speaks for the current one only.
  const approval: Counted =
    listStatus === "approved"
      ? { note: "List approved", state: "done" }
      : listStatus === "pending" || (!past && withDean > 0)
        ? { note: "Waiting", state: "wait" }
        : !listStatus
          ? { note: list.error ? "Not loaded" : "None yet", state: "idle" }
          : listStatus === "not_submitted"
            ? { note: "Not sent yet", state: "idle" }
            : { note: "Returned", state: "wait" };
  const steps: Step[] = [
    {
      label: "Students",
      note: students ? `${num(students)} added` : "None yet",
      state: students ? "done" : "idle",
      to: `${BASE}/students`,
      icon: GraduationCap,
    },
    {
      label: "Companies",
      ...counted(!!progress.state, placed, students, "placed"),
      to: `${BASE}/${placed < students ? "approvals" : "placement-list"}`,
      icon: UserCheck,
    },
    {
      label: "Hours",
      ...counted(!!progress.state, hoursDone, students, "finished"),
      to: `${BASE}/progress`,
      icon: Hourglass,
    },
    {
      label: "Evaluations",
      // A rotation student has one placement, and one evaluation, per station.
      ...counted(
        !!evaluations.data,
        placements - (evaluations.data?.counts?.["no_evaluation"] ?? 0),
        Math.max(students, placements),
        "submitted",
      ),
      to: `${BASE}/evaluations`,
      icon: ClipboardCheck,
    },
    {
      label: "Requirements",
      ...requirements,
      to: `${BASE}/requirements${owing ? "?show=missing" : ""}`,
      icon: only && /medical|health/i.test(only) ? HeartPulse : FileClock,
    },
    {
      label: "Dean approval",
      ...approval,
      to: `${BASE}/${approval.note === "Waiting" ? "dean-approvals" : "placement-list"}`,
      icon: Clock,
    },
  ];
  const left = steps.filter((step) => step.state !== "done").length;
  const everyone = !!progress.state && students > 0 && finished >= students;
  const headline = !students
    ? "No students in this semester yet"
    : !left
      ? "This semester is finished"
      : everyone
        ? "This semester is almost finished"
        : "This semester is in progress";
  const about = !students
    ? "Add students or import them from Excel to begin."
    : !progress.state
      ? ""
      : everyone
        ? `All ${num(students)} students completed their internship.`
        : `${num(finished)} of ${num(students)} students completed their internship.`;
  const programs = (analytics.data?.programs ?? []).map((program) => program.code).join(", ");
  const retry = () => setRevision((v) => v + 1);

  if (dashboard.error)
    return (
      <ErrorState title="Could not load the dashboard" message={dashboard.error} onRetry={retry} />
    );
  return (
    <div className="space-y-8" aria-busy={!settled}>
      <div className="space-y-6">
        <DashboardHeader
          name={greeting(user.name)}
          about={[programs, todayLabel()].filter(Boolean).join(" · ")}
        />
        <StepsCard title={headline} about={about} good={everyone} steps={steps} settled={settled} />
      </div>
      <NextTasks tasks={tasks} settled={settled} />
      {settled && problem && (
        <ErrorState title="Some figures could not be loaded" message={problem} onRetry={retry} />
      )}
      <Shortcuts items={SHORTCUTS} />
    </div>
  );
}
