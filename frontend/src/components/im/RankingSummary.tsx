import { ArrowRight } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { rankingLine, TEST_MODE_LINE, type LabelSource } from "@/lib/wording";
import { Pill } from "./ui";

type Counts = { suitable: number; not_suitable: number; uncertain: number };
type Summary = {
  ranking: { mode: "similarity" | "learned"; test_mode: boolean; label_source?: LabelSource };
  counts: { by_program: Record<string, Counts> };
};

/**
 * Coordinator, read only: one line on how recommendations are ordered and the judgment counts for their
 * own programs. Coordinators cannot update recommendations.
 */
export function RankingSummary() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api<Summary>("/recommendation-learning")
      .then((data) => {
        if (active) setSummary(data);
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message);
      });
    return () => {
      active = false;
    };
  }, []);

  if (error || !summary) return null;
  const total = Object.values(summary.counts.by_program).reduce(
    (sum, c) => ({
      suitable: sum.suitable + c.suitable,
      not_suitable: sum.not_suitable + c.not_suitable,
    }),
    { suitable: 0, not_suitable: 0 },
  );
  // Nothing left to collect: the card is not needed. The practice warning always stays.
  if (Math.min(total.suitable, total.not_suitable) >= 30 && !summary.ranking.test_mode) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
      <div className="flex min-w-0 basis-full flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-muted-foreground md:flex-1 md:basis-0">
        <span className="font-medium text-foreground">
          {rankingLine(summary.ranking.mode, summary.ranking.label_source)}
        </span>
        {summary.ranking.test_mode && (
          <span title={TEST_MODE_LINE}>
            <Pill tone="warn">Test mode</Pill>
            <span className="sr-only">{TEST_MODE_LINE}</span>
          </span>
        )}
        {/* Learning starts after 30 real "suitable" and 30 real "not suitable" reviews. */}
        {summary.ranking.mode !== "learned" &&
          summary.ranking.label_source !== "final_list" &&
          (() => {
            const bar = (label: string, value: number) => (
              <span className="inline-flex items-center gap-2 tabular-nums">
                <span className="text-foreground">{label}</span>
                <span
                  className="h-1.5 w-20 overflow-hidden rounded-full bg-muted"
                  aria-hidden="true"
                >
                  <span
                    className="block h-full rounded-full bg-brand"
                    style={{ width: `${Math.min(100, (value / 30) * 100)}%` }}
                  />
                </span>
                {Math.min(value, 30)} of 30
              </span>
            );
            return (
              <span className="inline-flex flex-wrap items-center gap-x-4 gap-y-1">
                <span>Real reviews needed for learning:</span>
                {bar("Suitable", total.suitable)}
                {bar("Not suitable", total.not_suitable)}
              </span>
            );
          })()}
      </div>
      <a
        className="inline-flex items-center gap-1 text-sm font-semibold text-brand hover:underline"
        href="/coordinator/approvals"
      >
        Go to pending approvals
        <ArrowRight size={15} aria-hidden="true" />
      </a>
    </div>
  );
}
