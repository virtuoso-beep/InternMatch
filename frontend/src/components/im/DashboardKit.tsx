import { type ReactNode, useId, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { CheckCircle2, ChevronRight, type LucideIcon } from "lucide-react";
import { cx } from "./ui";
import { AppLink, Skeleton } from "./ds";
import { num } from "./dashboardUtils";

/*
 * The building blocks every dashboard uses, so all five look and behave the same:
 * a key-number strip, white panels, a work queue, donut / area / bar charts and simple bar lists.
 * Colours come from the design tokens, so light and dark mode both work.
 */

/* ---------------------------------------------------------------- panels */

export function Panel({
  title,
  description,
  action,
  children,
  className,
  padded = false,
}: {
  title: string;
  description?: string | undefined;
  action?: ReactNode;
  children: ReactNode;
  className?: string | undefined;
  padded?: boolean;
}) {
  return (
    <section
      className={cx("flex flex-col rounded-xl border border-border bg-card shadow-xs", className)}
    >
      <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-3.5">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">{title}</h2>
          {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
        </div>
        {action}
      </div>
      <div className={cx("min-w-0 flex-1", padded && "p-5")}>{children}</div>
    </section>
  );
}

export function PanelLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <AppLink
      to={to}
      className="inline-flex shrink-0 items-center gap-0.5 text-xs font-semibold text-brand hover:underline"
    >
      {children}
      <ChevronRight size={14} aria-hidden="true" />
    </AppLink>
  );
}

export function PanelMessage({ children }: { children: ReactNode }) {
  return <p className="px-5 py-8 text-center text-sm text-muted-foreground">{children}</p>;
}

export function PanelSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3 p-5" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className={cx("h-8", i === rows - 1 ? "w-2/3" : "w-full")} />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------ key numbers */

export type Kpi = {
  label: string;
  value: number | string | null | undefined;
  icon: LucideIcon;
  hint?: string;
  to?: string;
  /** A small coloured note under the value, e.g. "+3 this week" (only from real data). */
  accent?: { text: string; tone: "success" | "warn" | "danger" | "info" };
};

const accentText = {
  success: "text-success",
  warn: "text-warn",
  danger: "text-brand",
  info: "text-info",
};

/** One strip of key numbers; each opens its list when `to` is set. */
export function KpiStrip({ items, loading }: { items: Kpi[]; loading: boolean }) {
  const columns =
    items.length >= 6 ? "lg:grid-cols-6" : items.length === 5 ? "lg:grid-cols-5" : "lg:grid-cols-4";
  return (
    <section
      aria-label="Key numbers"
      className={cx(
        "relative grid grid-cols-2 overflow-hidden rounded-xl border border-border bg-gradient-to-b from-card to-muted/20 shadow-sm sm:grid-cols-3",
        "before:absolute before:inset-x-0 before:top-0 before:h-0.5 before:bg-gradient-to-r before:from-brand before:via-info before:to-success",
        columns,
      )}
    >
      {items.map((kpi, index) => {
        const body = (
          <>
            <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <span className="flex size-7 items-center justify-center rounded-lg bg-brand-soft text-brand ring-1 ring-brand/10">
                <kpi.icon size={14} aria-hidden="true" />
              </span>
              <span className="truncate">{kpi.label}</span>
            </span>
            {loading && (kpi.value === null || kpi.value === undefined) ? (
              <Skeleton className="mt-2.5 h-7 w-16" />
            ) : (
              <span className="mt-2 block truncate text-[1.7rem] leading-tight font-bold tracking-tight text-foreground tabular-nums">
                {kpi.value === null || kpi.value === undefined
                  ? "—"
                  : typeof kpi.value === "number"
                    ? num(kpi.value)
                    : kpi.value}
              </span>
            )}
            {kpi.accent ? (
              <span className={cx("mt-0.5 block text-xs font-medium", accentText[kpi.accent.tone])}>
                {kpi.accent.text}
              </span>
            ) : (
              kpi.hint && (
                <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                  {kpi.hint}
                </span>
              )
            )}
          </>
        );
        const frame = cx(
          "block border-border px-5 py-4",
          "border-b lg:border-b-0",
          index > 0 && "lg:border-l",
        );
        return kpi.to ? (
          <AppLink
            key={kpi.label}
            to={kpi.to}
            className={cx(
              frame,
              "transition-all duration-200 hover:-translate-y-0.5 hover:bg-card hover:shadow-md",
            )}
          >
            {body}
          </AppLink>
        ) : (
          <div key={kpi.label} className={frame}>
            {body}
          </div>
        );
      })}
    </section>
  );
}

/* -------------------------------------------------------------- work queue */

const toneTile = {
  danger: "bg-brand-soft text-brand",
  warn: "bg-warn-soft text-warn",
  info: "bg-info-soft text-info",
  success: "bg-success-soft text-success",
  muted: "bg-muted text-muted-foreground",
} as const;
export type TileTone = keyof typeof toneTile;

export type Task = {
  id: string;
  /** Shown in the coloured tile; leave out for a yes/no item (the icon shows instead). */
  count?: number;
  tone: TileTone;
  icon: LucideIcon;
  title: string;
  detail?: string;
  to: string;
  action: string;
};

export function TaskQueue({
  tasks,
  ready,
  title = "Needs your attention",
  className,
}: {
  tasks: Task[];
  ready: boolean;
  title?: string;
  className?: string;
}) {
  return (
    <Panel
      className={className}
      title={title}
      description={
        !ready
          ? "Loading"
          : tasks.length
            ? `${tasks.length} ${tasks.length === 1 ? "item" : "items"} to handle`
            : "You are all caught up"
      }
    >
      {!ready ? (
        <PanelSkeleton />
      ) : tasks.length === 0 ? (
        <div className="flex h-full flex-col items-center justify-center gap-2 px-5 py-10 text-center">
          <span className="rounded-full bg-success-soft p-2.5 text-success">
            <CheckCircle2 size={22} aria-hidden="true" />
          </span>
          <p className="text-sm font-medium">Nothing needs your attention right now.</p>
          <p className="text-xs text-muted-foreground">New work shows up here as it arrives.</p>
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {tasks.map((task) => (
            <li key={task.id}>
              <AppLink
                to={task.to}
                className="group flex items-center gap-4 px-5 py-3 transition-colors hover:bg-muted/50"
              >
                <span
                  className={cx(
                    "flex size-10 shrink-0 items-center justify-center rounded-lg text-sm font-semibold tabular-nums",
                    toneTile[task.tone],
                  )}
                >
                  {task.count === undefined ? (
                    <task.icon size={17} aria-hidden="true" />
                  ) : task.count > 999 ? (
                    "999+"
                  ) : (
                    task.count
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-foreground">
                    {task.title}
                  </span>
                  {task.detail && (
                    <span className="block truncate text-xs text-muted-foreground">
                      {task.detail}
                    </span>
                  )}
                </span>
                <span className="hidden shrink-0 items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-xs font-semibold text-foreground transition-colors group-hover:border-brand group-hover:text-brand sm:inline-flex">
                  {task.action}
                  <ChevronRight size={13} aria-hidden="true" />
                </span>
              </AppLink>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------ charts */

function ChartTip({
  active,
  payload,
  label,
  unit,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ name?: string | number; value?: unknown; color?: string }>;
  label?: string | number;
  unit: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md">
      {label !== undefined && label !== "" && <p className="mb-1 font-semibold">{label}</p>}
      {payload.map((entry, i) => (
        <p key={i} className="flex items-center gap-2">
          <span className="size-2 rounded-full" style={{ background: entry.color }} />
          <span className="text-muted-foreground">{entry.name}</span>
          <span className="ml-auto pl-3 font-semibold tabular-nums">
            {typeof entry.value === "number" ? num(entry.value) : String(entry.value ?? "")}
            {unit ? ` ${unit}` : ""}
          </span>
        </p>
      ))}
    </div>
  );
}

const tick = { fill: "var(--muted-foreground)", fontSize: 11 };

export type Slice = { label: string; value: number; color: string };

/** Donut with the total in the middle and a legend (count and share) beside or under it. */
export function Donut({
  slices,
  totalLabel,
  unit,
  size = 168,
}: {
  slices: Slice[];
  totalLabel: string;
  unit: string;
  size?: number;
}) {
  const total = slices.reduce((sum, s) => sum + s.value, 0);
  const shown = slices.filter((s) => s.value > 0);
  // Pointing at a slice or its legend row highlights it; the others fade.
  const [focus, setFocus] = useState<string | null>(null);
  return (
    <div className="@container">
      <figure className="flex flex-col items-center gap-5 p-5 @md:flex-row">
        <div className="relative shrink-0" style={{ width: size, height: size }}>
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={total ? shown : [{ label: "None", value: 1, color: "var(--muted)" }]}
                dataKey="value"
                nameKey="label"
                innerRadius="70%"
                outerRadius="100%"
                paddingAngle={shown.length > 1 ? 2 : 0}
                cornerRadius={5}
                stroke="none"
                animationDuration={800}
                animationEasing="ease-out"
                onMouseLeave={() => setFocus(null)}
              >
                {(total ? shown : [{ label: "", color: "var(--muted)" }]).map((s, i) => (
                  <Cell
                    key={i}
                    fill={s.color}
                    fillOpacity={focus && focus !== s.label ? 0.3 : 1}
                    onMouseEnter={() => setFocus(s.label || null)}
                    style={{ transition: "fill-opacity 200ms" }}
                  />
                ))}
              </Pie>
              {total > 0 && <Tooltip content={<ChartTip unit={unit} />} />}
            </PieChart>
          </ResponsiveContainer>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-2xl font-semibold tracking-tight tabular-nums">{num(total)}</span>
            <span className="text-xs text-muted-foreground">{totalLabel}</span>
          </div>
        </div>
        <figcaption className="w-full min-w-0 flex-1 space-y-2">
          {slices.map((s) => {
            const share = total ? Math.round((s.value / total) * 100) : 0;
            return (
              <div
                key={s.label}
                onMouseEnter={() => setFocus(s.label)}
                onMouseLeave={() => setFocus(null)}
                className={cx(
                  "rounded-lg px-2 py-1 text-sm transition-opacity",
                  focus && focus !== s.label && "opacity-40",
                )}
              >
                <div className="flex items-center gap-2.5">
                  <span
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ background: s.color }}
                  />
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">{s.label}</span>
                  <span className="font-semibold tabular-nums">{num(s.value)}</span>
                  <span className="w-9 text-right text-xs text-muted-foreground tabular-nums">
                    {total ? `${share}%` : ""}
                  </span>
                </div>
                <div className="mt-1 ml-5 h-1 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full transition-[width] duration-700 ease-out"
                    style={{ width: `${share}%`, background: s.color }}
                  />
                </div>
              </div>
            );
          })}
        </figcaption>
      </figure>
    </div>
  );
}

/** Smooth area chart for change over time (weekly figures). */
export function TrendChart({
  data,
  xKey,
  series,
  unit,
  height = 220,
}: {
  data: Record<string, string | number>[];
  xKey: string;
  series: { key: string; label: string; color: string }[];
  unit: string;
  height?: number;
}) {
  const id = useId().replace(/:/g, "");
  return (
    <div className="px-2 pt-4 pb-2" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 4, right: 16, left: 0, bottom: 0 }}>
          <defs>
            {series.map((s) => (
              <linearGradient key={s.key} id={`${id}-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={s.color} stopOpacity={0.28} />
                <stop offset="100%" stopColor={s.color} stopOpacity={0.02} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
          <XAxis
            dataKey={xKey}
            tick={tick}
            tickLine={false}
            axisLine={false}
            interval="preserveStartEnd"
            minTickGap={18}
          />
          <YAxis tick={tick} tickLine={false} axisLine={false} width={40} allowDecimals={false} />
          <Tooltip
            content={<ChartTip unit={unit} />}
            cursor={{ stroke: "var(--border)", strokeWidth: 1 }}
          />
          {series.map((s) => (
            <Area
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.label}
              stroke={s.color}
              strokeWidth={2}
              fill={`url(#${id}-${s.key})`}
              activeDot={{ r: 4, strokeWidth: 0 }}
              animationDuration={600}
            />
          ))}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Vertical bars with rounded tops, for a handful of categories. */
export function Columns({
  data,
  xKey,
  series,
  unit,
  height = 220,
  max,
}: {
  data: Record<string, string | number | null>[];
  xKey: string;
  series: { key: string; label: string; color: string }[];
  unit: string;
  height?: number;
  max?: number;
}) {
  const id = useId().replace(/:/g, "");
  return (
    <div className="px-2 pt-4 pb-2" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 4, right: 16, left: 0, bottom: 0 }} barGap={4}>
          <defs>
            {series.map((s) => (
              <linearGradient key={s.key} id={`${id}-${s.key}`} x1="0" y1="1" x2="0" y2="0">
                <stop offset="0%" stopColor={s.color} stopOpacity={0.55} />
                <stop offset="100%" stopColor={s.color} stopOpacity={1} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
          <XAxis dataKey={xKey} tick={tick} tickLine={false} axisLine={false} />
          <YAxis
            tick={tick}
            tickLine={false}
            axisLine={false}
            width={40}
            allowDecimals={false}
            {...(max !== undefined ? { domain: [0, max] } : {})}
          />
          <Tooltip content={<ChartTip unit={unit} />} cursor={{ fill: "var(--muted)" }} />
          {series.map((s) => (
            <Bar
              key={s.key}
              dataKey={s.key}
              name={s.label}
              fill={`url(#${id}-${s.key})`}
              radius={[8, 8, 0, 0]}
              maxBarSize={44}
              animationDuration={800}
              animationEasing="ease-out"
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Small legend row for multi-series charts. */
export function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 px-5 pb-4 text-xs text-muted-foreground">
      {items.map((item) => (
        <span key={item.label} className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-full" style={{ background: item.color }} />
          {item.label}
        </span>
      ))}
    </div>
  );
}

/** Labelled horizontal bars: easy to read for a ranked list. */
export function BarList({
  rows,
  color = "bg-gradient-to-r from-brand/55 to-brand",
}: {
  rows: { label: string; value: number; hint?: string }[];
  color?: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-3 p-5">
      {rows.map((row) => (
        <li key={row.label}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate">{row.label}</span>
            <span className="shrink-0 text-xs font-semibold tabular-nums" title={row.hint}>
              {num(row.value)}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className={cx("h-full rounded-full transition-[width] duration-700 ease-out", color)}
              style={{ width: `${Math.max(2, (row.value / max) * 100)}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** A ring showing progress toward a goal, with the value in the middle. */
export function ProgressRing({
  percent,
  label,
  sublabel,
  size = 148,
  color = "var(--success)",
}: {
  percent: number | null;
  label: string;
  sublabel?: string;
  size?: number;
  color?: string;
}) {
  const stroke = 12;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const value = Math.max(0, Math.min(100, percent ?? 0));
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--muted)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - value / 100)}
          style={{ transition: "stroke-dashoffset 700ms ease-out" }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-2xl font-semibold tracking-tight tabular-nums">{label}</span>
        {sublabel && <span className="text-xs text-muted-foreground">{sublabel}</span>}
      </div>
    </div>
  );
}
