import { pageRows } from "@/lib/smallScreen";
import { capitalizeName } from "@/lib/personName";
import { termName as termLabel, termWithDates } from "@/lib/term";
import { displayPhone } from "@/lib/phone";
import { PhoneInput, type PhoneStatus } from "./PhoneInput";
import { Select } from "./Select";
import { EndorsedStudents, HostEndorsements } from "./EndorsementWorkspace";
import { HostInterns } from "./HostInterns";
import { HostSupervisors } from "./HostSupervisors";
import { ArchiveTabs } from "./TermBar";
import { useEffect, useState } from "react";
import { listApi, api, mutate } from "@/lib/api";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import {
  Button,
  ConfirmDialog,
  Card,
  CardTitle,
  FormField,
  FormGrid,
  FormModal,
  FormSection,
  FilterTabs,
  ListPager,
  ListToolbar,
  PageHeader,
  Pill,
  Row,
  Table,
  ViewModal,
} from "./ui";
import { ConfirmButton } from "./actions";
import { inputClass, toFormError, type FormError } from "./formUtils";
import type { PlacementReference } from "@/lib/placement";
import { useSessionUser } from "./SessionGuard";
import { ExcelImportButton } from "./ExcelImportButton";

type Host = {
  id: number;
  code: string;
  name: string;
  address: string;
  city: string;
  description: string | null;
  contact_name: string | null;
  contact_email: string | null;
  contact_number: string | null;
  latitude: string | null;
  longitude: string | null;
  in_campus?: boolean;
  /** Who the company accepts: null = all students, "male" or "female" = that sex only. */
  accepts_sex?: string | null;
  archived_at?: string | null;
};
export function HostWorkspace() {
  const user = useSessionUser();
  const [hosts, setHosts] = useState<Host[] | null>(null);
  const [reference, setReference] = useState<PlacementReference | null>(null);
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState(1);
  const [last, setLast] = useState(1);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [coordinates, setCoordinates] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  // Admins and coordinators get the list (details open in a window); a supervisor sees their company profile.
  const listView = user.role === "admin" || user.role === "coordinator";
  const visible = hosts;
  const [counts, setCounts] = useState<{ all: number; recorded: number; missing: number } | null>(
    null,
  );
  const [total, setTotal] = useState(0);
  const [term, setTerm] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => {
      setTerm(search.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    let active = true;
    // Keep what is on screen until the new results arrive, so nothing jumps.
    setError("");
    // Search and location are applied by the server to every establishment, not only this page.
    const params = new URLSearchParams({ page: String(page) });
    if (showArchived) params.set("archived", "1");
    if (term) params.set("search", term);
    if (coordinates) params.set("location", coordinates);
    Promise.all([
      listApi<{
        data: Host[];
        last_page: number;
        total?: number;
        counts?: { all: number; recorded: number; missing: number };
      }>(`/hosts?${params}`),
      api<PlacementReference>("/placement-reference"),
    ])
      .then(([result, refs]) => {
        if (active) {
          setHosts(result.data);
          setLast(result.last_page);
          setCounts(result.counts ?? null);
          setTotal(result.total ?? result.data.length);
          setReference(refs);
        }
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message);
      });
    return () => {
      active = false;
    };
  }, [page, revision, showArchived, term, coordinates]);
  return (
    <>
      <PageHeader
        title={user.role === "supervisor" ? "Company profile" : "Host establishments"}
        subtitle="Contact details and coordinates for establishments in your access scope."
        action={
          listView && (
            <>
              <ArchiveTabs
                label="Establishments"
                value={showArchived ? "archive" : "current"}
                onChange={(next) => {
                  setSelected(null);
                  setPage(1);
                  setShowArchived(next === "archive");
                }}
              />
              <ExcelImportButton module="host" onImported={() => setRevision((v) => v + 1)} />
              {reference && (
                <CreateHost
                  reference={reference}
                  onCreated={() => setRevision((value) => value + 1)}
                />
              )}
            </>
          )
        }
      />
      {error && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          {error}
        </p>
      )}
      {listView && (
        <>
          <ListToolbar
            tabs={
              <FilterTabs
                label="Location"
                value={coordinates}
                onChange={(value) => {
                  setCoordinates(value);
                  setPage(1);
                }}
                options={[
                  ["", "All", counts?.all],
                  ["recorded", "Location recorded", counts?.recorded ?? 0],
                  ["missing", "Location missing", counts?.missing ?? 0],
                ]}
              />
            }
            search={{
              value: search,
              onChange: setSearch,
              placeholder: "Find a company, code or city",
            }}
          ></ListToolbar>
          {!hosts && !error && (
            <p role="status" className="py-10 text-center text-sm text-muted-foreground">
              Loading establishments…
            </p>
          )}
          {hosts && (
            <Card>
              {!visible?.length ? (
                <p className="text-sm text-muted-foreground">
                  {term || coordinates
                    ? "No establishments match."
                    : "No host establishments are assigned to your account."}{" "}
                  {(term || coordinates) && (
                    <button
                      type="button"
                      className="font-semibold text-brand hover:underline"
                      onClick={() => {
                        setSearch("");
                        setCoordinates("");
                      }}
                    >
                      Show all establishments
                    </button>
                  )}
                </p>
              ) : (
                <Table head={["Company", "City", "Contact", "Location", ""]}>
                  {visible.map((host) => (
                    <Row key={host.id}>
                      <td>
                        <span className="font-semibold">{host.name}</span>{" "}
                        {host.archived_at && <Pill tone="muted">Archived</Pill>}
                        <span className="block text-xs text-muted-foreground">{host.code}</span>
                      </td>
                      <td>{host.city || "Not recorded"}</td>
                      <td>
                        {host.contact_name || "Not recorded"}
                        {host.contact_email && (
                          <span className="block text-xs text-muted-foreground">
                            {host.contact_email}
                          </span>
                        )}
                      </td>
                      <td>
                        {host.latitude != null && host.longitude != null ? (
                          <Pill tone="success">Recorded</Pill>
                        ) : (
                          <Pill tone="warn">Missing</Pill>
                        )}
                      </td>
                      <td className="text-right">
                        <Button size="sm" variant="outline" onClick={() => setSelected(host.id)}>
                          View <span className="sr-only">{host.name}</span>
                        </Button>
                      </td>
                    </Row>
                  ))}
                </Table>
              )}
            </Card>
          )}
          <ListPager
            page={page}
            lastPage={last}
            total={total}
            perPage={50}
            noun="establishments"
            onPage={(next) => {
              setSelected(null);
              setPage(next);
            }}
          />
        </>
      )}
      {!listView && !hosts && !error && <p role="status">Loading establishments…</p>}
      {listView ? (
        (() => {
          const host = hosts?.find((entry) => entry.id === selected);
          return (
            <ViewModal
              open={!!host}
              onClose={() => setSelected(null)}
              size="xl"
              title={host ? host.name : ""}
            >
              {host && (
                <HostDetailTabs
                  key={host.id}
                  host={host}
                  reference={reference}
                  role={user.role}
                  onChanged={() => {
                    setSelected(null);
                    setRevision((value) => value + 1);
                  }}
                />
              )}
            </ViewModal>
          );
        })()
      ) : (
        <div className="space-y-4">
          {hosts?.length === 0 && <Card>No host establishments are assigned to your account.</Card>}
          {hosts?.map((host) => (
            <div key={host.id}>
              <div className="grid items-start gap-5 xl:grid-cols-[2fr_1fr]">
                <HostForm
                  key={`${host.id}:${host.archived_at ?? ""}`}
                  host={host}
                  onChanged={() => {
                    setSelected(null);
                    setRevision((value) => value + 1);
                  }}
                />
                {reference && (
                  <Card>
                    <CardTitle>Program capacity</CardTitle>
                    <HostCapacity
                      host={host}
                      reference={reference}
                      readOnly={Boolean(host.archived_at)}
                    />
                  </Card>
                )}
              </div>
              {user.role === "coordinator" && !host.archived_at && (
                <div className="mt-5">
                  <HostEndorsements hostId={host.id} />
                </div>
              )}
              {user.role === "supervisor" && (
                <div className="mt-5">
                  <EndorsedStudents hostId={host.id} />
                </div>
              )}
              <div className="mt-5">
                <HostInterns hostId={host.id} />
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function CreateHost({
  reference,
  onCreated,
}: {
  reference: PlacementReference;
  onCreated: () => void;
}) {
  const [creating, setCreating] = useState(false);
  const empty = {
    code: "",
    name: "",
    address: "",
    city: "",
    program_id: "",
    academic_term_id: "",
    capacity: "",
  };
  const [value, setValue] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const close = () => {
    setCreating(false);
    setValue(empty);
    setError(null);
  };
  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setError(null);
          setCreating(true);
          // The next free reference code is filled in; it can still be changed.
          api<{ code: string }>("/hosts/next-code")
            .then((result) =>
              setValue((current) => (current.code ? current : { ...current, code: result.code })),
            )
            .catch(() => undefined);
        }}
      >
        <Plus size={16} aria-hidden="true" />
        Add host
      </Button>
      <FormModal
        open={creating}
        onClose={close}
        title="Add host establishment"
        description="Record the establishment and its first program capacity."
        submitLabel="Save establishment"
        busy={busy}
        error={error}
        onSubmit={async () => {
          setBusy(true);
          setError(null);
          try {
            await mutate("/hosts", {
              code: value.code,
              name: value.name,
              address: value.address,
              city: value.city,
              capacities: [
                {
                  program_id: Number(value.program_id),
                  academic_term_id: Number(value.academic_term_id),
                  capacity: Number(value.capacity),
                },
              ],
            });
            onCreated();
            close();
            toast.success("Host establishment added");
          } catch (cause) {
            setError(toFormError(cause, "Unable to create the host."));
          } finally {
            setBusy(false);
          }
        }}
      >
        <FormSection title="Establishment">
          <FormGrid>
            {(
              [
                ["code", "Host reference code"],
                ["name", "Host name"],
                ["address", "Host address"],
                ["city", "Host city"],
              ] as const
            ).map(([key, label]) => (
              <FormField
                key={key}
                label={label}
                required={key !== "code"}
                {...(key === "code"
                  ? { helper: "Filled in automatically (the next number). You can change it." }
                  : {})}
              >
                <input
                  required={key !== "code"}
                  name={key}
                  className={inputClass}
                  value={value[key]}
                  onChange={(event) =>
                    setValue((current) => ({ ...current, [key]: event.target.value }))
                  }
                />
              </FormField>
            ))}
          </FormGrid>
        </FormSection>
        <FormSection
          title="Program capacity"
          description="Slots this establishment offers to one program in one term."
        >
          <FormGrid>
            <ProgramTermFields
              reference={reference}
              program={value.program_id}
              term={value.academic_term_id}
              programName="capacities.0.program_id"
              termName="capacities.0.academic_term_id"
              onProgram={(program_id) => setValue((current) => ({ ...current, program_id }))}
              onTerm={(academic_term_id) =>
                setValue((current) => ({ ...current, academic_term_id }))
              }
            />
            <FormField label="Program capacity" required>
              <input
                required
                name="capacities.0.capacity"
                className={inputClass}
                type="number"
                min="0"
                max="100000"
                value={value.capacity}
                onChange={(event) =>
                  setValue((current) => ({ ...current, capacity: event.target.value }))
                }
              />
            </FormField>
          </FormGrid>
        </FormSection>
      </FormModal>
    </>
  );
}

function ProgramTermFields({
  reference,
  program,
  term,
  onProgram,
  onTerm,
  programName = "program_id",
  termName = "academic_term_id",
}: {
  reference: PlacementReference;
  program: string;
  term: string;
  onProgram: (value: string) => void;
  onTerm: (value: string) => void;
  programName?: string;
  termName?: string;
}) {
  // Only one program or one open semester: nothing to choose, so it is filled in and shown as text.
  const onlyProgram = reference.programs.length === 1 ? reference.programs[0] : undefined;
  const onlyTerm = reference.terms.length === 1 ? reference.terms[0] : undefined;
  useEffect(() => {
    if (onlyProgram && program !== String(onlyProgram.id)) onProgram(String(onlyProgram.id));
    if (onlyTerm && term !== String(onlyTerm.id)) onTerm(String(onlyTerm.id));
  }, [onlyProgram, onlyTerm, program, term, onProgram, onTerm]);
  const fixed = (label: string, text: string, name: string, value: string) => (
    <FormField label={label}>
      <p className="flex min-h-10 items-center rounded-lg border border-border bg-muted/40 px-3 text-sm font-medium">
        {text}
      </p>
      <input type="hidden" name={name} value={value} />
    </FormField>
  );
  return (
    <>
      {onlyProgram ? (
        fixed("Program", onlyProgram.code, programName, String(onlyProgram.id))
      ) : (
        <FormField label="Program" required>
          <Select
            required
            name={programName}
            className={inputClass}
            value={program}
            onChange={(event) => onProgram(event.target.value)}
          >
            <option value="">Select program</option>
            {reference.programs.map((item) => (
              <option key={item.id} value={item.id}>
                {item.code}
              </option>
            ))}
          </Select>
        </FormField>
      )}
      {onlyTerm ? (
        fixed("Semester", termWithDates(onlyTerm), termName, String(onlyTerm.id))
      ) : (
        <FormField label="Semester" required>
          <Select
            required
            name={termName}
            className={inputClass}
            value={term}
            onChange={(event) => onTerm(event.target.value)}
          >
            <option value="">Select semester</option>
            {reference.terms.map((item) => (
              <option key={item.id} value={item.id}>
                {termWithDates(item)}
              </option>
            ))}
          </Select>
        </FormField>
      )}
    </>
  );
}

type CapacityRow = {
  program_id: number;
  academic_term_id: number;
  capacity: number;
  program_code?: string | null;
  term_label?: string | null;
  term_is_active?: boolean;
  term_archived?: boolean;
  used?: number;
};

/**
 * Program capacity: how many interns of one program this company takes in one semester. Shown as a short table
 * (program, semester, slots, taken, left); "Edit" and "Add program capacity" open the same small form.
 */
function HostCapacity({
  host,
  reference,
  readOnly,
}: {
  host: Host;
  reference: PlacementReference;
  readOnly: boolean;
}) {
  const [rows, setRows] = useState<CapacityRow[] | null>(null);
  const [message, setMessage] = useState("");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [page, setPage] = useState(1);
  const [value, setValue] = useState({ program: "", term: "", capacity: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const load = () =>
    api<{ data: CapacityRow[] }>(`/hosts/${host.id}/capacities`)
      .then((result) => {
        setRows(result.data);
        setMessage("");
      })
      .catch((cause: Error) => setMessage(cause.message));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host.id]);
  const perPage = 8;
  const list = rows ?? [];
  const lastPage = Math.max(1, Math.ceil(list.length / perPage));
  const shown = pageRows(list, page, perPage);
  const programCode = (row: CapacityRow) =>
    row.program_code ??
    reference.programs.find((item) => item.id === row.program_id)?.code ??
    `Program ${row.program_id}`;
  const termText = (row: CapacityRow) => {
    if (row.term_label) return row.term_label;
    const term = reference.terms.find((item) => item.id === row.academic_term_id);
    return term ? termLabel(term) : `Term ${row.academic_term_id}`;
  };
  const openForm = (row?: CapacityRow) => {
    setEditing(Boolean(row));
    setValue(
      row
        ? {
            program: String(row.program_id),
            term: String(row.academic_term_id),
            capacity: String(row.capacity),
          }
        : { program: "", term: "", capacity: "" },
    );
    setError(null);
    setOpen(true);
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          How many interns of each program {host.name} can take in a semester. Students of that
          program see this company automatically when it has slots and a valid MOA.
        </p>
        {!readOnly && (
          <Button variant="outline" onClick={() => openForm()}>
            <Plus size={16} aria-hidden="true" />
            Add program capacity
          </Button>
        )}
      </div>
      {message && <p role="alert">{message}</p>}
      {rows === null && !message && <p role="status">Loading capacity…</p>}
      {rows !== null && list.length === 0 && (
        <p className="rounded-lg border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
          No program capacity yet. Add one so students of that program can be placed here.
        </p>
      )}
      {shown.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Program</th>
                <th className="px-3 py-2 font-medium">Semester</th>
                <th className="px-3 py-2 text-right font-medium">Slots</th>
                <th className="px-3 py-2 text-right font-medium">Taken</th>
                <th className="px-3 py-2 text-right font-medium">Left</th>
                {!readOnly && (
                  <th className="px-3 py-2 font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => {
                const used = row.used ?? 0;
                const left = Math.max(0, row.capacity - used);
                return (
                  <tr
                    key={`${row.program_id}:${row.academic_term_id}`}
                    className="border-t border-border"
                  >
                    <td className="px-3 py-2 font-medium">{programCode(row)}</td>
                    <td className="px-3 py-2">
                      {termText(row)}
                      {row.term_is_active && (
                        <span className="ml-2">
                          <Pill tone="info">Current</Pill>
                        </span>
                      )}
                      {row.term_archived && (
                        <span className="ml-2">
                          <Pill tone="muted">Archived</Pill>
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{row.capacity}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{used}</td>
                    <td className="px-3 py-2 text-right">
                      <Pill tone={left === 0 ? "warn" : "success"}>
                        {left === 0 ? "Full" : `${left} left`}
                      </Pill>
                    </td>
                    {!readOnly && (
                      <td className="px-3 py-2 text-right">
                        {!row.term_archived && (
                          <Button size="sm" variant="outline" onClick={() => openForm(row)}>
                            Edit
                          </Button>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <ListPager
        page={page}
        lastPage={lastPage}
        total={list.length}
        perPage={perPage}
        noun="capacities"
        onPage={setPage}
      />
      <FormModal
        open={open}
        onClose={() => setOpen(false)}
        title={
          editing ? `Edit program capacity: ${host.name}` : `Add program capacity: ${host.name}`
        }
        description="The total number of interns of this program the company takes in this semester. Saving replaces the old number."
        submitLabel="Save capacity"
        busy={busy}
        error={error}
        onSubmit={async () => {
          setBusy(true);
          setError(null);
          try {
            await mutate(
              `/hosts/${host.id}/capacities`,
              {
                capacities: [
                  {
                    program_id: Number(value.program),
                    academic_term_id: Number(value.term),
                    capacity: Number(value.capacity),
                  },
                ],
              },
              "PUT",
            );
            await load();
            setOpen(false);
            toast.success("Program capacity saved");
          } catch (cause) {
            setError(toFormError(cause, "Unable to save capacity."));
          } finally {
            setBusy(false);
          }
        }}
      >
        <FormGrid>
          <ProgramTermFields
            reference={reference}
            program={value.program}
            term={value.term}
            programName="capacities.0.program_id"
            termName="capacities.0.academic_term_id"
            onProgram={(program) => setValue((v) => ({ ...v, program }))}
            onTerm={(term) => setValue((v) => ({ ...v, term }))}
          />
          <FormField
            label="Number of interns (slots)"
            required
            helper="For example 5 means this company can take 5 interns of this program."
          >
            <input
              required
              name="capacities.0.capacity"
              className={inputClass}
              type="number"
              min="0"
              max="100000"
              value={value.capacity}
              onChange={(event) => setValue((v) => ({ ...v, capacity: event.target.value }))}
            />
          </FormField>
        </FormGrid>
      </FormModal>
    </div>
  );
}

function HostForm({ host, onChanged }: { host: Host; onChanged: () => void }) {
  const user = useSessionUser();
  const [saved, setSaved] = useState(host);
  const [value, setValue] = useState(host);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const [phone, setPhone] = useState<PhoneStatus>({ number: null, blocking: false });
  const [confirmNumber, setConfirmNumber] = useState(false);
  const fields = [
    ["name", "Establishment name"],
    ["address", "Address"],
    ["city", "City"],
    ["contact_name", "Contact person"],
    ["contact_email", "Contact email"],
    ["contact_number", "Contact number"],
    ["latitude", "Latitude"],
    ["longitude", "Longitude"],
  ] as const;
  const manages = user.role === "admin" || user.role === "coordinator";
  /** Save the edit form. An untouched contact number is not sent, so an old one never blocks other fields. */
  const save = async () => {
    const numberChanged = (value.contact_number ?? "") !== (saved.contact_number ?? "");
    setBusy(true);
    setError(null);
    const payload = {
      ...Object.fromEntries(
        fields
          .filter(([key]) => key !== "contact_number")
          .map(([key]) => [key, value[key] === "" ? null : value[key]]),
      ),
      ...(numberChanged ? { contact_number: phone.number } : {}),
      description: value.description || null,
      ...(manages
        ? { in_campus: Boolean(value.in_campus), accepts_sex: value.accepts_sex || null }
        : {}),
    };
    try {
      const result = await mutate<{ data: Host }>(`/hosts/${host.id}`, payload, "PATCH");
      setSaved(result.data);
      setValue(result.data);
      setEditing(false);
      toast.success("Company profile saved");
    } catch (cause) {
      setError(toFormError(cause, "Unable to save profile."));
    } finally {
      setBusy(false);
    }
  };
  const archived = Boolean(saved.archived_at);
  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <CardTitle>
          Establishment details · {saved.code} {archived && <Pill tone="muted">Archived</Pill>}{" "}
          {saved.in_campus && <Pill tone="info">In-campus training</Pill>}{" "}
          {saved.accepts_sex && (
            <Pill tone="warn">{saved.accepts_sex === "male" ? "Male only" : "Female only"}</Pill>
          )}
        </CardTitle>
        <div className="flex flex-wrap gap-2">
          {!archived && (
            <Button
              variant="outline"
              onClick={() => {
                setValue(saved);
                setError(null);
                setEditing(true);
              }}
            >
              Edit profile
            </Button>
          )}
          {manages && !archived && (
            <ConfirmButton
              tone="danger"
              title={`Archive ${saved.name}?`}
              description="The establishment is hidden from lists and is no longer offered for new recommendations or placements. Its history is kept, and you can restore it later. Establishments with pending, approved or active placements cannot be archived."
              confirmLabel="Archive"
              success="Establishment archived"
              onConfirm={() => mutate(`/hosts/${saved.id}/archive`, {})}
              onDone={onChanged}
            >
              Archive
            </ConfirmButton>
          )}
          {manages && archived && (
            <ConfirmButton
              title={`Restore ${saved.name}?`}
              description="The establishment returns to the lists and can be used for new opportunities and placements."
              confirmLabel="Restore"
              success="Establishment restored"
              onConfirm={() => mutate(`/hosts/${saved.id}/restore`, {})}
              onDone={onChanged}
            >
              Restore
            </ConfirmButton>
          )}
          {manages && (
            <ConfirmButton
              tone="danger"
              variant="outline"
              title={`Delete ${saved.name}?`}
              description="Only an establishment that has never had opportunities, agreements or placements can be deleted. This cannot be undone. Anything with history must be archived instead."
              confirmLabel="Delete"
              success="Establishment deleted"
              onConfirm={() => mutate(`/hosts/${saved.id}`, undefined, "DELETE")}
              onDone={onChanged}
            >
              Delete
            </ConfirmButton>
          )}
        </div>
      </div>
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
        {fields.map(([key, label]) => (
          <div key={key} className={key === "address" ? "sm:col-span-2" : undefined}>
            <dt className="mb-0.5 text-xs text-muted-foreground">{label}</dt>
            <dd className="break-words">
              {key === "contact_number"
                ? displayPhone(saved.contact_number) || "Not provided"
                : (saved[key] ?? "Not provided")}
            </dd>
          </div>
        ))}
        <div className="sm:col-span-2 lg:col-span-3">
          <dt className="text-xs text-muted-foreground">About the establishment</dt>
          <dd className="mt-0.5 whitespace-pre-wrap">
            {saved.description || "No description provided."}
          </dd>
        </div>
      </dl>
      <FormModal
        open={editing}
        size="lg"
        onClose={() => setEditing(false)}
        title={`Edit profile: ${saved.name}`}
        description="Contact details and coordinates for this establishment."
        submitLabel="Save profile"
        busy={busy}
        error={error}
        onSubmit={async () => {
          if (Boolean(value.latitude) !== Boolean(value.longitude)) {
            setError({
              message: "Provide both coordinates, or clear both.",
              fields: { latitude: ["Provide both coordinates, or clear both."] },
            });
            return;
          }
          const numberChanged = (value.contact_number ?? "") !== (saved.contact_number ?? "");
          if (numberChanged && phone.blocking) {
            setError({
              message: "Check the contact number: the message under it says what to fix.",
              fields: {},
            });
            return;
          }
          if (numberChanged && saved.contact_number && phone.number !== saved.contact_number) {
            setConfirmNumber(true);
            return;
          }
          await save();
        }}
      >
        <FormGrid>
          {fields.map(([key, label]) => (
            <FormField key={key} label={label} required={["name", "address", "city"].includes(key)}>
              {key === "contact_number" ? (
                <PhoneInput
                  kind="any"
                  checkFor="host"
                  hostId={host.id}
                  name={key}
                  value={value.contact_number ?? ""}
                  onChange={(next) => setValue((current) => ({ ...current, contact_number: next }))}
                  onStatus={setPhone}
                />
              ) : (
                <input
                  name={key}
                  className={inputClass}
                  required={["name", "address", "city"].includes(key)}
                  type={
                    key === "contact_email"
                      ? "email"
                      : ["latitude", "longitude"].includes(key)
                        ? "number"
                        : "text"
                  }
                  step="any"
                  {...(key === "latitude" ? { min: -90, max: 90 } : {})}
                  {...(key === "longitude" ? { min: -180, max: 180 } : {})}
                  value={value[key] ?? ""}
                  onChange={(event) =>
                    setValue((current) => ({
                      ...current,
                      [key]:
                        key === "contact_name"
                          ? capitalizeName(event.target.value)
                          : event.target.value,
                    }))
                  }
                />
              )}
            </FormField>
          ))}
        </FormGrid>
        <FormField label="About the establishment">
          <textarea
            name="description"
            className={inputClass}
            rows={5}
            maxLength={10000}
            value={value.description ?? ""}
            onChange={(event) =>
              setValue((current) => ({ ...current, description: event.target.value }))
            }
          />
        </FormField>
        {manages && (
          <label className="flex items-start gap-3 rounded-lg border border-border p-3 text-sm">
            <input
              type="checkbox"
              name="in_campus"
              className="mt-1"
              checked={Boolean(value.in_campus)}
              onChange={(event) =>
                setValue((current) => ({ ...current, in_campus: event.target.checked }))
              }
            />
            <span>
              <span className="font-medium">In-campus training</span>
              <span className="block text-muted-foreground">
                Every student must train here. Students see it as required, never as a choice in
                recommendations or placements.
              </span>
            </span>
          </label>
        )}
        {manages && (
          <FormField
            label="Students accepted"
            helper="Male only or Female only: students of the other gender are never recommended or placed here. A student whose gender is not recorded is not placed here either."
          >
            <Select
              aria-label="Students accepted"
              value={value.accepts_sex ?? ""}
              onChange={(event) =>
                setValue((current) => ({ ...current, accepts_sex: event.target.value || null }))
              }
            >
              <option value="">All students</option>
              <option value="male">Male students only</option>
              <option value="female">Female students only</option>
            </Select>
          </FormField>
        )}
      </FormModal>
      <ConfirmDialog
        open={confirmNumber}
        tone="primary"
        title="Replace the company's contact number?"
        description={`Students and coordinators will use the new number. Saved now: ${displayPhone(saved.contact_number)}. New: ${phone.number ? displayPhone(phone.number) : "none (the number is removed)"}.`}
        confirmLabel={phone.number ? "Replace number" : "Remove number"}
        busy={busy}
        onCancel={() => setConfirmNumber(false)}
        onConfirm={() => {
          setConfirmNumber(false);
          void save();
        }}
      />
    </Card>
  );
}

/** The company window, one part at a time: Details, Interns, Endorsements, Program capacity. */
function HostDetailTabs({
  host,
  reference,
  role,
  onChanged,
}: {
  host: Host;
  reference: PlacementReference | null;
  role: string;
  onChanged: () => void;
}) {
  const [tab, setTab] = useState("details");
  const options: [string, string, undefined][] = [
    ["details", "Details", undefined],
    ["interns", "Interns", undefined],
    ...((role === "coordinator" || role === "admin") && !host.archived_at
      ? ([["supervisors", "Supervisors", undefined]] as [string, string, undefined][])
      : []),
    ...(role === "coordinator" && !host.archived_at
      ? ([["letters", "Endorsements", undefined]] as [string, string, undefined][])
      : []),
    ...(role === "supervisor"
      ? ([["letters", "Endorsed students", undefined]] as [string, string, undefined][])
      : []),
    ...(reference
      ? ([["capacity", "Program capacity", undefined]] as [string, string, undefined][])
      : []),
  ];
  return (
    <div className="space-y-4">
      <FilterTabs label="Company details" value={tab} onChange={setTab} options={options} />
      {tab === "details" && (
        <HostForm key={`${host.id}:${host.archived_at ?? ""}`} host={host} onChanged={onChanged} />
      )}
      {tab === "interns" && <HostInterns hostId={host.id} />}
      {tab === "supervisors" && <HostSupervisors hostId={host.id} hostName={host.name} />}
      {tab === "letters" && role === "coordinator" && <HostEndorsements hostId={host.id} />}
      {tab === "letters" && role === "supervisor" && <EndorsedStudents hostId={host.id} />}
      {tab === "capacity" && reference && (
        <Card>
          <CardTitle>Program capacity</CardTitle>
          <HostCapacity host={host} reference={reference} readOnly={Boolean(host.archived_at)} />
        </Card>
      )}
    </div>
  );
}
