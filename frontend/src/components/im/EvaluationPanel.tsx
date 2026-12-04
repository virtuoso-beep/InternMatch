import { Select } from "./Select";
import { useEffect, useState } from "react";
import { Download, FileText, Plus } from "lucide-react";
import { toast } from "sonner";
import { api, mutate } from "@/lib/api";
import { useSessionUser } from "./SessionGuard";
import {
  Button,
  Card,
  CardTitle,
  FormField,
  FormModal,
  FormSection,
  Pill,
  ViewModal,
  formatRating,
} from "./ui";
import { ConfirmButton } from "./actions";
import { inputClass, toFormError, type FormError } from "./formUtils";
import { OfficialEvaluationForm } from "./OfficialEvaluationForm";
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
};

/** The two official UM forms (Academic Affairs Office). */
const STUDENT_FORM = "F-13050-010";
const HTE_FORM = "F-13050-026";
const HTE_PERIOD = "HTE evaluation";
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

  return (
    <Card>
      <CardTitle>Evaluations</CardTitle>
      {message && (
        <p role="status" className="mb-3">
          {message}
        </p>
      )}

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
              onView={() => setViewing(item)}
              onEdit={() => setEditor(fromEvaluation(item, data!.context))}
              onDone={refresh}
            />
          ))}
        </div>
      </section>

      {data?.hte_rubric && user.role !== "supervisor" && (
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
            <p className="text-sm text-muted-foreground">
              {user.role === "student"
                ? "You have not evaluated the company yet."
                : "Not submitted yet."}
            </p>
          )}
          <div className="divide-y">
            {byStudent.map((item) => (
              <EvaluationRow
                key={item.id}
                item={item}
                placementId={placementId}
                context={data.context}
                editable={data.can_evaluate_host && item.status === "draft"}
                onView={() => setViewing(item)}
                onEdit={() => setEditor(fromEvaluation(item, data.context))}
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
            <a
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3 text-sm font-medium text-white"
              href={pdfUrl(placementId, viewing.id)}
            >
              <Download size={16} aria-hidden="true" />
              Export PDF
            </a>
          }
        >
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
        </ViewModal>
      )}

      {editor && data && official(editor.rubric) && (
        <OfficialEditor
          placementId={placementId}
          initial={editor}
          context={data.context}
          evaluatorName={user.name}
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
    </Card>
  );
}

function EvaluationRow({
  item,
  placementId,
  context,
  editable,
  onView,
  onEdit,
  onDone,
}: {
  item: Evaluation;
  placementId: number;
  context: FormContext;
  editable: boolean;
  onView: () => void;
  onEdit: () => void;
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
      </div>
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
            title="Submit this evaluation?"
            description="A submitted evaluation counts toward completing the internship and cannot be edited afterwards."
            confirmLabel="Submit"
            success="Evaluation submitted"
            onConfirm={() =>
              mutate(
                `/placements/${placementId}/evaluations`,
                payload(fromEvaluation(item, context), "submitted"),
              )
            }
            onDone={onDone}
          >
            Submit evaluation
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
      submitLabel={final ? "Submit evaluation" : "Save draft"}
      busy={busy}
      error={error}
      onSubmit={async () => {
        setBusy(true);
        setError(null);
        try {
          await mutate(`/placements/${placementId}/evaluations`, payload(draft, draft.status));
          onSaved();
          toast.success(final ? "Evaluation submitted" : "Draft saved");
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
                                  ? "border-brand bg-brand text-white"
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
        helper="A submitted evaluation cannot be edited. Rate every item first."
      >
        <Select
          name="status"
          className={inputClass}
          value={draft.status}
          onChange={(event) => setDraft((d) => ({ ...d, status: event.target.value }))}
        >
          <option value="draft">Draft</option>
          <option value="submitted">Submit</option>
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
  onClose,
  onSaved,
}: {
  placementId: number;
  initial: Draft;
  context: FormContext;
  evaluatorName: string;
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
      submitLabel={final ? "Submit evaluation" : "Save draft"}
      submitDisabled={final && missing > 0}
      busy={busy}
      error={error}
      onSubmit={async () => {
        setBusy(true);
        setError(null);
        try {
          await mutate(`/placements/${placementId}/evaluations`, payload(draft, draft.status));
          onSaved();
          toast.success(final ? "Evaluation submitted" : "Draft saved");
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
            : "Every item is rated. A submitted evaluation cannot be edited."
        }
      >
        <Select
          name="status"
          className={inputClass}
          value={draft.status}
          onChange={(event) => setDraft((d) => ({ ...d, status: event.target.value }))}
        >
          <option value="draft">Draft</option>
          <option value="submitted">Submit</option>
        </Select>
      </FormField>
    </FormModal>
  );
}
