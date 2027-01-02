import { Paged } from "./Paged";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Card, CardTitle, FilterTabs, Pill } from "./ui";
import { useIncludeSynthetic } from "./useIncludeSynthetic";
import { InternProfile } from "./InternProfile";

type Intern = {
  id: number;
  student: string;
  student_number: string;
  /** male, female, or null when the student has not confirmed it. */
  sex?: string | null;
  program: string;
  term_id: number | null;
  term: string;
  term_open?: boolean;
  status: string;
  hours: number;
  required_hours: number;
  starts_on: string | null;
  ends_on: string | null;
  supervisor: string | null;
  is_synthetic: boolean;
};
type CompanyEvaluation = {
  id: number;
  placement_id: number;
  evaluator: string | null;
  term: string | null;
  submitted_on: string | null;
  mean: number | null;
  comments: string | null;
};

const STATUS: Record<string, { label: string; tone: "success" | "warn" | "muted" | "info" }> = {
  completed: { label: "Completed", tone: "success" },
  incomplete: { label: "Incomplete (hours not finished)", tone: "warn" },
  active: { label: "In progress", tone: "info" },
  approved: { label: "Starting soon", tone: "info" },
  pending: { label: "Waiting for approval", tone: "muted" },
  withdrawn: { label: "Withdrawn", tone: "muted" },
  cancelled: { label: "Cancelled", tone: "muted" },
};

const day = (value: string | null) =>
  value
    ? new Date(`${value}T00:00:00`).toLocaleDateString("en-PH", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "";
/** "AY 2025–2026 · 2nd Semester" as "2nd Sem 2025–26". */
function shortTerm(term: string) {
  const sem = term.match(/(1st|2nd|3rd|first|second|third|summer)/i)?.[1];
  const years = term.match(/(\d{4})\s*[-–]\s*(\d{2})(\d{2})/);
  if (!sem || !years) return term;
  const ordinal = { first: "1st", second: "2nd", third: "3rd" }[sem.toLowerCase()] ?? sem;
  return `${ordinal} Sem ${years[1]}–${years[3]}`;
}
const hours = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(2));

/** Every intern this company has had, grouped by semester, with what happened to each one. */
export function HostInterns({
  hostId,
  bySemester = false,
}: {
  hostId: number;
  /** The company supervisor's profile: one tab per semester, one line per intern. */
  bySemester?: boolean;
}) {
  const [includeSynthetic] = useIncludeSynthetic();
  const [rows, setRows] = useState<Intern[] | null>(null);
  // The intern whose profile window is open (placement id).
  const [profileOf, setProfileOf] = useState<number | null>(null);
  // Current term first; earlier interns only under History.
  const [period, setPeriod] = useState<"current" | "history">("current");
  const [evaluations, setEvaluations] = useState<CompanyEvaluation[]>([]);
  const [error, setError] = useState("");
  const [pick, setPick] = useState("");
  useEffect(() => {
    let active = true;
    setRows(null);
    api<{ data: Intern[]; company_evaluations?: CompanyEvaluation[] }>(`/hosts/${hostId}/interns`)
      .then((value) => {
        if (!active) return;
        setRows(value.data);
        setEvaluations(value.company_evaluations ?? []);
      })
      .catch((cause: Error) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, [hostId, includeSynthetic]);

  const terms: { term: string; items: Intern[] }[] = [];
  for (const row of (rows ?? []).filter((r) => (period === "current") === Boolean(r.term_open))) {
    const last = terms[terms.length - 1];
    if (last && last.term === row.term) last.items.push(row);
    else terms.push({ term: row.term, items: [row] });
  }

  if (bySemester) {
    const groups: { key: string; label: string; items: Intern[] }[] = [];
    for (const row of rows ?? []) {
      const key = String(row.term_id ?? row.term);
      let group = groups.find((entry) => entry.key === key);
      if (!group) {
        group = { key, label: row.term_open ? "This semester" : shortTerm(row.term), items: [] };
        groups.push(group);
      }
      group.items.push(row);
    }
    groups.sort(
      (a, b) => Number(b.label === "This semester") - Number(a.label === "This semester"),
    );
    const shown = groups.find((entry) => entry.key === pick) ?? groups[0];
    return (
      <Card>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Interns by semester</h2>
          {groups.length > 1 && (
            <FilterTabs
              label="Interns by semester"
              value={shown?.key ?? ""}
              onChange={setPick}
              options={groups.map((entry) => [entry.key, entry.label, undefined] as const)}
            />
          )}
        </div>
        {error && <p role="alert">{error}</p>}
        {!rows && !error && <p role="status">Loading interns…</p>}
        {rows && !shown && (
          <p className="text-sm text-muted-foreground">No interns have been placed here yet.</p>
        )}
        {shown && (
          <Paged items={shown.items} noun="interns">
            {(page) => (
              <ul className="divide-y divide-border border-t border-border">
                {page.map((item) => {
                  const status = STATUS[item.status] ?? {
                    label: item.status,
                    tone: "muted" as const,
                  };
                  const initials = item.student
                    .split(" ")
                    .filter(Boolean)
                    .map((part) => part[0])
                    .slice(0, 2)
                    .join("")
                    .toUpperCase();
                  return (
                    <li key={item.id} className="flex items-center gap-4 py-3.5">
                      <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-soft text-sm font-semibold text-brand">
                        {initials}
                      </span>
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          className="block max-w-full truncate text-left font-semibold underline-offset-2 hover:underline"
                          onClick={() => setProfileOf(item.id)}
                        >
                          {item.student}
                        </button>
                        <p className="truncate text-sm text-muted-foreground">
                          {item.program} · {hours(item.hours)}
                          {item.required_hours ? ` of ${item.required_hours}` : ""} hours
                          {item.is_synthetic ? " · Test" : ""}
                        </p>
                      </div>
                      <Pill tone={status.tone}>{status.label}</Pill>
                    </li>
                  );
                })}
              </ul>
            )}
          </Paged>
        )}
        {profileOf !== null && (
          <InternProfile placementId={profileOf} onClose={() => setProfileOf(null)} />
        )}
      </Card>
    );
  }

  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <CardTitle>Interns at this company</CardTitle>
        <FilterTabs
          label="Interns by term"
          value={period}
          onChange={(value) => setPeriod(value as "current" | "history")}
          options={[
            ["current", "Current term", undefined],
            ["history", "History", undefined],
          ]}
        />
      </div>
      {error && <p role="alert">{error}</p>}
      {!rows && !error && <p role="status">Loading interns…</p>}
      {rows && terms.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {period === "current"
            ? "No interns at this company this term. Earlier interns are under History."
            : "No interns from earlier terms."}
        </p>
      )}
      {evaluations.length > 0 && (
        <section className="mb-5 rounded-lg border border-border p-3">
          <h3 className="text-sm font-semibold">
            Coordinator&apos;s evaluation of this company (F-13050-026)
          </h3>
          <ul className="mt-2 space-y-2 text-sm">
            {evaluations.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-2">
                <span>
                  {item.term ?? "No term"} · {item.evaluator ?? "Coordinator"}
                  {item.mean !== null ? ` · average ${item.mean.toFixed(2)} of 5` : ""}
                </span>
                <a
                  className="inline-flex h-8 items-center rounded-lg border border-border px-3 text-sm font-medium hover:bg-muted"
                  href={`/api/v1/placements/${item.placement_id}/evaluations/${item.id}/pdf?inline=1`}
                  target="_blank"
                  rel="noreferrer"
                >
                  View form
                </a>
                <a
                  className="inline-flex h-8 items-center rounded-lg border border-border px-3 text-sm font-medium hover:bg-muted"
                  href={`/api/v1/placements/${item.placement_id}/evaluations/${item.id}/pdf`}
                >
                  Export PDF
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="space-y-5">
        {terms.map((group) => {
          const done = group.items.filter((item) => item.status === "completed").length;
          const short = group.items.filter((item) => item.status === "incomplete").length;
          return (
            <section key={group.term}>
              <h3 className="text-sm font-semibold">{group.term}</h3>
              <p className="mb-2 text-xs text-muted-foreground">
                {group.items.length} {group.items.length === 1 ? "intern" : "interns"} · {done}{" "}
                completed
                {short > 0 ? ` · ${short} did not finish the required hours` : ""}
              </p>
              <Paged items={group.items} noun="interns">
                {(shown) => (
                  <div className="overflow-x-auto rounded-lg border border-border">
                    <table className="w-full min-w-[640px] text-sm">
                      <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2 font-medium">Intern</th>
                          <th className="px-3 py-2 font-medium">Result</th>
                          <th className="px-3 py-2 font-medium">Hours</th>
                          <th className="px-3 py-2 font-medium">Dates</th>
                          <th className="px-3 py-2 font-medium">Supervisor</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {shown.map((item) => {
                          const status = STATUS[item.status] ?? {
                            label: item.status,
                            tone: "muted" as const,
                          };
                          return (
                            <tr key={item.id}>
                              <td className="px-3 py-2">
                                <button
                                  type="button"
                                  className="font-medium text-brand underline-offset-2 hover:underline"
                                  onClick={() => setProfileOf(item.id)}
                                >
                                  {item.student}
                                </button>
                                <span className="block text-xs text-muted-foreground">
                                  {item.student_number} · {item.program}
                                  {item.sex === "male"
                                    ? " · Male"
                                    : item.sex === "female"
                                      ? " · Female"
                                      : ""}
                                  {item.is_synthetic ? " · Test" : ""}
                                </span>
                              </td>
                              <td className="px-3 py-2">
                                <Pill tone={status.tone}>{status.label}</Pill>
                              </td>
                              <td className="px-3 py-2 tabular-nums">
                                {hours(item.hours)}
                                {item.required_hours ? ` of ${item.required_hours}` : ""}
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                {day(item.starts_on)} – {day(item.ends_on)}
                              </td>
                              <td className="px-3 py-2">{item.supervisor ?? "None"}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </Paged>
            </section>
          );
        })}
      </div>
      {profileOf !== null && (
        <InternProfile placementId={profileOf} onClose={() => setProfileOf(null)} />
      )}
    </Card>
  );
}
