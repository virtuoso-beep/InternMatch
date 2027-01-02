import { useCallback, useState, useSyncExternalStore } from "react";
import { useSemesterInBar } from "./look";

/**
 * The semester picked on the Dashboard. It holds for every page until another is picked or the page is
 * reloaded, so nobody works in an old semester without noticing.
 */
export type SemesterChoice =
  | { kind: "current" }
  /** Every semester that is over. */
  | { kind: "past" }
  | { kind: "term"; id: number; closed: boolean };

const CURRENT: SemesterChoice = { kind: "current" };
let choice: SemesterChoice = CURRENT;
const listeners = new Set<() => void>();

export function chooseSemester(next: SemesterChoice) {
  choice = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function useSemester(): SemesterChoice {
  return useSyncExternalStore(
    subscribe,
    () => choice,
    () => CURRENT,
  );
}

/**
 * Current term or History for a list page. Pages that follow the Dashboard use its semester; elsewhere it is picked
 * on the page itself (TermTabs and TermSlot).
 */
export function useTermChoice() {
  const shared = useSemesterInBar();
  const semester = useSemester();
  const [ownPeriod, setOwnPeriod] = useState<"current" | "history">("current");
  const [ownTerm, setOwnTerm] = useState("");
  const past = semester.kind === "past" || (semester.kind === "term" && semester.closed);
  const setPeriod = useCallback(
    (value: "current" | "history") => {
      if (shared) chooseSemester(value === "history" ? { kind: "past" } : CURRENT);
      else setOwnPeriod(value);
    },
    [shared],
  );
  const setHistoryTerm = useCallback(
    (value: string) => {
      if (shared)
        chooseSemester(
          value ? { kind: "term", id: Number(value), closed: true } : { kind: "past" },
        );
      else setOwnTerm(value);
    },
    [shared],
  );
  return {
    period: shared ? ((past ? "history" : "current") as "current" | "history") : ownPeriod,
    setPeriod,
    historyTerm: shared ? (past && semester.kind === "term" ? String(semester.id) : "") : ownTerm,
    setHistoryTerm,
  };
}
