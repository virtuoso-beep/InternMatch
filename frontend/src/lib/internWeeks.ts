/** The weeks of an internship: the days attended and the journal of each week, and how a journal is read. */

export type WeekLog = { time_in: string; status: string };
export type WeekJournal = { week_starts_on: string; status: string };
export type InternWeek<L extends WeekLog, J extends WeekJournal> = {
  /** The Monday, as YYYY-MM-DD. */
  key: string;
  /** Counted from the week the internship starts; null when that is not known. */
  number: number | null;
  logs: L[];
  journal: J | null;
  /** turn: the coordinator decides something; open: someone else still has to; done: all of it is approved. */
  state: "turn" | "open" | "done";
};

const DAY = 86400000;
const plus = (key: string, days: number) =>
  new Date(new Date(`${key}T00:00:00Z`).getTime() + days * DAY).toISOString().slice(0, 10);

/** The Monday of a date (YYYY-MM-DD) or of a moment, by the calendar in Manila. */
export function mondayOf(value: string): string {
  const day = /[T ]/.test(value)
    ? new Date(value).toLocaleDateString("en-CA", { timeZone: "Asia/Manila" })
    : value.slice(0, 10);
  return plus(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
}

/** Newest week first. With one report every two weeks, the second week shows the report of the first. */
export function internWeeks<L extends WeekLog, J extends WeekJournal>(
  logs: L[],
  journals: J[],
  startsOn: string | null,
  every: 1 | 2 = 1,
): InternWeek<L, J>[] {
  const weeks = new Map<string, { logs: L[]; journal: J | null }>();
  const at = (key: string) => {
    if (!weeks.has(key)) weeks.set(key, { logs: [], journal: null });
    return weeks.get(key)!;
  };
  for (const log of logs) at(mondayOf(log.time_in)).logs.push(log);
  for (const journal of journals)
    at(mondayOf(journal.week_starts_on.slice(0, 10))).journal = journal;
  const first = startsOn ? mondayOf(startsOn.slice(0, 10)) : null;
  return [...weeks.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([key, week]) => {
      const journal =
        week.journal ?? (every === 2 ? (weeks.get(plus(key, -7))?.journal ?? null) : null);
      const count = first
        ? Math.round(
            (Date.parse(`${key}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / DAY / 7,
          ) + 1
        : 0;
      return {
        key,
        number: count > 0 ? count : null,
        logs: [...week.logs].sort((a, b) => a.time_in.localeCompare(b.time_in)),
        journal,
        state:
          journal?.status === "submitted" || week.logs.some((log) => log.status === "disputed")
            ? "turn"
            : week.logs.some((log) => log.status !== "verified") ||
                (journal && journal.status !== "approved")
              ? "open"
              : "done",
      };
    });
}

export const weekEnd = (key: string, weeks = 1) => plus(key, 7 * weeks - 1);

export type JournalPart = { title: string; items: string[] };
const TITLES: Record<string, string> = {
  activities: "What the student did",
  learnings: "What the student learned",
  challenges: "Challenges",
};

/**
 * A journal in parts. "Activities:", "Learnings:" and "Challenges:" become headings and activities parted by ";"
 * become a list. Anything else is kept as it was written, line by line. Only a first line that repeats the week
 * ("Week 9 (2025-10-13 to 2025-10-17, 40 h)") is left out, since the window already shows it.
 */
export function journalParts(content: string): JournalPart[] {
  const parts: JournalPart[] = [];
  let part: JournalPart = { title: TITLES["activities"]!, items: [] };
  let activities = true;
  const lines = content.replace(/\r\n?/g, "\n").trim().split("\n");
  if (lines.length > 1 && /^Week \d+ \([^)]*\)\s*$/.test(lines[0]!)) lines.shift();
  for (const raw of lines) {
    let line = raw.trim();
    const label = line.match(/^(Activities|Learnings|Challenges)\s*:\s*/i);
    if (label) {
      if (part.items.length) parts.push(part);
      const key = label[1]!.toLowerCase();
      part = { title: TITLES[key]!, items: [] };
      activities = key === "activities";
      line = line.slice(label[0].length);
    }
    if (!line) continue;
    // A line of one day ("Mon, Oct 26: …") stays whole: its times are written with semicolons too.
    const list = activities && !/^\w{3}, \w{3} \d/.test(line) && line.includes(";");
    part.items.push(
      ...(list
        ? line
            .split(";")
            .map((item) => item.trim())
            .filter(Boolean)
        : [line]),
    );
  }
  if (part.items.length) parts.push(part);
  return parts;
}
