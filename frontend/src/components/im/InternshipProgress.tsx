import { useTermChoice } from "./useSemester";
import { useEffect, useState } from "react";
import { ArrowLeft, BellRing, Route } from "lucide-react";
import { api, listApi, mutate } from "@/lib/api";
import {
  Button,
  Card,
  FilterTabs,
  FormModal,
  ListPager,
  ListToolbar,
  PageHeader,
  Pill,
  Row,
  Table,
  ViewModal,
  studentName,
  type Tone,
} from "./ui";
import { ConfirmButton } from "./actions";
import { Outcomes, runEach, type Outcome } from "./BulkActions";
import { FormationCard } from "./FormationAttendance";
import { PlanBadge } from "./HoursPlan";
import type { Monitoring, Placement } from "./MonitoringWorkspace";
import { PlacementRecords } from "./PlacementRecords";
import { RotationCard } from "./RotationCard";
import { TermSlot, TermTabs } from "./TermBar";
import { shortDate } from "./shortDate";

type Step = {
  code: string;
  who: "you" | "supervisor" | "student" | "dean" | "none";
  text: string;
};
type Student = {
  enrollment_id: number;
  student: string;
  program: string;
  step: Step;
  progress: Monitoring["progress"];
  /** The placement that counts now; the others are earlier ones, such as stations. */
  main_id: number;
  placements: Placement[];
};
type Ready = { placement_id: number; student: string; company: string | null; hours: string };
type Data = {
  data: Student[];
  last_page: number;
  counts: { all: number; you: number; attention: number; disputed: number };
  ready: { start: Ready[]; finish: Ready[] };
  remind: {
    supervisors: number;
    records: number;
    evaluations: number;
    reminded_today: number;
  } | null;
};
type Filter = "all" | "you" | "attention" | "disputed";

const WHO: Record<Exclude<Step["who"], "none">, [string, Tone]> = {
  you: ["You", "brand"],
  supervisor: ["Supervisor", "warn"],
  student: ["Student", "warn"],
  dean: ["Dean", "warn"],
};
/** 486, or 120.5 when it is not a whole number. */
const hoursText = (hours: number) => String(Math.round(hours * 10) / 10);
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** Who acts next, and what they have to do, on one line where it fits. */
function NextStep({ step }: { step: Step }) {
  let [label, tone]: [string, Tone] = ["Ongoing", "muted"];
  let text = step.text;
  if (step.who !== "none") [label, tone] = WHO[step.who];
  else if (step.code === "done") [label, tone, text] = [step.text, "info", ""];
  else if (step.code === "ongoing") text = text.replace(/^Ongoing(\. )?/, "");
  else label = "Not started";
  return (
    <p>
      <strong
        className={
          tone === "brand" ? "font-semibold text-[var(--problem)]" : "font-semibold text-foreground"
        }
      >
        {label}
        {text && ":"}
      </strong>{" "}
      {text}
    </p>
  );
}

/** Start or complete everyone who is ready. Each student is checked again on the server and saved separately. */
function ReadyButton({
  kind,
  list,
  onDone,
}: {
  kind: "start" | "finish";
  list: Ready[];
  onDone: () => void;
}) {
  // The list as it was when the box opened, so a refresh behind it cannot change what was ticked.
  const [rows, setRows] = useState<Ready[] | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [done, setDone] = useState<number | null>(null);
  const [outcomes, setOutcomes] = useState<Outcome[] | null>(null);
  const start = kind === "start";
  const verb = start ? "Start" : "Complete";
  const chosen = (rows ?? []).filter((r) => picked.includes(r.placement_id));
  const close = () => {
    setRows(null);
    if (outcomes) onDone();
    setOutcomes(null);
  };
  return (
    <>
      {list.length > 0 && (
        <Button
          size="sm"
          onClick={() => {
            setRows(list);
            setPicked(list.map((r) => r.placement_id));
          }}
        >
          {verb} ready students ({list.length})
        </Button>
      )}
      <FormModal
        open={rows !== null && outcomes === null}
        onClose={close}
        confirmDiscard={false}
        title={start ? "Start internships" : "Complete internships"}
        description={
          start
            ? "The students you tick can then record attendance and submit journals."
            : "This certifies the hours and ends the internship of each student you tick. It cannot be undone."
        }
        tone={start ? "primary" : "danger"}
        submitLabel={`${verb} ${plural(chosen.length, "student")}`}
        busyLabel={`${done ?? 0} of ${chosen.length} done…`}
        busy={done !== null}
        submitDisabled={!chosen.length}
        onSubmit={async () => {
          if (done !== null) return;
          setDone(0);
          const result = await runEach(
            chosen,
            (r) => studentName({ name: r.student }),
            (r) => mutate(`/placements/${r.placement_id}/${kind}`, {}),
            setDone,
          );
          setDone(null);
          setOutcomes(result);
        }}
      >
        <label className="flex items-center gap-3 border-b border-border pb-2 text-sm font-medium">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            disabled={done !== null}
            checked={!!rows && chosen.length === rows.length}
            onChange={(e) =>
              setPicked(e.target.checked ? (rows ?? []).map((r) => r.placement_id) : [])
            }
          />
          Select everyone who is ready
        </label>
        <ul className="divide-y divide-border text-sm">
          {rows?.map((r) => (
            <li key={r.placement_id}>
              <label className="flex items-start gap-3 py-2">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 shrink-0 accent-primary"
                  disabled={done !== null}
                  checked={picked.includes(r.placement_id)}
                  onChange={(e) =>
                    setPicked((v) =>
                      e.target.checked
                        ? [...v, r.placement_id]
                        : v.filter((id) => id !== r.placement_id),
                    )
                  }
                />
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{studentName({ name: r.student })}</span>
                  <span className="block text-muted-foreground">{r.company}</span>
                </span>
                {!start && <span className="shrink-0 tabular-nums">{r.hours} hours</span>}
              </label>
            </li>
          ))}
        </ul>
      </FormModal>
      <ViewModal
        open={outcomes !== null}
        onClose={close}
        title={start ? "Internships started" : "Internships completed"}
      >
        {outcomes && <Outcomes list={outcomes} />}
      </ViewModal>
    </>
  );
}

/** Coordinator: every student once, with the next step and who has to do it. */
export function InternshipProgress() {
  const [data, setData] = useState<Data | null>(null);
  const { period, setPeriod, historyTerm, setHistoryTerm } = useTermChoice();
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [stations, setStations] = useState<Student | null>(null);
  const [selected, setSelected] = useState<Placement | null>(null);
  // Programs with station rotation (BSCRIM) also have a timetable and the Monday formation, one press away.
  const [hasRotation, setHasRotation] = useState(false);
  const [showRotation, setShowRotation] = useState(false);
  useEffect(() => {
    let active = true;
    void Promise.all(
      ["/rotation", "/formation"].map((path) =>
        api<{ applies: boolean }>(path).catch(() => ({ applies: false })),
      ),
    ).then((answers) => active && setHasRotation(answers.some((a) => a.applies)));
    return () => {
      active = false;
    };
  }, []);
  // Typing waits a moment before searching, so each key press does not start a request.
  useEffect(() => {
    const timer = setTimeout(() => {
      setTerm(search.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    let active = true;
    setError("");
    const params = new URLSearchParams({ page: String(page) });
    if (term) params.set("search", term);
    if (filter !== "all") params.set("show", filter);
    if (period === "history") params.set("period", "history");
    if (period === "history" && historyTerm) params.set("history_term_id", historyTerm);
    listApi<Data>(`/internship-progress?${params}`)
      .then((value) => {
        if (!active) return;
        // The last student of a filter can move on after an action: go back to a page that exists.
        if (page > value.last_page) setPage(value.last_page);
        else setData(value);
      })
      .catch((cause: Error) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, [page, revision, term, filter, period, historyTerm]);

  const refresh = () => setRevision((v) => v + 1);
  const counts = data?.counts;
  const remind = data?.remind;
  const waiting = remind
    ? [
        remind.records ? `${plural(remind.records, "attendance record")} to approve` : "",
        remind.evaluations ? `${plural(remind.evaluations, "evaluation")} to submit` : "",
      ]
        .filter(Boolean)
        .join(" and ")
    : "";
  return (
    <>
      <PageHeader
        title="Hours"
        subtitle="How many internship hours each student has finished."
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
            {data && !showRotation && (
              <>
                <ReadyButton kind="start" list={data.ready.start} onDone={refresh} />
                <ReadyButton kind="finish" list={data.ready.finish} onDone={refresh} />
                {remind && remind.supervisors > 0 && (
                  <ConfirmButton
                    title={`Remind ${plural(remind.supervisors, "supervisor")}?`}
                    description={`They have ${waiting}. Each one gets one notification in InternMatch, at most once a day.`}
                    confirmLabel="Send reminder"
                    success="Reminder sent"
                    onConfirm={() => mutate("/internship-progress/remind-supervisors", {})}
                    onDone={refresh}
                  >
                    <BellRing size={15} aria-hidden="true" />
                    Remind supervisors ({remind.supervisors})
                  </ConfirmButton>
                )}
                {remind && remind.supervisors === 0 && remind.reminded_today > 0 && (
                  <p className="text-sm text-muted-foreground">Supervisors were reminded today.</p>
                )}
                {hasRotation && (
                  <Button variant="outline" onClick={() => setShowRotation(true)}>
                    <Route size={15} aria-hidden="true" />
                    Rotation and formation
                  </Button>
                )}
              </>
            )}
          </>
        }
      />
      {showRotation && (
        <>
          <div className="mb-3">
            <Button size="sm" variant="outline" onClick={() => setShowRotation(false)}>
              <ArrowLeft size={15} aria-hidden="true" />
              Back to students
            </Button>
          </div>
          <RotationCard />
          <FormationCard />
        </>
      )}
      {!showRotation && (
        <>
          {error && (
            <p role="alert">
              {error} <Button onClick={refresh}>Try again</Button>
            </p>
          )}
          <ListToolbar
            tabs={
              <FilterTabs
                label="Show students"
                value={filter}
                onChange={(value) => {
                  setFilter(value as Filter);
                  setPage(1);
                }}
                options={[
                  ["all", "All", counts?.all],
                  ["you", "Your turn", counts?.you],
                  ["attention", "Needs attention", counts?.attention],
                  ["disputed", "Disputed attendance", counts?.disputed],
                ]}
              />
            }
            search={{
              value: search,
              onChange: setSearch,
              placeholder: "Search by student or company",
            }}
          />
          <Card>
            {!data ? (
              !error && (
                <p role="status" className="py-6 text-center text-sm text-muted-foreground">
                  Loading students…
                </p>
              )
            ) : !data.data.length ? (
              <p className="text-sm text-muted-foreground">
                {term || filter !== "all"
                  ? "No students match."
                  : "No internships in this term yet."}
              </p>
            ) : (
              <Table head={["Student", "Company", "Hours", ""]}>
                {data.data.map((s) => {
                  const main = s.placements.find((p) => p.id === s.main_id) ?? s.placements[0]!;
                  const name = studentName({ name: s.student });
                  const plan = s.progress.plan;
                  const required = s.progress.required_hours;
                  const finished = plan?.progress_text
                    ? Number(plan.rendered_hours)
                    : s.progress.completed_minutes / 60;
                  return (
                    <Row key={s.enrollment_id}>
                      <td>
                        <div>
                          <strong className="font-semibold">{name}</strong>
                        </div>
                      </td>
                      <td>
                        <div>
                          {main.host_establishment.name}
                          {s.placements.length > 1 && (
                            <p>
                              <button
                                type="button"
                                className="text-left font-medium text-primary hover:underline max-md:min-h-9"
                                onClick={() => setStations(s)}
                              >
                                See all {s.placements.length} placements
                                <span className="sr-only"> of {name}</span>
                              </button>
                            </p>
                          )}
                          {/* Someone who finished has no next step. */}
                          {s.step.code !== "done" && (
                            <div className="mt-0.5 text-sm text-muted-foreground">
                              <NextStep step={s.step} />
                            </div>
                          )}
                          {/* A warning is repeated only where the step does not already say what to do. */}
                          {(filter === "attention" || s.step.code === "ongoing") &&
                            s.progress.flags.map((f) => (
                              <p className="mt-1 text-xs text-muted-foreground" key={f.code}>
                                {f.description}
                              </p>
                            ))}
                        </div>
                      </td>
                      <td>
                        <div>
                          <p className="flex items-center gap-2 whitespace-nowrap tabular-nums">
                            {hoursText(finished)}
                            {required ? ` of ${required}` : " hours"}
                            {plan?.progress_text && plan.status !== "completed" && (
                              <span
                                title={
                                  plan.status === "on_track" && plan.projected_on
                                    ? `Finishes about ${shortDate(plan.projected_on)}`
                                    : undefined
                                }
                              >
                                <PlanBadge plan={plan} />
                              </span>
                            )}
                          </p>
                          {!!required && (
                            <span
                              aria-hidden="true"
                              className="mt-1.5 block h-1.5 w-44 max-w-full overflow-hidden rounded-full bg-border"
                            >
                              <span
                                className="block h-full rounded-full bg-success"
                                style={{ width: `${Math.min(100, (finished / required) * 100)}%` }}
                              />
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <div className="md:text-right">
                          <Button size="sm" variant="outline" onClick={() => setSelected(main)}>
                            Open records
                            <span className="sr-only"> of {name}</span>
                          </Button>
                        </div>
                      </td>
                    </Row>
                  );
                })}
              </Table>
            )}
          </Card>
          <ListPager
            page={page}
            lastPage={data?.last_page ?? 1}
            total={counts?.[filter]}
            perPage={30}
            noun="students"
            onPage={setPage}
          />
        </>
      )}
      {stations && !selected && (
        <ViewModal
          open
          size="lg"
          onClose={() => setStations(null)}
          title={studentName({ name: stations.student })}
          description={`${stations.placements.length} placements this term`}
        >
          <ul className="divide-y divide-border text-sm">
            {stations.placements.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{p.host_establishment.name}</span>
                  <span className="block text-muted-foreground">
                    {p.starts_on ? shortDate(p.starts_on) : "No start date"}
                    {p.ends_on ? ` to ${shortDate(p.ends_on)}` : ""}
                  </span>
                </span>
                <Pill>{p.status}</Pill>
                <Button size="sm" variant="outline" onClick={() => setSelected(p)}>
                  Open records
                  <span className="sr-only"> at {p.host_establishment.name}</span>
                </Button>
              </li>
            ))}
          </ul>
        </ViewModal>
      )}
      {selected && (
        <PlacementRecords
          key={selected.id}
          placement={selected}
          onClose={() => {
            setSelected(null);
            // Something may have been approved, certified or ended inside: show the new next step.
            refresh();
          }}
        />
      )}
    </>
  );
}
