import { useSimpleLook } from "./look";
import { useState } from "react";
import { FileText, Plus, ScanSearch } from "lucide-react";
import { toast } from "sonner";
import { upload } from "@/lib/api";
import type { PlacementReference } from "@/lib/placement";
import { Button, FormField, FormGrid, Modal, Pill } from "./ui";
import { Select } from "./Select";
import { inputClass, toFormError, type FormError } from "./formUtils";

type Scan = {
  text_found: boolean;
  reference_number: string | null;
  company: string | null;
  host_establishment_id: number | null;
  effective_on: string | null;
  expires_on: string | null;
  program_ids: number[];
  status: "active" | "draft";
  duplicate_reference: boolean;
  /** The PDF gave only a month and year; the day was set to the 1st. */
  dates_month_only?: boolean;
  /** An agreement of the same company still in force. */
  existing_agreement?: {
    reference_number: string;
    status: string;
    expires_on: string | null;
  } | null;
};
type Form = {
  host_establishment_id: string;
  reference_number: string;
  effective_on: string;
  expires_on: string;
  status: string;
  program_ids: number[];
  notes: string;
};
const blank: Form = {
  host_establishment_id: "",
  reference_number: "",
  effective_on: "",
  expires_on: "",
  status: "active",
  program_ids: [],
  notes: "",
};
const isPdf = (file: File) => file.type === "application/pdf" || /\.pdf$/i.test(file.name);
const nice = (value: string) =>
  value
    ? new Date(`${value}T00:00:00`).toLocaleDateString("en-PH", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "—";
const STATUS_LABEL: Record<string, string> = {
  active: "Active",
  draft: "Draft (not in force yet)",
  pending_signature: "Waiting for signature",
};

/**
 * Add Memorandum of Agreement: upload the signed PDF; the reference, company, programs and dates are read from it and
 * filled in. The coordinator checks or corrects them, sees the agreement as one table row ("This is the agreement
 * info"), and confirms. The PDF and the details are saved together.
 */
export function AddAgreementButton({
  reference,
  onAdded,
}: {
  reference: PlacementReference;
  onAdded: () => void;
}) {
  const [open, setOpen] = useState(false);
  const simple = useSimpleLook();
  return (
    <>
      <Button variant={simple ? "primary" : "outline"} onClick={() => setOpen(true)}>
        <Plus size={16} aria-hidden="true" />
        {simple ? "Add agreement" : "Add Memorandum of Agreement"}
      </Button>
      {open && (
        <AddAgreement
          reference={reference}
          onClose={() => setOpen(false)}
          onAdded={() => {
            setOpen(false);
            onAdded();
          }}
        />
      )}
    </>
  );
}

function AddAgreement({
  reference,
  onClose,
  onAdded,
}: {
  reference: PlacementReference;
  onClose: () => void;
  onAdded: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [scan, setScan] = useState<Scan | null>(null);
  const [form, setForm] = useState<Form>(blank);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState<FormError | null>(null);
  const [confirming, setConfirming] = useState(false);

  async function read(chosen: File) {
    setError(null);
    setScan(null);
    if (!isPdf(chosen)) {
      setFile(null);
      setError({ message: "The agreement must be a PDF file.", fields: {} });
      return;
    }
    if (chosen.size > 10 * 1024 * 1024) {
      setFile(null);
      setError({ message: "Choose a PDF no larger than 10 MB.", fields: {} });
      return;
    }
    setFile(chosen);
    setBusy("Reading the agreement…");
    try {
      const payload = new FormData();
      payload.set("file", chosen);
      const result = await upload<{ data: Scan }>("/moas/scan", payload);
      setScan(result.data);
      setForm({
        ...blank,
        host_establishment_id: result.data.host_establishment_id
          ? String(result.data.host_establishment_id)
          : "",
        reference_number: result.data.reference_number ?? "",
        effective_on: result.data.effective_on ?? "",
        expires_on: result.data.expires_on ?? "",
        status: result.data.status,
        // The PDF did not say the program, but you only have one: it is that one.
        program_ids:
          result.data.program_ids.length === 0 && reference.programs.length === 1
            ? [reference.programs[0]!.id]
            : result.data.program_ids,
      });
    } catch (cause) {
      setError(toFormError(cause, "Could not read the PDF. Fill in the details below."));
      setScan({
        text_found: false,
        reference_number: null,
        company: null,
        host_establishment_id: null,
        effective_on: null,
        expires_on: null,
        program_ids: [],
        status: "draft",
        duplicate_reference: false,
      });
    } finally {
      setBusy("");
    }
  }

  const host = reference.hosts.find((h) => String(h.id) === form.host_establishment_id);
  const missing: string[] = [];
  if (!form.reference_number.trim()) missing.push("the reference (MOA No.)");
  if (!form.host_establishment_id) missing.push("the company");
  if (form.program_ids.length === 0) missing.push("at least one program");
  if (form.status === "active" && (!form.effective_on || !form.expires_on))
    missing.push("the effective and expiry dates");
  if (form.effective_on && form.expires_on && form.expires_on < form.effective_on)
    missing.push("an expiry date after the effective date");
  const set = (key: keyof Form, value: string) => setForm((f) => ({ ...f, [key]: value }));

  async function save() {
    if (!file) return;
    setBusy("Saving…");
    setError(null);
    try {
      const payload = new FormData();
      payload.set("file", file);
      payload.set("host_establishment_id", form.host_establishment_id);
      payload.set("reference_number", form.reference_number.trim());
      payload.set("status", form.status);
      if (form.effective_on) payload.set("effective_on", form.effective_on);
      if (form.expires_on) payload.set("expires_on", form.expires_on);
      if (form.notes.trim()) payload.set("notes", form.notes.trim());
      for (const id of form.program_ids) payload.append("program_ids[]", String(id));
      const saved = await upload<{ waiting_for_dean?: boolean }>("/moas", payload);
      toast.success(
        saved.waiting_for_dean
          ? `Agreement ${form.reference_number.trim()} added and sent to the Dean. It becomes Active when the Dean approves it.`
          : `Agreement ${form.reference_number.trim()} added`,
      );
      onAdded();
    } catch (cause) {
      setConfirming(false);
      setError(toFormError(cause, "Could not add the agreement. Please check the details."));
    } finally {
      setBusy("");
    }
  }

  return (
    <>
      <Modal
        open
        onClose={onClose}
        dismissible={!busy}
        size="lg"
        title="Add Memorandum of Agreement"
        description="Upload the signed agreement (PDF). Its details are read from the file; check them, then add."
        footer={
          <>
            <Button variant="outline" disabled={!!busy} onClick={onClose}>
              Cancel
            </Button>
            <Button
              disabled={!!busy || !file || !scan || missing.length > 0}
              onClick={() => setConfirming(true)}
            >
              Review and add
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed border-border p-5 text-center hover:bg-muted/40">
            {file ? (
              <FileText size={22} aria-hidden="true" className="text-brand" />
            ) : (
              <ScanSearch size={22} aria-hidden="true" className="text-muted-foreground" />
            )}
            <span className="text-sm font-medium">
              {file ? file.name : "Choose the agreement PDF"}
            </span>
            <span className="text-xs text-muted-foreground">
              {file ? "Click to choose another file" : "PDF only, up to 10 MB"}
            </span>
            <input
              type="file"
              accept=".pdf,application/pdf"
              className="sr-only"
              disabled={!!busy}
              onChange={(event) => {
                const chosen = event.target.files?.[0];
                event.target.value = "";
                if (chosen) void read(chosen);
              }}
            />
          </label>
          {busy && (
            <p role="status" className="text-sm">
              {busy}
            </p>
          )}
          {error && (
            <p role="alert" className="rounded-lg bg-brand-soft px-3 py-2 text-sm">
              {error.message}
            </p>
          )}
          {scan && (
            <>
              <p className="rounded-lg bg-muted/40 px-3 py-2 text-sm">
                {!scan.text_found
                  ? "No text could be read from this PDF (it may be a scanned picture). Please type the details."
                  : `Read from the PDF: ${
                      [
                        scan.reference_number && "reference",
                        scan.host_establishment_id && "company",
                        scan.program_ids.length && "program",
                        scan.effective_on && "effective date",
                        scan.expires_on && "expiry date",
                      ]
                        .filter(Boolean)
                        .join(", ") || "nothing"
                    }. Check them below.`}
                {scan.company && !scan.host_establishment_id
                  ? ` The PDF names "${scan.company}", which is not in your companies list: choose the company, or add it under Host establishments first.`
                  : ""}
                {scan.text_found && !scan.reference_number
                  ? " The PDF has no MOA No., so type it from your records."
                  : ""}
              </p>
              {scan.dates_month_only && (
                <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
                  The PDF gives only the month and year of the dates, so the day was set to the 1st.
                  Change the day if your records say otherwise.
                </p>
              )}
              {scan.existing_agreement && !scan.duplicate_reference && (
                <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
                  This company already has agreement {scan.existing_agreement.reference_number} (
                  {scan.existing_agreement.status}
                  {scan.existing_agreement.expires_on
                    ? `, until ${scan.existing_agreement.expires_on}`
                    : ""}
                  ). If this PDF is the same agreement, open that one and use Edit agreement to
                  replace its file instead.
                </p>
              )}
              {scan.duplicate_reference && (
                <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
                  An agreement with the reference {scan.reference_number} is already recorded. Open
                  that one and use Edit agreement to replace its file instead.
                </p>
              )}
              <FormGrid>
                <FormField label="Reference (MOA No.)" required>
                  <input
                    className={inputClass}
                    value={form.reference_number}
                    onChange={(e) => set("reference_number", e.target.value)}
                  />
                </FormField>
                <FormField label="Company" required>
                  <Select
                    className={inputClass}
                    value={form.host_establishment_id}
                    onChange={(e) => set("host_establishment_id", e.target.value)}
                  >
                    <option value="">Choose the company</option>
                    {reference.hosts.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.name}
                      </option>
                    ))}
                  </Select>
                </FormField>
                <FormField label="Effective date" required={form.status === "active"}>
                  <input
                    type="date"
                    className={inputClass}
                    value={form.effective_on}
                    onChange={(e) => set("effective_on", e.target.value)}
                  />
                </FormField>
                <FormField label="Expiry date" required={form.status === "active"}>
                  <input
                    type="date"
                    className={inputClass}
                    value={form.expires_on}
                    onChange={(e) => set("expires_on", e.target.value)}
                  />
                </FormField>
                <FormField label="Status">
                  <Select
                    className={inputClass}
                    value={form.status}
                    onChange={(e) => set("status", e.target.value)}
                  >
                    {Object.entries(STATUS_LABEL).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </Select>
                </FormField>
                {reference.programs.length > 1 && (
                  <fieldset className="border-0 p-0">
                    <legend className="mb-1.5 text-sm font-medium">
                      Programs covered <span className="text-brand">*</span>
                    </legend>
                    <div className="flex flex-wrap gap-3">
                      {reference.programs.map((p) => (
                        <label key={p.id} className="flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={form.program_ids.includes(p.id)}
                            onChange={(e) =>
                              setForm((f) => ({
                                ...f,
                                program_ids: e.target.checked
                                  ? [...f.program_ids, p.id]
                                  : f.program_ids.filter((id) => id !== p.id),
                              }))
                            }
                          />
                          {p.code}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}
              </FormGrid>
              {missing.length > 0 && (
                <p className="text-sm text-muted-foreground">Still needed: {missing.join(", ")}.</p>
              )}
            </>
          )}
        </div>
      </Modal>
      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        dismissible={!busy}
        size="lg"
        title="This is the agreement info. Are you sure you want to add it?"
        description="Nothing is saved until you press Yes, add agreement."
        footer={
          <>
            <Button variant="outline" disabled={!!busy} onClick={() => setConfirming(false)}>
              No, go back
            </Button>
            <Button disabled={!!busy} onClick={() => void save()}>
              {busy ? "Saving…" : "Yes, add agreement"}
            </Button>
          </>
        }
      >
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Reference</th>
                <th className="px-3 py-2 font-medium">Company</th>
                <th className="px-3 py-2 font-medium">Effective / expiry</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Document</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-t border-border align-top">
                <td className="px-3 py-2 font-medium whitespace-nowrap">{form.reference_number}</td>
                <td className="px-3 py-2">
                  {host?.name ?? "—"}
                  <p className="text-xs text-muted-foreground">
                    {reference.programs
                      .filter((p) => form.program_ids.includes(p.id))
                      .map((p) => p.code)
                      .join(", ")}
                  </p>
                </td>
                <td className="px-3 py-2 whitespace-nowrap">
                  {nice(form.effective_on)} – {nice(form.expires_on)}
                </td>
                <td className="px-3 py-2">
                  <Pill tone={form.status === "active" ? "success" : "muted"}>
                    {STATUS_LABEL[form.status] ?? form.status}
                  </Pill>
                </td>
                <td className="px-3 py-2 break-all">{file?.name}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Modal>
    </>
  );
}
