import { Select } from "./Select";
import { useEffect, useState, type ReactNode } from "react";
import { Download, FileText, Plus, RotateCcw, SquarePen } from "lucide-react";
import { toast } from "sonner";
import { api, mutate } from "@/lib/api";
import { useSessionUser } from "./SessionGuard";
import {
  Button,
  Card,
  CardTitle,
  FilterTabs,
  FormField,
  FormModal,
  FormSection,
  Pill,
  ViewModal,
  formatRating,
} from "./ui";
import { ConfirmButton, ReasonButton } from "./actions";
import { inputClass, toFormError, type FormError } from "./formUtils";
import { OfficialEvaluationForm } from "./OfficialEvaluationForm";
import { SignButton } from "./MySignature";
import { RecordCard } from "./RecordWindow";
import {
  detailsFrom,
  type FormContext,
  type FormDetails,
  type StoredDetails,
} from "./officialForms";

type Criterion = { id: number; name: string; max_score: string; weight: string };
type Rubric = { id: number; code: string; name: string; version: number; criteria: Criterion[] };
type Score = { evaluation_criterion_id: number; score: string; comments?: string | null };
type Evaluation = {
  id: number;
  period: string;
  status: string;
  comments: string | null;
  weighted_percentage: number | null;
  form_details: StoredDetails | null;
  is_synthetic?: boolean;
  evaluation_rubric: Rubric;
  scores: Score[];
  evaluator_id: number;
  evaluator: { name: string };
};
type Payload = {
  data: Evaluation[];
  rubric: Rubric | null;
  hte_rubric: Rubric | null;
  context: FormContext;
  can_evaluate_host: boolean;
};
type Form = "student" | "hte";
type Draft = {
  form: Form;
  rubric: Rubric;
  period: string;
  comments: string;
  status: string;
  scores: Record<number, string>;
  notes: Record<number, string>;
  details: FormDetails;
  existing: boolean;
  returned?: { reason: string; by?: string | undefined } | undefined;
};

/** The two official UM forms (Academic Affairs Office). */
const STUDENT_FORM = "F-13050-010";
const HTE_FORM = "F-13050-026";
/** The student's rating of the company. */
export const HTE_PERIOD = "HTE evaluation";
const official = (rubric: Rubric) => rubric.code === STUDENT_FORM || rubric.code === HTE_FORM;

/** Rating scales printed on the forms, 5 down to 1. */
const SCALE: Record<string, string[]> = {
  [STUDENT_FORM]: [
    "Very High Competent",
    "Highly Competent",
    "Moderately Competent",
    "Less Competent",
    "Not Yet Competent",
  ],
  [HTE_FORM]: [
    "Very Strongly Agree",
    "Strongly Agree",
    "Neither Agree nor Disagree",
    "Disagree",
    "Strongly Disagree",
  ],
};

/** Section headings as printed on the forms. */
const SECTIONS: Record<string, string> = {
  I: "I. Career-Specific Competencies",
  II: "II. General Competencies",
  III: "III. Demonstration of University Core Values",
  "The Supervisor": "The Supervisor",
  Facilities: "The company OJT Designated Facilities/Laboratories/Offices/work stations",
  "The Company": "The Company",
};

/** Splits a stored criterion into its form section, short title and printed description. */
function describe(name: string): { section: string; title: string; detail: string } {
  const roman = name.match(/^(III|II|I)\. ([^:]+): (.*)$/);
  if (roman) {
    return {
      section: SECTIONS[roman[1] ?? ""] ?? "",
      title: roman[2] ?? name,
      detail: roman[3] ?? "",
    };
  }
  const hte = name.match(/^(The Supervisor|Facilities|The Company) (\d+\.) (.*)$/);
  if (hte) {
    return { section: SECTIONS[hte[1] ?? ""] ?? "", title: `${hte[2]} ${hte[3]}`, detail: "" };
  }
  return { section: "", title: name, detail: "" };
}

const payload = (draft: Draft, status: string) => ({
  form: draft.form,
  details: {
    ...draft.details,
    tasks: draft.details.tasks
      .filter((line) => line.task || line.hours || line.rating)
      .map((line) => ({
        task: line.task,
        hours: line.hours === "" ? null : Number(line.hours),
        rating: line.rating === "" ? null : Number(line.rating),
      })),
  },
  period: draft.form === "hte" ? HTE_PERIOD : draft.period,
  status,
  comments: draft.comments || null,
  scores: draft.rubric.criteria
    .filter((item) => draft.scores[item.id] !== undefined && draft.scores[item.id] !== "")
    .map((item) => ({
      criterion_id: item.id,
      score: Number(draft.scores[item.id]),
      comments: draft.notes[item.id] || null,
    })),
});

const fromEvaluation = (item: Evaluation, context: FormContext): Draft => ({
  form: item.period === HTE_PERIOD ? "hte" : "student",
  rubric: item.evaluation_rubric,
  period: item.period,
  comments: item.comments ?? "",
  status: "draft",
  scores: Object.fromEntries(
    item.scores.map((score) => [score.evaluation_criterion_id, String(Number(score.score))]),
  ),
  notes: Object.fromEntries(
    item.scores
      .filter((score) => score.comments)
      .map((score) => [score.evaluation_criterion_id, score.comments ?? ""]),
  ),
  details: detailsFrom(item.form_details, context),
  existing: true,
  returned: item.form_details?.returned_reason
    ? { reason: item.form_details.returned_reason, by: item.form_details.returned_by }
    : undefined,
});

const blank = (form: Form, rubric: Rubric, context: FormContext): Draft => ({
  form,
  rubric,
  period: form === "hte" ? HTE_PERIOD : "",
  comments: "",
  status: "draft",
  scores: {},
  notes: {},
  details: detailsFrom(null, context),
  existing: false,
});

/**
 * The evaluation on one screen: the overall rating, then each section with a short title, a 5-step bar
 * and the scale word for the rating. The full printed sheet is one tab away.
 */
function RatingSummary({ item }: { item: Evaluation }) {
  const scale = SCALE[item.evaluation_rubric.code] ?? [];
  const scores = new Map(
    item.scores.map((score) => [score.evaluation_criterion_id, Number(score.score)]),
  );
  const groups = new Map<
    string,
    { id: number; title: string; score: number | undefined; max: number }[]
  >();
  for (const criterion of item.evaluation_rubric.criteria) {
    const part = describe(criterion.name);
    const key = part.section || "Ratings";
    const rows = groups.get(key) ?? [];
    rows.push({
      id: criterion.id,
      title: part.title.replace(/^\d+\.\s*/, ""),
      score: scores.get(criterion.id),
      max: Number(criterion.max_score) || 5,
    });
    groups.set(key, rows);
  }
  const overall = item.weighted_percentage === null ? null : (item.weighted_percentage / 100) * 5;
  const word = (value: number | undefined) =>
    value === undefined ? "Not rated" : (scale[5 - Math.round(value)] ?? "");
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-4 rounded-xl border bg-gradient-to-br from-brand/5 to-transparent p-4">
        <div className="grid size-16 place-items-center rounded-full bg-brand-solid text-xl font-bold text-brand-solid-foreground">
          {overall === null ? "—" : overall.toFixed(1)}
        </div>
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Overall rating
          </p>
          <p className="text-lg font-semibold">
            {overall === null
              ? "Not every item is rated yet"
              : `${overall.toFixed(2)} of 5 · ${word(overall)}`}
          </p>
          <p className="text-xs text-muted-foreground">
            5 is the highest. Open "Printed form" to see the full sheet.
          </p>
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {[...groups.entries()].map(([section, rows]) => {
          const rated = rows.filter((row) => row.score !== undefined);
          const average = rated.length
            ? rated.reduce((sum, row) => sum + (row.score ?? 0), 0) / rated.length
            : undefined;
          return (
            <section key={section} className="rounded-xl border p-3">
              <div className="mb-2 flex items-baseline justify-between gap-2">
                <h4 className="text-sm font-semibold">{section}</h4>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {average === undefined ? "Not rated" : `Average ${average.toFixed(1)}`}
                </span>
              </div>
              <ul className="space-y-1.5">
                {rows.map((row) => (
                  <li key={row.id} className="flex items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1 truncate" title={row.title}>
                      {row.title}
                    </span>
                    <span className="flex shrink-0 gap-0.5" aria-hidden="true">
                      {Array.from({ length: row.max }, (_, i) => (
                        <span
                          key={i}
                          className={`h-2 w-4 rounded-full ${row.score !== undefined && i < Math.round(row.score) ? "bg-brand" : "bg-muted"}`}
                        />
                      ))}
                    </span>
                    <span className="w-8 shrink-0 text-right font-semibold tabular-nums">
                      {row.score === undefined ? "—" : row.score}
                    </span>
                    <span className="sr-only">
                      {row.score === undefined
                        ? "not rated"
                        : `${row.score} of ${row.max}, ${word(row.score)}`}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      {item.comments && (
        <div className="rounded-xl border p-3 text-sm">
          <p className="mb-1 font-semibold">Comments</p>
          <p className="whitespace-pre-wrap text-muted-foreground">{item.comments}</p>
        </div>
      )}
      {scale.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Scale: {scale.map((label, i) => `${5 - i} ${label}`).join(" · ")}
        </p>
      )}
    </div>
  );
}

const pdfUrl = (placementId: number, evaluationId: number) =>
  `/api/v1/placements/${placementId}/evaluations/${evaluationId}/pdf`;

export function EvaluationPanel({
  placementId,
  placementStatus,
}: {
  placementId: number;
  placementStatus: string;
}) {
  const user = useSessionUser();
  const [data, setData] = useState<Payload | null>(null);
  const [message, setMessage] = useState("");
  const [revision, setRevision] = useState(0);
  const [editor, setEditor] = useState<Draft | null>(null);
  const [viewing, setViewing] = useState<Evaluation | null>(null);
  const [view, setView] = useState("Summary");
  useEffect(() => {
    let active = true;
    api<Payload>(`/placements/${placementId}/evaluations`)
      .then((value) => {
        if (active) setData(value);
      })
      .catch((cause: Error) => {
        if (active) setMessage(cause.message);
      });
    return () => {
      active = false;
    };
  }, [placementId, revision]);
  const refresh = () => setRevision((value) => value + 1);
  const canEvaluate =
    user.role === "supervisor" && ["active", "completed"].includes(placementStatus);
  const byStudent = data?.data.filter((item) => item.period === HTE_PERIOD) ?? [];
  const bySupervisor = data?.data.filter((item) => item.period !== HTE_PERIOD) ?? [];
  const hteDone = byStudent.find((item) => item.status === "submitted");
  const hteDraft = byStudent.find((item) => item.status === "draft");
  const completed = placementStatus === "completed";
  /** The person who filled in the form may change it: the supervisor their rating, the intern their company rating. */
  const mayFill = (item: Evaluation) =>
    item.evaluator_id === user.id &&
    (item.period === HTE_PERIOD ? Boolean(data?.can_evaluate_host) : canEvaluate);
  /** A submitted form can be opened again by its writer until the coordinator countersigns it. */
  const mayReopen = (item: Evaluation) =>
    item.status === "submitted" &&
    !completed &&
    mayFill(item) &&
    !item.form_details?.coordinator_signed_by;
  const reopen = (item: Evaluation, reason?: string) =>
    mutate(`/placements/${placementId}/evaluations/${item.id}/reopen`, reason ? { reason } : {});
  const editAgain = (item: Evaluation) =>
    reopen(item).then(() => {
      setViewing(null);
      setEditor(fromEvaluation(item, data!.context));
    });

  const staff = user.role === "coordinator" || user.role === "admin";
  const show = (item: Evaluation) => {
    setView("Summary");
    setViewing(item);
  };
  const Frame = staff ? "div" : Card;
  return (
    <Frame>
      {!staff && <CardTitle>Evaluations</CardTitle>}
      {message && (
        <p role="status" className="mb-3">
          {message}
        </p>
      )}

      {staff && data && (
        <div className="grid items-stretch gap-4 md:grid-cols-2">
          {bySupervisor
            .filter((item) => !item.period.startsWith(HTE_PERIOD))
            .map((item, _, list) => (
              <EvaluationCard
                key={item.id}
                title={`Supervisor’s rating of the student${list.length > 1 ? `: ${item.period}` : ""}`}
                item={item}
                about={null}
                placementId={placementId}
                onView={() => show(item)}
              />
            ))}
          {!bySupervisor.some((item) => !item.period.startsWith(HTE_PERIOD)) && (
            <MissingCard title="Supervisor’s rating of the student">
              {data.rubric
                ? "Not filled in yet. The supervisor does this before the internship can be completed."
                : "No evaluation form is set up for this program yet."}
            </MissingCard>
          )}
          {byStudent.map((item) => (
            <EvaluationCard
              key={item.id}
              title="Student’s rating of the company"
              item={item}
              about={data.context.hte_name}
              placementId={placementId}
              onView={() => show(item)}
            />
          ))}
          {!byStudent.length && data.hte_rubric && (
            <MissingCard title="Student’s rating of the company">
              Not filled in yet. The student does this before the internship can be completed.
            </MissingCard>
          )}
          {bySupervisor
            .filter((item) => item.period.startsWith(HTE_PERIOD))
            .map((item) => (
              <EvaluationCard
                key={item.id}
                title="Coordinator’s rating of the company"
                item={item}
                about={data.context.hte_name}
                placementId={placementId}
                onView={() => show(item)}
              />
            ))}
        </div>
      )}
      {staff && !data && !message && <p role="status">Loading evaluations…</p>}

      {!staff && (
        <section className="mb-6">
          <h3 className="text-sm font-semibold">HTE to Intern: the supervisor rates the intern</h3>
          <p className="mb-3 text-xs text-muted-foreground">
            {data?.rubric
              ? `${data.rubric.name}. Needed before the internship can be marked Completed.`
              : "Filled in by the company supervisor."}
          </p>
          {data && !data.rubric && (
            <p className="text-sm">No evaluation form is set up for this program yet.</p>
          )}
          {canEvaluate && data?.rubric && (
            <div className="mb-3">
              <Button onClick={() => setEditor(blank("student", data.rubric!, data.context))}>
                <Plus size={16} aria-hidden="true" />
                Fill in the evaluation
              </Button>
            </div>
          )}
          {data && bySupervisor.length === 0 && (
            <p className="text-sm text-muted-foreground">No evaluation yet.</p>
          )}
          <div className="divide-y">
            {bySupervisor.map((item) => (
              <EvaluationRow
                key={item.id}
                item={item}
                placementId={placementId}
                context={data!.context}
                editable={canEvaluate && item.status === "draft"}
                reopenable={mayReopen(item)}
                onView={() => {
                  setView("Summary");
                  setViewing(item);
                }}
                onEdit={() => setEditor(fromEvaluation(item, data!.context))}
                onReopen={() => editAgain(item)}
                onDone={refresh}
              />
            ))}
          </div>
        </section>
      )}

      {data?.hte_rubric && user.role === "student" && (
        <section className="border-t border-border pt-5">
          <h3 className="text-sm font-semibold">Intern to HTE: the intern rates the company</h3>
          <p className="mb-3 text-xs text-muted-foreground">
            {data.hte_rubric.name}. Filled in by the intern. Needed before the internship can be
            marked Completed.
          </p>
          {data.can_evaluate_host && !hteDone && !hteDraft && (
            <div className="mb-3">
              <Button onClick={() => setEditor(blank("hte", data.hte_rubric!, data.context))}>
                <Plus size={16} aria-hidden="true" />
                Fill in the company evaluation
              </Button>
            </div>
          )}
          {byStudent.length === 0 && (
            <p className="text-sm text-muted-foreground">You have not evaluated the company yet.</p>
          )}
          <div className="divide-y">
            {byStudent.map((item) => (
              <EvaluationRow
                key={item.id}
                item={item}
                placementId={placementId}
                context={data.context}
                editable={data.can_evaluate_host && item.status === "draft"}
                reopenable={mayReopen(item)}
                onView={() => {
                  setView("Summary");
                  setViewing(item);
                }}
                onEdit={() => setEditor(fromEvaluation(item, data.context))}
                onReopen={() => editAgain(item)}
                onDone={refresh}
              />
            ))}
          </div>
        </section>
      )}

      {viewing && data && (
        <ViewModal
          open
          size="xl"
          onClose={() => setViewing(null)}
          title={`${viewing.evaluation_rubric.code}: ${viewing.evaluation_rubric.name.replace(/ \(F-.*\)$/, "")}`}
          description={`${viewing.period === HTE_PERIOD ? "Filled in by" : "Rated by"} ${viewing.evaluator.name} · ${viewing.status === "submitted" ? "Submitted" : "Draft"}`}
          actions={
            <>
              {viewing.status === "draft" && mayFill(viewing) && (
                <Button
                  variant="outline"
                  onClick={() => {
                    setViewing(null);
                    setEditor(fromEvaluation(viewing, data.context));
                  }}
                >
                  <SquarePen size={16} aria-hidden="true" />
                  Edit form
                </Button>
              )}
              {mayReopen(viewing) && (
                <ConfirmButton
                  variant="outline"
                  title="Edit this evaluation again?"
                  description="The form becomes a draft again so you can change it. Any signature on it is removed. Submit it again to send it to the practicum coordinator."
                  confirmLabel="Edit again"
                  success="You can edit the form now"
                  onConfirm={() => editAgain(viewing)}
                  onDone={refresh}
                >
                  <SquarePen size={16} aria-hidden="true" />
                  Edit again
                </ConfirmButton>
              )}
              {user.role === "coordinator" && viewing.status === "submitted" && !completed && (
                <ReasonButton
                  variant="outline"
                  title="Return this evaluation for correction?"
                  description={`It goes back to ${viewing.evaluator.name} as a draft. Signatures on it are removed, and it must be submitted and signed again.`}
                  label="What needs to be corrected"
                  minLength={3}
                  submitLabel="Return for correction"
                  success="Evaluation returned for correction"
                  onSubmit={(reason) => reopen(viewing, reason).then(() => setViewing(null))}
                  onDone={refresh}
                >
                  <RotateCcw size={16} aria-hidden="true" />
                  Return for correction
                </ReasonButton>
              )}
              {viewing.status === "submitted" &&
                viewing.evaluation_rubric.code === STUDENT_FORM &&
                (user.role === "coordinator" ||
                  (user.role === "supervisor" &&
                    viewing.evaluator_id === user.id &&
                    !viewing.form_details?.supervisor_signed_by)) && (
                  <SignButton
                    title={
                      user.role === "coordinator"
                        ? "Countersign this evaluation?"
                        : "Sign this evaluation?"
                    }
                    signer={user.name}
                    onSign={() =>
                      mutate<{ data: { signed_as: string; signed_by: string; signed_at: string } }>(
                        `/placements/${placementId}/evaluations/${viewing.id}/sign`,
                        {},
                      ).then((result) => {
                        setViewing({
                          ...viewing,
                          form_details: {
                            ...(viewing.form_details ?? {}),
                            [`${result.data.signed_as}_signed_by`]: result.data.signed_by,
                            [`${result.data.signed_as}_signed_at`]: result.data.signed_at,
                          },
                        });
                        toast.success("Signed");
                        refresh();
                      })
                    }
                  >
                    {user.role === "coordinator"
                      ? viewing.form_details?.coordinator_signed_by
                        ? "Sign again"
                        : "Countersign"
                      : "Sign"}
                  </SignButton>
                )}
              <a
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand-solid px-3 text-sm font-medium text-brand-solid-foreground"
                href={pdfUrl(placementId, viewing.id)}
              >
                <Download size={16} aria-hidden="true" />
                Export PDF
              </a>
            </>
          }
        >
          <div className="mb-4">
            <FilterTabs
              label="How to show the evaluation"
              value={view}
              onChange={setView}
              options={[
                ["Summary", "Summary", undefined],
                ["Printed form", "Printed form", undefined],
              ]}
            />
          </div>
          {view === "Summary" ? (
            <RatingSummary item={viewing} />
          ) : (
            <OfficialEvaluationForm
              code={viewing.evaluation_rubric.code}
              criteria={viewing.evaluation_rubric.criteria}
              context={data.context}
              evaluatorName={viewing.evaluator.name}
              details={detailsFrom(viewing.form_details, data.context)}
              scores={Object.fromEntries(
                viewing.scores.map((score) => [
                  score.evaluation_criterion_id,
                  String(Number(score.score)),
                ]),
              )}
              comments={viewing.comments ?? ""}
              synthetic={Boolean(viewing.is_synthetic)}
            />
          )}
          {viewing.evaluation_rubric.code === STUDENT_FORM && (
            <p className="mt-3 text-sm text-muted-foreground">
              {viewing.form_details?.supervisor_signed_by
                ? `Signed by ${viewing.form_details.supervisor_signed_by}`
                : "Not signed by the HTE Supervisor yet"}
              {" · "}
              {viewing.form_details?.coordinator_signed_by
                ? `Countersigned by ${viewing.form_details.coordinator_signed_by}`
                : "Not countersigned by the coordinator yet"}
            </p>
          )}
        </ViewModal>
      )}

      {editor && data && official(editor.rubric) && (
        <OfficialEditor
          placementId={placementId}
          initial={editor}
          context={data.context}
          evaluatorName={user.name}
          returned={editor.returned}
          onClose={() => setEditor(null)}
          onSaved={() => {
            setEditor(null);
            refresh();
          }}
        />
      )}
      {editor && !official(editor.rubric) && (
        <EvaluationModal
          placementId={placementId}
          initial={editor}
          onClose={() => setEditor(null)}
          onSaved={() => {
            setEditor(null);
            refresh();
          }}
        />
      )}
    </Frame>
  );
}

function MissingCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <RecordCard>
      <h3 className="text-base font-semibold">{title}</h3>
      <p className="mt-1 text-[0.9375rem] text-muted-foreground">{children}</p>
    </RecordCard>
  );
}

/** Coordinator: one evaluation with its rating, the form and its PDF. */
function EvaluationCard({
  title,
  item,
  about,
  placementId,
  onView,
}: {
  title: string;
  item: Evaluation;
  /** The company that is rated; the rating is then on the form, not on the card. */
  about: string | null;
  placementId: number;
  onView: () => void;
}) {
  const { evaluation_rubric: rubric, form_details: details } = item;
  const rating = item.weighted_percentage === null ? null : (item.weighted_percentage / 100) * 5;
  const scores = new Map(item.scores.map((score) => [score.evaluation_criterion_id, score]));
  const returned = item.status === "draft" && details?.returned_reason;
  return (
    <RecordCard className="flex flex-col">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold">{title}</h3>
          <p className="text-[0.9375rem] text-muted-foreground">
            By {item.evaluator.name} · {official(rubric) ? `Form ${rubric.code}` : rubric.name}
          </p>
        </div>
        <Pill tone={item.status === "submitted" ? "success" : returned ? "warn" : "muted"}>
          {item.status === "submitted" ? "Submitted" : returned ? "Returned" : "Draft"}
        </Pill>
      </div>
      {returned && (
        <p className="mt-3 rounded-lg bg-warn-soft px-3 py-2 text-[0.9375rem] text-warn">
          {details.returned_by ?? "The coordinator"} asked for a correction: {returned}
        </p>
      )}
      <div className="flex min-h-14 flex-1 items-center gap-4 py-2 text-[0.9375rem]">
        {rating === null ? (
          <p>Not every item is rated yet</p>
        ) : about ? (
          <p>About {about}</p>
        ) : (
          <>
            <p className="shrink-0 text-muted-foreground">
              <strong className="text-3xl font-bold text-foreground tabular-nums">
                {rating.toFixed(2)}
              </strong>{" "}
              out of 5
            </p>
            <span
              aria-hidden="true"
              className="h-2 flex-1 overflow-hidden rounded-full bg-foreground/10"
            >
              <span
                className="block h-full rounded-full bg-brand"
                style={{ width: `${(rating / 5) * 100}%` }}
              />
            </span>
          </>
        )}
      </div>
      {official(rubric) ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={onView}>
            <FileText size={16} aria-hidden="true" />
            View form
          </Button>
          <a
            className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-input bg-card px-5 text-sm font-semibold shadow-xs hover:bg-muted"
            href={pdfUrl(placementId, item.id)}
          >
            <Download size={16} aria-hidden="true" />
            Export PDF
          </a>
        </div>
      ) : (
        <>
          <ul className="space-y-1 text-sm">
            {rubric.criteria.map((criterion) => (
              <li key={criterion.id}>
                {criterion.name}:{" "}
                {scores.has(criterion.id) ? Number(scores.get(criterion.id)!.score) : "Not scored"}{" "}
                / {Number(criterion.max_score)}
                {scores.get(criterion.id)?.comments && (
                  <span className="block whitespace-pre-line text-muted-foreground">
                    {scores.get(criterion.id)!.comments}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {item.comments && <p className="mt-2 text-[0.9375rem]">{item.comments}</p>}
        </>
      )}
    </RecordCard>
  );
}

function EvaluationRow({
  item,
  placementId,
  context,
  editable,
  reopenable,
  onView,
  onEdit,
  onReopen,
  onDone,
}: {
  item: Evaluation;
  placementId: number;
  context: FormContext;
  editable: boolean;
  reopenable: boolean;
  onView: () => void;
  onEdit: () => void;
  onReopen: () => Promise<unknown>;
  onDone: () => void;
}) {
  const isOfficial = official(item.evaluation_rubric);
  const scores = new Map(item.scores.map((score) => [score.evaluation_criterion_id, score]));
  let lastSection = "";
  return (
    <section className="space-y-2 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-semibold">
          {item.period === HTE_PERIOD ? "HTE evaluation" : item.period} · {item.evaluator.name}
        </p>
        <Pill tone={item.status === "submitted" ? "success" : "muted"}>
          {item.status === "submitted" ? "Submitted" : "Draft"}
        </Pill>
        {item.status === "draft" && item.form_details?.returned_reason && (
          <Pill tone="warn">Returned for correction</Pill>
        )}
      </div>
      {item.status === "draft" && item.form_details?.returned_reason && (
        <p className="rounded-lg border border-warn/40 bg-warn-soft p-2 text-foreground">
          {item.form_details.returned_by ?? "The coordinator"} asked for a correction:{" "}
          {item.form_details.returned_reason}
        </p>
      )}
      <p className="text-muted-foreground">
        {item.evaluation_rubric.name} · Overall rating:{" "}
        {item.weighted_percentage === null
          ? "Incomplete"
          : official(item.evaluation_rubric)
            ? `${((item.weighted_percentage / 100) * 5).toFixed(2)} of 5`
            : formatRating(item.weighted_percentage)}
      </p>
      {isOfficial && (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={onView}>
            <FileText size={14} aria-hidden="true" />
            View form
          </Button>
          <a
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-sm font-medium hover:bg-muted"
            href={pdfUrl(placementId, item.id)}
          >
            <Download size={14} aria-hidden="true" />
            Export PDF
          </a>
          {reopenable && (
            <ConfirmButton
              size="sm"
              variant="outline"
              title="Edit this evaluation again?"
              description="The form becomes a draft again so you can change it. Any signature on it is removed. Submit it again to send it to the practicum coordinator."
              confirmLabel="Edit again"
              success="You can edit the form now"
              onConfirm={onReopen}
              onDone={onDone}
            >
              <SquarePen size={14} aria-hidden="true" />
              Edit again
            </ConfirmButton>
          )}
        </div>
      )}
      {!isOfficial && (
        <ul className="space-y-1">
          {item.evaluation_rubric.criteria.map((criterion) => {
            const part = describe(criterion.name);
            const heading = part.section && part.section !== lastSection ? part.section : "";
            lastSection = part.section || lastSection;
            const score = scores.get(criterion.id);
            return (
              <li key={criterion.id}>
                {heading && <p className="mt-2 text-xs font-semibold uppercase">{heading}</p>}
                <span>
                  {part.title}: {score ? Number(score.score) : "Not scored"} /{" "}
                  {Number(criterion.max_score)}
                </span>
                {score?.comments && (
                  <span className="block whitespace-pre-line text-xs text-muted-foreground">
                    {score.comments}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!isOfficial && item.comments && <p>{item.comments}</p>}
      {editable && (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={onEdit}>
            {isOfficial ? "Continue filling in" : "Edit draft"}
          </Button>
          <ConfirmButton
            size="sm"
            variant="primary"
            disabled={item.evaluation_rubric.criteria.some(
              (criterion) => !scores.has(criterion.id),
            )}
            title="Submit this evaluation to the practicum coordinator?"
            description="It is sent to the practicum coordinator and counts toward completing the internship. You can still edit it again until the coordinator countersigns it."
            confirmLabel="Submit"
            success="Evaluation sent to the coordinator"
            onConfirm={() =>
              mutate(
                `/placements/${placementId}/evaluations`,
                payload(fromEvaluation(item, context), "submitted"),
              )
            }
            onDone={onDone}
          >
            Submit to coordinator
          </ConfirmButton>
        </div>
      )}
    </section>
  );
}

function EvaluationModal({
  placementId,
  initial,
  onClose,
  onSaved,
}: {
  placementId: number;
  initial: Draft;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const final = draft.status === "submitted";
  const isOfficial = official(draft.rubric);
  const scale = SCALE[draft.rubric.code] ?? [];
  const sections = draft.rubric.criteria.reduce<{ title: string; items: Criterion[] }[]>(
    (groups, item) => {
      const title = describe(item.name).section || "Scores";
      const last = groups[groups.length - 1];
      if (last && last.title === title) last.items.push(item);
      else groups.push({ title, items: [item] });
      return groups;
    },
    [],
  );
  const setScore = (id: number, value: string) =>
    setDraft((d) => ({ ...d, scores: { ...d.scores, [id]: value } }));
  return (
    <FormModal
      open
      size="lg"
      onClose={onClose}
      title={
        draft.form === "hte"
          ? "Evaluate the company"
          : initial.existing
            ? `Edit evaluation: ${initial.period}`
            : "Add evaluation"
      }
      description={
        isOfficial
          ? `${draft.rubric.name}. Rating scale: ${scale
              .map((label, index) => `${5 - index} - ${label}`)
              .join(", ")}.`
          : `${draft.rubric.name} · Version ${draft.rubric.version}.`
      }
      submitLabel={final ? "Submit to coordinator" : "Save draft"}
      busy={busy}
      error={error}
      onSubmit={async () => {
        setBusy(true);
        setError(null);
        try {
          await mutate(`/placements/${placementId}/evaluations`, payload(draft, draft.status));
          onSaved();
          toast.success(final ? "Evaluation sent to the coordinator" : "Draft saved");
        } catch (cause) {
          setError(toFormError(cause, "Unable to save the evaluation."));
        } finally {
          setBusy(false);
        }
      }}
    >
      {draft.form === "student" && (
        <FormField label="Evaluation period" required helper="For example: Midterm or Final.">
          <input
            name="period"
            required
            maxLength={60}
            readOnly={initial.existing}
            className={inputClass}
            value={draft.period}
            onChange={(event) => setDraft((d) => ({ ...d, period: event.target.value }))}
          />
        </FormField>
      )}
      <div data-field="scores" className="space-y-5">
        {sections.map((group) => (
          <FormSection key={group.title} title={group.title}>
            <div className="space-y-4">
              {group.items.map((item) => {
                const part = describe(item.name);
                const careerSpecific = item.name.startsWith("I. ");
                return (
                  <div key={item.id} className="space-y-2">
                    <p className="text-sm font-medium">
                      {part.title}
                      {part.detail && (
                        <span className="block text-xs font-normal text-muted-foreground">
                          {part.detail}
                        </span>
                      )}
                    </p>
                    {isOfficial ? (
                      <div
                        role="radiogroup"
                        aria-label={`${part.title} rating`}
                        className="flex flex-wrap gap-1.5"
                      >
                        {[5, 4, 3, 2, 1].map((value, index) => {
                          const chosen = draft.scores[item.id] === String(value);
                          return (
                            <button
                              key={value}
                              type="button"
                              role="radio"
                              aria-checked={chosen}
                              title={scale[index]}
                              onClick={() => setScore(item.id, String(value))}
                              className={`h-9 min-w-9 rounded-lg border px-3 text-sm font-semibold transition-colors ${
                                chosen
                                  ? "border-brand bg-brand-solid text-brand-solid-foreground"
                                  : "border-border bg-card hover:bg-muted"
                              }`}
                            >
                              {value}
                            </button>
                          );
                        })}
                        {draft.scores[item.id] && (
                          <span className="self-center text-xs text-muted-foreground">
                            {scale[5 - Number(draft.scores[item.id])]}
                          </span>
                        )}
                      </div>
                    ) : (
                      <input
                        aria-label={`${item.name} score`}
                        type="number"
                        min="0"
                        max={item.max_score}
                        step="0.01"
                        required={final}
                        className={inputClass}
                        value={draft.scores[item.id] ?? ""}
                        onChange={(event) => setScore(item.id, event.target.value)}
                      />
                    )}
                    {careerSpecific && (
                      <textarea
                        aria-label="Tasks and hours"
                        rows={4}
                        maxLength={3000}
                        placeholder={
                          "One task per line with its hours, as on the form. For example:\nBank reconciliation - 40 hours"
                        }
                        className={inputClass}
                        value={draft.notes[item.id] ?? ""}
                        onChange={(event) =>
                          setDraft((d) => ({
                            ...d,
                            notes: { ...d.notes, [item.id]: event.target.value },
                          }))
                        }
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </FormSection>
        ))}
      </div>
      <FormField
        label={draft.form === "hte" ? "Comments, suggestions, recommendations" : "Comments"}
      >
        <textarea
          name="comments"
          rows={4}
          className={inputClass}
          value={draft.comments}
          onChange={(event) => setDraft((d) => ({ ...d, comments: event.target.value }))}
        />
      </FormField>
      <FormField
        label="Save as"
        helper="Rate every item first. You can still edit it after submitting, until the coordinator countersigns it."
      >
        <Select
          name="status"
          className={inputClass}
          value={draft.status}
          onChange={(event) => setDraft((d) => ({ ...d, status: event.target.value }))}
        >
          <option value="draft">Draft</option>
          <option value="submitted">Submit to coordinator</option>
        </Select>
      </FormField>
    </FormModal>
  );
}

/** Filling in an official form on the sheet itself (same layout as the printed form and the PDF). */
function OfficialEditor({
  placementId,
  initial,
  context,
  evaluatorName,
  returned,
  onClose,
  onSaved,
}: {
  placementId: number;
  initial: Draft;
  context: FormContext;
  evaluatorName: string;
  returned?: { reason: string; by?: string | undefined } | undefined;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const final = draft.status === "submitted";
  const missing = draft.rubric.criteria.filter(
    (item) => draft.scores[item.id] === undefined || draft.scores[item.id] === "",
  ).length;
  return (
    <FormModal
      open
      size="xl"
      onClose={onClose}
      title={
        draft.form === "hte"
          ? "Intern to HTE: rate the company (F-13050-026)"
          : "HTE to Intern: rate the intern (F-13050-010)"
      }
      description={
        draft.form === "hte"
          ? "Tick one box in each row, from 5 (Very Strongly Agree) to 1 (Strongly Disagree). You can type in the light-blue boxes."
          : "Write each task with its hours and rating, then rate every box from 5 (Very High Competent) to 1 (Not Yet Competent). You can type in the light-blue boxes."
      }
      submitLabel={final ? "Submit to coordinator" : "Save draft"}
      submitDisabled={final && missing > 0}
      busy={busy}
      error={error}
      onSubmit={async () => {
        setBusy(true);
        setError(null);
        try {
          await mutate(`/placements/${placementId}/evaluations`, payload(draft, draft.status));
          onSaved();
          toast.success(final ? "Evaluation sent to the coordinator" : "Draft saved");
        } catch (cause) {
          setError(toFormError(cause, "Unable to save the evaluation."));
        } finally {
          setBusy(false);
        }
      }}
    >
      {returned && (
        <p className="rounded-lg border border-warn/40 bg-warn-soft p-3 text-sm text-foreground">
          {returned.by ?? "The coordinator"} asked for a correction: {returned.reason}
        </p>
      )}
      {draft.form === "student" && (
        <FormField label="Evaluation period" required helper="For example: Midterm or Final.">
          <input
            name="period"
            required
            maxLength={60}
            readOnly={initial.existing}
            className={inputClass}
            value={draft.period}
            onChange={(event) => setDraft((d) => ({ ...d, period: event.target.value }))}
          />
        </FormField>
      )}
      <div data-field="scores">
        <OfficialEvaluationForm
          code={draft.rubric.code}
          criteria={draft.rubric.criteria}
          context={context}
          evaluatorName={draft.form === "hte" ? evaluatorName : context.supervisor}
          details={draft.details}
          scores={draft.scores}
          comments={draft.comments}
          onChange={(change) =>
            setDraft((d) => ({
              ...d,
              ...(change.details ? { details: change.details } : {}),
              ...(change.scores ? { scores: change.scores } : {}),
              ...(change.comments !== undefined ? { comments: change.comments } : {}),
            }))
          }
        />
      </div>
      <FormField
        label="Save as"
        helper={
          missing > 0
            ? `${missing} ${missing === 1 ? "item is" : "items are"} not rated yet. Save a draft now, or rate every item to submit.`
            : "Every item is rated. You can still edit it after submitting, until the coordinator countersigns it."
        }
      >
        <Select
          name="status"
          className={inputClass}
          value={draft.status}
          onChange={(event) => setDraft((d) => ({ ...d, status: event.target.value }))}
        >
          <option value="draft">Draft</option>
          <option value="submitted">Submit to coordinator</option>
        </Select>
      </FormField>
    </FormModal>
  );
}
