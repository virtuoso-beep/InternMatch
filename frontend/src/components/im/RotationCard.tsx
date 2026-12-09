import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Download, Plus, Route, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { api, mutate, upload } from "@/lib/api";
import { Button, Card, ConfirmDialog, Modal, Pill, cx, downloadText } from "./ui";
import { Select } from "./Select";
import { inputClass, toFormError, type FormError } from "./formUtils";
import { PlanBadge, type HoursPlan } from "./HoursPlan";

type Locations = { male: string; female: string } | null;
type Station = { code: string; name: string | null; note?: string | null; locations: Locations };
type Week = {
  week_starts_on: string;
  cycle: number;
  cells: Record<string, string | null>;
  label?: string;
  current?: boolean;
  vacant?: string[];
};
type Platoon = { id: number; name: string; members: number; plan: HoursPlan | null };
type Student = {
  enrollment_id: number;
  name: string;
  student_number: string;
  sex: "male" | "female" | null;
  platoon_id: number | null;
  is_synthetic: boolean;
  plan: HoursPlan;
};
type Data = {
  applies: boolean;
  terms?: { id: number; label: string; is_synthetic: boolean }[];
  station_names?: Record<string, string>;
  station_locations?: Record<string, { male: string; female: string }>;
  term?: {
    id: number;
    label: string;
    required_hours: number | null;
    class_name: string | null;
    class_code: string | null;
    can_edit: boolean;
  };
  stations?: Station[];
  platoons?: Platoon[];
  weeks?: Week[];
  students?: Student[];
};
type Mode = "replace" | "append";

/** One colour per platoon, in platoon order, the same everywhere on the page. */
const COLORS = [
  "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-100",
  "bg-violet-100 text-violet-900 dark:bg-violet-950 dark:text-violet-100",
  "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-100",
  "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100",
  "bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-100",
  "bg-indigo-100 text-indigo-900 dark:bg-indigo-950 dark:text-indigo-100",
  "bg-teal-100 text-teal-900 dark:bg-teal-950 dark:text-teal-100",
  "bg-orange-100 text-orange-900 dark:bg-orange-950 dark:text-orange-100",
];
const color = (index: number) => COLORS[index % COLORS.length];

const STEPS = ["Dates", "Station order", "Starting stations", "Preview", "Save"];

const iso = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const addDays = (value: string, days: number) => {
  const date = new Date(`${value}T00:00:00`);
  date.setDate(date.getDate() + days);
  return iso(date);
};
const isMonday = (value: string) => !!value && new Date(`${value}T00:00:00`).getDay() === 1;
const errorList = (error: FormError | null) =>
  error ? [...(error.fields["weeks"] ?? []), ...(error.fields["platoons"] ?? [])] : [];

/** Internship progress (BSCRIM): the weekly station rotation of the batch's platoons. Hidden for other programs. */
export function RotationCard() {
  const [termId, setTermId] = useState("");
  const [data, setData] = useState<Data | null>(null);
  const [revision, setRevision] = useState(0);
  const [wizard, setWizard] = useState<Mode | null>(null);
  const [members, setMembers] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  useEffect(() => {
    let active = true;
    api<Data>(`/rotation${termId ? `?program_term_id=${termId}` : ""}`)
      .then((r) => active && setData(r))
      .catch(() => active && setData(null));
    return () => {
      active = false;
    };
  }, [termId, revision]);

  if (!data?.applies || !data.term) return null;
  const term = data.term;
  const platoons = data.platoons ?? [];
  const weeks = data.weeks ?? [];
  const stations = data.stations ?? [];
  const nameOf = (code: string | null) => stations.find((s) => s.code === code)?.name ?? code ?? "";
  const atRisk = platoons.filter((p) => p.plan?.status === "at_risk");
  const unassigned = (data.students ?? []).filter((s) => !s.platoon_id).length;
  const lastCycle = weeks.reduce((max, w) => Math.max(max, w.cycle), 0);

  return (
    <Card>
      <div className="flex flex-wrap items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand/10 text-brand">
          <Route size={18} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold">Station rotation</h2>
          <p className="text-sm text-muted-foreground">{term.label}</p>
          {(term.class_name || term.class_code) && (
            <p className="text-sm font-medium">
              Class {term.class_name}
              {term.class_code ? ` (${term.class_code})` : ""}
            </p>
          )}
        </div>
        {(data.terms?.length ?? 0) > 1 && (
          <Select
            aria-label="Batch"
            className="w-auto min-w-56"
            value={String(term.id)}
            onChange={(event) => setTermId(event.target.value)}
          >
            {data.terms?.map((t) => (
              <option key={t.id} value={String(t.id)}>
                {t.label}
                {t.is_synthetic ? " (test data)" : ""}
              </option>
            ))}
          </Select>
        )}
      </div>

      {term.can_edit && (
        <div className="mt-4 flex flex-wrap gap-2">
          {weeks.length === 0 ? (
            <Button onClick={() => setWizard("replace")}>Generate Rotation</Button>
          ) : (
            <>
              <Button onClick={() => setWizard("append")}>Add cycle {lastCycle + 1}</Button>
              <Button variant="outline" onClick={() => setWizard("replace")}>
                Regenerate
              </Button>
            </>
          )}
          <Button
            variant="outline"
            disabled={platoons.length === 0}
            onClick={() => setMembers(true)}
          >
            <Users size={15} aria-hidden="true" /> Platoon members
          </Button>
          {weeks.length > 0 && (
            <Button
              variant="ghost"
              onClick={() => {
                setDeleteError("");
                setDeleting(true);
              }}
            >
              <Trash2 size={15} aria-hidden="true" /> Delete rotation
            </Button>
          )}
        </div>
      )}

      {platoons.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {platoons.map((p, i) => (
            <span
              key={p.id}
              className={cx(
                "inline-flex items-center gap-2 rounded-lg px-2.5 py-1 text-xs font-semibold",
                color(i),
              )}
            >
              {p.name} · {p.members} {p.members === 1 ? "member" : "members"}
              {p.plan && <PlanBadge plan={p.plan} />}
            </span>
          ))}
          {unassigned > 0 && (
            <Pill tone="warn">
              {unassigned} {unassigned === 1 ? "intern" : "interns"} not in a platoon
            </Pill>
          )}
        </div>
      )}
      {atRisk.map((p) => (
        <p
          key={p.id}
          role="status"
          className="mt-3 rounded-lg border border-warn/30 bg-warn/10 p-3 text-sm"
        >
          {p.plan?.warning} (platoon average)
        </p>
      ))}

      {weeks.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          No rotation yet.
          {term.can_edit ? " Click Generate Rotation to create one." : ""}
        </p>
      ) : (
        <RotationGrid weeks={weeks} platoons={platoons.map((p) => p.name)} nameOf={nameOf} />
      )}

      {wizard && (
        <RotationWizard
          key={`${wizard}-${revision}`}
          mode={wizard}
          data={data}
          onClose={() => setWizard(null)}
          onSaved={(next) => {
            setData((current) => ({ ...current, ...next, applies: true }));
            setWizard(null);
            toast.success(wizard === "append" ? "Cycle added" : "Rotation saved");
          }}
        />
      )}
      {members && (
        <MembersModal
          data={data}
          onClose={() => setMembers(false)}
          onSaved={(next) => {
            setData((current) => ({ ...current, ...next, applies: true }));
            setMembers(false);
            toast.success("Platoon members saved");
          }}
        />
      )}
      <ConfirmDialog
        open={deleting}
        title="Delete the rotation?"
        description={`All ${weeks.length} weeks of the schedule are removed. Stations, platoons and platoon members stay. This cannot be undone.`}
        confirmLabel="Delete rotation"
        busy={busy}
        error={deleteError || undefined}
        onCancel={() => setDeleting(false)}
        onConfirm={async () => {
          setBusy(true);
          try {
            const next = await mutate<Data>(
              `/program-terms/${term.id}/rotation`,
              undefined,
              "DELETE",
            );
            setData((current) => ({ ...current, ...next, applies: true }));
            setDeleting(false);
            toast.success("Rotation deleted");
            setRevision((v) => v + 1);
          } catch (cause) {
            setDeleteError(toFormError(cause, "The rotation could not be deleted.").message);
          } finally {
            setBusy(false);
          }
        }}
      />
    </Card>
  );
}

/** Weeks as rows, platoons as columns, the current week highlighted, the Vacant station last. */
function RotationGrid({
  weeks,
  platoons,
  nameOf,
  onEdit,
  stations,
}: {
  weeks: Week[];
  platoons: string[];
  nameOf: (code: string | null) => string;
  onEdit?: (week: number, platoon: string, code: string) => void;
  stations?: string[];
}) {
  return (
    <div className="mt-4 overflow-x-auto rounded-lg border">
      <table className="w-full min-w-max border-collapse text-sm">
        <thead className="bg-muted/60 text-left text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="sticky left-0 bg-muted px-3 py-2 font-semibold">
              Week
            </th>
            {platoons.map((p, i) => (
              <th key={p} scope="col" className="px-2 py-2">
                <span className={cx("rounded px-1.5 py-0.5 font-semibold", color(i))}>{p}</span>
              </th>
            ))}
            <th scope="col" className="px-3 py-2 font-semibold">
              Vacant
            </th>
          </tr>
        </thead>
        <tbody>
          {weeks.map((week, w) => {
            const firstOfCycle = w === 0 || weeks[w - 1]?.cycle !== week.cycle;
            return (
              <tr
                key={week.week_starts_on}
                aria-current={week.current ? "date" : undefined}
                className={cx(
                  "border-t",
                  firstOfCycle && w > 0 && "border-t-2 border-t-foreground/20",
                  week.current && "bg-brand/5 outline-2 -outline-offset-2 outline-brand",
                )}
              >
                <th
                  scope="row"
                  className={cx(
                    "sticky left-0 px-3 py-2 text-left font-medium whitespace-nowrap",
                    week.current ? "bg-brand-soft" : "bg-card",
                  )}
                >
                  {week.label ?? week.week_starts_on}
                  <span className="block text-xs font-normal text-muted-foreground">
                    Cycle {week.cycle}
                    {week.current ? " · this week" : ""}
                  </span>
                </th>
                {platoons.map((p, i) => {
                  const code = week.cells[p] ?? null;
                  return (
                    <td key={p} className="px-2 py-1.5">
                      {onEdit && stations ? (
                        <select
                          aria-label={`${week.label ?? week.week_starts_on}, ${p}`}
                          value={code ?? ""}
                          onChange={(event) => onEdit(w, p, event.target.value)}
                          className={cx(
                            "w-full min-w-20 rounded-md border border-input px-1.5 py-1 text-xs font-semibold",
                            color(i),
                          )}
                        >
                          <option value="">None</option>
                          {code && !stations.includes(code) && <option value={code}>{code}</option>}
                          {stations.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span
                          title={nameOf(code)}
                          className={cx(
                            "block rounded-md px-2 py-1 text-center text-xs font-semibold",
                            color(i),
                          )}
                        >
                          {code ?? "None"}
                        </span>
                      )}
                    </td>
                  );
                })}
                <td className="px-3 py-1.5 text-xs font-semibold text-brand">
                  {week.vacant?.length ? week.vacant.join(", ") : "None"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Generate Rotation: Dates, Station order, Starting stations (or an Excel file), Preview, Save. */
function RotationWizard({
  mode,
  data,
  onClose,
  onSaved,
}: {
  mode: Mode;
  data: Data;
  onClose: () => void;
  onSaved: (data: Data) => void;
}) {
  const term = data.term!;
  const saved = data.weeks ?? [];
  const known = data.station_names ?? {};
  const knownLocations = data.station_locations ?? {};
  const [step, setStep] = useState(0);
  const [source, setSource] = useState<"generate" | "import">("generate");
  const last = saved[saved.length - 1];
  const [startsOn, setStartsOn] = useState(
    mode === "append" && last ? addDays(last.week_starts_on, 7) : "",
  );
  const [stations, setStations] = useState<Station[]>(
    (data.stations ?? []).map((s) => ({
      code: s.code,
      name: s.name,
      note: s.note ?? null,
      locations: s.locations,
    })),
  );
  const [weekCount, setWeekCount] = useState(
    String(data.stations?.length || Object.keys(known).length || ""),
  );
  const [platoonText, setPlatoonText] = useState(
    (data.platoons ?? []).map((p) => p.name).join(", "),
  );
  const platoons = useMemo(
    () =>
      Array.from(
        new Set(
          platoonText
            .split(/[,\n]/)
            .map((p) => p.trim().toUpperCase())
            .filter(Boolean),
        ),
      ),
    [platoonText],
  );
  const codes = stations.map((s) => s.code.trim().toUpperCase()).filter(Boolean);
  // Adding a cycle continues from the last saved week: each platoon moves one station forward.
  const [starts, setStarts] = useState<Record<string, string>>(() => {
    if (mode !== "append" || !last) return {};
    const order = (data.stations ?? []).map((s) => s.code);
    return Object.fromEntries(
      Object.entries(last.cells).map(([p, code]) => [
        p,
        code ? (order[(order.indexOf(code) + 1) % order.length] ?? "") : "",
      ]),
    );
  });
  const [file, setFile] = useState<File | null>(null);
  const [weeks, setWeeks] = useState<Week[]>([]);
  const [issues, setIssues] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const [importedPlatoons, setImportedPlatoons] = useState<string[] | null>(null);
  const usedPlatoons = source === "import" && importedPlatoons ? importedPlatoons : platoons;
  const firstCycle = mode === "append" ? saved.reduce((m, w) => Math.max(m, w.cycle), 0) + 1 : 1;

  const stationBody = stations
    .filter((s) => s.code.trim())
    .map((s) => ({
      code: s.code.trim().toUpperCase(),
      name: s.name?.trim() || null,
      note: s.note?.trim() || null,
      locations: s.locations,
    }));

  const problems: string[] = (() => {
    if (step === 0) {
      if (source === "generate" && !isMonday(startsOn))
        return ["Choose a Monday as the first day."];
      if (source === "generate" && !(Number(weekCount) >= 1 && Number(weekCount) <= 60))
        return ["Enter 1 to 60 weeks."];
      if (mode === "append" && last && startsOn <= last.week_starts_on)
        return [`The new cycle must start after ${last.label ?? last.week_starts_on}.`];
    }
    if (step === 1) {
      if (codes.length === 0) return ["Add at least one station."];
      if (new Set(codes).size !== codes.length) return ["Each station code can be used once."];
    }
    if (step === 2) {
      if (source === "import") return file ? [] : ["Choose the Excel file."];
      if (platoons.length === 0) return ["Type the platoon names."];
      if (platoons.length > codes.length) return ["There are more platoons than stations."];
      const missing = platoons.filter((p) => !starts[p]);
      if (missing.length) return [`Choose a starting station for ${missing.join(", ")}.`];
    }
    return [];
  })();

  const fail = (cause: unknown, fallback: string) => {
    const e = toFormError(cause, fallback);
    setError(e);
    const list = Object.values(e.fields).flat();
    if (list.length) setIssues(list);
  };

  const buildPreview = async () => {
    setBusy(true);
    setError(null);
    try {
      if (source === "import" && file) {
        const form = new FormData();
        form.append("file", file);
        form.append("stations", JSON.stringify(stationBody));
        const r = await upload<{ platoons: string[]; weeks: Week[]; issues: string[] }>(
          `/program-terms/${term.id}/rotation/import`,
          form,
        );
        setImportedPlatoons(r.platoons);
        setWeeks(r.weeks);
        setIssues(r.issues);
      } else {
        const r = await mutate<{ weeks: Week[]; issues: string[] }>(
          `/program-terms/${term.id}/rotation/preview`,
          {
            stations: stationBody,
            platoons,
            starts_on: startsOn,
            week_count: Number(weekCount),
            first_cycle: firstCycle,
            starts,
          },
        );
        setWeeks(r.weeks);
        setIssues(r.issues);
      }
      setStep(3);
    } catch (cause) {
      fail(cause, "The preview could not be made.");
    } finally {
      setBusy(false);
    }
  };

  const recheck = async (next: Week[]) => {
    try {
      const r = await mutate<{ weeks: Week[]; issues: string[] }>(
        `/program-terms/${term.id}/rotation/preview`,
        {
          stations: stationBody,
          platoons: usedPlatoons,
          weeks: next.map((w) => ({
            week_starts_on: w.week_starts_on,
            cycle: w.cycle,
            cells: w.cells,
          })),
        },
      );
      setWeeks(r.weeks);
      setIssues(r.issues);
    } catch (cause) {
      fail(cause, "The schedule could not be checked.");
    }
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await mutate<Data>(
        `/program-terms/${term.id}/rotation`,
        {
          mode,
          stations: stationBody,
          platoons: usedPlatoons,
          weeks: weeks.map((w) => ({
            week_starts_on: w.week_starts_on,
            cycle: w.cycle,
            cells: w.cells,
          })),
        },
        "PUT",
      );
      onSaved(next);
    } catch (cause) {
      fail(cause, "The rotation could not be saved.");
      setStep(3);
    } finally {
      setBusy(false);
    }
  };

  const next = () => {
    setError(null);
    if (step === 2) void buildPreview();
    else if (step === 3) setStep(4);
    else setStep(step + 1);
  };
  const setStation = (i: number, change: Partial<Station>) =>
    setStations((list) => list.map((s, j) => (j === i ? { ...s, ...change } : s)));
  const move = (i: number, by: number) =>
    setStations((list) => {
      const copy = [...list];
      const [item] = copy.splice(i, 1);
      copy.splice(i + by, 0, item!);
      return copy;
    });

  const helper = [
    mode === "append"
      ? "The new cycle starts the week after the last saved week. Each cycle has one week per station."
      : "Pick the Monday the rotation starts and how many weeks it runs. Duty days follow the batch's Hours and duty settings.",
    "List the stations in the order platoons move through them. Each week, every platoon goes to the next station and wraps around to the first.",
    source === "import"
      ? "Row 1: Week, then one column per platoon. Each row below: the week's Monday, then the station code for each platoon."
      : mode === "append"
        ? "Filled in to continue from the last saved week. Change any starting station if needed."
        : "Type the platoon names, then pick where each platoon is in the first week. A station with no platoon is shown as Vacant.",
    "Check every week. You can change any cell; problems are listed above the table and are never fixed for you.",
    mode === "replace" && saved.length
      ? `Saving replaces the current ${saved.length}-week rotation. Platoon members stay.`
      : "Saving adds these weeks to the batch's rotation.",
  ][step];

  return (
    <Modal
      open
      size="xl"
      onClose={onClose}
      dismissible={!busy}
      title={mode === "append" ? "Add a rotation cycle" : "Generate Rotation"}
      description={`Step ${step + 1} of 5: ${STEPS[step]}`}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => (step === 0 ? onClose() : setStep(step === 4 ? 3 : step - 1))}
          >
            {step === 0 ? "Cancel" : "Back"}
          </Button>
          {step < 4 ? (
            <Button
              disabled={busy || problems.length > 0 || (step === 3 && issues.length > 0)}
              onClick={next}
            >
              {busy ? "Working…" : step === 2 ? "Preview" : "Next"}
            </Button>
          ) : (
            <Button disabled={busy} onClick={() => void save()}>
              {busy ? "Saving…" : mode === "append" ? "Add cycle" : "Save rotation"}
            </Button>
          )}
        </div>
      }
    >
      <ol className="mb-4 flex flex-wrap gap-1.5 text-xs" aria-label="Steps">
        {STEPS.map((name, i) => (
          <li
            key={name}
            aria-current={i === step ? "step" : undefined}
            className={cx(
              "rounded-full px-2.5 py-1 font-semibold",
              i === step
                ? "bg-brand text-brand-foreground"
                : i < step
                  ? "bg-brand-soft text-brand"
                  : "bg-muted text-muted-foreground",
            )}
          >
            {i + 1}. {name}
          </li>
        ))}
      </ol>
      <p className="mb-4 text-sm text-muted-foreground">{helper}</p>

      {step === 0 && (
        <div className="space-y-4">
          {mode === "replace" && (
            <fieldset className="flex flex-wrap gap-4 text-sm">
              <legend className="mb-1 font-medium">How to build it</legend>
              {(
                [
                  ["generate", "Generate from a start date"],
                  ["import", "Import from Excel"],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="source"
                    checked={source === value}
                    onChange={() => setSource(value)}
                  />
                  {label}
                </label>
              ))}
            </fieldset>
          )}
          {source === "generate" && (
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-medium">
                First day (a Monday)
                <input
                  type="date"
                  className={cx(inputClass, "mt-1")}
                  value={startsOn}
                  onChange={(event) => setStartsOn(event.target.value)}
                />
              </label>
              <label className="block text-sm font-medium">
                Number of weeks
                <input
                  type="number"
                  min={1}
                  max={60}
                  className={cx(inputClass, "mt-1")}
                  value={weekCount}
                  onChange={(event) => setWeekCount(event.target.value)}
                />
              </label>
            </div>
          )}
        </div>
      )}

      {step === 1 && (
        <div className="space-y-2">
          {stations.length === 0 && Object.keys(known).length > 0 && (
            <Button
              variant="outline"
              onClick={() =>
                setStations(
                  Object.entries(known).map(([code, name]) => ({
                    code,
                    name,
                    locations: knownLocations[code] ?? null,
                  })),
                )
              }
            >
              Fill in the {Object.keys(known).length} known stations
            </Button>
          )}
          {stations.map((s, i) => (
            <div key={i} className="rounded-lg border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="w-6 text-sm font-semibold text-muted-foreground">{i + 1}.</span>
                <input
                  aria-label={`Station ${i + 1} code`}
                  placeholder="Code"
                  className={cx(inputClass, "max-w-28 shrink-0 uppercase")}
                  value={s.code}
                  onChange={(event) => {
                    const code = event.target.value.toUpperCase();
                    setStation(i, {
                      code,
                      ...(!s.name && known[code] ? { name: known[code] } : {}),
                      ...(!s.locations && knownLocations[code]
                        ? { locations: knownLocations[code] }
                        : {}),
                    });
                  }}
                />
                <input
                  aria-label={`Station ${i + 1} full name`}
                  placeholder="Full name"
                  className={cx(inputClass, "min-w-48 flex-1")}
                  value={s.name ?? ""}
                  onChange={(event) => setStation(i, { name: event.target.value })}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label="Move up"
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp size={15} aria-hidden="true" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label="Move down"
                  disabled={i === stations.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown size={15} aria-hidden="true" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label="Remove station"
                  onClick={() => setStations((list) => list.filter((_, j) => j !== i))}
                >
                  <Trash2 size={15} aria-hidden="true" />
                </Button>
              </div>
              <label className="mt-2 flex items-center gap-2 pl-8 text-sm">
                <input
                  type="checkbox"
                  checked={!!s.locations}
                  onChange={(event) =>
                    setStation(i, {
                      locations: event.target.checked
                        ? (knownLocations[s.code] ?? { male: "", female: "" })
                        : null,
                    })
                  }
                />
                Split by sex (male and female interns go to different places)
              </label>
              {s.locations && (
                <div className="mt-2 grid gap-2 pl-8 sm:grid-cols-2">
                  <input
                    aria-label="Place for male interns"
                    placeholder="Place for male interns"
                    className={inputClass}
                    value={s.locations.male}
                    onChange={(event) =>
                      setStation(i, { locations: { ...s.locations!, male: event.target.value } })
                    }
                  />
                  <input
                    aria-label="Place for female interns"
                    placeholder="Place for female interns"
                    className={inputClass}
                    value={s.locations.female}
                    onChange={(event) =>
                      setStation(i, { locations: { ...s.locations!, female: event.target.value } })
                    }
                  />
                </div>
              )}
            </div>
          ))}
          <Button
            variant="outline"
            onClick={() =>
              setStations((list) => [...list, { code: "", name: null, locations: null }])
            }
          >
            <Plus size={15} aria-hidden="true" /> Add station
          </Button>
        </div>
      )}

      {step === 2 && source === "generate" && (
        <div className="space-y-4">
          <label className="block text-sm font-medium">
            Platoons (separate with commas)
            <textarea
              rows={2}
              className={cx(inputClass, "mt-1 uppercase")}
              placeholder="For example: ALPHA, BRAVO, CHARLIE"
              value={platoonText}
              onChange={(event) => setPlatoonText(event.target.value)}
            />
          </label>
          <div className="grid gap-2 sm:grid-cols-2">
            {platoons.map((p, i) => (
              <label key={p} className="flex items-center gap-2 text-sm">
                <span
                  className={cx(
                    "w-24 rounded px-2 py-1 text-center text-xs font-semibold",
                    color(i),
                  )}
                >
                  {p}
                </span>
                <select
                  aria-label={`${p} starting station`}
                  className={cx(inputClass, "flex-1")}
                  value={starts[p] ?? ""}
                  onChange={(event) => setStarts((all) => ({ ...all, [p]: event.target.value }))}
                >
                  <option value="">Choose a station</option>
                  {codes.map((code) => (
                    <option key={code} value={code}>
                      {code}
                      {stations.find((s) => s.code.toUpperCase() === code)?.name
                        ? ` - ${stations.find((s) => s.code.toUpperCase() === code)?.name}`
                        : ""}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </div>
      )}

      {step === 2 && source === "import" && (
        <div className="space-y-3">
          <Button
            variant="outline"
            onClick={() =>
              downloadText(
                "rotation-template.csv",
                `Week,${platoons.length ? platoons.join(",") : "PLATOON 1,PLATOON 2"}\n${startsOn || "2026-10-26"},${codes.slice(0, Math.max(1, platoons.length || 2)).join(",")}\n`,
                "text/csv",
              )
            }
          >
            <Download size={15} aria-hidden="true" /> Download template
          </Button>
          <label className="block text-sm font-medium">
            Excel or CSV file
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              className={cx(inputClass, "mt-1")}
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
          </label>
        </div>
      )}

      {step >= 3 && (
        <>
          {issues.length > 0 ? (
            <div
              role="alert"
              className="mb-3 rounded-lg border border-brand/30 bg-brand-soft p-3 text-sm"
            >
              <p className="font-semibold">Fix these before saving:</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {issues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p role="status" className="mb-3 text-sm font-medium text-success">
              No problems found: one platoon per station each week, and every platoon visits each
              station once per cycle.
            </p>
          )}
          {step === 4 && (
            <p className="mb-3 rounded-lg border p-3 text-sm">
              {weeks.length} weeks · {usedPlatoons.length} platoons · {codes.length} stations
              {weeks[0] && weeks[weeks.length - 1]
                ? ` · ${weeks[0].label} to ${weeks[weeks.length - 1]?.label}`
                : ""}
            </p>
          )}
          <RotationGrid
            weeks={weeks}
            platoons={usedPlatoons}
            nameOf={(code) => stations.find((s) => s.code === code)?.name ?? code ?? ""}
            stations={codes}
            {...(step === 3
              ? {
                  onEdit: (w: number, p: string, code: string) => {
                    const edited = weeks.map((week, i) =>
                      i === w ? { ...week, cells: { ...week.cells, [p]: code || null } } : week,
                    );
                    setWeeks(edited);
                    void recheck(edited);
                  },
                }
              : {})}
          />
        </>
      )}
      {(error?.message || problems.length > 0) && step !== 3 && (
        <p role="alert" className="mt-3 text-sm text-brand">
          {problems[0] ??
            (errorList(error).length ? "Fix the problems listed above." : error?.message)}
        </p>
      )}
    </Modal>
  );
}

/** Which platoon each intern is in, and the intern's sex for places split by sex (the jail dormitories). */
function MembersModal({
  data,
  onClose,
  onSaved,
}: {
  data: Data;
  onClose: () => void;
  onSaved: (data: Data) => void;
}) {
  const term = data.term!;
  const platoons = data.platoons ?? [];
  const students = data.students ?? [];
  const [draft, setDraft] = useState(() =>
    Object.fromEntries(
      students.map((s) => [s.enrollment_id, { platoon_id: s.platoon_id, sex: s.sex }]),
    ),
  );
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const shown = students.filter((s) =>
    `${s.name} ${s.student_number}`.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const changed = students.filter(
    (s) =>
      draft[s.enrollment_id]?.platoon_id !== s.platoon_id || draft[s.enrollment_id]?.sex !== s.sex,
  );

  return (
    <Modal
      open
      size="xl"
      onClose={onClose}
      dismissible={!busy}
      isDirty={() => changed.length > 0}
      title="Platoon members"
      description="Put each intern in a platoon. Sex decides the place at stations split by sex, such as the jail dormitories."
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <span className="text-sm text-muted-foreground">
            {changed.length} {changed.length === 1 ? "change" : "changes"}
          </span>
          <div className="flex gap-2">
            <Button variant="outline" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button
              disabled={busy || changed.length === 0}
              onClick={async () => {
                setBusy(true);
                setError("");
                try {
                  const next = await mutate<Data>(
                    `/program-terms/${term.id}/rotation/members`,
                    {
                      members: changed.map((s) => ({
                        enrollment_id: s.enrollment_id,
                        ...draft[s.enrollment_id],
                      })),
                    },
                    "PUT",
                  );
                  onSaved(next);
                } catch (cause) {
                  setError(toFormError(cause, "Members could not be saved.").message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? "Saving…" : "Save members"}
            </Button>
          </div>
        </div>
      }
    >
      <input
        type="search"
        aria-label="Search interns"
        placeholder="Search name or student number"
        className={cx(inputClass, "mb-3")}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {error && (
        <p role="alert" className="mb-3 text-sm text-brand">
          {error}
        </p>
      )}
      <div className="max-h-[55vh] overflow-y-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-muted text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Intern</th>
              <th className="px-3 py-2">Hours</th>
              <th className="px-3 py-2">Sex</th>
              <th className="px-3 py-2">Platoon</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((s) => (
              <tr key={s.enrollment_id} className="border-t">
                <td className="px-3 py-2">
                  <span className="font-medium">{s.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {s.student_number}
                    {s.is_synthetic ? " · test data" : ""}
                  </span>
                </td>
                <td className="px-3 py-2">
                  <PlanBadge plan={s.plan} />
                  <span className="block text-xs tabular-nums text-muted-foreground">
                    {s.plan.progress_text}
                  </span>
                </td>
                <td className="px-3 py-2">
                  <select
                    aria-label={`${s.name} sex`}
                    className={cx(inputClass, "max-w-28")}
                    value={draft[s.enrollment_id]?.sex ?? ""}
                    onChange={(event) =>
                      setDraft((all) => ({
                        ...all,
                        [s.enrollment_id]: {
                          platoon_id: all[s.enrollment_id]?.platoon_id ?? null,
                          sex: (event.target.value || null) as Student["sex"],
                        },
                      }))
                    }
                  >
                    <option value="">Not set</option>
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                  </select>
                </td>
                <td className="px-3 py-2">
                  <select
                    aria-label={`${s.name} platoon`}
                    className={cx(inputClass, "max-w-32")}
                    value={draft[s.enrollment_id]?.platoon_id ?? ""}
                    onChange={(event) =>
                      setDraft((all) => ({
                        ...all,
                        [s.enrollment_id]: {
                          sex: all[s.enrollment_id]?.sex ?? null,
                          platoon_id: event.target.value ? Number(event.target.value) : null,
                        },
                      }))
                    }
                  >
                    <option value="">None</option>
                    {platoons.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
