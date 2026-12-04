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
