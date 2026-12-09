import { useEffect, useState, type ReactNode } from "react";
import { Lock, PenLine } from "lucide-react";
import { toast } from "sonner";
import { api, mutate } from "@/lib/api";
import { Button, Card, ConfirmDialog, Modal, Pill } from "./ui";
import { SignaturePad } from "./SignaturePad";

type State = { can_have: boolean; has_signature: boolean; saved_at: string | null };

/** Where the saved signature is used, per role (one short line). */
const USED_ON: Record<string, string> = {
  dean: "Added when you approve in Dean approvals.",
  supervisor: "Added when you submit an intern's evaluation.",
  coordinator: "Added when you countersign an evaluation.",
};

const day = (value: string) =>
  new Date(value).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });

/** The signer's own saved signature, a picture only they can load. */
function Preview({ version }: { version: number }) {
  return (
    <img
      key={version}
      src={`/api/v1/me/signature/image?v=${version}`}
      alt="Your saved signature"
      className="max-h-20 max-w-full select-none"
      draggable={false}
      onContextMenu={(event) => event.preventDefault()}
    />
  );
}

/** My profile, My signature (deans, HTE supervisors, practicum coordinators). Stored encrypted, only its owner sees it. */
export function MySignature({ role, name }: { role: string; name: string }) {
  const [state, setState] = useState<State | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [askReplace, setAskReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let active = true;
    api<{ data: State }>("/me/signature")
      .then((r) => active && setState(r.data))
      .catch(() => active && setState(null));
    return () => {
      active = false;
    };
  }, [version]);

  if (!state?.can_have) return null;
  const has = state.has_signature;
  return (
    <Card>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <div className="grid h-24 w-full shrink-0 place-items-center rounded-xl border border-border bg-white px-4 sm:w-56">
          {has ? (
            <Preview version={version} />
          ) : (
            <PenLine size={22} className="text-slate-400" aria-hidden="true" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold">My signature</h2>
            <Pill tone={has ? "success" : "warn"}>
              {has ? `Saved${state.saved_at ? ` ${day(state.saved_at)}` : ""}` : "Not saved"}
            </Pill>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {USED_ON[role] ?? "Added to documents you sign."}
          </p>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
            <Lock size={12} aria-hidden="true" />
            Only you can see it.
          </p>
        </div>
        <Button
          variant={has ? "outline" : "primary"}
          onClick={() => (has ? setAskReplace(true) : setDrawing(true))}
        >
          <PenLine size={16} aria-hidden="true" />
          {has ? "Replace" : "Add signature"}
        </Button>
      </div>
      <ConfirmDialog
        open={askReplace}
        title="Replace your signature?"
        description="New documents use the new one. Documents you already signed keep the old one."
        confirmLabel="Draw new signature"
        tone="primary"
        onCancel={() => setAskReplace(false)}
        onConfirm={() => {
          setAskReplace(false);
          setDrawing(true);
        }}
      />
      <SignaturePad
        open={drawing}
        onClose={() => setDrawing(false)}
        title={has ? "Replace my signature" : "Add my signature"}
        signer={name}
        busy={busy}
        onSign={async (signature) => {
          setBusy(true);
          try {
            await mutate("/me/signature", { signature, replace: has });
            setDrawing(false);
            setVersion((v) => v + 1);
            toast.success(has ? "Signature replaced" : "Signature saved");
          } catch (cause) {
            toast.error(
              cause instanceof Error ? cause.message : "The signature could not be saved.",
            );
          } finally {
            setBusy(false);
          }
        }}
      />
    </Card>
  );
}

/**
 * Sign a document. With a saved signature, a short window shows it and signs. Without one, the signer draws or
 * uploads it here; it is saved to My profile and the document is signed in the same step.
 */
export function SignButton({
  children,
  title,
  signer,
  onSign,
}: {
  children: ReactNode;
  title: string;
  signer: string;
  onSign: () => Promise<unknown>;
}) {
  const [step, setStep] = useState<"closed" | "confirm" | "draw">("closed");
  const [busy, setBusy] = useState(false);
  const run = async (save?: string) => {
    setBusy(true);
    try {
      if (save) await mutate("/me/signature", { signature: save });
      await onSign();
      setStep("closed");
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not sign.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const state = (await api<{ data: State }>("/me/signature")).data;
            setStep(state.has_signature ? "confirm" : "draw");
          } catch {
            toast.error("Your signature could not be checked. Try again.");
          } finally {
            setBusy(false);
          }
        }}
      >
        <PenLine size={16} aria-hidden="true" />
        {children}
      </Button>
      <Modal
        open={step === "confirm"}
        onClose={() => setStep("closed")}
        title={title}
        size="sm"
        dismissible={!busy}
        closeOnBackdrop
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={() => setStep("closed")}>
              Cancel
            </Button>
            <Button disabled={busy} onClick={() => void run()}>
              <PenLine size={16} aria-hidden="true" />
              {busy ? "Signing..." : "Sign"}
            </Button>
          </div>
        }
      >
        <div className="grid h-24 place-items-center rounded-xl border border-border bg-white px-4">
          <Preview version={0} />
        </div>
        <p className="mt-3 text-sm text-muted-foreground">Your saved signature goes on the form.</p>
      </Modal>
      <SignaturePad
        open={step === "draw"}
        onClose={() => setStep("closed")}
        title="Add your signature to sign"
        signer={signer}
        busy={busy}
        onSign={(signature) => run(signature)}
      />
    </>
  );
}
