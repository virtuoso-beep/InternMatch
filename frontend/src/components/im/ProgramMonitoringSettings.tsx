import { termName, termWithDates } from "@/lib/term";
import { useEffect, useState } from "react";
import { api, mutate } from "@/lib/api";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button, Card, CardTitle, FilterTabs, FormModal, PageHeader, Pill } from "./ui";
import { inputClass, toFormError, type FormError } from "./formUtils";

type Program = {
  id: number;
  code: string;
  evaluation_rubric_id: number | null;
  program_terms: {
    id: number;
    academic_term: { code: string; name?: string; academic_year?: string };
    monitoring_rules: {
      remaining_days_threshold?: number;
      remaining_hours_threshold?: number;
      approval_reference: string;
      [rule: string]: number | string | undefined;
    } | null;
  }[];
};
type Config = {
  programs: Program[];
  rubrics: Record<
    number,
    {
      name: string;
      version: number;
      criteria: { name: string; max_score: string; weight: string }[];
    }
  >;
};
export function ProgramMonitoringSettings() {
  const [config, setConfig] = useState<Config | null>(null);
  const [selected, setSelected] = useState("");
  const [message, setMessage] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setMessage("");
    api<Config>("/program-monitoring")
      .then((value) => {
        if (!active) return;
        setConfig(value);
        // Open the first program straight away; there is nothing to choose when there is only one.
        setSelected((current) => current || String(value.programs[0]?.id ?? ""));
      })
      .catch((cause: Error) => {
        if (active) setMessage(cause.message);
      });
    return () => {
      active = false;
    };
  }, [revision]);
  const programs = config?.programs ?? [];
  const program = programs.find((item) => item.id === Number(selected));
  return (
    <>
      <PageHeader
        title="Monitoring settings"
        subtitle="When the system flags a student, and how supervisors score the final evaluation."
      />
      {message && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          {message}{" "}
          <Button size="sm" variant="outline" onClick={() => setRevision((v) => v + 1)}>
            Try again
          </Button>
        </p>
      )}
      {!config && !message && (
        <p role="status" className="py-10 text-center text-sm text-muted-foreground">
          Loading…
        </p>
      )}
      {config && programs.length === 0 && <Card>No programs are assigned to your account.</Card>}
      {programs.length > 1 && (
        <div className="mb-4">
          <FilterTabs
            label="Program"
            options={programs.map((item) => [String(item.id), item.code, undefined] as const)}
            value={selected}
            onChange={setSelected}
          />
        </div>
      )}
      {program && (
        <Settings
          key={program.id}
          program={program}
          currentRubric={
            program.evaluation_rubric_id ? config?.rubrics[program.evaluation_rubric_id] : undefined
          }
          saved={() => setRevision((v) => v + 1)}
        />
      )}
    </>
  );
}

/** Spec §13 adopted defaults (mirrors ProgressSummary::DEFAULTS on the server). */
const SPEC_RULES: {
  key: string;
  label: string;
  unit: string;
  min: number;
  max: number;
  value: number;
}[] = [
  {
    key: "behind_schedule_percent",
    label: "Behind schedule below % of expected pace",
    unit: "%",
    min: 1,
    max: 100,
    value: 85,
  },
  {
    key: "behind_schedule_after_days",
    label: "Start pace checks after",
    unit: "working days",
    min: 0,
    max: 200,
    value: 10,
  },
  {
    key: "max_daily_hours",
    label: "Maximum creditable hours per day",
    unit: "hours",
    min: 1,
    max: 24,
    value: 8,
  },
  {
    key: "no_log_days",
    label: "No hours logged for",
    unit: "working days",
    min: 1,
    max: 60,
    value: 5,
  },
  {
    key: "uncertified_days",
    label: "Time log waiting for certification over",
    unit: "working days",
    min: 1,
    max: 60,
    value: 5,
  },
  {
    key: "weekly_report_grace_days",
    label: "Weekly report grace after week ends",
    unit: "working days",
    min: 0,
    max: 60,
    value: 3,
  },
  {
    key: "requirement_grace_days",
    label: "Requirement grace after deadline",
    unit: "working days",
    min: 0,
    max: 60,
    value: 2,
  },
  {
    key: "evaluation_window_days",
    label: "Evaluation period stays open",
    unit: "working days",
    min: 1,
    max: 60,
    value: 10,
  },
  {
    key: "evaluation_grace_days",
    label: "Evaluation flag after period closes",
    unit: "working days",
    min: 0,
    max: 60,
    value: 5,
  },
];
const ruleValues = (saved?: Record<string, unknown> | null) =>
  Object.fromEntries(SPEC_RULES.map((rule) => [rule.key, String(saved?.[rule.key] ?? rule.value)]));

function Settings({
  program,
  currentRubric,
  saved,
}: {
  program: Program;
  currentRubric: Config["rubrics"][number] | undefined;
  saved: () => void;
}) {
  const [name, setName] = useState("");
  const [approval, setApproval] = useState("");
  const [criteria, setCriteria] = useState([{ name: "", max_score: "", weight: "" }]);
  const [terms, setTerms] = useState(program.program_terms);
  const [termId, setTermId] = useState(String(program.program_terms[0]?.id ?? ""));
  const [days, setDays] = useState("");
  const [hours, setHours] = useState("");
  const [ruleApproval, setRuleApproval] = useState("");
  const [specRules, setSpecRules] = useState<Record<string, string>>(ruleValues());
  const [busy, setBusy] = useState(false);
  const [rubric, setRubric] = useState(currentRubric);
  const [rubricOpen, setRubricOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [rubricError, setRubricError] = useState<FormError | null>(null);
  const [rulesError, setRulesError] = useState<FormError | null>(null);
  const term = terms.find((item) => item.id === Number(termId));
  const savedRules = term?.monitoring_rules ?? null;
  const current = ruleValues(savedRules);
  // The form always starts from what is saved for this term.
  const resetForm = () => {
    setDays(String(savedRules?.remaining_days_threshold ?? ""));
    setHours(String(savedRules?.remaining_hours_threshold ?? ""));
    setRuleApproval(savedRules?.approval_reference ?? "");
    setSpecRules(ruleValues(savedRules));
  };
  return (
    <div className="space-y-5">
      <Card>
        <CardTitle
          right={
            <Button
              size="sm"
              variant="outline"
              disabled={!term}
              onClick={() => {
                resetForm();
                setRulesError(null);
                setRulesOpen(true);
              }}
            >
              <Pencil size={14} aria-hidden="true" />
              Edit alert rules
            </Button>
          }
        >
          Alert rules
        </CardTitle>
        <div className="-mt-2 mb-4 flex flex-wrap items-center gap-3">
          {terms.length > 1 ? (
            <FilterTabs
              label="Academic term"
              options={terms.map(
                (item) => [String(item.id), termWithDates(item.academic_term), undefined] as const,
              )}
              value={termId}
              onChange={setTermId}
            />
          ) : (
            term && (
              <span className="text-sm text-muted-foreground">{termName(term.academic_term)}</span>
            )
          )}
          {term && (
            <Pill tone={savedRules ? "info" : "muted"}>
              {savedRules ? "Department settings" : "Standard settings"}
            </Pill>
          )}
        </div>
        {!term ? (
          <p className="text-sm text-muted-foreground">This program has no academic term yet.</p>
        ) : (
          <>
            <dl className="grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-2 lg:grid-cols-3">
              {SPEC_RULES.map((rule) => (
                <div key={rule.key} className="bg-card px-4 py-3">
                  <dt className="text-xs text-muted-foreground">{rule.label}</dt>
                  <dd className="mt-0.5 text-sm font-semibold tabular-nums">
                    {current[rule.key]} {rule.unit}
                    {Number(current[rule.key]) !== rule.value && (
                      <span className="ml-2 text-xs font-normal text-muted-foreground">
                        standard is {rule.value}
                      </span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="mt-3 text-xs text-muted-foreground">
              Only certified hours count.{" "}
              {savedRules?.approval_reference
                ? `Approved by the department: ${savedRules.approval_reference}.`
                : "Change a value only when the department approves it. Every change is logged."}
            </p>
          </>
        )}
        <FormModal
          open={rulesOpen}
          size="lg"
          onClose={() => setRulesOpen(false)}
          title={`Alert rules: ${program.code} ${term?.academic_term.code ?? ""}`}
          description="Change a value only when the department approves it. Every change is logged."
          submitLabel="Save alert rules"
          busy={busy}
          submitDisabled={!termId}
          error={rulesError}
          onSubmit={async () => {
            setBusy(true);
            setRulesError(null);
            try {
              const rules = {
                ...Object.fromEntries(
                  SPEC_RULES.map((rule) => [rule.key, Number(specRules[rule.key])]),
                ),
                ...(days !== "" && hours !== ""
                  ? {
                      remaining_days_threshold: Number(days),
                      remaining_hours_threshold: Number(hours),
                    }
                  : {}),
                approval_reference: ruleApproval,
              };
              await mutate(`/program-terms/${termId}/monitoring-rules`, rules, "PUT");
              setTerms((list) =>
                list.map((item) =>
                  item.id === Number(termId) ? { ...item, monitoring_rules: rules } : item,
                ),
              );
              saved();
              setRulesOpen(false);
              toast.success("Alert rules saved");
            } catch (cause) {
              setRulesError(toFormError(cause, "Unable to save the alert rules."));
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              {SPEC_RULES.map((rule) => (
                <label key={rule.key} className="block text-sm">
                  {rule.label}
                  <span className="mt-1 flex items-center gap-2">
                    <input
                      required
                      type="number"
                      min={rule.min}
                      max={rule.max}
                      value={specRules[rule.key]}
                      onChange={(event) =>
                        setSpecRules((list) => ({ ...list, [rule.key]: event.target.value }))
                      }
                      className={`${inputClass} w-28`}
                    />
                    <span className="text-xs text-muted-foreground">{rule.unit}</span>
                  </span>
                </label>
              ))}
            </div>
            <fieldset className="rounded-lg border border-border p-3">
              <legend className="px-1 text-xs font-semibold text-muted-foreground">
                Optional: near the end and still short of hours
              </legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-sm">
                  Days left at most
                  <input
                    type="number"
                    min="0"
                    max="365"
                    value={days}
                    onChange={(event) => setDays(event.target.value)}
                    className={`mt-1 ${inputClass}`}
                  />
                </label>
                <label className="block text-sm">
                  Hours still needed at least
                  <input
                    type="number"
                    min="1"
                    max="10000"
                    value={hours}
                    onChange={(event) => setHours(event.target.value)}
                    className={`mt-1 ${inputClass}`}
                  />
                </label>
              </div>
              {days !== "" && hours !== "" && (
                <p className="mt-2 text-xs text-muted-foreground">
                  Flags a student with {days} days or fewer left who still needs {hours} hours or
                  more.
                </p>
              )}
            </fieldset>
            <label className="block text-sm">
              Department approval reference
              <input
                required
                placeholder="For example, memo number or meeting date"
                value={ruleApproval}
                onChange={(event) => setRuleApproval(event.target.value)}
                className={`mt-1 ${inputClass}`}
              />
            </label>
            <Button size="sm" variant="outline" onClick={resetForm}>
              Undo my changes
            </Button>
          </div>
        </FormModal>
      </Card>

      <Card>
        <CardTitle
          right={
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setRubricError(null);
                setRubricOpen(true);
              }}
            >
              <Plus size={14} aria-hidden="true" />
              New rubric version
            </Button>
          }
        >
          Evaluation rubric
        </CardTitle>
        {rubric ? (
          <>
            <p className="-mt-2 mb-3 text-sm text-muted-foreground">
              {rubric.name} · Version {rubric.version}
            </p>
            <div className="overflow-hidden rounded-lg border border-border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 font-medium">Criterion</th>
                    <th className="px-4 py-2 text-right font-medium">Maximum score</th>
                    <th className="px-4 py-2 text-right font-medium">Weight</th>
                  </tr>
                </thead>
                <tbody>
                  {rubric.criteria.map((item) => (
                    <tr key={item.name} className="border-t border-border">
                      <td className="px-4 py-2">{item.name}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{item.max_score}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{item.weight}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            No rubric yet. Add the one your department approved so supervisors can submit final
            evaluations.
          </p>
        )}
        <FormModal
          open={rubricOpen}
          size="lg"
          onClose={() => setRubricOpen(false)}
          title={`New rubric version: ${program.code}`}
          description="Evaluations already submitted keep the rubric they were scored with."
          submitLabel="Save rubric"
          busy={busy}
          error={rubricError}
          onSubmit={async () => {
            setBusy(true);
            setRubricError(null);
            try {
              const result = await mutate<{ data: Config["rubrics"][number] }>(
                `/programs/${program.id}/evaluation-rubrics`,
                {
                  name,
                  approval_reference: approval,
                  criteria: criteria.map((item) => ({
                    ...item,
                    max_score: Number(item.max_score),
                    weight: Number(item.weight),
                  })),
                },
              );
              setRubric(result.data);
              saved();
              setRubricOpen(false);
              toast.success("Rubric saved");
            } catch (cause) {
              setRubricError(toFormError(cause, "Unable to save the rubric."));
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm">
                Rubric name
                <input
                  required
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  className={`mt-1 ${inputClass}`}
                />
              </label>
              <label className="block text-sm">
                Department approval reference
                <input
                  required
                  value={approval}
                  onChange={(event) => setApproval(event.target.value)}
                  className={`mt-1 ${inputClass}`}
                />
              </label>
            </div>
            <div className="overflow-hidden rounded-lg border border-border">
              <div className="grid grid-cols-[1fr_7rem_7rem_2.25rem] gap-2 border-b border-border bg-muted/50 px-3 py-2 text-xs font-medium text-muted-foreground">
                <span>Criterion</span>
                <span>Maximum score</span>
                <span>Weight</span>
                <span className="sr-only">Remove</span>
              </div>
              {criteria.map((criterion, index) => (
                <div
                  key={index}
                  className="grid grid-cols-[1fr_7rem_7rem_2.25rem] items-center gap-2 px-3 py-2"
                >
                  {(["name", "max_score", "weight"] as const).map((key) => (
                    <input
                      key={key}
                      required
                      aria-label={`${
                        key === "name"
                          ? "Criterion"
                          : key === "max_score"
                            ? "Maximum score"
                            : "Weight"
                      } ${index + 1}`}
                      type={key === "name" ? "text" : "number"}
                      min={key === "weight" ? "0.0001" : "0.01"}
                      step={key === "weight" ? "0.0001" : "0.01"}
                      value={criterion[key]}
                      onChange={(event) =>
                        setCriteria((list) =>
                          list.map((item, i) =>
                            i === index ? { ...item, [key]: event.target.value } : item,
                          ),
                        )
                      }
                      className={inputClass}
                    />
                  ))}
                  <button
                    type="button"
                    aria-label={`Remove criterion ${index + 1}`}
                    title="Remove"
                    disabled={criteria.length === 1}
                    onClick={() => setCriteria((list) => list.filter((_, i) => i !== index))}
                    className="inline-flex size-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
                  >
                    <Trash2 size={15} aria-hidden="true" />
                  </button>
                </div>
              ))}
              <div className="border-t border-border px-3 py-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={criteria.length >= 100}
                  onClick={() =>
                    setCriteria((list) => [...list, { name: "", max_score: "", weight: "" }])
                  }
                >
                  <Plus size={14} aria-hidden="true" />
                  Add criterion
                </Button>
              </div>
            </div>
          </div>
        </FormModal>
      </Card>
    </div>
  );
}
