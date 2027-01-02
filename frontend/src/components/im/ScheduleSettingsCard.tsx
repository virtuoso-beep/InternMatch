import { useState } from "react";
import { Clock } from "lucide-react";
import { toast } from "sonner";
import { mutate } from "@/lib/api";
import { Button, Card, FormModal, cx } from "./ui";
import { inputClass, toFormError, type FormError } from "./formUtils";

/** A batch's normalized Hours and duty settings, as the server returns them. */
export type Schedule = {
  configured: boolean;
  hours_per_day: number;
  hours_per_day_set: boolean;
  duty_days: number[];
  duty_start: string | null;
  duty_end: string | null;
  starts_on: string | null;
  ends_on: string | null;
  holidays: string[];
  um_training: {
    starts_on: string;
    ends_on: string;
    counts: boolean;
    required_hours?: number | null;
  } | null;
  class_name: string | null;
  class_code: string | null;
};

const DAYS: [number, string][] = [
  [1, "Mon"],
  [2, "Tue"],
  [3, "Wed"],
  [4, "Thu"],
  [5, "Fri"],
  [6, "Sat"],
  [7, "Sun"],
];
const time12 = (value: string | null) => {
  if (!value) return "";
  const [h = 0, m = 0] = value.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};
const day = (value: string | null) =>
  value
    ? new Date(`${value}T00:00:00`).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "";

/** Monitoring settings → Hours and duty: what the hours projection and the At Risk warning use for this batch. */
export function ScheduleSettingsCard({
  termId,
  termLabel,
  requiredHours,
  usesRotation,
  schedule,
  onSaved,
}: {
  termId: number;
  termLabel: string;
  requiredHours: number | null;
  usesRotation: boolean;
  schedule: Schedule | undefined;
  onSaved: (schedule: Schedule) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const s = schedule;
  const [form, setForm] = useState(() => initial(s));
  const set = (change: Partial<ReturnType<typeof initial>>) =>
    setForm((f) => ({ ...f, ...change }));

  const rows: [string, string][] = [
    [
      "Required hours",
      requiredHours ? `${requiredHours} hours (from the program record)` : "Not set on the program",
    ],
    [
      "Duty days",
      (s?.duty_days ?? [1, 2, 3, 4, 5]).map((d) => DAYS[d - 1]?.[1]).join(", ") +
        " · holidays are not counted",
    ],
    [
      "Hours per duty day",
      s?.hours_per_day_set
        ? `${s.hours_per_day}`
        : `${s?.hours_per_day ?? 8} (the daily hour limit, not set here)`,
    ],
    [
      "Duty time",
      s?.duty_start && s.duty_end ? `${time12(s.duty_start)} - ${time12(s.duty_end)}` : "Not set",
    ],
    [
      "Batch dates",
      s?.starts_on || s?.ends_on
        ? `${day(s.starts_on) || "Semester start"} to ${day(s.ends_on) || "semester end"}`
        : "Semester dates",
    ],
    ["Extra non-duty days", s?.holidays.length ? s.holidays.map(day).join(", ") : "None"],
  ];
  if (usesRotation) {
    rows.push(
      [
        "UM Training",
        s?.um_training
          ? `${day(s.um_training.starts_on)} to ${day(s.um_training.ends_on)} · ${s.um_training.counts ? "counts toward required hours" : "does not count"}${s.um_training.required_hours ? ` · ${s.um_training.required_hours} hours needed before deployment` : ""}`
          : "Not set",
      ],
      [
        "Class",
        s?.class_name || s?.class_code
          ? `${s.class_name ?? ""} ${s.class_code ? `(${s.class_code})` : ""}`.trim()
          : "Not set",
      ],
    );
  }

  return (
    <Card>
      <div className="flex flex-wrap items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand/10 text-brand">
          <Clock size={18} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold">Hours and duty</h2>
          <p className="text-sm text-muted-foreground">
            {termLabel}. Used for each intern's projected finish date and the On Track / At Risk
            status.
          </p>
        </div>
        <Button
          onClick={() => {
            setForm(initial(s));
            setError(null);
            setOpen(true);
          }}
        >
          Edit
        </Button>
      </div>
      <dl className="mt-4 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="font-medium">{value}</dd>
          </div>
        ))}
      </dl>

      <FormModal
        open={open}
        size="lg"
        onClose={() => setOpen(false)}
        title="Hours and duty"
        description={termLabel}
        submitLabel="Save settings"
        busy={busy}
        error={error}
        submitDisabled={form.duty_days.length === 0}
        onSubmit={async () => {
          setBusy(true);
          setError(null);
          try {
            const body = {
              hours_per_day: form.hours_per_day ? Number(form.hours_per_day) : null,
              duty_days: form.duty_days,
              duty_start: form.duty_start || null,
              duty_end: form.duty_end || null,
              starts_on: form.starts_on || null,
              ends_on: form.ends_on || null,
              holidays: form.holidays
                .split(/[,\s]+/)
                .map((d) => d.trim())
                .filter(Boolean),
              ...(usesRotation
                ? {
                    um_training:
                      form.um_starts && form.um_ends
                        ? {
                            starts_on: form.um_starts,
                            ends_on: form.um_ends,
                            counts: form.um_counts,
                            required_hours: form.um_required ? Number(form.um_required) : null,
                          }
                        : null,
                    class_name: form.class_name.trim() || null,
                    class_code: form.class_code.trim().toUpperCase() || null,
                  }
                : {}),
            };
            const r = await mutate<{ data: Schedule }>(
              `/program-terms/${termId}/schedule`,
              body,
              "PUT",
            );
            onSaved(r.data);
            setOpen(false);
            toast.success("Hours and duty saved");
          } catch (cause) {
            setError(toFormError(cause, "The settings could not be saved."));
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="space-y-4">
          <fieldset data-field="duty_days">
            <legend className="mb-1.5 text-sm font-medium">Duty days</legend>
            <div className="flex flex-wrap gap-2">
              {DAYS.map(([n, label]) => (
                <label
                  key={n}
                  className={cx(
                    "cursor-pointer rounded-lg border px-3 py-1.5 text-sm font-medium",
                    form.duty_days.includes(n)
                      ? "border-brand bg-brand-soft text-brand"
                      : "border-input",
                  )}
                >
                  <input
                    type="checkbox"
                    className="sr-only"
                    checked={form.duty_days.includes(n)}
                    onChange={() =>
                      set({
                        duty_days: form.duty_days.includes(n)
                          ? form.duty_days.filter((d) => d !== n)
                          : [...form.duty_days, n].sort((a, b) => a - b),
                      })
                    }
                  />
                  {label}
                </label>
              ))}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Holidays are never counted as duty days.
            </p>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="block text-sm font-medium">
              Hours per duty day
              <input
                name="hours_per_day"
                type="number"
                min={1}
                max={12}
                step={0.5}
                className={cx(inputClass, "mt-1")}
                value={form.hours_per_day}
                onChange={(e) => set({ hours_per_day: e.target.value })}
              />
            </label>
            <label className="block text-sm font-medium">
              Duty starts
              <input
                name="duty_start"
                type="time"
                className={cx(inputClass, "mt-1")}
                value={form.duty_start}
                onChange={(e) => set({ duty_start: e.target.value })}
              />
            </label>
            <label className="block text-sm font-medium">
              Duty ends
              <input
                name="duty_end"
                type="time"
                className={cx(inputClass, "mt-1")}
                value={form.duty_end}
                onChange={(e) => set({ duty_end: e.target.value })}
              />
            </label>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium">
              Batch starts
              <input
                name="starts_on"
                type="date"
                className={cx(inputClass, "mt-1")}
                value={form.starts_on}
                onChange={(e) => set({ starts_on: e.target.value })}
              />
            </label>
            <label className="block text-sm font-medium">
              Batch ends (the deadline for required hours)
              <input
                name="ends_on"
                type="date"
                className={cx(inputClass, "mt-1")}
                value={form.ends_on}
                onChange={(e) => set({ ends_on: e.target.value })}
              />
            </label>
          </div>
          <label className="block text-sm font-medium">
            Extra non-duty days (besides national holidays)
            <input
              name="holidays"
              className={cx(inputClass, "mt-1")}
              placeholder="YYYY-MM-DD, separated by commas"
              value={form.holidays}
              onChange={(e) => set({ holidays: e.target.value })}
            />
          </label>
          {usesRotation && (
            <>
              <fieldset className="rounded-lg border p-3">
                <legend className="px-1 text-sm font-medium">UM Training phase</legend>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block text-sm">
                    Starts
                    <input
                      name="um_training.starts_on"
                      type="date"
                      className={cx(inputClass, "mt-1")}
                      value={form.um_starts}
                      onChange={(e) => set({ um_starts: e.target.value })}
                    />
                  </label>
                  <label className="block text-sm">
                    Ends
                    <input
                      name="um_training.ends_on"
                      type="date"
                      className={cx(inputClass, "mt-1")}
                      value={form.um_ends}
                      onChange={(e) => set({ um_ends: e.target.value })}
                    />
                  </label>
                </div>
                <label className="mt-3 flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.um_counts}
                    onChange={(e) => set({ um_counts: e.target.checked })}
                  />
                  Count UM Training hours toward the required hours
                </label>
                <label className="mt-3 block text-sm">
                  Hours needed before deployment (optional)
                  <input
                    name="um_training.required_hours"
                    type="number"
                    min={1}
                    max={2000}
                    step={0.5}
                    className={cx(inputClass, "mt-1 max-w-40")}
                    value={form.um_required}
                    onChange={(e) => set({ um_required: e.target.value })}
                  />
                  <span className="mt-1 block text-xs text-muted-foreground">
                    Students log their in-campus days and you approve them (In-campus Training). A
                    student can be placed and deployed only after their approved hours reach this
                    number. Leave it blank for no minimum.
                  </span>
                </label>
                {!form.um_counts && (
                  <p
                    role="status"
                    className="mt-2 rounded-lg border border-warn/30 bg-warn/10 p-2 text-xs"
                  >
                    With this off, only station hours count. The station rotation alone may be too
                    short to reach the required hours, so interns may show At Risk.
                  </p>
                )}
              </fieldset>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-sm font-medium">
                  Class name (optional)
                  <input
                    name="class_name"
                    className={cx(inputClass, "mt-1 uppercase")}
                    value={form.class_name}
                    onChange={(e) => set({ class_name: e.target.value })}
                  />
                </label>
                <label className="block text-sm font-medium">
                  Class code (optional)
                  <input
                    name="class_code"
                    className={cx(inputClass, "mt-1 uppercase")}
                    placeholder="CL YY-NN"
                    value={form.class_code}
                    onChange={(e) => set({ class_code: e.target.value })}
                  />
                </label>
              </div>
            </>
          )}
        </div>
      </FormModal>
    </Card>
  );
}

function initial(s: Schedule | undefined) {
  return {
    hours_per_day: s?.hours_per_day_set ? String(s.hours_per_day) : "",
    duty_days: s?.duty_days ?? [1, 2, 3, 4, 5],
    duty_start: s?.duty_start ?? "",
    duty_end: s?.duty_end ?? "",
    starts_on: s?.starts_on ?? "",
    ends_on: s?.ends_on ?? "",
    holidays: (s?.holidays ?? []).join(", "),
    um_starts: s?.um_training?.starts_on ?? "",
    um_ends: s?.um_training?.ends_on ?? "",
    um_counts: s?.um_training?.counts ?? true,
    um_required: s?.um_training?.required_hours ? String(s.um_training.required_hours) : "",
    class_name: s?.class_name ?? "",
    class_code: s?.class_code ?? "",
  };
}
