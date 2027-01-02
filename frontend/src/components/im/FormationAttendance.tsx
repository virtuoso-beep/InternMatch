import { useEffect, useState } from "react";
import { Flag } from "lucide-react";
import { toast } from "sonner";
import { api, mutate } from "@/lib/api";
import { Button, Card, FormModal, Pill } from "./ui";
import { Select } from "./Select";
import { inputClass, toFormError, type FormError } from "./formUtils";

type Status = "present" | "late" | "absent" | "excused";
const STATUSES: [Status, string, "success" | "warn" | "danger" | "muted"][] = [
  ["present", "Present", "success"],
  ["late", "Late", "warn"],
  ["absent", "Absent", "danger"],
  ["excused", "Excused", "muted"],
];
const label = (status: string | null | undefined) =>
  STATUSES.find(([key]) => key === status)?.[1] ?? "Not marked";
const tone = (status: string | null | undefined) =>
  STATUSES.find(([key]) => key === status)?.[2] ?? "muted";
const day = (value: string) =>
  new Date(`${value}T00:00:00`).toLocaleDateString("en-PH", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });

/** The formation block sent with an intern's monitoring page (BSCRIM only; null for other programs). */
export type FormationInfo = {
  day: string;
  time: string;
  place: string;
  next_on: string | null;
  counts: Record<Status, number>;
  recent: { held_on: string; status: Status; note: string | null }[];
};

/** My Internship (student) and the intern's page (supervisor, coordinator): the Monday formation rule. */
export function FormationNote({ info, role }: { info: FormationInfo; role: string }) {
  const rule = `Every ${info.day}, ${info.time}, at ${info.place}`;
  if (role === "supervisor") {
    return (
      <p className="flex items-center gap-2 rounded-xl border border-border bg-card p-3 text-sm">
        <Flag size={16} className="shrink-0 text-brand" aria-hidden="true" />
        <span>
          <span className="font-medium">Monday formation:</span> {rule}. The intern reports to you
          after it.
        </span>
      </p>
    );
  }
  return (
    <Card>
      <div className="flex flex-wrap items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand/10 text-brand">
          <Flag size={18} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold">Monday formation</h2>
          <p className="text-sm text-muted-foreground">
            {rule}. {role === "student" ? "Go to your company after it." : "Then to the company."}
          </p>
        </div>
        {info.next_on && <Pill tone="info">Next: {day(info.next_on)}</Pill>}
      </div>
      <FormationMarks info={info} />
    </Card>
  );
}

/** The latest formations: present, late, absent or excused. */
export function FormationMarks({ info }: { info: FormationInfo }) {
  if (!info.recent.length) return null;
  return (
    <ul className="mt-4 flex flex-wrap gap-2">
      {info.recent.map((r) => (
        <li key={r.held_on} title={r.note ?? undefined}>
          <Pill tone={tone(r.status)}>
            {day(r.held_on)} · {label(r.status)}
          </Pill>
        </li>
      ))}
    </ul>
  );
}

type Row = {
  enrollment_id: number;
  name: string;
  student_number: string;
  company: string | null;
  status: Status | null;
  note: string | null;
};
type Data =
  | { applies: false }
  | {
      applies: true;
      day: string;
      time: string;
      place: string;
      date: string;
      date_label: string;
      dates: { date: string; label: string }[];
      students: Row[];
    };

/** Internship progress (coordinator of BSCRIM): record who attended Monday formation. Hidden for other programs. */
export function FormationCard() {
  const [date, setDate] = useState("");
  const [data, setData] = useState<Data | null>(null);
  const [revision, setRevision] = useState(0);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Record<number, { status: Status | ""; note: string }>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);

  useEffect(() => {
    let active = true;
    api<Data>(`/formation${date ? `?date=${date}` : ""}`)
      .then((r) => active && setData(r))
      .catch(() => active && setData(null));
    return () => {
      active = false;
    };
  }, [date, revision]);

  if (!data || !data.applies) return null;
  const counts = STATUSES.map(
    ([key, name, t]) => [name, data.students.filter((s) => s.status === key).length, t] as const,
  );
  const unmarked = data.students.filter((s) => !s.status).length;
  const start = () => {
    setDraft(
      Object.fromEntries(
        data.students.map((s) => [s.enrollment_id, { status: s.status ?? "", note: s.note ?? "" }]),
      ),
    );
    setError(null);
    setOpen(true);
  };
  const filled = Object.values(draft).filter((d) => d.status).length;

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand/10 text-brand">
          <Flag size={18} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold">Monday formation</h2>
          <p className="text-sm text-muted-foreground">
            BSCRIM interns · every {data.day}, {data.time}, {data.place}
          </p>
        </div>
        <Select
          aria-label="Formation date"
          className="w-auto min-w-48"
          value={data.date}
          onChange={(event) => setDate(event.target.value)}
        >
          {data.dates.map((d) => (
            <option key={d.date} value={d.date}>
              {d.label}
            </option>
          ))}
        </Select>
        <Button disabled={data.students.length === 0} onClick={start}>
          Record attendance
        </Button>
      </div>
      <div className="mt-4 flex flex-wrap gap-2 text-sm">
        {data.students.length === 0 ? (
          <p className="text-muted-foreground">No BSCRIM intern was deployed on this Monday.</p>
        ) : (
          <>
            {counts.map(([name, n, t]) => (
              <Pill key={name} tone={n ? t : "muted"}>
                {name} {n}
              </Pill>
            ))}
            <Pill tone={unmarked ? "warn" : "muted"}>Not marked {unmarked}</Pill>
          </>
        )}
      </div>

      <FormModal
        open={open}
        size="lg"
        onClose={() => setOpen(false)}
        title={`Formation attendance · ${data.date_label}`}
        description="Mark each intern. Students marked Absent are notified."
        submitLabel="Save attendance"
        submitDisabled={filled === 0}
        busy={busy}
        error={error}
        onSubmit={async () => {
          setBusy(true);
          setError(null);
          try {
            await mutate("/formation", {
              date: data.date,
              records: Object.entries(draft)
                .filter(([, d]) => d.status)
                .map(([id, d]) => ({
                  enrollment_id: Number(id),
                  status: d.status,
                  note: d.note.trim() || null,
                })),
            });
            setOpen(false);
            setRevision((v) => v + 1);
            toast.success("Attendance saved");
          } catch (cause) {
            setError(toFormError(cause, "Unable to save the attendance."));
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="mb-3 flex justify-end">
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              setDraft((all) =>
                Object.fromEntries(
                  Object.entries(all).map(([id, d]) => [
                    id,
                    { ...d, status: d.status || "present" },
                  ]),
                ),
              )
            }
          >
            Mark the rest Present
          </Button>
        </div>
        <ul className="divide-y divide-border" data-field="records">
          {data.students.map((s) => {
            const d = draft[s.enrollment_id] ?? { status: "", note: "" };
            const set = (change: Partial<typeof d>) =>
              setDraft((all) => ({ ...all, [s.enrollment_id]: { ...d, ...change } }));
            return (
              <li key={s.enrollment_id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1 basis-48">
                  <p className="text-sm font-medium">{s.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {s.student_number}
                    {s.company ? ` · ${s.company}` : ""}
                  </p>
                </div>
                <div
                  role="radiogroup"
                  aria-label={`Attendance of ${s.name}`}
                  className="inline-flex gap-1 rounded-lg border border-border p-0.5"
                >
                  {STATUSES.map(([key, name]) => (
                    <button
                      key={key}
                      type="button"
                      role="radio"
                      aria-checked={d.status === key}
                      onClick={() => set({ status: key })}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${d.status === key ? "bg-brand-solid text-brand-solid-foreground" : "hover:bg-muted"}`}
                    >
                      {name}
                    </button>
                  ))}
                </div>
                {(d.status === "late" || d.status === "absent" || d.status === "excused") && (
                  <input
                    aria-label={`Note for ${s.name}`}
                    placeholder="Note (optional)"
                    maxLength={255}
                    value={d.note}
                    onChange={(event) => set({ note: event.target.value })}
                    className={`${inputClass} basis-full`}
                  />
                )}
              </li>
            );
          })}
        </ul>
      </FormModal>
    </Card>
  );
}
