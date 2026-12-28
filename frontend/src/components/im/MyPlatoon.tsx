import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, mutate } from "@/lib/api";
import { Button, Card, CardTitle, FormModal } from "./ui";
import { Select } from "./Select";
import { inputClass, toFormError, type FormError } from "./formUtils";

type Platoon = { id: number; name: string };
type Data = {
  enrollment_id: number;
  program: string | null;
  platoon_id: number | null;
  platoons: Platoon[];
  can_change: boolean;
  uses_rotation: boolean;
};

/** Student, My profile: pick your own platoon. Shown only when your batch has platoons (station rotation). */
export function MyPlatoon({ enrollmentId }: { enrollmentId: number }) {
  const [data, setData] = useState<Data | null>(null);
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);

  useEffect(() => {
    let active = true;
    api<{ data: Data }>(`/enrollments/${enrollmentId}/platoon`)
      .then((res) => active && setData(res.data))
      .catch(() => active && setData(null));
    return () => {
      active = false;
    };
  }, [enrollmentId]);

  if (!data || (data.platoons.length === 0 && !data.uses_rotation)) return null;
  const none = data.platoons.length === 0;
  const mine = data.platoons.find((p) => p.id === data.platoon_id);

  return (
    <Card>
      <CardTitle>My platoon</CardTitle>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm">
          {none ? (
            "Your coordinator has not added the platoons for your batch yet. Check again later."
          ) : mine ? (
            <>
              You are in <strong>{mine.name}</strong>.
            </>
          ) : (
            "You have not picked your platoon yet."
          )}
        </p>
        {data.can_change && !none && (
          <Button
            type="button"
            size="sm"
            variant={mine ? "outline" : "primary"}
            onClick={() => {
              setChoice(data.platoon_id ? String(data.platoon_id) : "");
              setError(null);
              setOpen(true);
            }}
          >
            {mine ? "Change platoon" : "Pick my platoon"}
          </Button>
        )}
      </div>
      <FormModal
        open={open}
        onClose={() => setOpen(false)}
        title="Pick your platoon"
        description="Pick the platoon you belong to. Your duty schedule follows it. Your coordinator can still change it."
        submitLabel="Save platoon"
        busy={busy}
        submitDisabled={!choice}
        error={error}
        onSubmit={async () => {
          setBusy(true);
          setError(null);
          try {
            const res = await mutate<{ data: Data }>(
              `/enrollments/${enrollmentId}/platoon`,
              { platoon_id: Number(choice) },
              "PUT",
            );
            setData(res.data);
            const name = res.data.platoons.find((p) => p.id === res.data.platoon_id)?.name;
            toast.success(`You are now in ${name ?? "your platoon"}.`);
            setOpen(false);
          } catch (cause) {
            setError(toFormError(cause, "Could not save your platoon. Please try again."));
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="block text-sm font-medium">
          Platoon
          <Select
            className={inputClass}
            value={choice}
            onChange={(e) => setChoice(e.target.value)}
            aria-label="Platoon"
          >
            <option value="">Choose a platoon</option>
            {data.platoons.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </label>
      </FormModal>
    </Card>
  );
}
