import { useState } from "react";
import { mutate } from "@/lib/api";
import { Button, FormField, FormModal, FormSection, ViewModal } from "./ui";
import { inputClass, toFormError, type FormError } from "./formUtils";

export type Review = {
  host_name?: string | null;
  opportunity_title?: string | null;
  similarity_score?: number;
  rank?: number;
  past_results?: { rating: number; count: number } | null;
  skills?: { name: string; has: boolean }[];
  distance_km?: number | null;
  available_slots?: number;
  made_after_placement?: boolean;
  moa_status?: string;
  generation_id?: string;
  generated_at?: string | null;
  id: number;
  student_name: string;
  student_enrollment_id: number;
  opportunity_id: number;
  /** Program and semester, for example "BSIT · AY 2025–2026 · 2nd Semester". */
  batch: string;
  placed_at?: { host_name: string; status: string } | null;
  program: string;
  explanation: string;
  history: {
    id: number;
    judgment: string;
    reason: string;
    approved_at: string;
    by?: string | null;
  }[];
  /** Worked out by the system for the coordinator to check; never a judgment until the coordinator saves it. */
  suggestion?: { judgment: "suitable" | "unsuitable" | null; reason: string };
};

/** What a saved judgment leads to. A student who already has a company has nothing left to approve. */
export function afterJudgment(record: Review, judgment: string) {
  const title = `Saved: ${record.student_name} is marked ${judgment === "suitable" ? "Suitable" : judgment === "unsuitable" ? "Not suitable" : "Unsure"}`;
  const placed = record.placed_at;
  if (placed && !["incomplete", "rejected", "cancelled"].includes(placed.status))
    return {
      title,
      detail: `There is nothing to approve: this student already has a company (${placed.host_name}). The placement does not change.`,
      approve: false,
    };
  if (judgment === "suitable")
    return {
      title,
      detail: "This company is now listed first for the student in Pending Approvals.",
      approve: true,
    };
  return { title, detail: "The student's placement does not change.", approve: false };
}

/** Students on one page of the judging box: two short columns on a computer, one on a phone. */
const JUDGE_PAGE = 10;
/** Answers the server takes in one request. */
const SEND = 5;

/**
 * Judging the students of one batch for one company, a short page at a time. Each switch starts at the system's
 * suggestion; the coordinator changes the ones they disagree with, goes Next to the end and saves. Only students on
 * pages the coordinator opened are saved, and the record says whether each suggestion was kept or changed.
 */
export function JudgeStudents({
  records,
  close,
}: {
  records: Review[];
  close: (saved: number) => void;
}) {
  const [from, setFrom] = useState(0),
    [seen, setSeen] = useState(JUDGE_PAGE),
    [changed, setChanged] = useState<Record<number, boolean>>({}),
    [detail, setDetail] = useState(false),
    [leaving, setLeaving] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  // Groups of five already saved (by their first student), so trying again after an error sends only the others.
  const [done, setDone] = useState<number[]>([]);
  const first = records[0];
  if (!first) return null;
  const page = records.slice(from, from + JUDGE_PAGE);
  const last = from + JUDGE_PAGE >= records.length;
  const fits = (r: Review) => changed[r.id] ?? r.suggestion?.judgment === "suitable";
  const checked = records.slice(0, seen);
  const go = (to: number) => {
    setFrom(to);
    setSeen(Math.max(seen, to + JUDGE_PAGE));
    setError("");
  };
  const leave = () => {
    if (busy) return;
    if (done.length || seen > JUDGE_PAGE || Object.keys(changed).length) setLeaving(true);
    else close(0);
  };
  const save = async () => {
    setBusy(true);
    setError("");
    const saved = new Set(done);
    const waiting = checked.map((_, i) => i).filter((i) => i % SEND === 0 && !saved.has(i));
    let failure: unknown = null;
    // The server takes five answers at a time; three requests go together so a long batch does not take long.
    const send = async () => {
      while (!failure && waiting.length) {
        const start = waiting.shift()!;
        try {
          await mutate("/recommendation-reviews/confirm", {
            answers: checked
              .slice(start, start + SEND)
              .map((r) => ({ id: r.id, judgment: fits(r) ? "suitable" : "unsuitable" })),
            suggestion_shown: true,
            confirm: true,
          });
          saved.add(start);
        } catch (cause) {
          failure ??= cause;
        }
      }
    };
    await Promise.all([send(), send(), send()]);
    if (!failure) {
      close(checked.length);
      return;
    }
    const kept = checked.filter((_, i) => saved.has(i - (i % SEND))).length;
    setDone([...saved]);
    setError(
      `${toFormError(failure, "Could not save the answers.").message} ${kept ? `${kept} of ${checked.length} are saved. ` : ""}Click Save to try again.`,
    );
    setBusy(false);
  };
  return (
    <ViewModal
      open
      size={records.length > SEND ? "lg" : "md"}
      onClose={leave}
      title={first.host_name ?? "Company not recorded"}
      description={`${first.batch} · Students ${from + 1} to ${from + page.length} of ${records.length}`}
      actions={
        leaving ? (
          <>
            <p className="mr-auto self-center text-sm font-medium text-foreground">
              Save the {checked.length} students you checked?
            </p>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() =>
                close(
                  done.length ? checked.filter((_, i) => done.includes(i - (i % SEND))).length : 0,
                )
              }
            >
              Don't save
            </Button>
            <Button disabled={busy} onClick={save}>
              {busy ? "Saving…" : "Save"}
            </Button>
          </>
        ) : (
          <>
            {from > 0 && (
              <Button variant="ghost" disabled={busy} onClick={() => go(from - JUDGE_PAGE)}>
                Back
              </Button>
            )}
            {last ? (
              <Button disabled={busy} onClick={save}>
                {busy ? "Saving…" : "Save"}
              </Button>
            ) : (
              <Button onClick={() => go(from + JUDGE_PAGE)}>Next</Button>
            )}
          </>
        )
      }
    >
      <div className="text-sm">
        <div className="h-1 rounded-full bg-muted" aria-hidden="true">
          <div
            className="h-full rounded-full bg-brand transition-[width] duration-300"
            style={{ width: `${(100 * (from + page.length)) / records.length}%` }}
          />
        </div>
        <div className="mt-3 flex items-center justify-between gap-3 text-muted-foreground">
          <p>Set by suggestion. Switch any you disagree with.</p>
          <button
            type="button"
            aria-expanded={detail}
            onClick={() => setDetail(!detail)}
            className="shrink-0 font-medium text-brand hover:underline"
          >
            {detail ? "Hide skills" : "Show skills"}
          </button>
        </div>
        <ul
          className={`mt-1 grid gap-x-10 ${records.length > SEND ? "md:grid-cols-2" : ""}`}
          aria-label="Students to judge"
        >
          {page.map((r, i) => {
            const on = fits(r);
            const skills = r.skills ?? [];
            const missing = skills.filter((skill) => !skill.has);
            return (
              <li
                key={r.id}
                className="flex items-center justify-between gap-4 border-b py-2.5 max-md:py-2"
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold text-foreground">{r.student_name}</p>
                  <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                    {skills.length > 0 && (
                      <span className="flex gap-0.5" aria-hidden="true">
                        {skills.map((skill, i) => (
                          <span
                            key={skill.name}
                            className={`h-1.5 w-3.5 rounded-full ${i < skills.length - missing.length ? "bg-success" : "bg-border"}`}
                          />
                        ))}
                      </span>
                    )}
                    <span>
                      {skills.length
                        ? `${skills.length - missing.length} of ${skills.length} skills`
                        : `No. ${r.rank ?? "?"} match for this student`}
                      {r.distance_km != null && ` · ${r.distance_km.toFixed(1)} km`}
                    </span>
                  </div>
                  {detail && missing.length > 0 && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Not listed: {missing.map((skill) => skill.name).join(", ")}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={on}
                  aria-label={`${r.student_name} is suitable`}
                  disabled={busy || done.includes(from + i - (i % SEND))}
                  onClick={() => setChanged({ ...changed, [r.id]: !on })}
                  className="flex shrink-0 items-center gap-2.5 rounded-full py-1 pl-2 disabled:opacity-60"
                >
                  <span
                    className={`text-xs font-medium ${on ? "text-success" : "text-muted-foreground"}`}
                  >
                    {on ? "Suitable" : "Not suitable"}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`relative h-6 w-11 rounded-full transition-colors duration-200 ${on ? "bg-brand-solid" : "bg-muted-foreground/40"}`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow-sm transition-transform duration-200 ${on ? "translate-x-5" : ""}`}
                    />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {error && (
          <p role="alert" className="mt-2 text-destructive">
            {error}
          </p>
        )}
      </div>
    </ViewModal>
  );
}

/** A student is suggested to a company that is one of the student's own best matches. */
export const TOP_MATCHES = 3;
const SUGGESTED_REASON: Record<string, string> = {
  suitable: "Suitable: the student's skills and location fit this internship.",
  unsuitable: "Not suitable: the internship does not fit the student's skills or location.",
  uncertain: "Unsure: more information is needed before deciding.",
};

export function RecommendationReview({
  record,
  saved,
  close,
  initial = null,
}: {
  record: Review;
  saved: (judgment: string) => void;
  close: () => void;
  /** Chosen on the row (quick review): preselected, with a suggested reason you can edit. */
  initial?: "suitable" | "unsuitable" | "uncertain" | null;
}) {
  const fields = record.explanation
    .split("\n")
    .map((line) => {
      const split = line.indexOf(":");
      return split < 0 ? null : [line.slice(0, split).trim(), line.slice(split + 1).trim()];
    })
    .filter((field): field is string[] => !!field);
  const keyFields = fields.filter(([key]) =>
    [
      "Opportunity",
      "Host",
      "Straight-line distance",
      "Available slots at generation",
      "Agreement status at generation",
      "Tasks",
    ].includes(key ?? ""),
  );
  const [judgment, setJudgment] = useState<string>(initial ?? "uncertain"),
    [reason, setReason] = useState(initial ? (SUGGESTED_REASON[initial] ?? "") : ""),
    [confirm, setConfirm] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<FormError | null>(null);
  return (
    <FormModal
      open
      size="lg"
      onClose={close}
      title={`Review recommendation for ${record.student_name}`}
      description={record.program}
      submitLabel="Save judgment"
      busy={busy}
      submitDisabled={!confirm || reason.trim().length < 10}
      error={error}
      onSubmit={async () => {
        setBusy(true);
        setError(null);
        try {
          await mutate(`/recommendation-reviews/${record.id}`, {
            judgment,
            reason: reason.trim(),
            confirm,
          });
          saved(judgment);
        } catch (cause) {
          setError(toFormError(cause, "Unable to save judgment."));
        } finally {
          setBusy(false);
        }
      }}
    >
      <FormSection title="Recommended placement">
        {keyFields.length > 0 && (
          <dl className="grid gap-x-6 gap-y-3 rounded-xl bg-muted/40 p-4 sm:grid-cols-2">
            {keyFields.map(([key, value]) => (
              <div key={key} className={key === "Tasks" ? "sm:col-span-2" : ""}>
                <dt className="text-xs text-muted-foreground">
                  {key === "Available slots at generation"
                    ? "Slots when generated"
                    : key === "Agreement status at generation"
                      ? "Memorandum of Agreement when generated"
                      : key}
                </dt>
                <dd className="mt-1 break-words text-sm font-medium">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer text-sm font-medium">Full match explanation</summary>
          <p className="mt-3 whitespace-pre-wrap break-words text-sm text-muted-foreground">
            {record.explanation || "No explanation recorded."}
          </p>
        </details>
        <p className="text-xs text-muted-foreground">
          Saved when the list was made. Check current slots and the Memorandum of Agreement before
          approving a placement.
        </p>
      </FormSection>
      <FormSection title="Your judgment">
        <fieldset>
          <legend className="mb-2 text-sm font-medium">
            Is this a good placement for the student? <span className="text-brand">*</span>
          </legend>
          <div className="grid gap-2 sm:grid-cols-3" role="radiogroup">
            {[
              ["suitable", "Suitable", "A good fit for the student."],
              ["unsuitable", "Not suitable", "Not a good fit."],
              ["uncertain", "Unsure", "Needs more information."],
            ].map(([value, label, hint]) => (
              <label
                key={value}
                className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm transition-colors ${judgment === value ? "border-brand bg-brand-soft/40" : "hover:bg-muted/50"}`}
              >
                <input
                  type="radio"
                  name="judgment"
                  value={value}
                  disabled={busy}
                  checked={judgment === value}
                  onChange={() => setJudgment(value ?? "uncertain")}
                  className="mt-0.5 accent-[var(--brand)]"
                />
                <span>
                  <span className="block font-medium">{label}</span>
                  <span className="text-xs text-muted-foreground">{hint}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <FormField
          label="Supporting reason"
          required
          helper={`${reason.trim().length} / 5000 characters. Minimum 10.`}
        >
          <textarea
            required
            name="reason"
            disabled={busy}
            minLength={10}
            maxLength={5000}
            className={inputClass}
            rows={4}
            placeholder="Explain why this recommendation is suitable, unsuitable, or needs more information."
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </FormField>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            name="confirm"
            required
            disabled={busy}
            className="mt-1"
            checked={confirm}
            onChange={(e) => setConfirm(e.target.checked)}
          />
          I confirm this judgment and its supporting reason.
        </label>
      </FormSection>
      <details className="border-t pt-4">
        <summary className="cursor-pointer text-sm font-semibold">
          Previous reviews ({record.history.length})
        </summary>
        {record.history.length === 0 ? (
          <p className="mt-2 text-sm">No judgments recorded.</p>
        ) : (
          <ul className="mt-2 space-y-2 text-sm">
            {record.history.map((h) => (
              <li key={h.id}>
                <span className="font-semibold capitalize">{h.judgment}</span>
                <p className="whitespace-pre-wrap break-words">{h.reason}</p>
                <time className="text-xs text-muted-foreground">
                  {new Date(h.approved_at).toLocaleString("en-PH", { timeZone: "Asia/Manila" })} ·
                  Manila time
                </time>
              </li>
            ))}
          </ul>
        )}
      </details>
    </FormModal>
  );
}
