import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, mutate } from "@/lib/api";
import { Button, FormModal, Pill } from "./ui";
import { toFormError, type FormError } from "./formUtils";

type Gender = "male" | "female";
const LABEL: Record<Gender, string> = { male: "Male", female: "Female" };

/**
 * Profile → Account details: the student's gender as on their school record. Some companies (for example the jail
 * dormitories) accept only male or only female interns. The system never guesses it. The student can fix a
 * mistake here until they are placed; after that the coordinator corrects it. Saved on its own (not with the
 * profile form), so its window stops the submit from reaching the profile form.
 */
export function GenderField({ labelClass }: { labelClass: string }) {
  const [state, setState] = useState<{ sex: Gender | null; locked: boolean } | null>(null);
  const [choice, setChoice] = useState<Gender | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);

  useEffect(() => {
    let active = true;
    api<{ data: { sex: Gender | null; locked: boolean } }>("/me/sex")
      .then(({ data }) => active && setState(data))
      .catch(() => active && setState(null));
    return () => {
      active = false;
    };
  }, []);

  if (!state) return null;
  const open = (value: Gender) => {
    setChoice(value);
    setConfirm(false);
    setError(null);
  };
  return (
    <div className="block">
      <span className={labelClass}>Gender</span>
      <div className="flex min-h-10 flex-wrap items-center gap-2">
        {state.sex ? (
          <>
            <Pill tone="success">{LABEL[state.sex]}</Pill>
            {state.locked ? (
              <span className="text-xs text-muted-foreground">
                Ask your coordinator if this is wrong.
              </span>
            ) : (
              <Button
                size="sm"
                variant="outline"
                onClick={() => open(state.sex === "male" ? "female" : "male")}
              >
                Change to {state.sex === "male" ? "Female" : "Male"}
              </Button>
            )}
          </>
        ) : (
          <>
            {(["male", "female"] as const).map((value) => (
              <Button key={value} size="sm" variant="outline" onClick={() => open(value)}>
                {LABEL[value]}
              </Button>
            ))}
            <span className="text-xs text-warn">Not confirmed yet</span>
          </>
        )}
      </div>
      {/* Keeps this window's Save from also saving the profile form around it. */}
      <span onSubmit={(event) => event.stopPropagation()}>
        <FormModal
          open={choice !== null}
          onClose={() => setChoice(null)}
          title={`Save gender: ${choice ? LABEL[choice] : ""}?`}
          description="As on your school record. Some companies accept only male or only female interns. You can still fix it until you are placed."
          submitLabel="Save"
          busy={busy}
          submitDisabled={!confirm}
          error={error}
          onSubmit={async () => {
            if (!choice) return;
            setBusy(true);
            setError(null);
            try {
              await mutate("/me/sex", { sex: choice, confirm });
              toast.success("Gender saved");
              setState({ sex: choice, locked: false });
              setChoice(null);
            } catch (cause) {
              setError(toFormError(cause, "Could not save."));
            } finally {
              setBusy(false);
            }
          }}
        >
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={confirm}
              disabled={busy}
              onChange={(e) => setConfirm(e.target.checked)}
            />
            This matches my school record.
          </label>
        </FormModal>
      </span>
    </div>
  );
}
