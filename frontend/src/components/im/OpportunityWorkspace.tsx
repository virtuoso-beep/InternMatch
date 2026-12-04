import { termName, termWithDates } from "@/lib/term";
import { useIncludeSynthetic } from "./useIncludeSynthetic";
import { PastTermSelect, TermSlot, TermTabs } from "./TermBar";
import { Select } from "./Select";
import { useEffect, useState } from "react";
import { api, mutate } from "@/lib/api";
import { ExcelImportButton } from "./ExcelImportButton";
import type { PlacementReference } from "@/lib/placement";
import { ArrowRight, Copy as CopyIcon, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { ConfirmButton } from "./actions";
import { useSessionUser } from "./SessionGuard";
import {
  Button,
  Card,
  CardTitle,
  FormField,
  FormGrid,
  FormModal,
  FormSection,
  ListPager,
  PageHeader,
  FilterTabs,
  ListToolbar,
  Pill,
  statusTone,
} from "./ui";
import { inputClass, toFormError, type FormError } from "./formUtils";

type Opportunity = {
  id: number;
  host_establishment_id: number;
  academic_term_id: number;
  title: string;
  description: string;
  tasks: string;
  qualifications?: string | null;
  min_year_level?: number | null;
  requires_cleared_requirements?: boolean;
  status: string;
  starts_on: string | null;
  ends_on: string | null;
  programs: { id: number; code: string; pivot: { capacity: number | null } }[];
  competencies: { id: number }[];
  host_establishment: { name: string };
  archived_at?: string | null;
};
type Form = {
  id?: number;
  host_establishment_id: string;
  academic_term_id: string;
  title: string;
  description: string;
  tasks: string;
  qualifications: string;
  min_year_level: string;
  requires_cleared_requirements: boolean;
  status: string;
  starts_on: string;
  ends_on: string;
  programs: { program_id: string; capacity: string }[];
  competency_ids: number[];
};
const blank = (): Form => ({
  host_establishment_id: "",
  academic_term_id: "",
  title: "",
  description: "",
  tasks: "",
  qualifications: "",
  min_year_level: "",
  requires_cleared_requirements: false,
  status: "draft",
  starts_on: "",
  ends_on: "",
  programs: [{ program_id: "", capacity: "" }],
  competency_ids: [],
});

export function OpportunityWorkspace() {
  const user = useSessionUser();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [items, setItems] = useState<Opportunity[]>([]);
  const [hosts, setHosts] = useState<{ id: number; name: string }[]>([]);
  const [reference, setReference] = useState<PlacementReference | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<FormError | null>(null);
  const [page, setPage] = useState(1);
  const [last, setLast] = useState(1);
  const [revision, setRevision] = useState(0);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [total, setTotal] = useState(0);
  // Typing waits a moment before searching, so each key press does not start a request.
  const [term, setTerm] = useState("");
  // Current term: this term's opportunities; earlier ones only under History.
  const [period, setPeriod] = useState<"current" | "history">("current");
  const [historyTerm, setHistoryTerm] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => {
      setTerm(search.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    let active = true;
    // Tabs and search are applied by the server to every opportunity, not only this page.
    const params = new URLSearchParams({ page: String(page) });
    if (filter !== "all") params.set("status", filter);
    if (term) params.set("search", term);
    if (period === "history") params.set("period", "history");
    if (period === "history" && historyTerm) params.set("history_term_id", historyTerm);
    Promise.all([
      api<{
        data: Opportunity[];
        last_page: number;
        total?: number;
        counts?: Record<string, number>;
      }>(`/opportunities?${params}`),
      api<PlacementReference>("/placement-reference"),
    ])
      .then(([opportunities, refs]) => {
        if (active) {
          setItems(opportunities.data);
          setLast(opportunities.last_page);
          setCounts(opportunities.counts ?? {});
          setTotal(opportunities.total ?? opportunities.data.length);
          setHosts(refs.hosts);
          setReference(refs);
        }
      })
      .catch((cause: Error) => {
        if (active) setMessage(cause.message);
      });
    return () => {
      active = false;
    };
  }, [page, revision, filter, term, period, historyTerm]);
  return (
    <>
      <PageHeader
        title="Internship opportunities"
        subtitle="Manage tasks, required competencies, and slots for each eligible program."
        aside={
          <TermSlot
            value={period}
            historyTerm={historyTerm}
            onHistoryTerm={(value) => {
              setHistoryTerm(value);
              setPage(1);
            }}
          />
        }
        action={
          <>
            <TermTabs
              value={period}
              onChange={(value) => {
                setPeriod(value);
                setPage(1);
              }}
            />
            <ExcelImportButton module="opportunity" onImported={() => setRevision((v) => v + 1)} />
            <Button
              variant="outline"
              onClick={() => {
                setForm(blank());
                setFormError(null);
                setMessage("");
              }}
            >
              <Plus size={16} aria-hidden="true" />
              Add opportunity
            </Button>
          </>
        }
      />
      {message && (
        <p role="status" className="mb-4">
          {message}
        </p>
      )}
      {!reference && !message && <p role="status">Loading opportunities…</p>}
      {form && reference && (
        <FormModal
          open
          size="lg"
          onClose={() => setForm(null)}
          title={
            form.id
              ? `Edit opportunity: ${items.find((item) => item.id === form.id)?.title ?? ""}`
              : "Add opportunity"
          }
          description="Tasks, required competencies and slots for each eligible program."
          submitLabel={form.id ? "Save changes" : "Save opportunity"}
          busy={busy}
          error={formError}
          onSubmit={async () => {
            setBusy(true);
            setFormError(null);
            try {
              await mutate(
                form.id ? `/opportunities/${form.id}` : "/opportunities",
                {
                  ...form,
                  host_establishment_id: Number(form.host_establishment_id),
                  academic_term_id: Number(form.academic_term_id),
                  starts_on: form.starts_on || null,
                  ends_on: form.ends_on || null,
                  qualifications: form.qualifications.trim() || null,
                  min_year_level: form.min_year_level ? Number(form.min_year_level) : null,
                  programs: form.programs.map((row) => ({
                    program_id: Number(
                      row.program_id ||
                        (reference.programs.length === 1 ? reference.programs[0]!.id : 0),
                    ),
                    capacity: Number(row.capacity),
                  })),
                },
                form.id ? "PUT" : "POST",
              );
              setForm(null);
              setRevision((value) => value + 1);
              toast.success(form.id ? "Opportunity updated" : "Opportunity added");
            } catch (cause) {
              setFormError(toFormError(cause, "Unable to save the opportunity."));
            } finally {
              setBusy(false);
            }
          }}
        >
          <FormSection title="Opportunity">
            <FormGrid>
              <FormField label="Host establishment" required>
                <Select
                  aria-label="Host establishment"
                  name="host_establishment_id"
                  required
                  disabled={Boolean(form.id)}
                  className={inputClass}
                  value={form.host_establishment_id}
                  onChange={(event) =>
                    setForm({ ...form, host_establishment_id: event.target.value })
                  }
                >
                  <option value="">Select host</option>
                  {hosts.map((host) => (
                    <option key={host.id} value={host.id}>
                      {host.name}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="Academic term" required>
                <Select
                  aria-label="Academic term"
                  name="academic_term_id"
                  required
                  disabled={Boolean(form.id)}
                  className={inputClass}
                  value={form.academic_term_id}
                  onChange={(event) => setForm({ ...form, academic_term_id: event.target.value })}
                >
                  <option value="">Select term</option>
                  {reference.terms.map((term) => (
                    <option key={term.id} value={term.id}>
                      {termWithDates(term)}
                    </option>
                  ))}
                </Select>
              </FormField>
            </FormGrid>
            <FormField label="Position title" required>
              <input
                required
                name="title"
                maxLength={255}
                className={inputClass}
                value={form.title}
                onChange={(event) => setForm({ ...form, title: event.target.value })}
              />
            </FormField>
            <FormField label="Description" required>
              <textarea
                required
                name="description"
                maxLength={10000}
                rows={4}
                className={inputClass}
                value={form.description}
                onChange={(event) => setForm({ ...form, description: event.target.value })}
              />
            </FormField>
            <FormField label="Tasks and responsibilities" required>
              <textarea
                required
                name="tasks"
                maxLength={10000}
                rows={4}
                className={inputClass}
                value={form.tasks}
                onChange={(event) => setForm({ ...form, tasks: event.target.value })}
              />
            </FormField>
          </FormSection>
          <FormSection title="Company requirements">
            <p className="text-sm text-muted-foreground">
              Students who do not meet these are not recommended or placed here.
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Lowest year level accepted">
                <select
                  name="min_year_level"
                  className={inputClass}
                  value={form.min_year_level}
                  onChange={(event) => setForm({ ...form, min_year_level: event.target.value })}
                >
                  <option value="">Any year level</option>
                  {[1, 2, 3, 4, 5].map((year) => (
                    <option key={year} value={year}>
                      Year {year} and up
                    </option>
                  ))}
                </select>
              </FormField>
              <label className="flex items-start gap-2 pt-7 text-sm">
                <input
                  type="checkbox"
                  name="requires_cleared_requirements"
                  className="mt-0.5"
                  checked={form.requires_cleared_requirements}
                  onChange={(event) =>
                    setForm({ ...form, requires_cleared_requirements: event.target.checked })
                  }
                />
                All pre-deployment requirements must be approved first
              </label>
            </div>
            <FormField label="Other qualifications (shown to students)">
              <textarea
                name="qualifications"
                maxLength={2000}
                rows={2}
                className={inputClass}
                value={form.qualifications}
                onChange={(event) => setForm({ ...form, qualifications: event.target.value })}
              />
            </FormField>
          </FormSection>
          <FormSection title="Schedule and status">
            <div className="grid gap-4 sm:grid-cols-3">
              <FormField label="Start date">
                <input
                  type="date"
                  name="starts_on"
                  className={inputClass}
                  value={form.starts_on}
                  onChange={(event) => setForm({ ...form, starts_on: event.target.value })}
                />
              </FormField>
              <FormField label="End date">
                <input
                  type="date"
                  name="ends_on"
                  className={inputClass}
                  value={form.ends_on}
                  onChange={(event) => setForm({ ...form, ends_on: event.target.value })}
                />
              </FormField>
              <FormField label="Status">
                <Select
                  aria-label="Status"
                  name="status"
                  className={inputClass}
                  value={form.status}
                  onChange={(event) => setForm({ ...form, status: event.target.value })}
                >
                  <option value="draft">Draft</option>
                  <option value="published">Published</option>
                  <option value="closed">Closed</option>
                </Select>
              </FormField>
            </div>
          </FormSection>
          <FormSection
            title={reference.programs.length === 1 ? "Slots" : "Eligible programs and capacity"}
            description={
              reference.programs.length === 1
                ? "How many interns this opportunity takes (within the company's program capacity)."
                : "Configure host capacity first. Each program has its own slot limit."
            }
          >
            {reference.programs.length === 1 ? (
              <div data-field="programs" className="flex flex-wrap items-center gap-3">
                <span className="flex min-h-10 items-center rounded-lg border border-border bg-muted/40 px-3 text-sm font-medium">
                  {reference.programs[0]!.code}
                </span>
                <input
                  aria-label={`${reference.programs[0]!.code} slots`}
                  name="programs.0.capacity"
                  required
                  type="number"
                  min="0"
                  max="100000"
                  placeholder="Slots"
                  className={`${inputClass} w-28`}
                  value={form.programs[0]?.capacity ?? ""}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      programs: [
                        {
                          program_id: String(reference.programs[0]!.id),
                          capacity: event.target.value,
                        },
                      ],
                    })
                  }
                />
                <span className="text-xs text-muted-foreground">slots for this opportunity</span>
              </div>
            ) : (
              <>
                <div data-field="programs" className="space-y-2">
                  {form.programs.map((row, index) => (
                    <div key={index} className="flex flex-wrap items-center gap-3">
                      <Select
                        aria-label={`Eligible program ${index + 1}`}
                        name={`programs.${index}.program_id`}
                        required
                        className={`${inputClass} w-auto min-w-[10rem] flex-1`}
                        value={row.program_id}
                        onChange={(event) =>
                          setForm({
                            ...form,
                            programs: form.programs.map((item, i) =>
                              i === index ? { ...item, program_id: event.target.value } : item,
                            ),
                          })
                        }
                      >
                        <option value="">Select program</option>
                        {reference.programs.map((program) => (
                          <option key={program.id} value={program.id}>
                            {program.code}
                          </option>
                        ))}
                      </Select>
                      <input
                        aria-label={`Program ${index + 1} slots`}
                        name={`programs.${index}.capacity`}
                        required
                        type="number"
                        min="0"
                        max="100000"
                        className={`${inputClass} w-28`}
                        value={row.capacity}
                        onChange={(event) =>
                          setForm({
                            ...form,
                            programs: form.programs.map((item, i) =>
                              i === index ? { ...item, capacity: event.target.value } : item,
                            ),
                          })
                        }
                      />
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={form.programs.length === 1}
                        onClick={() =>
                          setForm({
                            ...form,
                            programs: form.programs.filter((_, i) => i !== index),
                          })
                        }
                      >
                        Remove program
                      </Button>
                    </div>
                  ))}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setForm({
                      ...form,
                      programs: [...form.programs, { program_id: "", capacity: "" }],
                    })
                  }
                >
                  <Plus size={14} aria-hidden="true" />
                  Add program
                </Button>
              </>
            )}
          </FormSection>
          <FormSection title="Required competencies">
            <div
              data-field="competency_ids"
              className="grid max-h-56 gap-2 overflow-y-auto sm:grid-cols-2"
            >
              {reference.competencies.map((item) => (
                <label key={item.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.competency_ids.includes(item.id)}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        competency_ids: event.target.checked
                          ? [...form.competency_ids, item.id]
                          : form.competency_ids.filter((id) => id !== item.id),
                      })
                    }
                  />
                  {item.name}
                </label>
              ))}
            </div>
          </FormSection>
        </FormModal>
      )}
      <ListToolbar
        tabs={
          <FilterTabs
            label="Posting status"
            value={filter}
            onChange={(value) => {
              setFilter(value);
              setPage(1);
            }}
            options={[
              ["all", "All", counts["all"]],
              ["published", "Published", counts["published"] ?? 0],
              ["draft", "Draft", counts["draft"] ?? 0],
              ["closed", "Closed", counts["closed"] ?? 0],
              ...(user.role !== "supervisor"
                ? [["archived", "Archived", counts["archived"] ?? 0] as const]
                : []),
            ]}
          />
        }
        search={{
          value: search,
          onChange: (value) => setSearch(value),
          placeholder: "Find an opportunity or company",
        }}
      />
      <p className="mb-3 text-xs text-muted-foreground">
        Slot figures are configured program capacities, not remaining vacancies.
      </p>
      {reference && items.length === 0 && (
        <p className="rounded-xl border bg-card px-4 py-3 text-sm text-muted-foreground">
          {term || filter !== "all"
            ? "No opportunities match."
            : period === "current"
              ? "No opportunities have been added for this term yet. Opportunities of earlier terms are under History; you can copy them below."
              : "No opportunities in this past term."}{" "}
          {(term || filter !== "all") && (
            <button
              type="button"
              className="font-semibold text-brand hover:underline"
              onClick={() => {
                setSearch("");
                setFilter("all");
              }}
            >
              Show all opportunities
            </button>
          )}
        </p>
      )}
      {period === "current" && (user.role === "coordinator" || user.role === "admin") && (
        <CopyFromTerm onCopied={() => setRevision((value) => value + 1)} />
      )}
      <div className="grid gap-5 lg:grid-cols-2">
        {items.map((item) => (
          <Card key={item.id}>
            <div className="flex items-start justify-between gap-3">
              <CardTitle>{item.title}</CardTitle>
              <div className="flex gap-2">
                {item.archived_at && <Pill tone="muted">Archived</Pill>}
                <Pill tone={statusTone(item.status)}>{item.status}</Pill>
              </div>
            </div>
            <p className="text-sm text-muted-foreground">{item.host_establishment.name}</p>
            <div className="my-3 flex flex-wrap gap-2">
              {item.competencies.map((skill) => (
                <Pill key={skill.id}>
                  {reference?.competencies.find((entry) => entry.id === skill.id)?.name ??
                    "Competency"}
                </Pill>
              ))}
              {item.competencies.length === 0 && (
                <span
                  className="rounded-lg bg-warn-soft px-2.5 py-1 text-xs text-warn"
                  title="Recommendations still include this opportunity, but they match students only by its title, description and tasks. Add the skills it needs for better matches."
                >
                  No required skills listed: matching uses only the title and tasks. Edit to add
                  skills.
                </span>
              )}
            </div>
            <p>{item.description}</p>
            <p>
              {item.programs
                .map(
                  (program) =>
                    `${program.code}: ${program.pivot.capacity ?? "unconfirmed"} ${program.pivot.capacity === 1 ? "slot" : "slots"}`,
                )
                .join(" · ")}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {!item.archived_at && (
                <Button
                  variant="outline"
                  onClick={() =>
                    setForm({
                      id: item.id,
                      host_establishment_id: String(item.host_establishment_id),
                      academic_term_id: String(item.academic_term_id),
                      title: item.title,
                      description: item.description,
                      tasks: item.tasks ?? "",
                      qualifications: item.qualifications ?? "",
                      min_year_level: item.min_year_level ? String(item.min_year_level) : "",
                      requires_cleared_requirements: Boolean(item.requires_cleared_requirements),
                      status: item.status,
                      starts_on: item.starts_on?.slice(0, 10) ?? "",
                      ends_on: item.ends_on?.slice(0, 10) ?? "",
                      programs: item.programs.map((program) => ({
                        program_id: String(program.id),
                        capacity: program.pivot.capacity?.toString() ?? "",
                      })),
                      competency_ids: item.competencies.map((competency) => competency.id),
                    })
                  }
                >
                  Edit opportunity
                </Button>
              )}
              {user.role !== "supervisor" && !item.archived_at && (
                <ConfirmButton
                  tone="danger"
                  title={`Archive ${item.title}?`}
                  description={`The opportunity at ${item.host_establishment.name} is hidden from lists and no longer offered for recommendations or placements. Its history is kept, and you can restore it later. Opportunities with pending, approved or active placements cannot be archived.`}
                  confirmLabel="Archive"
                  success="Opportunity archived"
                  onConfirm={() => mutate(`/opportunities/${item.id}/archive`, {})}
                  onDone={() => setRevision((value) => value + 1)}
                >
                  Archive
                </ConfirmButton>
              )}
              {user.role !== "supervisor" && item.archived_at && (
                <ConfirmButton
                  title={`Restore ${item.title}?`}
                  description="The opportunity returns to the lists. It is offered to students again only while it is published and eligible."
                  confirmLabel="Restore"
                  success="Opportunity restored"
                  onConfirm={() => mutate(`/opportunities/${item.id}/restore`, {})}
                  onDone={() => setRevision((value) => value + 1)}
                >
                  Restore
                </ConfirmButton>
              )}
              {user.role !== "supervisor" && (
                <ConfirmButton
                  tone="danger"
                  variant="outline"
                  title={`Delete ${item.title}?`}
                  description="Only an opportunity that has never been recommended, received interest or been used by a placement can be deleted. This cannot be undone. Anything with history must be archived instead."
                  confirmLabel="Delete"
                  success="Opportunity deleted"
                  onConfirm={() => mutate(`/opportunities/${item.id}`, undefined, "DELETE")}
                  onDone={() => setRevision((value) => value + 1)}
                >
                  Delete
                </ConfirmButton>
              )}
            </div>
          </Card>
        ))}
      </div>
      <ListPager
        page={page}
        lastPage={last}
        total={total}
        perPage={50}
        noun="opportunities"
        onPage={setPage}
      />
    </>
  );
}

/**
 * Copy a past term's opportunities into the current term as drafts (title, tasks, slots, programs, skills), so they
 * do not have to be typed again each semester. Check them, then publish.
 */
function CopyFromTerm({ onCopied }: { onCopied: () => void }) {
  // Write requests do not carry the "Include test data" switch by themselves: send it, or test opportunities
  // (all of the 2025 batches) would never be found and nothing would be copied.
  const [includeSynthetic] = useIncludeSynthetic();
  const [from, setFrom] = useState("");
  const [busy, setBusy] = useState(false);
  const [current, setCurrent] = useState<{ id: number; label: string } | null>(null);
  useEffect(() => {
    api<{ current_id: number | null; data: { id: number; label: string }[] }>("/batches")
      .then((value) => setCurrent(value.data.find((t) => t.id === value.current_id) ?? null))
      .catch(() => setCurrent(null));
  }, []);
  if (!current) return null;
  return (
    <div className="mb-4 rounded-xl border border-border bg-card p-4 text-sm">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand">
          <CopyIcon size={16} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="font-semibold">Reuse the opportunities of an earlier semester</p>
          <p className="text-muted-foreground">
            They are copied into this semester as <span className="font-medium">drafts</span>, so
            students do not see them until you check and publish each one.
          </p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <div className="w-full sm:w-[22rem]">
          <p className="mb-1 text-xs font-medium text-muted-foreground">1. Copy from</p>
          <PastTermSelect value={from} onChange={setFrom} placeholder="Choose a semester" />
        </div>
        <ArrowRight
          size={18}
          aria-hidden="true"
          className="mb-2.5 hidden text-muted-foreground sm:block"
        />
        <div>
          <p className="mb-1 text-xs font-medium text-muted-foreground">2. Into this semester</p>
          <p className="flex min-h-10 items-center rounded-lg border border-border bg-muted/40 px-3 font-medium">
            {current.label}
          </p>
        </div>
        <ConfirmButton
          variant="primary"
          disabled={!from || busy}
          title="Copy these opportunities into this semester?"
          description={`They are added to ${current.label} as drafts (title, tasks, slots, programs and skills). Ones already in this semester, and those of archived companies, are skipped. Check each one, then publish it.`}
          confirmLabel="Copy"
          success=""
          onConfirm={async () => {
            setBusy(true);
            try {
              const result = await mutate<{ copied: number; skipped: number }>(
                `/opportunities/copy-from-term${includeSynthetic ? "?include_synthetic=1" : ""}`,
                { from_term_id: Number(from), to_term_id: current.id },
              );
              if (result.copied > 0)
                toast.success(
                  `${result.copied} ${result.copied === 1 ? "opportunity" : "opportunities"} copied as drafts${result.skipped ? ` (${result.skipped} already in this term)` : ""}. They are under Draft.`,
                );
              else if (result.skipped > 0)
                toast.info(`Nothing new to copy: all ${result.skipped} are already in this term.`);
              else
                toast.warning(
                  "Nothing to copy: that term has no opportunities you can see (its companies may be archived, or turn on Include test data).",
                );
            } finally {
              setBusy(false);
            }
          }}
          onDone={onCopied}
        >
          {busy ? "Copying…" : "Copy opportunities"}
        </ConfirmButton>
      </div>
      {!from && (
        <p className="mt-2 text-xs text-muted-foreground">
          Choose the semester to copy from first.
        </p>
      )}
    </div>
  );
}
