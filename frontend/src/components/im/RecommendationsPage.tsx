import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { ArrowLeft, Check, ChevronRight, X } from "lucide-react";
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
import { SimilarityScoreLabel } from "./SimilarityScoreLabel";
import { TermSlot, TermTabs } from "./TermBar";
import { selectClass } from "./formUtils";
import {
  Button,
  cx,
  FilterTabs,
  formatSimilarity,
  ListToolbar,
  PageHeader,
  PagerRow,
  Pill,
} from "./ui";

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

/** Heights the two lists are divided by, so each page of a list is full and nothing is cut. */
const COMPANY = 52;
const BATCH = 32;
const STUDENT = 48;
/** Closer rows in a short window, so more students fit on a page. */
const STUDENT_SHORT = 44;

/** The room a list has, whatever is in it. */
function useRoom(ref: RefObject<HTMLElement | null>, ready: boolean) {
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const read = () => setRoom(box.clientHeight);
    read();
    const sizes = new ResizeObserver(read);
    sizes.observe(box);
    return () => sizes.disconnect();
  }, [ref, ready]);
  return room;
}

/** The height left for the panel under the title and the filters, so the page needs no scrolling. */
function usePanelHeight(ref: RefObject<HTMLElement | null>, phone: boolean) {
  const [height, setHeight] = useState<number>();
  useLayoutEffect(() => {
    const panel = ref.current;
    const frame = panel?.closest<HTMLElement>("[data-screen]")?.parentElement;
    const content = panel?.closest<HTMLElement>("[data-screen-content]");
    if (!panel || !frame || !content || phone) {
      setHeight(undefined);
      return;
    }
    const read = () => {
      const top = panel.getBoundingClientRect().top - content.getBoundingClientRect().top;
      const under = parseFloat(getComputedStyle(content).paddingBottom || "0");
      setHeight(Math.max(330, Math.floor(frame.clientHeight - top - Math.max(under - 6, 8))));
    };
    read();
    const sizes = new ResizeObserver(read);
    sizes.observe(frame);
    sizes.observe(content);
    return () => sizes.disconnect();
  }, [ref, phone]);
  return height;
}

/** Companies in pages of the same height; a batch (program and semester) is named where it starts. */
function companyPages(companies: Company[], room: number) {
  const pages: Company[][] = [];
  let left = 0;
  let batch = "";
  for (const company of companies) {
    let need = COMPANY + (company.batch === batch ? 0 : BATCH);
    if (!pages.length || need > left) {
      pages.push([]);
      left = room;
      need = COMPANY + BATCH;
    }
    pages[pages.length - 1]!.push(company);
    left -= need;
    batch = company.batch;
  }
  return pages;
}

/**
 * Recommendations for a coordinator, on one screen: the companies on the left, and the students who fit the chosen
 * one on the right. On a phone the companies come first and a tap opens the students.
 */
export function RecommendationsPage() {
  const phone = usePhone();
  // Opens on what still needs a review.
  const [status, setStatus] = useState("unreviewed");
  const [period, setPeriod] = useState<"current" | "history">("current");
  const [pastTerm, setPastTerm] = useState("");
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [program, setProgram] = useState("");
  const [revision, setRevision] = useState(0);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const [ranking, setRanking] = useState<Ranking | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const height = usePanelHeight(panel, phone);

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
  // On a phone nothing is open until it is tapped.
  const company = found ?? (phone ? undefined : companies[0]);
  const counts = overview?.counts;
  const programs = overview?.programs ?? [];
  const filtered = !!(search || program);
  const reload = () => setRevision((value) => value + 1);

  const open = (key: string | null) => {
    setChosen(key);
    if (phone) panel.current?.closest("[data-screen]")?.scrollTo({ top: 0 });
  };

  return (
    <>
      {!(phone && company) && (
        <>
          <PageHeader
            title="Recommendations"
            aside={
              <div className="max-xl:[&>div]:w-auto">
                <TermSlot value={period} historyTerm={pastTerm} onHistoryTerm={setPastTerm} />
              </div>
            }
            action={
              <>
                <TermTabs value={period} onChange={setPeriod} />
                <RecommendationBatch done={reload} />
              </>
            }
          />
          <ListToolbar
            tabs={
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
            }
            search={{
              value: search,
              onChange: setSearch,
              placeholder: "Find a student or company",
            }}
          >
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
            {filtered && (
              <Button
                variant="ghost"
                className="h-9 min-h-0"
                onClick={() => {
                  setSearch("");
                  setProgram("");
                }}
              >
                Clear
              </Button>
            )}
          </ListToolbar>
        </>
      )}
      <div
        ref={panel}
        style={{ height }}
        className={cx(
          "md:grid md:overflow-hidden md:rounded-xl md:border md:bg-card",
          companies.length > 0 &&
            "md:grid-cols-[15rem_minmax(0,1fr)] xl:grid-cols-[20rem_minmax(0,1fr)]",
        )}
      >
        {error ? (
          <Message title={error}>
            <Button onClick={reload}>Try again</Button>
          </Message>
        ) : !overview ? (
          <p role="status" className="grid place-items-center py-16 text-sm text-muted-foreground">
            Loading recommendations…
          </p>
        ) : !companies.length ? (
          counts?.all || filtered ? (
            <Message title="Nothing matches here.">Try another tab or clear the search.</Message>
          ) : (
            <Message title="No recommendations for this semester yet.">
              {period === "current"
                ? "Open History for earlier batches, or choose Update recommendations to make a list for students who are not placed yet."
                : "Choose another semester."}
            </Message>
          )
        ) : (
          <>
            {!(phone && company) && (
              <CompanyList
                key={filters}
                companies={companies}
                current={company && keyOf(company)}
                open={open}
              />
            )}
            {company && (
              <CompanyStudents
                key={`${keyOf(company)}|${filters}`}
                company={company}
                filters={filters}
                revision={revision}
                ranking={ranking}
                changed={reload}
                back={phone ? () => open(null) : undefined}
              />
            )}
          </>
        )}
      </div>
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

function CompanyList({
  companies,
  current,
  open,
}: {
  companies: Company[];
  current: string | undefined;
  open: (key: string) => void;
}) {
  const phone = usePhone();
  const box = useRef<HTMLDivElement>(null);
  const room = useRoom(box, true);
  const [page, setPage] = useState(1);
  const pages = phone ? [companies] : companyPages(companies, room);
  const at = Math.min(page, pages.length);
  const shown = pages[at - 1] ?? [];
  return (
    <nav aria-label="Companies" className="flex min-h-0 flex-col md:border-r">
      <div ref={box} className="min-h-0 flex-1 md:overflow-hidden">
        {(phone || room > 0) && (
          <ul>
            {shown.map((company, i) => {
              const key = keyOf(company);
              const on = key === current;
              return (
                <li key={key}>
                  {company.batch !== shown[i - 1]?.batch && (
                    <p
                      style={{ height: phone ? undefined : BATCH }}
                      className="flex items-end truncate px-4 pb-1.5 text-xs font-medium text-muted-foreground max-md:px-0 max-md:pt-4 max-md:pb-2"
                    >
                      <span className="truncate" title={company.batch}>
                        {company.batch}
                      </span>
                    </p>
                  )}
                  <button
                    type="button"
                    aria-current={on || undefined}
                    onClick={() => open(key)}
                    style={{ height: phone ? undefined : COMPANY }}
                    className={cx(
                      "relative flex w-full items-center gap-3 px-4 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand",
                      "max-md:mb-2 max-md:min-h-16 max-md:rounded-xl max-md:border max-md:bg-card max-md:py-3",
                      on
                        ? "bg-brand-soft/60 before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-r-full before:bg-brand"
                        : "hover:bg-muted/50",
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span
                        title={company.host_name}
                        className="block truncate text-sm font-semibold max-md:whitespace-normal"
                      >
                        {company.host_name}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {company.suggested
                          ? `${plural(company.suggested, "student")} suggested`
                          : plural(company.students, "student")}
                      </span>
                    </span>
                    <ChevronRight
                      size={16}
                      aria-hidden="true"
                      className={cx("shrink-0", on ? "text-brand" : "text-muted-foreground/50")}
                    />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {!phone && pages.length > 1 && (
        <SidePager page={at} lastPage={pages.length} onPage={setPage} />
      )}
    </nav>
  );
}

/** The same Previous, page number and Next, in the narrow column of companies. */
function SidePager(props: { page: number; lastPage: number; onPage: (page: number) => void }) {
  return (
    <div className="flex h-11 shrink-0 items-center border-t px-3 [&_nav]:w-full [&_nav]:justify-center [&_nav>p]:hidden max-xl:[&_button]:px-2">
      <PagerRow label="Pages of companies" {...props} />
    </div>
  );
}

function CompanyStudents({
  company,
  filters,
  revision,
  ranking,
  changed,
  back,
}: {
  company: Company;
  filters: string;
  revision: number;
  ranking: Ranking | null;
  changed: () => void;
  back?: (() => void) | undefined;
}) {
  const phone = usePhone();
  const [records, setRecords] = useState<Review[] | null>(null);
  const [error, setError] = useState("");
  const [again, setAgain] = useState(0);
  const [view, setView] = useState<"suggested" | "all" | null>(null);
  const [page, setPage] = useState(1);
  const [judging, setJudging] = useState<Review[] | null>(null);
  // The student whose review is open, with the answer picked on the row filled in.
  const [review, setReview] = useState<{ record: Review; answer: Judgment | null } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const room = useRoom(box, !!records);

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
  const rowHeight = room < 260 ? STUDENT_SHORT : STUDENT;
  const perPage = phone ? students.length || 1 : Math.max(1, Math.floor(room / rowHeight));
  const lastPage = Math.max(1, Math.ceil(students.length / perPage));
  const at = Math.min(page, lastPage);
  const shown = students.slice((at - 1) * perPage, at * perPage);
  const waiting = [...suggested, ...all.filter((r) => !suggested.includes(r))].filter(
    (r) => !r.history.length,
  );
  const first = all[0];

  return (
    <section
      aria-label={company.host_name}
      className="@container flex min-h-0 min-w-0 flex-col max-md:pb-2"
    >
      {back && (
        <button
          type="button"
          onClick={back}
          className="-ml-1 mb-3 inline-flex min-h-11 items-center gap-1.5 self-start pr-3 text-sm font-semibold text-brand"
        >
          <ArrowLeft size={18} aria-hidden="true" />
          All companies
        </button>
      )}
      <header className="px-5 pt-3 pb-2 max-md:rounded-xl max-md:border max-md:bg-card max-md:p-4">
        <div className="flex items-start justify-between gap-4 max-md:flex-col max-md:gap-3">
          <div className="min-w-0">
            <h2
              title={company.host_name}
              className="text-lg leading-snug font-semibold tracking-tight md:truncate"
            >
              {company.host_name}
            </h2>
            <p className="text-sm text-muted-foreground md:truncate">
              {company.opportunity_title}
              {first && (
                <span title="As of when the list was made">
                  {", "}
                  {first.available_slots == null
                    ? "slots unknown"
                    : plural(first.available_slots, "slot")}
                  {", "}
                  {first.moa_status === "active"
                    ? "valid agreement"
                    : `agreement ${first.moa_status ?? "unknown"}`}
                </span>
              )}
            </p>
          </div>
          {waiting.length > 0 && (
            <Button className="shrink-0 max-md:w-full" onClick={() => setJudging(waiting)}>
              Judge {plural(waiting.length, "student")}
            </Button>
          )}
        </div>
        <p className="mt-1 min-h-5 text-sm md:truncate">
          {first &&
            (first.skills?.length ? (
              <>
                <span className="text-muted-foreground">Needs </span>
                {first.skills.map((skill) => skill.name).join(", ")}
              </>
            ) : (
              <span className="text-muted-foreground">This company listed no required skills.</span>
            ))}
        </p>
      </header>

      <div className="flex h-10 shrink-0 items-center gap-3 border-y bg-muted/30 px-5 text-xs text-muted-foreground max-md:mt-3 max-md:border-0 max-md:bg-transparent max-md:px-0">
        <div className="min-w-0 flex-1">
          {suggested.length > 0 && suggested.length < all.length ? (
            <FilterTabs
              label="Students shown"
              value={mode}
              onChange={(value) => {
                setView(value as "suggested" | "all");
                setPage(1);
              }}
              options={[
                ["suggested", "Suggested", suggested.length],
                ["all", "All", all.length],
              ]}
            />
          ) : (
            records && (
              <span>
                {suggested.length
                  ? `${plural(all.length, "suggested student")}`
                  : plural(all.length, "student")}
              </span>
            )
          )}
        </div>
        <span className="hidden w-24 @2xl:block">Skills</span>
        <span className="w-20 text-right max-md:w-auto">
          <SimilarityScoreLabel text="Score" align="end" />
        </span>
        <span className="w-[4.75rem] text-right max-md:hidden @2xl:w-44">Suitable?</span>
      </div>

      <div ref={box} className="min-h-0 flex-1 md:overflow-hidden">
        {error ? (
          <Message title={error}>
            <Button onClick={() => setAgain((n) => n + 1)}>Try again</Button>
          </Message>
        ) : !records ? (
          <ul
            role="status"
            aria-label="Loading students"
            className="animate-pulse px-5 max-md:px-0"
          >
            {[56, 44, 64].map((width) => (
              <li key={width} style={{ height: STUDENT }} className="flex items-center border-b">
                <span className="h-3 rounded-full bg-muted" style={{ width: `${width}%` }} />
              </li>
            ))}
          </ul>
        ) : (
          <ul className="max-md:space-y-2">
            {shown.map((record) => (
              <StudentRow
                key={record.id}
                record={record}
                height={rowHeight}
                review={(answer) => setReview({ record, answer })}
              />
            ))}
          </ul>
        )}
      </div>

      <footer className="flex min-h-11 shrink-0 items-center justify-between gap-3 border-t px-5 text-xs text-muted-foreground max-md:mt-3 max-md:border-0 max-md:px-0">
        <span className="flex min-w-0 items-center gap-2">
          {ranking && (
            <span className="truncate">{rankingLine(ranking.mode, ranking.label_source)}</span>
          )}
          {ranking?.test_mode && (
            <span title={TEST_MODE_LINE}>
              <Pill tone="warn">Test mode</Pill>
              <span className="sr-only">{TEST_MODE_LINE}</span>
            </span>
          )}
        </span>
        {!phone && lastPage > 1 && (
          <PagerRow
            label="Pages of students"
            page={at}
            lastPage={lastPage}
            onPage={setPage}
            className="shrink-0 text-foreground [&>p]:hidden"
          />
        )}
      </footer>

      {judging && (
        <JudgeStudents
          records={judging}
          close={(count) => {
            setJudging(null);
            if (!count) return;
            toast.success(`${plural(count, "answer")} saved under your name.`, {
              description: "See them in the Reviewed tab.",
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
                  label: "Open Pending Approvals",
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
  height,
  review,
}: {
  record: Review;
  height: number;
  review: (answer: Judgment | null) => void;
}) {
  const phone = usePhone();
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
  const match = record.rank === 1 ? "Best match" : `No. ${record.rank ?? "?"} match`;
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
        ["suitable", "Suitable", Check, "hover:border-success hover:text-success"],
        ["unsuitable", "Not suitable", X, "hover:border-brand hover:text-brand"],
      ] as const
    ).map(([value, label, Icon, hover]) => (
      <button
        key={value}
        type="button"
        title={label}
        aria-label={`${label}: ${record.student_name}`}
        onClick={() => review(value)}
        className={cx(
          "inline-flex h-8 items-center justify-center gap-1 rounded-lg border bg-card px-2 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand max-md:h-11 max-md:flex-1 max-md:text-sm",
          hover,
        )}
      >
        <Icon size={15} aria-hidden="true" className="@2xl:hidden max-md:block" />
        <span className="hidden @2xl:inline max-md:inline">{label}</span>
      </button>
    ))
  );
  return (
    <li
      style={{ height: phone ? undefined : height }}
      className="flex items-center gap-3 border-b px-5 transition-colors hover:bg-muted/30 max-md:flex-wrap max-md:rounded-xl max-md:border max-md:bg-card max-md:p-4"
    >
      <div className="min-w-0 flex-1">
        <button
          type="button"
          onClick={() => review(null)}
          title="Open the full review"
          className="block max-w-full truncate text-left text-sm leading-5 font-semibold hover:text-brand hover:underline focus-visible:outline-2 focus-visible:outline-brand"
        >
          {record.student_name}
        </button>
        <p
          title={`${facts.join(", ")}${record.made_after_placement ? " (list made afterwards)" : ""}`}
          className="truncate text-xs leading-4 text-muted-foreground max-md:whitespace-normal"
        >
          <span className={record.rank === 1 ? "font-semibold text-brand" : ""}>{match}</span>
          {facts.length > 0 && `, ${facts.join(", ")}`}
        </p>
        <p className="mt-1 hidden text-xs text-muted-foreground max-md:block">{skillText}</p>
      </div>
      <span
        title={skillText}
        className="hidden w-24 items-center gap-2 text-xs @2xl:flex max-md:hidden"
      >
        {skills.length > 0 ? (
          <>
            <span className="flex flex-1 gap-0.5" aria-hidden="true">
              {skills.map((skill, i) => (
                <span
                  key={skill.name}
                  className={cx(
                    "h-1.5 flex-1 rounded-full",
                    i < has.length ? "bg-success" : "bg-border",
                  )}
                />
              ))}
            </span>
            <span className="tabular-nums" aria-hidden="true">
              {has.length}/{skills.length}
            </span>
          </>
        ) : (
          <span aria-hidden="true">None</span>
        )}
        <span className="sr-only">{skillText}</span>
      </span>
      <span className="w-20 text-right text-base font-semibold tabular-nums max-md:w-auto max-md:self-start max-md:text-xl">
        {formatSimilarity(record.similarity_score)}
      </span>
      <span
        role="group"
        aria-label={`Review of ${record.student_name}`}
        className="flex w-[4.75rem] items-center justify-end gap-1.5 max-md:w-full max-md:justify-start @2xl:w-44"
      >
        {answers}
      </span>
    </li>
  );
}
