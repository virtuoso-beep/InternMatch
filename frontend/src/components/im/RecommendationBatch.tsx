import { MoreMenu } from "./MoreMenu";
import { useIncludeSynthetic } from "./useIncludeSynthetic";
import { useCallback, useEffect, useState } from "react";
import { api, mutate } from "@/lib/api";
import { SYNTHETIC_LABEL, withSynthetic } from "@/lib/synthetic";
import { History } from "lucide-react";
import { toast } from "sonner";
import {
  Button,
  ConfirmDialog,
  FilterTabs,
  FormField,
  Modal,
  Pill,
  downloadText,
  formatSimilarity,
  studentName,
  formatStatus,
  type Tone,
} from "./ui";
import { inputClass, selectClass } from "./formUtils";
import { Select } from "./Select";
type Student = {
  id: number;
  program_term_id: number;
  status: string;
  is_synthetic?: boolean | number;
  student: { user: { name: string } };
  program_term: { program: { code: string } };
  current_placement: { status: string } | null;
};
type Comparison = { host: string | null; similarity: number; distance: number | null };
type Result = {
  enrollment_id?: number;
  before_id?: number | undefined;
  after_id?: number | undefined;
  previous?: Comparison | null;
  current?: Comparison | null;
  student: string;
  status: string;
  reason: string;
  synthetic?: boolean;
};
export function RecommendationBatch({ done }: { done: () => void }) {
  const [students, setStudents] = useState<Student[]>([]),
    [program, setProgram] = useState("");
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [deleting, setDeleting] = useState<{ id: number; students: number } | null>(null),
    [deleteError, setDeleteError] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false),
    [resultsOpen, setResultsOpen] = useState(false),
    [resultsTitle, setResultsTitle] = useState("");
  // Test students are left out of runs and history unless "Include test data" is on.
  const [includeSynthetic] = useIncludeSynthetic();
  const [search, setSearch] = useState("");
  const [resultFilter, setResultFilter] = useState("");
  const visibleResults = results.filter(
    (row) =>
      (!resultFilter || row.status === resultFilter) &&
      `${row.student} ${row.previous?.host ?? ""} ${row.current?.host ?? ""}`
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  const [history, setHistory] = useState<
    { id: number; created_at: string; contains_synthetic?: boolean; results: Result[] }[]
  >([]);
  const [historyPage, setHistoryPage] = useState(1);
  // The top-bar "Test data" switch changed: show history from the first page.
  useEffect(() => setHistoryPage(1), [includeSynthetic]);
  const [lastPage, setLastPage] = useState(1);
  const [historyError, setHistoryError] = useState("");
  const loadHistory = useCallback(
    async (page = historyPage) => {
      try {
        const response = await api<{ data: typeof history; last_page: number }>(
          withSynthetic(`/recommendation-batch-reports?page=${page}`, includeSynthetic),
        );
        setHistory(response.data);
        setLastPage(response.last_page);
        setHistoryError("");
      } catch (e) {
        setHistoryError(e instanceof Error ? e.message : "Cannot load history.");
      }
    },
    [historyPage, includeSynthetic],
  );
  useEffect(() => {
    void loadHistory(historyPage);
  }, [historyPage, loadHistory]);
  // Only lists that are missing or out of date (skills or internships changed): the usual choice.
  const [outdatedOnly, setOutdatedOnly] = useState(true);
  const [freshness, setFreshness] = useState<Record<number, string>>({});
  const inProgram = students.filter(
    (s) => s.program_term.program.code === program && (includeSynthetic || !s.is_synthetic),
  );
  const scope = inProgram.filter(
    (s) => !outdatedOnly || ["missing", "outdated"].includes(freshness[s.id] ?? "missing"),
  );
  const noSkills = inProgram.filter((s) => freshness[s.id] === "no_skills").length;
  const programs = [...new Set(students.map((s) => s.program_term.program.code))];
  const protectedStudent = (s: Student) => !!s.current_placement || s.status !== "enrolled";
  async function preview() {
    setError("");
    try {
      const response = await api<{ data: Student[] }>("/enrollments");
      setStudents(response.data);
      // Whether each student's saved list is current (one request per program and term).
      const states: Record<number, string> = {};
      for (const termId of [...new Set(response.data.map((s) => s.program_term_id))]) {
        try {
          const status = await api<{ data: { id: number; state: string }[] }>(
            `/program-terms/${termId}/recommendation-status`,
          );
          for (const row of status.data) states[row.id] = row.state;
        } catch {
          // Not a term this coordinator can batch; those students keep the default.
        }
      }
      setFreshness(states);
      setProgram(response.data[0]?.program_term.program.code ?? "");
      setOpen(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load batch scope.");
    }
  }
  async function run() {
    setBusy(true);
    setResults([]);
    const output: Result[] = [];
    // 10 students per request (well within the server time limit); each one is reported separately.
    const ids = scope.map((s) => s.id);
    for (let i = 0; i < ids.length; i += 10) {
      const group = ids.slice(i, i + 10);
      try {
        const response = await mutate<{ data: Result[] }>("/recommendations/batch", {
          enrollment_ids: group,
        });
        output.push(...response.data);
      } catch (e) {
        for (const id of group) {
          const student = scope.find((s) => s.id === id);
          output.push({
            enrollment_id: id,
            student: student ? studentName(student.student.user) : "Student",
            status: "Failed",
            reason: e instanceof Error ? e.message : "Generation failed.",
            synthetic: !!student?.is_synthetic,
          });
        }
      }
      setResults([...output]);
    }
    try {
      await mutate("/recommendation-batch-reports", { program, results: output });
      setHistoryPage(1);
      await loadHistory(1);
    } catch (e) {
      setError(
        "Recommendations processed, but history was not saved. Export these results before leaving. " +
          (e instanceof Error ? e.message : ""),
      );
    }
    setBusy(false);
    setOpen(false);
    setResultsTitle(`${program}, just now`);
    setResultFilter("");
    setSearch("");
    setResultsOpen(true);
    done();
  }
  const counts = ["Updated", "Unchanged", "Skipped", "Failed"].map(
    (status) => [status, results.filter((r) => r.status === status).length] as const,
  );
  return (
    <>
      <Button variant="outline" disabled={busy} onClick={() => void preview()}>
        Update suggestions
      </Button>
      <MoreMenu icon label="More for suggestions">
        <Button variant="outline" disabled={busy} onClick={() => setHistoryOpen(true)}>
          <History size={16} aria-hidden="true" />
          Past updates
        </Button>
      </MoreMenu>
      {error && (
        <p role="alert" className="basis-full text-sm text-destructive">
          {error}
        </p>
      )}

      <Modal
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        size="lg"
        closeOnBackdrop
        title="Batch history"
        description="Saved run reports. They record what each run did; they do not approve placements."
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <Button size="sm" variant="ghost" onClick={() => void loadHistory()}>
            Refresh history
          </Button>
        </div>
        {historyError && (
          <p role="alert" className="text-sm text-destructive">
            {historyError}
          </p>
        )}
        {history.length === 0 && !historyError ? (
          <p className="rounded-lg bg-muted/40 p-4 text-sm text-muted-foreground">
            No saved runs yet.
          </p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {history.map((batch) => (
              <li className="flex flex-wrap items-center justify-between gap-3 p-3" key={batch.id}>
                <div className="min-w-0 text-sm">
                  <p className="font-medium">
                    Run #{batch.id}{" "}
                    {batch.contains_synthetic && <Pill tone="warn">{SYNTHETIC_LABEL}</Pill>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {new Date(batch.created_at.replace(" ", "T") + "Z").toLocaleString("en-PH", {
                      timeZone: "Asia/Manila",
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}{" "}
                    · {batch.results.length} students
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setResults(batch.results);
                    setResultsTitle(`Run #${batch.id}`);
                    setResultFilter("");
                    setSearch("");
                    setHistoryOpen(false);
                    setResultsOpen(true);
                  }}
                >
                  View results
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  aria-label={`Delete run #${batch.id}`}
                  onClick={() => {
                    setDeleteError("");
                    setDeleting({ id: batch.id, students: batch.results.length });
                  }}
                >
                  Delete
                </Button>
              </li>
            ))}
          </ul>
        )}
        {lastPage > 1 && (
          <div className="mt-3 flex items-center justify-center gap-3 text-sm">
            <Button
              size="sm"
              variant="outline"
              disabled={historyPage === 1}
              onClick={() => setHistoryPage((v) => v - 1)}
            >
              Previous runs
            </Button>
            <span>
              {historyPage} / {lastPage}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={historyPage >= lastPage}
              onClick={() => setHistoryPage((v) => v + 1)}
            >
              Next runs
            </Button>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={!!deleting}
        onCancel={() => setDeleting(null)}
        title={`Delete run #${deleting?.id ?? ""} for good?`}
        description={`The saved results of this run (${deleting?.students ?? 0} students) will be removed and cannot be brought back. The students' recommendations stay as they are.`}
        confirmLabel="Delete run"
        error={deleteError}
        onConfirm={async () => {
          if (!deleting) return;
          try {
            await mutate(`/recommendation-batch-reports/${deleting.id}`, undefined, "DELETE");
            toast.success(`Run #${deleting.id} deleted`);
            setDeleting(null);
            await loadHistory();
          } catch (e) {
            setDeleteError(e instanceof Error ? e.message : "The run could not be deleted.");
          }
        }}
      />

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        size="md"
        dismissible={!busy}
        title="Regenerate recommendation batch"
        description="Create new recommendations for one program. Students who already have a placement are skipped."
        footer={
          <>
            <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={busy || !scope.length} onClick={() => void run()}>
              {busy ? "Generating…" : "Regenerate recommendations"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {/* One program is shown as text; several, a dropdown like the others. */}
          {programs.length <= 1 ? (
            <p className="text-sm">
              <span className="text-muted-foreground">Program: </span>
              <span className="font-semibold">{program || "None assigned"}</span>
            </p>
          ) : (
            <label className="block text-sm">
              <span className="mb-1.5 block font-medium">Program</span>
              <Select
                aria-label="Batch program"
                className={selectClass}
                value={program}
                disabled={busy}
                onChange={(event) => setProgram(event.target.value)}
              >
                {programs.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </Select>
            </label>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-muted/40 p-3">
              <p className="text-xs text-muted-foreground">Will be processed</p>
              <p className="text-xl font-semibold tabular-nums">
                {scope.filter((s) => !protectedStudent(s)).length}
              </p>
            </div>
            <div className="rounded-lg bg-muted/40 p-3">
              <p className="text-xs text-muted-foreground">Skipped (already placed or closed)</p>
              <p className="text-xl font-semibold tabular-nums">
                {scope.filter(protectedStudent).length}
              </p>
            </div>
          </div>
          <label className="flex items-start gap-2 rounded-lg border border-border p-3 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-[var(--brand)]"
              checked={outdatedOnly}
              disabled={busy}
              onChange={(e) => setOutdatedOnly(e.target.checked)}
            />
            <span>
              <span className="font-medium">
                Only students whose list is missing or out of date
              </span>
              <span className="block text-xs text-muted-foreground">
                Their skills or the internships changed after their list was made. Untick to
                generate for everyone in the program.
                {noSkills > 0 &&
                  ` ${noSkills} ${noSkills === 1 ? "student has" : "students have"} no skills yet and cannot be generated.`}
              </span>
            </span>
          </label>
          <p className="text-sm text-muted-foreground">
            Matching checks skills, program eligibility, open slots and Memorandum of Agreement
            validity. A student with missing data may fail. This does not approve any placement.
          </p>
          {busy && (
            <div role="status" className="space-y-2">
              <p className="text-sm font-medium">
                Processed {results.length} of {scope.length}. Keep this window open.
              </p>
              <div className="h-2 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-brand transition-all"
                  style={{ width: `${scope.length ? (results.length / scope.length) * 100 : 0}%` }}
                />
              </div>
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={resultsOpen && !!results.length}
        onClose={() => setResultsOpen(false)}
        size="lg"
        closeOnBackdrop
        title={`Batch results · ${resultsTitle}`}
        description="The top match for each student before and after the run."
        footer={
          <>
            <Button
              variant="outline"
              onClick={() =>
                downloadText(
                  results.some((r) => r.synthetic)
                    ? "recommendation-batch-results-contains-test-data.json"
                    : "recommendation-batch-results.json",
                  JSON.stringify(results, null, 2),
                  "application/json",
                )
              }
            >
              Export results
            </Button>
          </>
        }
      >
        <div className="mb-3">
          <FilterTabs
            label="Filter batch result"
            value={resultFilter}
            onChange={setResultFilter}
            options={[
              ["", "All", results.length],
              ...counts.map(([status, n]) => [status, status, n] as const),
            ]}
          />
        </div>
        <input
          type="search"
          aria-label="Find student or host"
          placeholder="Find student or host"
          className={inputClass + " mb-3"}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {visibleResults.length === 0 ? (
          <p role="status" className="py-5 text-sm text-muted-foreground">
            No comparison results match these filters.
          </p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {visibleResults.map((r, i) => (
              <li key={i} className="grid gap-2 p-3 text-sm sm:grid-cols-[1fr_1fr_1fr_auto]">
                <p className="font-medium">
                  {r.student} {r.synthetic && <Pill tone="warn">Test data</Pill>}
                </p>
                {[r.previous, r.current].map((match, index) => (
                  <div key={index}>
                    <p className="text-xs text-muted-foreground">
                      {index ? "New top match" : "Before"}
                    </p>
                    {match ? (
                      <>
                        <p>{match.host ?? "Host not recorded"}</p>
                        <p className="text-xs tabular-nums text-muted-foreground">
                          Score {formatSimilarity(match.similarity)} ·{" "}
                          {match.distance == null
                            ? "distance unknown"
                            : `${match.distance.toFixed(1)} km`}
                        </p>
                      </>
                    ) : (
                      <p className="text-muted-foreground">No match</p>
                    )}
                  </div>
                ))}
                <div className="sm:text-right">
                  <Pill tone={RESULT_TONE[r.status] ?? "muted"}>{formatStatus(r.status)}</Pill>
                  {(r.status === "Failed" || r.status === "Skipped") && (
                    <p className="mt-1 max-w-56 text-xs text-muted-foreground">{r.reason}</p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Modal>
    </>
  );
}

const RESULT_TONE: Record<string, Tone> = {
  Updated: "success",
  Unchanged: "muted",
  Skipped: "warn",
  Failed: "danger",
};
