import { useSimpleLook } from "./look";
import { useState } from "react";
import { CalendarRange, HeartPulse, ListChecks, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { mutate } from "@/lib/api";
import { Button, Card, CardTitle, ConfirmDialog, FormModal } from "./ui";
import { inputClass, toFormError, type FormError } from "./formUtils";

export type ProgramFeatures = {
  report_every_weeks?: number;
  clearances?: string[];
  rotation_areas?: string[];
};

/** Health checks a program can require before deployment. Only "Cleared" or "Pending" is stored, never results. */
const CLEARANCES: [string, string][] = [
  ["medical", "Medical exam"],
  ["neuro", "Neuro-psychological exam"],
  ["fitness", "Physical fitness check"],
  ["drug", "Drug test"],
];

type Key = "every" | "clearances" | "areas";

/** Monitoring settings, Program features: each one has its own switch and its own small window. */
export function ProgramFeaturesCard({
  programCode,
  termId,
  termCode,
  features,
  onSaved,
}: {
  programCode: string;
  termId: number;
  termCode: string;
  features: ProgramFeatures | null | undefined;
  onSaved: (features: ProgramFeatures) => void;
}) {
  const simple = useSimpleLook();
  const every = features?.report_every_weeks === 2 ? 2 : 1;
  const clearances = features?.clearances ?? [];
  const areas = features?.rotation_areas ?? [];
  const [editing, setEditing] = useState<Key | null>(null);
  const [turningOff, setTurningOff] = useState<Key | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const [pickedChecks, setPickedChecks] = useState<string[]>([]);
  const [pickedAreas, setPickedAreas] = useState<string[]>([]);

  const save = async (change: ProgramFeatures, done: string) => {
    const body = {
      report_every_weeks: change.report_every_weeks ?? every,
      clearances: change.clearances ?? clearances,
      rotation_areas: (change.rotation_areas ?? areas).map((x) => x.trim()).filter(Boolean),
    };
    await mutate(`/program-terms/${termId}/features`, body, "PUT");
    onSaved(body);
    toast.success(done);
  };
  const open = (key: Key) => {
    setError(null);
    if (key === "clearances")
      setPickedChecks(clearances.length ? clearances : CLEARANCES.map(([k]) => k));
    if (key === "areas") setPickedAreas(areas.length ? areas : ["", ""]);
    setEditing(key);
  };
  const submit = async (change: ProgramFeatures, done: string) => {
    setBusy(true);
    setError(null);
    try {
      await save(change, done);
      setEditing(null);
    } catch (cause) {
      setError(toFormError(cause, "Unable to save."));
    } finally {
      setBusy(false);
    }
  };
  const titles: Record<Key, string> = {
    every: "Report every two weeks",
    clearances: "Health checks before deployment",
    areas: "Areas to cover",
  };
  const filledAreas = pickedAreas.map((x) => x.trim()).filter(Boolean);

  return (
    <Card className={simple ? "!p-0" : undefined}>
      {!simple && (
        <>
          <CardTitle>Program features</CardTitle>
          <p className="-mt-2 mb-4 text-sm text-muted-foreground">
            {programCode} · {termCode}
          </p>
        </>
      )}
      <div className={simple ? "divide-y divide-border" : "grid gap-3 md:grid-cols-3"}>
        <FeatureTile
          icon={CalendarRange}
          title={titles.every}
          on={every === 2}
          status={every === 2 ? "One report every two weeks." : "Weekly journals (standard)."}
          shows="Students' journals, reminders and alerts."
          onToggle={() => (every === 2 ? setTurningOff("every") : open("every"))}
        />
        <FeatureTile
          icon={HeartPulse}
          title={titles.clearances}
          on={clearances.length > 0}
          status={
            clearances.length
              ? CLEARANCES.filter(([key]) => clearances.includes(key))
                  .map(([, label]) => label)
                  .join(", ")
              : "None needed."
          }
          shows="Student profiles. Deployment waits until all are Cleared."
          onToggle={() => (clearances.length ? setTurningOff("clearances") : open("clearances"))}
          onChange={clearances.length ? () => open("clearances") : undefined}
        />
        <FeatureTile
          icon={ListChecks}
          title={titles.areas}
          on={areas.length > 0}
          status={areas.length ? areas.join(", ") : "Interns stay in one area."}
          shows="Internship progress and the OJT terminal report."
          onToggle={() => (areas.length ? setTurningOff("areas") : open("areas"))}
          onChange={areas.length ? () => open("areas") : undefined}
        />
      </div>

      <FormModal
        open={editing === "every"}
        onClose={() => setEditing(null)}
        title="Switch on reports every two weeks?"
        description={`${programCode} students send one report for each 2-week period instead of a weekly journal.`}
        submitLabel="Switch on"
        busy={busy}
        error={error}
        onSubmit={() => submit({ report_every_weeks: 2 }, "Reports every two weeks: On")}
      >
        <p className="text-sm text-muted-foreground">
          Reminders and alerts follow the 2-week periods.
        </p>
      </FormModal>

      <FormModal
        open={editing === "clearances"}
        onClose={() => setEditing(null)}
        title={titles.clearances}
        description="Tick the checks students must clear. You mark each one Cleared in Student profiles. No health results are stored."
        submitLabel={clearances.length ? "Save" : "Switch on"}
        submitDisabled={pickedChecks.length === 0}
        busy={busy}
        error={error}
        onSubmit={() => submit({ clearances: pickedChecks }, "Health checks: On")}
      >
        <div className="space-y-2" data-field="clearances">
          {CLEARANCES.map(([key, label]) => (
            <label
              key={key}
              className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm ${pickedChecks.includes(key) ? "border-brand bg-brand/5" : "border-border"}`}
            >
              <input
                type="checkbox"
                checked={pickedChecks.includes(key)}
                onChange={(event) =>
                  setPickedChecks((list) =>
                    event.target.checked ? [...list, key] : list.filter((item) => item !== key),
                  )
                }
              />
              <span className="font-medium">{label}</span>
            </label>
          ))}
        </div>
      </FormModal>

      <FormModal
        open={editing === "areas"}
        onClose={() => setEditing(null)}
        title={titles.areas}
        description="Type each area the intern must go through, for example the 4 HR areas."
        submitLabel={areas.length ? "Save" : "Switch on"}
        submitDisabled={filledAreas.length === 0}
        busy={busy}
        error={error}
        onSubmit={() => submit({ rotation_areas: filledAreas }, "Areas to cover: On")}
      >
        <div className="space-y-2" data-field="rotation_areas">
          {pickedAreas.map((area, index) => (
            <div key={index} className="flex items-center gap-2">
              <input
                aria-label={`Area ${index + 1}`}
                placeholder={`Area ${index + 1}`}
                maxLength={80}
                value={area}
                onChange={(event) =>
                  setPickedAreas((list) =>
                    list.map((item, i) => (i === index ? event.target.value : item)),
                  )
                }
                className={inputClass}
              />
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Remove area ${index + 1}`}
                onClick={() => setPickedAreas((list) => list.filter((_, i) => i !== index))}
              >
                <Trash2 size={14} aria-hidden="true" />
              </Button>
            </div>
          ))}
          {pickedAreas.length < 10 && (
            <Button size="sm" variant="outline" onClick={() => setPickedAreas((l) => [...l, ""])}>
              <Plus size={14} aria-hidden="true" />
              Add an area
            </Button>
          )}
        </div>
      </FormModal>

      <ConfirmDialog
        open={turningOff !== null}
        title={turningOff ? `Switch off ${titles[turningOff].toLowerCase()}?` : ""}
        description={`This changes it for ${programCode} ${termCode} only. You can switch it on again any time.`}
        confirmLabel="Switch off"
        tone="danger"
        onCancel={() => setTurningOff(null)}
        onConfirm={async () => {
          const key = turningOff;
          setTurningOff(null);
          if (!key) return;
          try {
            await save(
              key === "every"
                ? { report_every_weeks: 1 }
                : key === "clearances"
                  ? { clearances: [] }
                  : { rotation_areas: [] },
              `${titles[key]}: Off`,
            );
          } catch (cause) {
            toast.error(cause instanceof Error ? cause.message : "Unable to save.");
          }
        }}
      />
    </Card>
  );
}

function FeatureTile({
  icon: Icon,
  title,
  on,
  status,
  shows,
  onToggle,
  onChange,
}: {
  icon: typeof CalendarRange;
  title: string;
  on: boolean;
  status: string;
  shows: string;
  onToggle: () => void;
  onChange?: (() => void) | undefined;
}) {
  const simple = useSimpleLook();
  if (simple)
    return (
      <section className="flex flex-wrap items-center gap-x-4 gap-y-2 px-6 py-4">
        <div className="min-w-0 flex-1 basis-36">
          <h2 className="font-semibold">{title}</h2>
          <p className="text-sm text-muted-foreground">{status}</p>
        </div>
        {onChange && (
          <Button size="sm" variant="outline" onClick={onChange}>
            Change
          </Button>
        )}
        <span aria-hidden="true" className="w-7 text-right text-sm text-muted-foreground">
          {on ? "On" : "Off"}
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={title}
          onClick={onToggle}
          className={`relative h-7 w-12 shrink-0 rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${on ? "bg-brand-solid" : "bg-muted-foreground/40"}`}
        >
          <span
            className={`absolute top-0.5 left-0.5 size-6 rounded-full bg-white shadow transition-transform ${on ? "translate-x-5" : ""}`}
          />
        </button>
      </section>
    );
  return (
    <section
      className={`flex flex-col rounded-xl border p-4 transition-colors ${on ? "border-brand/40 bg-brand/5" : "border-border"}`}
    >
      <div className="flex items-start justify-between gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand/10 text-brand">
          <Icon size={18} aria-hidden="true" />
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={`${title}: ${on ? "On" : "Off"}`}
          onClick={onToggle}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${on ? "bg-brand-solid" : "bg-muted-foreground/40"}`}
        >
          <span
            className={`absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform ${on ? "translate-x-5" : ""}`}
          />
        </button>
      </div>
      <h4 className="mt-3 text-sm font-semibold">{title}</h4>
      <p className="mt-1 text-sm text-muted-foreground">{status}</p>
      <p className="mt-3 text-xs text-muted-foreground">Shows in: {shows}</p>
      {onChange && (
        <div className="mt-auto pt-3">
          <Button size="sm" variant="outline" onClick={onChange}>
            <Pencil size={14} aria-hidden="true" />
            Change
          </Button>
        </div>
      )}
    </section>
  );
}
