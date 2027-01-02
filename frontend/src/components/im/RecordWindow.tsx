import type { KeyboardEvent, ReactNode } from "react";
import { CircleCheck, Clock } from "lucide-react";
import { cx } from "./ui";

/* The parts of a window about one person: Students → View and Monitoring → Open records. */

export function RecordCard({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <section className={cx("rounded-2xl border border-border bg-card p-5 max-sm:p-4", className)}>
      {children}
    </section>
  );
}

const initials = (name: string) => {
  const words = name
    .split(/\s+/)
    .filter((word) => /^\p{L}/u.test(word) && !/^(jr|sr|i+)\.?$/i.test(word));
  return ((words[0]?.[0] ?? "") + (words.length > 1 ? words.at(-1)![0] : "")).toUpperCase() || "?";
};

export function RecordAvatar({ name }: { name: string }) {
  return (
    <span
      aria-hidden="true"
      className="grid size-14 shrink-0 place-items-center rounded-full bg-brand text-lg font-bold text-brand-foreground max-sm:size-11 max-sm:text-base"
    >
      {name && initials(name)}
    </span>
  );
}

export function Mark({ done }: { done: boolean }) {
  const Icon = done ? CircleCheck : Clock;
  return (
    <Icon
      size={19}
      strokeWidth={1.8}
      aria-hidden="true"
      className={cx("shrink-0", done ? "text-success" : "text-warn")}
    />
  );
}

/** One line with a green check or a yellow clock; the lines are parted by a rule. */
export function CheckRow({
  done,
  note,
  children,
}: {
  done: boolean;
  note?: string | undefined;
  children: ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 border-t border-border py-2.5 text-[0.9375rem]">
      <Mark done={done} />
      <span className="min-w-0 flex-1 break-words">{children}</span>
      {note && <span className="shrink-0 text-sm text-muted-foreground">{note}</span>}
    </li>
  );
}

export type RecordTab<T extends string> = {
  id: T;
  label: string;
  /** "5" and "missing": on a phone only the number is seen. */
  badge?: { count: number; word: string } | undefined;
};

/** Tabs at the bottom of the window's header. The panel has id `${id}-panel` (see RecordPanel). */
export function RecordTabs<T extends string>({
  id,
  label,
  tabs,
  value,
  onChange,
}: {
  id: string;
  label: string;
  tabs: RecordTab<T>[];
  value: T;
  onChange: (tab: T) => void;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const index = tabs.findIndex((item) => item.id === value);
    const next = tabs[(index + step + tabs.length) % tabs.length]!.id;
    onChange(next);
    document.getElementById(`${id}-tab-${next}`)?.focus();
  };
  return (
    <div
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className="mt-4 flex gap-7 overflow-x-auto max-sm:gap-5"
    >
      {tabs.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          id={`${id}-tab-${item.id}`}
          aria-selected={value === item.id}
          aria-controls={`${id}-panel`}
          tabIndex={value === item.id ? 0 : -1}
          onClick={() => onChange(item.id)}
          className={cx(
            "flex min-h-11 shrink-0 items-center gap-2 border-b-[3px] pt-0.5 text-[0.9375rem] font-medium outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-brand",
            value === item.id
              ? "border-brand font-semibold text-brand"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {item.label}
          {!!item.badge?.count && (
            <span className="rounded-full bg-warn-soft px-2 py-0.5 text-xs font-semibold text-warn">
              {item.badge.count}
              <span className="max-sm:sr-only"> {item.badge.word}</span>
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

export function RecordPanel({
  id,
  tab,
  className,
  children,
}: {
  id: string;
  tab: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="tabpanel"
      id={`${id}-panel`}
      aria-labelledby={`${id}-tab-${tab}`}
      className={className}
    >
      {children}
    </div>
  );
}
