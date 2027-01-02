import { useIncludeSynthetic } from "./useIncludeSynthetic";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { withSynthetic } from "@/lib/synthetic";
import { SERIES_COLORS, TONE_COLOR } from "@/lib/status";
import { Button, PageHeader } from "./ui";
import { ErrorState, Fold, Skeleton } from "./ds";
import { BarChartView, ChartCard } from "./charts";
import { ReportWorkspace } from "./ReportWorkspace";
import { WeeklyActivity } from "./WeeklyActivity";
import type { Data } from "./ProgramAnalytics";
import { forBatch, useResultsBatch } from "./useBatch";

export function CoordinatorAnalytics() {
  const [data, setData] = useState<Data | null>(null),
    [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [includeSynthetic] = useIncludeSynthetic();
  const { all, ready, id } = useResultsBatch();
  useEffect(() => {
    if (!ready) return;
    let active = true;
    setError("");
    setData(null);
    api<Data>(forBatch(withSynthetic("/program-analytics", includeSynthetic), id))
      .then((result) => {
        if (active) setData(result);
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message);
      });
    return () => {
      active = false;
    };
  }, [revision, includeSynthetic, ready, id]);
  const loading = !data && !error;
  const retry = () => setRevision((v) => v + 1);
  const total = data?.programs.reduce((sum, p) => sum + p.enrollments, 0) ?? 0;
  const placed = data?.programs.reduce((sum, p) => sum + p.placed, 0) ?? 0;
  const completed = data?.programs.reduce((sum, p) => sum + p.completed, 0) ?? 0;
  const rate = (value: number) => (total ? `${((value / total) * 100).toFixed(1)}%` : null);
  const scored = data?.programs.filter((p) => p.evaluation_percent !== null) ?? [];
  const evaluationCount = scored.reduce((sum, p) => sum + p.evaluation_count, 0);
  const evaluationAverage = evaluationCount
    ? scored.reduce((sum, p) => sum + (p.evaluation_percent ?? 0) * p.evaluation_count, 0) /
      evaluationCount
    : null;
  const outcomes = (data?.programs ?? []).map((p) => ({
    program: p.code,
    enrollments: p.enrollments,
    placed: p.placed,
    completed: p.completed,
  }));
  const bands = (data?.equity.bands ?? []).map((b) => ({ band: b.label, placements: b.value }));
  const scores = (data?.similarity_bands ?? []).map((b) => ({
    band: b.label,
    recommendations: b.value,
  }));
  const demand = (data?.competency_demand ?? [])
    .slice(0, 8)
    .map((b) => ({ competency: b.label, opportunities: b.value }));

  const codes = (data?.programs ?? []).map((p) => p.code).join(" and ");
  const weeks = (data?.weekly ?? []).map((w) => ({ week: w.label, hours: w.certified_hours }));
  const numbers = [
    ["Students placed", rate(placed), "No students yet"],
    ["Finished internship", rate(completed), "No students yet"],
    [
      "Average evaluation",
      evaluationAverage === null ? null : `${evaluationAverage.toFixed(1)}%`,
      "No scores yet",
    ],
  ] as const;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Reports"
        subtitle={
          all
            ? `Results for all ${codes ? `${codes} ` : ""}semesters on record.`
            : `Results of ${codes || "your programs"} for one semester.`
        }
        action={
          <Button variant="outline" onClick={retry} disabled={loading}>
            Refresh
          </Button>
        }
      />
      {error && <ErrorState title="Could not load the reports" message={error} onRetry={retry} />}

      <dl className="grid gap-px overflow-hidden rounded-2xl border border-border bg-border sm:grid-cols-3">
        {numbers.map(([label, value, empty]) => (
          <div key={label} className="bg-card px-6 py-5">
            <dt className="text-[0.9375rem] text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-3xl font-bold tabular-nums">
              {loading ? (
                <Skeleton className="h-9 w-24" />
              ) : (
                (value ?? <span className="text-base font-medium">{empty}</span>)
              )}
            </dd>
          </div>
        ))}
      </dl>

      <ChartCard
        title="Internship hours per week"
        description="Hours approved by supervisors, by week starting Monday"
        loading={loading}
        error={error}
        onRetry={retry}
        isEmpty={weeks.every((w) => !w.hours)}
        emptyTitle="No approved hours in the last 16 weeks"
        emptyDescription="Hours appear once supervisors approve the time logs."
      >
        <BarChartView
          title="Internship hours per week"
          data={weeks}
          categoryKey="week"
          categoryLabel="Week starting"
          valueLabel="Approved hours"
          unit="hours"
          series={[{ key: "hours", label: "Approved hours", color: SERIES_COLORS[0]! }]}
        />
      </ChartCard>

      <Fold plain title="Distance to the company">
        <div className="space-y-4">
          <div className="rounded-xl border border-border bg-card px-6 py-4 text-[0.9375rem]">
            {data?.equity.median_km == null
              ? "No placement with saved locations yet."
              : `Half of the students are within ${data.equity.median_km} km of their company.`}
            {!!data?.equity.missing_coordinates &&
              ` ${data.equity.missing_coordinates} placements have no saved student or company location.`}
          </div>
          <ChartCard
            title="Placements by distance band"
            description="Approved and active placements with saved coordinates"
            loading={loading}
            error={error}
            onRetry={retry}
            isEmpty={bands.every((b) => b.placements === 0)}
            emptyTitle="No distances to show"
            emptyDescription="Distances need an approved or active placement with saved student and host coordinates."
            footnote={
              data
                ? `${data.equity.measured_placements} placements measured. Straight-line (Haversine) kilometres, not travel time.`
                : undefined
            }
          >
            <BarChartView
              title="Placements by distance band"
              data={bands}
              categoryKey="band"
              categoryLabel="Distance band"
              valueLabel="Placements"
              unit="placements"
              series={[{ key: "placements", label: "Placements", color: SERIES_COLORS[0]! }]}
            />
          </ChartCard>
        </div>
      </Fold>
      <Fold plain title="More charts">
        <div className="space-y-4">
          <WeeklyActivity weeks={data?.weekly} loading={loading} error={error} onRetry={retry} />
          <ChartCard
            title="Placement outcomes by program"
            description="Enrollment records, placed students and completed placements"
            loading={loading}
            error={error}
            onRetry={retry}
            isEmpty={outcomes.length === 0 || total === 0}
            emptyTitle="No enrollment records yet"
            emptyDescription="Outcomes appear once students are enrolled in your program."
            footnote="A student can have more than one enrollment, so counts are enrollment records, not unique people."
          >
            <BarChartView
              title="Placement outcomes by program"
              data={outcomes}
              categoryKey="program"
              categoryLabel="Program"
              valueLabel="Enrollment records"
              unit="records"
              series={[
                { key: "enrollments", label: "Enrolled", color: SERIES_COLORS[4]! },
                { key: "placed", label: "Placed", color: TONE_COLOR.info },
                { key: "completed", label: "Completed", color: TONE_COLOR.success },
              ]}
            />
          </ChartCard>
          <ChartCard
            title="How well students match"
            description="Saved recommendations by similarity score"
            loading={loading}
            error={error}
            onRetry={retry}
            isEmpty={scores.every((b) => b.recommendations === 0)}
            emptyTitle="No saved recommendations yet"
            emptyDescription="Scores appear once recommendations are generated."
          >
            <BarChartView
              title="How well students match"
              data={scores}
              categoryKey="band"
              categoryLabel="Similarity score"
              valueLabel="Recommendations"
              unit="recommendations"
              series={[
                { key: "recommendations", label: "Recommendations", color: SERIES_COLORS[0]! },
              ]}
            />
          </ChartCard>
          <ChartCard
            title="Skills requested by open opportunities"
            description="Published opportunities in your program that list each competency (top 8)"
            loading={loading}
            error={error}
            onRetry={retry}
            isEmpty={demand.length === 0}
            emptyTitle="No published opportunities list competencies"
            emptyDescription="Competencies appear when opportunities are published with required skills."
          >
            <BarChartView
              title="Skills requested by open opportunities"
              data={demand}
              categoryKey="competency"
              categoryLabel="Competency"
              valueLabel="Opportunities"
              unit="opportunities"
              layout="horizontal"
              height={Math.max(180, demand.length * 34)}
              series={[{ key: "opportunities", label: "Opportunities", color: SERIES_COLORS[0]! }]}
            />
          </ChartCard>
          {data && (
            <p className="text-xs text-muted-foreground">
              Retrieved{" "}
              {new Date(data.generated_at).toLocaleString("en-PH", {
                timeZone: "Asia/Manila",
                dateStyle: "medium",
                timeStyle: "short",
              })}
              . Live analytics are separate from the saved report snapshots below.
            </p>
          )}
        </div>
      </Fold>
      <Fold plain title="Saved reports">
        <ReportWorkspace title="Report snapshots" headingLevel={2} />
      </Fold>
    </div>
  );
}
