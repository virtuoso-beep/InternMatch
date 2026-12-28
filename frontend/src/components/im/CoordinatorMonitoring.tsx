import { TermSlot, TermTabs } from "./TermBar";
import { useEffect, useState } from "react";
import { ClipboardList } from "lucide-react";
import { listApi, api } from "@/lib/api";
import {
  Button,
  Card,
  FilterTabs,
  ListToolbar,
  PageHeader,
  Pill,
  Row,
  Table,
  studentName,
  ListPager,
  ViewModal,
} from "./ui";
import { inputClass } from "./formUtils";
import { PlacementMonitoring, type Placement, type Monitoring } from "./MonitoringWorkspace";
import { FormationCard } from "./FormationAttendance";
import { PlanBadge } from "./HoursPlan";
import { shortDate } from "./shortDate";
import { RotationCard } from "./RotationCard";

type Assessment = {
  id: number;
  period: string;
  status: string;
  weighted_percentage: number | null;
  evaluator: { name: string };
};
type RecordRow = {
  placement: Placement;
  progress?: Monitoring["progress"];
  /** Attendance records per status that still need someone to act. */
  attendance?: { pending: number; flagged: number; returned: number; disputed: number };
  evaluations?: Assessment[];
  error?: string;
};
export function CoordinatorMonitoring({ mode }: { mode: "progress" | "evaluations" }) {
  const [rows, setRows] = useState<RecordRow[] | null>(null);
  const [period, setPeriod] = useState<"current" | "history">("current");
  const [historyTerm, setHistoryTerm] = useState("");
  const [page, setPage] = useState(1),
    [last, setLast] = useState(1),
    [revision, setRevision] = useState(0);
  const [error, setError] = useState(""),
    [search, setSearch] = useState(""),
    [filter, setFilter] = useState("all");
  const [counts, setCounts] = useState<{
    all: number;
    attention: number;
    no_evaluation: number;
    disputed?: number;
  } | null>(null);
  // Typing waits a moment before searching, so each key press does not start a request.
  const [term, setTerm] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => {
      setTerm(search.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [search]);
  const [selected, setSelected] = useState<Placement | null>(null);
  const [detail, setDetail] = useState("Time logs");
  useEffect(() => {
    let active = true;
    // Keep what is on screen until the new results arrive, so nothing jumps.
    setError("");
    setSelected(null);
    async function load() {
      // One request per page: the server includes progress or submitted evaluations for each row.
      const params = new URLSearchParams({ page: String(page), include: mode });
      if (term) params.set("search", term);
      if (filter !== "all") params.set("show", filter);
      if (period === "history") params.set("period", "history");
      if (period === "history" && historyTerm) params.set("history_term_id", historyTerm);
      const result = await listApi<{
        data: (Placement & {
          progress?: Monitoring["progress"];
          attendance?: RecordRow["attendance"];
          evaluations?: Assessment[];
        })[];
        last_page: number;
        total?: number;
        counts?: { all: number; attention: number; no_evaluation: number; disputed?: number };
      }>(`/placements?${params}`);
      const records: RecordRow[] = result.data.map((placement) =>
        mode === "progress"
          ? {
              placement,
              ...(placement.progress ? { progress: placement.progress } : {}),
              ...(placement.attendance ? { attendance: placement.attendance } : {}),
            }
          : { placement, evaluations: placement.evaluations ?? [] },
      );
      if (active) {
        setRows(records);
        setLast(result.last_page);
        setCounts(result.counts ?? null);
      }
    }
    void load().catch((cause: Error) => {
      if (active) setError(cause.message);
    });
    return () => {
      active = false;
    };
  }, [page, revision, mode, term, filter, period, historyTerm]);
  // The server searched and filtered every placement; this page shows its part of the result.
  const visible = rows ?? [];
  return (
    <>
      <PageHeader
        title={mode === "progress" ? "Internship progress" : "Evaluations"}
        subtitle={
          mode === "progress"
            ? "Certified hours and recorded monitoring flags for your assigned programs."
            : "Submitted supervisor assessments, using each program’s configured rubric."
        }
        aside={
          <TermSlot
            value={period}
            historyTerm={historyTerm}
            onHistoryTerm={(value) => {
              setHistoryTerm(value);
              setPage(1);
            }}
          />
        }
        action={
          <>
            <TermTabs
              value={period}
              onChange={(value) => {
                setPeriod(value);
                setPage(1);
              }}
            />
          </>
        }
      />
      {mode === "progress" && <RotationCard />}
      {mode === "progress" && <FormationCard />}
      {error && (
        <p role="alert">
          {error} <Button onClick={() => setRevision((v) => v + 1)}>Try again</Button>
        </p>
      )}
      {/* The toolbar is drawn straight away; the list fills in below it, so nothing shifts. */}
      {
        <>
          <ListToolbar
            tabs={
              <FilterTabs
                label="Show records"
                value={filter}
                onChange={(value) => {
                  setFilter(value);
                  setPage(1);
                }}
                options={[
                  ["all", "All", counts?.all],
                  ...(mode === "progress"
                    ? ([
                        ["attention", "Needs attention", counts?.attention],
                        ["disputed", "Disputed attendance", counts?.disputed],
                      ] as const)
                    : ([
                        ["no_evaluation", "No submitted evaluation", counts?.no_evaluation],
                      ] as const)),
                ]}
              />
            }
            search={{
              value: search,
              onChange: (value) => setSearch(value),
              placeholder: "Find a student, program or company",
            }}
          />
          <p className="mb-3 text-xs text-muted-foreground">
            Hours include prior placements in the same enrollment.
          </p>
          <Card>
            {!rows ? (
              <p role="status" className="py-6 text-center text-sm text-muted-foreground">
                Loading placements…
              </p>
            ) : !visible.length ? (
              <p className="text-sm text-muted-foreground">No placements match.</p>
            ) : (
              <Table
                head={
                  mode === "progress"
                    ? [
                        "Student / program",
                        "Host",
                        "Hours and status",
                        "Completion",
                        "Monitoring",
                        "Records",
                      ]
                    : ["Intern / program", "Host", "Period / submitted score", "Action"]
                }
              >
                {visible.map((row) => {
                  const p = row.progress;
                  const percent = p?.required_hours
                    ? Math.min(100, (p.completed_minutes / 60 / p.required_hours) * 100)
                    : null;
                  return (
                    <Row key={row.placement.id}>
                      <td>
                        <strong>
                          {studentName(row.placement.student_enrollment.student.user)}
                        </strong>
                        <p>
                          {row.placement.student_enrollment.program_term.program.code} ·{" "}
                          {row.placement.status}
                        </p>
                        {row.placement.status === "approved" &&
                          row.placement.ends_on &&
                          row.placement.ends_on.slice(0, 10) <
                            new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" }) && (
                            <Pill tone="danger">Period ended, never started</Pill>
                          )}
                      </td>
                      <td>{row.placement.host_establishment.name}</td>
                      {mode === "progress" ? (
                        <>
                          <td>
                            {p?.plan?.progress_text ? (
                              <>
                                <PlanBadge plan={p.plan} />
                                <p className="mt-1 text-xs tabular-nums">{p.plan.progress_text}</p>
                                {p.plan.status === "on_track" && p.plan.projected_on && (
                                  <p className="text-xs text-muted-foreground">
                                    Finishes about {shortDate(p.plan.projected_on)}
                                  </p>
                                )}
                              </>
                            ) : p ? (
                              `${(p.completed_minutes / 60).toFixed(1)} / ${p.required_hours ?? "Unconfirmed"}`
                            ) : (
                              "Unavailable"
                            )}
                          </td>
                          <td>
                            {percent === null ? (
                              "Not configured"
                            ) : (
                              <>
                                <progress
                                  aria-label={`${studentName(row.placement.student_enrollment.student.user)} completion`}
                                  max={100}
                                  value={percent}
                                  className="h-2 w-28 accent-success"
                                />
                                <p>{percent.toFixed(0)}%</p>
                              </>
                            )}
                          </td>
                          <td>
                            {row.error ? (
                              <span role="alert">{row.error}</span>
                            ) : (
                              <>
                                <Pill tone={p?.flags.length ? "warn" : "muted"}>
                                  {p?.flags.length
                                    ? `${p.flags.length} attention flags`
                                    : p?.hours_rule_configured
                                      ? "No current flags"
                                      : "Rules pending"}
                                </Pill>
                                {p?.flags.map((f) => (
                                  <p className="mt-1 text-xs" key={f.code}>
                                    {f.description}
                                  </p>
                                ))}
                                {row.attendance && (
                                  <p className="mt-1 flex flex-wrap gap-1 text-xs">
                                    {row.attendance.disputed > 0 && (
                                      <Pill tone="brand">{row.attendance.disputed} disputed</Pill>
                                    )}
                                    {row.attendance.pending > 0 && (
                                      <Pill tone="info">{row.attendance.pending} pending</Pill>
                                    )}
                                    {row.attendance.flagged + row.attendance.returned > 0 && (
                                      <Pill tone="warn">
                                        {row.attendance.flagged + row.attendance.returned} need
                                        correction
                                      </Pill>
                                    )}
                                  </p>
                                )}
                              </>
                            )}
                          </td>
                        </>
                      ) : (
                        <td>
                          {row.error ? (
                            <span role="alert">{row.error}</span>
                          ) : row.evaluations?.length ? (
                            row.evaluations.map((e) => (
                              <p key={e.id}>
                                {e.period} ·{" "}
                                {e.weighted_percentage === null
                                  ? "Score unavailable"
                                  : `${Number(e.weighted_percentage).toFixed(1)}%`}{" "}
                                · {e.evaluator.name}
                              </p>
                            ))
                          ) : (
                            "No submitted evaluation"
                          )}
                        </td>
                      )}
                      <td>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setDetail(mode === "progress" ? "Time logs" : "Evaluations");
                            setSelected(row.placement);
                          }}
                        >
                          <ClipboardList size={15} aria-hidden="true" />
                          {mode === "progress" ? "Open records" : "View rubric"}
                          <span className="sr-only">
                            {" "}
                            of {studentName(row.placement.student_enrollment.student.user)}
                          </span>
                        </Button>
                      </td>
                    </Row>
                  );
                })}
              </Table>
            )}
          </Card>
          {selected && (
            <ViewModal
              open
              size="xl"
              onClose={() => setSelected(null)}
              title={studentName(selected.student_enrollment.student.user)}
              description={`${selected.host_establishment.name} · ${selected.student_enrollment.program_term.program.code}`}
            >
              {mode === "progress" && (
                <div className="mb-4">
                  <FilterTabs
                    label="What to show"
                    value={detail}
                    onChange={setDetail}
                    options={[
                      ["Time logs", "Attendance", undefined],
                      ["Weekly journals", "Weekly journals", undefined],
                      ["Evaluations", "Evaluations", undefined],
                    ]}
                  />
                </div>
              )}
              <PlacementMonitoring
                key={`${selected.id}-${detail}`}
                placement={selected}
                section={detail}
              />
            </ViewModal>
          )}
          <ListPager
            page={page}
            lastPage={last}
            total={
              counts
                ? filter === "all"
                  ? counts.all
                  : filter === "attention"
                    ? counts.attention
                    : filter === "disputed"
                      ? counts.disputed
                      : counts.no_evaluation
                : undefined
            }
            perPage={30}
            noun="placements"
            onPage={setPage}
          />
        </>
      }
    </>
  );
}
