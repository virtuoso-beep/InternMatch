import { termName } from "@/lib/term";
import { useIncludeSynthetic } from "./useIncludeSynthetic";
import { Select } from "./Select";
import { useEffect, useState } from "react";
import { listApi, api, mutate } from "@/lib/api";
import { useSessionUser } from "./SessionGuard";
import { Button, Card, CardTitle, PageHeader, Pill, Row, Table, ListPager } from "./ui";
import { SYNTHETIC_LABEL } from "@/lib/synthetic";
import { ConfirmButton } from "./actions";

type Report = {
  id: number;
  kind: string;
  program_term_id: number;
  contains_synthetic?: boolean;
  approved_at: string | null;
  created_at: string;
  content_hash: string;
  payload?: {
    program: string;
    term: string;
    columns: string[];
    rows: (string | number | null)[][];
  };
};
type Index = {
  cohorts: { id: number; program: { code: string }; academic_term: { name: string } }[];
  kinds: string[];
  reports: { data: Report[]; last_page: number; total: number };
};
const labels: Record<string, string> = {
  placement: "Placements",
  progress: "Student progress",
  hours: "Internship hours",
  requirements: "Requirements",
  evaluation: "Supervisor evaluations",
  recommendation: "Recommendations",
  summary: "Program summary",
  terminal: "OJT terminal report",
};
/** Same limit as the server (ReportController::MAX_PDF_ROWS). */
const MAX_PDF_ROWS = 3500;

export function ReportWorkspace({
  title = "Reports",
  presentation = "cards",
  headingLevel = 1,
}: {
  title?: string;
  presentation?: "cards" | "accreditation" | "export";
  headingLevel?: 1 | 2;
}) {
  const user = useSessionUser();
  const [data, setData] = useState<Index | null>(null),
    [cohort, setCohort] = useState(""),
    [kind, setKind] = useState("progress"),
    [page, setPage] = useState(1),
    [selected, setSelected] = useState<Report | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [revision, setRevision] = useState(0),
    [includeSynthetic] = useIncludeSynthetic();
  const syntheticPill = (report: Report) =>
    report.contains_synthetic ? <Pill tone="warn">{SYNTHETIC_LABEL}</Pill> : null;
  useEffect(() => {
    let active = true;
    setError("");
    // Keep what is on screen until the new results arrive, so nothing jumps.
    listApi<Index>(
      `/reports?page=${page}&kind=${kind}${cohort ? `&program_term_id=${cohort}` : ""}`,
    )
      .then((d) => {
        if (active) setData(d);
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [cohort, kind, page, revision]);
  async function run(action: () => Promise<{ data: Report }>) {
    setBusy(true);
    setError("");
    try {
      const result = await action();
      setSelected(result.data);
      setRevision((v) => v + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load report.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageHeader
        headingLevel={headingLevel}
        title={title}
        subtitle={
          user.role === "dean"
            ? "Reports your coordinators approved."
            : "Program-scoped report snapshots. Deans can access coordinator-approved reports."
        }
      />
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {!data && !error && <p role="status">Loading reports…</p>}
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col text-sm">
          Program cohort
          <Select
            aria-label="Report cohort"
            className="mt-1 block rounded-lg border border-input bg-background p-2"
            disabled={busy}
            value={cohort}
            onChange={(e) => {
              setCohort(e.target.value);
              setPage(1);
              setSelected(null);
            }}
          >
            <option value="">All assigned cohorts</option>
            {data?.cohorts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.program.code} · {termName(c.academic_term)}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col text-sm">
          Report type
          <Select
            aria-label="Report type"
            className="mt-1 block rounded-lg border border-input bg-background p-2"
            disabled={busy}
            value={kind}
            onChange={(e) => {
              setKind(e.target.value);
              setPage(1);
              setSelected(null);
            }}
          >
            {Object.entries(labels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </label>
        {user.role === "coordinator" && (
          <>
            <ConfirmButton
              variant="primary"
              disabled={busy || !cohort}
              title={`Generate a ${labels[kind as keyof typeof labels] ?? "report"}?`}
              description={`Creates a new snapshot for ${(() => {
                const c = data?.cohorts.find((item) => String(item.id) === cohort);
                return c
                  ? `${c.program.code} · ${termName(c.academic_term)}`
                  : "the selected program and term";
              })()}${includeSynthetic ? ", including test records (labelled on every export)" : ""}. It stays a draft until you approve it for the dean.`}
              confirmLabel="Generate report"
              success="Report generated"
              onConfirm={async () => {
                const result = await mutate<{ data: Report }>("/reports", {
                  program_term_id: Number(cohort),
                  kind,
                  include_synthetic: includeSynthetic,
                });
                setSelected(result.data);
                setRevision((v) => v + 1);
              }}
            >
              Generate report
            </ConfirmButton>
            {!cohort && (
              <p className="w-full text-xs text-muted-foreground">
                Choose a program cohort to generate a report.
              </p>
            )}
          </>
        )}
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => {
            setSelected(null);
            setRevision((v) => v + 1);
          }}
        >
          Refresh reports
        </Button>
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => {
            setCohort("");
            setKind("progress");
            setPage(1);
            setSelected(null);
          }}
        >
          Reset filters
        </Button>
      </div>
      {user.role === "dean" && (
        <p className="my-4 text-sm text-muted-foreground">
          Only coordinator-approved snapshots in your assigned programs are available, as CSV, Excel
          or PDF. Select a report to inspect its records before downloading.
        </p>
      )}
      {presentation === "accreditation" && data && data.reports.data.length > 0 ? (
        <Card className="mt-5">
          <Table head={["Report", "Coverage", "Approved", "Action"]}>
            {data.reports.data.map((report) => {
              const scope = data.cohorts.find((c) => c.id === report.program_term_id);
              return (
                <Row key={report.id}>
                  <td className="font-semibold">
                    {labels[report.kind]} · #{report.id} {syntheticPill(report)}
                  </td>
                  <td>
                    {scope
                      ? `${scope.program.code} · ${termName(scope.academic_term)}`
                      : "Assigned cohort"}
                  </td>
                  <td>
                    {report.approved_at
                      ? new Date(report.approved_at).toLocaleDateString("en-PH", {
                          timeZone: "Asia/Manila",
                          dateStyle: "medium",
                        })
                      : "Not approved"}
                  </td>
                  <td>
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => void run(() => api(`/reports/${report.id}`))}
                    >
                      View report {report.id}
                    </Button>
                  </td>
                </Row>
              );
            })}
          </Table>
        </Card>
      ) : (
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          {data?.reports.data.map((report) => (
            <Card key={report.id}>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="font-semibold">
                    {labels[report.kind]} · #{report.id}
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {new Date(report.created_at).toLocaleString()}
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {data?.cohorts.find((c) => c.id === report.program_term_id)?.program.code} ·{" "}
                    {termName(
                      data?.cohorts.find((c) => c.id === report.program_term_id)?.academic_term,
                    )}
                  </p>
                  {presentation === "export" && (
                    <p className="text-xs text-muted-foreground">CSV · saved snapshot</p>
                  )}
                  <Pill tone={report.approved_at ? "success" : "warn"}>
                    {report.approved_at ? "Approved" : "Draft"}
                  </Pill>{" "}
                  {syntheticPill(report)}
                </div>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => void run(() => api(`/reports/${report.id}`))}
                >
                  View report {report.id}
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
      {data?.reports.data.length === 0 && (
        <Card>No {user.role === "dean" ? "approved " : ""}reports match these filters.</Card>
      )}
      {data && (
        <ListPager
          page={page}
          lastPage={data.reports.last_page}
          total={data.reports.total}
          perPage={20}
          noun="reports"
          loose={presentation === "export"}
          onPage={(next) => {
            setSelected(null);
            setPage(next);
          }}
        />
      )}
      {selected?.payload && (
        <Card>
          <CardTitle>
            {labels[selected.kind]} · {selected.payload.program} · {selected.payload.term}
          </CardTitle>
          <p className="mb-3 text-sm">
            {selected.payload.rows.length} records ·{" "}
            {selected.approved_at ? "Approved snapshot" : "Draft for coordinator review"}
          </p>
          {selected.contains_synthetic && (
            <p role="note" className="mb-3 text-sm font-semibold">
              {SYNTHETIC_LABEL}: rows marked "yes" in the test_record column are test records. The
              label is also printed on every export.
            </p>
          )}
          <div className="mb-4 flex flex-wrap gap-3">
            <a
              className="inline-flex items-center rounded-lg border border-border px-4 py-2 text-sm font-semibold"
              href={`/api/v1/reports/${selected.id}/download`}
            >
              Download CSV
            </a>
            <a
              className="inline-flex items-center rounded-lg border border-border px-4 py-2 text-sm font-semibold"
              href={`/api/v1/reports/${selected.id}/download?format=xlsx`}
            >
              Download Excel
            </a>
            {selected.payload.rows.length <= MAX_PDF_ROWS ? (
              <a
                className="inline-flex items-center rounded-lg border border-border px-4 py-2 text-sm font-semibold"
                href={`/api/v1/reports/${selected.id}/download?format=pdf`}
              >
                Download PDF
              </a>
            ) : (
              <p className="self-center text-sm text-muted-foreground">
                Too long for a PDF. Use Excel or CSV.
              </p>
            )}
            {user.role === "coordinator" && !selected.approved_at && (
              <ConfirmButton
                variant="primary"
                disabled={busy}
                title="Approve this report for the dean?"
                description={`The dean can view and download this ${selected.payload.rows.length}-record snapshot once it is approved. An approved snapshot cannot be changed; generate a new one for corrections.`}
                confirmLabel="Approve"
                success="Report approved for the dean"
                onConfirm={async () => {
                  const result = await mutate<{ data: Report }>(
                    `/reports/${selected.id}/approve`,
                    {},
                  );
                  setSelected(result.data);
                  setRevision((v) => v + 1);
                }}
              >
                Approve report for dean
              </ConfirmButton>
            )}
          </div>
          <Button variant="outline" disabled={busy} onClick={() => setSelected(null)}>
            Close preview
          </Button>
          <Table head={selected.payload.columns.map((c) => c.replaceAll("_", " "))}>
            {selected.payload.rows.slice(0, 100).map((row, i) => (
              <Row key={i}>
                {row.map((value, j) => (
                  <td key={j}>{value === null ? "Not recorded" : String(value)}</td>
                ))}
              </Row>
            ))}
          </Table>
          {selected.payload.rows.length > 100 && (
            <p className="mt-3 text-sm">
              Preview shows the first 100 records; the CSV contains all records.
            </p>
          )}
        </Card>
      )}
    </>
  );
}
