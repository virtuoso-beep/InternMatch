import { useSemesterInBar, useSimpleLook } from "./look";
import { useBatch } from "./useBatch";
import { Fold } from "./ds";
import { termName, termWithDates } from "@/lib/term";
import { useEffect, useState, type ReactNode } from "react";
import { Select } from "./Select";
import { api, mutate } from "@/lib/api";
import { ClipboardCheck, Clock3, FileClock, Gauge, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button, Card, CardTitle, FilterTabs, FormModal, PageHeader, Pill } from "./ui";
import { inputClass, toFormError, type FormError } from "./formUtils";
import { ProgramFeaturesCard, type ProgramFeatures } from "./ProgramFeaturesCard";
import { ScheduleSettingsCard, type Schedule } from "./ScheduleSettingsCard";

type Program = {
  id: number;
  code: string;
  evaluation_rubric_id: number | null;
  required_ojt_hours?: number | null;
  /** Station rotation programs (BSCRIM): UM Training and class info in Hours and duty. */
  uses_rotation?: boolean;
  program_terms: {
    id: number;
    academic_term: { id: number; code: string; name?: string; academic_year?: string };
    monitoring_rules: {
      remaining_days_threshold?: number;
      remaining_hours_threshold?: number;
      approval_reference: string;
      [rule: string]: number | string | undefined;
    } | null;
    program_features?: ProgramFeatures | null;
    schedule?: Schedule;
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
  const simple = useSimpleLook();
  // The coordinator's settings are those of the semester picked on the Dashboard.
  const follows = useSemesterInBar();
  const batch = useBatch();
  return (
    <>
      <PageHeader
        title="Monitoring settings"
        subtitle={
          simple
            ? `Turn features on or off${program ? ` for ${program.code}` : ""}.`
            : "When the system flags a student, and how supervisors score the final evaluation."
        }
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
      {program && (!follows || batch.ready) && (
        <Settings
          key={program.id}
          semester={follows ? batch.selected : null}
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
/** Each rule as one plain sentence, exactly as ProgressSummary applies it. Working days skip weekends and holidays. */
const RULE_TEXT: Record<string, (value: number, all: Record<string, string>) => string> = {
  behind_schedule_percent: (v) =>
    `Behind schedule when certified hours are below ${v}% of where they should be by now.`,
  behind_schedule_after_days: (v) =>
    `This pace check starts only after the first ${v} working days.`,
  max_daily_hours: (v) =>
    `At most ${v} hours count per day. A student is flagged when the hours left cannot fit in the days left at this rate.`,
  no_log_days: (v) => `Flag when no hours are logged for ${v} working days in a row.`,
  uncertified_days: (v) =>
    `Flag when a time log waits more than ${v} working days for the supervisor.`,
  weekly_report_grace_days: (v) =>
    `Flag a missing weekly journal ${v} working days after its week ends.`,
  requirement_grace_days: (v) => `Flag a missing requirement ${v} working days after its deadline.`,
  evaluation_window_days: (v) => `An evaluation period stays open for ${v} working days.`,
  evaluation_grace_days: (v, all) =>
    `Flag a missing evaluation ${v} working days after its period closes (${Number(all["evaluation_window_days"]) + v} working days in all), and never before the semester ends.`,
};
const RULE_GROUPS: { title: string; icon: typeof Gauge; rules: string[] }[] = [
  {
    title: "Hours and pace",
    icon: Gauge,
    rules: ["behind_schedule_percent", "behind_schedule_after_days", "max_daily_hours"],
  },
  { title: "Daily time logs", icon: Clock3, rules: ["no_log_days", "uncertified_days"] },
  {
    title: "Journals and requirements",
    icon: FileClock,
    rules: ["weekly_report_grace_days", "requirement_grace_days"],
  },
  {
    title: "Evaluations",
    icon: ClipboardCheck,
    rules: ["evaluation_window_days", "evaluation_grace_days"],
  },
];
const ruleValues = (saved?: Record<string, unknown> | null) =>
  Object.fromEntries(SPEC_RULES.map((rule) => [rule.key, String(saved?.[rule.key] ?? rule.value)]));

function Settings({
  program,
  semester,
  currentRubric,
  saved,
}: {
  program: Program;
  /** The academic term to show, or null to choose it here (administrator). */
  semester: number | null;
  currentRubric: Config["rubrics"][number] | undefined;
  saved: () => void;
}) {
  const [name, setName] = useState("");
  const [approval, setApproval] = useState("");
  const [criteria, setCriteria] = useState([{ name: "", max_score: "", weight: "" }]);
  const [terms, setTerms] = useState(program.program_terms);
  // Never another semester than the one picked: a change would be saved in the wrong one.
  const [termId, setTermId] = useState(() => {
    const first =
      semester === null
        ? program.program_terms[0]
        : program.program_terms.find((item) => item.academic_term.id === semester);
    return String(first?.id ?? "");
  });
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
  const simple = useSimpleLook();
  const [section, setSection] = useState("features");
  const term = terms.find((item) => item.id === Number(termId));
  const noTerm =
    terms.length > 0
      ? "This program has no settings for this semester. Choose another semester on the Dashboard."
      : "This program has no academic term yet.";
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        {!simple && (
          <FilterTabs
            label="Settings section"
            options={[
              ["features", "Program features", undefined],
              ["hours", "Hours and duty", undefined],
              ["rules", "Alert rules", undefined],
              ["rubric", "Evaluation rubric", undefined],
            ]}
            value={section}
            onChange={setSection}
          />
        )}
        {semester === null &&
          (simple || section !== "rubric") &&
          (terms.length > 1 ? (
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              Semester
              <Select
                aria-label="Semester"
                className="w-auto min-w-56"
                value={termId}
                onChange={(event) => setTermId(event.target.value)}
              >
                {terms.map((item) => (
                  <option key={item.id} value={String(item.id)}>
                    {termWithDates(item.academic_term)}
                  </option>
                ))}
              </Select>
            </label>
          ) : (
            term && (
              <span className="text-sm text-muted-foreground">{termName(term.academic_term)}</span>
            )
          ))}
      </div>
      {(simple || section === "features") && !term && (
        <Card>
          <p className="text-sm text-muted-foreground">{noTerm}</p>
        </Card>
      )}
      {(simple || section === "features") && term && (
        <ProgramFeaturesCard
          key={term.id}
          programCode={program.code}
          termId={term.id}
          termCode={termName(term.academic_term)}
          features={term.program_features}
          onSaved={(features) => {
            setTerms((list) =>
              list.map((item) =>
                item.id === term.id
                  ? { ...item, program_features: { ...item.program_features, ...features } }
                  : item,
              ),
            );
            saved();
          }}
        />
      )}
      {!simple && section === "hours" && !term && (
        <Card>
          <p className="text-sm text-muted-foreground">{noTerm}</p>
        </Card>
      )}
      {term && (simple || section === "hours") && (
        <Part title="Hours and duty">
          <ScheduleSettingsCard
            key={term.id}
            termId={term.id}
            termLabel={`${program.code} · ${termName(term.academic_term)}`}
            requiredHours={program.required_ojt_hours ?? null}
            usesRotation={!!program.uses_rotation}
            schedule={term.schedule}
            onSaved={(schedule) => {
              setTerms((list) =>
                list.map((item) => (item.id === term.id ? { ...item, schedule } : item)),
              );
            }}
          />
        </Part>
      )}
      {(simple || section === "rules") && (
        <Part title="Alert rules">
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
              {term && (
                <Pill tone={savedRules ? "info" : "muted"}>
                  {savedRules ? "Department settings" : "Standard settings"}
                </Pill>
              )}
            </div>
            {!term ? (
              <p className="text-sm text-muted-foreground">{noTerm}</p>
            ) : (
              <>
                <div className="grid gap-3 md:grid-cols-2">
                  {RULE_GROUPS.map((group) => {
                    const Icon = group.icon;
                    return (
                      <section
                        key={group.title}
                        className="rounded-xl border border-border bg-gradient-to-br from-muted/40 to-transparent p-4"
                      >
                        <div className="mb-3 flex items-center gap-2">
                          <span className="grid size-8 place-items-center rounded-lg bg-brand/10 text-brand">
                            <Icon size={16} aria-hidden="true" />
                          </span>
                          <h4 className="text-sm font-semibold">{group.title}</h4>
                        </div>
                        <ul className="space-y-2.5">
                          {group.rules.map((key) => {
                            const rule = SPEC_RULES.find((item) => item.key === key)!;
                            const value = Number(current[key]);
                            const changed = value !== rule.value;
                            return (
                              <li
                                key={key}
                                className="flex items-start justify-between gap-3 text-sm"
                              >
                                <span className="min-w-0">{RULE_TEXT[key]?.(value, current)}</span>
                                <span
                                  className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${changed ? "bg-warn-soft text-warn" : "bg-muted text-muted-foreground"}`}
                                  title={changed ? `Standard is ${rule.value}` : "Standard value"}
                                >
                                  {value} {rule.unit === "working days" ? "days" : rule.unit}
                                  {changed && ` (standard ${rule.value})`}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      </section>
                    );
                  })}
                </div>
                {savedRules?.remaining_days_threshold !== undefined &&
                  savedRules?.remaining_hours_threshold !== undefined && (
                    <p className="mt-3 rounded-lg border border-border px-3 py-2 text-sm">
                      Extra alert: a student with {String(savedRules.remaining_days_threshold)} days
                      or fewer left who still needs {String(savedRules.remaining_hours_threshold)}{" "}
                      hours or more.
                    </p>
                  )}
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
                      Flags a student with {days} days or fewer left who still needs {hours} hours
                      or more.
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
        </Part>
      )}

      {(simple || section === "rubric") && (
        <Part title="Evaluation rubric">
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
        </Part>
      )}
    </div>
  );
}

/** The coordinator opens one part at a time; elsewhere the tabs above choose it. */
function Part({ title, children }: { title: string; children: ReactNode }) {
  return useSimpleLook() ? (
    <Fold plain title={title}>
      {children}
    </Fold>
  ) : (
    <>{children}</>
  );
}
