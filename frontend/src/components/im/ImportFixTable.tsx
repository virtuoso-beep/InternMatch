import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "./ui";

type Cell = string | number | boolean | null;
export type ImportRow = Record<string, Cell>;

/** "Students:5" (sheet and row from the upload) is shown as "Row 5". */
const rowLabel = (source: Cell | undefined) => {
  const text = String(source ?? "");
  const row = text.split(":").pop();
  return row && /^\d+$/.test(row) ? `Row ${row}` : text;
};

/**
 * Rows that need fixing, short and easy to read: first the problems with how many rows have each (most rows first),
 * then the rows themselves, eight at a time, each problem as its own line.
 */
export function ImportFixTable({
  problems,
  columns,
}: {
  problems: { row: ImportRow; errors: string[] }[];
  /** Up to two identifying columns, e.g. Student ID and Name. */
  columns: { label: string; value: (row: ImportRow) => string }[];
}) {
  const [page, setPage] = useState(1);
  const perPage = 8;
  const pages = Math.max(1, Math.ceil(problems.length / perPage));
  const counts = new Map<string, number>();
  for (const { errors } of problems)
    for (const e of new Set(errors)) counts.set(e, (counts.get(e) ?? 0) + 1);
  const common = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const visible = problems.slice((page - 1) * perPage, page * perPage);
  return (
    <section className="overflow-hidden rounded-xl border border-warn/40 bg-card">
      <div className="flex items-start gap-2 border-b border-warn/30 bg-warn/10 px-4 py-3">
        <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-warn" />
        <div className="min-w-0 text-sm">
          <p className="font-semibold">
            {problems.length} {problems.length === 1 ? "row needs" : "rows need"} fixing
          </p>
          <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
            {common.slice(0, 4).map(([message, n]) => (
              <li key={message}>
                <span className="font-semibold text-foreground">{n}×</span> {message}
              </li>
            ))}
            {common.length > 4 && (
              <li>…and {common.length - 4} other problems (see the rows below).</li>
            )}
          </ul>
        </div>
      </div>
      <ul className="divide-y divide-border">
        {visible.map(({ row, errors }, i) => (
          <li key={i} className="grid gap-1 px-4 py-2.5 text-sm sm:grid-cols-[6rem_1fr]">
            <div className="text-xs font-semibold text-muted-foreground">
              {rowLabel(row["source"])}
            </div>
            <div className="min-w-0">
              <p className="truncate font-medium">
                {columns
                  .map((c) => c.value(row))
                  .filter(Boolean)
                  .join(" · ") || "—"}
              </p>
              <ul className="mt-0.5 space-y-0.5 text-xs text-destructive">
                {[...new Set(errors)].map((e) => (
                  <li key={e}>• {e}</li>
                ))}
              </ul>
            </div>
          </li>
        ))}
      </ul>
      {pages > 1 && (
        <div className="flex items-center justify-between border-t border-border px-4 py-2 text-xs">
          <span className="text-muted-foreground">
            Rows {(page - 1) * perPage + 1}–{Math.min(page * perPage, problems.length)} of{" "}
            {problems.length}
          </span>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={page === 1}
              onClick={() => setPage(page - 1)}
            >
              Previous
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={page === pages}
              onClick={() => setPage(page + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
