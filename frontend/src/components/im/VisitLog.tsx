import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, mutate } from "@/lib/api";
import { RecordCard } from "./RecordWindow";
import { Select } from "./Select";
import { Button, FormField, Pill } from "./ui";
import { inputClass } from "./formUtils";
import { useSessionUser } from "./SessionGuard";

type Visit = {
  id: number;
  kind: "visit" | "meeting";
  held_on: string;
  mode: "in_person" | "online" | null;
  notes: string | null;
  recorded_by: string | null;
  can_delete: boolean;
};

const today = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());

/** Weekly meetings with the intern and visits to the company, recorded by the coordinator. */
export function VisitLog({ placementId }: { placementId: number }) {
  const user = useSessionUser();
  const canRecord = user.role === "coordinator" || user.role === "admin";
  const [items, setItems] = useState<Visit[] | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    kind: "meeting",
    held_on: today(),
    mode: "in_person",
    notes: "",
  });

  useEffect(() => {
    let active = true;
    api<{ data: Visit[] }>(`/placements/${placementId}/visits`)
      .then((res) => active && setItems(res.data))
      .catch(() => active && setItems([]));
    return () => {
      active = false;
    };
  }, [placementId, revision]);

  const save = async () => {
    setBusy(true);
    try {
      await mutate(`/placements/${placementId}/visits`, {
        ...form,
        notes: form.notes.trim() || null,
      });
      toast.success(form.kind === "visit" ? "Company visit recorded." : "Meeting recorded.");
      setForm({ ...form, notes: "" });
      setRevision((value) => value + 1);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: number) => {
    try {
      await mutate(`/monitoring-visits/${id}`, {}, "DELETE");
      setRevision((value) => value + 1);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not remove.");
    }
  };

  const visits = items?.filter((item) => item.kind === "visit").length ?? 0;
  const meetings = items?.filter((item) => item.kind === "meeting").length ?? 0;

  return (
    <RecordCard>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4">
        <h3 className="text-base font-semibold">Meetings and company visits</h3>
        <p className="text-[0.9375rem] text-muted-foreground">
          {meetings} {meetings === 1 ? "meeting" : "meetings"}, {visits}{" "}
          {visits === 1 ? "company visit" : "company visits"}
        </p>
      </div>
      {canRecord && (
        <div className="grid items-end gap-3 sm:grid-cols-3 md:grid-cols-[10rem_9.5rem_8.5rem_minmax(0,1fr)_auto]">
          <FormField label="What">
            <Select
              className={inputClass}
              value={form.kind}
              onChange={(event) => setForm({ ...form, kind: event.target.value })}
            >
              <option value="meeting">Weekly meeting</option>
              <option value="visit">Company visit</option>
            </Select>
          </FormField>
          <FormField label="Date">
            <input
              type="date"
              className={inputClass}
              max={today()}
              value={form.held_on}
              onChange={(event) => setForm({ ...form, held_on: event.target.value })}
            />
          </FormField>
          <FormField label="How">
            <Select
              className={inputClass}
              value={form.mode}
              onChange={(event) => setForm({ ...form, mode: event.target.value })}
            >
              <option value="in_person">In person</option>
              <option value="online">Online</option>
            </Select>
          </FormField>
          <FormField label="Notes (optional)" className="sm:col-span-2 md:col-span-1">
            <input
              className={inputClass}
              maxLength={5000}
              placeholder="What did you talk about?"
              value={form.notes}
              onChange={(event) => setForm({ ...form, notes: event.target.value })}
            />
          </FormField>
          <Button disabled={busy || !form.held_on} onClick={save}>
            {busy ? "Saving…" : "Record"}
          </Button>
        </div>
      )}
      {items === null ? (
        <p className="mt-3 text-[0.9375rem] text-muted-foreground">Loading…</p>
      ) : items.length === 0 ? (
        <p className="mt-3 text-[0.9375rem] text-muted-foreground">Nothing recorded yet.</p>
      ) : (
        <ul className="mt-4 divide-y rounded-lg border">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex items-start justify-between gap-3 px-3 py-2.5 text-sm"
            >
              <div className="min-w-0">
                <p className="font-medium">
                  <Pill tone={item.kind === "visit" ? "info" : "muted"}>
                    {item.kind === "visit" ? "Company visit" : "Meeting"}
                  </Pill>{" "}
                  {new Date(item.held_on + "T00:00:00").toLocaleDateString("en-PH", {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  })}
                  {item.mode ? ` · ${item.mode === "online" ? "Online" : "In person"}` : ""}
                </p>
                {item.notes && (
                  <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{item.notes}</p>
                )}
                {item.recorded_by && (
                  <p className="mt-1 text-xs text-muted-foreground">By {item.recorded_by}</p>
                )}
              </div>
              {item.can_delete && (
                <Button variant="outline" size="sm" onClick={() => remove(item.id)}>
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </RecordCard>
  );
}
