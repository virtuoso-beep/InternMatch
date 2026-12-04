import { useEffect, useState } from "react";
import { ArrowLeft, ChevronDown, ChevronUp, FileSpreadsheet, Undo2 } from "lucide-react";
import { api, mutate } from "@/lib/api";
import { Button, Card, FilterTabs, ListPager, PageHeader, Pill } from "./ui";
import { AppLink } from "./ds";
import { ConfirmButton } from "./actions";
import { downloadImportCredentials } from "@/lib/importCredentials";
import { activationLabel } from "@/lib/activation";
import type { ImportModule } from "./ExcelImportWorkspace";

type Batch = {
  id: string;
  module: ImportModule;
  filename: string;
  created_at: string;
  credentials_available: boolean;
  summary?: { rows: number; need_fixing: number };
  can_undo?: boolean;
  undone_at?: string | null;
  undo_result?: null | {
    removed: Record<string, number>;
    kept: { what: string; why: string }[];
  };
  result: null | {
    successful: number;
    updated: number;
    skipped: number;
    failed: number;
    rows: {
      source: string;
      student_id?: string | null;
      status: string;
      message: string;
      activation?: string;
    }[];
  };
};

const IMPORT_KINDS: { key: ImportModule; label: string; back: string; backLabel: string }[] = [
  {
    key: "student",
    label: "Students",
    back: "/coordinator/students",
    backLabel: "Student profiles",
  },
  {
    key: "host",
    label: "Host establishments",
    back: "/coordinator/hosts",
    backLabel: "Host establishments",
  },
  { key: "agreement", label: "Agreements", back: "/coordinator/moa", backLabel: "Agreements" },
  {
    key: "opportunity",
    label: "Opportunities",
    back: "/coordinator/opportunities",
    backLabel: "Opportunities",
  },
];

const when = (value: string) =>
  new Date(value.replace(" ", "T") + (value.includes("Z") ? "" : "Z")).toLocaleString("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

const STATUS: Record<string, { label: string; tone: "success" | "info" | "muted" | "danger" }> = {
  successful: { label: "Added", tone: "success" },
  updated: { label: "Updated", tone: "info" },
  skipped: { label: "Already there", tone: "muted" },
  failed: { label: "Not saved", tone: "danger" },
};

/**
 * The imports you made, one type at a time: file, date, what happened, and Delete (permanent: the import record
 * and its file go; the records it added stay). Details shows the rows ten at a time.
 */
export function ImportHistory({ module }: { module: ImportModule }) {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<{ data: Batch[]; last_page: number; total?: number } | null>(
    null,
  );
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => setPage(1), [module]);
  useEffect(() => {
    let active = true;
    setError("");
    api<{ data: Batch[]; last_page: number; total?: number }>(
      `/coordinator-imports/history?module=${module}&page=${page}`,
    )
      .then((value) => active && setData(value))
      .catch((cause: Error) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, [module, page, revision]);

  return (
    <Card className="p-0">
      {error && (
        <p role="alert" className="px-5 py-4 text-sm text-destructive">
          {error}
        </p>
      )}
      {!data && !error && (
        <p role="status" className="px-5 py-10 text-center text-sm text-muted-foreground">
          Loading imports…
        </p>
      )}
      {data?.data.length === 0 && (
        <div className="flex flex-col items-center gap-2 px-5 py-12 text-center text-sm text-muted-foreground">
          <FileSpreadsheet size={28} aria-hidden="true" />
          No imports of this type yet. They appear here after you use the Import button.
        </div>
      )}
      {data && data.data.length > 0 && (
        <ul className="divide-y divide-border">
          {data.data.map((batch) => (
            <ImportRow
              key={batch.id}
              batch={batch}
              open={open === batch.id}
              onToggle={() => setOpen(open === batch.id ? null : batch.id)}
              onChanged={() => setRevision((value) => value + 1)}
            />
          ))}
        </ul>
      )}
      {data && data.last_page > 1 && (
        <div className="border-t border-border px-5 py-3">
          <ListPager
            page={page}
            lastPage={data.last_page}
            total={data.total ?? data.data.length}
            perPage={10}
            noun="imports"
            onPage={setPage}
          />
        </div>
      )}
    </Card>
  );
}

function ImportRow({
  batch,
  open,
  onToggle,
  onChanged,
}: {
  batch: Batch;
  open: boolean;
  onToggle: () => void;
  onChanged: () => void;
}) {
  const [rowPage, setRowPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const result = batch.result;
  const fixing = batch.summary?.need_fixing ?? 0;
  const state = batch.undone_at
    ? { label: "Undone", tone: "muted" as const }
    : result
      ? { label: "Imported", tone: "success" as const }
      : fixing > 0
        ? {
            label: `${fixing} ${fixing === 1 ? "row needs" : "rows need"} fixing`,
            tone: "warn" as const,
          }
        : { label: "Not imported yet", tone: "muted" as const };
  const rows = result?.rows ?? [];
  const pages = Math.max(1, Math.ceil(rows.length / 10));
  return (
    <li className="px-5 py-3.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <FileSpreadsheet size={18} aria-hidden="true" className="shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold" title={batch.filename}>
            {batch.filename}
          </p>
          <p className="text-xs text-muted-foreground">
            {when(batch.created_at)}
            {batch.summary?.rows ? ` · ${batch.summary.rows} rows` : ""}
            {result
              ? ` · ${result.successful} added, ${result.updated} updated, ${result.skipped} already there${result.failed ? `, ${result.failed} not saved` : ""}`
              : ""}
          </p>
        </div>
        <Pill tone={state.tone}>{state.label}</Pill>
        <div className="flex items-center gap-2">
          {result && rows.length > 0 && (
            <Button size="sm" variant="outline" onClick={onToggle} aria-expanded={open}>
              {open ? (
                <ChevronUp size={14} aria-hidden="true" />
              ) : (
                <ChevronDown size={14} aria-hidden="true" />
              )}
              Details
            </Button>
          )}
          {batch.can_undo && (
            <ConfirmButton
              size="sm"
              variant="outline"
              title={`Undo the import "${batch.filename}"?`}
              description="Removes what this import added (students, their enrollments and accounts, companies, agreements or opportunities), as long as nothing uses them yet. A record already in use (for example a student with a placement or submitted documents) is kept, and you will see which ones and why. Records that were already in the system before this import are never touched."
              confirmLabel="Yes, undo import"
              success="Import undone"
              onConfirm={() => mutate(`/coordinator-imports/${batch.id}/undo`, {})}
              onDone={onChanged}
            >
              <Undo2 size={14} aria-hidden="true" />
              Undo import
            </ConfirmButton>
          )}
          {batch.credentials_available && (
            <Button
              size="sm"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError("");
                try {
                  await downloadImportCredentials(batch.id);
                  onChanged();
                } catch (cause) {
                  setError(cause instanceof Error ? cause.message : "Download failed.");
                } finally {
                  setBusy(false);
                }
              }}
            >
              Download login details once
            </Button>
          )}
          <ConfirmButton
            size="sm"
            variant="outline"
            tone="danger"
            title={`Delete the import "${batch.filename}" permanently?`}
            description={`The import record and its uploaded file are removed for good, with any login details not downloaded yet. The records it added stay in the system${batch.can_undo ? ' (to remove them, use "Undo import" first)' : ""}. This cannot be undone.`}
            confirmLabel="Delete permanently"
            success="Import deleted"
            onConfirm={() => mutate(`/coordinator-imports/${batch.id}`, undefined, "DELETE")}
            onDone={onChanged}
          >
            Delete
          </ConfirmButton>
        </div>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
      {batch.undone_at && batch.undo_result && (
        <div className="mt-2 rounded-lg bg-muted/40 px-3 py-2 text-sm">
          <p>
            Undone {when(batch.undone_at)}:{" "}
            {Object.entries(batch.undo_result.removed)
              .map(([what, n]) => `${n} ${what}${n === 1 ? "" : "s"} removed`)
              .join(", ") || "nothing could be removed"}
            .
          </p>
          {batch.undo_result.kept.length > 0 && (
            <>
              <p className="mt-1 font-medium">Kept because they are already in use:</p>
              <ul className="list-disc pl-5 text-muted-foreground">
                {batch.undo_result.kept.slice(0, 10).map((k, i) => (
                  <li key={i}>
                    {k.what}: {k.why}
                  </li>
                ))}
              </ul>
              {batch.undo_result.kept.length > 10 && (
                <p className="text-xs text-muted-foreground">
                  and {batch.undo_result.kept.length - 10} more.
                </p>
              )}
            </>
          )}
        </div>
      )}
      {open && result && (
        <div className="mt-3 overflow-hidden rounded-lg border border-border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Row</th>
                {batch.module === "student" && (
                  <th className="px-3 py-2 font-medium">Student ID</th>
                )}
                <th className="px-3 py-2 font-medium">Result</th>
                <th className="px-3 py-2 font-medium">Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.slice((rowPage - 1) * 10, rowPage * 10).map((row, i) => {
                const tone = STATUS[row.status] ?? { label: row.status, tone: "muted" as const };
                return (
                  <tr key={i} className="align-top">
                    <td className="px-3 py-2 whitespace-nowrap">
                      {row.source
                        .split(":")
                        .pop()
                        ?.replace(/^(\d+)$/, "Row $1")}
                    </td>
                    {batch.module === "student" && (
                      <td className="px-3 py-2">{row.student_id || "—"}</td>
                    )}
                    <td className="px-3 py-2">
                      <Pill tone={tone.tone}>{tone.label}</Pill>
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {row.message}
                      {row.activation ? ` · ${activationLabel(row.activation)}` : ""}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {pages > 1 && (
            <div className="flex items-center justify-between border-t border-border px-3 py-2 text-xs">
              <span className="text-muted-foreground">
                Rows {(rowPage - 1) * 10 + 1}–{Math.min(rowPage * 10, rows.length)} of {rows.length}
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={rowPage === 1}
                  onClick={() => setRowPage(rowPage - 1)}
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={rowPage === pages}
                  onClick={() => setRowPage(rowPage + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/** Import history as its own page, one tab per import type (?type=student|host|agreement|opportunity). */
export function ImportHistoryPage() {
  const initial =
    typeof window === "undefined"
      ? "student"
      : (new URLSearchParams(window.location.search).get("type") as ImportModule | null);
  const [module, setModule] = useState<ImportModule>(
    IMPORT_KINDS.some((k) => k.key === initial) ? (initial as ImportModule) : "student",
  );
  const kind = IMPORT_KINDS.find((k) => k.key === module) ?? IMPORT_KINDS[0]!;
  return (
    <>
      <PageHeader
        title="Import history"
        subtitle="The Excel files you imported. Details shows what happened to each row. Undo import removes what an import added by mistake (if nothing uses it yet). Delete removes only the import record; the records it added stay."
        action={
          <AppLink
            to={kind.back}
            className="relative inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-input bg-card px-4 py-2 text-sm font-semibold whitespace-nowrap text-foreground shadow-xs transition-colors duration-150 hover:bg-muted"
          >
            <ArrowLeft size={16} aria-hidden="true" />
            Back to {kind.backLabel}
          </AppLink>
        }
      />
      <div className="mb-3">
        <FilterTabs
          label="Import type"
          value={module}
          onChange={(value) => {
            setModule(value as ImportModule);
            try {
              window.history.replaceState(null, "", `?type=${value}`);
            } catch {
              // The tab still changes; only the address is not updated.
            }
          }}
          options={IMPORT_KINDS.map((k) => [k.key, k.label, undefined] as const)}
        />
      </div>
      <ImportHistory module={module} />
    </>
  );
}
