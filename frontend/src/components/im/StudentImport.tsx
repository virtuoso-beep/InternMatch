import { Paged } from "./Paged";
import { Select } from "./Select";
import { useEffect, useMemo, useState } from "react";
import { api, mutate, upload } from "@/lib/api";
import { activationLabel } from "@/lib/activation";
import { Button, Card, Modal, Pill, formatStatus } from "./ui";
import { toast } from "sonner";
import { ImportFixTable } from "./ImportFixTable";

/**
 * Student import in one step: pick the term and the file. Uploading, column matching and checking run
 * automatically; the coordinator sees how many students are ready and which rows need fixing, reviews the
 * list of students in a confirmation window, and only then imports them. Rows that need fixing are left out (fix them in Excel and upload
 * again). Uses the same backend steps as the other imports: upload, map, preview, confirm.
 */

type Cell = string | number | boolean | null;
type Row = Record<string, Cell>;
type Sheet = { name: string; mapping: Record<string, number>; rows: unknown[] };
type Reference = {
  programs: { id: number; code: string; name: string }[];
  terms: {
    id: number;
    code: string;
    name: string;
    label?: string;
    label_with_dates?: string;
    starts_on: string | null;
    is_active?: boolean;
  }[];
  program_terms?: { program_id: number; academic_term_id: number }[];
};
type Checked = { row: Row; errors: string[]; warnings: string[]; action: string }[];
type Preview = { revision: string; rows: Checked };
type Result = {
  new_accounts?: number;
  existing_accounts?: number;
  enrollments_created?: number;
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

const STUDENT_FIELDS = [
  "student_id",
  "first_name",
  "last_name",
  "name",
  "email",
  "year_level",
  "program",
  "academic_term",
];
const NEEDED: [string, string[]][] = [
  ["Student ID", ["student_id"]],
  ["First Name and Last Name", ["first_name", "name"]],
  ["Email", ["email"]],
  ["Year Level", ["year_level"]],
];

function defaultTerm(reference: Reference, programId: number): string {
  const linked = new Set(
    (reference.program_terms ?? [])
      .filter((pt) => pt.program_id === programId)
      .map((pt) => pt.academic_term_id),
  );
  const pick =
    reference.terms.find((t) => linked.has(t.id) && t.is_active) ??
    reference.terms.find((t) => t.is_active);
  return pick ? String(pick.id) : "";
}

const studentName = (row: Row) =>
  String(
    row["name"] ||
      [row["first_name"], row["middle_name"], row["last_name"]].filter(Boolean).join(" ") ||
      "—",
  );

export function StudentImport() {
  const [reference, setReference] = useState<Reference | null>(null);
  const [program, setProgram] = useState("");
  const [term, setTerm] = useState("");
  const [fileName, setFileName] = useState("");
  const [batch, setBatch] = useState<{ id: string; rows: Row[] } | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<Reference>("/coordinator-imports/reference")
      .then((value) => {
        setReference(value);
        const first = value.programs[0];
        if (value.programs.length === 1 && first) {
          setProgram(String(first.id));
          setTerm(defaultTerm(value, first.id));
        }
      })
      .catch((e: unknown) =>
        setError(e instanceof Error ? e.message : "Could not load import settings."),
      );
  }, []);

  // Only open terms: students are imported into the current semester; closed terms are History.
  const terms = useMemo(
    () => (reference ? reference.terms.filter((t) => t.is_active) : []),
    [reference],
  );

  async function work(label: string, action: () => Promise<void>) {
    setBusy(label);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Please try again.");
    } finally {
      setBusy("");
    }
  }

  const check = (rows: Row[], programId = program, termId = term) =>
    mutate<Preview>(`/coordinator-imports/${batch?.id ?? ""}/preview`, {
      program_id: Number(programId),
      academic_term_id: Number(termId),
      rows,
    });

  async function analyse(file: File) {
    setFileName(file.name);
    setChecked(null);
    setResult(null);
    setMissing([]);
    await work("Checking the file…", async () => {
      const form = new FormData();
      form.append("file", file);
      form.append("module", "student");
      const uploaded = await upload<{ id: string; sheets: Sheet[] }>("/coordinator-imports", form);
      const score = (s: Sheet) => STUDENT_FIELDS.filter((f) => s.mapping[f] !== undefined).length;
      const sheetIndex = uploaded.sheets.reduce(
        (best, s, i, all) => (score(s) > score(all[best]!) ? i : best),
        0,
      );
      const mapping = uploaded.sheets[sheetIndex]?.mapping ?? {};
      const absent = NEEDED.filter(([, keys]) => keys.every((k) => mapping[k] === undefined)).map(
        ([label]) => label,
      );
      setMissing(absent);
      const mapped = await mutate<{ rows: Row[] }>(`/coordinator-imports/${uploaded.id}/map`, {
        sheet: sheetIndex,
        mapping,
      });
      setBatch({ id: uploaded.id, rows: mapped.rows });
      if (mapped.rows.length === 0) throw new Error("No student rows were found in this file.");
      const preview = await mutate<Preview>(`/coordinator-imports/${uploaded.id}/preview`, {
        program_id: Number(program),
        academic_term_id: Number(term),
        rows: mapped.rows,
      });
      // Nothing is saved yet: the coordinator sees the list and confirms it first.
      setChecked(preview.rows);
    });
  }

  const problems = checked?.filter((r) => r.errors.length > 0) ?? [];
  const ready =
    checked?.filter((r) => r.errors.length === 0 && !["duplicate", "skipped"].includes(r.action)) ??
    [];
  const already = checked?.filter((r) => r.errors.length === 0 && r.action === "duplicate") ?? [];
  const chosen = terms.find((t) => String(t.id) === term);
  const termName = chosen?.label ?? chosen?.name ?? "the selected term";

  async function importReady(batchId = batch?.id, rowsChecked = checked) {
    if (!batchId || !rowsChecked) return;
    // Leave out the rows that need fixing, then save the rest.
    const rows = rowsChecked.map(({ row, errors }) =>
      errors.length ? { ...row, skip: true } : row,
    );
    const preview = await mutate<Preview>(`/coordinator-imports/${batchId}/preview`, {
      program_id: Number(program),
      academic_term_id: Number(term),
      rows,
    });
    const saved = await mutate<Result>(`/coordinator-imports/${batchId}/confirm`, {
      revision: preview.revision,
    });
    setResult(saved);
    window.dispatchEvent(new Event("internmatch:records-imported"));
    try {
      localStorage.setItem("internmatch:records-imported", String(Date.now()));
    } catch {
      // Other tabs refresh on their next load when storage is blocked.
    }
  }

  function reset() {
    setBatch(null);
    setChecked(null);
    setResult(null);
    setMissing([]);
    setFileName("");
  }

  if (result) {
    const sent = result.activation_links_sent ?? 0;
    return (
      <Card>
        <h2 className="text-lg font-semibold">Import finished</h2>
        <p role="status" className="mt-2">
          {result.new_accounts ?? result.successful} new{" "}
          {(result.new_accounts ?? result.successful) === 1 ? "student" : "students"} added
          {result.enrollments_created
            ? `, ${result.enrollments_created} enrolled in ${termName}`
            : ""}
          {result.existing_accounts ? `, ${result.existing_accounts} already had an account` : ""}.
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {sent > 0
            ? `${sent} activation ${sent === 1 ? "e-mail is" : "e-mails are"} being sent. Each student opens the link to set their own password.`
            : "No new accounts, so no activation e-mails were needed."}
          {result.activation_email_failed
            ? ` ${result.activation_email_failed} e-mail(s) could not be sent; re-send from the student's profile.`
            : ""}
        </p>
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer">Show each row</summary>
          <Paged items={result.rows} noun="rows">
            {(shown) => (
              <div className="mt-2 overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr>
                      <th className="p-2">Row</th>
                      <th className="p-2">Student ID</th>
                      <th className="p-2">Result</th>
                      <th className="p-2">Activation</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((r, i) => (
                      <tr key={i} className="border-t">
                        <td className="p-2">{r.source}</td>
                        <td className="p-2">{r.student_id || "—"}</td>
                        <td className="p-2">{formatStatus(r.status)}</td>
                        <td className="p-2">
                          {r.activation ? activationLabel(r.activation) : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Paged>
        </details>
        <Button className="mt-4" variant="outline" onClick={reset}>
          Import another file
        </Button>
      </Card>
    );
  }

  return (
    <Card>
      <h2 className="text-lg font-semibold">Import students</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Fill in the{" "}
        <a
          href="/api/v1/coordinator-imports/student-template"
          className="font-semibold text-brand underline"
        >
          Excel template
        </a>{" "}
        (Student ID, name, e-mail, year level), choose the term and the file. Each new student gets
        an e-mail to set their password.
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
              onChange={(e) => {
                setProgram(e.target.value);
                setTerm(e.target.value ? defaultTerm(reference, Number(e.target.value)) : "");
                setChecked(null);
              }}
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
        <label className="text-sm">
          Term
          <Select
            aria-label="Import term"
            className="mt-1 block min-w-72 rounded-lg border border-input bg-background p-2"
            value={term}
            disabled={!!busy || !program}
            onChange={(e) => {
              const next = e.target.value;
              setTerm(next);
              if (batch && next)
                void work("Checking again…", async () =>
                  setChecked((await check(batch.rows, program, next)).rows),
                );
            }}
          >
            <option value="">Choose a term</option>
            {terms.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label_with_dates ?? t.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="text-sm">
          Excel file
          <input
            type="file"
            accept=".xlsx,.xls"
            disabled={!!busy || !program || !term}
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
      {missing.length > 0 && (
        <p className="mt-4 rounded border border-warn/40 bg-warn/10 p-3 text-sm">
          This file has no column for: {missing.join(", ")}. Use the Excel template, or rename your
          column headings to match it.
        </p>
      )}
      {checked && !busy && (
        <div className="mt-5 space-y-4">
          <p role="status" className="text-sm">
            <span className="font-semibold">{fileName}</span>: {ready.length} ready to import
            {problems.length ? `, ${problems.length} need fixing` : ""}
            {already.length ? `, ${already.length} already in ${termName} (no change)` : ""}.
          </p>
          {problems.length > 0 && (
            <ImportFixTable
              problems={problems}
              columns={[
                { label: "Student ID", value: (row) => String(row["student_id"] || "") },
                { label: "Name", value: studentName },
              ]}
            />
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={ready.length === 0} onClick={() => setConfirming(true)}>
              Review and import {ready.length} {ready.length === 1 ? "student" : "students"}
            </Button>
            <Button variant="outline" onClick={reset}>
              Cancel
            </Button>
          </div>
          <Modal
            open={confirming}
            onClose={() => setConfirming(false)}
            dismissible={!saving}
            size="lg"
            title={`Are you sure you want to import this list of ${ready.length} ${ready.length === 1 ? "student" : "students"}?`}
            description={`They will be enrolled in ${termName}. Nothing is saved until you press Yes, import.`}
            footer={
              <>
                <Button variant="outline" disabled={saving} onClick={() => setConfirming(false)}>
                  No, go back
                </Button>
                <Button
                  disabled={saving}
                  onClick={async () => {
                    setSaving(true);
                    setError("");
                    try {
                      await importReady();
                      toast.success("Students imported");
                      setConfirming(false);
                    } catch (e) {
                      setError(
                        e instanceof Error ? e.message : "The import failed. Please try again.",
                      );
                      setConfirming(false);
                    } finally {
                      setSaving(false);
                    }
                  }}
                >
                  {saving ? "Importing…" : `Yes, import ${ready.length}`}
                </Button>
              </>
            }
          >
            <Paged items={ready} noun="students" perPage={8}>
              {(shown) => (
                <div className="overflow-x-auto rounded-lg border border-border">
                  <table className="w-full min-w-[620px] text-sm">
                    <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 font-medium">Student ID</th>
                        <th className="px-3 py-2 font-medium">Name</th>
                        <th className="px-3 py-2 font-medium">Year</th>
                        <th className="px-3 py-2 font-medium">E-mail</th>
                        <th className="px-3 py-2 font-medium">What happens</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map(({ row, action }, i) => (
                        <tr
                          key={`${String(row["student_id"])}-${i}`}
                          className="border-t border-border"
                        >
                          <td className="px-3 py-2 tabular-nums">
                            {String(row["student_id"] ?? "—")}
                          </td>
                          <td className="px-3 py-2 font-medium">{studentName(row)}</td>
                          <td className="px-3 py-2">{String(row["year_level"] ?? "—")}</td>
                          <td className="px-3 py-2 break-all">{String(row["email"] || "—")}</td>
                          <td className="px-3 py-2">
                            {action === "new_account" ? (
                              <Pill tone="success">New student, gets an e-mail</Pill>
                            ) : action === "update_enrollment" ? (
                              <Pill tone="info">Details updated</Pill>
                            ) : (
                              <Pill tone="info">Has an account, enrolled here</Pill>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Paged>
            {problems.length > 0 && (
              <p className="mt-3 rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
                {problems.length} {problems.length === 1 ? "row needs" : "rows need"} fixing and
                will be left out. Fix them in Excel and upload the file again.
              </p>
            )}
          </Modal>
        </div>
      )}
    </Card>
  );
}
