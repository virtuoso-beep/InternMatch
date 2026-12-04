import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, mutate } from "@/lib/api";
import { Button, FormField, Modal, Pill } from "./ui";
import { Select } from "./Select";
import { inputClass, selectClass } from "./formUtils";
import { endAfter } from "@/lib/schedule";

export type MoveCandidate = {
  id: number;
  name: string;
  studentNumber: string;
  requirementsIncomplete: boolean;
};
type Target = {
  id: number;
  label: string;
  kind: "current" | "upcoming" | "ended";
  is_synthetic: boolean;
};
type Result = {
  data: {
    moved: { id: number; new_id: number; name: string }[];
    skipped: { id: number; name: string; message: string }[];
  };
  term: string;
};

const KIND: Record<Target["kind"], string> = {
  current: "current term",
  upcoming: "upcoming term",
  ended: "ended term (allowed for this batch only)",
};

/**
 * Student profiles → History → Move to next term. The coordinator picks the term and confirms; each student gets a
 * new enrollment there ("Not placed", waiting for endorsement). The old record stays in History as "Moved to …".
 * A student already in that term is skipped with a message; the others move.
 */
export function MoveToTermDialog({
  students,
  onClose,
  onDone,
}: {
  students: MoveCandidate[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [targets, setTargets] = useState<Target[] | null>(null);
  const [term, setTerm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  useEffect(() => {
    let active = true;
    const query = students.map((s) => `enrollment_ids[]=${s.id}`).join("&");
    api<{ data: Target[] }>(`/enrollments/move-targets?${query}`)
      .then((value) => {
        if (!active) return;
        setTargets(value.data);
        setTerm(String(value.data[0]?.id ?? ""));
      })
      .catch((cause: Error) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, [students]);
  const chosen = targets?.find((t) => String(t.id) === term);
  const count = `${students.length} ${students.length === 1 ? "student" : "students"}`;

  return (
    <Modal
      open
      size="md"
      onClose={result ? onDone : onClose}
      dismissible={!busy}
      title={result ? "Move to next term: done" : `Move ${count} to the next term`}
      description={
        result
          ? undefined
          : "Each student is added to the chosen term as Not placed (waiting for endorsement). Their old record stays in History and shows Moved to the new term. Attendance, logs, evaluations and documents are not copied."
      }
      footer={
        result ? (
          <Button onClick={onDone}>Close</Button>
        ) : (
          <>
            <Button variant="outline" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button
              disabled={busy || !chosen}
              onClick={async () => {
                setBusy(true);
                setError("");
                try {
                  const value = await mutate<Result>("/enrollments/move", {
                    enrollment_ids: students.map((s) => s.id),
                    academic_term_id: Number(term),
                  });
                  setResult(value);
                  if (value.data.moved.length)
                    toast.success(
                      `${value.data.moved.length} moved to ${value.term}${value.data.skipped.length ? `, ${value.data.skipped.length} skipped` : ""}`,
                    );
                  else toast.warning("No student was moved");
                } catch (cause) {
                  setError(cause instanceof Error ? cause.message : "Unable to move the students.");
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? "Moving…" : `Move ${count}`}
            </Button>
          </>
        )
      }
    >
      {error && (
        <p role="alert" className="mb-3 rounded-lg bg-brand-soft p-3 text-sm">
          {error}
        </p>
      )}
      {result ? (
        <div className="space-y-3 text-sm">
          <p>
            <b>{result.data.moved.length}</b> moved to <b>{result.term}</b>.
          </p>
          {result.data.skipped.length > 0 && (
            <div>
              <p className="font-semibold">Not moved ({result.data.skipped.length}):</p>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                {result.data.skipped.map((item) => (
                  <li key={item.id}>{item.message}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <FormField
            label="Move to"
            helper={
              chosen
                ? `This is the ${KIND[chosen.kind]}.`
                : "Only the current or an upcoming term can be chosen."
            }
          >
            {!targets ? (
              <p role="status" className="text-sm text-muted-foreground">
                Loading terms…
              </p>
            ) : targets.length === 0 ? (
              <p className="text-sm">
                There is no current or upcoming term these students can be moved to. Add the term
                first (Academic setup).
              </p>
            ) : (
              <Select
                aria-label="Move to term"
                className={selectClass}
                value={term}
                onChange={(event) => setTerm(event.target.value)}
              >
                {targets.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                    {t.kind === "current"
                      ? " (current)"
                      : t.kind === "upcoming"
                        ? " (upcoming)"
                        : ""}
                    {t.is_synthetic ? " · test data" : ""}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <div>
            <p className="mb-1 text-sm font-semibold">Students ({students.length})</p>
            <ul className="max-h-60 divide-y overflow-y-auto rounded-lg border border-border text-sm">
              {students.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                  <span className="font-medium">{s.name}</span>
                  <span className="text-xs text-muted-foreground">{s.studentNumber}</span>
                  {s.requirementsIncomplete && <Pill tone="warn">Requirements incomplete</Pill>}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </Modal>
  );
}

/**
 * Extend internship: an internship that ended before the required hours continues at the same company until the
 * chosen date. The end date is suggested from the hours left (8 hours a day, weekdays, holidays skipped).
 */
export function ExtendInternshipDialog({
  placementId,
  name,
  hoursLeft,
  holidays,
  onClose,
  onDone,
}: {
  placementId: number;
  name: string;
  hoursLeft: number;
  holidays: string[];
  onClose: () => void;
  onDone: () => void;
}) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
  const suggested = endAfter(today, { hours: hoursLeft, perDay: 8, holidays }).end;
  const [endsOn, setEndsOn] = useState(suggested);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Modal
      open
      size="sm"
      onClose={onClose}
      dismissible={!busy}
      title={`Extend ${name}'s internship`}
      description={`${hoursLeft} hours are left. The student continues at the same company, with the same supervisor, from today. The hours already certified still count.`}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            disabled={busy || !endsOn}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await mutate(`/placements/${placementId}/extend`, {
                  ends_on: endsOn,
                  note: note || null,
                });
                toast.success(`${name}'s internship is extended to ${endsOn}`);
                onDone();
              } catch (cause) {
                setError(
                  cause instanceof Error ? cause.message : "Unable to extend the internship.",
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Extending…" : "Extend internship"}
          </Button>
        </>
      }
    >
      {error && (
        <p role="alert" className="mb-3 rounded-lg bg-brand-soft p-3 text-sm">
          {error}
        </p>
      )}
      <div className="space-y-3">
        <FormField
          label="New end date"
          helper={`Suggested: ${suggested} (${hoursLeft} hours at 8 hours a day, weekdays only, holidays skipped).`}
        >
          <input
            type="date"
            className={inputClass}
            min={today}
            value={endsOn}
            onChange={(event) => setEndsOn(event.target.value)}
          />
        </FormField>
        <FormField label="Note (optional)">
          <textarea
            className={inputClass}
            rows={2}
            maxLength={1000}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </FormField>
      </div>
    </Modal>
  );
}
