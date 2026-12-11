import { useState } from "react";
import { Award, Plus, SquarePen, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { mutate } from "@/lib/api";
import { Button, Card, CardTitle, FormModal } from "./ui";
import { inputClass, toFormError, type FormError } from "./formUtils";

export type Certificate = { name: string; issuer: string | null; year: number | null };

/** My profile (students): certificates such as TESDA NC II. The resume is uploaded under Requirements. */
export function Certificates({
  certificates,
  onChanged,
}: {
  certificates: Certificate[];
  onChanged: (change: { certificates?: Certificate[] }) => void;
}) {
  const [listOpen, setListOpen] = useState(false);
  const [list, setList] = useState<{ name: string; issuer: string; year: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  return (
    <Card>
      <CardTitle>Certificates</CardTitle>
      <ul className="-mt-1">
        <li className="flex flex-wrap items-center gap-3 py-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand/10 text-brand">
            <Award size={18} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Certificates</p>
            {certificates.length === 0 ? (
              <p className="text-sm text-muted-foreground">None added</p>
            ) : (
              <ul className="mt-1.5 flex flex-wrap gap-1.5">
                {certificates.map((c, i) => (
                  <li
                    key={i}
                    title={[c.issuer, c.year].filter(Boolean).join(", ") || undefined}
                    className="rounded-full border border-border bg-muted/40 px-2.5 py-0.5 text-xs font-medium"
                  >
                    {c.name}
                    {c.year ? <span className="text-muted-foreground"> · {c.year}</span> : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              const rows = certificates.map((c) => ({
                name: c.name,
                issuer: c.issuer ?? "",
                year: c.year ? String(c.year) : "",
              }));
              setList(rows.length ? rows : [{ name: "", issuer: "", year: "" }]);
              setError(null);
              setListOpen(true);
            }}
          >
            {certificates.length ? (
              <SquarePen size={14} aria-hidden="true" />
            ) : (
              <Plus size={14} aria-hidden="true" />
            )}
            {certificates.length ? "Edit" : "Add"}
          </Button>
        </li>
      </ul>

      <FormModal
        open={listOpen}
        size="lg"
        onClose={() => setListOpen(false)}
        title="Your certificates"
        description="For example TESDA NC II, or a seminar certificate. Up to 20."
        submitLabel="Save certificates"
        busy={busy}
        error={error}
        onSubmit={async () => {
          setBusy(true);
          setError(null);
          try {
            const result = await mutate<{ data: Certificate[] }>(
              "/profile/certificates",
              {
                certificates: list
                  .filter((c) => c.name.trim())
                  .map((c) => ({
                    name: c.name.trim(),
                    issuer: c.issuer.trim() || null,
                    year: c.year ? Number(c.year) : null,
                  })),
              },
              "PUT",
            );
            onChanged({ certificates: result.data });
            setListOpen(false);
            toast.success("Certificates saved");
          } catch (cause) {
            setError(toFormError(cause, "Unable to save the certificates."));
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="space-y-3" data-field="certificates">
          {list.length === 0 && (
            <p className="text-sm text-muted-foreground">No certificates yet.</p>
          )}
          {list.map((c, i) => (
            <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_6rem_auto]">
              <input
                aria-label={`Certificate ${i + 1} name`}
                placeholder="Certificate name"
                maxLength={150}
                className={inputClass}
                value={c.name}
                onChange={(event) =>
                  setList((all) =>
                    all.map((x, j) => (j === i ? { ...x, name: event.target.value } : x)),
                  )
                }
              />
              <input
                aria-label={`Certificate ${i + 1} issued by`}
                placeholder="Issued by (optional)"
                maxLength={150}
                className={inputClass}
                value={c.issuer}
                onChange={(event) =>
                  setList((all) =>
                    all.map((x, j) => (j === i ? { ...x, issuer: event.target.value } : x)),
                  )
                }
              />
              <input
                aria-label={`Certificate ${i + 1} year`}
                placeholder="Year"
                type="number"
                min={1990}
                max={new Date().getFullYear() + 1}
                className={inputClass}
                value={c.year}
                onChange={(event) =>
                  setList((all) =>
                    all.map((x, j) => (j === i ? { ...x, year: event.target.value } : x)),
                  )
                }
              />
              <Button
                size="sm"
                variant="outline"
                aria-label={`Remove certificate ${i + 1}`}
                onClick={() => setList((all) => all.filter((_, j) => j !== i))}
              >
                <Trash2 size={14} aria-hidden="true" />
              </Button>
            </div>
          ))}
          {list.length < 20 && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setList((all) => [...all, { name: "", issuer: "", year: "" }])}
            >
              <Plus size={14} aria-hidden="true" />
              Add a certificate
            </Button>
          )}
        </div>
      </FormModal>
    </Card>
  );
}
