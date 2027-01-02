import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { useIncludeSynthetic } from "./useIncludeSynthetic";
import { useSemesterInBar } from "./look";
import { useSemester } from "./useSemester";

/** One batch = one academic term, labelled like "AY 2026–2027 · 1st Semester". */
export type Batch = {
  id: number;
  label: string;
  label_with_dates: string;
  starts_on: string | null;
  ends_on: string | null;
  is_open: boolean;
  is_synthetic: boolean;
  /** Students in this batch that the viewer can see: real ones, and test ones. */
  students?: number;
  test_students?: number;
};

/** Students a batch shows with or without test data. */
export const studentsIn = (batch: Batch, includeTest: boolean) =>
  (batch.students ?? 0) + (includeTest ? (batch.test_students ?? 0) : 0);

/**
 * The dashboard's Batch selector. It opens on the current term (the server's rule). Turning test data on
 * reloads the list (test terms appear) and, when the batch on screen has no test students, moves to the
 * newest batch that has some, so the switch always shows its effect. Turning it off goes back to the
 * chosen batch if it is still listed, otherwise to the current term.
 */
export function useBatch() {
  const [includeSynthetic] = useIncludeSynthetic();
  const [batches, setBatches] = useState<Batch[] | null>(null);
  const [current, setCurrent] = useState<number | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  // Only a change of the switch (not the first load) may move the batch.
  const previous = useRef<boolean | null>(null);
  useEffect(() => {
    let active = true;
    api<{ data: Batch[]; current_id: number | null }>("/batches")
      .then((value) => {
        if (!active) return;
        setBatches(value.data);
        setCurrent(value.current_id);
        const switchedOn = previous.current === false && includeSynthetic;
        previous.current = includeSynthetic;
        setSelected((chosen) => {
          const kept =
            chosen !== null && value.data.some((batch) => batch.id === chosen)
              ? chosen
              : value.current_id;
          if (!switchedOn) return kept;
          const shown = value.data.find((batch) => batch.id === kept);
          if (shown && (shown.test_students ?? 0) > 0) return kept;
          // The list is newest first: the newest batch that has test students.
          return value.data.find((batch) => (batch.test_students ?? 0) > 0)?.id ?? kept;
        });
      })
      .catch(() => {
        // Without the list the dashboard still works: it shows the open terms, as before.
        if (active) setBatches([]);
      });
    return () => {
      active = false;
    };
  }, [includeSynthetic]);
  // The batch follows the semester picked on the Dashboard ("All past semesters" is for lists only).
  const inTopBar = useSemesterInBar();
  const semester = useSemester();
  const listed = semester.kind === "term" && batches?.some((item) => item.id === semester.id);
  const shown = inTopBar ? (listed ? semester.id : current) : selected;
  const batch = batches?.find((item) => item.id === shown) ?? null;
  return { batches, batch, selected: shown, setSelected, current, ready: batches !== null };
}

/**
 * Results pages (Reports, Performance, Distance): the semester picked on the Dashboard, or every semester on record
 * when "All past semesters" is picked. `ready` is false until the semester is known.
 */
export function useResultsBatch() {
  const follows = useSemesterInBar();
  const semester = useSemester();
  const batch = useBatch();
  const all = !follows || semester.kind === "past";
  return { all, ready: all || batch.ready, id: all ? null : batch.selected };
}

/** Adds the chosen batch to an API path (nothing when no batch is chosen). */
export function forBatch(path: string, batch: number | null): string {
  if (batch === null) return path;
  return `${path}${path.includes("?") ? "&" : "?"}academic_term_id=${batch}`;
}
