import { useEffect, useMemo, useState } from "react";
import { api, mutate, upload } from "@/lib/api";
import { Button, Card } from "./ui";
import { Select } from "./Select";
import { ConfirmButton } from "./actions";
import { ImportFixTable, type ImportRow } from "./ImportFixTable";
import type { ImportModule } from "./ExcelImportWorkspace";

type Sheet = { name: string; mapping: Record<string, number>; rows: unknown[] };
type Reference = {
  programs: { id: number; code: string }[];
  terms: {
    id: number;
    name: string;
    label?: string;
    label_with_dates?: string;
    is_active?: boolean;
  }[];
};
type Checked = { row: ImportRow; errors: string[]; action: string }[];
type Result = { successful: number; updated: number; skipped: number; failed: number };

const WHAT: Record<
  Exclude<ImportModule, "student">,
  {
    noun: string;
    plural: string;
    fields: string[];
    primary: string[];
    name: (r: ImportRow) => string;
  }
> = {
  host: {
    noun: "host establishment",
    plural: "host establishments",
    fields: [
      "host_code",
      "host_name",
      "host_address",
      "city",
      "latitude",
      "longitude",
      "program",
      "host_capacity",
    ],
    primary: ["host_name", "host_address", "host_capacity"],
    name: (r) => String(r["host_name"] || r["host_code"] || ""),
  },
  agreement: {
    noun: "agreement",
    plural: "agreements",
    fields: [
      "host_code",
      "host_name",
      "host_address",
      "city",
      "program",
      "reference_number",
      "effective_on",
      "expires_on",
      "notes",
      "source_status",
    ],
    primary: ["reference_number", "effective_on", "expires_on"],
    name: (r) => [r["reference_number"], r["host_name"]].filter(Boolean).join(" · "),
  },
  opportunity: {
    noun: "opportunity",
    plural: "opportunities",
    fields: [
      "host_code",
      "host_name",
      "host_address",
      "city",
      "program",
      "opportunity_title",
      "tasks",
      "capacity",
      "host_capacity",
      "starts_on",
      "ends_on",
      "source_status",
    ],
    primary: ["opportunity_title", "tasks", "capacity"],
    name: (r) => [r["opportunity_title"], r["host_name"]].filter(Boolean).join(" · "),
  },
};

/**
 * One-step import (host establishments, agreements, opportunities): choose the program (and term), then the
 * file. Columns are matched and the rows checked automatically; a file without problems is saved at once.
 * Otherwise the rows that need fixing are listed, and the others can be saved with one click.
 */
export function QuickImport({ module }: { module: Exclude<ImportModule, "student"> }) {
  const what = WHAT[module];
  const needsTerm = module !== "agreement";
  const [reference, setReference] = useState<Reference | null>(null);
  const [program, setProgram] = useState("");
  const [term, setTerm] = useState("");
  const [fileName, setFileName] = useState("");
  const [batchId, setBatchId] = useState("");
  const [checked, setChecked] = useState<Checked | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    api<Reference>("/coordinator-imports/reference")
      .then((value) => {
        setReference(value);
        if (value.programs.length === 1) setProgram(String(value.programs[0]!.id));
        const open = value.terms.filter((t) => t.is_active);
        if (open.length === 1) setTerm(String(open[0]!.id));
      })
      .catch((cause: Error) => setError(cause.message));
  }, []);
  const terms = useMemo(() => (reference?.terms ?? []).filter((t) => t.is_active), [reference]);
  const ready = (checked ?? []).filter(
    (r) => r.errors.length === 0 && !["duplicate", "skipped"].includes(r.action),
  );
  const problems = (checked ?? []).filter((r) => r.errors.length > 0);
  const already = (checked ?? []).filter((r) => r.errors.length === 0 && r.action === "duplicate");
  const scope = {
    program_id: Number(program),
    ...(needsTerm ? { academic_term_id: Number(term) } : {}),
  };

  async function save(id: string, rows: Checked) {
    const preview = await mutate<{ revision: string }>(`/coordinator-imports/${id}/preview`, {
      ...scope,
      rows: rows.map(({ row, errors }) => (errors.length ? { ...row, skip: true } : row)),
    });
    const saved = await mutate<Result>(`/coordinator-imports/${id}/confirm`, {
      revision: preview.revision,
    });
    setResult(saved);
    window.dispatchEvent(new Event("internmatch:records-imported"));
    try {
      localStorage.setItem("internmatch:records-imported", String(Date.now()));
    } catch {
      // Other tabs refresh on their next load.
    }
  }

  async function analyse(file: File) {
    setFileName(file.name);
    setChecked(null);
    setResult(null);
    setError("");
    setBusy("Checking the file…");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("module", module);
      const uploaded = await upload<{ id: string; sheets: Sheet[] }>("/coordinator-imports", form);
      const score = (s: Sheet) => what.primary.filter((f) => s.mapping[f] !== undefined).length;
      const index = uploaded.sheets.reduce(
        (best, s, i, all) => (score(s) > score(all[best]!) ? i : best),
        0,
      );
      const mapping = Object.fromEntries(
        Object.entries(uploaded.sheets[index]?.mapping ?? {}).filter(([field]) =>
          what.fields.includes(field),
        ),
      );
      if (score(uploaded.sheets[index]!) === 0)
        throw new Error(
          `This file has none of the expected columns. Fill in the Excel template and upload it again.`,
        );
      const mapped = await mutate<{ rows: ImportRow[] }>(
        `/coordinator-imports/${uploaded.id}/map`,
        { sheet: index, mapping },
      );
      if (mapped.rows.length === 0) throw new Error(`No ${what.plural} were found in this file.`);
      const rows = mapped.rows.map(
        (row) =>
          Object.fromEntries(
            Object.entries(row).filter(
              ([key]) =>
                what.fields.includes(key) || ["source", "kind", "reference_warning"].includes(key),
            ),
          ) as ImportRow,
      );
      const preview = await mutate<{ rows: Checked }>(
        `/coordinator-imports/${uploaded.id}/preview`,
        { ...scope, rows },
      );
      setBatchId(uploaded.id);
      setChecked(preview.rows);
      if (
        preview.rows.every((r) => r.errors.length === 0) &&
        preview.rows.some((r) => !["duplicate", "skipped"].includes(r.action))
      ) {
        setBusy(`Saving the ${what.plural}…`);
        await save(uploaded.id, preview.rows);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The import failed. Please try again.");
    } finally {
      setBusy("");
    }
  }

  if (result) {
    return (
      <Card>
        <h2 className="text-lg font-semibold">Import finished</h2>
        <p role="status" className="mt-2 text-sm">
          {result.successful} added, {result.updated} updated, {result.skipped} already there
          {result.failed ? `, ${result.failed} not saved` : ""}.
        </p>
        {module !== "host" && (
          <p className="mt-1 text-sm text-muted-foreground">
            {module === "opportunity"
              ? "New opportunities are drafts: check them, then publish."
              : "New agreements wait for the signed PDF: open each one and upload it."}
          </p>
        )}
        <Button
          className="mt-4"
          variant="outline"
          onClick={() => {
            setResult(null);
            setChecked(null);
            setFileName("");
          }}
        >
          Import another file
        </Button>
      </Card>
    );
  }

  return (
    <Card>
      <h2 className="text-lg font-semibold">Import {what.plural}</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Fill in the{" "}
        <a
          href={`/api/v1/coordinator-imports/template/${module}`}
          className="font-semibold text-brand underline"
        >
          Excel template
        </a>
        , choose the program{needsTerm ? " and the term" : ""}, then the file. A file without
        problems is saved at once.
      </p>
      {error && (
        <p role="alert" className="mt-3 rounded border border-brand/30 bg-brand-soft p-3 text-sm">
          {error}
        </p>
      )}
      <div className="mt-4 flex flex-wrap items-end gap-3">
        {reference && reference.programs.length > 1 && (
          <label className="text-sm">
            Program
            <Select
              className="mt-1 block rounded-lg border border-input bg-background p-2"
              value={program}
              disabled={!!busy}
              onChange={(e) => setProgram(e.target.value)}
            >
              <option value="">Choose a program</option>
              {reference.programs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code}
                </option>
              ))}
            </Select>
          </label>
        )}
        {needsTerm && (
          <label className="text-sm">
            Term
            <Select
              aria-label="Import term"
              className="mt-1 block min-w-72 rounded-lg border border-input bg-background p-2"
              value={term}
              disabled={!!busy}
              onChange={(e) => setTerm(e.target.value)}
            >
              <option value="">Choose a term</option>
              {terms.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label_with_dates ?? t.name}
                </option>
              ))}
            </Select>
          </label>
        )}
        <label className="text-sm">
          Excel file
          <input
            type="file"
            accept=".xlsx,.xls"
            disabled={!!busy || !program || (needsTerm && !term)}
            className="mt-1 block w-full max-w-sm cursor-pointer rounded-md border border-dashed border-border bg-background p-2 text-sm file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-brand-solid file:px-4 file:py-2 file:text-sm file:font-semibold file:text-brand-solid-foreground"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void analyse(file);
            }}
          />
        </label>
      </div>
      {busy && (
        <p role="status" className="mt-4 text-sm">
          {busy}
        </p>
      )}
      {checked && !busy && (
        <div className="mt-5 space-y-4">
          <p role="status" className="text-sm">
            <span className="font-semibold">{fileName}</span>: {ready.length} ready to import
            {problems.length ? `, ${problems.length} need fixing` : ""}
            {already.length ? `, ${already.length} already in the system (no change)` : ""}.
          </p>
          {problems.length > 0 && (
            <ImportFixTable problems={problems} columns={[{ label: "Record", value: what.name }]} />
          )}
          <div className="flex flex-wrap items-center gap-3">
            <ConfirmButton
              variant="primary"
              disabled={ready.length === 0}
              title={`Import ${ready.length} ${ready.length === 1 ? what.noun : what.plural}?`}
              description={
                problems.length
                  ? `The ${problems.length} ${problems.length === 1 ? "row" : "rows"} that need fixing will be left out; fix them in Excel and upload the file again.`
                  : "They will be saved now."
              }
              confirmLabel="Import"
              success={`${what.plural[0]!.toUpperCase()}${what.plural.slice(1)} imported`}
              onConfirm={() => save(batchId, checked)}
            >
              Import {ready.length} {ready.length === 1 ? what.noun : what.plural}
            </ConfirmButton>
          </div>
        </div>
      )}
    </Card>
  );
}
