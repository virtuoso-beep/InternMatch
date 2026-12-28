import {
  CircleCheck,
  CircleX,
  ListChecks,
  SearchX,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { api } from "@/lib/api";
import { usePhone, useShortTablet } from "@/lib/smallScreen";
import { withSynthetic } from "@/lib/synthetic";
import type { LabelSource } from "@/lib/wording";
import { ErrorState, LoadingBlock } from "./ds";
import { MatchingCurve, type Curve, type Point } from "./MatchingCurve";
import { Card, cx, formatDateTime, PageHeader, Pill } from "./ui";
import { useIncludeSynthetic } from "./useIncludeSynthetic";

type Outcomes = { right: number; wrong: number; missed: number; left_out: number };
type Metrics = {
  precision: number;
  recall: number;
  f1: number;
  /** Share of students whose right company is in the first 3 of the list; missing on older models. */
  top3?: number;
  /** The same share if the list were in random order. */
  top3_guess?: number;
  top3_students?: number;
  accuracy?: number;
  /** How many student and company pairs were checked. */
  checked?: number;
  outcomes?: Outcomes | null;
};
type Progress = { suitable: number; not_suitable: number; required: number; kept?: number };
type Model = {
  /** The coordinator's own program: every number on the page is of this program only. */
  program: string | null;
  active: boolean;
  /** Trained on test labels; the server sends it only while Test data is shown. */
  practice: boolean;
  /** What the labels are: coordinators' answers, or real placements on the final list. */
  label_source: LabelSource;
  trained_at: string | null;
  reason:
    | null
    | "service_unavailable"
    | "not_enough_judgments"
    | "not_better"
    | "not_trained"
    | "no_results"
    | "rotation";
  suitable: number;
  not_suitable: number;
  required: number;
  metrics: Metrics | null;
  similarity_only: Metrics | null;
  curve: Curve | null;
  points: Point[];
  /** Real judgments training can use so far (all programs); null while Test data is shown. */
  judgments: Progress | null;
  /** Station rotation programs without a model yet: what it is waiting for (null while Test data is shown). */
  learning?: "not_enough_judgments" | "not_better" | "not_trained" | null;
  /** Only for programs placed by station rotation (BSCRIM). */
  rotation?: {
    students: number;
    stations: number;
    least: number;
    most: number;
    by_station?: { name: string; students: number }[];
  };
  /** What tells one company from another for the model, strongest first. */
  looks_at: { feature: string; influence: number; known: number; of: number }[];
  history: { at: string; result: string; label_source: LabelSource; metrics: Metrics | null }[];
  /** The students' newest recommendation lists, and how many of them the AI put in order. */
  suggestions: {
    students: number;
    by_ai: number;
    made_at: string | null;
    companies: { name: string; students: number }[];
  };
};

/** The words of the page for each kind of label, for readers who do not know statistics. */
const WORDS = {
  judgments: {
    subtitle: "How well the AI suggests companies, checked against the coordinator's judgments",
    yes: "Suitable companies",
    no: "Not suitable companies",
    top3: "Finds a suitable company",
    top3Text: "students have a suitable company in the AI's first 3 suggestions",
    precision: "Picks that were suitable",
    recall: "Suitable companies it found",
    right: "Picked, and suitable",
    wrong: "Picked, but not suitable",
    missed: "Suitable, but missed",
    leftOut: "Rightly left out",
  },
  final_list: {
    subtitle: "How well the AI suggests companies, checked against the final placement list",
    yes: "Student's real company",
    no: "Other companies on the list",
    top3: "Finds the student's real company",
    top3Text: "students have their real company in the AI's first 3 suggestions",
    precision: "Picks that were right",
    recall: "Real companies it found",
    right: "Picked the real company",
    wrong: "Picked another company",
    missed: "Missed the real company",
    leftOut: "Rightly left out",
  },
} as const;

const FEATURES: Record<string, string> = {
  keyword_overlap: "Skills the company needs that the student has",
  similarity_score: "How alike the student and the company are",
  distance_km: "Distance between the student and the company",
};

const RUN_RESULT: Record<string, string> = {
  updated: "New model in use",
  not_reliable: "Not better, so not used",
  not_enough_data: "Not enough data yet",
  failed: "Did not finish",
};

const percent = (value: number) => `${Math.round(value * 100)}%`;
const count = (value: number) => value.toLocaleString("en-PH");
const day = (value: string) =>
  new Date(value).toLocaleDateString(undefined, { dateStyle: "medium" });

export function AiMatchingModel() {
  const [includeSynthetic] = useIncludeSynthetic();
  const [model, setModel] = useState<Model | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const short = useShortTablet();
  useEffect(() => {
    let active = true;
    setModel(null);
    setError("");
    api<Model>(withSynthetic("/matching-model", includeSynthetic))
      .then((value) => active && setModel(value))
      .catch((cause: Error) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, [includeSynthetic, attempt]);

  return (
    <div className="im-ai">
      <PageHeader
        title={model?.program ? `AI Matching Model · ${model.program}` : "AI Matching Model"}
        subtitle={model ? WORDS[model.label_source].subtitle : ""}
        action={
          model && (
            <>
              {model.active && (
                <span className="text-xs text-muted-foreground">
                  Trained {formatDateTime(model.trained_at)}
                </span>
              )}
              {model.practice && <Pill tone="warn">Test data</Pill>}
              <Pill tone={model.active ? "success" : "muted"}>
                {model.active
                  ? "Active"
                  : model.reason === "rotation" && model.judgments
                    ? "Learning"
                    : "Not active"}
              </Pill>
            </>
          )
        }
      />
      {error ? (
        <ErrorState
          title="The matching model could not be loaded"
          message={error}
          onRetry={() => setAttempt((value) => value + 1)}
        />
      ) : !model ? (
        <Card>
          <LoadingBlock label="Loading the matching model" rows={5} />
        </Card>
      ) : (
        // One screen on a computer or tablet: the two parts share the height that is left under the header.
        <div className="flex flex-col gap-4 md:h-[calc(100dvh-13.5rem)] md:min-h-[27rem] xl:grid xl:max-h-[48rem] xl:grid-cols-[20rem_minmax(0,1fr)]">
          {!short && <MainResult model={model} className="shrink-0 shadow-md xl:min-h-0" />}
          <Views model={model} />
        </div>
      )}
    </div>
  );
}

function MainResult({ model, className }: { model: Model; className?: string }) {
  return (
    <section
      data-card
      aria-label="Main result"
      className={cx("min-w-0 rounded-xl bg-(--ai-hero) p-5 text-(--ai-on-hero)", className)}
    >
      {model.metrics ? <Scorecard model={model} m={model.metrics} /> : <Waiting model={model} />}
    </section>
  );
}

/** The result people ask about first, one dot per student, always beside plain guessing. */
function Scorecard({ model, m }: { model: Model; m: Metrics }) {
  const words = WORDS[model.label_source];
  const rows = [
    [words.precision, "Precision", m.precision],
    [words.recall, "Recall", m.recall],
    ["Both together", "F1-score", m.f1],
  ] as const;
  return (
    <div className="flex h-full flex-col gap-3 md:max-xl:grid md:max-xl:grid-cols-2 md:max-xl:gap-8">
      <Headline model={model} m={m} />
      <dl className="mt-auto divide-y divide-(--ai-on-hero)/15 border-t border-(--ai-on-hero)/15 md:max-xl:mt-0 md:max-xl:border-t-0">
        {rows.map(([text, name, value]) => (
          <div key={name} className="flex items-center justify-between gap-4 py-1.5 last:pb-0">
            <dt className="min-w-0 text-sm leading-snug">
              {text}
              <span className="block text-xs opacity-75">{name}</span>
            </dt>
            <dd className="text-xl font-semibold tabular-nums">{percent(value)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Headline({ model, m }: { model: Model; m: Metrics }) {
  const words = WORDS[model.label_source];
  const students = m.top3_students ?? 0;
  if (m.top3 === undefined || m.top3_guess === undefined || !students) {
    // Models trained before the first 3 were measured: how many of the picks were right.
    return (
      <div>
        <h2 className="text-sm opacity-85">{words.precision}</h2>
        <p className="mt-1 text-4xl font-semibold tracking-tight tabular-nums">
          {percent(m.precision)}
        </p>
        {m.outcomes && (
          <p className="mt-2 text-sm leading-relaxed">
            {count(m.outcomes.right)} of the {count(m.outcomes.right + m.outcomes.wrong)} companies
            the AI picked.
          </p>
        )}
        {!model.active && <p className="mt-2 text-sm leading-relaxed">{why(model)}</p>}
      </div>
    );
  }
  const found = Math.round(m.top3 * students);
  const guess = Math.round(m.top3_guess * students);
  const better = m.top3 - m.top3_guess >= 0.1;
  return (
    <div>
      <h2 className="text-sm opacity-85">{words.top3}</h2>
      <p className="mt-1 flex items-baseline gap-2">
        <span className="text-5xl font-semibold tracking-tight tabular-nums">{found}</span>
        <span className="text-lg opacity-85">of {students}</span>
      </p>
      <p className="mt-1 text-sm leading-snug">{words.top3Text}.</p>
      {students <= 200 && (
        <div className="mt-2.5 flex flex-wrap gap-[3px]" aria-hidden="true">
          {Array.from({ length: students }, (_, i) => (
            <span
              key={i}
              className={cx(
                "size-2 rounded-full",
                i >= found
                  ? "border border-(--ai-on-hero)/50"
                  : i < guess
                    ? "bg-(--ai-on-hero)/55"
                    : "bg-(--ai-on-hero)",
              )}
            />
          ))}
        </div>
      )}
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <li className="flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-(--ai-on-hero)/55" aria-hidden="true" />
          Guessing finds about {guess}
        </li>
        {found > guess && (
          <li className="flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-(--ai-on-hero)" aria-hidden="true" />
            The AI finds {found - guess} more
          </li>
        )}
      </ul>
      {!model.active ? (
        <Caution>
          {model.reason === "not_better" ? "Not better than similarity, so not used." : why(model)}
        </Caution>
      ) : (
        !better && <Caution>Almost the same as guessing. Do not rely on the order yet.</Caution>
      )}
    </div>
  );
}

function Caution({ children }: { children: ReactNode }) {
  return (
    <p className="mt-2 flex gap-2 rounded-lg bg-(--ai-on-hero)/12 px-2.5 py-1.5 text-xs leading-snug font-medium">
      <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
      {children}
    </p>
  );
}

/** No results yet: why, and how far the first training is. */
function Waiting({ model }: { model: Model }) {
  const rotation = model.reason === "rotation";
  const progress: Progress | null = rotation
    ? model.judgments
    : model.label_source === "judgments"
      ? (model.judgments ?? model)
      : null;
  return (
    <div className="flex h-full flex-col gap-4">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">No results yet</h2>
        <p className="mt-2 text-sm leading-relaxed">{why(model)}</p>
      </div>
      {progress && <TeachingBars progress={progress} onBrand />}
    </div>
  );
}

/** Why there are no results, in one or two plain sentences. */
function why(model: Model): string {
  if (model.reason === "rotation") {
    if (!model.judgments)
      return "This model learns only from real judgments. Turn off Test data to see its progress.";
    return model.learning === "not_better"
      ? "The last training was not better than skills match alone, so it is not used yet. More judgments can help."
      : model.learning === "not_trained"
        ? "There are enough judgments. The AI trains tonight."
        : "Judge students in Recommendations to teach the AI. The rotation still places the students.";
  }
  switch (model.reason) {
    case "service_unavailable":
      return "The AI service is not answering right now, so its model cannot be shown.";
    case "no_results":
      return `The model has not learned from ${model.program ?? "this program"} yet.`;
    case "not_enough_judgments":
      return model.label_source === "final_list"
        ? `The model can be trained after at least ${model.required} placements.`
        : `The model can be trained after at least ${model.required} suitable and ${model.required} not suitable judgments.`;
    case "not_better":
      return "The last training was not better than similarity alone, so it is not used.";
    case "not_trained":
      return "There is enough data. The administrator can now train the model.";
    default:
      return "";
  }
}

function TeachingBars({ progress, onBrand }: { progress: Progress; onBrand?: boolean }) {
  const bars = [
    ["Suitable judgments", progress.suitable],
    ["Not suitable judgments", progress.not_suitable],
  ] as const;
  return (
    <dl className="space-y-2.5 text-sm">
      {bars.map(([label, value]) => (
        <div key={label}>
          <div className="flex justify-between gap-3">
            <dt>{label}</dt>
            <dd className="tabular-nums">
              {count(value)} of {progress.required}
            </dd>
          </div>
          <Bar
            share={value / progress.required}
            className={onBrand ? "bg-(--ai-on-hero)" : "bg-(--ai-yes)"}
            track={onBrand ? "bg-(--ai-on-hero)/20" : undefined}
          />
        </div>
      ))}
    </dl>
  );
}

function Bar({
  share,
  className,
  track,
}: {
  share: number;
  className: string;
  track?: string | undefined;
}) {
  return (
    <div
      className={cx("mt-1 h-2 overflow-hidden rounded-full", track ?? "bg-muted")}
      aria-hidden="true"
    >
      <div
        className={cx("h-full rounded-full", className)}
        style={{ width: `${100 * Math.min(1, Math.max(0, share))}%` }}
      />
    </div>
  );
}

/** The details: tabs on a computer or tablet, one after another on a phone. */
function Views({ model }: { model: Model }) {
  const phone = usePhone();
  const short = useShortTablet();
  const id = useId();
  const [chosen, setChosen] = useState("");
  const views: { key: string; label: string; body: ReactNode }[] = [];
  if (short) views.push({ key: "result", label: "Result", body: <MainResult model={model} /> });
  if (model.curve && model.points.length)
    views.push({ key: "picks", label: "How it picks", body: <Picks model={model} /> });
  if (model.metrics)
    views.push({
      key: "accuracy",
      label: "Accuracy",
      body: <Accuracy model={model} m={model.metrics} />,
    });
  if (model.looks_at.length || model.suggestions.companies.length)
    views.push({ key: "suggestions", label: "Suggestions", body: <Suggestions model={model} /> });
  if (model.rotation?.by_station?.length)
    views.push({
      key: "stations",
      label: "Stations",
      body: <Stations rotation={model.rotation} />,
    });
  views.push({ key: "training", label: "Training", body: <Training model={model} /> });

  if (phone) {
    return views.map((view) => (
      <Card key={view.key}>
        <h2 className="mb-3 text-base font-semibold text-foreground">{view.label}</h2>
        {view.body}
      </Card>
    ));
  }
  const at = Math.max(
    0,
    views.findIndex((view) => view.key === chosen),
  );
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const to = {
      ArrowRight: (at + 1) % views.length,
      ArrowLeft: (at + views.length - 1) % views.length,
      Home: 0,
      End: views.length - 1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    setChosen(views[to]!.key);
    event.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")[to]?.focus();
  };
  return (
    <Card className="flex min-h-0 flex-1 flex-col">
      {views.length > 1 && (
        <div
          role="tablist"
          aria-label="About the model"
          onKeyDown={move}
          className="flex w-fit shrink-0 gap-1 rounded-lg bg-muted p-1"
        >
          {views.map((view, i) => (
            <button
              key={view.key}
              type="button"
              role="tab"
              id={`${id}-${view.key}`}
              aria-selected={i === at}
              aria-controls={`${id}-panel`}
              tabIndex={i === at ? 0 : -1}
              onClick={() => setChosen(view.key)}
              className={cx(
                "rounded-md px-3.5 py-1.5 whitespace-nowrap text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                i === at
                  ? "bg-card text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {view.label}
            </button>
          ))}
        </div>
      )}
      <div
        role={views.length > 1 ? "tabpanel" : undefined}
        id={`${id}-panel`}
        aria-labelledby={views.length > 1 ? `${id}-${views[at]!.key}` : undefined}
        className="mt-4 flex first:mt-0 min-h-0 flex-1 flex-col"
      >
        {views[at]!.body}
      </div>
    </Card>
  );
}

function Title({ children }: { children: ReactNode }) {
  return <h3 className="text-sm font-semibold text-foreground">{children}</h3>;
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-xs leading-relaxed text-muted-foreground">{children}</p>;
}

function Picks({ model }: { model: Model }) {
  const words = WORDS[model.label_source];
  const legend = [
    ["h-0.5 w-4 rounded bg-(--ai-line)", "Chance to be picked"],
    ["size-2.5 rounded-full bg-(--ai-yes)", `${words.yes} (${count(model.suitable)})`],
    ["size-2.5 rounded-full bg-muted-foreground/50", `${words.no} (${count(model.not_suitable)})`],
  ] as const;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <p className="text-sm text-foreground">
          The better the fit, the higher the chance. At 50% or more, the AI picks the company.
        </p>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {legend.map(([mark, label]) => (
            <li key={label} className="flex items-center gap-1.5">
              <span className={mark} aria-hidden="true" />
              {label}
            </li>
          ))}
        </ul>
      </div>
      <MatchingCurve curve={model.curve!} points={model.points} />
      <Note>
        The line is for a company with average skills and distance. The hills show the scores most
        companies get.
        {model.rotation && " This is a guide only: the weekly rotation still places the students."}
      </Note>
    </div>
  );
}

type Measure = "precision" | "recall" | "f1" | "top3";
/** Which of the four counts each measure is made of. */
const PARTS: Record<Measure, (keyof Outcomes)[]> = {
  precision: ["right", "wrong"],
  recall: ["right", "missed"],
  f1: ["right", "wrong", "missed"],
  top3: [],
};

function Accuracy({ model, m }: { model: Model; m: Metrics }) {
  const words = WORDS[model.label_source];
  const [chosen, setChosen] = useState<Measure | null>(null);
  const alone = model.similarity_only;
  const o = m.outcomes;
  const cells: [keyof Outcomes, string, LucideIcon, boolean][] = [
    ["right", words.right, CircleCheck, true],
    ["wrong", words.wrong, CircleX, false],
    ["missed", words.missed, SearchX, false],
    ["left_out", words.leftOut, ListChecks, true],
  ];
  const measures: [Measure, string, string][] = [
    ["precision", words.precision, "Precision"],
    ["recall", words.recall, "Recall"],
    ["f1", "Both together", "F1-score"],
  ];
  if (m.top3 !== undefined && alone?.top3 !== undefined)
    measures.unshift(["top3", words.top3, "In the first 3"]);
  // Most companies are not the right one, so always answering "no" already scores high on accuracy.
  const alwaysNo = o ? (o.wrong + o.left_out) / (m.checked || 1) : 0;
  const lit = chosen ? PARTS[chosen] : [];

  return (
    <div className="grid min-h-0 flex-1 content-start gap-x-8 gap-y-6 md:grid-cols-2">
      {o && (
        <div className="flex flex-col gap-3">
          <Title>{count(m.checked ?? 0)} student and company pairs checked</Title>
          <dl className="grid grid-cols-2 gap-2">
            {cells.map(([key, label, Icon, good]) => (
              <div
                key={key}
                className={cx(
                  "flex flex-col-reverse justify-end rounded-lg p-3 transition-opacity motion-reduce:transition-none",
                  good ? "bg-(--ai-good-soft)" : "bg-(--ai-bad-soft)",
                  lit.length > 0 && !lit.includes(key) && "opacity-35",
                )}
              >
                <dt className="mt-0.5 text-xs leading-snug text-foreground">{label}</dt>
                <dd className="flex items-center justify-between text-2xl font-semibold text-foreground tabular-nums">
                  {count(o[key])}
                  <Icon
                    className={cx("size-4.5", good ? "text-(--ai-yes)" : "text-(--ai-bad)")}
                    aria-hidden="true"
                  />
                </dd>
              </div>
            ))}
          </dl>
          <Note>
            {percent(m.accuracy ?? 0)} of all answers are right (accuracy).
            {alwaysNo >= (m.accuracy ?? 0) &&
              ` Saying no to every company would already score ${percent(alwaysNo)}, so the bars tell more.`}
            {model.label_source === "final_list" &&
              " Each student has only one real company, so other good picks count as wrong."}
            {model.label_source === "judgments" &&
              !!model.judgments?.kept &&
              ` ${count(model.judgments.kept)} of ${count(model.judgments.suitable + model.judgments.not_suitable)} judgments kept the system's suggestion, so part of the score repeats it.`}
          </Note>
        </div>
      )}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <Title>{alone ? "The AI against similarity alone" : "The AI's scores"}</Title>
          {alone && (
            <ul className="flex gap-4 text-xs text-muted-foreground">
              <li className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-full bg-(--ai-line)" aria-hidden="true" />
                AI
              </li>
              <li className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-full bg-muted-foreground/50" aria-hidden="true" />
                Similarity alone
              </li>
            </ul>
          )}
        </div>
        <ul className="-mx-2 space-y-0.5">
          {measures.map(([key, label, name]) => (
            <li key={key}>
              <button
                type="button"
                aria-pressed={chosen === key}
                onClick={() => setChosen(chosen === key ? null : key)}
                onPointerEnter={(event) => event.pointerType === "mouse" && setChosen(key)}
                onPointerLeave={(event) => event.pointerType === "mouse" && setChosen(null)}
                className="block w-full rounded-lg px-2 py-1 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-muted"
              >
                <span className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="text-foreground">{label}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{name}</span>
                </span>
                <Score value={m[key] ?? 0} className="bg-(--ai-line)" who="AI" strong />
                {alone && (
                  <Score
                    value={alone[key] ?? 0}
                    className="bg-muted-foreground/50"
                    who="Similarity alone"
                  />
                )}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function Score({
  value,
  className,
  who,
  strong,
}: {
  value: number;
  className: string;
  who: string;
  strong?: boolean;
}) {
  return (
    <span className="mt-1 flex items-center gap-3">
      <span className="sr-only">{who}: </span>
      <span className="h-2 flex-1" aria-hidden="true">
        <span
          className={cx("block h-full rounded-r-sm", className)}
          style={{ width: `${100 * value}%` }}
        />
      </span>
      <span
        className={cx(
          "w-10 text-right text-xs tabular-nums",
          strong ? "font-semibold text-foreground" : "text-muted-foreground",
        )}
      >
        {percent(value)}
      </span>
    </span>
  );
}

function Suggestions({ model }: { model: Model }) {
  const total = model.looks_at.reduce((sum, input) => sum + Math.abs(input.influence), 0);
  const s = model.suggestions;
  return (
    <div className="grid min-h-0 flex-1 content-start gap-x-8 gap-y-6 md:grid-cols-2">
      {total > 0 && (
        <div className="flex flex-col gap-3">
          <Title>What the AI looks at</Title>
          <ul className="space-y-3">
            {model.looks_at.map((input) => {
              const share = Math.abs(input.influence) / total;
              const note =
                input.known === 0
                  ? "Not recorded yet, so it does not count."
                  : input.feature === "distance_km" && input.influence < 0
                    ? "Farther companies get a lower chance."
                    : "";
              const part =
                input.known > 0 && input.known < input.of
                  ? ` Known for ${count(input.known)} of ${count(input.of)} pairs.`
                  : "";
              return (
                <li key={input.feature} className="text-sm">
                  <div className="flex items-baseline justify-between gap-4">
                    <span className="text-foreground">
                      {FEATURES[input.feature] ?? input.feature}
                    </span>
                    <span className="font-semibold text-foreground tabular-nums">
                      {percent(share)}
                    </span>
                  </div>
                  <Bar share={share} className="bg-(--ai-line)" />
                  {(note || part) && (
                    <p className="mt-1 text-xs text-muted-foreground">{(note + part).trim()}</p>
                  )}
                </li>
              );
            })}
          </ul>
          <Note>How much each one separates one company from another.</Note>
        </div>
      )}
      {s.companies.length > 0 && (
        <div className="flex flex-col gap-3">
          <Title>Companies most often in the first 3</Title>
          <CompanyBars rows={s.companies} of={s.students} />
          <Note>
            {s.by_ai === 0
              ? `These ${count(s.students)} student lists are ordered by similarity${s.made_at ? `, last made ${day(s.made_at)}` : ""}.${model.active ? " The AI orders each list when it is made again." : ""}`
              : s.by_ai < s.students
                ? `The AI ordered ${count(s.by_ai)} of ${count(s.students)} student lists; the others are ordered by similarity.`
                : `The AI ordered all ${count(s.students)} student lists.`}
          </Note>
        </div>
      )}
    </div>
  );
}

function CompanyBars({ rows, of }: { rows: { name: string; students: number }[]; of: number }) {
  return (
    <ul className="space-y-2">
      {rows.map((row) => (
        <li key={row.name} className="text-sm">
          <div className="flex items-baseline justify-between gap-4">
            <span className="text-foreground md:truncate" title={row.name}>
              {row.name}
            </span>
            <span className="shrink-0 font-semibold text-foreground tabular-nums">
              {count(row.students)}
              <span className="font-normal text-muted-foreground"> of {count(of)}</span>
            </span>
          </div>
          <Bar share={row.students / Math.max(of, 1)} className="bg-(--ai-line)" />
        </li>
      ))}
    </ul>
  );
}

function Stations({ rotation }: { rotation: NonNullable<Model["rotation"]> }) {
  const each =
    rotation.least === rotation.most
      ? String(rotation.most)
      : `${rotation.least} to ${rotation.most}`;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-foreground">
        The weekly rotation places {count(rotation.students)} students in {rotation.stations}{" "}
        stations, {each} stations each. The AI does not change it.
      </p>
      <div className="md:[&>ul]:grid md:[&>ul]:grid-cols-2 md:[&>ul]:gap-x-8 md:[&>ul]:gap-y-3 md:[&>ul]:space-y-0">
        <CompanyBars rows={rotation.by_station ?? []} of={rotation.students} />
      </div>
    </div>
  );
}

function Training({ model }: { model: Model }) {
  const words = WORDS[model.label_source];
  const phone = usePhone();
  const runs = phone ? model.history : model.history.slice(0, 4);
  const facts = [
    ["Method", "Logistic Regression"],
    ["Learns from", model.label_source === "final_list" ? "Final placement list" : "Judgments"],
    [words.yes, count(model.suitable)],
    [words.no, count(model.not_suitable)],
  ];
  return (
    <div className="grid min-h-0 flex-1 content-start gap-x-8 gap-y-6 md:grid-cols-2">
      <div className="flex flex-col gap-3">
        <Title>What it learns from</Title>
        <dl className="divide-y divide-border text-sm">
          {facts.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-4 py-1.5 first:pt-0">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-right font-medium text-foreground tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        {model.active && model.label_source === "final_list" && model.judgments && (
          <div className="flex flex-col gap-2 text-foreground">
            <Title>Next: learn from judgments</Title>
            <TeachingBars progress={model.judgments} />
            <Note>All ranked programs together. Judge students in Recommendations.</Note>
          </div>
        )}
      </div>
      <div className="flex flex-col gap-3">
        <Title>Past trainings</Title>
        {runs.length ? (
          <ol className="divide-y divide-border text-sm">
            {runs.map((run) => (
              <li key={run.at} className="py-2 first:pt-0">
                <div className="flex items-baseline justify-between gap-4">
                  <span className="font-medium text-foreground">{day(run.at)}</span>
                  <span className="text-xs text-muted-foreground">
                    {RUN_RESULT[run.result] ?? run.result}
                  </span>
                </div>
                {run.metrics && (
                  <div className="mt-1 flex items-center gap-3 text-xs text-muted-foreground">
                    <span className="w-14">F1-score</span>
                    <span className="flex-1 [&>div]:mt-0">
                      <Bar share={run.metrics.f1} className="bg-(--ai-line)" />
                    </span>
                    <span className="w-10 text-right font-semibold text-foreground tabular-nums">
                      {percent(run.metrics.f1)}
                    </span>
                  </div>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-muted-foreground">No training yet.</p>
        )}
        {runs.some((run) => run.metrics) && (
          <Note>
            Each score is tested on students the AI did not learn from, with the data it had then.
          </Note>
        )}
      </div>
    </div>
  );
}
