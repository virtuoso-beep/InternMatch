import { useSimpleLook } from "./look";
import { isPhone, pageRows } from "@/lib/smallScreen";
import { Paged } from "./Paged";
import { termName, termWithDates } from "@/lib/term";
import { Select } from "./Select";
import { inputClass, selectClass } from "./formUtils";
import { Check, Upload } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import { Fold } from "./ds";
import { api, mutate, upload } from "@/lib/api";
import { PagerRow, Button, Card, formatStatus } from "./ui";
import { useSessionUser } from "./SessionGuard";

import { activationLabel } from "@/lib/activation";
import { ConfirmButton } from "./actions";

type Row = Partial<
  Record<
    | "enrolled_on"
    | "year_level"
    | "host_id"
    | "source"
    | "student_id"
    | "name"
    | "host_name"
    | "skip"
    | "keep_existing"
    | "fill_missing"
    | "kind"
    | "opportunity_id",
    string | number | boolean | null
  >
> &
  Record<string, string | number | boolean | null>;
type Sheet = {
  name: string;
  headers: string[];
  mapping: Record<string, number>;
  rows: { source_row: number; cells: string[] }[];
};
type Reference = {
  programs: { id: number; code: string; required_ojt_hours: number | null }[];
  terms: { id: number; code: string; name: string }[];
  hosts: { id: number; name: string; address: string; city: string }[];
  opportunities: {
    id: number;
    title: string;
    host_establishment_id: number;
    academic_term_id: number;
    status: string;
    programs: { id: number }[];
  }[];
  fields: string[];
};
type Preview = {
  counts?: Record<string, number>;
  revision: string;
  rows: {
    row: Row;
    errors: string[];
    warnings: string[];
    action: string;
    matched: Record<string, number>;
  }[];
};
type Result = {
  new_accounts?: number;
  existing_accounts?: number;
  enrollments_created?: number;
  enrollments_updated?: number;
  successful: number;
  updated: number;
  skipped: number;
  failed: number;
  activation_links_sent?: number;
  activation_email_failed?: number;
  rows: {
    source: string;
    student_id: string | null;
    status: string;
    message: string;
    activation?: string;
  }[];
};
const labels: Record<string, string> = {
  first_name: "First Name",
  middle_name: "Middle Name (optional)",
  last_name: "Last Name",
  academic_term: "Academic Term",
  student_id: "Student ID (6 digits)",
  name: "Student full name",
  email: "Student email",
  program: "Program in file",
  year_level: "Year level",
  student_address: "Student address",
  host_code: "Source HTE ID",
  host_name: "HTE name",
  host_address: "HTE address",
  city: "HTE city / location",
  latitude: "HTE latitude",
  longitude: "HTE longitude",
  enrolled_on: "Enrollment date",
  starts_on: "Placement start date",
  ends_on: "Placement end date",
  opportunity_id: "Existing opportunity",
  source_opportunity: "Source opportunity ID",
  placement_status: "Placement status",
  opportunity_title: "New opportunity title",
  tasks: "New opportunity duties",
  capacity: "New opportunity capacity",
  host_capacity: "Confirmed HTE capacity",
  reference_number: "Agreement reference number",
  effective_on: "Agreement effective date",
  expires_on: "Agreement expiry date",
  notes: "Notes",
  source_status: "Status reported in workbook",
};
export type ImportModule = "student" | "host" | "opportunity" | "agreement";
const hostFields = [
  "host_code",
  "host_name",
  "host_address",
  "city",
  "latitude",
  "longitude",
  "program",
];
const moduleFields: Record<ImportModule, string[]> = {
  student: [
    "student_id",
    "first_name",
    "middle_name",
    "last_name",
    "program",
    "academic_term",
    "year_level",
    "name",
    "email",
    "enrolled_on",
    "student_address",
  ],
  host: [...hostFields, "host_capacity"],
  opportunity: [
    ...hostFields,
    "opportunity_title",
    "tasks",
    "capacity",
    "host_capacity",
    "starts_on",
    "ends_on",
    "source_status",
  ],
  agreement: [
    ...hostFields,
    "reference_number",
    "effective_on",
    "expires_on",
    "notes",
    "source_status",
  ],
};

export function ExcelImportWorkspace({ module }: { module: ImportModule }) {
  const user = useSessionUser();
  const allowedFields = moduleFields[module];
  const editable = allowedFields.filter(
    (key) => !["opportunity_id", "source_opportunity", "host_code"].includes(key),
  );
  const [reference, setReference] = useState<Reference | null>(null);
  const [batch, setBatch] = useState<{ id: string; sheets: Sheet[] } | null>(null);
  const [sheet, setSheet] = useState(0);
  const [mapping, setMapping] = useState<Record<string, number | null>>({});
  const [program, setProgram] = useState("");
  const [term, setTerm] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [defaultDate, setDefaultDate] = useState("");
  const [defaultYear, setDefaultYear] = useState("");
  const [page, setPage] = useState(0);
  useEffect(() => {
    api<Reference>("/coordinator-imports/reference")
      .then((value) => {
        setReference(value);
        if (value.programs.length === 1) setProgram(String(value.programs[0]!.id));
      })
      .catch((e) => setError(e.message));
  }, []);
  const invalidate = () => {
    setPreview(null);
    setConfirmed(false);
  };
  const change = (index: number, key: string, value: Row[string]) => {
    setRows((old) => old.map((r, i) => (i === index ? { ...r, [key]: value } : r)));
    invalidate();
  };
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed. Please retry.");
    } finally {
      setBusy(false);
    }
  }
  const send = (chosen: File) =>
    run(async () => {
      const form = new FormData();
      form.append("file", chosen);
      form.append("module", module);
      const response = await upload<{ id: string; sheets: Sheet[] }>("/coordinator-imports", form);
      const primaryFields =
        module === "student"
          ? [
              "student_id",
              "first_name",
              "last_name",
              "name",
              "academic_term",
              "year_level",
              "program",
            ]
          : module === "host"
            ? ["host_name", "host_address", "host_capacity"]
            : module === "opportunity"
              ? ["opportunity_title", "tasks", "capacity"]
              : ["reference_number", "effective_on", "expires_on"];
      const selected = response.sheets.reduce(
        (best, candidate, index, sheets) =>
          primaryFields.filter((field) => candidate.mapping[field] !== undefined).length >
          primaryFields.filter((field) => sheets[best]?.mapping[field] !== undefined).length
            ? index
            : best,
        0,
      );
      setBatch(response);
      setSheet(selected);
      setMapping(response.sheets[selected]?.mapping ?? {});
      setRows([]);
      setResult(null);
      invalidate();
      setPage(0);
    });
  const simple = useSimpleLook();
  const failures = preview?.rows.filter((row) => row.errors.length > 0).length ?? 0;
  return (
    <>
      {!simple && (
        <>
          <h2 className="text-xl font-semibold">
            Import{" "}
            {module === "host"
              ? "HTEs"
              : module === "opportunity"
                ? "opportunities"
                : module === "agreement"
                  ? "agreements"
                  : "students"}{" "}
            from Excel
          </h2>
          <p className="mb-4 mt-1 text-sm text-muted-foreground">
            Upload, map columns, resolve conflicts, then confirm within this workflow.
          </p>
        </>
      )}
      {error && (
        <p role="alert" className="mb-4 rounded border border-brand/30 bg-brand-soft p-3">
          {error}
        </p>
      )}
      <fieldset disabled={busy} className="space-y-5">
        {simple ? (
          <ChooseFile
            module={module}
            step={result ? 5 : preview ? 4 : rows.length ? 3 : batch ? 2 : 1}
            name={batch ? file?.name : undefined}
            busy={busy}
            choose={(chosen) => {
              setFile(chosen);
              void send(chosen);
            }}
          />
        ) : (
          <Card>
            <h2 className="font-semibold">1. Upload workbook</h2>
            <p className="my-2 text-sm">
              Excel .xlsx or .xls, up to 10 MB. Up to 1,000 records per import. Files stay private
              to the uploading coordinator.
            </p>
            {module === "student" && (
              <p className="my-3 rounded border bg-muted/30 p-3 text-sm">
                Recommended columns: Student ID · First Name · Middle Name (optional) · Last Name ·
                Program · Academic Term · Year Level. Format Student ID as Text in Excel (for
                example, 001234). Email is optional. Full-name columns from older files remain
                supported.{" "}
                <a
                  href="/api/v1/coordinator-imports/student-template"
                  className="font-semibold underline"
                >
                  Download Excel template
                </a>
              </p>
            )}
            <label className="block text-sm">
              Excel file
              <input
                type="file"
                accept=".xlsx,.xls"
                className="my-3 block w-full max-w-md cursor-pointer rounded-md border border-dashed border-border bg-background p-2 text-sm file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-brand-solid file:px-4 file:py-2 file:text-sm file:font-semibold file:text-brand-solid-foreground hover:border-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </label>
            <Button disabled={!file || busy} onClick={() => send(file!)}>
              {busy ? "Working…" : "Upload Excel"}
            </Button>
          </Card>
        )}
        {batch && !result && reference && (
          <>
            {/* The coordinator sees one step at a time. */}
            {(!simple || !rows.length) && (
              <Card>
                <h2 className="font-semibold">
                  {simple ? "Match columns" : "2. Select sheet and map columns"}
                </h2>
                <p className="my-2 text-sm">
                  {simple
                    ? "We matched these for you. Check that they are right."
                    : "Mappings are detected automatically. Check them before continuing. Unique Student ID and HTE ID reference sheets are joined automatically; ambiguous references require review."}
                </p>
                <label>
                  Worksheet
                  <Select
                    className={`ml-3 ${selectClass}`}
                    value={sheet}
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      setSheet(next);
                      setMapping(batch.sheets[next]?.mapping ?? {});
                      setRows([]);
                      invalidate();
                    }}
                  >
                    {batch.sheets.map((s, i) => (
                      <option key={i} value={i}>
                        {s.name} ({s.rows.length} rows)
                      </option>
                    ))}
                  </Select>
                </label>
                <div className="my-4 grid gap-3 md:grid-cols-3">
                  {reference.fields
                    .filter((field) => allowedFields.includes(field))
                    .map((field) => (
                      <label
                        key={field}
                        className={
                          simple ? "grid grid-cols-2 items-center gap-2 text-sm" : "text-sm"
                        }
                      >
                        {labels[field] ?? field}
                        <Select
                          className={`mt-1 ${selectClass} block`}
                          value={mapping[field] ?? ""}
                          onChange={(e) => {
                            setMapping((old) => ({
                              ...old,
                              [field]: e.target.value === "" ? null : Number(e.target.value),
                            }));
                            setRows([]);
                            invalidate();
                          }}
                        >
                          <option value="">Not in this sheet</option>
                          {batch.sheets[sheet]?.headers.map((header, index) => (
                            <option key={index} value={index}>
                              {index + 1}: {header || "Unnamed column"}
                            </option>
                          ))}
                        </Select>
                      </label>
                    ))}
                </div>
                <Button
                  onClick={() =>
                    run(async () => {
                      const response = await mutate<{ rows: Row[] }>(
                        `/coordinator-imports/${batch.id}/map`,
                        {
                          sheet,
                          mapping: Object.fromEntries(
                            Object.entries(mapping).filter(([field]) =>
                              allowedFields.includes(field),
                            ),
                          ),
                        },
                      );
                      setRows(
                        response.rows.map(
                          (row) =>
                            Object.fromEntries(
                              Object.entries(row).filter(
                                ([key]) =>
                                  allowedFields.includes(key) ||
                                  ["source", "kind", "reference_warning"].includes(key),
                              ),
                            ) as Row,
                        ),
                      );
                      setPage(0);
                      invalidate();
                    })
                  }
                >
                  Build editable preview
                </Button>
              </Card>
            )}
            {rows.length > 0 && (
              <Card>
                <h2 className="font-semibold">
                  {simple ? "Fix conflicts" : "3. Resolve and validate records"}
                </h2>
                {simple && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-3"
                    onClick={() => {
                      setRows([]);
                      invalidate();
                    }}
                  >
                    Back to columns
                  </Button>
                )}
                <div className="my-4 grid gap-3 md:grid-cols-2">
                  {reference.programs.length === 1 ? (
                    <p className="text-sm">
                      Program
                      <span className="mt-1 block rounded-lg border border-border bg-muted/40 px-3 py-2 font-medium">
                        {reference.programs[0]!.code} —{" "}
                        {reference.programs[0]!.required_ojt_hours ?? "Unconfirmed"} hours
                      </span>
                    </p>
                  ) : (
                    <label className="grid gap-1.5">
                      Assigned program
                      <Select
                        className={`mt-1 ${selectClass} block`}
                        value={program}
                        onChange={(e) => {
                          setProgram(e.target.value);
                          invalidate();
                        }}
                      >
                        <option value="">Select program</option>
                        {reference.programs.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.code} — {p.required_ojt_hours ?? "Unconfirmed"} hours
                          </option>
                        ))}
                      </Select>
                    </label>
                  )}
                  {module !== "agreement" && (
                    <label className="grid gap-1.5">
                      Academic term
                      <Select
                        className={`mt-1 ${selectClass} block`}
                        aria-label="Import academic term"
                        value={term}
                        onChange={(e) => {
                          setTerm(e.target.value);
                          invalidate();
                        }}
                      >
                        <option value="">Select term</option>
                        {reference.terms.map((t) => (
                          <option key={t.id} value={t.id}>
                            {termWithDates(t)}
                          </option>
                        ))}
                      </Select>
                    </label>
                  )}
                </div>
                <p className="text-sm">
                  {module === "student"
                    ? "Import one program and academic term at a time; values in the workbook must match your selections. Email is required for new students: each receives a one-time activation link (valid 72 hours) to set their own password and acknowledge the privacy notice. Nobody else sees their password. Existing passwords and history are preserved. Hosts and placements are not imported. Enrollment date defaults to today if omitted."
                    : module === "agreement"
                      ? "Use the real agreement reference and dates. New agreements are drafts until the executed document is attached and verified."
                      : module === "opportunity"
                        ? "Select the actual term and confirmed host capacity. New opportunities are drafts for review before posting."
                        : "Addresses are retained as supplied. Coordinates are optional; hosts without coordinates appear in the map list without a pin."}
                </p>
                {module === "student" && (
                  <details className="my-4 rounded border p-3">
                    <summary>Apply confirmed enrollment details to blank cells</summary>
                    <div className="mt-3 flex flex-wrap items-end gap-3">
                      <label>
                        Enrollment date
                        <input
                          aria-label="Default enrollment date"
                          type="date"
                          value={defaultDate}
                          onChange={(e) => setDefaultDate(e.target.value)}
                          className={`${inputClass} block max-w-48`}
                        />
                      </label>
                      <label>
                        Year level
                        <input
                          aria-label="Default year level"
                          type="number"
                          min="1"
                          max="10"
                          value={defaultYear}
                          onChange={(e) => setDefaultYear(e.target.value)}
                          className={`${inputClass} block max-w-48`}
                        />
                      </label>
                      <Button
                        variant="outline"
                        onClick={() => {
                          setRows((old) =>
                            old.map((r) => ({
                              ...r,
                              enrolled_on: r.enrolled_on || defaultDate,
                              year_level: r.year_level || defaultYear,
                            })),
                          );
                          invalidate();
                        }}
                      >
                        Fill blank enrollment fields
                      </Button>
                    </div>
                  </details>
                )}
                <p className="my-3 text-sm" role="status">
                  {rows.length} records.{" "}
                  {preview
                    ? `${failures} rows need correction or skipping.`
                    : "Validate after editing to see errors and duplicate warnings."}
                </p>
                <div className="space-y-3">
                  {pageRows(rows, page + 1, 20).map((row, offset) => {
                    const index = (isPhone() ? 0 : page * 20) + offset;
                    const report = preview?.rows[index];
                    return (
                      <details
                        key={index}
                        className="rounded border p-3"
                        open={!!report?.errors.length}
                      >
                        <summary className="cursor-pointer font-medium">
                          {String(row.source)} —{" "}
                          {module === "student"
                            ? `${String(row.student_id || "No Student ID")} — `
                            : ""}
                          {String(
                            row.name ||
                              [row["first_name"], row["middle_name"], row["last_name"]]
                                .filter(Boolean)
                                .join(" ") ||
                              row.host_name ||
                              "Needs review",
                          )}{" "}
                          {row.skip
                            ? "(Skipped)"
                            : report
                              ? `(${report.errors.length ? "Needs review" : report.action.replaceAll("_", " ")})`
                              : ""}
                        </summary>
                        <div className="my-3 flex flex-wrap gap-4 text-sm">
                          <label>
                            <input
                              type="checkbox"
                              checked={row.skip === true}
                              onChange={(e) => change(index, "skip", e.target.checked)}
                            />{" "}
                            Skip this row
                          </label>
                          {module !== "student" && (
                            <>
                              <label>
                                <input
                                  type="checkbox"
                                  checked={row.keep_existing === true}
                                  onChange={(e) => change(index, "keep_existing", e.target.checked)}
                                />{" "}
                                Keep existing identity/details when different
                              </label>
                              <label>
                                <input
                                  type="checkbox"
                                  checked={row.fill_missing === true}
                                  onChange={(e) => change(index, "fill_missing", e.target.checked)}
                                />{" "}
                                Fill missing address/coordinates only
                              </label>
                            </>
                          )}
                        </div>
                        {report?.errors.map((message, i) => (
                          <p key={`e${i}`} className="text-sm text-brand">
                            {message}
                          </p>
                        ))}
                        {report?.warnings.map((message, i) => (
                          <p key={`w${i}`} className="text-sm text-warn">
                            {message}
                          </p>
                        ))}
                        <div className="mt-3 grid gap-3 md:grid-cols-3">
                          {editable.map((field) => (
                            <label key={field} className="text-sm">
                              {labels[field]}
                              <input
                                className={`mt-1 w-full ${inputClass} block`}
                                aria-label={`${labels[field]} row ${index + 1}`}
                                type={field.endsWith("_on") ? "date" : "text"}
                                value={String(row[field] ?? "")}
                                onChange={(e) => change(index, field, e.target.value)}
                              />
                            </label>
                          ))}
                          {module !== "student" && (
                            <label className="text-sm">
                              Match existing HTE
                              <Select
                                className={`mt-1 ${selectClass} block`}
                                value={String(row.host_id ?? "")}
                                onChange={(e) => change(index, "host_id", e.target.value)}
                              >
                                <option value="">Auto-detect by name</option>
                                {reference.hosts.map((h) => (
                                  <option key={h.id} value={h.id}>
                                    {h.name} — {h.city}
                                  </option>
                                ))}
                              </Select>
                            </label>
                          )}
                        </div>
                      </details>
                    );
                  })}
                </div>
                <PagerRow
                  label="Row pages"
                  text={`Showing ${page * 20 + 1}–${Math.min(rows.length, page * 20 + 20)} of ${rows.length} rows`}
                  page={page + 1}
                  lastPage={Math.max(1, Math.ceil(rows.length / 20))}
                  onPage={(next) => setPage(next - 1)}
                  className="my-4"
                />
                <Button
                  disabled={!program || (!term && module !== "agreement") || rows.length > 1000}
                  onClick={() =>
                    run(async () => {
                      const response = await mutate<Preview>(
                        `/coordinator-imports/${batch.id}/preview`,
                        {
                          program_id: Number(program),
                          academic_term_id: term ? Number(term) : null,
                          rows,
                        },
                      );
                      setPreview(response);
                      setConfirmed(false);
                    })
                  }
                >
                  Validate and detect duplicates
                </Button>
                {preview && (
                  <div className="mt-5 border-t pt-4">
                    <h2 className="font-semibold">{simple ? "Confirm" : "4. Confirm import"}</h2>
                    <p className="my-2 text-sm">
                      {rows.filter((r) => !r.skip).length} selected rows;{" "}
                      {rows.filter((r) => r.skip).length} skipped. Resolve every error or mark that
                      row skipped. Saving rechecks permissions and database conflicts.
                    </p>
                    <label className="my-3 block">
                      <input
                        type="checkbox"
                        checked={confirmed}
                        onChange={(e) => setConfirmed(e.target.checked)}
                      />{" "}
                      I reviewed the records, program, term, and warnings.
                    </label>
                    <ConfirmButton
                      variant="primary"
                      disabled={!confirmed || failures > 0 || rows.every((r) => r.skip)}
                      title={`Import ${rows.filter((r) => !r.skip).length} records?`}
                      description={`${rows.filter((r) => !r.skip).length} rows will be saved and ${rows.filter((r) => r.skip).length} skipped${
                        preview.counts
                          ? ` (${Object.entries(preview.counts)
                              .map(([key, count]) => `${count} ${key.replaceAll("_", " ")}`)
                              .join(", ")})`
                          : ""
                      }. Permissions and database conflicts are checked again while saving. Imported records are not removed automatically.`}
                      confirmLabel="Confirm import"
                      success="Import completed"
                      onConfirm={async () => {
                        const response = await mutate<Result>(
                          `/coordinator-imports/${batch.id}/confirm`,
                          { revision: preview.revision },
                        );
                        setResult(response);
                        window.dispatchEvent(new Event("internmatch:records-imported"));
                        try {
                          localStorage.setItem("internmatch:records-imported", String(Date.now()));
                        } catch {
                          // Other tabs refresh on their next load when storage is blocked.
                        }
                      }}
                    >
                      Confirm import
                    </ConfirmButton>
                  </div>
                )}
              </Card>
            )}
          </>
        )}
        {preview?.counts && (
          <Card>
            <h2 className="font-semibold">Preview summary</h2>
            <dl className="grid gap-3 sm:grid-cols-3">
              {Object.entries(preview.counts).map(([key, count]) => (
                <div key={key}>
                  <dt>{key.replaceAll("_", " ")}</dt>
                  <dd className="text-xl font-semibold">{count}</dd>
                </div>
              ))}
            </dl>
          </Card>
        )}
        {result && (
          <Card>
            <h2 className="font-semibold">Import results</h2>
            <p role="status" className="my-3">
              Successful: {result.successful} · Updated: {result.updated} · Skipped:{" "}
              {result.skipped} · Failed: {result.failed}
            </p>
            {module === "student" && (
              <p className="mb-3 text-sm">
                New accounts: {result.new_accounts ?? 0} · Existing accounts recognized:{" "}
                {result.existing_accounts ?? 0} · Enrollments created:{" "}
                {result.enrollments_created ?? 0} · Enrollments updated:{" "}
                {result.enrollments_updated ?? 0}
                {!!result.new_accounts && (
                  <>
                    {" "}
                    · Activation links sent: {result.activation_links_sent ?? 0}
                    {!!result.activation_email_failed &&
                      ` · Email failed: ${result.activation_email_failed} (re-send from the student's account)`}
                  </>
                )}
              </p>
            )}
            <p className="text-sm">
              Counts refer to source rows. Records below have been saved to this module. Existing
              passwords are preserved. New student accounts stay pending until the student opens
              their emailed activation link. Student imports create no placements. New opportunities
              and agreements from their separate imports remain drafts.
            </p>
            <div className="my-4 flex flex-wrap gap-4">
              {(
                [
                  ["students", "Student Profiles"],
                  ["hosts", "Host Establishments"],
                  ["progress", "Internship Progress"],
                  ["map", "Accessibility Map"],
                ] as const
              )
                .filter(
                  ([section]) => user.role !== "admin" || ["students", "hosts"].includes(section),
                )
                .map(([section, label]) => (
                  <a
                    key={section}
                    className="underline"
                    href={`/${user.role === "admin" ? "admin" : "coordinator"}/${section}`}
                  >
                    {label}
                  </a>
                ))}
            </div>
            <Paged items={result.rows} noun="rows">
              {(shown) => (
                <div className="overflow-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr>
                        <th>Source</th>
                        <th>Student ID</th>
                        <th>Result</th>
                        <th>Activation</th>
                        <th>Details</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((r, i) => (
                        <tr key={i} className="border-t">
                          <td className="p-2">{r.source}</td>
                          <td>{r.student_id || "—"}</td>
                          <td>{formatStatus(r.status)}</td>
                          <td>{r.activation ? activationLabel(r.activation) : "—"}</td>
                          <td>{r.message}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Paged>
          </Card>
        )}
      </fieldset>
    </>
  );
}

const STEPS = ["Choose file", "Match columns", "Fix conflicts", "Confirm"];
const RECORDS: Record<ImportModule, string> = {
  student: "students",
  host: "companies",
  opportunity: "openings",
  agreement: "agreements",
};

/** The coordinator's first step: where they are, and one button that picks the file and reads it. */
function ChooseFile({
  module,
  step,
  name,
  busy,
  choose,
}: {
  module: ImportModule;
  step: number;
  name: string | undefined;
  busy: boolean;
  choose: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Card className="!p-0">
        <ol className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b px-6 py-4">
          {STEPS.map((label, i) => {
            const at = i + 1 === step;
            const done = i + 1 < step;
            return (
              <Fragment key={label}>
                {i > 0 && (
                  <li aria-hidden="true" className="h-px min-w-4 flex-1 bg-border max-md:hidden" />
                )}
                <li
                  aria-current={at ? "step" : undefined}
                  className={`flex items-center gap-2.5 text-[0.9375rem] font-medium ${at ? "text-brand" : "text-muted-foreground"}`}
                >
                  <span
                    className={`grid size-7 place-items-center rounded-full text-xs font-semibold ${at || done ? "bg-brand-solid text-brand-solid-foreground" : "bg-muted"}`}
                  >
                    {done ? <Check size={15} aria-label="Done" /> : i + 1}
                  </span>
                  {label}
                </li>
              </Fragment>
            );
          })}
        </ol>
        <input
          ref={input}
          type="file"
          accept=".xlsx,.xls"
          aria-label="Excel file"
          className="sr-only"
          tabIndex={-1}
          onChange={(e) => {
            const file = e.target.files?.[0];
            // The same file can be chosen again after it was corrected.
            e.target.value = "";
            if (file) choose(file);
          }}
        />
        {name ? (
          <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
            <p className="min-w-0 truncate font-medium">{name}</p>
            <Button variant="outline" size="sm" onClick={() => input.current?.click()}>
              {busy ? "Working…" : "Choose another file"}
            </Button>
          </div>
        ) : (
          <div className="grid justify-items-center px-6 py-10 text-center">
            <span className="mb-4 grid size-12 place-items-center rounded-xl bg-muted text-muted-foreground">
              <Upload size={22} strokeWidth={1.8} aria-hidden="true" />
            </span>
            <h2 className="text-lg font-semibold">Choose your Excel file</h2>
            <p className="mt-1 text-[0.9375rem] text-muted-foreground">
              Up to 1,000 {RECORDS[module]} and 10 MB
            </p>
            <Button className="mt-5" onClick={() => input.current?.click()}>
              {busy ? "Reading the file…" : "Choose file"}
            </Button>
            {module === "student" && (
              <a
                href="/api/v1/coordinator-imports/student-template"
                className="mt-4 inline-flex min-h-9 items-center font-semibold text-brand hover:underline"
              >
                Download the Excel template
              </a>
            )}
          </div>
        )}
      </Card>
      {!name && module === "student" && (
        <Fold title="Which columns do I need?">
          <ul className="list-disc space-y-1 pl-5 text-[0.9375rem]">
            <li>Student ID (6 digits, formatted as Text in Excel, for example 001234)</li>
            <li>First Name and Last Name. Middle Name is optional.</li>
            <li>Program, Academic Term and Year Level</li>
            <li>Email is optional.</li>
          </ul>
          <p className="mt-3 text-sm text-muted-foreground">
            Older files with one full-name column still work. Only you can see the file you upload.
          </p>
        </Fold>
      )}
    </>
  );
}
