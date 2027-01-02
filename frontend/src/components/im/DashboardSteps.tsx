import { useState, type ReactNode } from "react";
import { CircleCheck, type LucideIcon } from "lucide-react";
import { cx } from "./ui";
import { AppLink, Skeleton } from "./ds";
import { num } from "./dashboardUtils";
import { useSemesterSpot } from "./look";

/* The parts every dashboard is built from: greeting, steps, "What to do next" cards, panels and shortcuts. */

export type Step = {
  label: string;
  note: string;
  to: string;
  icon: LucideIcon;
  /** idle: nothing has happened yet, or it could not be loaded. */
  state: "done" | "wait" | "idle";
};
export type NextTask = {
  id: string;
  /** Without a number the title stands alone. */
  count?: number;
  /** Read after the number: "11", "agreements have no file". */
  title: string;
  about: string;
  action: string;
  to: string;
  icon: LucideIcon;
  tone: "warn" | "problem" | "info" | "success";
};

/** Tasks shown before "Show all". */
const FIRST_TASKS = 3;
const TILE: Record<NextTask["tone"], string> = {
  warn: "bg-warn-soft text-warn",
  problem: "bg-[var(--problem-soft)] text-[var(--problem)]",
  info: "bg-info-soft text-info",
  success: "bg-success-soft text-success",
};
const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six"];

export function DashboardHeader({ name, about }: { name: string; about: string }) {
  const semester = useSemesterSpot();
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight max-sm:text-2xl">
          {name}
        </h1>
        <p className="mt-1 text-[0.9375rem] text-muted-foreground">{about}</p>
      </div>
      {semester}
    </header>
  );
}

/** What is true now in one line, and the steps that lead there. */
export function StepsCard({
  title,
  about,
  good = false,
  steps,
  settled,
}: {
  title: string;
  about: string;
  /** The count of steps is green instead of yellow. */
  good?: boolean;
  steps: Step[];
  settled: boolean;
}) {
  const done = steps.filter((step) => step.state === "done").length;
  const left = steps.length - done;
  return (
    <section
      aria-labelledby="dashboard-steps"
      className="overflow-hidden rounded-2xl border border-border bg-card"
    >
      <div className="flex min-h-24 flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-border px-7 py-5 max-sm:px-5">
        {settled ? (
          <>
            <div className="min-w-0">
              <h2 id="dashboard-steps" className="text-xl font-semibold">
                {title}
              </h2>
              <p className="mt-0.5 text-[0.9375rem] text-muted-foreground">
                {about}
                {left > 0 &&
                  ` ${WORDS[left] ?? left} ${left === 1 ? "step is" : "steps are"} left.`}
              </p>
            </div>
            <span
              className={cx(
                "rounded-full px-3 py-1.5 text-sm font-semibold",
                good || !left ? "bg-success-soft text-success" : "bg-warn-soft text-warn",
              )}
            >
              {done} of {steps.length} steps done
            </span>
          </>
        ) : (
          <>
            <h2 id="dashboard-steps" className="sr-only">
              Loading
            </h2>
            <Skeleton className="h-12 w-72 max-w-full" />
          </>
        )}
      </div>
      {settled ? (
        <ol className="flex px-4 py-5 max-md:flex-col max-md:px-3 max-md:py-3">
          {steps.map((step, index) => (
            <StepItem key={step.label} step={step} last={index === steps.length - 1} />
          ))}
        </ol>
      ) : (
        <div className="p-6" aria-hidden="true">
          <Skeleton className="h-24 w-full" />
        </div>
      )}
    </section>
  );
}

/** One step: side by side on a computer, one below the other on a phone. */
function StepItem({ step, last }: { step: Step; last: boolean }) {
  const Icon = step.state === "done" ? CircleCheck : step.icon;
  return (
    <li className="relative min-w-0 flex-1">
      {!last && (
        <span
          aria-hidden="true"
          className={cx(
            "absolute rounded-full max-md:top-[3.75rem] max-md:-bottom-1.5 max-md:left-[1.875rem] max-md:w-[3px] md:top-7 md:right-[calc(-50%+28px)] md:left-[calc(50%+28px)] md:h-[3px]",
            step.state === "done" ? "bg-[var(--line-done)]" : "bg-foreground/10",
          )}
        />
      )}
      <AppLink
        to={step.to}
        className="flex h-full rounded-xl px-1.5 py-1.5 transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand max-md:items-center max-md:gap-4 max-md:px-2.5 max-md:py-2.5 md:flex-col md:items-center md:text-center"
      >
        <span
          className={cx(
            "grid size-11 shrink-0 place-items-center rounded-full",
            step.state === "done"
              ? "bg-success-soft text-success"
              : step.state === "wait"
                ? "bg-warn-soft text-warn"
                : "bg-muted text-muted-foreground",
          )}
        >
          <Icon size={22} strokeWidth={1.8} aria-hidden="true" />
        </span>
        <span className="min-w-0 md:mt-3">
          <span className="block text-[0.9375rem] font-semibold">{step.label}</span>
          <span
            className={cx(
              "block text-sm",
              step.state === "wait" ? "font-medium text-warn" : "text-muted-foreground",
            )}
          >
            {step.note}
          </span>
        </span>
      </AppLink>
    </li>
  );
}

export function NextTasks({ tasks, settled }: { tasks: NextTask[]; settled: boolean }) {
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? tasks : tasks.slice(0, FIRST_TASKS);
  return (
    <section aria-labelledby="dashboard-next">
      <div className="mb-3 flex min-h-7 items-center justify-between gap-4">
        <h2 id="dashboard-next" className="text-lg font-semibold">
          What to do next
        </h2>
        {settled && tasks.length > FIRST_TASKS && (
          <button
            type="button"
            aria-expanded={showAll}
            onClick={() => setShowAll((v) => !v)}
            className="rounded-md px-2 py-1 text-[0.9375rem] font-semibold text-brand hover:underline"
          >
            {showAll ? "Show less" : `Show all ${tasks.length}`}
          </button>
        )}
      </div>
      {!settled ? (
        <div className="grid gap-[18px] md:grid-cols-2 lg:grid-cols-3" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-56 w-full rounded-2xl" />
          ))}
        </div>
      ) : tasks.length ? (
        <ul className="grid gap-[18px] md:grid-cols-2 lg:grid-cols-3">
          {shown.map((task, index) => (
            <TaskCard key={task.id} task={task} main={index === 0} />
          ))}
        </ul>
      ) : (
        <p className="flex items-center gap-3 rounded-2xl border border-border bg-card px-6 py-5 text-[0.9375rem]">
          <CircleCheck size={21} aria-hidden="true" className="shrink-0 text-success" />
          Nothing to do right now.
        </p>
      )}
    </section>
  );
}

function TaskCard({ task, main }: { task: NextTask; main: boolean }) {
  const counted = task.count !== undefined;
  return (
    <li className="flex flex-col rounded-2xl border border-border bg-card p-6 max-sm:p-5">
      <div className="flex items-start justify-between gap-4">
        {counted ? (
          <span className="text-[2.6rem] leading-[1.1] font-semibold tracking-tight tabular-nums">
            {num(task.count!)}
          </span>
        ) : (
          <h3 className="text-lg leading-snug font-semibold">{task.title}</h3>
        )}
        <span
          className={cx(
            "grid size-[2.875rem] shrink-0 place-items-center rounded-xl",
            TILE[task.tone],
          )}
        >
          <task.icon size={22} strokeWidth={1.8} aria-hidden="true" />
        </span>
      </div>
      {counted && <h3 className="mt-2.5 text-base font-medium">{task.title}</h3>}
      <p className={cx("mb-5 text-[0.9375rem] text-muted-foreground", counted ? "mt-0.5" : "mt-2")}>
        {task.about}
      </p>
      <AppLink
        to={task.to}
        className={cx(
          "mt-auto flex h-11 items-center justify-center rounded-lg px-4 text-[0.9375rem] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
          main
            ? "bg-[var(--brand-solid)] text-white hover:opacity-90"
            : "border border-input bg-card hover:bg-muted",
        )}
      >
        {task.action}
        <span className="sr-only">
          : {counted ? `${num(task.count!)} ` : ""}
          {task.title}
        </span>
      </AppLink>
    </li>
  );
}

/** A titled card with a link to the page that has everything. */
export function InfoCard({
  title,
  link,
  children,
}: {
  title: string;
  link?: { to: string; label: string };
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card"
    >
      <div className="flex min-h-14 items-center justify-between gap-4 border-b border-border px-6 py-3 max-sm:px-5">
        <h2 className="text-lg font-semibold">{title}</h2>
        {link && (
          <AppLink
            to={link.to}
            className="shrink-0 rounded-md px-1 text-[0.9375rem] font-semibold text-brand hover:underline"
          >
            {link.label}
          </AppLink>
        )}
      </div>
      {children}
    </section>
  );
}

/** How far something is: green when it is finished, yellow until then. */
export function ProgressBar({ done, of }: { done: number; of: number }) {
  return (
    <span aria-hidden="true" className="block h-2 overflow-hidden rounded-full bg-foreground/10">
      <span
        className={cx(
          "block h-full rounded-full",
          of > 0 && done >= of ? "bg-[var(--bar-done)]" : "bg-[var(--bar-part)]",
        )}
        style={{ width: `${of > 0 ? Math.min(100, (done / of) * 100) : 0}%` }}
      />
    </span>
  );
}

export function Shortcuts({ items }: { items: { label: string; to: string; icon: LucideIcon }[] }) {
  return (
    <nav aria-labelledby="dashboard-shortcuts">
      <h2 id="dashboard-shortcuts" className="mb-3 text-lg font-semibold">
        Shortcuts
      </h2>
      <ul className="grid grid-cols-2 gap-[18px] max-sm:gap-3 lg:grid-cols-4">
        {items.map((item) => (
          <li key={item.label}>
            <AppLink
              to={item.to}
              className="flex h-14 items-center gap-3 rounded-xl border border-border bg-card px-5 text-[0.9375rem] font-medium text-brand transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand max-sm:px-3.5 max-sm:text-sm"
            >
              <item.icon size={20} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />
              {item.label}
            </AppLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
