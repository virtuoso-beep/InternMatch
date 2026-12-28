import { capitalizeName } from "@/lib/personName";
import { useEffect, useMemo, useState } from "react";
import { UserPlus } from "lucide-react";
import { toast } from "sonner";
import { api, mutate } from "@/lib/api";
import { Button, FormField, FormGrid, FormModal } from "./ui";
import { Select } from "./Select";
import { inputClass, selectClass, toFormError, type FormError } from "./formUtils";
import { useIncludeSynthetic } from "./useIncludeSynthetic";
import { SemesterForm, SemesterManagerDialog } from "./SemesterManagement";

type Term = {
  id: number;
  name: string;
  label?: string;
  label_with_dates?: string;
  is_active?: boolean;
  is_synthetic?: boolean;
};
type Reference = {
  programs: { id: number; code: string }[];
  terms: Term[];
  program_terms?: { program_id: number; academic_term_id: number; is_active?: boolean }[];
};

const empty = {
  student_id: "",
  first_name: "",
  middle_name: "",
  last_name: "",
  email: "",
  year_level: "4",
  student_address: "",
};
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Names: letters (also ñ, é...), spaces, hyphen, apostrophe and period. Digits and symbols are dropped as typed. */
const onlyName = (text: string) =>
  capitalizeName(text.replace(/[^\p{L}\s.'-]/gu, "").replace(/\s{2,}/g, " "));
const onlyDigits = (text: string) => text.replace(/\D/g, "");
/** Middle initial: one letter, capitalised, with a period ("e" becomes "E."). */
const onlyInitial = (text: string) => {
  const letter = text
    .replace(/[^\p{L}]/gu, "")
    .slice(0, 1)
    .toUpperCase();
  return letter ? `${letter}.` : "";
};
const termText = (t: Term) => t.label_with_dates ?? t.label ?? t.name;

/**
 * Student profiles → Add student: one student typed in by hand, checked and saved exactly like one row of the
 * student import. A new student receives the e-mail with the link to set their password.
 */
export function AddStudentButton({ onAdded }: { onAdded: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <UserPlus size={16} aria-hidden="true" />
        Add student
      </Button>
      {open && (
        <AddStudentDialog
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

function AddStudentDialog({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const [includeTest] = useIncludeSynthetic();
  const [reference, setReference] = useState<Reference | null>(null);
  const [program, setProgram] = useState("");
  const [term, setTerm] = useState("");
  const [value, setValue] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  // Semesters are added or managed right here (no separate page): a new one is picked straight away.
  const [semesterWindow, setSemesterWindow] = useState<"new" | "manage" | null>(null);
  const [reloads, setReloads] = useState(0);
  const [wanted, setWanted] = useState<string | null>(null);
  useEffect(() => {
    api<Reference>("/coordinator-imports/reference")
      .then((result) => {
        setReference(result);
        const first = result.programs[0];
        if (result.programs.length === 1 && first) setProgram((p) => p || String(first.id));
      })
      .catch((cause: Error) => setError({ message: cause.message, fields: {} }));
  }, [reloads]);

  // Every semester of the environment (the server sends test semesters only while Test data is on, real ones
  // otherwise), old or new with no year limit: open ones first; ended ones are marked.
  const terms = useMemo(() => {
    if (!reference) return [];
    const linked = new Set(
      (reference.program_terms ?? [])
        .filter((pt) => String(pt.program_id) === program)
        .map((pt) => pt.academic_term_id),
    );
    // A batch turned off in Semesters & batches takes no new students.
    const off = new Set(
      (reference.program_terms ?? [])
        .filter((pt) => String(pt.program_id) === program && pt.is_active === false)
        .map((pt) => pt.academic_term_id),
    );
    return [...reference.terms]
      .filter((t) => !off.has(t.id))
      .sort(
        (a, b) =>
          Number(Boolean(b.is_active)) - Number(Boolean(a.is_active)) ||
          Number(linked.has(b.id)) - Number(linked.has(a.id)),
      );
  }, [reference, program]);
  // Pick the first (the current semester) whenever the chosen one is no longer in the list; a semester just
  // added with + New semester is picked as soon as the reloaded list has it.
  useEffect(() => {
    if (wanted) {
      if (terms.some((t) => String(t.id) === wanted)) {
        setTerm(wanted);
        setWanted(null);
      }
      return;
    }
    if (!terms.some((t) => String(t.id) === term)) setTerm(terms[0] ? String(terms[0].id) : "");
  }, [terms, term, wanted]);

  const set =
    (key: keyof typeof empty, clean: (text: string) => string = (t) => t) =>
    (event: { target: { value: string } }) =>
      setValue((v) => ({ ...v, [key]: clean(event.target.value) }));

  // Checked while typing, so the button only works when everything needed is right.
  const problems: string[] = [];
  if (!program) problems.push("Choose the program.");
  if (!term) problems.push("Choose the term.");
  if (value.student_id.length !== 6) problems.push("Student ID needs exactly 6 digits.");
  if (!value.first_name.trim()) problems.push("Type the first name.");
  if (!value.last_name.trim()) problems.push("Type the last name.");
  if (!value.year_level || Number(value.year_level) < 1)
    problems.push("Type the year level (1 or higher).");
  if (value.email.trim() && !EMAIL.test(value.email.trim()))
    problems.push("The e-mail address is not complete (example: name@umindanao.edu.ph).");

  return (
    <FormModal
      open
      size="md"
      onClose={onClose}
      confirmDiscard={false}
      title="Add student"
      description="The student is enrolled in the chosen term. A new student gets an e-mail with a link to set their own password."
      submitLabel="Add student"
      busy={busy}
      submitDisabled={problems.length > 0}
      error={error}
      onSubmit={async () => {
        if (problems.length) return;
        setBusy(true);
        setError(null);
        try {
          const result = await mutate<{ status: string; activation_sent: boolean }>(
            "/students/manual" + (includeTest ? "?include_synthetic=1" : ""),
            {
              program_id: Number(program),
              academic_term_id: Number(term),
              student_id: value.student_id,
              first_name: value.first_name.trim(),
              middle_name: value.middle_name.trim() || null,
              last_name: value.last_name.trim(),
              year_level: Number(value.year_level),
              email: value.email.trim().toLowerCase() || null,
              student_address: value.student_address.trim() || null,
            },
          );
          toast.success(
            result.status === "successful"
              ? `Student added${result.activation_sent ? "; the activation e-mail was sent" : ""}`
              : "The student already had an account and is now enrolled in this term",
          );
          onAdded();
        } catch (cause) {
          setError(toFormError(cause, "Could not add the student. Please check the details."));
        } finally {
          setBusy(false);
        }
      }}
    >
      {!reference && !error && <p role="status">Loading programs and terms…</p>}
      <FormGrid>
        {reference && reference.programs.length > 1 && (
          <FormField label="Program" required>
            <Select
              name="program_id"
              className={selectClass}
              value={program}
              onChange={(e) => setProgram(e.target.value)}
            >
              <option value="">Choose a program</option>
              {reference.programs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code}
                </option>
              ))}
            </Select>
          </FormField>
        )}
        <FormField
          label="Term"
          className="sm:col-span-2"
          required
          helper={
            reference && terms.length === 0
              ? "No semester yet. Use + New semester."
              : "Any semester, old or current."
          }
        >
          <Select
            name="academic_term_id"
            className={selectClass}
            value={term}
            onChange={(e) => setTerm(e.target.value)}
          >
            {terms.length === 0 && <option value="">No semester</option>}
            {terms.map((t) => (
              <option key={t.id} value={t.id}>
                {termText(t)}
              </option>
            ))}
          </Select>
          <div className="mt-1.5 flex gap-4 text-sm">
            <button
              type="button"
              className="font-medium text-brand hover:underline"
              onClick={() => setSemesterWindow("new")}
            >
              + New semester
            </button>
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground hover:underline"
              onClick={() => setSemesterWindow("manage")}
            >
              Manage semesters
            </button>
          </div>
        </FormField>
        <FormField
          label="Student ID"
          required
          helper={`6 digits, for example 150123 (${value.student_id.length} of 6 typed).`}
        >
          <input
            name="student_id"
            required
            inputMode="numeric"
            pattern="\d{6}"
            maxLength={6}
            autoComplete="off"
            className={inputClass}
            value={value.student_id}
            onChange={set("student_id", onlyDigits)}
          />
        </FormField>
        <FormField
          label="Year level"
          required
          helper="Any year level, 1 and up (for example 4, 5 or 6)."
        >
          <input
            name="year_level"
            type="number"
            inputMode="numeric"
            min="1"
            required
            className={inputClass}
            value={value.year_level}
            onChange={set("year_level", onlyDigits)}
          />
        </FormField>
        <FormField label="First name" required>
          <input
            name="first_name"
            required
            maxLength={100}
            autoComplete="off"
            className={inputClass}
            value={value.first_name}
            onChange={set("first_name", onlyName)}
          />
        </FormField>
        <FormField label="Middle initial" helper="One letter, for example E.">
          <input
            name="middle_name"
            maxLength={2}
            autoComplete="off"
            className={inputClass}
            value={value.middle_name}
            onChange={(event) => {
              // Backspace on "E." clears the initial.
              const text = event.target.value;
              setValue((v) => ({
                ...v,
                middle_name: text.length < v.middle_name.length ? "" : onlyInitial(text),
              }));
            }}
          />
        </FormField>
        <FormField label="Last name" required>
          <input
            name="last_name"
            required
            maxLength={100}
            autoComplete="off"
            className={inputClass}
            value={value.last_name}
            onChange={set("last_name", onlyName)}
          />
        </FormField>
        <FormField
          label="E-mail"
          helper="Needed for a new student: the link to set the password goes here."
        >
          <input
            name="email"
            type="email"
            maxLength={255}
            autoComplete="off"
            className={inputClass}
            value={value.email}
            onChange={set("email", (t) => t.replace(/\s/g, ""))}
          />
        </FormField>
        <FormField label="Address">
          <input
            name="student_address"
            maxLength={255}
            className={inputClass}
            value={value.student_address}
            onChange={set("student_address")}
          />
        </FormField>
      </FormGrid>
      {problems.length > 0 && (
        <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
          <p className="font-medium">Before you can add the student:</p>
          <ul className="mt-1 list-disc pl-5 text-muted-foreground">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      {semesterWindow === "new" && (
        <SemesterForm
          semester={null}
          programs={[]}
          onClose={() => setSemesterWindow(null)}
          onSaved={(id) => {
            setSemesterWindow(null);
            setReloads((n) => n + 1);
            if (id) setWanted(String(id));
          }}
        />
      )}
      {semesterWindow === "manage" && (
        <SemesterManagerDialog
          onClose={() => {
            setSemesterWindow(null);
            setReloads((n) => n + 1);
          }}
        />
      )}
    </FormModal>
  );
}
