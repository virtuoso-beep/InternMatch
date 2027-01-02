import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { api, mutate } from "@/lib/api";
import { Button, Card, CardTitle, FormField, FormModal, PageHeader, Pill, type Tone } from "./ui";
import { ConfirmButton } from "./actions";
import { inputClass, toFormError, type FormError } from "./formUtils";

type Summary = {
  starts_on: string;
  ends_on: string;
  counts: boolean;
  required_hours: number | null;
  approved_hours: number;
  pending_hours: number;
  complete: boolean;
  place: string | null;
};
type Log = {
  id: number;
  work_date: string;
  minutes: number;
  activity: string;
  status: "pending" | "approved" | "returned";
  review_note: string | null;
};

const STATUS: Record<Log["status"], { label: string; tone: Tone }> = {
  pending: { label: "Waiting for approval", tone: "warn" },
  approved: { label: "Approved", tone: "success" },
  returned: { label: "Returned", tone: "danger" },
};
const day = (value: string) =>
  new Date(value + "T00:00:00").toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
const hours = (value: number) => `${Number(value.toFixed(2))} ${value === 1 ? "hour" : "hours"}`;

/**
 * Student, My Internship: the in-campus training of the batch (UM Training phase), e.g. at UM Tagum College before
 * deployment. Log each day; the coordinator approves. Shown only when the batch has an in-campus training.
 */
export function StudentInCampusTraining({ compact = false }: { compact?: boolean } = {}) {
  const [enrollmentId, setEnrollmentId] = useState<number | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [logs, setLogs] = useState<Log[]>([]);
  const [form, setForm] = useState<{ work_date: string; hours: string; activity: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  // Beside the internship: only the total, until the days are opened. A returned day is shown at once.
  const [showDays, setShowDays] = useState(false);

  useEffect(() => {
    let active = true;
    api<{ data: { id: number; status: string }[] }>("/enrollments")
      .then(({ data }) => {
        const current = data.find((e) => e.status === "enrolled") ?? null;
        if (active) setEnrollmentId(current?.id ?? null);
      })
      .catch(() => active && setEnrollmentId(null));
    return () => {
      active = false;
    };
  }, []);
  const load = useCallback(() => {
    if (!enrollmentId) return;
    api<{ data: { summary: Summary | null; logs: Log[] } }>(
      `/enrollments/${enrollmentId}/in-campus`,
    )
      .then(({ data }) => {
        setSummary(data.summary);
        setLogs(data.logs);
        if (data.logs.some((log) => log.status === "returned")) setShowDays(true);
      })
      .catch(() => setSummary(null));
  }, [enrollmentId]);
  useEffect(load, [load]);

  if (!enrollmentId || !summary) return null;
  const place = summary.place ?? "the campus";
  const today = new Date().toISOString().slice(0, 10);
  const lastDay = summary.ends_on < today ? summary.ends_on : today;
  const open = (log?: Log) => {
    setError(null);
    setForm({
      work_date: log?.work_date.slice(0, 10) ?? (lastDay >= summary.starts_on ? lastDay : ""),
      hours: log ? String(log.minutes / 60) : "",
      activity: log?.activity ?? "",
    });
  };

  const total = (
    <>
      {hours(summary.approved_hours)} approved
      {summary.required_hours ? ` of ${hours(summary.required_hours)} needed` : ""}
      {summary.pending_hours > 0 ? `, ${hours(summary.pending_hours)} waiting` : ""}
    </>
  );
  return (
    <Card {...(compact ? { className: "rounded-2xl px-6 py-4 max-sm:px-5" } : {})}>
      {compact ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-[0.9375rem] font-semibold">In-campus training</h2>
            <p className="text-[0.9375rem] text-muted-foreground">{total}</p>
          </div>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => open()}>
            Log a day
          </Button>
        </div>
      ) : (
        <CardTitle
          right={
            summary.complete ? (
              <Pill tone="success">Done</Pill>
            ) : summary.required_hours ? (
              <Pill tone="warn">Required before deployment</Pill>
            ) : null
          }
        >
          In-campus training
        </CardTitle>
      )}
      {compact && (
        <button
          type="button"
          aria-expanded={showDays}
          onClick={() => setShowDays(!showDays)}
          className="mt-1 -ml-1 inline-flex min-h-10 items-center rounded-md px-1 text-sm font-semibold text-brand hover:underline"
        >
          {showDays
            ? "Hide details"
            : logs.length
              ? `Details and days (${logs.length})`
              : "Details"}
        </button>
      )}
      <div hidden={compact && !showDays}>
        <p className="mt-2 text-sm text-muted-foreground">
          At {place}, {day(summary.starts_on)} to {day(summary.ends_on)}.{" "}
          {summary.counts ? "These hours count toward your required hours." : ""}
        </p>
        {!compact && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-medium">{total}</p>
            <Button type="button" size="sm" onClick={() => open()}>
              Log a day
            </Button>
          </div>
        )}
        {summary.required_hours && !summary.complete && (
          <p className="mt-2 text-sm text-muted-foreground">
            You can be deployed to your station once your approved hours reach{" "}
            {hours(summary.required_hours)}.
          </p>
        )}
        {logs.length > 0 && (
          <ul className="mt-4 divide-y divide-border rounded-lg border border-border">
            {logs.map((log) => (
              <li
                key={log.id}
                className="flex flex-wrap items-start justify-between gap-2 p-3 text-sm"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {day(log.work_date.slice(0, 10))} · {hours(log.minutes / 60)}
                  </p>
                  <p className="text-muted-foreground">{log.activity}</p>
                  {log.status === "returned" && log.review_note && (
                    <p className="mt-1 text-danger">Coordinator: {log.review_note}</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Pill tone={STATUS[log.status].tone}>{STATUS[log.status].label}</Pill>
                  {log.status !== "approved" && (
                    <Button type="button" size="sm" variant="outline" onClick={() => open(log)}>
                      Edit
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <FormModal
        open={form !== null}
        onClose={() => setForm(null)}
        title="Log a day of in-campus training"
        description={`One entry per day, ${day(summary.starts_on)} to ${day(summary.ends_on)}. Your coordinator approves it.`}
        submitLabel="Save day"
        busy={busy}
        error={error}
        onSubmit={async () => {
          if (!form) return;
          setBusy(true);
          setError(null);
          try {
            await mutate(`/enrollments/${enrollmentId}/in-campus`, {
              work_date: form.work_date,
              hours: Number(form.hours),
              activity: form.activity,
            });
            toast.success("Day saved. It is waiting for your coordinator's approval.");
            setForm(null);
            load();
          } catch (cause) {
            setError(toFormError(cause, "Could not save the day. Please check it."));
          } finally {
            setBusy(false);
          }
        }}
      >
        {form && (
          <div className="space-y-4">
            <FormField label="Day" required>
              <input
                type="date"
                name="work_date"
                className={inputClass}
                min={summary.starts_on}
                max={lastDay}
                value={form.work_date}
                onChange={(e) => setForm({ ...form, work_date: e.target.value })}
                required
              />
            </FormField>
            <FormField label="Hours" required>
              <input
                type="number"
                name="hours"
                className={inputClass}
                min={0.5}
                step={0.5}
                value={form.hours}
                onChange={(e) => setForm({ ...form, hours: e.target.value })}
                required
              />
            </FormField>
            <FormField label="What you did" required>
              <textarea
                name="activity"
                className={inputClass}
                rows={3}
                maxLength={1000}
                value={form.activity}
                onChange={(e) => setForm({ ...form, activity: e.target.value })}
                required
              />
            </FormField>
          </div>
        )}
      </FormModal>
    </Card>
  );
}

type Row = {
  id: number;
  work_date: string;
  hours: number;
  activity: string;
  status: Log["status"];
  review_note: string | null;
  student: string;
  program: string | null;
};
type Counts = { pending: number; approved: number; returned: number };

/** Coordinator: approve or return the in-campus training days students logged. */
export function CoordinatorInCampusTraining({
  enrollmentId,
  onChanged,
}: {
  /** One student's days, shown inside the Review hours window in Pending Approvals. */
  enrollmentId?: number;
  onChanged?: () => void;
} = {}) {
  const [status, setStatus] = useState<"pending" | "approved" | "returned">("pending");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [counts, setCounts] = useState<Counts>({ pending: 0, approved: 0, returned: 0 });
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState("");
  const [returning, setReturning] = useState<Row | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);

  useEffect(() => {
    let active = true;
    setRows(null);
    api<{ data: Row[]; counts: Counts }>(
      `/in-campus-logs?status=${status}${enrollmentId ? `&enrollment=${enrollmentId}` : ""}`,
    )
      .then((res) => {
        if (!active) return;
        setRows(res.data);
        setCounts(res.counts);
        setMessage("");
      })
      .catch((cause: Error) => active && setMessage(cause.message));
    return () => {
      active = false;
    };
  }, [status, revision, enrollmentId]);
  const refresh = () => {
    setRevision((value) => value + 1);
    onChanged?.();
  };
  const tabs: { key: typeof status; label: string }[] = [
    { key: "pending", label: "Waiting" },
    { key: "approved", label: "Approved" },
    { key: "returned", label: "Returned" },
  ];

  return (
    <>
      {!enrollmentId && (
        <PageHeader
          title="In-campus training"
          subtitle="Days students logged during the in-campus training. Approved hours count toward their required hours, and students can be deployed once they reach the batch's required in-campus hours."
        />
      )}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Status" className="flex flex-wrap gap-2">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              aria-pressed={status === tab.key}
              onClick={() => setStatus(tab.key)}
              className={
                "rounded-full border px-4 py-1.5 text-sm font-medium " +
                (status === tab.key
                  ? "border-brand bg-brand-solid text-brand-solid-foreground"
                  : "border-border bg-card hover:bg-muted")
              }
            >
              {tab.label} {counts[tab.key]}
            </button>
          ))}
        </div>
        {status === "pending" && rows && rows.length > 0 && (
          <ConfirmButton
            variant="primary"
            title={`Approve ${rows.length} ${rows.length === 1 ? "day" : "days"}?`}
            description="Every day shown on this page is approved. The hours count toward each student's required hours."
            confirmLabel="Approve all shown"
            success="Days approved"
            onConfirm={() => mutate("/in-campus-logs/approve", { ids: rows.map((r) => r.id) })}
            onDone={refresh}
          >
            Approve all shown
          </ConfirmButton>
        )}
      </div>
      {message && <p role="alert">{message}</p>}
      {rows === null && !message && <p role="status">Loading days…</p>}
      {rows !== null && rows.length === 0 && (
        <Card>
          <p className="text-sm text-muted-foreground">
            {status === "pending" ? "No days are waiting for approval." : "No days here yet."}
          </p>
        </Card>
      )}
      {rows !== null && rows.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Student</th>
                <th className="px-3 py-2 font-medium">Day</th>
                <th className="px-3 py-2 text-right font-medium">Hours</th>
                <th className="px-3 py-2 font-medium">What they did</th>
                <th className="px-3 py-2 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className="px-3 py-2">
                    {row.student}
                    {row.program && <span className="text-muted-foreground"> · {row.program}</span>}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{day(row.work_date)}</td>
                  <td className="px-3 py-2 text-right">{row.hours}</td>
                  <td className="px-3 py-2">
                    {row.activity}
                    {row.status === "returned" && row.review_note && (
                      <p className="text-xs text-danger">Returned: {row.review_note}</p>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {row.status === "pending" && (
                      <div className="flex justify-end gap-2">
                        <ConfirmButton
                          size="sm"
                          variant="primary"
                          title={`Approve ${row.student}'s day?`}
                          description={`${day(row.work_date)} · ${hours(row.hours)}. The hours count toward the required hours.`}
                          confirmLabel="Approve"
                          success="Day approved"
                          onConfirm={() =>
                            mutate(`/in-campus-logs/${row.id}/review`, { decision: "approve" })
                          }
                          onDone={refresh}
                        >
                          Approve
                        </ConfirmButton>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setNote("");
                            setError(null);
                            setReturning(row);
                          }}
                        >
                          Return
                        </Button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <FormModal
        open={returning !== null}
        onClose={() => setReturning(null)}
        title={`Return ${returning?.student ?? ""}'s day?`}
        description="The student sees your note, fixes the day and sends it again."
        submitLabel="Return day"
        tone="danger"
        busy={busy}
        submitDisabled={!note.trim()}
        error={error}
        onSubmit={async () => {
          if (!returning) return;
          setBusy(true);
          setError(null);
          try {
            await mutate(`/in-campus-logs/${returning.id}/review`, { decision: "return", note });
            toast.success("Day returned to the student");
            setReturning(null);
            refresh();
          } catch (cause) {
            setError(toFormError(cause, "Could not return the day."));
          } finally {
            setBusy(false);
          }
        }}
      >
        <FormField label="What should the student fix?" required>
          <textarea
            name="note"
            className={inputClass}
            rows={3}
            maxLength={1000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            required
          />
        </FormField>
      </FormModal>
    </>
  );
}
