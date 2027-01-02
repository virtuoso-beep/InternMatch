import { useCallback, useEffect, useState } from "react";
import { CalendarPlus } from "lucide-react";
import { toast } from "sonner";
import { api, mutate } from "@/lib/api";
import { Button, FormField, FormGrid, FormModal, Pill, ViewModal } from "./ui";
import { EmptyState, LoadingBlock } from "./ds";
import { Select } from "./Select";
import { inputClass, selectClass, toFormError, type FormError } from "./formUtils";
import { useIncludeSynthetic } from "./useIncludeSynthetic";

type Batch = {
  id: number;
  program_id: number;
  program_code: string;
  is_active: boolean;
  students: number;
};
type Semester = {
  id: number;
  academic_year: string;
  semester: string;
  label: string;
  starts_on: string | null;
  ends_on: string | null;
  is_active: boolean;
  ended: boolean;
  /** No exact dates were typed: the usual months are used and shown as months only. */
  dates_approximate?: boolean;
  batches: Batch[];
};
type Program = { id: number; code: string; name: string };
type Data = { programs: Program[]; data: Semester[] };

const SEMESTERS = [
  { value: "1st", label: "1st Semester" },
  { value: "2nd", label: "2nd Semester" },
  { value: "Summer", label: "Summer" },
];
const dateText = (iso: string | null) =>
  iso
    ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-PH", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "—";

/** "Manage semesters" (opened from Add student): the semester table in a window, no sidebar page. */
export function SemesterManagerDialog({ onClose }: { onClose: () => void }) {
  return (
    <ViewModal open onClose={onClose} size="xl" title="Semesters">
      <SemesterManagement />
    </ViewModal>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
type DateParts = { month: string; day: string; year: string };
const daysIn = (year: string, month: string) => new Date(Number(year), Number(month), 0).getDate();
/** A stored date as month / day / year boxes; the day is left empty when the dates are months only. */
const toParts = (iso: string | null | undefined, withDay: boolean): DateParts => {
  const m = iso ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso) : null;
  return m
    ? { year: m[1] ?? "", month: String(Number(m[2])), day: withDay ? String(Number(m[3])) : "" }
    : { month: "", day: "", year: "" };
};
/** The date to send: no day = the 1st (start) or the last day of the month (end). */
const fromParts = (p: DateParts, isEnd: boolean): string | null => {
  if (!p.month || !p.year) return null;
  const day = p.day ? Number(p.day) : isEnd ? daysIn(p.year, p.month) : 1;
  return `${p.year}-${p.month.padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};
const partProblems = (name: string, p: DateParts): string[] => {
  if (!p.month && !p.day && !p.year) return [];
  if (!p.month) return [`Choose the ${name} month.`];
  if (!p.year) return [`Choose the ${name} year.`];
  if (p.day && Number(p.day) > daysIn(p.year, p.month))
    return [`${MONTHS[Number(p.month) - 1]} ${p.year} has only ${daysIn(p.year, p.month)} days.`];
  return [];
};

const monthText = (iso: string | null) =>
  iso
    ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-PH", { month: "short", year: "numeric" })
    : "—";

/**
 * Semesters & batches: one table of the semesters (with their batches) of the environment in use. Test data
 * switch on = test semesters only, off = real semesters only. Add, edit, turn on or off. Nothing is deleted.
 */
function SemesterManagement() {
  const [includeTest] = useIncludeSynthetic();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Semester | "new" | null>(null);
  const [toggling, setToggling] = useState<
    { kind: "semester"; item: Semester } | { kind: "batch"; item: Batch; semester: Semester } | null
  >(null);
  const [adding, setAdding] = useState<Semester | null>(null);

  const load = useCallback(() => {
    setError(null);
    api<Data>("/semesters")
      .then(setData)
      .catch((cause: Error) => setError(cause.message));
  }, []);
  useEffect(() => {
    load();
  }, [load, includeTest]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {includeTest
            ? "Test data is on: test semesters only. Real semesters are not shown or changed."
            : "Real semesters only. Test semesters are not shown or changed."}
        </p>
        <Button size="sm" onClick={() => setEditing("new")}>
          <CalendarPlus size={16} aria-hidden="true" />
          Add semester
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {!data && !error && <LoadingBlock label="Loading semesters" />}
      {data && data.data.length === 0 && (
        <EmptyState
          title="No semester yet"
          description="Add the first semester. Its batches appear in Add student, filters and reports right away."
        />
      )}
      {data && data.data.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-border bg-card">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b text-left text-xs font-semibold text-muted-foreground">
                <th scope="col" className="px-4 py-2.5">
                  Academic year
                </th>
                <th scope="col" className="px-4 py-2.5">
                  Semester
                </th>
                <th scope="col" className="px-4 py-2.5">
                  Dates
                </th>
                <th scope="col" className="px-4 py-2.5">
                  Status
                </th>
                <th scope="col" className="px-4 py-2.5">
                  Batches (program · students)
                </th>
                <th scope="col" className="px-4 py-2.5">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.data.map((s) => {
                const missing = data.programs.filter(
                  (p) => !s.batches.some((b) => b.program_id === p.id),
                );
                return (
                  <tr key={s.id} className="border-b last:border-0 align-top">
                    <td className="px-4 py-3 font-medium">
                      AY {s.academic_year.replace("-", "–")}
                    </td>
                    <td className="px-4 py-3">
                      {SEMESTERS.find((x) => x.value === s.semester)?.label ?? s.semester}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {s.dates_approximate
                        ? `${monthText(s.starts_on)} – ${monthText(s.ends_on)}`
                        : `${dateText(s.starts_on)} – ${dateText(s.ends_on)}`}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col items-start gap-1.5">
                        <Pill tone={s.is_active ? "success" : "muted"}>
                          {s.is_active ? "On" : s.ended ? "Ended" : "Off"}
                        </Pill>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setToggling({ kind: "semester", item: s })}
                        >
                          {s.is_active ? "Turn off" : "Turn on"}
                        </Button>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <ul className="space-y-1.5">
                        {s.batches.map((b) => (
                          <li key={b.id} className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{b.program_code}</span>
                            <span className="text-muted-foreground">
                              {b.students} {b.students === 1 ? "student" : "students"}
                            </span>
                            <Pill tone={b.is_active ? "success" : "muted"}>
                              {b.is_active ? "On" : "Off"}
                            </Pill>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setToggling({ kind: "batch", item: b, semester: s })}
                            >
                              {b.is_active ? "Turn off" : "Turn on"}
                            </Button>
                          </li>
                        ))}
                        {s.batches.length === 0 && (
                          <li className="text-muted-foreground">No batch yet</li>
                        )}
                      </ul>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button size="sm" variant="outline" onClick={() => setEditing(s)}>
                          Edit
                        </Button>
                        {missing.length > 0 && (
                          <Button size="sm" variant="outline" onClick={() => setAdding(s)}>
                            Add batch
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {editing && data && (
        <SemesterForm
          semester={editing === "new" ? null : editing}
          programs={data.programs}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
      {adding && data && (
        <BatchForm
          semester={adding}
          programs={data.programs.filter((p) => !adding.batches.some((b) => b.program_id === p.id))}
          onClose={() => setAdding(null)}
          onSaved={() => {
            setAdding(null);
            load();
          }}
        />
      )}
      {toggling && (
        <ToggleDialog
          target={toggling}
          onClose={() => setToggling(null)}
          onSaved={() => {
            setToggling(null);
            load();
          }}
        />
      )}
    </div>
  );
}

export function SemesterForm({
  semester,
  programs,
  onClose,
  onSaved,
}: {
  semester: Semester | null;
  /** Programs to create batches for. Empty: no batch question (Add student creates the batch itself). */
  programs: Program[];
  onClose: () => void;
  onSaved: (id?: number) => void;
}) {
  const year = new Date().getFullYear();
  const [value, setValue] = useState({
    academic_year: semester?.academic_year ?? `${year}-${year + 1}`,
    semester:
      semester && SEMESTERS.some((s) => s.value === semester.semester) ? semester.semester : "1st",
  });
  // Month and year are enough; the day is optional (without it the dates are shown as months only).
  const [start, setStart] = useState<DateParts>(() =>
    toParts(semester?.starts_on, !semester?.dates_approximate),
  );
  const [end, setEnd] = useState<DateParts>(() =>
    toParts(semester?.ends_on, !semester?.dates_approximate),
  );
  const [programIds, setProgramIds] = useState<number[]>(programs.map((p) => p.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  // Semesters that already exist in this environment: no duplicates, shown before saving.
  const [existing, setExisting] = useState<Semester[]>([]);
  useEffect(() => {
    api<Data>("/semesters")
      .then((result) => setExisting(result.data))
      .catch(() => setExisting([]));
  }, []);
  const taken = (semesterValue: string) =>
    existing.some(
      (s) =>
        s.id !== semester?.id &&
        s.academic_year === value.academic_year &&
        s.semester === semesterValue,
    );

  // Checked while typing, so the button only works when the details are right.
  const problems: string[] = [];
  if (taken(value.semester))
    problems.push(
      `AY ${value.academic_year.replace("-", "–")} · ${SEMESTERS.find((x) => x.value === value.semester)?.label ?? value.semester} already exists. Pick it in the Term box instead.`,
    );
  const match = /^(\d{4})-(\d{4})$/.exec(value.academic_year);
  if (!match) problems.push("Type the academic year like 2026-2027.");
  else if (Number(match[2]) !== Number(match[1]) + 1)
    problems.push("The second year must be the next year, like 2026-2027.");
  const years = match ? [match[1] ?? "", match[2] ?? ""] : [];
  problems.push(...partProblems("start", start), ...partProblems("end", end));
  const startsOn = fromParts(start, false);
  const endsOn = fromParts(end, true);
  if (startsOn && endsOn && endsOn <= startsOn)
    problems.push("The end date must be after the start date.");

  return (
    <FormModal
      open
      size="md"
      onClose={onClose}
      title={semester ? `Edit ${semester.label}` : "Add semester"}
      description={
        semester
          ? "Students and their records stay in this semester. Only the details below change."
          : "Old or new: any academic year can be added. Dates are optional. A semester that already ended starts as Ended."
      }
      submitLabel={semester ? "Save changes" : "Add semester"}
      busy={busy}
      submitDisabled={problems.length > 0}
      error={error}
      onSubmit={async () => {
        if (problems.length) return;
        setBusy(true);
        setError(null);
        try {
          // Empty dates are left out: the usual months are used, shown as months only.
          const body = {
            ...value,
            starts_on: startsOn,
            ends_on: endsOn,
            exact_days: Boolean(start.day && end.day),
          };
          if (semester) {
            await mutate(`/semesters/${semester.id}`, body, "PUT");
            toast.success("Semester saved");
            onSaved(semester.id);
          } else {
            const created = await mutate<{ data: { id: number } }>("/semesters", {
              ...body,
              program_ids: programIds,
            });
            toast.success("Semester added");
            onSaved(created.data.id);
          }
        } catch (cause) {
          setError(toFormError(cause, "Could not save the semester. Please check the details."));
        } finally {
          setBusy(false);
        }
      }}
    >
      <FormGrid>
        <FormField label="Academic year" required helper="For example 2026-2027.">
          <input
            name="academic_year"
            required
            inputMode="numeric"
            maxLength={9}
            className={inputClass}
            value={value.academic_year}
            onChange={(e) =>
              setValue((v) => ({ ...v, academic_year: e.target.value.replace(/[^\d-]/g, "") }))
            }
          />
        </FormField>
        <FormField label="Semester" required>
          <Select
            name="semester"
            className={selectClass}
            value={value.semester}
            onChange={(e) => setValue((v) => ({ ...v, semester: e.target.value }))}
          >
            {SEMESTERS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
                {taken(s.value) ? " · already added" : ""}
              </option>
            ))}
          </Select>
        </FormField>
        <DatePartsField label="Start (optional)" value={start} years={years} onChange={setStart} />
        <DatePartsField label="End (optional)" value={end} years={years} onChange={setEnd} />
        {!semester && programs.length > 0 && (
          <fieldset className="sm:col-span-2">
            <legend className="text-sm font-medium">Batches to create</legend>
            <div className="mt-2 flex flex-wrap gap-4">
              {programs.map((p) => (
                <label key={p.id} className="inline-flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={programIds.includes(p.id)}
                    onChange={(e) =>
                      setProgramIds((ids) =>
                        e.target.checked ? [...ids, p.id] : ids.filter((id) => id !== p.id),
                      )
                    }
                  />
                  {p.code}
                </label>
              ))}
            </div>
          </fieldset>
        )}
      </FormGrid>
      {problems.length > 0 && (
        <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
          <p className="font-medium">Before you can save:</p>
          <ul className="mt-1 list-disc pl-5 text-muted-foreground">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
    </FormModal>
  );
}

function BatchForm({
  semester,
  programs,
  onClose,
  onSaved,
}: {
  semester: Semester;
  programs: Program[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [program, setProgram] = useState(programs[0] ? String(programs[0].id) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  return (
    <FormModal
      open
      size="sm"
      onClose={onClose}
      title={`Add batch to ${semester.label}`}
      description="A batch is one program in this semester. Students of that program can then be added to it."
      submitLabel="Add batch"
      busy={busy}
      submitDisabled={!program}
      error={error}
      onSubmit={async () => {
        setBusy(true);
        setError(null);
        try {
          await mutate(`/semesters/${semester.id}/batches`, { program_id: Number(program) });
          toast.success("Batch added");
          onSaved();
        } catch (cause) {
          setError(toFormError(cause, "Could not add the batch."));
        } finally {
          setBusy(false);
        }
      }}
    >
      <FormField label="Program" required>
        <Select
          name="program_id"
          className={selectClass}
          value={program}
          onChange={(e) => setProgram(e.target.value)}
        >
          {programs.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code}
            </option>
          ))}
        </Select>
      </FormField>
    </FormModal>
  );
}

function ToggleDialog({
  target,
  onClose,
  onSaved,
}: {
  target: { kind: "semester"; item: Semester } | { kind: "batch"; item: Batch; semester: Semester };
  onClose: () => void;
  onSaved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const on = !target.item.is_active;
  const name =
    target.kind === "semester"
      ? target.item.label
      : `${target.item.program_code} batch of ${target.semester.label}`;
  const description =
    target.kind === "semester"
      ? on
        ? "The semester becomes current again. Its students and records are unchanged."
        : "The semester moves to History. Its students and records are kept and can still be viewed and edited."
      : on
        ? "Students can be added to this batch again."
        : "No new students can be added to this batch. Its students and records are kept.";
  return (
    <FormModal
      open
      size="sm"
      onClose={onClose}
      confirmDiscard={false}
      title={`${on ? "Turn on" : "Turn off"} ${name}?`}
      description={description}
      submitLabel={on ? "Turn on" : "Turn off"}
      busy={busy}
      error={error}
      onSubmit={async () => {
        setBusy(true);
        setError(null);
        try {
          if (target.kind === "semester") {
            const s = target.item;
            await mutate(
              `/semesters/${s.id}`,
              {
                academic_year: s.academic_year,
                semester: s.semester,
                starts_on: s.starts_on,
                ends_on: s.ends_on,
                is_active: on,
              },
              "PUT",
            );
          } else {
            await mutate(`/batches/${target.item.id}`, { is_active: on }, "PATCH");
          }
          toast.success(on ? "Turned on" : "Turned off");
          onSaved();
        } catch (cause) {
          setError(toFormError(cause, "Could not change it."));
        } finally {
          setBusy(false);
        }
      }}
    >
      <p className="text-sm text-muted-foreground">Nothing is deleted.</p>
    </FormModal>
  );
}

/** Month, day (optional) and year boxes: month and year are enough. */
function DatePartsField({
  label,
  value,
  years,
  onChange,
}: {
  label: string;
  value: DateParts;
  years: string[];
  onChange: (value: DateParts) => void;
}) {
  const set = (key: keyof DateParts) => (e: { target: { value: string } }) =>
    onChange({ ...value, [key]: e.target.value });
  return (
    <FormField label={label} helper="Month and year are enough; the day is optional.">
      <div className="grid grid-cols-[1.4fr_1fr_1.2fr] gap-2">
        <Select
          aria-label={`${label}: month`}
          className={selectClass}
          value={value.month}
          onChange={set("month")}
        >
          <option value="">Month</option>
          {MONTHS.map((m, i) => (
            <option key={m} value={String(i + 1)}>
              {m}
            </option>
          ))}
        </Select>
        <Select
          aria-label={`${label}: day (optional)`}
          className={selectClass}
          value={value.day}
          onChange={set("day")}
        >
          <option value="">Day</option>
          {Array.from({ length: 31 }, (_, i) => String(i + 1)).map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </Select>
        <Select
          aria-label={`${label}: year`}
          className={selectClass}
          value={value.year}
          onChange={set("year")}
        >
          <option value="">Year</option>
          {(value.year && !years.includes(value.year) ? [value.year, ...years] : years).map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </Select>
      </div>
    </FormField>
  );
}
