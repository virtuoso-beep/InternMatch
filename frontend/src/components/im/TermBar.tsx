import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { CurrentTerm, FilterTabs, cx } from "./ui";
import { Select } from "./Select";
import { useIncludeSynthetic } from "./useIncludeSynthetic";
import { useSemesterInBar } from "./look";

type PastTerm = { id: number; label_with_dates: string };

/**
 * Current term / History, in two parts so pages can lay them out the same way everywhere: the semester (or, in
 * History, a small dropdown of past terms) on the LEFT under the page title (TermSlot, passed as PageHeader
 * `aside`), and the two tabs on the RIGHT with the other buttons (TermTabs). Neither moves when you switch.
 */
export function TermTabs({
  value,
  onChange,
}: {
  value: "current" | "history";
  onChange: (value: "current" | "history") => void;
}) {
  // The semester is picked once, on the Dashboard.
  if (useSemesterInBar()) return null;
  return (
    <FilterTabs
      label="Semester"
      options={[
        ["current", "Current term", undefined],
        ["history", "History", undefined],
      ]}
      value={value}
      onChange={(next) => onChange(next as "current" | "history")}
    />
  );
}

export function TermSlot({
  value,
  historyTerm,
  onHistoryTerm,
}: {
  value: "current" | "history";
  historyTerm?: string | undefined;
  onHistoryTerm?: ((value: string) => void) | undefined;
}) {
  if (useSemesterInBar()) return null;
  return (
    <div className="flex min-h-9 w-full items-center whitespace-nowrap sm:w-[25rem]">
      {value === "current" ? (
        <CurrentTerm />
      ) : (
        onHistoryTerm && <PastTermSelect value={historyTerm ?? ""} onChange={onHistoryTerm} />
      )}
    </div>
  );
}

/** Both parts on one line (semester on the left, tabs on the right), for places outside a page header. */
export function TermBar(props: {
  value: "current" | "history";
  onChange: (value: "current" | "history") => void;
  historyTerm?: string | undefined;
  onHistoryTerm?: ((value: string) => void) | undefined;
}) {
  return (
    <div className="flex w-full flex-wrap items-center justify-between gap-2">
      <TermSlot
        value={props.value}
        historyTerm={props.historyTerm}
        onHistoryTerm={props.onHistoryTerm}
      />
      <TermTabs value={props.value} onChange={props.onChange} />
    </div>
  );
}

/** History: one past term at a time, labelled like "AY 2025–2026 · 2nd Semester (Jan – May 2026)". */
export function PastTermSelect({
  value,
  onChange,
  className,
  placeholder = "All past terms",
}: {
  value: string;
  onChange: (value: string) => void;
  className?: string;
  /** The first, empty choice ("All past terms" in History; "Choose a semester" where one must be picked). */
  placeholder?: string;
}) {
  const [includeSynthetic] = useIncludeSynthetic();
  const [terms, setTerms] = useState<PastTerm[] | null>(null);
  useEffect(() => {
    let active = true;
    api<{ data: PastTerm[] }>("/batches?closed=1")
      .then((result) => {
        if (!active) return;
        setTerms(result.data);
        // A term hidden by the test-data switch is no longer a choice.
        if (value && !result.data.some((term) => String(term.id) === value)) onChange("");
      })
      .catch(() => active && setTerms([]));
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [includeSynthetic]);
  return (
    <Select
      aria-label="Past term"
      className={cx(
        "h-9 w-full rounded-lg border-0 bg-muted px-2.5 text-xs font-medium text-foreground",
        className,
      )}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      disabled={!terms || terms.length === 0}
    >
      <option value="">{terms && terms.length === 0 ? "No past terms" : placeholder}</option>
      {(terms ?? []).map((term) => (
        <option key={term.id} value={String(term.id)}>
          {term.label_with_dates}
        </option>
      ))}
    </Select>
  );
}

/** Current / Archive, styled like Current term / History: the archived records open on the same page. */
export function ArchiveTabs({
  value,
  onChange,
  label,
}: {
  value: "current" | "archive";
  onChange: (value: "current" | "archive") => void;
  label: string;
}) {
  return (
    <FilterTabs
      label={label}
      options={[
        ["current", "Current", undefined],
        ["archive", "Archive", undefined],
      ]}
      value={value}
      onChange={(next) => onChange(next as "current" | "archive")}
    />
  );
}
