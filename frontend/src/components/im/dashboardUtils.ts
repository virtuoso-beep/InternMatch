import { useEffect, useState } from "react";
import { api } from "@/lib/api";

/* Helpers shared by the dashboards (kept apart from DashboardKit so that file only exports components). */

export const num = (value: number, digits = 1) =>
  value.toLocaleString("en-PH", { maximumFractionDigits: digits });

/** Load one endpoint with its own loading and error state. Figures stay on screen while new ones load. */
export function useEndpoint<T>(path: string | null, revision: number) {
  const [state, setState] = useState<{ data: T | null; error: string; loading: boolean }>({
    data: null,
    error: "",
    loading: !!path,
  });
  useEffect(() => {
    if (!path) return;
    let active = true;
    setState((current) => ({ ...current, error: "", loading: true }));
    api<T>(path)
      .then((data) => active && setState({ data, error: "", loading: false }))
      .catch(
        (cause: Error) => active && setState({ data: null, error: cause.message, loading: false }),
      );
    return () => {
      active = false;
    };
  }, [path, revision]);
  return state;
}

export function greeting(name: string) {
  const hour = Number(
    new Date().toLocaleString("en-US", { timeZone: "Asia/Manila", hour: "numeric", hour12: false }),
  );
  const part = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  return `${part}, ${name.split(" ")[0] ?? name}`;
}

export function todayLabel() {
  return new Date().toLocaleDateString("en-PH", {
    timeZone: "Asia/Manila",
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

export function timeLabel(iso: string | undefined) {
  return iso
    ? new Date(iso).toLocaleTimeString("en-PH", {
        timeZone: "Asia/Manila",
        hour: "numeric",
        minute: "2-digit",
      })
    : null;
}

export type Counted = { note: string; state: "done" | "wait" | "idle" };

/** The note and state of a dashboard step that counts up to a total: "28 of 30 placed". */
export function counted(loaded: boolean, done: number, of: number, word: string): Counted {
  if (!loaded) return { note: "Not loaded", state: "idle" };
  if (!of) return { note: "None yet", state: "idle" };
  return {
    note: `${num(Math.min(done, of))} of ${num(of)} ${word}`,
    state: done >= of ? "done" : done > 0 ? "wait" : "idle",
  };
}

/** Every page of a list, for figures that must cover all of it. */
export function useAllPages<T>(path: string | null, revision: number) {
  const [state, setState] = useState<{ rows: T[] | null; error: string }>({
    rows: null,
    error: "",
  });
  useEffect(() => {
    let active = true;
    setState({ rows: null, error: "" });
    if (!path) return;
    const page = (n: number) =>
      api<{ data: T[]; last_page: number }>(`${path}${path.includes("?") ? "&" : "?"}page=${n}`);
    const load = async () => {
      const first = await page(1);
      const rest = await Promise.all(
        Array.from({ length: first.last_page - 1 }, (_, i) => page(i + 2)),
      );
      if (active) setState({ rows: [first, ...rest].flatMap((p) => p.data), error: "" });
    };
    load().catch((cause: Error) => active && setState({ rows: null, error: cause.message }));
    return () => {
      active = false;
    };
  }, [path, revision]);
  return state;
}
