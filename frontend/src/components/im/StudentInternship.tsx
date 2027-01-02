import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "@tanstack/react-router";
import {
  Building2,
  Calendar,
  ChevronDown,
  CircleCheck,
  ClipboardList,
  Clock,
  FileCheck2,
  Flag,
  MapPin,
  MessageSquare,
  Star,
  TriangleAlert,
  UserCheck,
  type LucideIcon,
} from "lucide-react";
import { api } from "@/lib/api";
import { internshipTasks, type InternshipTask, type TaskSource } from "@/lib/internshipTasks";
import { campusName, openingText } from "@/lib/openingText";
import { AppLink, EmptyState, ErrorState, LoadingBlock } from "./ds";
import { ProgressBar } from "./DashboardSteps";
import { HTE_PERIOD } from "./EvaluationPanel";
import { FormationMarks, type FormationInfo } from "./FormationAttendance";
import { StudentInCampusTraining } from "./InCampusTraining";
import { PlacementMonitoring, type Monitoring, type Placement } from "./MonitoringWorkspace";
import { StudentPlaceProposals } from "./PlaceProposals";
import { RecordPanel, RecordTabs } from "./RecordWindow";
import { RotationAreasCard } from "./RotationAreasCard";
import { Select } from "./Select";
import { shortDate } from "./shortDate";
import { useSessionUser } from "./SessionGuard";
import { Button, PageHeader, Pill, cx, formatRating, statusTone, type Tone } from "./ui";

type Tab = "overview" | "attendance" | "journals" | "evaluations";
type Evaluations = {
  data: { period: string; status: string; weighted_percentage: number | null }[];
  hte_rubric: unknown;
  can_evaluate_host: boolean;
};
type StudentData = Omit<Monitoring, "progress"> & {
  progress: Monitoring["progress"] & { rules?: { uncertified_days?: number } };
};
type Conversation = { id: number; writable: boolean; participants: { role: string }[] };
/** What the Attendance or Journals tab opens by itself. */
type Start = { attendance?: true; week?: string };

const SECTIONS = {
  attendance: "Time logs",
  journals: "Weekly journals",
  evaluations: "Evaluations",
} as const;
const number = (value: number) => value.toLocaleString("en-PH", { maximumFractionDigits: 1 });
const things = (n: number, one: string) => `${number(n)} ${one}${n === 1 ? "" : "s"}`;
const manilaToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
const date = (value: string | null | undefined) => shortDate(value?.slice(0, 10) ?? null);
/** "Dec 7 to Dec 12, 2026" */
const period = (from: string | null, to: string | null) => {
  if (!from && !to) return "Not set yet";
  if (!from || !to) return from ? `From ${date(from)}` : `Until ${date(to)}`;
  const start = date(from);
  if (start === date(to)) return start;
  return `${from.slice(0, 4) === to.slice(0, 4) ? start.split(",")[0] : start} to ${date(to)}`;
};
/** "Tagum City Jail - Male Dormitory (BJMP)" without the letters at the end, for the list of internships. */
const briefly = (name: string) => campusName(name).replace(/ \([A-Z/ -]+\)$/, "");

/** The placements of the student, all pages of them. */
async function allPlacements() {
  const first = await api<{ data: Placement[]; last_page: number }>("/placements?page=1");
  const rest = await Promise.all(
    Array.from({ length: first.last_page - 1 }, (_, i) =>
      api<{ data: Placement[] }>(`/placements?page=${i + 2}`),
    ),
  );
  return [...first.data, ...rest.flatMap((page) => page.data)].sort((a, b) =>
    (b.starts_on ?? "").localeCompare(a.starts_on ?? ""),
  );
}

/** Student, My internship: the hours, what to do now and where, then attendance, journals and evaluations in tabs. */
export function StudentInternship() {
  const [placements, setPlacements] = useState<Placement[] | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setError("");
    allPlacements()
      .then((list) => {
        if (!active) return;
        setPlacements(list);
        // Opens on the internship of now (rotations have one per week), else on the latest.
        setSelected((list.find((item) => item.status === "active") ?? list[0])?.id ?? null);
      })
      .catch((cause: Error) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, [revision]);
  const placement = placements?.find((item) => item.id === selected);
  // The same company twice in a rotation is told apart by its dates.
  const label = (item: Placement) =>
    `${briefly(item.host_establishment.name)} (${
      item.status === "active" ? "current" : period(item.starts_on, item.ends_on)
    })`;
  return (
    <>
      <PageHeader
        title="My internship"
        action={
          placements &&
          placements.length > 1 && (
            <Select
              aria-label="Internship"
              value={selected ?? ""}
              onChange={(event) => setSelected(Number(event.target.value))}
              className="h-11 max-w-[26rem] rounded-xl pl-4 text-[0.9375rem] font-medium max-sm:w-full max-sm:max-w-full"
            >
              {placements.map((item) => (
                <option key={item.id} value={item.id}>
                  {label(item)}
                </option>
              ))}
            </Select>
          )
        }
      />
      {error && (
        <ErrorState
          title="Could not load your internship"
          message={error}
          onRetry={() => setRevision((value) => value + 1)}
        />
      )}
      {!placements && !error && <LoadingBlock label="Loading your internship" rows={4} />}
      {placements?.length === 0 && (
        <div className="space-y-4">
          <EmptyState
            title="You do not have a company yet"
            description="Your hours and journals appear here once your coordinator places you."
          />
          <StudentInCampusTraining />
          <StudentPlaceProposals />
        </div>
      )}
      {placement && <Internship key={placement.id} placement={placement} />}
    </>
  );
}

function Internship({ placement }: { placement: Placement }) {
  const [tab, setTab] = useState<Tab>("overview");
  const [start, setStart] = useState<Start>({});
  const open = (next: Tab, what: Start = {}) => {
    setStart(what);
    setTab(next);
  };
  return (
    <>
      <div className="-mt-6 mb-[1.125rem] border-b border-border">
        <RecordTabs
          id="internship"
          label="My internship"
          value={tab}
          onChange={(next) => open(next)}
          tabs={[
            { id: "overview", label: "Overview" },
            { id: "attendance", label: "Attendance" },
            { id: "journals", label: "Journals" },
            { id: "evaluations", label: "Evaluations" },
          ]}
        />
      </div>
      <RecordPanel id="internship" tab={tab}>
        {tab === "overview" ? (
          <Overview placement={placement} onOpen={open} />
        ) : (
          <PlacementMonitoring
            key={tab}
            placement={placement}
            section={SECTIONS[tab]}
            startAttendance={!!start.attendance}
            startWeek={start.week}
          />
        )}
      </RecordPanel>
    </>
  );
}

function Overview({
  placement,
  onOpen,
}: {
  placement: Placement;
  onOpen: (tab: Tab, what?: Start) => void;
}) {
  const [data, setData] = useState<StudentData | null>(null);
  // Without the evaluations the rest of the page still works.
  const [evaluations, setEvaluations] = useState<Evaluations | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setError("");
    Promise.all([
      api<StudentData>(`/placements/${placement.id}/monitoring`),
      api<Evaluations>(`/placements/${placement.id}/evaluations`).catch(() => null),
    ])
      .then(([monitoring, rated]) => {
        if (!active) return;
        setData(monitoring);
        setEvaluations(rated);
      })
      .catch((cause: Error) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, [placement.id, revision]);
  if (error)
    return (
      <ErrorState
        title="Could not load your progress"
        message={error}
        onRetry={() => setRevision((value) => value + 1)}
      />
    );
  if (!data) return <LoadingBlock label="Loading your progress" rows={4} />;

  const status = data.placement?.status ?? placement.status;
  const { progress } = data;
  const areas = data.features?.rotation_areas ?? [];
  const finished = status === "completed" || progress.remaining_minutes === 0;
  const source: TaskSource = {
    flags: progress.flags,
    logs: data.time_logs,
    journals: data.journals,
    startsOn: placement.starts_on,
    endsOn: placement.ends_on,
    deadline: progress.plan?.ends_on ?? placement.ends_on,
    today: manilaToday(),
    every: data.features?.report_every_weeks === 2 ? 2 : 1,
    canSubmit: status === "active" && !data.placement?.hours_certified_at,
    waitDays: progress.rules?.uncertified_days ?? null,
    rateCompany:
      finished &&
      !!evaluations?.can_evaluate_host &&
      !!evaluations.hte_rubric &&
      !evaluations.data.some((item) => item.period === HTE_PERIOD && item.status === "submitted"),
  };
  return (
    <div className="space-y-[1.125rem]">
      <HoursCard placement={placement} data={data} status={status} />
      <div className="grid items-start gap-[1.125rem] lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <Tasks tasks={internshipTasks(source)} onOpen={onOpen} />
        <div className="space-y-[1.125rem]">
          <Workplace placement={placement} data={data} status={status} evaluations={evaluations} />
          <StudentInCampusTraining compact />
        </div>
      </div>
      {areas.length > 0 && ["active", "completed", "incomplete"].includes(status) && (
        <RotationAreasCard
          placementId={placement.id}
          areas={areas}
          done={data.placement?.rotation_areas_done}
          canEdit={false}
          onSaved={() => setRevision((value) => value + 1)}
        />
      )}
      <StudentPlaceProposals />
    </div>
  );
}

const STATES: Record<string, [string, Tone]> = {
  pending: ["Waiting for approval", "warn"],
  approved: ["Approved, not started yet", "info"],
  completed: ["Completed", "success"],
  incomplete: ["Ended early", "warn"],
  cancelled: ["Cancelled", "muted"],
  rejected: ["Not approved", "danger"],
};

/** The hours of the whole internship: earlier companies of a rotation count too. */
function HoursCard({
  placement,
  data,
  status,
}: {
  placement: Placement;
  data: StudentData;
  status: string;
}) {
  const { progress } = data;
  const plan = progress.plan;
  // The plan also counts approved in-campus hours, as the finish date does.
  const done = plan?.required_hours ? plan.rendered_hours : progress.completed_minutes / 60;
  const of = plan?.required_hours ?? progress.required_hours;
  const left = plan?.hours_left ?? (of ? Math.max(0, of - done) : null);
  const late =
    plan?.status === "at_risk" ||
    progress.flags.some((flag) =>
      ["cannot_finish", "insufficient_hours", "behind_schedule"].includes(flag.code),
    );
  const [label, tone]: [string, Tone] =
    status !== "active"
      ? (STATES[status] ?? [status, "muted"])
      : left === 0
        ? ["Hours complete", "success"]
        : late
          ? ["Behind schedule", "warn"]
          : ["On schedule", "success"];
  const deadline = plan?.ends_on ?? placement.ends_on;
  const passed = !!deadline && deadline.slice(0, 10) < manilaToday();
  return (
    <section
      aria-label="Hours"
      className="rounded-2xl border border-border bg-card px-7 py-6 max-sm:px-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <p className="flex flex-wrap items-baseline gap-x-1.5">
          <span className="text-[2.75rem] leading-none font-bold tracking-tight tabular-nums">
            {number(done)}
          </span>
          <span className="text-lg text-muted-foreground">
            {of ? `of ${number(of)} hours done` : "hours done"}
          </span>
        </p>
        <Pill tone={tone}>{label}</Pill>
      </div>
      {!!of && (
        <div
          role="progressbar"
          aria-label="Hours done"
          aria-valuenow={Math.min(100, Math.round((done / of) * 100))}
          aria-valuemin={0}
          aria-valuemax={100}
          className="mt-3.5 [&>span]:h-3.5"
        >
          <ProgressBar done={done} of={of} />
        </div>
      )}
      <p className="mt-3 text-[0.9375rem] text-muted-foreground">
        {!of ? (
          "Your coordinator has not set the required hours yet."
        ) : left === 0 ? (
          <strong className="font-semibold text-foreground">You finished all your hours.</strong>
        ) : (
          <>
            <strong className="font-semibold text-foreground">
              {things(left ?? 0, "hour")} left
              {plan?.duty_days_needed ? `, about ${things(plan.duty_days_needed, "duty day")}` : ""}
              .
            </strong>{" "}
            {status === "active" && plan?.projected_on
              ? `At ${things(plan.hours_per_day, "hour")} a day, you may finish on ${date(plan.projected_on)}. `
              : ""}
            {status === "active" && deadline
              ? `The deadline ${passed ? "was" : "is"} ${date(deadline)}.`
              : ""}
          </>
        )}
      </p>
      {data.placement?.hours_certified_at && (
        <p className="mt-1 text-[0.9375rem] text-muted-foreground">
          Your coordinator certified {things((data.placement.certified_minutes ?? 0) / 60, "hour")}{" "}
          for this company.
        </p>
      )}
    </section>
  );
}

const ICONS: Record<InternshipTask["kind"], LucideIcon> = {
  message: MessageSquare,
  journal: ClipboardList,
  log: Clock,
  record: Clock,
  requirement: FileCheck2,
  rate: Star,
  notice: TriangleAlert,
};
const FIRST = 4;

function Tasks({
  tasks,
  onOpen,
}: {
  tasks: InternshipTask[];
  onOpen: (tab: Tab, what?: Start) => void;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? tasks : tasks.slice(0, FIRST);
  return (
    <section
      aria-labelledby="internship-tasks"
      className="overflow-hidden rounded-2xl border border-border bg-card"
    >
      <div className="flex min-h-16 items-center justify-between gap-4 border-b border-border px-6 py-3 max-sm:px-5">
        <h2 id="internship-tasks" className="text-lg font-semibold">
          What to do now
        </h2>
        {tasks.length > 0 && <Pill tone="warn">{things(tasks.length, "thing")}</Pill>}
      </div>
      {tasks.length === 0 ? (
        <p className="flex items-center gap-3 px-6 py-6 text-[0.9375rem] max-sm:px-5">
          <CircleCheck size={21} aria-hidden="true" className="shrink-0 text-success" />
          Nothing to do right now.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {shown.map((task, index) => {
            const Icon = ICONS[task.kind];
            return (
              <li
                key={task.id}
                className="flex items-center gap-4 px-6 py-4 max-sm:flex-wrap max-sm:px-5"
              >
                <span
                  aria-hidden="true"
                  className={cx(
                    "grid size-12 shrink-0 place-items-center rounded-xl",
                    task.tone === "problem"
                      ? "bg-[var(--problem-soft)] text-[var(--problem)]"
                      : "bg-warn-soft text-warn",
                  )}
                >
                  <Icon size={21} strokeWidth={1.8} />
                </span>
                <div className="min-w-0 flex-1 max-sm:basis-[60%]">
                  <h3 className="text-[0.9375rem] font-semibold">{task.title}</h3>
                  <p className="line-clamp-3 text-[0.9375rem] text-muted-foreground">
                    {task.about}
                  </p>
                </div>
                <TaskButton task={task} main={index === 0} onOpen={onOpen} />
              </li>
            );
          })}
        </ul>
      )}
      {tasks.length > FIRST && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          className="min-h-12 w-full border-t border-border text-[0.9375rem] font-semibold text-brand hover:bg-muted"
        >
          {all ? "Show less" : `Show all ${tasks.length}`}
        </button>
      )}
    </section>
  );
}

function TaskButton({
  task,
  main,
  onOpen,
}: {
  task: InternshipTask;
  main: boolean;
  onOpen: (tab: Tab, what?: Start) => void;
}) {
  const router = useRouter();
  const user = useSessionUser();
  const [busy, setBusy] = useState(false);
  // The conversation with the coordinator, or a new message when there is none yet.
  const message = async () => {
    setBusy(true);
    let id: number | undefined;
    try {
      const { data } = await api<{ data: Conversation[] }>("/chat/conversations");
      id = data
        .filter((chat) => chat.writable && chat.participants.some((p) => p.role === "coordinator"))
        .sort((a, b) => a.participants.length - b.participants.length)[0]?.id;
    } catch {
      // The messages page says what is wrong.
    }
    router.history.push(`/${user.role}/inbox?${id ? `conversation=${id}` : "new=direct"}`);
  };
  const look = "min-h-11 shrink-0 max-sm:w-full";
  const button = (label: string, act: () => void) => (
    <Button
      variant={main ? "primary" : "outline"}
      className={cx(look, "px-4")}
      disabled={busy}
      onClick={act}
    >
      {label}
      <span className="sr-only">: {task.title}</span>
    </Button>
  );
  switch (task.kind) {
    case "message":
      return button("Send message", () => void message());
    case "journal":
      return button(task.id === "journal" ? "Write journal" : "Fix journal", () =>
        onOpen("journals", task.week ? { week: task.week } : {}),
      );
    case "log":
      return button(task.id === "waiting" ? "View log" : "Fix log", () => onOpen("attendance"));
    case "record":
      return button("Record", () => onOpen("attendance", { attendance: true }));
    case "rate":
      return button("Rate", () => onOpen("evaluations"));
    case "requirement":
      return (
        <AppLink
          to="/student/requirements"
          className={cx(
            look,
            "inline-flex items-center justify-center rounded-lg px-4 text-sm font-semibold",
            main
              ? "bg-brand-solid text-brand-solid-foreground hover:opacity-90"
              : "border border-border bg-card hover:bg-muted",
          )}
        >
          Open
          <span className="sr-only">: {task.title}</span>
        </AppLink>
      );
    default:
      return task.id === "evaluation_pending" ? button("View", () => onOpen("evaluations")) : null;
  }
}

function Workplace({
  placement,
  data,
  status,
  evaluations,
}: {
  placement: Placement;
  data: StudentData;
  status: string;
  evaluations: Evaluations | null;
}) {
  const [more, setMore] = useState(false);
  const week = status === "active" ? data.progress.this_week : null;
  const formation: FormationInfo | null | undefined = data.formation;
  const scores = (evaluations?.data ?? []).filter(
    (item) => item.status === "submitted" && item.weighted_percentage !== null,
  );
  const moa = placement.moa;
  const today = manilaToday();
  const agreement = !moa
    ? "Not recorded"
    : (moa.lifecycle_status ??
      (moa.expires_on.slice(0, 10) < today
        ? "expired"
        : moa.effective_on.slice(0, 10) > today
          ? "not yet effective"
          : moa.status));
  const work = openingText({
    host_name: placement.host_establishment.name,
    title: placement.opportunity.title,
    description: placement.opportunity.description ?? null,
  }).type;
  return (
    <section
      aria-labelledby="internship-place"
      className="rounded-2xl border border-border bg-card px-6 pt-5 pb-3 max-sm:px-5"
    >
      <h2 id="internship-place" className="text-lg font-semibold">
        Where you work
      </h2>
      <dl className="mt-3 space-y-3.5">
        <Line icon={Building2} label="Company">
          {placement.host_establishment.name}
        </Line>
        <Line icon={UserCheck} label="Supervisor">
          {placement.supervisor?.name ?? "Not assigned yet"}
        </Line>
        <Line icon={Calendar} label="Dates">
          {period(placement.starts_on, placement.ends_on)}
        </Line>
        {week && (
          <Line icon={MapPin} label={`This week${week.platoon ? `, Platoon ${week.platoon}` : ""}`}>
            {week.text.replace(/^This week: /, "")}
          </Line>
        )}
        {formation && (
          <Line icon={Flag} label={`Every ${formation.day}, ${formation.time}`}>
            Formation at {briefly(formation.place)} first
          </Line>
        )}
      </dl>
      <button
        type="button"
        aria-expanded={more}
        aria-controls="internship-more"
        onClick={() => setMore(!more)}
        className="mt-2 -ml-1 inline-flex min-h-10 items-center gap-1.5 rounded-md px-1 text-sm font-semibold text-brand hover:underline"
      >
        {more ? "Less" : "More details"}
        <ChevronDown
          size={16}
          aria-hidden="true"
          className={cx("transition-transform", more && "rotate-180")}
        />
      </button>
      <div id="internship-more" hidden={!more} className="border-t border-border pt-3 pb-2">
        <dl className="space-y-2.5 text-[0.9375rem]">
          <Pair label="Program">{placement.student_enrollment.program_term.program.code}</Pair>
          {work !== "Practicum" && <Pair label="Type of work">{work}</Pair>}
          <Pair label="Agreement">
            <Pill tone={statusTone(agreement)}>{agreement}</Pill>
          </Pair>
          <Pair label="Average evaluation">
            {scores.length
              ? formatRating(
                  scores.reduce((sum, item) => sum + Number(item.weighted_percentage), 0) /
                    scores.length,
                )
              : evaluations
                ? "Not rated yet"
                : "Could not be loaded"}
          </Pair>
          {formation?.next_on && <Pair label="Next formation">{date(formation.next_on)}</Pair>}
        </dl>
        {formation && <FormationMarks info={formation} />}
      </div>
    </section>
  );
}

function Line({
  icon: Icon,
  label,
  children,
}: {
  icon: LucideIcon;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex gap-3.5">
      <Icon size={19} strokeWidth={1.8} aria-hidden="true" className="mt-0.5 shrink-0 text-brand" />
      <div className="min-w-0">
        <dt className="text-sm text-muted-foreground">{label}</dt>
        <dd className="text-[0.9375rem] font-semibold">{children}</dd>
      </div>
    </div>
  );
}

function Pair({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{children}</dd>
    </div>
  );
}
