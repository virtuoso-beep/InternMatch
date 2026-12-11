import { useState } from "react";
import { CheckCircle2, Circle, ListChecks } from "lucide-react";
import { toast } from "sonner";
import { mutate } from "@/lib/api";
import { Button, Card, CardTitle, FormModal } from "./ui";
import { toFormError, type FormError } from "./formUtils";

export type AreasDone = { areas: string[]; by?: string; at?: string } | null | undefined;

/**
 * Areas the intern must cover (Monitoring settings → Program features), for example the 4 HR areas.
 * The supervisor or the coordinator ticks them; the intern sees the checklist.
 */
export function RotationAreasCard({
  placementId,
  areas,
  done,
  canEdit,
  onSaved,
}: {
  placementId: number;
  areas: string[];
  done: AreasDone;
  canEdit: boolean;
  onSaved: () => void;
}) {
  const covered = areas.filter((area) => done?.areas.includes(area));
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>(covered);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  return (
    <Card>
      <CardTitle
        right={
          canEdit ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setPicked(covered);
                setError(null);
                setOpen(true);
              }}
            >
              <ListChecks size={14} aria-hidden="true" />
              Update areas
            </Button>
          ) : undefined
        }
      >
        Areas covered: {covered.length} of {areas.length}
      </CardTitle>
      <ul className="grid gap-2 sm:grid-cols-2">
        {areas.map((area) => {
          const ok = covered.includes(area);
          return (
            <li
              key={area}
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${ok ? "border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/30" : "border-border"}`}
            >
              {ok ? (
                <CheckCircle2 size={16} className="shrink-0 text-emerald-600" aria-hidden="true" />
              ) : (
                <Circle size={16} className="shrink-0 text-muted-foreground" aria-hidden="true" />
              )}
              <span>{area}</span>
              <span className="sr-only">{ok ? "covered" : "not yet"}</span>
            </li>
          );
        })}
      </ul>
      {done?.by && (
        <p className="mt-2 text-xs text-muted-foreground">
          Last updated by {done.by}
          {done.at ? `, ${new Date(done.at).toLocaleDateString("en-PH")}` : ""}.
        </p>
      )}
      <FormModal
        open={open}
        onClose={() => setOpen(false)}
        title="Which areas has the intern covered?"
        description="Tick every area the intern has finished. The intern and the coordinator see this list."
        submitLabel="Save areas"
        busy={busy}
        error={error}
        onSubmit={async () => {
          setBusy(true);
          setError(null);
          try {
            await mutate(`/placements/${placementId}/rotation-areas`, { areas: picked }, "PUT");
            setOpen(false);
            toast.success("Areas saved");
            onSaved();
          } catch (cause) {
            setError(toFormError(cause, "Unable to save the areas."));
          } finally {
            setBusy(false);
          }
        }}
      >
        <fieldset data-field="areas" className="space-y-2">
          <legend className="sr-only">Areas covered</legend>
          {areas.map((area) => (
            <label key={area} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={picked.includes(area)}
                onChange={(event) =>
                  setPicked((list) =>
                    event.target.checked ? [...list, area] : list.filter((item) => item !== area),
                  )
                }
              />
              {area}
            </label>
          ))}
        </fieldset>
      </FormModal>
    </Card>
  );
}
