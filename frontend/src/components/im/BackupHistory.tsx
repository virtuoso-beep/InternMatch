import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, clearApiCache, mutate } from "@/lib/api";
import { inputClass, toFormError, type FormError } from "./formUtils";
import { Paged } from "./Paged";
import {
  Button,
  Card,
  CardTitle,
  FormField,
  FormModal,
  formatDateTime,
  formatStatus,
  Pill,
} from "./ui";

type Backup = {
  id: string;
  status: string;
  created_at: string | null;
  verified_at: string | null;
  bytes: number;
};
type Action = "test" | "restore" | "undo";
type Restore = {
  ready: boolean;
  operation: {
    id: string;
    action: Action;
    backup_id: string;
    status: "running" | "completed" | "failed";
    phase?: string;
    message?: string;
    error?: string;
    finished_at: string | null;
    requested_by: string | null;
  } | null;
  waiting: { action: Action; backup_id: string } | null;
  undo: { id: string; backup_id: string; restored_at: string; expires_at: string } | null;
};
type BackupResponse = {
  data: Backup[];
  total: number;
  schedule: { schedule: string } | null;
  restore: Restore;
};
type Impact = { removed: { label: string; count: number }[]; edited: number };
type Choice = { action: "restore" | "undo"; backup?: Backup };

const ACTION_NAMES: Record<Action, string> = {
  test: "Backup test",
  restore: "Restore",
  undo: "Undo restore",
};
const POLL_MS = 5000;

export function BackupHistory() {
  const [data, setData] = useState<BackupResponse | null>(null);
  const [error, setError] = useState("");
  const [signedOut, setSignedOut] = useState(false);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [starting, setStarting] = useState(false);
  const working = useRef(false);
  const busy = !!data && (!!data.restore.waiting || data.restore.operation?.status === "running");
  working.current = busy;

  const load = useCallback(async () => {
    clearApiCache();
    try {
      setData(await api<BackupResponse>("/backup-status"));
      setError("");
    } catch (cause) {
      const status = cause instanceof ApiError ? cause.status : 0;
      if (working.current && (status === 401 || status === 419)) setSignedOut(true);
      else if (working.current && (status === 0 || status >= 500))
        setError("The system is paused while the data is switched. This page continues by itself.");
      else setError((cause as Error).message);
    }
  }, []);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (!busy || signedOut) return;
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [busy, signedOut, load]);

  const test = async (backup: Backup) => {
    setStarting(true);
    setError("");
    try {
      await mutate("/backup-operations", { action: "test", backup_id: backup.id });
      await load();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setStarting(false);
    }
  };

  if (signedOut)
    return (
      <Card>
        <CardTitle>The system is open again</CardTitle>
        <p className="my-3 text-sm">
          Everyone was signed out. Sign in again and open this page to see the result.
        </p>
        <Button onClick={() => window.location.reload()}>Sign in again</Button>
      </Card>
    );

  const restore = data?.restore;
  const nameOf = (id: string) => {
    const backup = data?.data.find((item) => item.id === id);
    return backup?.created_at ? formatDateTime(backup.created_at) : id;
  };
  return (
    <Card>
      <CardTitle>Backups</CardTitle>
      <p className="my-3 text-sm text-muted-foreground">
        Each backup has the whole database and all uploaded documents.{" "}
        {data?.schedule ? `${data.schedule.schedule}.` : data && "No automatic backup is set up."}
      </p>
      {error && (
        <p role="alert" className="my-3 text-sm">
          {error}
        </p>
      )}
      {!data && !error && <p role="status">Loading backups…</p>}
      {restore && (
        <>
          <Progress restore={restore} nameOf={nameOf} />
          {!restore.ready && (
            <p role="status" className="my-3 rounded-lg border border-dashed p-3 text-sm">
              Testing and restoring are off because the restore helper is not running on the server.
              The system operator can start it (deploy/install-restore-helper).
            </p>
          )}
          {restore.undo && !busy && (
            <div className="my-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm">
              <span>
                The backup of {nameOf(restore.undo.backup_id)} was restored on{" "}
                {formatDateTime(restore.undo.restored_at)}. You can undo this until{" "}
                {formatDateTime(restore.undo.expires_at)}.
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={!restore.ready}
                onClick={() => setChoice({ action: "undo" })}
              >
                Undo restore
              </Button>
            </div>
          )}
        </>
      )}
      {data && (
        <Paged items={data.data} noun="backups">
          {(shown) => (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    {["Created", "Size", "Status", "Tested", ""].map((label) => (
                      <th className="p-2" key={label}>
                        {label || <span className="sr-only">Actions</span>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((item) => (
                    <tr className="border-t" key={item.id}>
                      <td className="p-2 whitespace-nowrap">
                        {item.created_at ? formatDateTime(item.created_at) : "Unknown"}
                      </td>
                      <td className="p-2 whitespace-nowrap">{formatSize(item.bytes)}</td>
                      <td className="p-2">
                        <Pill tone={item.status === "completed" ? "success" : "danger"}>
                          {formatStatus(item.status)}
                        </Pill>
                      </td>
                      <td className="p-2 whitespace-nowrap">
                        {item.verified_at ? formatDateTime(item.verified_at) : "Not tested"}
                      </td>
                      <td className="p-2">
                        {item.status === "completed" && (
                          <div className="flex justify-end gap-2">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={!data.restore.ready || busy || starting}
                              onClick={() => void test(item)}
                            >
                              Test
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              disabled={
                                !data.restore.ready || busy || starting || !item.verified_at
                              }
                              title={item.verified_at ? "" : "Test this backup first"}
                              onClick={() => setChoice({ action: "restore", backup: item })}
                            >
                              Restore…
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
        </Paged>
      )}
      {choice && data && (
        <ConfirmRestore
          choice={choice}
          undo={data.restore.undo}
          onClose={() => setChoice(null)}
          onStarted={() => {
            setChoice(null);
            void load();
          }}
        />
      )}
    </Card>
  );
}

function formatSize(bytes: number) {
  return bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toFixed(1)} GB`
    : `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

function Progress({ restore, nameOf }: { restore: Restore; nameOf: (id: string) => string }) {
  const { waiting, operation } = restore;
  if (waiting)
    return (
      <p role="status" className="my-3 rounded-lg bg-muted p-3 text-sm">
        <strong>{ACTION_NAMES[waiting.action]}</strong> of {nameOf(waiting.backup_id)} is waiting to
        start. This takes up to a minute, or longer while a backup is running.
      </p>
    );
  if (!operation) return null;
  const running = operation.status === "running";
  return (
    <div role="status" className="my-3 rounded-lg bg-muted p-3 text-sm">
      <strong>{ACTION_NAMES[operation.action]}</strong> of {nameOf(operation.backup_id)}:{" "}
      {running ? `${operation.phase ?? "Starting"}…` : formatStatus(operation.status)}
      {!running && operation.finished_at && ` on ${formatDateTime(operation.finished_at)}`}
      {operation.requested_by && ` (by ${operation.requested_by})`}
      {operation.message && <p className="mt-1">{operation.message}</p>}
      {operation.error && <p className="mt-1 break-words">Reason: {operation.error}</p>}
    </div>
  );
}

function ConfirmRestore({
  choice,
  undo,
  onClose,
  onStarted,
}: {
  choice: Choice;
  undo: Restore["undo"];
  onClose: () => void;
  onStarted: () => void;
}) {
  const [impact, setImpact] = useState<Impact | null>(null);
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const restoring = choice.action === "restore";
  const word = restoring ? "RESTORE" : "UNDO";
  const backupId = choice.backup?.id;

  useEffect(() => {
    if (!backupId) return;
    api<{ data: Impact }>(`/backups/${backupId}/impact`)
      .then((value) => setImpact(value.data))
      .catch((cause) => setError(toFormError(cause, "The request could not be sent.")));
  }, [backupId]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await mutate("/backup-operations", {
        action: choice.action,
        password,
        confirmation,
        ...(restoring ? { backup_id: backupId } : { restore_id: undo?.id }),
      });
      onStarted();
    } catch (cause) {
      setError(toFormError(cause, "The request could not be sent."));
      setBusy(false);
    }
  };
  return (
    <FormModal
      open
      onClose={onClose}
      title={
        restoring
          ? `Restore the backup of ${formatDateTime(choice.backup?.created_at)}?`
          : "Undo the restore?"
      }
      submitLabel={restoring ? "Restore" : "Undo restore"}
      busyLabel="Starting…"
      busy={busy}
      submitDisabled={!password || confirmation !== word || (restoring && !impact)}
      tone="danger"
      confirmDiscard={false}
      onSubmit={submit}
      error={error}
    >
      <div className="space-y-4 text-sm">
        {restoring ? (
          <div className="rounded-lg border border-destructive/40 p-3">
            <p className="font-semibold">
              The whole system, real and test records, goes back to that time.
            </p>
            {!impact && !error && <p className="mt-2">Counting what would be removed…</p>}
            {impact && (
              <>
                {impact.removed.length > 0 ? (
                  <>
                    <p className="mt-2">Added since then, and removed by the restore:</p>
                    <ul className="mt-1 list-disc pl-5">
                      {impact.removed.map((item) => (
                        <li key={item.label}>
                          {item.count.toLocaleString()} {item.label}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className="mt-2">No main records were added since then.</p>
                )}
                {impact.edited > 0 && (
                  <p className="mt-2">
                    {impact.edited.toLocaleString()} older records were changed since then. They go
                    back to how they were.
                  </p>
                )}
              </>
            )}
          </div>
        ) : (
          <p className="rounded-lg border border-destructive/40 p-3">
            The system goes back to the data from before the restore. Everything recorded after the
            restore is removed.
          </p>
        )}
        <p>
          {restoring
            ? "The current data is saved first, and you can undo the restore for 7 days. Work recorded while this is prepared is also removed. "
            : ""}
          The system pauses during the switch, and everyone must sign in again.
        </p>
        <FormField label="Your password" required>
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            className={inputClass}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </FormField>
        <FormField label={`Type ${word}`} required>
          <input
            name="confirmation"
            autoComplete="off"
            className={inputClass}
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
          />
        </FormField>
      </div>
    </FormModal>
  );
}
