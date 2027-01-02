import { Select } from "./Select";
import { inputClass, selectClass } from "./formUtils";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { Button, Modal, Pill, formatRating, formatStatus, statusTone } from "./ui";
import type { Monitoring } from "./MonitoringWorkspace";
import { ConfirmButton, ReasonButton } from "./actions";

type Score = { period: string; status: string; weighted_percentage: number | null };

/** Lists pass `progress` and `evaluations` from GET /placements?include=…; otherwise the card loads them. */
export function InternProgress({
  placementId,
  progress,
  evaluations,
}: {
  placementId: number;
  progress?: Monitoring["progress"] | undefined;
  evaluations?: Score[] | undefined;
}) {
  const [data, setData] = useState<Pick<Monitoring, "progress"> | null>(
    progress ? { progress } : null,
  );
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (progress && retry === 0) return;
    let active = true;
    setError("");
    api<Monitoring>(`/placements/${placementId}/monitoring`)
      .then((value) => {
        if (active) setData(value);
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message);
      });
    return () => {
      active = false;
    };
  }, [placementId, retry, progress]);
  if (error)
    return (
      <p role="alert">
        {error}{" "}
        <Button variant="ghost" onClick={() => setRetry((v) => v + 1)}>
          Retry progress
        </Button>
      </p>
    );
  if (!data)
    return (
      <p role="status" className="my-4 text-sm">
        Loading progress…
      </p>
    );
  const p = data.progress;
  const hours = p.completed_minutes / 60;
  const percent = p.required_hours ? Math.min(100, (hours / p.required_hours) * 100) : null;
  return (
    <div className="my-4 space-y-2">
      <p className="text-sm">
        <strong>{hours.toFixed(1)}</strong> / {p.required_hours ?? "Unconfirmed"} certified hours
      </p>
      {percent !== null && (
        <progress
          className="h-2 w-full accent-success"
          aria-label="Certified hours progress"
          max={100}
          value={percent}
        />
      )}
      <p className="text-xs text-muted-foreground">
        Certified hours include previous placements in this enrollment.
      </p>
      <Pill tone={p.flags.length ? "warn" : "muted"}>
        {p.flags.length
          ? `${p.flags.length} attention flags`
          : p.hours_rule_configured
            ? "No current flags"
            : "Monitoring rules pending"}
      </Pill>
      {p.flags.map((flag) => (
        <p key={flag.code} className="text-xs text-muted-foreground">
          {flag.description}
        </p>
      ))}
      <EvaluationSummary placementId={placementId} initial={evaluations} />
    </div>
  );
}

function EvaluationSummary({
  placementId,
  initial,
}: {
  placementId: number;
  initial?: Score[] | undefined;
}) {
  const [scores, setScores] = useState<Score[] | null>(initial ?? null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (initial && retry === 0) return;
    let active = true;
    setError("");
    api<{ data: { period: string; status: string; weighted_percentage: number | null }[] }>(
      `/placements/${placementId}/evaluations`,
    )
      .then((value) => {
        if (active) setScores(value.data);
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message);
      });
    return () => {
      active = false;
    };
  }, [placementId, retry, initial]);
  if (error)
    return (
      <p role="alert">
        {error}{" "}
        <Button variant="ghost" onClick={() => setRetry((v) => v + 1)}>
          Retry evaluations
        </Button>
      </p>
    );
  if (!scores) return <p className="text-xs">Loading evaluation summary…</p>;
  const submitted = scores.filter((score) => score.status === "submitted");
  return (
    <div className="border-t pt-2 text-sm">
      <p className="font-medium">Submitted evaluations: {submitted.length}</p>
      {!submitted.length && <p className="text-muted-foreground">No submitted rating yet.</p>}
      {submitted.map((score) => (
        <p key={score.period}>
          {score.period}:{" "}
          {score.weighted_percentage === null
            ? "Score unavailable"
            : formatRating(score.weighted_percentage)}
        </p>
      ))}
      <p className="text-xs text-muted-foreground">
        Rubric-weighted ratings; draft scores are excluded.
      </p>
    </div>
  );
}
