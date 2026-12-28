import { useEffect, useMemo, useState } from "react";
import { Plus, Search, X } from "lucide-react";
import { toast } from "sonner";
import { api, mutate } from "@/lib/api";
import { Button, Card, CardTitle, ConfirmDialog, FormModal, PageHeader, cx } from "./ui";
import { inputClass, toFormError, type FormError } from "./formUtils";

type Item = {
  id: number;
  competency_id: number;
  /** Null when the level has not been rated yet (e.g. imported skills). */
  level: number | null;
  competency: { name: string };
  evidence: { source: string }[];
};
type Data = { data: Item[]; vocabulary: { id: number; name: string }[] };

/**
 * Four plain levels instead of a percentage. Stored as 25/50/75/100 (the backend keeps 0-100), so earlier
 * ratings such as 80 show as the nearest level and change only when the student picks another one.
 */
const LEVELS = [
  { value: 25, label: "Beginner", hint: "I know the basics" },
  { value: 50, label: "Developing", hint: "I can do it with help" },
  { value: 75, label: "Proficient", hint: "I can do it on my own" },
  { value: 100, label: "Advanced", hint: "I can teach or lead others" },
] as const;

const nearest = (level: number | null) =>
  level === null
    ? null
    : LEVELS.reduce((best, l) =>
        Math.abs(l.value - level) < Math.abs(best.value - level) ? l : best,
      ).value;

function evidenceNote(item: Item) {
  const sources = [
    ...new Set(item.evidence.map((e) => e.source).filter((s) => s && s !== "self_assessment")),
  ];
  return sources.length
    ? "Evidence: " + sources.map((s) => s.replace(/[_-]/g, " ")).join(", ")
    : "";
}

function LevelPicker({
  name,
  value,
  disabled,
  onPick,
}: {
  name: string;
  value: number | null;
  disabled: boolean;
  onPick: (level: number) => void;
}) {
  const current = nearest(value);
  return (
    // One joined control of four equal segments, so every row has the same width and alignment.
    <div
      role="group"
      aria-label={`Your level in ${name}`}
      className="grid w-full grid-cols-4 rounded-lg border border-border bg-muted/50 p-0.5 sm:w-auto"
    >
      {LEVELS.map((level) => (
        <button
          key={level.value}
          type="button"
          title={level.hint}
          aria-pressed={current === level.value}
          disabled={disabled}
          onClick={() => onPick(level.value)}
          className={cx(
            "rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors disabled:opacity-60 sm:px-3",
            current === level.value
              ? "bg-brand-solid text-brand-solid-foreground shadow-xs"
              : "text-muted-foreground hover:bg-background hover:text-foreground",
          )}
        >
          {level.label}
        </button>
      ))}
    </div>
  );
}

export function StudentCompetencies() {
  const [records, setRecords] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [picking, setPicking] = useState<{ id: number; name: string } | null>(null);
  const [removing, setRemoving] = useState<Item | null>(null);
  const [removeError, setRemoveError] = useState("");
  // "Add my own skill" window: a skill that is not in the program list.
  const [own, setOwn] = useState<{ name: string; level: number | null } | null>(null);
  const [ownBusy, setOwnBusy] = useState(false);
  const [ownError, setOwnError] = useState<FormError | null>(null);

  useEffect(() => {
    let active = true;
    setError("");
    api<Data>("/competencies")
      .then((data) => {
        if (active) setRecords(data);
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message);
      });
    return () => {
      active = false;
    };
  }, [revision]);

  const available = useMemo(() => {
    if (!records) return [];
    const have = new Set(records.data.map((item) => item.competency.name.trim().toLowerCase()));
    const term = search.trim().toLowerCase();
    return records.vocabulary.filter(
      (c) =>
        !have.has(c.name.trim().toLowerCase()) && (!term || c.name.toLowerCase().includes(term)),
    );
  }, [records, search]);

  async function save(competencyId: number, name: string, level: number) {
    if (!records) return;
    setSaving(competencyId);
    try {
      // Id 0 is a skill the student typed that is not in the list yet.
      const response = await mutate<{ data: Omit<Item, "evidence"> }>(
        "/competencies",
        competencyId > 0 ? { competency_id: competencyId, level } : { name, level },
      );
      setRecords((old) => {
        if (!old) return old;
        const existing = old.data.find(
          (item) => item.competency_id === response.data.competency_id,
        );
        const saved: Item = { ...response.data, evidence: existing?.evidence ?? [] };
        return {
          ...old,
          data: existing
            ? old.data.map((item) => (item.id === existing.id ? saved : item))
            : [...old.data, saved],
        };
      });
      const label = LEVELS.find((l) => l.value === level)?.label ?? "";
      toast.success(`${name}: ${label}`);
      setPicking(null);
      if (competencyId === 0) setSearch("");
    } catch (cause) {
      toast.error(toFormError(cause, "Could not save. Please try again.").message);
    } finally {
      setSaving(null);
    }
  }

  // The typed skill can be added as the student's own when it is not in the list and not already theirs.
  const typed = search.trim().replace(/\s+/g, " ");
  const ownSkill =
    !!records &&
    typed.length >= 2 &&
    !records.vocabulary.some((c) => c.name.toLowerCase() === typed.toLowerCase()) &&
    !records.data.some((item) => item.competency.name.toLowerCase() === typed.toLowerCase());

  const unrated = records?.data.filter((item) => item.level === null).length ?? 0;

  return (
    <>
      <PageHeader
        title="Competencies"
        subtitle="Pick the skills you have and how confident you are. Your internship recommendations are based on these skills."
      />
      {error && (
        <div
          role="alert"
          className="mb-5 rounded-lg border border-brand/20 bg-brand-soft p-4 text-sm"
        >
          {error}
          <button className="ml-3 underline" onClick={() => setRevision((value) => value + 1)}>
            Retry
          </button>
        </div>
      )}
      {!records && !error && <p role="status">Loading competencies…</p>}
      {records && (
        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Card className="p-6 sm:p-7">
            <CardTitle
              right={<span className="text-sm text-muted-foreground">{records.data.length}</span>}
            >
              Your skills
            </CardTitle>
            {unrated > 0 && (
              <p className="mt-3 rounded-lg bg-warn/10 p-3 text-sm">
                {unrated === 1 ? "1 skill needs" : `${unrated} skills need`} a level. Pick one
                below.
              </p>
            )}
            {records.data.length === 0 ? (
              <p className="py-8 text-sm text-muted-foreground">
                No skills yet. Add them from the list{" "}
                <span className="hidden xl:inline">on the right</span>
                <span className="xl:hidden">below</span>.
              </p>
            ) : (
              <ul className="mt-2 divide-y">
                {[...records.data]
                  .sort((a, b) => a.competency.name.localeCompare(b.competency.name))
                  .map((item) => (
                    <li
                      key={item.id}
                      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 py-3.5 sm:grid-cols-[minmax(0,1fr)_auto_auto]"
                    >
                      <div className="min-w-0">
                        <p className="font-medium leading-snug">{item.competency.name}</p>
                        {evidenceNote(item) && (
                          <p className="text-xs text-muted-foreground">{evidenceNote(item)}</p>
                        )}
                        {item.level === null && <p className="text-xs text-warn">Not rated yet</p>}
                      </div>
                      <div className="col-span-2 row-start-2 sm:col-span-1 sm:row-start-auto">
                        <LevelPicker
                          name={item.competency.name}
                          value={item.level}
                          disabled={saving === item.competency_id}
                          onPick={(level) =>
                            void save(item.competency_id, item.competency.name, level)
                          }
                        />
                      </div>
                      <button
                        type="button"
                        aria-label={`Remove ${item.competency.name}`}
                        title="Remove"
                        onClick={() => {
                          setRemoveError("");
                          setRemoving(item);
                        }}
                        className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        <X size={16} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
              </ul>
            )}
          </Card>

          <Card className="p-6 sm:p-7">
            <CardTitle
              right={
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setOwnError(null);
                    setOwn({ name: "", level: null });
                  }}
                >
                  <Plus size={14} aria-hidden="true" />
                  Add my own skill
                </Button>
              }
            >
              Add skills
            </CardTitle>

            <>
              <p className="mt-1 text-sm text-muted-foreground">
                Click a skill, then choose how confident you are. Not in the list? Type it in the
                search box and add it as your own.
              </p>
              {picking ? (
                <div className="mt-4 rounded-lg border border-brand/30 bg-brand-soft/30 p-4">
                  <p className="text-sm font-medium">How confident are you in {picking.name}?</p>
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {LEVELS.map((level) => (
                      <button
                        key={level.value}
                        type="button"
                        disabled={saving !== null}
                        onClick={() => void save(picking.id, picking.name, level.value)}
                        className="rounded-lg border border-border bg-background p-3 text-left text-sm hover:border-brand hover:bg-brand-soft/40 disabled:opacity-60"
                      >
                        <span className="block font-semibold">{level.label}</span>
                        <span className="text-xs text-muted-foreground">{level.hint}</span>
                      </button>
                    ))}
                  </div>
                  <Button
                    className="mt-3"
                    variant="ghost"
                    size="sm"
                    onClick={() => setPicking(null)}
                  >
                    Cancel
                  </Button>
                </div>
              ) : (
                <>
                  <label className="relative mt-4 block">
                    <span className="sr-only">Search skills</span>
                    <Search
                      size={16}
                      aria-hidden="true"
                      className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                    />
                    <input
                      type="search"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search or type a skill"
                      className="w-full rounded-lg border border-input bg-background py-2 pl-9 pr-3 text-sm"
                    />
                  </label>
                  {ownSkill && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="mt-3"
                      onClick={() => {
                        setOwnError(null);
                        setOwn({ name: typed, level: null });
                      }}
                    >
                      <Plus size={14} aria-hidden="true" />
                      Add &ldquo;{typed}&rdquo; as my own skill
                    </Button>
                  )}
                  {available.length === 0 ? (
                    <p className="py-6 text-sm text-muted-foreground">
                      {search
                        ? "No skills in the list match your search."
                        : records.vocabulary.length === 0
                          ? "Your program has no skills list yet. Type a skill above to add your own."
                          : "You have added every skill in your program's list."}
                    </p>
                  ) : (
                    <ul className="mt-4 flex flex-wrap gap-2" aria-label="Skills you can add">
                      {available.map((c) => (
                        <li key={c.id}>
                          <button
                            type="button"
                            onClick={() => setPicking(c)}
                            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1.5 text-sm hover:border-brand hover:bg-brand-soft/40"
                          >
                            <Plus size={14} aria-hidden="true" />
                            {c.name}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </>
          </Card>
        </div>
      )}
      {own && (
        <FormModal
          open
          onClose={() => setOwn(null)}
          title="Add my own skill"
          description="Type a skill you have that is not in the list, then pick how confident you are."
          submitLabel="Add skill"
          busyLabel="Adding…"
          busy={ownBusy}
          submitDisabled={own.name.trim().length < 2 || own.level === null}
          error={ownError}
          onSubmit={async () => {
            if (own.level === null) return;
            setOwnBusy(true);
            setOwnError(null);
            try {
              const name = own.name.trim().replace(/\s+/g, " ");
              const response = await mutate<{ data: Omit<Item, "evidence"> }>("/competencies", {
                name,
                level: own.level,
              });
              setRecords((old) => {
                if (!old) return old;
                const existing = old.data.find(
                  (item) => item.competency_id === response.data.competency_id,
                );
                const saved: Item = { ...response.data, evidence: existing?.evidence ?? [] };
                return {
                  ...old,
                  data: existing
                    ? old.data.map((item) => (item.id === existing.id ? saved : item))
                    : [...old.data, saved],
                };
              });
              toast.success(`${response.data.competency.name} added`);
              setSearch("");
              setOwn(null);
            } catch (cause) {
              setOwnError(toFormError(cause, "Could not add the skill. Please try again."));
            } finally {
              setOwnBusy(false);
            }
          }}
        >
          <label className="block text-sm font-medium">
            Skill
            <input
              className={inputClass}
              value={own.name}
              maxLength={80}
              placeholder="For example: Crowd control"
              onChange={(e) => setOwn({ ...own, name: e.target.value })}
            />
          </label>
          <p className="mt-4 text-sm font-medium">How confident are you?</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Level">
            {LEVELS.map((level) => (
              <button
                key={level.value}
                type="button"
                role="radio"
                aria-checked={own.level === level.value}
                onClick={() => setOwn({ ...own, level: level.value })}
                className={cx(
                  "rounded-lg border p-3 text-left text-sm",
                  own.level === level.value
                    ? "border-brand bg-brand-soft/40"
                    : "border-border bg-background hover:border-brand",
                )}
              >
                <span className="block font-semibold">{level.label}</span>
                <span className="text-xs text-muted-foreground">{level.hint}</span>
              </button>
            ))}
          </div>
        </FormModal>
      )}
      {removing && records && (
        <ConfirmDialog
          open
          title={`Remove ${removing.competency.name}?`}
          description="It will no longer be used for your internship recommendations. Skills with attached evidence cannot be removed."
          confirmLabel="Remove"
          busy={saving === -1}
          error={removeError || undefined}
          onCancel={() => setRemoving(null)}
          onConfirm={async () => {
            setSaving(-1);
            setRemoveError("");
            try {
              await mutate("/competencies/" + removing.id, undefined, "DELETE");
              setRecords({
                ...records,
                data: records.data.filter((item) => item.id !== removing.id),
              });
              toast.success(`${removing.competency.name} removed`);
              setRemoving(null);
            } catch (cause) {
              setRemoveError(toFormError(cause, "Could not remove the skill.").message);
            } finally {
              setSaving(null);
            }
          }}
        />
      )}
    </>
  );
}
