import { useTermChoice } from "./useSemester";
import { useEffect, useState, type ReactNode } from "react";
import { Building2, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { usePhone } from "@/lib/smallScreen";
import { rankingLine, TEST_MODE_LINE, type LabelSource } from "@/lib/wording";
import { RecommendationBatch } from "./RecommendationBatch";
import {
  afterJudgment,
  JudgeStudents,
  RecommendationReview,
  TOP_MATCHES,
  type Review,
} from "./RecommendationDialogs";
import { Select } from "./Select";
import { inputClass, selectClass } from "./formUtils";
import { Button, cx, FilterTabs, Notice, PageHeader, PagerRow, Pill } from "./ui";

type Company = {
  program_term_id: number;
  opportunity_id: number;
  host_name: string;
  opportunity_title: string;
  batch: string;
  students: number;
  suggested: number;
};
type Overview = {
  companies: Company[];
  counts: { all: number; unreviewed: number; reviewed: number };
  programs: string[];
};
type Ranking = { mode: "similarity" | "learned"; test_mode: boolean; label_source?: LabelSource };
type Judgment = "suitable" | "unsuitable" | "uncertain";

const keyOf = (c: Company) => `${c.program_term_id}-${c.opportunity_id}`;
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** As many students as the window has room for under the rest of the page; a phone shows them all. */
const roomFor = () => {
  // The heights are for a base size of 16 px; computers use a smaller one (styles.css).
  const scale = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
  return Math.max(3, Math.floor((window.innerHeight / scale - 64 - 420 - 64) / 90));
};

/** Suggestions for a coordinator: choose a company, then say who is suitable. */
export function RecommendationsPage() {
  // Opens on what still needs a review.
  const [status, setStatus] = useState("unreviewed");
  const { period, historyTerm: pastTerm } = useTermChoice();
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [program, setProgram] = useState("");
  const [revision, setRevision] = useState(0);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const [filtering, setFiltering] = useState(false);
  const [ranking, setRanking] = useState<Ranking | null>(null);
  // Typing waits a moment before searching, so each key press does not start a request.
  useEffect(() => {
    const timer = setTimeout(() => setTerm(search.trim()), 350);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let active = true;
    api<{ ranking: Ranking }>("/recommendation-learning")
      .then((value) => active && setRanking(value.ranking))
      .catch(() => {}); // one line of information; the page works without it
    return () => {
      active = false;
    };
  }, []);

  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (period === "history") params.set("period", "history");
  if (period === "history" && pastTerm) params.set("history_term_id", pastTerm);
  if (term) params.set("search", term);
  if (program) params.set("program", program);
  const filters = params.toString();

  useEffect(() => {
    let active = true;
    setError("");
    api<Overview>(`/recommendation-reviews?overview=1&${filters}`)
      .then((value) => active && setOverview(value))
      .catch((cause: Error) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, [filters, revision]);

  const companies = overview?.companies ?? [];
  const found = companies.find((c) => keyOf(c) === chosen);
  const company = found ?? companies[0];
  const counts = overview?.counts;
  const programs = overview?.programs ?? [];
  const filtered = !!(search || program);
  const reload = () => setRevision((value) => value + 1);

  const batches = [...new Set(companies.map((c) => c.batch))];
  // A company with two openings in a batch is told apart by the opening.
  const nameOf = (c: Company) =>
    companies.some((o) => o !== c && o.batch === c.batch && o.host_name === c.host_name)
      ? `${c.host_name} (${c.opportunity_title})`
      : c.host_name;
  const applied = [
    status === "reviewed" ? "Reviewed" : status === "" ? "All" : "",
    program,
    search && `“${search}”`,
  ].filter(Boolean);

  return (
    <>
      <PageHeader
        title="AI suggestions"
        subtitle="Choose a company, then decide if each student is suitable."
        action={<RecommendationBatch done={reload} />}
      />
      {/* The filters take its place, so the students stay on the page. */}
      {!filtering && (
        <Notice
          action={
            <a
              href="/coordinator/ai-model"
              className="inline-flex min-h-10 items-center rounded-lg border border-input bg-card px-4 text-sm font-semibold hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
            >
              Learn more
            </a>
          }
        >
          <strong>Check the skills yourself.</strong> The AI is still learning.
        </Notice>
      )}
      <div className="mb-3 flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Building2
            size={19}
            strokeWidth={1.8}
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-4 z-10 -translate-y-1/2"
          />
          <Select
            aria-label="Company"
            className={cx(
              selectClass,
              "h-12 w-full rounded-xl bg-card pl-12 text-base font-medium",
            )}
            value={company ? keyOf(company) : ""}
            disabled={!companies.length}
            onChange={(e) => setChosen(e.target.value)}
          >
            {!companies.length && (
              <option value="">{overview ? "No company to show" : "Loading companies…"}</option>
            )}
            {batches.map((batch) => (
              <optgroup key={batch} label={batch}>
                {companies
                  .filter((c) => c.batch === batch)
                  .map((c) => (
                    <option key={keyOf(c)} value={keyOf(c)}>
                      {nameOf(c)}
                    </option>
                  ))}
              </optgroup>
            ))}
          </Select>
        </div>
        <Button
          variant="outline"
          className="h-12 rounded-xl"
          aria-expanded={filtering}
          onClick={() => setFiltering(!filtering)}
        >
          <SlidersHorizontal size={17} aria-hidden="true" />
          <span className="max-w-40 truncate">
            {applied.length ? applied.join(", ") : "Filter"}
          </span>
        </Button>
      </div>
      {filtering && (
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border bg-card p-3">
          <FilterTabs
            label="Review status"
            value={status}
            onChange={setStatus}
            options={[
              ["unreviewed", "Needs review", counts?.unreviewed],
              ["reviewed", "Reviewed", counts?.reviewed],
              ["", "All", counts?.all],
            ]}
          />
          <input
            type="search"
            aria-label="Find a student or company"
            placeholder="Find a student or company"
            className={cx(inputClass, "min-w-48 flex-1")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {programs.length > 1 && (
            <Select
              aria-label="Program"
              className={selectClass}
              value={program}
              onChange={(e) => setProgram(e.target.value)}
            >
              <option value="">All programs</option>
              {programs.map((code) => (
                <option key={code}>{code}</option>
              ))}
            </Select>
          )}
          {applied.length > 0 && (
            <Button
              variant="ghost"
              onClick={() => {
                setSearch("");
                setProgram("");
                setStatus("unreviewed");
              }}
            >
              Clear
            </Button>
          )}
        </div>
      )}
      {error ? (
        <Message title={error}>
          <Button onClick={reload}>Try again</Button>
        </Message>
      ) : !overview ? (
        <p role="status" className="py-16 text-center text-sm text-muted-foreground">
          Loading suggestions…
        </p>
      ) : !company ? (
        counts?.all || filtered ? (
          <Message title={filtered ? "Nothing matches here." : "Nothing left to review."}>
            <Button
              variant="outline"
              onClick={() => {
                setSearch("");
                setProgram("");
                setStatus("");
              }}
            >
              Show all suggestions
            </Button>
          </Message>
        ) : (
          <Message title="No suggestions for this semester yet.">
            {period === "current"
              ? "Choose Update suggestions to make a list for students who are not placed yet, or pick an earlier semester at the top."
              : "Choose another semester at the top."}
          </Message>
        )
      ) : (
        <CompanyStudents
          key={`${keyOf(company)}|${filters}`}
          company={company}
          filters={filters}
          revision={revision}
          ranking={ranking}
          changed={reload}
        />
      )}
    </>
  );
}

function Message({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div
      role="status"
      className="grid place-content-center justify-items-center px-6 py-16 text-center"
    >
      <p className="font-semibold">{title}</p>
      <div className="mt-1.5 max-w-md text-sm text-muted-foreground">{children}</div>
    </div>
  );
}

function CompanyStudents({
  company,
  filters,
  revision,
  ranking,
  changed,
}: {
  company: Company;
  filters: string;
  revision: number;
  ranking: Ranking | null;
  changed: () => void;
}) {
  const phone = usePhone();
  const [records, setRecords] = useState<Review[] | null>(null);
  const [error, setError] = useState("");
  const [again, setAgain] = useState(0);
  const [view, setView] = useState<"suggested" | "all" | null>(null);
  const [page, setPage] = useState(1);
  const [perScreen] = useState(roomFor);
  const [judging, setJudging] = useState<Review[] | null>(null);
  // The student whose review is open, with the answer picked on the row filled in.
  const [review, setReview] = useState<{ record: Review; answer: Judgment | null } | null>(null);

  useEffect(() => {
    let active = true;
    setError("");
    api<{ data: Review[] }>(
      `/recommendation-reviews?by_company=1&opportunity_id=${company.opportunity_id}&program_term_id=${company.program_term_id}&${filters}`,
    )
      .then((value) => active && setRecords(value.data))
      .catch((cause: Error) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, [company.opportunity_id, company.program_term_id, filters, revision, again]);

  const all = records ?? [];
  const suggested = all.filter((r) => (r.rank ?? 999) <= TOP_MATCHES);
  // Suggested first; everyone when nobody has this company among their best matches.
  const mode = suggested.length ? (view ?? "suggested") : "all";
  const students = mode === "suggested" ? suggested : all;
  const perPage = phone ? students.length || 1 : perScreen;
  const lastPage = Math.max(1, Math.ceil(students.length / perPage));
  const at = Math.min(page, lastPage);
  const shown = students.slice((at - 1) * perPage, at * perPage);
  const waiting = [...suggested, ...all.filter((r) => !suggested.includes(r))].filter(
    (r) => !r.history.length,
  );
  const first = all[0];

  return (
    <section aria-label={company.host_name}>
      <header className="mt-5 mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-80">
          <h2 className="text-lg leading-snug font-semibold">{company.opportunity_title}</h2>
          <p className="text-[0.9375rem] text-muted-foreground">
            {first &&
              (first.skills?.length
                ? `Needs ${new Intl.ListFormat("en-GB").format(first.skills.map((k) => k.name))}`
                : "This company listed no required skills.")}
          </p>
          {first && (first.moa_status !== "active" || first.available_slots === 0) && (
            <p className="text-sm text-[var(--problem)]">
              {[
                first.moa_status !== "active" && `Agreement ${first.moa_status ?? "unknown"}`,
                first.available_slots === 0 && "No slots left",
              ]
                .filter(Boolean)
                .join(". ")}
            </p>
          )}
        </div>
        {waiting.length > 0 && (
          <Button variant="outline" onClick={() => setJudging(waiting)}>
            Judge {plural(waiting.length, "student")}
          </Button>
        )}
      </header>

      {error ? (
        <Message title={error}>
          <Button onClick={() => setAgain((n) => n + 1)}>Try again</Button>
        </Message>
      ) : !records ? (
        <ul role="status" aria-label="Loading students" className="animate-pulse space-y-3">
          {[56, 44].map((width) => (
            <li key={width} className="flex h-20 items-center rounded-xl border bg-card px-6">
              <span className="h-3 rounded-full bg-muted" style={{ width: `${width}%` }} />
            </li>
          ))}
        </ul>
      ) : (
        <>
          <ul className="space-y-3">
            {shown.map((record) => (
              <StudentRow
                key={record.id}
                record={record}
                review={(answer) => setReview({ record, answer })}
              />
            ))}
          </ul>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-[0.9375rem] text-muted-foreground">
            <p title={ranking ? rankingLine(ranking.mode, ranking.label_source) : undefined}>
              {mode === "suggested"
                ? `${plural(suggested.length, "student")} suggested.`
                : `${plural(all.length, "student")}.`}{" "}
              {suggested.length > 0 && suggested.length < all.length && (
                <button
                  type="button"
                  className="font-semibold text-brand hover:underline focus-visible:outline-2 focus-visible:outline-brand max-md:min-h-11"
                  onClick={() => {
                    setView(mode === "suggested" ? "all" : "suggested");
                    setPage(1);
                  }}
                >
                  {mode === "suggested"
                    ? `Show all ${plural(all.length, "student")}`
                    : `Show only the ${suggested.length} suggested`}
                </button>
              )}
              {ranking?.test_mode && (
                <span title={TEST_MODE_LINE} className="ml-2">
                  <Pill tone="warn">Test mode</Pill>
                  <span className="sr-only">{TEST_MODE_LINE}</span>
                </span>
              )}
            </p>
            {!phone && lastPage > 1 && (
              <PagerRow
                label="Pages of students"
                page={at}
                lastPage={lastPage}
                onPage={setPage}
                className="shrink-0 text-foreground"
              />
            )}
          </div>
        </>
      )}

      {judging && (
        <JudgeStudents
          records={judging}
          close={(count) => {
            setJudging(null);
            if (!count) return;
            toast.success(`${plural(count, "answer")} saved under your name.`, {
              description: "To see them, choose Filter, then Reviewed.",
            });
            changed();
          }}
        />
      )}
      {review && (
        <RecommendationReview
          key={`${review.record.id}-${review.answer ?? ""}`}
          record={review.record}
          initial={review.answer}
          close={() => setReview(null)}
          saved={(judgment) => {
            const next = afterJudgment(review.record, judgment);
            toast.success(next.title, {
              description: next.detail,
              ...(next.approve && {
                action: {
                  label: "Open To approve",
                  onClick: () => window.location.assign("/coordinator/approvals"),
                },
              }),
            });
            setReview(null);
            changed();
          }}
        />
      )}
    </section>
  );
}

const ANSWER: Record<string, { label: string; tone: "success" | "danger" | "info" }> = {
  suitable: { label: "Suitable", tone: "success" },
  unsuitable: { label: "Not suitable", tone: "danger" },
  uncertain: { label: "Unsure", tone: "info" },
};

function StudentRow({
  record,
  review,
}: {
  record: Review;
  review: (answer: Judgment | null) => void;
}) {
  const skills = record.skills ?? [];
  const has = skills.filter((skill) => skill.has);
  const last = record.history[0]; // newest first
  const placed = record.placed_at;
  const facts = [
    placed &&
      `${placed.status === "completed" ? "Finished" : "Placed"} ${
        placed.host_name === record.host_name ? "at this company" : `at ${placed.host_name}`
      }`,
    record.distance_km != null && `${record.distance_km.toFixed(1)} km away`,
    record.past_results && `past results ${record.past_results.rating.toFixed(2)} of 5`,
  ].filter(Boolean);
  const skillText = skills.length
    ? `Has ${has.length} of ${skills.length} skills${has.length ? `: ${has.map((k) => k.name).join(", ")}` : ""}`
    : "No skills to compare";
  const answers = last ? (
    <button
      type="button"
      onClick={() => review(null)}
      title={`Confirmed by ${last.by ?? "the coordinator"} on ${new Date(
        `${last.approved_at.replace(" ", "T").slice(0, 19)}Z`,
      ).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium" })}`}
      className="rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
    >
      <Pill tone={ANSWER[last.judgment]?.tone ?? "info"}>
        {ANSWER[last.judgment]?.label ?? last.judgment}
      </Pill>
      <span className="sr-only">, open the review of {record.student_name}</span>
    </button>
  ) : (
    (
      [
        ["suitable", "Suitable"],
        ["unsuitable", "Not suitable"],
      ] as const
    ).map(([value, label]) => (
      <Button
        key={value}
        variant="outline"
        className="max-md:flex-1"
        aria-label={`${label}: ${record.student_name}`}
        onClick={() => review(value)}
      >
        {label}
      </Button>
    ))
  );
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border bg-card px-6 py-4 max-md:px-4">
      <div className="min-w-0 flex-1 basis-60">
        <button
          type="button"
          onClick={() => review(null)}
          title="Open the full review"
          className="block max-w-full text-left text-base font-semibold hover:text-brand hover:underline focus-visible:outline-2 focus-visible:outline-brand max-md:min-h-8"
        >
          {record.student_name}
        </button>
        <p className="text-sm text-muted-foreground">
          {facts.join(", ") || "Not placed yet"}
          {record.made_after_placement && " (suggested afterwards)"}
        </p>
      </div>
      <span title={skillText}>
        {skills.length > 0 ? (
          <Pill
            tone={has.length === 0 ? "danger" : has.length === skills.length ? "success" : "warn"}
          >
            {has.length} of {plural(skills.length, "skill")} match
          </Pill>
        ) : (
          <Pill tone="muted">No skills listed</Pill>
        )}
      </span>
      <span
        role="group"
        aria-label={`Review of ${record.student_name}`}
        className="flex items-center gap-2 max-md:w-full"
      >
        {answers}
      </span>
    </li>
  );
}
