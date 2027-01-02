import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, CircleAlert } from "lucide-react";
import { api, mutate } from "@/lib/api";
import { ATTENDANCE_STATUS } from "@/lib/attendance";
import { internWeeks, journalParts, weekEnd, type InternWeek } from "@/lib/internWeeks";
import { ConfirmButton, ReasonButton } from "./actions";
import { ProgressBar } from "./DashboardSteps";
import { EvaluationPanel } from "./EvaluationPanel";
import type { FinishCheck, Journal, Log, Monitoring, Placement } from "./MonitoringWorkspace";
import {
  CheckRow,
  Mark,
  RecordAvatar,
  RecordCard,
  RecordPanel,
  RecordTabs,
  type RecordTab,
} from "./RecordWindow";
import { RotationAreasCard } from "./RotationAreasCard";
import { Select } from "./Select";
import { logWarnings } from "./TimeLogTable";
import { Pill, ViewModal, cx, studentName, type Tone } from "./ui";
import { VisitLog } from "./VisitLog";

type Week = InternWeek<Log, Journal>;
export type RecordsTab = "weeks" | "evaluations" | "next";

const STATE: Record<string, { label: string; tone: Tone }> = {
  pending: { label: "Waiting for approval", tone: "muted" },
  approved: { label: "Not started", tone: "info" },
  active: { label: "Interning now", tone: "info" },
  completed: { label: "Completed", tone: "success" },
  incomplete: { label: "Incomplete", tone: "warn" },
  cancelled: { label: "Cancelled", tone: "muted" },
  rejected: { label: "Not approved", tone: "muted" },
};
const JOURNAL: Record<string, { label: string; tone: Tone }> = {
  draft: { label: "Draft, not sent yet", tone: "muted" },
  submitted: { label: "Your turn", tone: "warn" },
  approved: { label: "Approved", tone: "success" },
  rejected: { label: "Returned to student", tone: "warn" },
};
const WEEK: Record<Week["state"], { label: string; tone: Tone }> = {
  turn: { label: "Your turn", tone: "warn" },
  open: { label: "Not all approved", tone: "warn" },
  done: { label: "Approved", tone: "success" },
};

const date = (value: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString("en-PH", options);
const dayText = (value: string | null | undefined, year = true) =>
  value
    ? date(value, { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}) })
    : "not set";
const clock = (value: string) =>
  new Date(value).toLocaleTimeString("en-PH", {
    timeZone: "Asia/Manila",
    hour: "numeric",
    minute: "2-digit",
  });
const logDay = (value: string) =>
  new Date(value).toLocaleDateString("en-PH", {
    timeZone: "Asia/Manila",
    weekday: "short",
    month: "short",
    day: "numeric",
  });
/** 480 → "8 h", 455 → "7 h 35 min" */
const length = (minutes: number) => {
  const whole = Math.round(minutes);
  const rest = whole % 60;
  return `${Math.floor(whole / 60)} h${rest ? ` ${rest} min` : ""}`;
};
/** 486, or 120.5 when it is not a whole number. */
const hours = (minutes: number) => String(Math.round(minutes / 6) / 10);
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const worked = (log: Log) =>
  log.credited_minutes ??
  Math.max(0, (Date.parse(log.time_out) - Date.parse(log.time_in)) / 60000 - log.break_minutes);
const weekDates = (week: Week, weeks = 1) =>
  `${dayText(week.key, false)} to ${dayText(weekEnd(week.key, weeks), false)}`;
const weekName = (week: Week) => (week.number ? `Week ${week.number}` : "Week");
const isReady = (check: FinishCheck) =>
  check.hours.done &&
  check.attendance.done &&
  check.documents.done &&
  check.supervisor_evaluation.done &&
  check.student_evaluation.done;

/** Coordinator: one internship, in tabs. Weekly records, Evaluations, and Next steps until it has ended. */
export function PlacementRecords({
  placement,
  initialTab = "weeks",
  onClose,
}: {
  placement: Placement;
  initialTab?: RecordsTab;
  onClose: () => void;
}) {
  const [data, setData] = useState<Monitoring | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [picked, setPicked] = useState<RecordsTab | null>(null);
  const [week, setWeek] = useState<string | null>(null);
  const refresh = () => setRevision((value) => value + 1);
  useEffect(() => {
    let active = true;
    setError("");
    api<Monitoring>(`/placements/${placement.id}/monitoring`)
      .then((value) => active && setData(value))
      .catch((cause: Error) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, [placement.id, revision]);

  const name = studentName(placement.student_enrollment.student.user);
  const company = placement.host_establishment.name;
  const role = placement.opportunity.title;
  const status = data?.placement?.status ?? placement.status;
  const state = STATE[status] ?? { label: status, tone: "muted" as Tone };
  const every = data?.features?.report_every_weeks === 2 ? 2 : 1;
  const weeks = internWeeks(
    data?.time_logs ?? [],
    data?.journals ?? [],
    placement.starts_on,
    every,
  );
  const areas = data?.features?.rotation_areas ?? [];
  const running = status === "approved" || status === "active";
  const flags = running ? (data?.progress.flags.length ?? 0) : 0;
  // An internship that has not started has no records to look at yet.
  const wanted = picked ?? (status === "approved" && initialTab === "weeks" ? "next" : initialTab);
  const tab = wanted === "next" && !running ? "weeks" : wanted;
  const tabs: RecordTab<RecordsTab>[] = [
    {
      id: "weeks",
      label: "Weekly records",
      badge: { count: weeks.filter((item) => item.state === "turn").length, word: "to review" },
    },
    { id: "evaluations", label: "Evaluations" },
    ...(running
      ? [{ id: "next" as const, label: "Next steps", badge: { count: flags, word: "to check" } }]
      : []),
  ];
  return (
    <ViewModal
      open
      onClose={onClose}
      size="record"
      title={name}
      description={role.includes(company) ? role : `${role}, ${company}`}
      header={{
        lead: <RecordAvatar name={name} />,
        aside: <Pill tone={state.tone}>{state.label}</Pill>,
        flush: tab === "weeks" && !!data,
        tabs: (
          <>
            <Facts placement={placement} data={data} className="mt-4 max-md:hidden" />
            <RecordTabs
              id="placement"
              label="Internship records"
              tabs={tabs}
              value={tab}
              onChange={setPicked}
            />
          </>
        ),
      }}
    >
      {error && (
        <p role="alert" className="m-4 text-[0.9375rem]">
          {error}{" "}
          <button type="button" className="font-semibold text-brand underline" onClick={refresh}>
            Try again
          </button>
        </p>
      )}
      {!data && !error && <p role="status">Loading records…</p>}
      {data && (
        <RecordPanel
          id="placement"
          tab={tab}
          className={tab === "weeks" ? "md:h-full" : "flex flex-col gap-4"}
        >
          <Facts
            placement={placement}
            data={data}
            className={cx("md:hidden", tab === "weeks" && "px-4 pt-4")}
          />
          {tab === "weeks" && (
            <Weeks
              weeks={weeks}
              every={every}
              student={name}
              chosen={week}
              onChoose={setWeek}
              onSaved={refresh}
            />
          )}
          {tab === "evaluations" && (
            <>
              <EvaluationPanel placementId={placement.id} placementStatus={status} />
              {areas.length > 0 && ["active", "completed", "incomplete"].includes(status) && (
                <RotationAreasCard
                  placementId={placement.id}
                  areas={areas}
                  done={data.placement?.rotation_areas_done}
                  canEdit
                  onSaved={refresh}
                />
              )}
              <VisitLog placementId={placement.id} />
            </>
          )}
          {tab === "next" && (
            <NextSteps placement={placement} data={data} status={status} onSaved={refresh} />
          )}
        </RecordPanel>
      )}
    </ViewModal>
  );
}

/** Hours, attendance, dates and supervisor: in the header, or on a phone at the top of the page. */
function Facts({
  placement,
  data,
  className,
}: {
  placement: Placement;
  data: Monitoring | null;
  className?: string;
}) {
  const required = data?.progress.required_hours ?? null;
  const done = data?.progress.completed_minutes ?? 0;
  const finished = !!required && done >= required * 60;
  const logs = data?.time_logs ?? [];
  const count = (...states: string[]) => logs.filter((log) => states.includes(log.status)).length;
  const approved = count("verified");
  const left = [
    [count("disputed"), "disputed"],
    [count("pending"), "pending"],
    [count("flagged", "returned"), "to correct"],
  ].filter(([n]) => n);
  const from = placement.starts_on;
  const to = placement.ends_on;
  const sameYear = !!from && !!to && from.slice(0, 4) === to.slice(0, 4);
  const certified = data?.placement?.hours_certified_at ? data.placement.certified_minutes : null;
  return (
    <div className={className}>
      <div className="grid grid-cols-2 gap-x-6 gap-y-3 md:grid-cols-[4fr_3fr_3fr_3fr]">
        <div className="max-md:col-span-2">
          <p className="mb-2 flex justify-between gap-3 text-[0.9375rem] font-semibold">
            <span>Hours</span>
            <span className={cx("tabular-nums", finished && "text-success")}>
              {data ? `${hours(done)} of ${required ?? "?"}` : "…"}
            </span>
          </p>
          <ProgressBar done={done} of={(required ?? 0) * 60} />
        </div>
        <Fact label="Attendance">
          {!data
            ? "…"
            : !logs.length
              ? "None recorded"
              : approved === logs.length
                ? `All ${plural(approved, "day")} approved`
                : `${approved} of ${plural(logs.length, "day")} approved`}
          {left.length > 0 && (
            <span className="block text-sm font-normal text-warn">
              {left.map(([n, word]) => `${n} ${word}`).join(", ")}
            </span>
          )}
        </Fact>
        <Fact label="Dates">
          {dayText(from, !sameYear)} to {dayText(to)}
        </Fact>
        <Fact label="Supervisor">{placement.supervisor?.name ?? "Not assigned yet"}</Fact>
      </div>
      {/* The bar counts every internship of the student; the certified hours are of this one. */}
      {certified != null && certified !== done && (
        <p className="mt-2 text-sm text-muted-foreground">
          {hours(certified)} hours certified for this company.
        </p>
      )}
      {data?.placement?.status === "incomplete" && (
        <p className="mt-3 rounded-xl bg-warn-soft px-4 py-2.5 text-[0.9375rem] text-warn">
          Ended before the required hours
          {data.placement.closure_reason ? `: ${data.placement.closure_reason}` : "."} The certified
          hours still count when the student finishes at another company.
        </p>
      )}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="text-[0.9375rem] font-medium break-words">{children}</p>
    </div>
  );
}

function WeekIcon({ state }: { state: Week["state"] }) {
  if (state !== "turn") return <Mark done={state === "done"} />;
  return (
    <CircleAlert
      size={19}
      strokeWidth={1.8}
      aria-hidden="true"
      className="shrink-0 text-[var(--problem)]"
    />
  );
}

const needsLook = (week: Week) => week.logs.some((log) => logWarnings(log).length > 0);

/** The weeks on the left (a dropdown on a phone), the days and the journal of the chosen one beside them. */
function Weeks({
  weeks,
  every,
  student,
  chosen,
  onChoose,
  onSaved,
}: {
  weeks: Week[];
  every: 1 | 2;
  student: string;
  chosen: string | null;
  onChoose: (key: string) => void;
  onSaved: () => void;
}) {
  const [show, setShow] = useState("all");
  const list = useRef<HTMLUListElement>(null);
  const groups: [string, string, Week[]][] = [
    ["all", "All weeks", weeks],
    ["turn", "Your turn", weeks.filter((week) => week.state === "turn")],
    ["open", "Not all approved", weeks.filter((week) => week.state !== "done")],
    ["look", "Needs a look", weeks.filter(needsLook)],
  ];
  const options = groups.filter(([key, , items]) => key === "all" || items.length);
  const shown = (options.find(([key]) => key === show) ?? options[0]!)[2];
  // Opens on the first week that waits for the coordinator, else on the newest one.
  const week =
    shown.find((item) => item.key === chosen) ??
    [...shown].reverse().find((item) => item.state === "turn") ??
    shown[0];
  useEffect(() => {
    list.current?.querySelector("[aria-current=true]")?.scrollIntoView({ block: "nearest" });
  }, []);
  if (!week)
    return (
      <div className="px-7 py-5 max-sm:px-4">
        <RecordCard>
          <p className="text-[0.9375rem] text-muted-foreground">
            No attendance or journals yet. The weeks appear here when the student records them.
          </p>
        </RecordCard>
      </div>
    );
  const filter = options.length > 1 && (
    <Select
      aria-label="Which weeks to show"
      value={show}
      onChange={(event) => setShow(event.target.value)}
      className="w-full"
    >
      {options.map(([key, label, items]) => (
        <option key={key} value={key}>
          {label} ({items.length})
        </option>
      ))}
    </Select>
  );
  // After a decision the same week stays open, with its new status.
  const saved = () => {
    onChoose(week.key);
    onSaved();
  };
  return (
    <div className="md:grid md:h-full md:grid-cols-[236px_minmax(0,1fr)]">
      <div className="flex min-h-0 flex-col border-r border-border bg-popover max-md:hidden">
        {filter && <div className="border-b border-border p-2.5">{filter}</div>}
        <ul
          ref={list}
          aria-label="Weeks"
          className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2.5"
        >
          {shown.map((item) => (
            <li key={item.key}>
              <button
                type="button"
                aria-current={item.key === week.key}
                onClick={() => onChoose(item.key)}
                className={cx(
                  "flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-brand",
                  item.key === week.key ? "bg-brand-soft text-brand" : "hover:bg-muted",
                )}
              >
                <span>
                  <span className="block text-[0.9375rem] font-semibold">{weekName(item)}</span>
                  <span
                    className={cx(
                      "block text-[0.8125rem]",
                      item.key !== week.key && "text-muted-foreground",
                    )}
                  >
                    {weekDates(item)}
                  </span>
                </span>
                <WeekIcon state={item.state} />
                <span className="sr-only">{WEEK[item.state].label}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="min-w-0 px-6 py-4 max-md:px-4 md:overflow-y-auto">
        <div className="mb-4 grid gap-2 md:hidden">
          {filter}
          <Select
            aria-label="Week"
            value={week.key}
            onChange={(event) => onChoose(event.target.value)}
            className="w-full"
          >
            {shown.map((item) => (
              <option key={item.key} value={item.key}>
                {weekName(item)}, {weekDates(item)}
                {item.state === "done" ? "" : ` (${WEEK[item.state].label.toLowerCase()})`}
              </option>
            ))}
          </Select>
        </div>
        <WeekRecord key={week.key} week={week} every={every} student={student} onSaved={saved} />
      </div>
    </div>
  );
}

function WeekRecord({
  week,
  every,
  student,
  onSaved,
}: {
  week: Week;
  every: 1 | 2;
  student: string;
  onSaved: () => void;
}) {
  const credited = week.logs.reduce((sum, log) => sum + (log.credited_minutes ?? 0), 0);
  const recorded = week.logs.reduce((sum, log) => sum + worked(log), 0);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-xl font-semibold">{weekName(week)}</h3>
        <p className="min-w-0 flex-1 text-[0.9375rem] text-muted-foreground">
          {weekDates(week)} · {plural(week.logs.length, "day")},{" "}
          {credited < recorded
            ? `${hours(credited)} of ${hours(recorded)} hours approved`
            : `${hours(credited)} hours`}
        </p>
        <Pill tone={WEEK[week.state].tone}>{WEEK[week.state].label}</Pill>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[9fr_8fr]">
        <Attendance logs={week.logs} onSaved={onSaved} />
        <JournalCard
          journal={week.journal}
          every={every}
          week={week}
          student={student}
          onSaved={onSaved}
        />
      </div>
    </>
  );
}

function Attendance({ logs, onSaved }: { logs: Log[]; onSaved: () => void }) {
  const breaks = new Set(logs.map((log) => log.break_minutes));
  const same = breaks.size === 1 ? logs[0]!.break_minutes : null;
  return (
    <RecordCard>
      <h4 className="mb-1 text-base font-semibold">Attendance</h4>
      {!logs.length && (
        <p className="text-[0.9375rem] text-muted-foreground">No attendance recorded this week.</p>
      )}
      <ul className="divide-y divide-border">
        {logs.map((log) => (
          <LogRow key={log.id} log={log} showBreak={same === null} onSaved={onSaved} />
        ))}
      </ul>
      {same !== null && (
        <p className="border-t border-border pt-3 text-sm text-muted-foreground">
          {same ? `${same}-minute break each day, not counted` : "No break recorded"}
        </p>
      )}
    </RecordCard>
  );
}

function LogRow({
  log,
  showBreak,
  onSaved,
}: {
  log: Log;
  showBreak: boolean;
  onSaved: () => void;
}) {
  const state = ATTENDANCE_STATUS[log.status] ?? { label: log.status, tone: "muted" as Tone };
  const alerts = logWarnings(log);
  const when = logDay(log.time_in);
  const reason =
    log.status === "flagged" || log.status === "disputed"
      ? "Supervisor's reason: "
      : log.status === "returned"
        ? "Your reason: "
        : "Note: ";
  return (
    <li className="py-2.5 text-[0.9375rem]">
      <div className="flex items-baseline gap-x-2">
        <span className="w-24 shrink-0 font-medium whitespace-nowrap">{when}</span>
        <span className="min-w-0 flex-1 text-muted-foreground tabular-nums">
          {clock(log.time_in)} to {clock(log.time_out)}
        </span>
        <span className="shrink-0 font-semibold tabular-nums">{length(worked(log))}</span>
      </div>
      {showBreak && (
        <p className="text-sm text-muted-foreground">
          {log.break_minutes
            ? `${log.break_minutes}-minute break, not counted`
            : "No break recorded"}
        </p>
      )}
      {(log.status !== "verified" || alerts.length > 0) && (
        <p className="mt-1.5 flex flex-wrap gap-1.5">
          {log.status !== "verified" && <Pill tone={state.tone}>{state.label}</Pill>}
          {alerts.map((alert) => (
            <span
              key={alert}
              className="inline-flex items-center gap-1 rounded-full bg-warn-soft px-2 py-0.5 text-xs font-medium text-warn"
            >
              <AlertTriangle size={12} aria-hidden="true" />
              {alert}
            </span>
          ))}
        </p>
      )}
      {log.notes && (
        <p className="mt-1 text-sm text-muted-foreground">
          {reason}
          {log.notes}
        </p>
      )}
      {log.status === "disputed" && (
        <>
          {log.dispute_reason && (
            <p className="mt-1 text-sm text-muted-foreground">
              Student&apos;s reason: {log.dispute_reason}
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            <ReasonButton
              size="sm"
              title={`Approve the disputed attendance of ${when}?`}
              description="The hours count toward the intern's progress. Write why you approve it (for example: confirmed with the supervisor)."
              label="Reason"
              minLength={5}
              field="note"
              submitLabel="Approve"
              success="Attendance approved"
              onSubmit={(note) =>
                mutate(`/time-logs/${log.id}/resolve`, { decision: "approve", note })
              }
              onDone={onSaved}
            >
              Approve
            </ReasonButton>
            <ReasonButton
              size="sm"
              variant="outline"
              title={`Return the attendance of ${when} to the intern?`}
              description="The intern reads your reason and corrects the record."
              label="What should the intern correct?"
              minLength={5}
              field="note"
              submitLabel="Return"
              success="Returned to the intern"
              onSubmit={(note) =>
                mutate(`/time-logs/${log.id}/resolve`, { decision: "return", note })
              }
              onDone={onSaved}
            >
              Return
            </ReasonButton>
          </div>
        </>
      )}
    </li>
  );
}

function JournalCard({
  journal,
  every,
  week,
  student,
  onSaved,
}: {
  journal: Journal | null;
  every: 1 | 2;
  week: Week;
  student: string;
  onSaved: () => void;
}) {
  const word = every === 2 ? "report" : "journal";
  const title = every === 2 ? "Report" : "Journal";
  if (!journal)
    return (
      <RecordCard>
        <h4 className="mb-1 text-base font-semibold">{title}</h4>
        <p className="text-[0.9375rem] text-muted-foreground">No {word} for this week.</p>
      </RecordCard>
    );
  const state = JOURNAL[journal.status] ?? { label: journal.status, tone: "muted" as Tone };
  const start = journal.week_starts_on.slice(0, 10);
  return (
    <RecordCard>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h4 className="text-base font-semibold">{title}</h4>
        {/* The week's own label already says it when all of it is approved. */}
        {(journal.status !== "approved" || week.state !== "done") && (
          <Pill tone={state.tone}>{state.label}</Pill>
        )}
      </div>
      {every === 2 && (
        <p className="mb-3 text-sm text-muted-foreground">
          Covers two weeks, {dayText(start, false)} to {dayText(weekEnd(start, 2), false)}
        </p>
      )}
      <div className="space-y-3.5">
        {journalParts(journal.content).map((part, index) => (
          <div key={index}>
            <p className="mb-1 text-sm font-medium text-muted-foreground">{part.title}</p>
            {part.items.length === 1 ? (
              <p className="text-[0.9375rem] leading-relaxed break-words">{part.items[0]}</p>
            ) : (
              <ul className="list-disc space-y-1 pl-5 text-[0.9375rem] leading-relaxed break-words">
                {part.items.map((item, at) => (
                  <li key={at} className="first-letter:uppercase">
                    {item}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
      {journal.status === "rejected" && journal.review_comments && (
        <p className="mt-3 rounded-lg bg-warn-soft px-3 py-2 text-[0.9375rem] text-warn">
          Returned for correction: {journal.review_comments}
        </p>
      )}
      {journal.status === "submitted" && (
        <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-4">
          <ConfirmButton
            size="sm"
            variant="primary"
            title={`Approve the ${word} for the week of ${dayText(start)}?`}
            description={`Approve the ${word} from ${student}. The intern is notified.`}
            confirmLabel="Approve"
            success={`${title} approved`}
            onConfirm={() =>
              mutate(`/journals/${journal.id}/review`, { status: "approved", comments: null })
            }
            onDone={onSaved}
          >
            Approve {word}
          </ConfirmButton>
          <ReasonButton
            size="sm"
            variant="outline"
            title={`Return the ${word} for the week of ${dayText(start)}`}
            description={`The intern sees this reason and can revise and resubmit the ${word}.`}
            submitLabel={`Return ${word}`}
            field="comments"
            success={`${title} returned for correction`}
            onSubmit={(comments) =>
              mutate(`/journals/${journal.id}/review`, { status: "rejected", comments })
            }
            onDone={onSaved}
          >
            Return for correction
          </ReasonButton>
        </div>
      )}
    </RecordCard>
  );
}

/** While the internship is not over: warnings, what is still needed, and the buttons that start or end it. */
function NextSteps({
  placement,
  data,
  status,
  onSaved,
}: {
  placement: Placement;
  data: Monitoring;
  status: string;
  onSaved: () => void;
}) {
  const { progress, finish } = data;
  const name = studentName(placement.student_enrollment.student.user);
  const company = placement.host_establishment.name;
  const certified = Boolean(data.placement?.hours_certified_at);
  const done = `${(progress.completed_minutes / 60).toFixed(2)}`;
  const time = [
    progress.remaining_minutes === null
      ? "Required hours not confirmed"
      : `${hours(progress.remaining_minutes)} hours left`,
    progress.remaining_days === null
      ? "no end date"
      : `${plural(progress.remaining_days, "day")} left in the period`,
  ].join(", ");
  return (
    <>
      {(progress.flags.length > 0 || !progress.hours_rule_configured) && (
        <div className="space-y-2">
          {progress.flags.map((flag) => (
            <p
              key={flag.code}
              className="flex items-start gap-3 rounded-xl bg-warn-soft px-4 py-3 text-[0.9375rem] text-warn"
            >
              <AlertTriangle size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>{flag.description}</span>
            </p>
          ))}
          {!progress.hours_rule_configured && (
            <p className="text-sm text-muted-foreground">
              The program alert levels for hours have not been set.
            </p>
          )}
        </div>
      )}
      {status === "approved" && (
        <RecordCard>
          <h3 className="text-base font-semibold">Start the internship</h3>
          <p className="mt-1 mb-4 text-[0.9375rem] text-muted-foreground">
            The student can record attendance and send journals after you start it.
          </p>
          <ConfirmButton
            variant="primary"
            title={`Start the deployment of ${name}?`}
            description={`The placement at ${company} becomes active${placement.starts_on ? ` (start date ${dayText(placement.starts_on)})` : ""}. The intern can then record attendance and submit journals.`}
            confirmLabel="Start deployment"
            success="Deployment started"
            onConfirm={() => mutate(`/placements/${placement.id}/start`, {})}
            onDone={onSaved}
          >
            Start deployment
          </ConfirmButton>
        </RecordCard>
      )}
      {status === "active" && (
        <RecordCard>
          <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h3 className="text-base font-semibold">
              {finish && isReady(finish) ? "Everything is ready to complete" : "Before it can end"}
            </h3>
            <p className="text-[0.9375rem] text-muted-foreground">{time}</p>
          </div>
          {finish && <FinishRows check={finish} />}
          {certified && (
            <p className="border-t border-border pt-3 text-[0.9375rem]">
              You certified {hours(data.placement?.certified_minutes ?? 0)} hours.
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {!certified ? (
              <ConfirmButton
                variant="primary"
                disabled={finish?.attendance.done === false}
                title={`Certify hours for ${name}?`}
                description={`Certify ${done} supervisor-certified hours at ${company}. Every attendance record must already be approved or rejected, and no record may be disputed. After this, the intern cannot add or change logs.`}
                confirmLabel="Certify hours"
                success="Hours certified"
                onConfirm={() => mutate(`/placements/${placement.id}/certify-hours`, {})}
                onDone={onSaved}
              >
                Certify hours
              </ConfirmButton>
            ) : (
              <ConfirmButton
                variant="primary"
                tone="danger"
                disabled={!!finish && !isReady(finish)}
                title={`End the deployment of ${name}?`}
                description={`The placement at ${company} becomes completed. Chat for this deployment becomes read-only, and the supervisor can no longer send messages. This cannot be undone.`}
                confirmLabel="End deployment"
                success="Deployment ended"
                onConfirm={() => mutate(`/placements/${placement.id}/end`, {})}
                onDone={onSaved}
              >
                End deployment
              </ConfirmButton>
            )}
            <ReasonButton
              variant="outline"
              title={`End ${name}'s deployment as incomplete?`}
              description={`Use this when the student stops before the required ${progress.required_hours ?? ""} hours (stopped attending, company closed, term ended). The ${hours(progress.completed_minutes)} certified hours are kept and still count. The student can be placed again to finish the remaining hours. Attendance not yet approved is left out.`}
              label="Why is it ending early?"
              minLength={5}
              submitLabel="End as incomplete"
              success="Deployment ended as incomplete"
              onSubmit={(reason) =>
                mutate(`/placements/${placement.id}/end-incomplete`, { reason })
              }
              onDone={onSaved}
            >
              End as incomplete
            </ReasonButton>
          </div>
        </RecordCard>
      )}
    </>
  );
}

/** Everything a completed internship needs, and what is still missing. */
function FinishRows({ check }: { check: FinishCheck }) {
  const waiting = [
    check.attendance.pending &&
      `${plural(check.attendance.pending, "record")} waiting for the supervisor`,
    check.attendance.disputed &&
      `${plural(check.attendance.disputed, "record")} disputed, for you to decide`,
  ].filter(Boolean);
  const rows: [string, boolean, string][] = [
    [
      "Hours",
      check.hours.done,
      `${hours(check.hours.minutes)} of ${check.hours.required || "?"} hours`,
    ],
    ["Attendance", check.attendance.done, waiting.join(", ") || "All decided"],
    [
      "Documents",
      check.documents.done,
      check.documents.missing.length
        ? `Not approved yet: ${check.documents.missing.join(", ")}`
        : "All approved",
    ],
    [
      "Supervisor's evaluation",
      check.supervisor_evaluation.done,
      check.supervisor_evaluation.done ? "Submitted" : "Not submitted yet",
    ],
    [
      "Student's evaluation of the company",
      check.student_evaluation.done,
      check.student_evaluation.done ? "Submitted" : "Not submitted yet",
    ],
  ];
  return (
    <ul>
      {rows.map(([label, done, detail]) => (
        <CheckRow key={label} done={done}>
          <span className="sr-only">{done ? "Done: " : "Needed: "}</span>
          <span className="font-medium">{label}</span>
          <span className="block text-sm text-muted-foreground">{detail}</span>
        </CheckRow>
      ))}
    </ul>
  );
}
