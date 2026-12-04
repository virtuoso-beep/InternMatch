import { capitalizeName } from "@/lib/personName";
import { useEffect, useState } from "react";
import { Mail, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { api, mutate } from "@/lib/api";
import { activationLabel } from "@/lib/activation";
import { Button, FormField, FormGrid, FormModal, Pill } from "./ui";
import { ConfirmButton } from "./actions";
import { inputClass, toFormError, type FormError } from "./formUtils";

type Supervisor = {
  id: number;
  name: string;
  email: string | null;
  status: string;
  activation: string | null;
  interns: number;
};

/**
 * Company page → Supervisors: who supervises interns here. "Add supervisor" needs only a name and an e-mail: the
 * account is made and linked to this company, and the supervisor gets an e-mail to set their own password.
 */
export function HostSupervisors({ hostId, hostName }: { hostId: number; hostName: string }) {
  const [rows, setRows] = useState<Supervisor[] | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Supervisor | null>(null);
  useEffect(() => {
    let active = true;
    api<{ data: Supervisor[] }>(`/hosts/${hostId}/supervisors`)
      .then((result) => active && setRows(result.data))
      .catch((cause: Error) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, [hostId, revision]);
  const state = (s: Supervisor) =>
    s.status === "active"
      ? { label: "Active", tone: "success" as const }
      : s.status === "disabled"
        ? { label: "Disabled", tone: "muted" as const }
        : {
            label: `Not activated yet${s.activation ? ` · ${activationLabel(s.activation)}` : ""}`,
            tone: "warn" as const,
          };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          The people at {hostName} who check the interns' time logs and journals.
        </p>
        <Button variant="outline" onClick={() => setAdding(true)}>
          <UserPlus size={16} aria-hidden="true" />
          Add supervisor
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!rows && !error && <p role="status">Loading supervisors…</p>}
      {rows && rows.length === 0 && (
        <p className="rounded-lg border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
          No supervisor yet. Add one so interns placed here can have their hours checked.
        </p>
      )}
      {rows && rows.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {rows.map((s) => {
            const st = state(s);
            return (
              <li key={s.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{s.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {s.email ?? "No e-mail"} · {s.interns} {s.interns === 1 ? "intern" : "interns"}{" "}
                    now
                  </p>
                </div>
                <Pill tone={st.tone}>{st.label}</Pill>
                {s.status === "pending" && s.email && (
                  <ConfirmButton
                    size="sm"
                    variant="outline"
                    title={`Send the activation link to ${s.name} again?`}
                    description={`An e-mail with a new link to set the password goes to ${s.email}. Any earlier link stops working.`}
                    confirmLabel="Send link"
                    success="Activation link sent"
                    onConfirm={() => mutate(`/users/${s.id}/activation`, {}, "POST")}
                    onDone={() => setRevision((v) => v + 1)}
                  >
                    <Mail size={14} aria-hidden="true" />
                    Re-send link
                  </ConfirmButton>
                )}
                <Button size="sm" variant="outline" onClick={() => setEditing(s)}>
                  Edit
                </Button>
                <ConfirmButton
                  size="sm"
                  variant="outline"
                  tone="danger"
                  title={`Remove ${s.name} from ${hostName}?`}
                  description="They stop seeing this company and its interns. Their account is kept (they may supervise at another company). Not possible while they still supervise interns here."
                  confirmLabel="Remove"
                  success="Supervisor removed from this company"
                  onConfirm={() =>
                    mutate(`/hosts/${hostId}/supervisors/${s.id}`, undefined, "DELETE")
                  }
                  onDone={() => setRevision((v) => v + 1)}
                >
                  Remove
                </ConfirmButton>
              </li>
            );
          })}
        </ul>
      )}
      {(adding || editing) && (
        <AddSupervisor
          hostId={hostId}
          hostName={hostName}
          editing={editing}
          onClose={() => {
            setAdding(false);
            setEditing(null);
          }}
          onAdded={() => {
            setAdding(false);
            setEditing(null);
            setRevision((v) => v + 1);
          }}
        />
      )}
    </div>
  );
}

function AddSupervisor({
  hostId,
  hostName,
  editing,
  onClose,
  onAdded,
}: {
  hostId: number;
  hostName: string;
  editing: Supervisor | null;
  onClose: () => void;
  onAdded: () => void;
}) {
  const [name, setName] = useState(editing?.name ?? "");
  const [email, setEmail] = useState(editing?.email ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  return (
    <FormModal
      open
      size="md"
      onClose={onClose}
      confirmDiscard={false}
      title={editing ? `Edit supervisor: ${editing.name}` : `Add supervisor: ${hostName}`}
      description="Only the name and e-mail are needed. The supervisor gets an e-mail with a link to set their own password, then signs in to check the interns' hours and journals."
      submitLabel={editing ? "Save changes" : "Add supervisor"}
      busy={busy}
      submitDisabled={!name.trim() || !emailOk}
      error={error}
      onSubmit={async () => {
        setBusy(true);
        setError(null);
        try {
          if (editing) {
            const saved = await mutate<{ activation_sent: boolean }>(
              `/hosts/${hostId}/supervisors/${editing.id}`,
              { name: name.trim(), email: email.trim() },
              "PATCH",
            );
            toast.success(
              saved.activation_sent
                ? `Saved; a new link to set the password was e-mailed to ${email.trim()}`
                : "Supervisor details saved",
            );
            onAdded();
            return;
          }
          const result = await mutate<{ new_account: boolean; activation_sent: boolean }>(
            `/hosts/${hostId}/supervisors`,
            { name: name.trim(), email: email.trim() },
          );
          toast.success(
            result.new_account
              ? result.activation_sent
                ? `Supervisor added; the link to set the password was e-mailed to ${email.trim()}`
                : "Supervisor added, but the e-mail could not be sent. Use Re-send link."
              : "This supervisor already had an account and is now linked to this company too",
          );
          onAdded();
        } catch (cause) {
          setError(toFormError(cause, "Could not add the supervisor."));
        } finally {
          setBusy(false);
        }
      }}
    >
      <FormGrid>
        <FormField label="Full name" required>
          <input
            name="name"
            required
            maxLength={255}
            className={inputClass}
            value={name}
            onChange={(e) => setName(capitalizeName(e.target.value.replace(/[0-9]/g, "")))}
          />
        </FormField>
        <FormField
          label="E-mail"
          required
          helper="Their own work e-mail: the link to set the password is sent here."
        >
          <input
            name="email"
            type="email"
            required
            maxLength={255}
            className={inputClass}
            value={email}
            onChange={(e) => setEmail(e.target.value.replace(/\s/g, ""))}
          />
        </FormField>
      </FormGrid>
    </FormModal>
  );
}
