import { capitalizeName } from "@/lib/personName";
import { useEffect, useState } from "react";
import { Copy, Link2, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { api, mutate } from "@/lib/api";
import { Button, FormField, FormGrid, FormModal, Modal, Pill } from "./ui";
import { ConfirmButton } from "./actions";
import { inputClass, toFormError, type FormError } from "./formUtils";

type Supervisor = {
  id: number;
  name: string;
  email: string | null;
  status: string;
  activation: string | null;
  must_change_password: boolean;
  interns: number;
};

/** A setup link to show once it is made. */
/** token is only sent when the e-mail failed (then the coordinator copies the link instead). */
type Handout = { name: string; email: string; token: string | null; emailed: boolean };

/**
 * Company page → Supervisors: who supervises interns here. "Add supervisor" needs only a name and an e-mail: the
 * account is made and the coordinator gets a one-time setup link to give the supervisor (no e-mail needed). The
 * supervisor opens it and creates their own password, so the coordinator never sees or knows any password.
 */
export function HostSupervisors({ hostId, hostName }: { hostId: number; hostName: string }) {
  const [rows, setRows] = useState<Supervisor[] | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Supervisor | null>(null);
  const [handout, setHandout] = useState<Handout | null>(null);
  useEffect(() => {
    let active = true;
    api<{ data: Supervisor[] }>(`/hosts/${hostId}/supervisors`)
      .then((result) => active && setRows(result.data))
      .catch((cause: Error) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, [hostId, revision]);
  // Has not created their own password yet.
  const notSetUp = (s: Supervisor) =>
    s.status === "pending" || (s.status === "active" && s.must_change_password);
  const state = (s: Supervisor) =>
    s.status === "disabled"
      ? { label: "Disabled", tone: "muted" as const }
      : s.status === "pending"
        ? {
            label:
              s.activation === "link_sent"
                ? "Setup link given, not used yet"
                : s.activation === "expired"
                  ? "Setup link no longer works"
                  : "Not set up yet",
            tone: "warn" as const,
          }
        : s.must_change_password
          ? { label: "Waiting for first sign-in", tone: "warn" as const }
          : { label: "Active", tone: "success" as const };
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
                {notSetUp(s) && !s.email && (
                  <span className="text-xs text-warn">
                    Add their e-mail with Edit first: they sign in with it
                  </span>
                )}
                {s.status !== "disabled" && s.email && (
                  <ConfirmButton
                    size="sm"
                    variant="outline"
                    title={`Make a new setup link for ${s.name}?`}
                    description={`A new link is e-mailed to ${s.email}. They open it and create their own password; you never see it. Any earlier link stops working.${notSetUp(s) ? "" : " Use this when they forgot their password: the one they use now keeps working until they use the link."}`}
                    confirmLabel="Make link"
                    success="Setup link made"
                    onConfirm={async () => {
                      const result = await mutate<{
                        data: { email: string; setup_token: string | null; emailed: boolean };
                      }>(`/hosts/${hostId}/supervisors/${s.id}/setup-link`, {}, "POST");
                      setHandout({
                        name: s.name,
                        email: result.data.email,
                        token: result.data.setup_token,
                        emailed: result.data.emailed,
                      });
                    }}
                    onDone={() => setRevision((v) => v + 1)}
                  >
                    <Link2 size={14} aria-hidden="true" />
                    {notSetUp(s) ? "Setup link" : "New setup link"}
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
          onAdded={(made) => {
            setAdding(false);
            setEditing(null);
            setRevision((v) => v + 1);
            if (made) setHandout(made);
          }}
        />
      )}
      {handout && <LinkHandout handout={handout} onClose={() => setHandout(null)} />}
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
  onAdded: (made?: Handout) => void;
}) {
  const [name, setName] = useState(editing?.name ?? "");
  const [email, setEmail] = useState(editing?.email ?? "");
  // Already has their own password: a new link only when ticked.
  const hasOwnPassword = editing?.status === "active" && !editing.must_change_password;
  const [newLink, setNewLink] = useState(false);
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
      description={
        editing
          ? hasOwnPassword || editing.status === "disabled"
            ? "Fix the name or e-mail. They sign in with this e-mail."
            : "Fix the name or e-mail. After saving, a new setup link is e-mailed to them."
          : "Only the name and e-mail are needed. A setup link is e-mailed to them. They create their own password with it."
      }
      submitLabel={editing ? "Save changes" : "Add supervisor"}
      busy={busy}
      submitDisabled={!name.trim() || !emailOk}
      error={error}
      onSubmit={async () => {
        setBusy(true);
        setError(null);
        try {
          if (editing) {
            const saved = await mutate<{
              data: { name: string; email: string };
              link_made: boolean;
              setup_token: string | null;
              emailed: boolean;
            }>(
              `/hosts/${hostId}/supervisors/${editing.id}`,
              { name: name.trim(), email: email.trim(), new_link: newLink },
              "PATCH",
            );
            toast.success("Supervisor details saved");
            onAdded(
              saved.link_made
                ? {
                    name: saved.data.name,
                    email: saved.data.email,
                    token: saved.setup_token,
                    emailed: saved.emailed,
                  }
                : undefined,
            );
            return;
          }
          const result = await mutate<{
            data: { name: string; email: string };
            new_account: boolean;
            link_made: boolean;
            setup_token: string | null;
            emailed: boolean;
          }>(`/hosts/${hostId}/supervisors`, { name: name.trim(), email: email.trim() });
          if (result.link_made) {
            toast.success("Supervisor added");
            onAdded({
              name: result.data.name,
              email: result.data.email,
              token: result.setup_token,
              emailed: result.emailed,
            });
          } else {
            toast.success(
              "This supervisor already had an account and is now linked to this company too",
            );
            onAdded();
          }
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
        <FormField label="E-mail" required helper="Their own work e-mail. They sign in with it.">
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
      {hasOwnPassword && (
        <label className="mt-4 flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={newLink}
            onChange={(e) => setNewLink(e.target.checked)}
          />
          <span>
            Give a new setup link
            <span className="block text-xs text-muted-foreground">
              For when they forgot their password. They create a new one with the link.
            </span>
          </span>
        </label>
      )}
    </FormModal>
  );
}

/**
 * After a setup link is made: when it was e-mailed, only where it went (the link itself is never shown); when the
 * e-mail failed, the link to copy and send another way.
 */
function LinkHandout({ handout, onClose }: { handout: Handout; onClose: () => void }) {
  const link = handout.token
    ? `${window.location.origin}/activate?token=${encodeURIComponent(handout.token)}`
    : null;
  const copy = (text: string) =>
    navigator.clipboard
      .writeText(text)
      .then(() => toast.success("Link copied"))
      .catch(() => toast.error("Could not copy. Select the link and copy it."));
  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      title={link ? `Setup link for ${handout.name}` : `Setup link e-mailed to ${handout.name}`}
      description={
        link
          ? "The e-mail could not be sent. Copy the link and send it to the supervisor by chat or text."
          : `Sent to ${handout.email}. Ask them to check their inbox.`
      }
      footer={<Button onClick={onClose}>Done</Button>}
    >
      <div className="space-y-3 text-sm">
        {link && (
          <div className="flex items-center gap-3 rounded-lg border border-border px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-xs text-muted-foreground">Setup link</p>
              <p className="font-mono text-xs break-all select-all">{link}</p>
            </div>
            <Button size="sm" variant="outline" onClick={() => copy(link)}>
              <Copy size={14} aria-hidden="true" />
              Copy
            </Button>
          </div>
        )}
        <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
          <li>They open the link and create their own password. You never see it.</li>
          <li>It does not expire, but works only once.</li>
          <li>
            After that they sign in with <span className="font-medium">{handout.email}</span> and
            their own password.
          </li>
          <li>
            If it is lost, click Setup link on their row. A new one is sent and the old one stops
            working.
          </li>
        </ul>
      </div>
    </Modal>
  );
}
