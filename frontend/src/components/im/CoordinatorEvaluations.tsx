import { useTermChoice } from "./useSemester";
import { TermSlot, TermTabs } from "./TermBar";
import { useEffect, useState } from "react";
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
} from "./ui";
import { inputClass } from "./formUtils";
import type { Placement } from "./MonitoringWorkspace";
import { PlacementRecords } from "./PlacementRecords";

type Assessment = {
  id: number;
  period: string;
  status: string;
  weighted_percentage: number | null;
  evaluator: { name: string };
};
type RecordRow = {
  placement: Placement;
  evaluations?: Assessment[];
};
/** Coordinator: the submitted supervisor evaluations of each placement. */
export function CoordinatorEvaluations() {
  const [rows, setRows] = useState<RecordRow[] | null>(null);
  const { period, setPeriod, historyTerm, setHistoryTerm } = useTermChoice();
  const [page, setPage] = useState(1),
    [last, setLast] = useState(1),
    [revision, setRevision] = useState(0);
  const [error, setError] = useState(""),
    [search, setSearch] = useState(""),
    [filter, setFilter] = useState("all");
  const [counts, setCounts] = useState<{
    all: number;
    no_evaluation: number;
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
  useEffect(() => {
    let active = true;
    // Keep what is on screen until the new results arrive, so nothing jumps.
    setError("");
    setSelected(null);
    async function load() {
      // One request per page: the server includes the submitted evaluations for each row.
      const params = new URLSearchParams({ page: String(page), include: "evaluations" });
      if (term) params.set("search", term);
      if (filter !== "all") params.set("show", filter);
      if (period === "history") params.set("period", "history");
      if (period === "history" && historyTerm) params.set("history_term_id", historyTerm);
      const result = await listApi<{
        data: (Placement & {
          evaluations?: Assessment[];
        })[];
        last_page: number;
        total?: number;
        counts?: { all: number; no_evaluation: number };
      }>(`/placements?${params}`);
      const records: RecordRow[] = result.data.map((placement) => ({
        placement,
        evaluations: placement.evaluations ?? [],
      }));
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
  }, [page, revision, term, filter, period, historyTerm]);
  // The server searched and filtered every placement; this page shows its part of the result.
  const visible = rows ?? [];
  return (
    <>
      <PageHeader
        title="Evaluations"
        subtitle="Final scores the supervisors gave your interns."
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
                  ["no_evaluation", "No score yet", counts?.no_evaluation],
                ]}
              />
            }
            search={{
              value: search,
              onChange: (value) => setSearch(value),
              placeholder: "Search by student or company",
            }}
          />
          <Card>
            {!rows ? (
              <p role="status" className="py-6 text-center text-sm text-muted-foreground">
                Loading placements…
              </p>
            ) : !visible.length ? (
              <p className="text-sm text-muted-foreground">No placements match.</p>
            ) : (
              <Table head={["Student", "Company", "Score", ""]}>
                {visible.map((row) => {
                  return (
                    <Row key={row.placement.id}>
                      <td>
                        <div>
                          <strong className="font-semibold">
                            {studentName(row.placement.student_enrollment.student.user)}
                          </strong>
                          <p className="text-xs text-muted-foreground">
                            {row.placement.student_enrollment.student.student_number}
                          </p>
                          {row.placement.status === "approved" &&
                            row.placement.ends_on &&
                            row.placement.ends_on.slice(0, 10) <
                              new Date().toLocaleDateString("en-CA", {
                                timeZone: "Asia/Manila",
                              }) && <Pill tone="danger">Period ended, never started</Pill>}
                        </div>
                      </td>
                      <td>{row.placement.host_establishment.name}</td>
                      <td>
                        {row.evaluations?.length ? (
                          row.evaluations.map((e) => (
                            <p key={e.id} title={`Scored by ${e.evaluator.name}`}>
                              <span className="font-semibold tabular-nums">
                                {e.weighted_percentage === null
                                  ? "Score unavailable"
                                  : `${Number(e.weighted_percentage).toFixed(1)}%`}
                              </span>
                              {/* With one score the period adds nothing. */}
                              {(row.evaluations?.length ?? 0) > 1 && (
                                <span className="text-muted-foreground"> {e.period}</span>
                              )}
                            </p>
                          ))
                        ) : (
                          <Pill tone="warn">No score yet</Pill>
                        )}
                      </td>
                      <td className="text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setSelected(row.placement);
                          }}
                        >
                          View details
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
            <PlacementRecords
              key={selected.id}
              placement={selected}
              initialTab="evaluations"
              onClose={() => {
                setSelected(null);
                setRevision((value) => value + 1);
              }}
            />
          )}
          <ListPager
            page={page}
            lastPage={last}
            total={counts ? (filter === "all" ? counts.all : counts.no_evaluation) : undefined}
            perPage={30}
            noun="internships"
            onPage={setPage}
          />
        </>
      }
    </>
  );
}
