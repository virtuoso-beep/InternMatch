import { useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Clock3, Hourglass, Scale, Undo2 } from "lucide-react";
import { FilterTabs, Pill, type Tone } from "./ui";
import { Paged } from "./Paged";
import { ATTENDANCE_STATUS } from "@/lib/attendance";

export type TimeLog = {
  id: number;
  time_in: string;
  time_out: string;
  break_minutes: number;
  credited_minutes: number | null;
  status: string;
  notes: string | null;
  /** The student's reason when they dispute a rejection. */
  dispute_reason?: string | null;
};

const STATUS = ATTENDANCE_STATUS;
const ZONE = "Asia/Manila";
const day = (value: string) =>
  new Date(value).toLocaleDateString("en-PH", {
    timeZone: ZONE,
    weekday: "short",
    month: "short",
    day: "numeric",
  });
const clock = (value: string) =>
  new Date(value).toLocaleTimeString("en-PH", {
    timeZone: ZONE,
    hour: "numeric",
    minute: "2-digit",
  });
const hours = (minutes: number) => {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return m ? `${h} h ${m} min` : `${h} h`;
};
/** Calendar date in Manila as YYYY-MM-DD. */
const manilaDate = (value: string | Date) =>
  new Date(value).toLocaleDateString("en-CA", { timeZone: ZONE });
/** Monday of the Manila week the log falls in. */
const weekOf = (value: string) => {
  const date = new Date(`${manilaDate(value)}T00:00:00Z`);
  const shift = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - shift);
  return date.toISOString().slice(0, 10);
};
const weekLabel = (monday: string) => {
  const start = new Date(`${monday}T00:00:00Z`);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 6);
  const fmt = (d: Date) =>
    d.toLocaleDateString("en-PH", { timeZone: "UTC", month: "short", day: "numeric" });
  return `Week of ${fmt(start)} – ${fmt(end)}, ${end.getUTCFullYear()}`;
};
const worked = (log: TimeLog) =>
  Math.max(
    0,
    (new Date(log.time_out).getTime() - new Date(log.time_in).getTime()) / 60000 -
      log.break_minutes,
  );
const daysAgo = (value: string) => Math.floor((Date.now() - new Date(value).getTime()) / 86400000);

/** Plain warnings that help each role act early. */
function warnings(log: TimeLog): string[] {
  const out: string[] = [];
  const weekday = new Date(`${manilaDate(log.time_in)}T00:00:00Z`).getUTCDay();
  if (weekday === 0 || weekday === 6) out.push("Weekend day");
  if (worked(log) > 10 * 60) out.push("Over 10 hours");
  if (log.status === "pending" && daysAgo(log.time_in) > 3)
    out.push(`Waiting ${daysAgo(log.time_in)} days`);
  return out;
}

/**
 * Attendance (daily time records), one table for every role. Totals on top, a "next step" line for the viewer, a
 * filter by status, then the days grouped by week. Each role passes its own buttons for a row through `actions`.
 */
export function TimeLogTable({
  logs,
  viewer = "coordinator",
  actions,
}: {
  logs: TimeLog[];
  viewer?: "student" | "supervisor" | "coordinator";
  actions?: ((log: TimeLog) => ReactNode) | undefined;
}) {
  const [show, setShow] = useState("all");
  const count = (status: string) => logs.filter((log) => log.status === status).length;
  const certified = logs.reduce((sum, log) => sum + (log.credited_minutes ?? 0), 0);
  const waiting = logs
    .filter((log) => log.status === "pending")
    .reduce((sum, log) => sum + worked(log), 0);
  const stale = logs.filter((log) => log.status === "pending" && daysAgo(log.time_in) > 3).length;
  const shown = [...logs]
    .filter(
      (log) =>
        show === "all" || (show === "attention" ? warnings(log).length > 0 : log.status === show),
    )
    .sort((a, b) => b.time_in.localeCompare(a.time_in));
  if (logs.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
        {viewer === "student"
          ? 'No attendance yet. Use "Record attendance" after each work day.'
          : "The intern has not recorded any attendance yet."}
      </p>
    );
  }

  const fix = count("flagged") + count("returned");
  const next =
    count("disputed") > 0
      ? {
          tone: "warn" as const,
          icon: Scale,
          text:
            viewer === "coordinator"
              ? `${count("disputed")} disputed ${count("disputed") === 1 ? "record needs" : "records need"} your decision: Approve or Return.`
              : viewer === "student"
                ? `${count("disputed")} disputed ${count("disputed") === 1 ? "record is" : "records are"} with your coordinator.`
                : `${count("disputed")} rejected ${count("disputed") === 1 ? "record is" : "records are"} disputed by the intern. The coordinator decides.`,
        }
      : fix > 0
        ? {
            tone: "warn" as const,
            icon: Undo2,
            text:
              viewer === "student"
                ? `${fix} ${fix === 1 ? "record needs" : "records need"} correction. Read the reason, then correct and resubmit (or dispute a rejection you disagree with).`
                : `${fix} ${fix === 1 ? "record is" : "records are"} back with the intern for correction.`,
          }
        : stale > 0
          ? {
              tone: "warn" as const,
              icon: Hourglass,
              text:
                viewer === "supervisor"
                  ? `${stale} ${stale === 1 ? "record has" : "records have"} waited more than 3 days. Please review them.`
                  : viewer === "student"
                    ? `${stale} ${stale === 1 ? "record has" : "records have"} waited more than 3 days. Remind your supervisor in Chat.`
                    : `${stale} ${stale === 1 ? "record has" : "records have"} waited more than 3 days for the supervisor. Send the supervisor a reminder.`,
            }
          : count("pending") > 0
            ? {
                tone: "info" as const,
                icon: Clock3,
                text:
                  viewer === "supervisor"
                    ? `${count("pending")} ${count("pending") === 1 ? "day is" : "days are"} waiting for your review (${hours(waiting)}).`
                    : `${count("pending")} ${count("pending") === 1 ? "day is" : "days are"} waiting for the supervisor (${hours(waiting)}).`,
              }
            : {
                tone: "success" as const,
                icon: CheckCircle2,
                text: "Every record is approved. Nothing to do.",
              };
  const NextIcon = next.icon;
  const toneClass = {
    warn: "border-warn/40 bg-warn-soft",
    info: "border-sky-300/60 bg-sky-50 dark:bg-sky-950/30",
    success: "border-emerald-300/60 bg-emerald-50 dark:bg-emerald-950/30",
  }[next.tone];

  const weeks = new Map<string, TimeLog[]>();
  for (const log of shown) {
    const key = weekOf(log.time_in);
    weeks.set(key, [...(weeks.get(key) ?? []), log]);
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-4">
        {[
          ["Approved hours", hours(certified), "text-emerald-700 dark:text-emerald-400"],
          ["Pending", String(count("pending")), "text-sky-700 dark:text-sky-400"],
          ["Needs correction", String(fix), "text-amber-700 dark:text-amber-400"],
          ["Disputed", String(count("disputed")), "text-brand"],
        ].map(([label, value, color]) => (
          <div
            key={label}
            className="rounded-xl border border-border bg-gradient-to-br from-muted/50 to-transparent px-4 py-3"
          >
            <p className="text-xs font-medium text-muted-foreground">{label}</p>
            <p className={`text-xl font-semibold tabular-nums ${color}`}>{value}</p>
          </div>
        ))}
      </div>

      <div
        role="status"
        className={`flex items-start gap-3 rounded-xl border p-3 text-sm ${toneClass}`}
      >
        <NextIcon size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
        <p>
          <span className="font-semibold">Next step: </span>
          {next.text}
        </p>
      </div>

      <FilterTabs
        label="Show attendance"
        value={show}
        onChange={setShow}
        options={[
          ["all", "All", logs.length],
          ...(["pending", "verified", "flagged", "returned", "disputed"] as const)
            // Returned and Disputed appear only when there are some, to keep the bar short.
            .filter((key) => count(key) > 0 || ["pending", "verified", "flagged"].includes(key))
            .map((key) => [key, STATUS[key]!.label, count(key)] as const),
          ["attention", "Needs a look", logs.filter((log) => warnings(log).length > 0).length],
        ]}
      />

      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">No attendance in this group.</p>
      ) : (
        <Paged key={show} items={[...weeks.entries()]} noun="weeks" perPage={4}>
          {(page) => (
            <div className="space-y-4">
              {page.map(([monday, rows]) => {
                const weekCertified = rows.reduce(
                  (sum, log) => sum + (log.credited_minutes ?? 0),
                  0,
                );
                return (
                  <section key={monday} className="overflow-hidden rounded-xl border border-border">
                    <header className="flex flex-wrap items-center justify-between gap-2 bg-muted/40 px-4 py-2">
                      <h4 className="text-sm font-semibold">{weekLabel(monday)}</h4>
                      <span className="text-xs text-muted-foreground">
                        {rows.length} {rows.length === 1 ? "day" : "days"} ·{" "}
                        <span className="font-semibold text-foreground">
                          {hours(weekCertified)}
                        </span>{" "}
                        approved
                      </span>
                    </header>
                    <ul className="divide-y divide-border">
                      {rows.map((log) => {
                        const state = STATUS[log.status] ?? {
                          label: log.status,
                          tone: "muted" as Tone,
                        };
                        const alerts = warnings(log);
                        return (
                          <li
                            key={log.id}
                            className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm"
                          >
                            <div className="w-28 shrink-0 font-medium">{day(log.time_in)}</div>
                            <div className="w-40 shrink-0 tabular-nums text-muted-foreground">
                              {clock(log.time_in)} – {clock(log.time_out)}
                              <span className="block text-xs">
                                {log.break_minutes ? `${log.break_minutes} min break` : "No break"}
                              </span>
                            </div>
                            <div className="w-24 shrink-0 text-right font-semibold tabular-nums">
                              {log.credited_minutes === null
                                ? hours(worked(log))
                                : hours(log.credited_minutes)}
                              <span className="block text-xs font-normal text-muted-foreground">
                                {log.credited_minutes === null ? "recorded" : "approved"}
                              </span>
                            </div>
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Pill tone={state.tone}>{state.label}</Pill>
                                {alerts.map((alert) => (
                                  <span
                                    key={alert}
                                    className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
                                  >
                                    <AlertTriangle size={12} aria-hidden="true" />
                                    {alert}
                                  </span>
                                ))}
                              </div>
                              {log.notes && (
                                <p className="text-xs text-muted-foreground">
                                  {log.status === "flagged" || log.status === "disputed"
                                    ? "Supervisor's reason: "
                                    : log.status === "returned"
                                      ? "Coordinator's reason: "
                                      : "Note: "}
                                  {log.notes}
                                </p>
                              )}
                              {log.status === "disputed" && log.dispute_reason && (
                                <p className="text-xs text-muted-foreground">
                                  Intern's reason: {log.dispute_reason}
                                </p>
                              )}
                            </div>
                            {actions && (
                              <div className="flex shrink-0 flex-wrap gap-2">{actions(log)}</div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })}
            </div>
          )}
        </Paged>
      )}
    </div>
  );
}
