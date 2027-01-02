import { mondayOf } from "./internWeeks.ts";

/** What a student has to do now for one internship, from the alerts of the server and the student's own records. */

type JournalRow = { week_starts_on: string; status: string; review_comments?: string | null };
export type TaskSource = {
  flags: { code: string; description: string }[];
  logs: { status: string }[];
  journals: JournalRow[];
  startsOn: string | null;
  endsOn: string | null;
  /** The day the hours must be finished. */
  deadline: string | null;
  /** YYYY-MM-DD in Manila. */
  today: string;
  /** One journal every 1 or 2 weeks. */
  every: 1 | 2;
  /** The internship is going on and its hours are not certified yet. */
  canSubmit: boolean;
  /** Working days a time log may wait for the supervisor. */
  waitDays: number | null;
  /** The student still has to rate the company at the end. */
  rateCompany: boolean;
};
export type InternshipTask = {
  id: string;
  kind: "message" | "journal" | "log" | "record" | "requirement" | "rate" | "notice";
  tone: "problem" | "warn";
  title: string;
  about: string;
  /** The Monday of the journal to write. */
  week?: string;
};

const plus = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const short = (day: string) =>
  new Date(`${day.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  });

/** The Mondays of finished weeks (or two-week periods) with no journal sent, oldest first. */
export function weeksToWrite(
  source: Pick<TaskSource, "journals" | "startsOn" | "endsOn" | "today" | "every">,
): string[] {
  if (!source.startsOn || !source.endsOn) return [];
  const sent = new Set(
    source.journals
      .filter((journal) => journal.status !== "draft")
      .map((journal) => mondayOf(journal.week_starts_on)),
  );
  const out: string[] = [];
  for (
    let week = mondayOf(source.startsOn);
    out.length < 100 && plus(week, 7 * source.every - 1) < source.today;
    week = plus(week, 7 * source.every)
  ) {
    // The last week counts when the internship ended on its Saturday or Friday.
    if (week > source.endsOn.slice(0, 10)) break;
    if (!sent.has(week)) out.push(week);
  }
  return out;
}

export function internshipTasks(source: TaskSource): InternshipTask[] {
  const weekOf = (day: string) =>
    source.every === 2 ? `the two weeks from ${short(day)}` : `the week of ${short(day)}`;
  const tasks: InternshipTask[] = [];
  const has = (code: string) => source.flags.some((flag) => flag.code === code);
  const count = (...statuses: string[]) =>
    source.logs.filter((log) => statuses.includes(log.status)).length;

  if (has("cannot_finish") || has("insufficient_hours") || has("behind_schedule")) {
    const passed = !!source.deadline && source.deadline.slice(0, 10) < source.today;
    tasks.push({
      id: "hours",
      kind: "message",
      tone: "problem",
      title: "Talk to your coordinator",
      about: passed
        ? "You passed the deadline. Ask how to finish your hours."
        : has("cannot_finish") || has("insufficient_hours")
          ? "You may not finish your hours on time. Ask what you can do."
          : "You have fewer hours than expected by now. Ask how to catch up.",
    });
  }

  const back = count("flagged", "returned");
  if (back && source.canSubmit)
    tasks.push({
      id: "fix-logs",
      kind: "log",
      tone: "problem",
      title: back === 1 ? "Correct 1 time log" : `Correct ${back} time logs`,
      about: "Read the reason, fix it, then send it again.",
    });

  const returned = source.journals
    .filter((journal) => journal.status === "rejected")
    .sort((a, b) => a.week_starts_on.localeCompare(b.week_starts_on));
  if (returned.length && source.canSubmit)
    tasks.push({
      id: "fix-journal",
      kind: "journal",
      tone: "problem",
      title: returned.length === 1 ? "Correct your journal" : `Correct ${returned.length} journals`,
      about: `For ${weekOf(returned[0]!.week_starts_on)}${
        returned[0]!.review_comments ? `: ${returned[0]!.review_comments}` : ""
      }`,
      week: returned[0]!.week_starts_on.slice(0, 10),
    });

  const missing = source.canSubmit ? weeksToWrite(source) : [];
  if (missing.length)
    tasks.push({
      id: "journal",
      kind: "journal",
      tone: "warn",
      title: missing.length === 1 ? "Write your journal" : `Write ${missing.length} journals`,
      about: `${missing.length === 1 ? "For" : "Start with"} ${weekOf(missing[0]!)}`,
      week: missing[0]!,
    });

  if (has("no_hours_logged") && source.canSubmit)
    tasks.push({
      id: "record",
      kind: "record",
      tone: "warn",
      title: "Record your attendance",
      about: "You have not recorded any hours for several working days.",
    });

  const pending = count("pending");
  if (has("hours_not_certified") && pending)
    tasks.push({
      id: "waiting",
      kind: "log",
      tone: "warn",
      title: `${pending} time ${pending === 1 ? "log is" : "logs are"} not approved yet`,
      about: `${pending === 1 ? "It has" : "The oldest has"} waited more than ${
        source.waitDays ? `${source.waitDays} working days` : "a few days"
      }. Remind your supervisor.`,
    });

  if (source.rateCompany)
    tasks.push({
      id: "rate",
      kind: "rate",
      tone: "warn",
      title: "Rate your company",
      about: "Fill in the evaluation of the company to complete your internship.",
    });

  for (const flag of source.flags) {
    if (flag.code.startsWith("requirement_")) {
      const event = flag.description.includes("attendance has not been confirmed");
      tasks.push({
        id: flag.code,
        kind: "requirement",
        tone: "warn",
        title: `${flag.description.split(" is overdue and ")[0]!} is late`,
        about: event
          ? "Your attendance is not confirmed yet."
          : "It is past its due date and not approved yet.",
      });
    } else if (flag.code === "evaluation_pending")
      tasks.push({
        id: flag.code,
        kind: "notice",
        tone: "warn",
        title: "Your supervisor has not evaluated you yet",
        about: "Remind your supervisor to fill in the evaluation.",
      });
    else if (
      // An alert this page does not know is never hidden.
      ![
        "cannot_finish",
        "insufficient_hours",
        "behind_schedule",
        "hours_not_certified",
        "no_hours_logged",
        "weekly_report_missing",
      ].includes(flag.code)
    )
      tasks.push({
        id: flag.code,
        kind: "notice",
        tone: "warn",
        title: "Needs your attention",
        about: flag.description,
      });
  }
  return tasks;
}
