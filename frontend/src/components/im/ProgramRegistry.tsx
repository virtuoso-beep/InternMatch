import { useSimpleLook } from "./look";
import { Fold } from "./ds";
import { Select } from "./Select";
import { useEffect, useState } from "react";
import { api, mutate } from "@/lib/api";
import { toast } from "sonner";
import { Button, Card, CardTitle, FormField, FormModal, PageHeader, Pill } from "./ui";
import { selectClass, inputClass, toFormError, type FormError } from "./formUtils";
import { AcademicSetup } from "./AcademicSetup";

type Program = {
  id: number;
  code: string;
  name: string;
  cluster: string | null;
  required_ojt_hours: number | null;
  internship_term: string | null;
  competencies_count: number;
};

export function ProgramRegistry() {
  const [programs, setPrograms] = useState<Program[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState("");
  const [confirmation, setConfirmation] = useState("");
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    api<{ data: Program[] }>("/programs")
      .then(({ data }) => {
        if (active) setPrograms(data);
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [revision]);
  const simple = useSimpleLook();
  // A coordinator has one or two programs: nothing to search.
  const filters = !simple || programs.length > 3;
  const visible = programs.filter(
    (program) =>
      `${program.code} ${program.name} ${program.cluster ?? ""}`
        .toLowerCase()
        .includes(search.trim().toLowerCase()) &&
      (!confirmation ||
        (confirmation === "confirmed"
          ? program.required_ojt_hours != null
          : program.required_ojt_hours == null)),
  );
  return (
    <>
      <PageHeader
        title={simple ? "Programs and curriculum" : "Programs & curriculum"}
        subtitle={
          simple
            ? "Requirements confirmed by the department."
            : "Enter department-confirmed requirements. Unconfirmed hours remain unset."
        }
      />
      {filters && (
        <div className="mb-5 flex flex-wrap items-end gap-3">
          <label className="text-sm">
            Find program
            <input
              className={`mt-1 ${inputClass} block`}
              placeholder="Code, name or cluster"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <label className="text-sm">
            Required hours
            <Select
              aria-label="Filter required hours"
              className={`mt-1 ${selectClass} block`}
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
            >
              <option value="">All programs</option>
              <option value="confirmed">Hours recorded</option>
              <option value="unconfirmed">Awaiting confirmation</option>
            </Select>
          </label>
          <Button
            variant="outline"
            onClick={() => {
              setSearch("");
              setConfirmation("");
            }}
          >
            Clear filters
          </Button>
          <Button
            variant="outline"
            disabled={loading}
            onClick={() => setRevision((value) => value + 1)}
          >
            Refresh programs
          </Button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {loading && <p role="status">Loading programs…</p>}
      {!loading && !error && programs.length === 0 && <p>No programs have been configured.</p>}
      {filters && !loading && !error && (
        <p role="status" className="mb-3 text-sm text-muted-foreground">
          {visible.length
            ? `Showing ${visible.length} of ${programs.length} programs.`
            : "No programs match these filters."}
        </p>
      )}
      <div className={simple ? "space-y-4" : "grid gap-4 lg:grid-cols-3"}>
        {!loading &&
          !error &&
          visible.map((program) => (
            <ProgramForm
              key={`${program.id}:${revision}`}
              program={program}
              onSaved={(saved) =>
                setPrograms((current) => current.map((p) => (p.id === saved.id ? saved : p)))
              }
            />
          ))}
      </div>
      {simple ? (
        <div className="mt-5">
          <Fold title="Academic setup and enrollment">
            <AcademicSetup />
          </Fold>
        </div>
      ) : (
        <details className="mt-6 rounded border bg-card p-4">
          <summary className="cursor-pointer font-semibold">Academic setup and enrollment</summary>
          <p className="my-3 text-sm text-muted-foreground">
            Configure requirements, create academic terms and enroll students.
          </p>
          <AcademicSetup />
        </details>
      )}
    </>
  );
}

function ProgramForm({
  program,
  onSaved,
}: {
  program: Program;
  onSaved: (program: Program) => void;
}) {
  const [hours, setHours] = useState(program.required_ojt_hours?.toString() ?? "");
  const [term, setTerm] = useState(program.internship_term ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const [editing, setEditing] = useState(false);
  const simple = useSimpleLook();
  const facts = [
    [
      "Required hours",
      program.required_ojt_hours == null ? null : `${program.required_ojt_hours} hours`,
    ],
    ["Skills", String(program.competencies_count)],
    ["Department", program.cluster],
    ["Internship semester", program.internship_term],
  ] as const;
  const edit = () => {
    setHours(program.required_ojt_hours?.toString() ?? "");
    setTerm(program.internship_term ?? "");
    setError(null);
    setEditing(true);
  };
  return (
    <Card>
      {simple ? (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">{program.name}</h2>
              <p className="text-sm text-muted-foreground">{program.code}</p>
            </div>
            <Button onClick={edit}>
              Edit requirements <span className="sr-only">{program.code}</span>
            </Button>
          </div>
          <dl className="divide-y divide-border border-t border-border text-[0.9375rem]">
            {facts.map(([label, value]) => (
              <div key={label} className="flex items-center justify-between gap-4 py-3">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="text-right font-medium">
                  {value || <Pill tone="warn">Not recorded</Pill>}
                </dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <>
          <CardTitle>{program.code}</CardTitle>
          <p className="mt-3 border-t pt-3 text-muted-foreground">{program.name}</p>
          <dl className="my-5 grid grid-cols-2 gap-4 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">Required hours</dt>
              <dd className="mt-1 font-semibold">
                {program.required_ojt_hours ?? "Awaiting confirmation"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Competencies</dt>
              <dd className="mt-1 font-semibold">{program.competencies_count} mapped</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Cluster</dt>
              <dd className="mt-1">{program.cluster || "Not recorded"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Internship term</dt>
              <dd className="mt-1">{program.internship_term || "Not recorded"}</dd>
            </div>
          </dl>
          <Button variant="outline" onClick={edit}>
            Edit requirements <span className="sr-only">{program.code}</span>
          </Button>
          {program.required_ojt_hours === null && (
            <p role="status" className="mt-3 text-sm">
              Required hours are not confirmed.
            </p>
          )}
        </>
      )}
      <FormModal
        open={editing}
        onClose={() => setEditing(false)}
        title={`Edit requirements: ${program.code}`}
        description={program.name}
        submitLabel="Save requirements"
        busy={saving}
        error={error}
        onSubmit={async () => {
          setSaving(true);
          setError(null);
          try {
            const { data } = await mutate<{ data: Program }>(
              `/programs/${program.id}`,
              {
                required_ojt_hours: hours === "" ? null : Number(hours),
                internship_term: term.trim() || null,
              },
              "PATCH",
            );
            onSaved(data);
            setEditing(false);
            toast.success("Program requirements saved");
          } catch (cause) {
            setError(toFormError(cause, "Unable to save."));
          } finally {
            setSaving(false);
          }
        }}
      >
        <FormField
          label="Confirmed required hours"
          helper="Leave empty while the hours are awaiting confirmation."
        >
          <input
            name="required_ojt_hours"
            className={inputClass}
            type="number"
            min="1"
            max="10000"
            step="1"
            placeholder="Awaiting confirmation"
            value={hours}
            onChange={(event) => setHours(event.target.value)}
          />
        </FormField>
        <FormField label="Internship year or semester">
          <input
            name="internship_term"
            className={inputClass}
            maxLength={255}
            value={term}
            onChange={(event) => setTerm(event.target.value)}
          />
        </FormField>
      </FormModal>
    </Card>
  );
}
