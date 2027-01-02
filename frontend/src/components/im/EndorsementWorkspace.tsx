import { capitalizeName } from "@/lib/personName";
import { useIncludeSynthetic } from "./useIncludeSynthetic";
import { termName, termWithDates } from "@/lib/term";
import { FilePreview } from "./FilePreview";
import { Select } from "./Select";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api, mutate, upload } from "@/lib/api";
import {
  Button,
  Card,
  CardTitle,
  ConfirmDialog,
  FormField,
  FormModal,
  Modal,
  Pill,
  ViewModal,
} from "./ui";
import { Paged } from "./Paged";
import { inputClass, toFormError, type FormError } from "./formUtils";

/**
 * Endorsement letters. The coordinator uploads the received letter once for the students placed at a host;
 * it completes the students' "Endorsement Letter" requirement. Deans see their programs' letters read-only;
 * host supervisors see which students were endorsed to their hosts (no file).
 */

type Student = {
  id: number;
  name: string;
  student_number: string;
  placed_here?: boolean;
  endorsed_here?: boolean;
};
export type Letter = {
  id: number;
  host: { id: number; name: string; city: string | null } | null;
  program: string;
  program_id?: number;
  term: { id: number; name: string; label?: string } | null;
  received_by?: string;
  received_on: string;
  dean_status?: "approved" | "pending" | "returned";
  file_name?: string | null;
  file_mime?: string | null;
  students: Student[];
};
type LetterScan = {
  text_found: boolean;
  student_ids: number[];
  found: {
    id: number;
    name: string;
    student_number: string;
    term_id: number;
    term_label: string;
  }[];
  suggested_term_id: number | null;
  unknown_student_ids: string[];
  letter_host: { id: number; name: string } | null;
};
type Options = {
  programs: { id: number; code: string }[];
  terms: { id: number; name: string; label?: string; is_active: boolean; is_synthetic?: boolean }[];
  program_id: number;
  academic_term_id: number;
  students: Student[];
  host_name?: string;
  not_listed?: { test_students: number; placed_elsewhere: number; in_test_terms: number };
  people?: { name: string; role: string }[];
};

const day = (value: string) =>
  new Date(value + "T00:00:00").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
const today = () => new Date().toLocaleDateString("en-CA");

function LetterDetails({
  letter,
  onClose,
  canOpenFile,
}: {
  letter: Letter;
  onClose: () => void;
  canOpenFile: boolean;
}) {
  return (
    <ViewModal
      open
      size="lg"
      onClose={onClose}
      title={`Endorsement letter · ${letter.host?.name ?? ""}`}
      description={`${letter.program} · ${letter.term?.name ?? ""}`}
    >
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        {letter.received_by && (
          <div>
            <dt className="text-muted-foreground">Received by</dt>
            <dd>{letter.received_by}</dd>
          </div>
        )}
        <div>
          <dt className="text-muted-foreground">Received on</dt>
          <dd>{day(letter.received_on)}</dd>
        </div>
      </dl>
      {canOpenFile && letter.file_name && (
        // The letter itself, previewed like the other requirements (Download is in the preview's header).
        <div className="mt-4">
          <FilePreview
            path={`/endorsements/${letter.id}/file`}
            fileName={letter.file_name}
            mimeType={letter.file_mime}
          />
        </div>
      )}
      <h3 className="mt-5 text-sm font-semibold">Endorsed students ({letter.students.length})</h3>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
        {letter.students.map((s) => (
          <li key={s.id}>
            {s.name} <span className="text-muted-foreground">({s.student_number})</span>
          </li>
        ))}
      </ol>
    </ViewModal>
  );
}

/**
 * Upload (new) or edit an endorsement letter. The letter is sent before placement: it can cover any enrolled
 * student of the program and term who is not placed at another company. Without a company (from the
 * Requirements page) the coordinator picks one first. `preselect` ticks students when the form opens.
 */
export function LetterForm({
  hostId: fixedHost,
  editing,
  onClose,
  onSaved,
  preselect = [],
}: {
  hostId?: number | undefined;
  editing: Letter | null;
  onClose: () => void;
  onSaved: () => void;
  preselect?: number[];
}) {
  const [includeSynthetic] = useIncludeSynthetic();
  const [hostId, setHostId] = useState<number | null>(fixedHost ?? editing?.host?.id ?? null);
  const [hosts, setHosts] = useState<{ id: number; name: string; city: string | null }[] | null>(
    null,
  );
  const [hostFind, setHostFind] = useState("");
  const [optionsError, setOptionsError] = useState("");
  const [options, setOptions] = useState<Options | null>(null);
  const [program, setProgram] = useState<number | null>(editing?.program_id ?? null);
  const [term, setTerm] = useState<number | null>(editing?.term?.id ?? null);
  const [checked, setChecked] = useState<Set<number>>(
    new Set(editing?.students.map((s) => s.id) ?? preselect),
  );
  // Students ticked by reading the letter (or already in it) are listed first, so they are easy to check.
  // Ticking by hand does not move rows around.
  const [onTop, setOnTop] = useState<Set<number>>(
    () => new Set(editing?.students.map((s) => s.id) ?? preselect),
  );
  const [find, setFind] = useState("");
  const [receivedBy, setReceivedBy] = useState(editing?.received_by ?? "");
  const [receivedOn, setReceivedOn] = useState(editing?.received_on ?? today());
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const [scanNote, setScanNote] = useState("");
  const [letterHost, setLetterHost] = useState<{ id: number; name: string } | null>(null);
  const [notOffered, setNotOffered] = useState<LetterScan["found"]>([]);
  // Students found in the letter, ticked as soon as the list of the right term (or company) has loaded.
  const pendingTicks = useRef<Set<number> | null>(null);
  // A letter chosen before the company, program and term have loaded: it is read as soon as they are ready.
  const [waitingFile, setWaitingFile] = useState<File | null>(null);
  const [confirming, setConfirming] = useState(false);
  // The chosen letter is read: the students it names are ticked (only students who can be endorsed here).
  async function readLetter(chosen: File) {
    setScanNote("");
    setLetterHost(null);
    setNotOffered([]);
    if (!hostId || !program || !term) {
      setWaitingFile(chosen);
      setScanNote("The letter will be read as soon as the student list has loaded…");
      return;
    }
    setWaitingFile(null);
    setScanNote("Reading the letter…");
    try {
      const form = new FormData();
      form.append("file", chosen);
      form.append("program_id", String(program));
      form.append("academic_term_id", String(term));
      const result = await upload<LetterScan>(
        `/hosts/${hostId}/endorsements/scan${includeSynthetic ? "?include_synthetic=1" : ""}`,
        form,
      );
      const plural = (n: number) => `${n} ${n === 1 ? "student" : "students"}`;
      const unknown = result.unknown_student_ids.length
        ? ` Not found in the system: Student ID ${result.unknown_student_ids.join(", ")}.`
        : "";
      if (result.letter_host) setLetterHost(result.letter_host);
      if (!result.text_found) {
        setScanNote(
          "Nothing could be read from this file (the picture may be blurred). Tick the students below.",
        );
      } else if (result.student_ids.length > 0) {
        setChecked(new Set(result.student_ids));
        setOnTop(new Set(result.student_ids));
        setNotOffered(result.found.filter((f) => !result.student_ids.includes(f.id)));
        setScanNote(
          `Found ${plural(result.student_ids.length)} named in the letter and ticked them below. Check the list before uploading.${unknown}`,
        );
      } else if (result.suggested_term_id) {
        // The letter's students are in another term: switch to it; they are ticked when its list arrives.
        const inTerm = result.found.filter((f) => f.term_id === result.suggested_term_id);
        pendingTicks.current = new Set(inTerm.map((f) => f.id));
        setTerm(result.suggested_term_id);
        setScanNote(
          `The ${plural(inTerm.length)} named in the letter are in ${inTerm[0]?.term_label ?? "another term"}. The term was changed to it and they are ticked below.${unknown}`,
        );
      } else if (result.found.length > 0) {
        setNotOffered(result.found);
        setScanNote(
          `The letter names ${plural(result.found.length)}, but they cannot be endorsed to this company (see below).${unknown}`,
        );
      } else {
        setScanNote(
          `No student of this program is named in the letter. Check the program, or tick the students yourself.${unknown}`,
        );
      }
    } catch {
      setScanNote("The letter could not be read. Tick the students below.");
    }
  }
  // Companies to choose from (only when the form was opened without one).
  useEffect(() => {
    if (fixedHost || editing) return;
    let active = true;
    (async () => {
      const all: { id: number; name: string; city: string | null }[] = [];
      for (let page = 1; page <= 20; page++) {
        const res = await api<{
          data: {
            id: number;
            name: string;
            city: string | null;
            is_synthetic?: boolean | number;
            is_active?: boolean | number;
          }[];
          last_page: number;
        }>(`/hosts?page=${page}`);
        // Letters are for real, active companies only (test companies are left out).
        all.push(...res.data.filter((h) => h.is_active !== false && h.is_active !== 0));
        if (page >= res.last_page) break;
      }
      if (active) setHosts(all);
    })().catch((cause: Error) => active && setError({ message: cause.message, fields: {} }));
    return () => {
      active = false;
    };
  }, [fixedHost, editing]);
  useEffect(() => {
    if (!hostId) return;
    let active = true;
    setOptions(null);
    setOptionsError("");
    const query = new URLSearchParams();
    if (program) query.set("program_id", String(program));
    if (term) query.set("academic_term_id", String(term));
    api<Options>(`/hosts/${hostId}/endorsement-options?${query}`)
      .then((value) => {
        if (!active) return;
        setOptions(value);
        setProgram(value.program_id);
        setTerm(value.academic_term_id);
        if (pendingTicks.current) {
          const want = pendingTicks.current;
          pendingTicks.current = null;
          const found = value.students.filter((x) => want.has(x.id)).map((x) => x.id);
          setChecked(new Set(found));
          setOnTop(new Set(found));
        }
        // Start with the company contact; the coordinator can pick someone else or type a name.
        const contact = value.people?.find((x) => x.role === "Company contact")?.name;
        if (contact) setReceivedBy((v) => v || contact);
      })
      .catch((cause: Error) => active && setOptionsError(cause.message));
    return () => {
      active = false;
    };
  }, [hostId, program, term]);
  useEffect(() => {
    if (waitingFile && options && hostId && program && term) void readLetter(waitingFile);
    // readLetter is recreated every render; the letter is read once, when the list is ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waitingFile, options, hostId, program, term]);
  const students = [
    ...(options?.students ?? []),
    ...(editing?.students.filter((s) => !options?.students.some((o) => o.id === s.id)) ?? []),
  ];
  const term_ = find.trim().toLowerCase();
  const shown = students
    .filter((s) => `${s.name} ${s.student_number}`.toLowerCase().includes(term_))
    .sort((a, b) => Number(onTop.has(b.id)) - Number(onTop.has(a.id)));
  const allShown = shown.length > 0 && shown.every((s) => checked.has(s.id));
  // Only students who are actually listed count (a pre-ticked student may not be offered for this term).
  const ticked = students.filter((s) => checked.has(s.id)).map((s) => s.id);
  const hostName =
    hosts?.find((h) => h.id === hostId)?.name ?? editing?.host?.name ?? options?.host_name ?? "";
  const pickingHost = !hostId;
  return (
    <>
      <FormModal
        open
        onClose={onClose}
        size="lg"
        title={editing ? "Edit endorsement letter" : "Upload endorsement letter"}
        description={
          pickingHost
            ? "First choose the company the letter is addressed to."
            : `Letter to ${hostName || "the company"}. Tick every student it endorses. After the Dean approves the letter, their Endorsement Letter becomes Completed.`
        }
        submitLabel={
          editing
            ? "Save changes"
            : `Upload letter for ${ticked.length} ${ticked.length === 1 ? "student" : "students"}`
        }
        busy={busy}
        error={error}
        submitDisabled={
          pickingHost ||
          !options ||
          ticked.length === 0 ||
          (!editing && !file) ||
          !receivedBy.trim()
        }
        onSubmit={() => {
          if (!program || !term || !hostId) return;
          setError(null);
          setConfirming(true);
        }}
      >
        {formBody()}
      </FormModal>
      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        dismissible={!busy}
        size="lg"
        title={`Are you sure you want to endorse these ${ticked.length} ${ticked.length === 1 ? "student" : "students"}?`}
        description={`Letter to ${hostName || "the company"}${file ? ` (${file.name})` : ""}, received by ${receivedBy.trim()} on ${day(receivedOn)}. It goes to the Dean first. After the Dean approves it, their Endorsement Letter requirement becomes Completed.`}
        footer={
          <>
            <Button variant="outline" disabled={busy} onClick={() => setConfirming(false)}>
              No, go back
            </Button>
            <Button disabled={busy} onClick={() => void save()}>
              {busy
                ? "Saving…"
                : editing
                  ? "Yes, save changes"
                  : `Yes, upload for ${ticked.length}`}
            </Button>
          </>
        }
      >
        <Paged items={students.filter((st) => checked.has(st.id))} noun="students" perPage={8}>
          {(page) => (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Student</th>
                    <th className="px-3 py-2 font-medium">Student ID</th>
                    <th className="px-3 py-2 font-medium">Placement</th>
                  </tr>
                </thead>
                <tbody>
                  {page.map((st) => (
                    <tr key={st.id} className="border-t border-border">
                      <td className="px-3 py-2 font-medium">{st.name}</td>
                      <td className="px-3 py-2 tabular-nums">{st.student_number}</td>
                      <td className="px-3 py-2">
                        {st.placed_here ? (
                          <Pill tone="info">Placed here</Pill>
                        ) : (
                          <span className="text-muted-foreground">Not placed yet</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Paged>
      </Modal>
    </>
  );

  async function save() {
    if (!program || !term || !hostId) return;
    setBusy(true);
    setError(null);
    const form = new FormData();
    if (!editing) {
      form.append("program_id", String(program));
      form.append("academic_term_id", String(term));
    }
    if (file) form.append("file", file);
    form.append("received_by", receivedBy.trim());
    form.append("received_on", receivedOn);
    ticked.forEach((id) => form.append("student_enrollment_ids[]", String(id)));
    try {
      // Saving does not carry "Include test data" by itself: send it, so test students can be saved.
      const testData = includeSynthetic ? "?include_synthetic=1" : "";
      await upload(
        (editing ? `/endorsements/${editing.id}/update` : `/hosts/${hostId}/endorsements`) +
          testData,
        form,
      );
      toast.success(
        editing
          ? "Endorsement letter updated"
          : "Endorsement letter uploaded. It is waiting for the Dean; the students' Endorsement Letter becomes Completed after the Dean approves it.",
      );
      setConfirming(false);
      onSaved();
    } catch (cause) {
      setConfirming(false);
      setError(toFormError(cause, "Could not save the letter. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  function formBody() {
    return (
      <>
        {pickingHost ? (
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Company</legend>
            <input
              type="search"
              aria-label="Find a company"
              placeholder="Find a company"
              className={inputClass + " mb-2"}
              value={hostFind}
              onChange={(e) => setHostFind(e.target.value)}
            />
            {!hosts ? (
              <p className="text-sm text-muted-foreground">Loading companies…</p>
            ) : (
              <ul className="max-h-80 divide-y overflow-y-auto rounded-lg border">
                {hosts
                  .filter((h) =>
                    `${h.name} ${h.city ?? ""}`
                      .toLowerCase()
                      .includes(hostFind.trim().toLowerCase()),
                  )
                  .map((h) => (
                    <li key={h.id}>
                      <button
                        type="button"
                        className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left text-sm hover:bg-muted/50"
                        onClick={() => setHostId(h.id)}
                      >
                        <span className="font-medium">{h.name}</span>
                        <span className="text-xs text-muted-foreground">{h.city}</span>
                      </button>
                    </li>
                  ))}
                {hosts.length === 0 && (
                  <li className="p-3 text-sm text-muted-foreground">
                    No company yet. Add one in Host Establishments first.
                  </li>
                )}
              </ul>
            )}
          </fieldset>
        ) : (
          <>
            {!fixedHost && !editing && (
              <p className="mb-3 flex items-center justify-between gap-3 rounded-lg bg-muted/40 px-3 py-2 text-sm">
                <span>
                  Company: <strong>{hostName}</strong>
                </span>
                <button
                  type="button"
                  className="text-xs font-semibold text-brand hover:underline"
                  onClick={() => {
                    setHostId(null);
                    setOptions(null);
                  }}
                >
                  Change company
                </button>
              </p>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              {options && options.programs.length > 1 && !editing && (
                <FormField label="Program" required>
                  <Select
                    className={inputClass}
                    value={program ?? ""}
                    onChange={(e) => setProgram(Number(e.target.value))}
                  >
                    {options.programs.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code}
                      </option>
                    ))}
                  </Select>
                </FormField>
              )}
              <FormField label="Term" required>
                <Select
                  className={inputClass}
                  value={term ?? ""}
                  disabled={!!editing}
                  onChange={(e) => setTerm(Number(e.target.value))}
                >
                  {(
                    options?.terms ?? (editing?.term ? [{ ...editing.term, is_active: true }] : [])
                  ).map((t) => (
                    <option key={t.id} value={t.id}>
                      {termWithDates(t)}
                      {t.is_active ? "" : " (closed)"}
                      {"is_synthetic" in t && t.is_synthetic ? " · test data" : ""}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField
                label={editing ? "Replace file (optional)" : "Letter file"}
                required={!editing}
                helper="PDF, Word (.docx), JPG or PNG, up to 10 MB. Scanned letters and photos are read too."
              >
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,.docx"
                  className="mt-1 block text-sm"
                  onChange={(e) => {
                    const chosen = e.target.files?.[0] ?? null;
                    setFile(chosen);
                    if (chosen) void readLetter(chosen);
                  }}
                />
                {scanNote && (
                  <p role="status" className="mt-2 rounded-lg bg-info-soft px-3 py-2 text-sm">
                    {scanNote}
                  </p>
                )}
                {letterHost && (
                  <div className="mt-2 rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
                    <p>
                      This letter is addressed to{" "}
                      <span className="font-semibold">{letterHost.name}</span>, not{" "}
                      {hostName || "this company"}.
                    </p>
                    {!editing && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="mt-2"
                        onClick={() => {
                          pendingTicks.current = new Set([
                            ...checked,
                            ...notOffered.map((f) => f.id),
                          ]);
                          setHostId(letterHost.id);
                          setScanNote(
                            pendingTicks.current.size > 0
                              ? `Changed the company to ${letterHost.name}; the students named in the letter are ticked below.`
                              : `Changed the company to ${letterHost.name}. ${scanNote}`,
                          );
                          setLetterHost(null);
                          setNotOffered([]);
                        }}
                      >
                        Switch to {letterHost.name}
                      </Button>
                    )}
                  </div>
                )}
                {notOffered.length > 0 && (
                  <div className="mt-2 rounded-lg border border-border px-3 py-2 text-sm">
                    <p className="font-medium">Named in the letter but not in this list:</p>
                    <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                      {notOffered.map((f) => (
                        <li key={f.id}>
                          {f.name} ({f.student_number}) · {f.term_label}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1 text-xs text-muted-foreground">
                      They may be in another term, or placed at another company.
                    </p>
                  </div>
                )}
              </FormField>
              <FormField
                label="Received by"
                required
                helper={
                  options?.people?.length
                    ? "Pick a name below or type another."
                    : "Type the name of the person at the company who received it."
                }
              >
                <input
                  className={inputClass}
                  value={receivedBy}
                  maxLength={255}
                  placeholder="Name of the person who received the letter"
                  onChange={(e) => setReceivedBy(capitalizeName(e.target.value))}
                />
                {!!options?.people?.length && (
                  <div className="mt-2 flex flex-wrap gap-1.5" aria-label="People at this company">
                    {options.people.map((person) => (
                      <button
                        key={person.name}
                        type="button"
                        onClick={() => setReceivedBy(person.name)}
                        className={`rounded-full border px-2.5 py-1 text-xs ${receivedBy === person.name ? "border-brand bg-brand-solid text-brand-solid-foreground" : "border-input bg-card hover:bg-muted"}`}
                      >
                        {person.name}{" "}
                        <span
                          className={
                            receivedBy === person.name ? "opacity-80" : "text-muted-foreground"
                          }
                        >
                          · {person.role}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </FormField>
              <FormField label="Received date" required>
                <input
                  type="date"
                  className={inputClass}
                  value={receivedOn}
                  max={today()}
                  onChange={(e) => setReceivedOn(e.target.value)}
                />
              </FormField>
            </div>
            <fieldset className="mt-4">
              <legend className="text-sm font-medium">
                Students in this letter ({ticked.length} ticked)
              </legend>
              {/* Why nothing is ticked, right where the coordinator is looking. */}
              {file && scanNote && ticked.length === 0 && !scanNote.startsWith("Reading") && (
                <p
                  role="status"
                  className="mt-2 rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn"
                >
                  {scanNote}
                </p>
              )}
              {optionsError ? (
                <div className="mt-2 rounded-lg border border-warn/40 bg-warn-soft p-3 text-sm">
                  <p className="font-semibold">The students could not be loaded.</p>
                  <p className="mt-1">{optionsError}</p>
                  {!fixedHost && !editing && (
                    <button
                      type="button"
                      className="mt-2 text-xs font-semibold text-brand hover:underline"
                      onClick={() => {
                        setHostId(null);
                        setOptionsError("");
                      }}
                    >
                      Choose another company
                    </button>
                  )}
                </div>
              ) : !options ? (
                <p className="mt-2 text-sm text-muted-foreground">Loading students…</p>
              ) : students.length === 0 ? (
                <div className="mt-2 rounded-lg border border-warn/40 bg-warn-soft p-3 text-sm">
                  <p className="font-semibold">No student to endorse for this term.</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5">
                    {options.not_listed?.test_students ? (
                      <li>
                        {options.not_listed.test_students} students in this term are test data.
                        Letters are only for real students.
                      </li>
                    ) : null}
                    {options.not_listed?.placed_elsewhere ? (
                      <li>
                        {options.not_listed.placed_elsewhere} students are already placed at another
                        company.
                      </li>
                    ) : null}
                    {options.not_listed?.in_test_terms ? (
                      <li>
                        {options.not_listed.in_test_terms} students of this program are in a test
                        term, which is not offered here. They appear once real students are imported
                        into a real term.
                      </li>
                    ) : null}
                    {!options.not_listed?.test_students &&
                      !options.not_listed?.placed_elsewhere &&
                      !options.not_listed?.in_test_terms && (
                        <li>
                          No student of this program is enrolled in this term yet. Try another term.
                        </li>
                      )}
                  </ul>
                </div>
              ) : (
                <>
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    <input
                      type="search"
                      aria-label="Find a student"
                      placeholder="Find a student"
                      className={inputClass + " min-w-48 flex-1"}
                      value={find}
                      onChange={(e) => setFind(e.target.value)}
                    />
                    <label className="flex items-center gap-2 text-sm font-medium">
                      <input
                        type="checkbox"
                        className="size-4 accent-[var(--brand)]"
                        checked={allShown}
                        onChange={() =>
                          setChecked((old) => {
                            const next = new Set(old);
                            for (const s of shown) {
                              if (allShown) next.delete(s.id);
                              else next.add(s.id);
                            }
                            return next;
                          })
                        }
                      />
                      Select all{find ? " found" : ""} ({shown.length})
                    </label>
                  </div>
                  <ul className="mt-2 max-h-64 divide-y overflow-y-auto rounded-lg border">
                    {shown.map((s) => (
                      <li key={s.id}>
                        <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-muted/50">
                          <input
                            type="checkbox"
                            className="size-4 accent-[var(--brand)]"
                            checked={checked.has(s.id)}
                            onChange={() =>
                              setChecked((old) => {
                                const next = new Set(old);
                                if (next.has(s.id)) next.delete(s.id);
                                else next.add(s.id);
                                return next;
                              })
                            }
                          />
                          <span className="min-w-0 flex-1">
                            {s.name}{" "}
                            <span className="text-muted-foreground">({s.student_number})</span>
                          </span>
                          {s.endorsed_here && <Pill tone="success">Has a letter here</Pill>}
                          {s.placed_here && <Pill tone="info">Placed here</Pill>}
                        </label>
                      </li>
                    ))}
                    {shown.length === 0 && (
                      <li className="p-3 text-sm text-muted-foreground">No student matches.</li>
                    )}
                  </ul>
                </>
              )}
            </fieldset>
          </>
        )}
      </>
    );
  }
}

/** Coordinator: the "Endorsements" section of a host's page. */
export function HostEndorsements({ hostId }: { hostId: number }) {
  const [letters, setLetters] = useState<Letter[] | null>(null);
  const [revision, setRevision] = useState(0);
  const [form, setForm] = useState<Letter | "new" | null>(null);
  const [viewing, setViewing] = useState<Letter | null>(null);
  const [deleting, setDeleting] = useState<Letter | null>(null);
  const [deleteError, setDeleteError] = useState("");
  useEffect(() => {
    let active = true;
    api<{ data: Letter[] }>(`/hosts/${hostId}/endorsements`)
      .then((r) => active && setLetters(r.data))
      .catch(() => active && setLetters([]));
    return () => {
      active = false;
    };
  }, [hostId, revision]);
  return (
    <Card>
      <CardTitle
        right={
          <Button size="sm" variant="outline" onClick={() => setForm("new")}>
            Upload endorsement letter
          </Button>
        }
      >
        Endorsements
      </CardTitle>
      {!letters ? (
        <p className="mt-3 text-sm text-muted-foreground">Loading…</p>
      ) : letters.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          No endorsement letter uploaded yet. Students placed here show the requirement as not yet
          submitted.
        </p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="py-2 pr-3">Term</th>
                <th className="py-2 pr-3">Students</th>
                <th className="py-2 pr-3">Received</th>
                <th className="py-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {letters.map((letter) => (
                <tr key={letter.id} className="border-t">
                  <td className="py-2 pr-3">
                    {termName(letter.term)}{" "}
                    <span className="text-muted-foreground">· {letter.program}</span>
                  </td>
                  <td className="py-2 pr-3">{letter.students.length}</td>
                  <td className="py-2 pr-3">{day(letter.received_on)}</td>
                  <td className="py-2">
                    <div className="flex gap-1">
                      <Button size="sm" variant="outline" onClick={() => setViewing(letter)}>
                        View
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setForm(letter)}>
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setDeleteError("");
                          setDeleting(letter);
                        }}
                      >
                        Delete
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {form && (
        <LetterForm
          hostId={hostId}
          editing={form === "new" ? null : form}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null);
            setRevision((v) => v + 1);
          }}
        />
      )}
      {viewing && <LetterDetails letter={viewing} canOpenFile onClose={() => setViewing(null)} />}
      {deleting && (
        <ConfirmDialog
          open
          title="Delete this endorsement letter?"
          description={`The ${deleting.students.length} students it covers will show the Endorsement Letter requirement as not yet submitted again. The file is removed.`}
          confirmLabel="Delete letter"
          error={deleteError || undefined}
          onCancel={() => setDeleting(null)}
          onConfirm={async () => {
            try {
              await mutate(`/endorsements/${deleting.id}`, undefined, "DELETE");
              toast.success("Endorsement letter deleted");
              setDeleting(null);
              setRevision((v) => v + 1);
            } catch (cause) {
              setDeleteError(toFormError(cause, "Could not delete the letter.").message);
            }
          }}
        />
      )}
    </Card>
  );
}

/** Host supervisor: students endorsed to this host (names and terms only, no file). */
export function EndorsedStudents({ hostId }: { hostId: number }) {
  const [letters, setLetters] = useState<Letter[] | null>(null);
  useEffect(() => {
    let active = true;
    api<{ data: Letter[] }>("/endorsed-students")
      .then((r) => active && setLetters(r.data.filter((l) => l.host?.id === hostId)))
      .catch(() => active && setLetters([]));
    return () => {
      active = false;
    };
  }, [hostId]);
  if (!letters) return null;
  return (
    <Card>
      <CardTitle>Endorsed students</CardTitle>
      {letters.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          No students have been endorsed to this establishment yet.
        </p>
      ) : (
        letters.map((letter) => (
          <div key={letter.id} className="mt-3 border-t pt-3 first:border-t-0 first:pt-0">
            <p className="text-sm font-medium">
              {termName(letter.term)} · {letter.program}{" "}
              {letter.dean_status === "pending" ? (
                <Pill tone="info">Waiting for the Dean</Pill>
              ) : letter.dean_status === "returned" ? (
                <Pill tone="warn">Returned by the Dean</Pill>
              ) : (
                <Pill tone="success">Received</Pill>
              )}
            </p>
            <ol className="mt-2 list-decimal space-y-0.5 pl-5 text-sm">
              {letter.students.map((s) => (
                <li key={s.id}>{s.name}</li>
              ))}
            </ol>
          </div>
        ))
      )}
    </Card>
  );
}

/** Dean: endorsement letters of her programs, read-only. */
export function DeanEndorsements() {
  const [letters, setLetters] = useState<Letter[] | null>(null);
  const [viewing, setViewing] = useState<Letter | null>(null);
  useEffect(() => {
    let active = true;
    api<{ data: Letter[] }>("/endorsements")
      .then((r) => active && setLetters(r.data))
      .catch(() => active && setLetters([]));
    return () => {
      active = false;
    };
  }, []);
  if (!letters) return null;
  return (
    <Card className="mt-6">
      <CardTitle right={<span className="text-sm text-muted-foreground">{letters.length}</span>}>
        Endorsement letters
      </CardTitle>
      {letters.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          No endorsement letters have been uploaded yet.
        </p>
      ) : (
        <Paged items={letters} noun="letters">
          {(shown) => (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-3">Host</th>
                    <th className="py-2 pr-3">Program and term</th>
                    <th className="py-2 pr-3">Students</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2" />
                  </tr>
                </thead>
                <tbody>
                  {shown.map((letter) => (
                    <tr key={letter.id} className="border-t">
                      <td className="py-2 pr-3">{letter.host?.name}</td>
                      <td className="py-2 pr-3">
                        {letter.program} · {termName(letter.term)}
                      </td>
                      <td className="py-2 pr-3">{letter.students.length}</td>
                      <td className="py-2 pr-3">
                        {letter.dean_status === "pending" ? (
                          <Pill tone="info">Waiting for the Dean</Pill>
                        ) : letter.dean_status === "returned" ? (
                          <Pill tone="warn">Returned by the Dean</Pill>
                        ) : (
                          <Pill tone="success">Received</Pill>
                        )}{" "}
                        <span className="text-muted-foreground">{day(letter.received_on)}</span>
                      </td>
                      <td className="py-2 text-right">
                        <Button size="sm" variant="outline" onClick={() => setViewing(letter)}>
                          View
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Paged>
      )}
      {viewing && <LetterDetails letter={viewing} canOpenFile onClose={() => setViewing(null)} />}
    </Card>
  );
}
