import { useSimpleLook } from "./look";
import { useTermChoice } from "./useSemester";
import { termName, termWithDates } from "@/lib/term";
import { FilePreview } from "./FilePreview";
import { TermSlot, TermTabs } from "./TermBar";
import { useIncludeSynthetic } from "./useIncludeSynthetic";
import { Select } from "./Select";
import { Fragment, useEffect, useRef, useState } from "react";
import { Download, Plus, Upload } from "lucide-react";
import { toast } from "sonner";
import { ConfirmButton, ReasonButton } from "./actions";
import { prefetchList, useListQuery } from "@/lib/listQuery";
import { api, mutate, upload } from "@/lib/api";
import { withSynthetic } from "@/lib/synthetic";
import { useSessionUser } from "./SessionGuard";
import {
  Button,
  Card,
  CardTitle,
  ConfirmDialog,
  cx,
  FilterTabs,
  ListToolbar,
  FormField,
  FormGrid,
  FormModal,
  PageHeader,
  Pill,
  ViewModal,
  ListPager,
} from "./ui";
import { inputClass, toFormError, type FormError } from "./formUtils";
import { LetterForm } from "./EndorsementWorkspace";
import { MoreMenu } from "./MoreMenu";

/** Requirement also met by the approved weekly reports of a finished internship (server: WeeklyReports). */
const WEEKLY_REPORT = "dae-req-003";
type Requirement = {
  id: number;
  is_required: boolean;
  due_at: string | null;
  scheduled_on: string | null;
  requirement_type: {
    code?: string;
    name: string;
    kind: "document" | "event";
    /** The endorsement letter: uploaded once by the coordinator for the group, never by the student. */
    coordinator_provided?: boolean;
  };
};
type Attendance = {
  id: number;
  program_term_requirement_id: number;
  attended_on: string;
  confirmed_at: string | null;
};
type RequirementData = {
  requirements: Requirement[];
  submissions: Submission[];
  attendances: Attendance[];
  /** The endorsement letter covering this student, if the coordinator has uploaded one. */
  endorsement?: {
    id: number;
    received_on: string;
    file_name?: string | null;
    file_mime?: string | null;
  } | null;
  /** Received date of a letter the coordinator uploaded that is still waiting for the Dean. */
  endorsement_waiting_on?: string | null;
  /** Date of the last weekly report, once the internship is finished and every report is approved. */
  weekly_reports_done_on?: string | null;
};
type Submission = {
  id: number;
  program_term_requirement_id: number;
  status: string;
  revision: number;
  submitted_at?: string | null;
  document: { original_name: string; mime_type?: string | null };
  reviews: { comments: string | null }[];
};
type Enrollment = {
  id: number;
  student_id: number;
  program_term: {
    program: { code: string };
    academic_term: { name: string; starts_on?: string | null };
  };
  term_label?: string | null;
  term_ended?: boolean;
  moved_to_term?: string | null;
  moved_from_term?: string | null;
  student?: { student_number: string; user: { name: string } };
};
export function RequirementWorkspace() {
  const user = useSessionUser();
  const [enrollments, setEnrollments] = useState<Enrollment[] | null>(null);
  const [error, setError] = useState("");
  const isStudent = user.role === "student";
  // The term choice lives in the page header (left: the semester; right: Current term / History and the buttons).
  const { period, setPeriod, historyTerm, setHistoryTerm } = useTermChoice();
  useEffect(() => {
    if (!isStudent) return;
    let active = true;
    api<{ data: Enrollment[] }>("/enrollments")
      .then(({ data }) => {
        if (active) setEnrollments(data);
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message);
      });
    return () => {
      active = false;
    };
  }, [isStudent]);
  return (
    <>
      {user.role !== "student" && (
        <PageHeader
          title="Requirements"
          {...(user.role === "coordinator"
            ? { subtitle: "Documents your students still have to submit." }
            : {})}
          aside={
            <TermSlot value={period} historyTerm={historyTerm} onHistoryTerm={setHistoryTerm} />
          }
          action={
            <>
              <TermTabs value={period} onChange={setPeriod} />
              {user.role === "coordinator" && <EndorsementButton />}
              {(user.role === "coordinator" || user.role === "admin") && <RequirementMore />}
            </>
          }
        />
      )}
      {user.role === "student" ? (
        <>
          {error && <p role="alert">{error}</p>}
          {!enrollments && !error && <p role="status">Loading enrollments…</p>}
          {enrollments?.length === 0 && <Card>No enrollment records are available.</Card>}
          {enrollments && enrollments.length > 0 && <StudentSemesters enrollments={enrollments} />}
        </>
      ) : (
        <RequirementTracking period={period} historyTerm={historyTerm} />
      )}
    </>
  );
}

const reloadRequirements = () =>
  window.dispatchEvent(new Event("internmatch:requirements-changed"));

const STATUS_FILTERS = ["All", "Approved", "Pending", "Missing", "Returned"];
/** A semester is over when it ended or the student was extended (moved) to another semester. */
const semesterOver = (e: Enrollment) => !!e.term_ended || !!e.moved_to_term;
const semesterName = (e: Enrollment) => e.term_label ?? e.program_term.academic_term.name;
const semesterStart = (e: Enrollment) => e.program_term.academic_term.starts_on ?? "";

/**
 * Student: requirements per semester. A student who was extended has one enrollment per semester; the current one
 * shows first, the others can be picked (or all shown, newest or oldest first), each labelled with its school year.
 */
function StudentSemesters({ enrollments }: { enrollments: Enrollment[] }) {
  const current =
    [...enrollments]
      .filter((e) => !semesterOver(e))
      .sort((a, b) => semesterStart(b).localeCompare(semesterStart(a)))[0] ??
    [...enrollments].sort((a, b) => semesterStart(b).localeCompare(semesterStart(a)))[0];
  const [semester, setSemester] = useState(String(current?.id ?? "all"));
  const [order, setOrder] = useState<"newest" | "oldest">("newest");
  const [filter, setFilter] = useState("All");
  const [search, setSearch] = useState("");
  const sorted = [...enrollments].sort((a, b) =>
    order === "newest"
      ? semesterStart(b).localeCompare(semesterStart(a))
      : semesterStart(a).localeCompare(semesterStart(b)),
  );
  const shown = semester === "all" ? sorted : sorted.filter((e) => String(e.id) === semester);
  const many = enrollments.length > 1;
  return (
    <div className="space-y-6">
      <PageHeader
        title="Requirements"
        subtitle="Upload and track the documents required before and during deployment."
      />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap items-end gap-3">
          {many && (
            <label className="text-sm font-medium text-foreground">
              Semester
              <select
                value={semester}
                onChange={(event) => setSemester(event.target.value)}
                className="mt-1 block rounded-lg border border-border bg-card px-3 py-1.5 text-sm"
              >
                {sorted.map((e) => (
                  <option key={e.id} value={e.id}>
                    {semesterName(e)}
                    {e.moved_to_term ? " · extended" : ""}
                  </option>
                ))}
                <option value="all">All semesters</option>
              </select>
            </label>
          )}
          {many && semester === "all" && (
            <label className="text-sm font-medium text-foreground">
              Sort
              <select
                value={order}
                onChange={(event) => setOrder(event.target.value as "newest" | "oldest")}
                className="mt-1 block rounded-lg border border-border bg-card px-3 py-1.5 text-sm"
              >
                <option value="newest">Newest semester first</option>
                <option value="oldest">Oldest semester first</option>
              </select>
            </label>
          )}
          <div className="flex items-center gap-2 pb-1">
            <span className="text-sm font-medium text-foreground">Status:</span>
            <div className="flex flex-wrap gap-1.5">
              {STATUS_FILTERS.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={filter === value}
                  onClick={() => setFilter(value)}
                  className={cx(
                    "rounded-full px-3 py-1 text-xs font-medium transition-colors",
                    filter === value
                      ? "bg-brand-solid text-brand-solid-foreground shadow-xs"
                      : "bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {value}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="w-full sm:w-72">
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search requirements…"
            aria-label="Search requirements"
            className="w-full rounded-lg border border-border bg-card px-3.5 py-1.5 text-sm placeholder:text-muted-foreground focus:border-brand focus:outline-hidden"
          />
        </div>
      </div>
      <div className="space-y-8">
        {shown.map((item) => (
          <StudentRequirements
            key={item.id}
            enrollment={item}
            filter={filter}
            search={search}
            onClearFilters={() => {
              setFilter("All");
              setSearch("");
            }}
          />
        ))}
      </div>
    </div>
  );
}

function StudentRequirements({
  enrollment,
  filter,
  search,
  onClearFilters,
}: {
  enrollment: Enrollment;
  filter: string;
  search: string;
  onClearFilters: () => void;
}) {
  const [data, setData] = useState<RequirementData | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const over = semesterOver(enrollment);
  const [letterOpen, setLetterOpen] = useState(false);
  const [modal, setModal] = useState<{ kind: "upload" | "history" | "event"; id?: number } | null>(
    null,
  );
  useEffect(() => {
    let active = true;
    setError("");
    api<RequirementData>(`/enrollments/${enrollment.id}/requirements`)
      .then((value) => {
        if (active) setData(value);
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message);
      });
    return () => {
      active = false;
    };
  }, [enrollment.id, revision]);
  const submissions = (id: number) =>
    [...(data?.submissions ?? [])]
      .filter((item) => item.program_term_requirement_id === id)
      .sort((a, b) => b.revision - a.revision);
  function state(requirement: Requirement) {
    if (requirement.requirement_type.coordinator_provided) {
      return data?.endorsement
        ? "Completed"
        : data?.endorsement_waiting_on
          ? "Waiting for the Dean"
          : "Not yet submitted";
    }
    if (requirement.requirement_type.kind === "event") {
      const attendance = data?.attendances.find(
        (item) => item.program_term_requirement_id === requirement.id,
      );
      return attendance?.confirmed_at ? "Approved" : attendance ? "Pending" : "Missing";
    }
    const status = submissions(requirement.id)[0]?.status;
    if (!status && reportsDone(data, requirement)) return "Completed";
    return status === "approved"
      ? "Approved"
      : status === "rejected"
        ? "Returned"
        : status
          ? "Pending"
          : "Missing";
  }
  const required = data?.requirements.filter((item) => item.is_required) ?? [];
  const complete = required.filter((item) =>
    ["Approved", "Completed"].includes(state(item)),
  ).length;
  // "Completed" (endorsement letter) is listed with Approved; "Not yet submitted" with Missing.
  const matches = (item: Requirement) =>
    filter === "All" ||
    state(item) === filter ||
    (filter === "Approved" && state(item) === "Completed") ||
    (filter === "Missing" && state(item) === "Not yet submitted") ||
    (filter === "Pending" && state(item) === "Waiting for the Dean");
  const visible =
    data?.requirements.filter(
      (item) =>
        matches(item) &&
        item.requirement_type.name.toLowerCase().includes(search.trim().toLowerCase()),
    ) ?? [];
  const missing = required.filter((item) =>
    ["Missing", "Not yet submitted", "Returned"].includes(state(item)),
  ).length;
  return (
    <section className="space-y-3" aria-label={`Requirements, ${semesterName(enrollment)}`}>
      {/* Each row has its own Upload action, so the page needs no separate upload button. */}
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">{semesterName(enrollment)}</h2>
        {enrollment.moved_to_term ? (
          <Pill tone="warn">Extended to {enrollment.moved_to_term}</Pill>
        ) : over ? (
          <Pill tone="muted">Ended</Pill>
        ) : (
          <Pill tone="success">Current semester</Pill>
        )}
        {data && (
          <span className="text-sm text-muted-foreground">
            {complete} of {required.length} done{missing > 0 ? ` · ${missing} missing` : ""}
          </span>
        )}
      </div>
      {enrollment.moved_from_term && (
        <p className="text-sm text-muted-foreground">
          Continued from {enrollment.moved_from_term}.
        </p>
      )}
      {over && (
        <p className="text-sm text-muted-foreground">
          This semester is over, so its requirements are view only.
          {enrollment.moved_to_term ? ` Upload in ${enrollment.moved_to_term}.` : ""}
        </p>
      )}

      {error && (
        <p role="alert" className="rounded-lg bg-brand-soft p-4 text-sm">
          {error}
          <button className="ml-3 underline" onClick={() => setRevision((value) => value + 1)}>
            Retry
          </button>
        </p>
      )}
      {!data && !error && <p role="status">Loading requirements…</p>}
      {data && (
        <>
          <Card className="p-0 overflow-hidden border border-border/80 bg-card rounded-xl shadow-xs">
            {!data.requirements.length ? (
              <p className="p-8 text-center text-sm text-muted-foreground">
                No requirements have been configured for your program and term.
              </p>
            ) : !visible.length ? (
              <div className="p-8 text-center">
                <p className="mb-3 text-sm text-muted-foreground">
                  No requirements match your current search and filters.
                </p>
                <Button variant="outline" onClick={onClearFilters}>
                  Clear filters
                </Button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[620px] text-left text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-border/60 text-xs font-semibold text-muted-foreground bg-muted/20">
                      <th scope="col" className="py-3.5 px-6 font-semibold">
                        DOCUMENT
                      </th>
                      <th scope="col" className="py-3.5 px-6 font-semibold">
                        STATUS
                      </th>
                      <th scope="col" className="py-3.5 px-6 font-semibold">
                        DATE
                      </th>
                      <th scope="col" className="py-3.5 px-6 font-semibold">
                        ACTION
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {visible.map((item) => {
                      const current = submissions(item.id)[0];
                      const status = state(item);
                      const isEvent = item.requirement_type.kind === "event";
                      const isEndorsement = !!item.requirement_type.coordinator_provided;

                      let dateLabel = "No due date";
                      if (isEndorsement) {
                        dateLabel = data.endorsement
                          ? new Date(data.endorsement.received_on).toLocaleDateString("en-US", {
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                            })
                          : "Provided by your coordinator";
                      } else if (isEvent) {
                        dateLabel = item.scheduled_on ?? "Date not announced";
                      } else if (current?.submitted_at) {
                        const formatted = new Date(current.submitted_at).toLocaleDateString(
                          "en-US",
                          {
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                          },
                        );
                        dateLabel = status === "Approved" ? formatted : `Submitted ${formatted}`;
                      } else if (status === "Completed") {
                        dateLabel = new Date(data.weekly_reports_done_on!).toLocaleDateString(
                          "en-US",
                          { month: "short", day: "numeric", year: "numeric" },
                        );
                      } else if (item.due_at) {
                        dateLabel = `Due ${new Date(item.due_at).toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })}`;
                      }

                      return (
                        <tr key={item.id} className="hover:bg-muted/30 transition-colors">
                          <td className="py-4 px-6 font-medium text-foreground">
                            {item.requirement_type.name}
                          </td>
                          <td className="py-4 px-6 whitespace-nowrap">
                            {status === "Approved" && <Pill tone="success">Approved</Pill>}
                            {status === "Pending" && <Pill tone="warn">Pending</Pill>}
                            {status === "Missing" && <Pill tone="brand">Missing</Pill>}
                            {status === "Returned" && <Pill tone="brand">Returned</Pill>}
                            {status === "Completed" && <Pill tone="success">Completed</Pill>}
                            {status === "Not yet submitted" && (
                              <Pill tone="muted">Not yet submitted</Pill>
                            )}
                            {status === "Waiting for the Dean" && (
                              <Pill tone="info">Waiting for the Dean</Pill>
                            )}
                          </td>
                          <td className="py-4 px-6 text-muted-foreground whitespace-nowrap">
                            {dateLabel}
                          </td>
                          <td className="py-4 px-6 whitespace-nowrap">
                            {isEndorsement ? (
                              data.endorsement ? (
                                <button
                                  className="font-semibold text-brand hover:underline cursor-pointer"
                                  aria-label={`View ${item.requirement_type.name}`}
                                  onClick={() => setLetterOpen(true)}
                                >
                                  View
                                </button>
                              ) : (
                                <span className="text-muted-foreground">No action needed</span>
                              )
                            ) : isEvent ? (
                              <button
                                className="font-semibold text-brand hover:underline cursor-pointer"
                                aria-label={`Attendance ${item.requirement_type.name}`}
                                onClick={() => setModal({ kind: "event", id: item.id })}
                              >
                                View
                              </button>
                            ) : current ? (
                              <button
                                className="font-semibold text-brand hover:underline cursor-pointer"
                                aria-label={`View ${item.requirement_type.name}`}
                                onClick={() => setModal({ kind: "history", id: item.id })}
                              >
                                View
                              </button>
                            ) : status === "Completed" ? (
                              <span className="text-muted-foreground">
                                All weekly reports approved
                              </span>
                            ) : over ? (
                              <span className="text-muted-foreground">Semester over</span>
                            ) : (
                              <button
                                className="font-semibold text-brand hover:underline cursor-pointer"
                                aria-label={`Upload ${item.requirement_type.name}`}
                                onClick={() => setModal({ kind: "upload", id: item.id })}
                              >
                                Upload
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          {modal && (
            <RequirementDialog
              key={`${modal.kind}-${modal.id ?? "new"}`}
              mode={modal}
              data={data}
              enrollmentId={enrollment.id}
              onClose={() => setModal(null)}
              onSaved={() => {
                setRevision((value) => value + 1);
                setModal(null);
              }}
            />
          )}
          {letterOpen && data.endorsement && (
            <ViewModal
              open
              size="lg"
              onClose={() => setLetterOpen(false)}
              title="Endorsement Letter"
              description="Uploaded by your coordinator for the students placed at your company."
            >
              {data.endorsement.file_name ? (
                <FilePreview
                  path={`/endorsements/${data.endorsement.id}/file`}
                  fileName={data.endorsement.file_name}
                  mimeType={data.endorsement.file_mime}
                />
              ) : (
                <p className="text-sm text-muted-foreground">No file is attached to this letter.</p>
              )}
            </ViewModal>
          )}
        </>
      )}
    </section>
  );
}

function RequirementDialog({
  mode,
  data,
  enrollmentId,
  onClose,
  onSaved,
}: {
  mode: { kind: "upload" | "history" | "event"; id?: number };
  data: RequirementData;
  enrollmentId: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [currentKind, setCurrentKind] = useState(mode.kind);
  const [selected, setSelected] = useState(String(mode.id ?? ""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requirement = data.requirements.find((item) => item.id === Number(selected));
  const history = data.submissions
    .filter((item) => item.program_term_requirement_id === Number(selected))
    .sort((a, b) => b.revision - a.revision);
  // The newest revision is shown by default; Preview switches to an older one.
  const [previewId, setPreviewId] = useState<number | null>(null);
  const shown = history.some((item) => item.id === previewId)
    ? previewId
    : (history[0]?.id ?? null);
  async function download(item: Submission) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/v1/submissions/${item.id}/document`, {
        credentials: "same-origin",
      });
      if (!response.ok)
        throw new Error(
          response.status === 404
            ? "The uploaded file is unavailable. Upload a replacement or contact your coordinator."
            : "Unable to download this file. Please try again.",
        );
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = item.document.original_name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to download.");
    } finally {
      setBusy(false);
    }
  }
  if (currentKind === "upload") {
    return (
      <FormModal
        open
        onClose={onClose}
        title="Upload document"
        description="PDF, JPG, PNG or DOCX, up to 10 MB. Replacements create a new revision and keep earlier files."
        submitLabel="Submit document"
        busyLabel="Uploading…"
        busy={busy}
        error={error ? { message: error, fields: {} } : null}
        onSubmit={async () => {
          setError("");
          if (!file || file.size === 0) {
            setError("Choose a non-empty file.");
            return;
          }
          if (file.size > 10 * 1024 * 1024) {
            setError("Choose a file no larger than 10 MB.");
            return;
          }
          if (!/\.(pdf|jpe?g|png|docx)$/i.test(file.name)) {
            setError("Use PDF, JPG, PNG or DOCX.");
            return;
          }
          const payload = new FormData();
          payload.set("requirement_id", selected);
          payload.set("file", file);
          setBusy(true);
          try {
            await upload(`/enrollments/${enrollmentId}/requirements`, payload);
            onSaved();
            toast.success("Document submitted", {
              description: "Your coordinator will review it.",
            });
          } catch (cause) {
            setError(
              cause instanceof Error
                ? cause.message
                : "Unable to upload. Your selection is retained.",
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        <FormField label="Requirement" required>
          <Select
            name="requirement_id"
            required
            disabled={busy}
            value={selected}
            onChange={(event) => setSelected(event.target.value)}
            className={inputClass}
          >
            <option value="">Select a document requirement</option>
            {data.requirements
              .filter(
                (item) =>
                  item.requirement_type.kind === "document" &&
                  !item.requirement_type.coordinator_provided,
              )
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {item.requirement_type.name}
                </option>
              ))}
          </Select>
        </FormField>
        <FormField label="Document file" required helper="PDF, JPG, PNG or DOCX. Maximum 10 MB.">
          <input
            type="file"
            name="file"
            required
            disabled={busy}
            accept=".pdf,.jpg,.jpeg,.png,.docx"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            className={inputClass}
          />
        </FormField>
      </FormModal>
    );
  }
  return (
    <ViewModal
      open
      onClose={onClose}
      title={requirement?.requirement_type.name ?? "Requirement details"}
      size={mode.kind === "history" ? "lg" : "md"}
      actions={
        currentKind === "history" ? (
          <Button variant="outline" disabled={busy} onClick={() => setCurrentKind("upload")}>
            <Upload size={16} aria-hidden="true" />
            Upload replacement revision
          </Button>
        ) : undefined
      }
    >
      {error && (
        <p role="alert" className="mb-4 rounded-lg bg-brand-soft p-3 text-sm">
          {error}
        </p>
      )}
      {mode.kind === "event" && requirement && (
        <EventRequirement
          requirement={requirement}
          enrollmentId={enrollmentId}
          attendance={data.attendances.find(
            (item) => item.program_term_requirement_id === requirement.id,
          )}
          onSaved={onSaved}
        />
      )}
      {mode.kind === "history" && (
        <div className="space-y-4">
          {history.map((item) => (
            <section key={item.id} className="rounded-lg border p-4">
              <p className="break-words font-medium">
                Revision {item.revision}: {item.document.original_name}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {item.status.replaceAll("_", " ")}
              </p>
              {item.reviews.map(
                (review, index) =>
                  review.comments && (
                    <p key={index} className="mt-2 whitespace-pre-wrap text-sm">
                      {review.comments}
                    </p>
                  ),
              )}
              {shown === item.id ? (
                <div className="mt-3">
                  <DocumentPreview submission={item} />
                </div>
              ) : (
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button variant="outline" onClick={() => setPreviewId(item.id)}>
                    Preview revision {item.revision}
                  </Button>
                  <Button variant="outline" disabled={busy} onClick={() => download(item)}>
                    <Download size={16} aria-hidden="true" />
                    Download revision {item.revision}
                  </Button>
                </div>
              )}
            </section>
          ))}
        </div>
      )}
    </ViewModal>
  );
}

type ConfigRequirement = Requirement & {
  requirement_type_id: number;
  required_before_deployment: boolean;
};
type ConfigTerm = {
  id: number;
  program: { code: string; name?: string };
  academic_term: { code: string; name: string; is_active?: boolean };
  requirements: ConfigRequirement[];
};
type RequirementConfig = {
  program_terms: ConfigTerm[];
  types: { id: number; name: string; kind: string; coordinator_provided?: boolean }[];
};

/** One choice instead of two checkboxes: when the requirement is due. */
const WHEN = [
  {
    key: "before_deployment",
    label: "Before deployment",
    hint: "Needed before the student starts the internship",
  },
  {
    key: "before_completion",
    label: "Before completion",
    hint: "Needed before the internship ends",
  },
  { key: "optional", label: "Optional", hint: "Students may submit it, but it is not required" },
] as const;
type When = (typeof WHEN)[number]["key"];
const whenOf = (r: ConfigRequirement): When =>
  r.required_before_deployment
    ? "before_deployment"
    : r.is_required
      ? "before_completion"
      : "optional";
const shortDate = (value: string) =>
  new Date(value).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
/** Tell the tracking table to reload after the list changes (it adds or removes a column). */
const listChanged = () => window.dispatchEvent(new Event("internmatch:requirements-changed"));

/**
 * The requirement list of a program and term: what students must submit or attend. Coordinators manage
 * their own programs; admins every program. On the Requirements page it is under "More".
 */
export function RequirementConfiguration() {
  const [open, setOpen] = useState(false);
  return (
    <Card className="mb-5">
      <CardTitle>Program requirements</CardTitle>
      <p className="mb-3 text-sm">
        What students of each program and term must submit or attend, and when it is due.
      </p>
      <Button onClick={() => setOpen(true)}>
        <Plus size={16} aria-hidden="true" />
        Manage requirement list
      </Button>
      {open && <RequirementListDialog onClose={() => setOpen(false)} />}
    </Card>
  );
}

/** Header menu: what is used now and then, so the daily button stands alone. */
function RequirementMore() {
  const [managing, setManaging] = useState(false);
  return (
    <>
      <MoreMenu>
        <Button variant="outline" onClick={() => setManaging(true)}>
          Manage requirement list
        </Button>
      </MoreMenu>
      {managing && <RequirementListDialog onClose={() => setManaging(false)} />}
    </>
  );
}

function RequirementListDialog({ onClose }: { onClose: () => void }) {
  const [config, setConfig] = useState<RequirementConfig | null>(null);
  const [termId, setTermId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<ConfigRequirement | "new" | null>(null);
  const [removing, setRemoving] = useState<ConfigRequirement | null>(null);
  const [removeError, setRemoveError] = useState("");
  const [removeBusy, setRemoveBusy] = useState(false);
  const load = () =>
    api<RequirementConfig>("/requirement-configuration")
      .then((value) => {
        setConfig(value);
        // Open on the current term: the only one, else the first active one.
        setTermId(
          (current) =>
            current ??
            (value.program_terms.find((t) => t.academic_term.is_active) ?? value.program_terms[0])
              ?.id ??
            null,
        );
      })
      .catch((cause: Error) => setError(cause.message));
  useEffect(() => {
    void load();
  }, []);
  const term = config?.program_terms.find((t) => t.id === termId);
  const listed = new Set(term?.requirements.map((r) => r.requirement_type_id));
  return (
    <ViewModal
      open
      onClose={onClose}
      size="lg"
      title="Requirement list"
      description={
        term
          ? `What ${term.program.code} students in ${termName(term.academic_term)} must submit or attend.`
          : "What students must submit or attend."
      }
    >
      {error && (
        <p role="alert" className="text-sm text-brand">
          {error}
        </p>
      )}
      {!config && !error && <p role="status">Loading the requirement list…</p>}
      {config && config.program_terms.length === 0 && (
        <p className="text-sm text-muted-foreground">No program and term is assigned to you yet.</p>
      )}
      {config && term && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            {config.program_terms.length > 1 ? (
              <label className="text-sm font-medium">
                Program and term
                <Select
                  className={inputClass + " mt-1"}
                  value={term.id}
                  onChange={(event) => setTermId(Number(event.target.value))}
                >
                  {config.program_terms.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.program.code} · {termWithDates(t.academic_term)}
                      {t.academic_term.is_active === false ? " (closed)" : ""}
                    </option>
                  ))}
                </Select>
              </label>
            ) : (
              <p className="text-sm">
                <span className="text-muted-foreground">Program and term: </span>
                <span className="font-medium">
                  {term.program.code} · {termName(term.academic_term)}
                </span>
              </p>
            )}
            <Button variant="outline" size="sm" onClick={() => setEditing("new")}>
              <Plus size={14} aria-hidden="true" />
              Add requirement
            </Button>
          </div>
          {term.requirements.length === 0 ? (
            <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
              No requirements yet. Add the first one.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-left text-sm">
                <thead className="bg-muted/40 text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Requirement</th>
                    <th className="px-3 py-2 font-semibold">When</th>
                    <th className="px-3 py-2 font-semibold">Date</th>
                    <th className="px-3 py-2 font-semibold">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {[...term.requirements]
                    .sort(
                      (a, b) =>
                        WHEN.findIndex((w) => w.key === whenOf(a)) -
                        WHEN.findIndex((w) => w.key === whenOf(b)),
                    )
                    .map((r) => (
                      <tr key={r.id}>
                        <td className="px-3 py-2.5">
                          <span className="font-medium">{r.requirement_type.name}</span>
                          <span className="block text-xs text-muted-foreground">
                            {r.requirement_type.kind === "event"
                              ? "Event (attendance)"
                              : r.requirement_type.coordinator_provided
                                ? "Document you upload for the group (host's page)"
                                : "Document the student uploads"}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <Pill
                            tone={
                              whenOf(r) === "optional"
                                ? "muted"
                                : whenOf(r) === "before_deployment"
                                  ? "warn"
                                  : "info"
                            }
                          >
                            {WHEN.find((w) => w.key === whenOf(r))?.label}
                          </Pill>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap text-muted-foreground">
                          {r.requirement_type.kind === "event"
                            ? r.scheduled_on
                              ? shortDate(r.scheduled_on + "T00:00:00")
                              : "Not announced"
                            : r.due_at
                              ? `Due ${shortDate(r.due_at)}`
                              : "No due date"}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <Button size="sm" variant="outline" onClick={() => setEditing(r)}>
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setRemoveError("");
                              setRemoving(r);
                            }}
                          >
                            Remove
                          </Button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      {editing && term && config && (
        <RequirementEditor
          term={term}
          types={config.types.filter((t) => editing !== "new" || !listed.has(t.id))}
          editing={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await load();
            listChanged();
          }}
        />
      )}
      {removing && term && (
        <ConfirmDialog
          open
          title={`Remove ${removing.requirement_type.name}?`}
          description={`Students in ${term.program.code} · ${termName(term.academic_term)} will no longer see it. This is only possible while no student has submitted it.`}
          confirmLabel="Remove"
          busy={removeBusy}
          error={removeError || undefined}
          onCancel={() => setRemoving(null)}
          onConfirm={async () => {
            setRemoveBusy(true);
            setRemoveError("");
            try {
              await mutate(
                `/program-terms/${term.id}/requirements/${removing.id}`,
                undefined,
                "DELETE",
              );
              toast.success(`${removing.requirement_type.name} removed`);
              setRemoving(null);
              await load();
              listChanged();
            } catch (cause) {
              setRemoveError(toFormError(cause, "Could not remove the requirement.").message);
            } finally {
              setRemoveBusy(false);
            }
          }}
        />
      )}
    </ViewModal>
  );
}

/** Add a requirement to the list, or change when an existing one is due. */
function RequirementEditor({
  term,
  types,
  editing,
  onClose,
  onSaved,
}: {
  term: ConfigTerm;
  types: RequirementConfig["types"];
  editing: ConfigRequirement | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [type, setType] = useState(editing ? String(editing.requirement_type_id) : "");
  // "Other": a requirement that is not in the list, typed here.
  const [newName, setNewName] = useState("");
  const [newKind, setNewKind] = useState<"document" | "event">("document");
  const typingNew = type === "__new__";
  const [when, setWhen] = useState<When>(editing ? whenOf(editing) : "before_deployment");
  const [due, setDue] = useState(
    editing?.due_at ? new Date(editing.due_at).toLocaleDateString("en-CA") : "",
  );
  const [scheduled, setScheduled] = useState(editing?.scheduled_on ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const kind = typingNew
    ? newKind
    : (editing?.requirement_type.kind ?? types.find((t) => t.id === Number(type))?.kind);
  return (
    <FormModal
      open
      onClose={onClose}
      title={editing ? `Edit ${editing.requirement_type.name}` : "Add requirement"}
      description={`${term.program.code} · ${termName(term.academic_term)}`}
      submitLabel={editing ? "Save changes" : "Add requirement"}
      busy={busy}
      error={error}
      submitDisabled={!type || (typingNew && newName.trim().length < 2)}
      onSubmit={async () => {
        setBusy(true);
        setError(null);
        try {
          await mutate(`/program-terms/${term.id}/requirements`, {
            ...(typingNew
              ? { new_type_name: newName.trim(), new_type_kind: newKind }
              : { requirement_type_id: Number(type) }),
            is_required: when !== "optional",
            required_before_deployment: when === "before_deployment",
            // A due date means the end of that day, in local time.
            due_at: kind !== "event" && due ? new Date(`${due}T23:59`).toISOString() : null,
            scheduled_on: kind === "event" ? scheduled || null : null,
          });
          toast.success(editing ? "Requirement updated" : "Requirement added");
          await onSaved();
        } catch (cause) {
          setError(toFormError(cause, "Could not save the requirement."));
        } finally {
          setBusy(false);
        }
      }}
    >
      {!editing && (
        <FormField label="Requirement" required>
          <Select
            required
            name="requirement_type_id"
            value={type}
            onChange={(event) => setType(event.target.value)}
            className={inputClass}
          >
            <option value="">Choose a requirement</option>
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.kind === "event" ? " (event)" : ""}
              </option>
            ))}
            <option value="__new__">Other (type a new one)</option>
          </Select>
        </FormField>
      )}
      {!editing && typingNew && (
        <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
          <FormField label="Name of the new requirement" required>
            <input
              autoFocus
              className={inputClass}
              value={newName}
              maxLength={120}
              placeholder="For example: Vaccination Card"
              onChange={(event) => setNewName(event.target.value)}
            />
          </FormField>
          {newName.trim().length >= 2 &&
            types.some(
              (t) =>
                t.name.trim().toLowerCase() === newName.trim().replace(/\s+/g, " ").toLowerCase(),
            ) && (
              <p className="text-xs text-muted-foreground">
                This is already in the list; it will be used instead of adding a second one.
              </p>
            )}
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Kind of requirement">
            {(
              [
                ["document", "A document students upload"],
                ["event", "An event students attend"],
              ] as const
            ).map(([value, label]) => (
              <label
                key={value}
                className={cx(
                  "flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm",
                  newKind === value
                    ? "border-brand bg-brand-soft"
                    : "border-border hover:bg-muted/40",
                )}
              >
                <input
                  type="radio"
                  name="new_kind"
                  className="accent-[var(--brand)]"
                  checked={newKind === value}
                  onChange={() => setNewKind(value)}
                />
                {label}
              </label>
            ))}
          </div>
        </div>
      )}
      <fieldset>
        <legend className="text-sm font-medium">When is it needed?</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          {WHEN.map((option) => {
            const on = when === option.key;
            return (
              <label
                key={option.key}
                className={cx(
                  "flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm transition-colors",
                  on
                    ? "border-brand bg-brand-soft ring-1 ring-brand"
                    : "border-border hover:bg-muted/40",
                )}
              >
                <input
                  type="radio"
                  name="when"
                  className="mt-0.5 accent-[var(--color-brand)]"
                  checked={on}
                  onChange={() => setWhen(option.key)}
                />
                <span>
                  <span className="block font-medium">{option.label}</span>
                  <span className="text-xs text-muted-foreground">{option.hint}</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
      {kind === "event" ? (
        <FormField label="Event date" helper="Leave empty until the date is announced.">
          <input
            type="date"
            name="scheduled_on"
            value={scheduled}
            onChange={(event) => setScheduled(event.target.value)}
            className={inputClass}
          />
        </FormField>
      ) : (
        <FormField label="Due date (optional)" helper="Students see it on their Requirements page.">
          <input
            type="date"
            name="due_at"
            value={due}
            onChange={(event) => setDue(event.target.value)}
            className={inputClass}
          />
        </FormField>
      )}
    </FormModal>
  );
}

function reportsDone(
  record: { weekly_reports_done_on?: string | null } | null | undefined,
  requirement: Requirement,
): boolean {
  return requirement.requirement_type.code === WEEKLY_REPORT && !!record?.weekly_reports_done_on;
}

type TrackingRow = Enrollment &
  RequirementData & {
    is_synthetic?: boolean;
    endorsement_received_on?: string | null;
    /** The internship is finished (nothing pending or running). */
    internship_completed?: boolean;
    /** A letter uploaded but still waiting for the Dean. */
    endorsement_waiting_on?: string | null;
    /** The letter covering this student, for the preview. */
    endorsement_letter?: {
      id: number;
      host_id: number;
      file_name: string | null;
      file_mime: string | null;
    } | null;
    /** The company the student is placed at (approved or active), for the endorsement letter. */
    placement_host?: { id: number; name: string } | null;
  };
type StudentCounts = {
  all: number;
  needs_review: number;
  missing: number;
  no_letter: number;
  complete: number;
};
type TrackingPage = {
  data: TrackingRow[];
  current_page: number;
  last_page: number;
  total: number;
  student_counts?: StudentCounts;
};
// "Missing" is the student's own documents; the endorsement letter (the coordinator's upload) has its own filter.
// Each student is in one group only, the next step they are waiting on, so the groups add up to "All".
const SHOW_LABEL: Record<string, string> = {
  "Needs review": "To review",
  Missing: "Student to submit",
  "No endorsement letter": "Endorsement letter",
  Complete: "Complete",
  All: "All",
};
const SHOW_NAMES = ["Needs review", "Missing", "No endorsement letter", "Complete", "All"];
const SHOW_PARAM: Record<string, string> = {
  "Needs review": "needs_review",
  Missing: "missing",
  "No endorsement letter": "no_letter",
  Complete: "complete",
};

/**
 * Coordinator and admin view: one request per page of 20 enrollments (GET /requirement-tracking), with the
 * compliance summary computed on the server. Replaces one request per enrollment.
 */
function RequirementTracking({
  period,
  historyTerm,
}: {
  period: "current" | "history";
  historyTerm: string;
}) {
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [includeSynthetic, setIncludeSynthetic] = useIncludeSynthetic();
  const [revision, setRevision] = useState(0);
  // Search as you type (after a short pause), applied on the server to every student.
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch((current) => {
        if (current !== query.trim()) setPage(1);
        return query.trim();
      });
    }, 350);
    return () => clearTimeout(timer);
  }, [query]);
  // "Show" filter, applied on the server to every student. Until a tab is chosen (null) the page opens on the
  // students waiting for review, or on everyone when none are waiting or a name is being looked up.
  const [chosen, setShow] = useState<string | null>(() =>
    // "See students" on the dashboard.
    new URLSearchParams(window.location.search).get("show") === "missing" ? "Missing" : null,
  );
  // Opened from Pending Approvals ("Open documents", "Upload endorsement letter"): search that student.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const student = params.get("student")?.trim();
    if (student) {
      setQuery(student);
      setSearch(student);
      if (params.get("test") === "1") setIncludeSynthetic(true);
    }
  }, [setIncludeSynthetic]);
  // Tabs already seen come back at once; the other tabs are loaded quietly after the first answer.
  const urlFor = (name: string, pageNumber: number) => {
    const params = new URLSearchParams({ page: String(pageNumber) });
    if (search) params.set("search", search);
    if (SHOW_PARAM[name]) params.set("show", SHOW_PARAM[name] ?? "");
    if (period === "history") params.set("period", "history");
    if (period === "history" && historyTerm) params.set("history_term_id", historyTerm);
    return withSynthetic(`/requirement-tracking?${params}`, includeSynthetic);
  };
  const simple = useSimpleLook();
  const [nothingToReview, setNothingToReview] = useState(false);
  const show = chosen ?? (search || nothingToReview ? "All" : "Needs review");
  const { data, loading, error } = useListQuery<TrackingPage>(urlFor(show, page), revision);
  useEffect(() => {
    if (!data) return;
    // A search counts only the names found, so it says nothing about the whole list.
    if (!search && data.student_counts) setNothingToReview(data.student_counts.needs_review === 0);
    // Reviewing the last students of the last page leaves it empty: go back to a page that exists.
    if (data.current_page > data.last_page) setPage(data.last_page);
  }, [data, search]);
  useEffect(() => {
    if (!data) return;
    for (const name of SHOW_NAMES) if (name !== show) prefetchList(urlFor(name, 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- prefetch once per search / test-data choice
  }, [!!data, search, includeSynthetic, revision, period]);
  // The top-bar "Test data" switch changed: start again from the first page.
  useEffect(() => setPage(1), [includeSynthetic, period]);
  const refresh = () => setRevision((value) => value + 1);
  useEffect(() => {
    const reload = () => setRevision((value) => value + 1);
    window.addEventListener("internmatch:requirements-changed", reload);
    return () => window.removeEventListener("internmatch:requirements-changed", reload);
  }, []);
  return (
    <>
      {error && (
        <p role="alert">
          {error}{" "}
          <button className="underline" onClick={refresh}>
            Retry
          </button>
        </p>
      )}
      {/* The boxes and the toolbar are drawn straight away (with "—" until the numbers arrive), so the page
          never shifts while loading. */}
      {
        <ListToolbar
          tabs={
            <FilterTabs
              label="Show students"
              value={show}
              onChange={(name) => {
                setShow(name);
                setPage(1);
              }}
              options={SHOW_NAMES.map(
                (name) =>
                  [
                    name,
                    SHOW_LABEL[name] ?? name,
                    data
                      ? (data.student_counts?.[
                          (SHOW_PARAM[name] ?? "all") as keyof StudentCounts
                        ] ?? 0)
                      : undefined,
                  ] as const,
              )}
            />
          }
          search={{
            value: query,
            onChange: setQuery,
            placeholder: simple ? "Search by name or student ID" : "Find a name or student ID",
          }}
        ></ListToolbar>
      }
      {!data && !error && (
        <Card className="p-0">
          <p role="status" className="px-4 py-10 text-center text-sm text-muted-foreground">
            Loading students…
          </p>
        </Card>
      )}
      {data && (
        <div aria-busy={loading} className="transition-opacity duration-150">
          <StudentRequirementTable
            rows={data.data}
            onChanged={refresh}
            filter={show}
            onFilter={(name) => {
              setShow(name);
              setPage(1);
            }}
          />
        </div>
      )}
      {data && (
        <ListPager
          page={data.current_page}
          lastPage={data.last_page}
          total={data.total}
          perPage={20}
          noun="students"
          onPage={setPage}
        />
      )}
    </>
  );
}

type CellStatus =
  | "Approved"
  | "To review"
  | "Missing"
  | "Returned"
  | "Completed"
  | "Not yet submitted"
  | "Waiting for the Dean";

/** Status of one requirement for one student, in the same words students see. */
function cellStatus(record: TrackingRow, requirement: Requirement): CellStatus {
  if (requirement.requirement_type.coordinator_provided) {
    return record.endorsement_received_on
      ? "Completed"
      : record.endorsement_waiting_on
        ? "Waiting for the Dean"
        : "Not yet submitted";
  }
  if (requirement.requirement_type.kind === "event") {
    const attendance = record.attendances.find(
      (item) => item.program_term_requirement_id === requirement.id,
    );
    return attendance?.confirmed_at ? "Approved" : attendance ? "To review" : "Missing";
  }
  const latest = record.submissions.find(
    (item) => item.program_term_requirement_id === requirement.id,
  );
  return latest?.status === "approved"
    ? "Approved"
    : latest?.status === "rejected"
      ? "Returned"
      : latest
        ? "To review"
        : reportsDone(record, requirement)
          ? "Completed"
          : "Missing";
}

/** Names of the documents the student still has to submit (the endorsement letter is the coordinator's). */
export function missingNames(row: TrackingRow): string[] {
  return row.requirements
    .filter((r) => ["Missing", "Returned"].includes(cellStatus(row, r)))
    .map((r) => r.requirement_type.name);
}

const CELL_TONE: Record<CellStatus, "success" | "warn" | "brand" | "muted" | "info"> = {
  Approved: "success",
  Completed: "success",
  "To review": "warn",
  Returned: "brand",
  Missing: "muted",
  "Not yet submitted": "muted",
  "Waiting for the Dean": "info",
};
const DONE: CellStatus[] = ["Approved", "Completed"];

type NextStep = {
  text: string;
  note?: string;
  action: "Review" | "Upload" | "View";
  /** The document "Review" opens. */
  requirement?: number;
};

/**
 * What happens next for one student: the coordinator's own work first, then the same order as the server's
 * groups (student to submit, endorsement letter, complete).
 */
function nextStep(row: TrackingRow): NextStep {
  const items = row.requirements.map((r) => ({ r, status: cellStatus(row, r) }));
  const review = items.filter((i) => i.status === "To review");
  const owed = items.filter((i) => ["Missing", "Returned"].includes(i.status));
  const first = owed[0]?.r.requirement_type.name;
  const submit = first
    ? `Student to submit: ${first}${owed.length > 1 ? ` and ${owed.length - 1} more` : ""}`
    : "";
  if (review.length) {
    const attendance = review.every((i) => i.r.requirement_type.kind === "event");
    const noun = attendance ? "attendance record" : "document";
    return {
      text: `Review ${review.length} ${noun}${review.length === 1 ? "" : "s"}`,
      ...(submit ? { note: submit } : {}),
      action: "Review",
      requirement: review[0]!.r.id,
    };
  }
  if (submit) return { text: submit, action: "View" };
  if (items.length === 0 && !row.internship_completed)
    return { text: "No requirement list for this semester", action: "View" };
  if (items.some((i) => i.status === "Not yet submitted"))
    return { text: "Endorsement letter needed", action: "Upload" };
  if (items.some((i) => i.status === "Waiting for the Dean"))
    return { text: "Endorsement letter waiting for the Dean", action: "View" };
  return { text: "Complete", action: "View" };
}

/** What a student still lacks, by name: documents waiting for a review first, since those are the coordinator's. */
function StillMissing({ row }: { row: TrackingRow }) {
  const items = row.requirements.map((r) => ({
    name: r.requirement_type.name,
    status: cellStatus(row, r),
  }));
  const review = items.filter((i) => i.status === "To review");
  const owed = items.filter((i) => !DONE.includes(i.status) && i.status !== "To review");
  if (!items.length)
    return <span className="text-muted-foreground">No requirement list for this semester</span>;
  if (!review.length && !owed.length) return <Pill tone="success">Complete</Pill>;
  return (
    <span className="flex flex-wrap gap-1.5">
      {review.length > 0 && <Pill tone="info">{review.length} to review</Pill>}
      {owed.slice(0, 2).map((i) => (
        <Pill key={i.name} tone={i.status === "Returned" ? "danger" : "warn"}>
          {i.name}
          {i.status === "Returned" && " (returned)"}
          {i.status === "Waiting for the Dean" && " (with the Dean)"}
        </Pill>
      ))}
      {owed.length > 2 && <Pill>{owed.length - 2} more</Pill>}
    </span>
  );
}

/**
 * Coordinator view: one row per student with the next step and one button. The student's name opens every
 * document with its status; a document opens Start review, Approve and Return for correction (or attendance).
 */
function StudentRequirementTable({
  rows: listed,
  onChanged,
  filter,
  onFilter,
}: {
  rows: TrackingRow[];
  onChanged: () => void;
  filter: string;
  onFilter: (name: string) => void;
}) {
  const user = useSessionUser();
  const simple = useSimpleLook();
  const [open, setOpen] = useState<{ row: number; requirement: number } | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [uploading, setUploading] = useState<TrackingRow | null>(null);
  // The student under review leaves the "To review" list once their last document is decided. Keep them here
  // while the window is open, so its result and "Next to review" stay on screen.
  const [held, setHeld] = useState<TrackingRow | null>(null);
  const show = (next: { row: number; requirement: number } | null) => {
    setOpen(next);
    setHeld(next ? (rows.find((row) => row.id === next.row) ?? null) : null);
  };
  const rows = held && !listed.some((row) => row.id === held.id) ? [held, ...listed] : listed;
  const current = open ? rows.find((row) => row.id === open.row) : undefined;
  const requirement = current?.requirements.find((r) => r.id === open?.requirement);
  const toggle = (id: number) => setExpanded(expanded === id ? null : id);
  return (
    <Card className="p-0">
      {listed.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">
          {filter === "All"
            ? "No students found."
            : `No students under "${SHOW_LABEL[filter] ?? filter}".`}{" "}
          {filter !== "All" && (
            <button
              type="button"
              className="font-semibold text-brand hover:underline"
              onClick={() => onFilter("All")}
            >
              Show all students
            </button>
          )}
        </p>
      ) : (
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-4 py-3 font-semibold">
                Student
              </th>
              {(simple ? ["Still missing", "Submitted"] : ["Done", "What is next"]).map((title) => (
                <th key={title} scope="col" className="px-3 py-3 font-semibold">
                  {title}
                </th>
              ))}
              <th scope="col" className="px-4 py-3">
                <span className="sr-only">Action</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {listed.map((row) => {
              const name = row.student?.user?.name ?? "Student";
              const done = row.requirements.filter((r) => DONE.includes(cellStatus(row, r))).length;
              const step = nextStep(row);
              const action =
                step.action === "Upload" && user.role !== "coordinator" ? "View" : step.action;
              const isOpen = expanded === row.id;
              return (
                <Fragment key={row.id}>
                  <tr className="border-t border-border">
                    <th scope="row" className="px-4 py-3 text-left font-normal">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => toggle(row.id)}
                        className="text-left font-medium hover:text-brand hover:underline"
                      >
                        {name}
                      </button>
                      <span className="block text-xs text-muted-foreground">
                        {row.student?.student_number}
                        {!simple && ` · ${row.program_term.program.code}`}
                        {row.is_synthetic ? " · Test data" : ""}
                        {row.internship_completed && !simple ? " · Internship completed" : ""}
                      </span>
                    </th>
                    {simple && (
                      <td className="px-3 py-3">
                        <StillMissing row={row} />
                      </td>
                    )}
                    <td className="px-3 py-3 whitespace-nowrap text-muted-foreground tabular-nums">
                      {done} of {row.requirements.length}
                    </td>
                    {!simple && (
                      <td className="px-3 py-3">
                        <span className={cx(step.action === "View" && "text-muted-foreground")}>
                          {step.text}
                        </span>
                        {step.note && (
                          <span className="block text-xs text-muted-foreground">{step.note}</span>
                        )}
                      </td>
                    )}
                    <td className="px-4 py-3 text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        className="w-20"
                        aria-label={`${action === "View" && isOpen ? "Hide" : action} ${name}`}
                        onClick={() => {
                          if (action === "Review" && step.requirement)
                            show({ row: row.id, requirement: step.requirement });
                          else if (action === "Upload") setUploading(row);
                          else toggle(row.id);
                        }}
                      >
                        {action === "View" && isOpen ? "Hide" : action}
                      </Button>
                    </td>
                  </tr>
                  {isOpen && (
                    <tr>
                      <td colSpan={4} className="px-4 pb-4">
                        <ul
                          aria-label={`Requirements of ${name}`}
                          className="grid gap-x-8 rounded-lg bg-muted/50 px-4 py-2 md:grid-cols-2"
                        >
                          {row.requirements.map((item) => {
                            const status = cellStatus(row, item);
                            return (
                              <li key={item.id}>
                                <button
                                  type="button"
                                  onClick={() => show({ row: row.id, requirement: item.id })}
                                  className="flex w-full items-center justify-between gap-3 py-1.5 text-left hover:text-brand"
                                >
                                  <span className="min-w-0">{item.requirement_type.name}</span>
                                  <Pill tone={CELL_TONE[status]}>{status}</Pill>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
      {uploading && (
        <LetterForm
          hostId={uploading.placement_host?.id}
          preselect={[uploading.id]}
          editing={null}
          onClose={() => setUploading(null)}
          onSaved={() => {
            setUploading(null);
            onChanged();
          }}
        />
      )}
      {current &&
        requirement &&
        requirement.requirement_type.kind === "document" &&
        !requirement.requirement_type.coordinator_provided && (
          <ReviewDialog
            rows={rows}
            at={{ row: current.id, requirement: requirement.id }}
            onMove={show}
            onClose={() => show(null)}
            onChanged={onChanged}
            onDecided={(id, status) => {
              const decided = rows.find((row) => row.id === current.id) ?? current;
              setHeld({
                ...decided,
                submissions: decided.submissions.map((item) =>
                  item.id === id ? { ...item, status } : item,
                ),
              });
            }}
          />
        )}
      {current &&
        requirement &&
        (requirement.requirement_type.kind === "event" ||
          requirement.requirement_type.coordinator_provided) && (
          <ViewModal
            open
            onClose={() => show(null)}
            title={`${requirement.requirement_type.name} · ${current.student?.user?.name ?? "Student"}`}
            description={`${current.student?.student_number ?? ""} · ${current.program_term.program.code} · ${current.program_term.academic_term.name}`}
          >
            {requirement.requirement_type.coordinator_provided ? (
              <EndorsementCell record={current} onChanged={onChanged} />
            ) : (
              <EventRequirement
                requirement={requirement}
                enrollmentId={current.id}
                attendance={current.attendances.find(
                  (item) => item.program_term_requirement_id === requirement.id,
                )}
                onSaved={onChanged}
              />
            )}
          </ViewModal>
        )}
    </Card>
  );
}

/** Header button: one endorsement letter for a company, covering as many students as needed. */
function EndorsementButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Upload size={16} aria-hidden="true" />
        Upload endorsement letter
      </Button>
      {open && (
        <LetterForm
          editing={null}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            listChanged();
          }}
        />
      )}
    </>
  );
}

/** Which company the letter is for and every student it covers (only students of the current data mode). */
function LetterStudents({ hostId, letterId }: { hostId: number; letterId: number }) {
  const [letter, setLetter] = useState<{
    host: { name: string } | null;
    students: { id: number; name: string; student_number: string | null }[];
  } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api<{
      data: {
        id: number;
        host: { name: string } | null;
        students: { id: number; name: string; student_number: string | null }[];
      }[];
    }>(`/hosts/${hostId}/endorsements`)
      .then((result) => active && setLetter(result.data.find((l) => l.id === letterId) ?? null))
      .catch((cause: Error) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, [hostId, letterId]);
  if (error) return <p className="mt-3 text-xs text-muted-foreground">{error}</p>;
  if (!letter) return null;
  return (
    <div className="mt-3 rounded-lg border border-border p-3">
      <p className="font-medium">
        {letter.host?.name ? `Letter to ${letter.host.name}` : "Students in this letter"} ·{" "}
        {letter.students.length} {letter.students.length === 1 ? "student" : "students"}
      </p>
      <ol className="mt-2 max-h-48 list-decimal space-y-0.5 overflow-y-auto pl-5">
        {letter.students.map((st) => (
          <li key={st.id}>
            {st.name}
            {st.student_number && (
              <span className="text-muted-foreground"> ({st.student_number})</span>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The endorsement letter cell: status, and the upload form (company chosen in the form if not placed). */
function EndorsementCell({ record, onChanged }: { record: TrackingRow; onChanged: () => void }) {
  const [uploading, setUploading] = useState(false);
  if (record.endorsement_received_on) {
    return (
      <div className="text-sm">
        Completed. The endorsement letter covering this student was received on{" "}
        {new Date(record.endorsement_received_on).toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
        })}
        . To edit it, open the company's page (Host Establishments).
        {record.endorsement_letter && (
          <LetterStudents
            hostId={record.endorsement_letter.host_id}
            letterId={record.endorsement_letter.id}
          />
        )}
        {record.endorsement_letter?.file_name && (
          <div className="mt-3">
            <FilePreview
              path={`/endorsements/${record.endorsement_letter.id}/file`}
              fileName={record.endorsement_letter.file_name}
              mimeType={record.endorsement_letter.file_mime}
            />
          </div>
        )}
      </div>
    );
  }
  if (record.endorsement_waiting_on) {
    return (
      <div className="text-sm">
        Uploaded. The letter covering this student (received on{" "}
        {new Date(record.endorsement_waiting_on).toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
        })}
        ) is waiting for the Dean. It becomes Completed when the Dean approves it.
      </div>
    );
  }
  return (
    <div className="space-y-3 text-sm">
      <p>
        Not yet submitted. You upload the letter the school sends to the company, before placement.
        One letter can cover many students; students do not upload it.
      </p>
      <Button onClick={() => setUploading(true)}>
        <Upload size={16} aria-hidden="true" />
        Upload endorsement letter
      </Button>
      {uploading && (
        <LetterForm
          hostId={record.placement_host?.id}
          preselect={[record.id]}
          editing={null}
          onClose={() => setUploading(false)}
          onSaved={() => {
            setUploading(false);
            onChanged();
          }}
        />
      )}
    </div>
  );
}

/** A submitted file in the review dialog. */
function DocumentPreview({ submission }: { submission: Submission }) {
  return (
    <FilePreview
      path={`/submissions/${submission.id}/document`}
      fileName={submission.document.original_name}
      mimeType={submission.document.mime_type}
    />
  );
}

/**
 * Review one student's document: the file previewed on the left, details and actions on the right.
 * Approve or return it (the reason is typed here), then go straight to the next document waiting for review.
 */
function ReviewDialog({
  rows,
  at,
  onMove,
  onClose,
  onChanged,
  onDecided,
}: {
  rows: TrackingRow[];
  at: { row: number; requirement: number };
  onMove: (next: { row: number; requirement: number }) => void;
  onClose: () => void;
  onChanged: () => void;
  /** Called with the new status of the document as soon as it is saved. */
  onDecided: (submission: number, status: string) => void;
}) {
  const user = useSessionUser();
  const record = rows.find((r) => r.id === at.row);
  const requirement = record?.requirements.find((r) => r.id === at.requirement);
  const submissions = (record?.submissions ?? []).filter(
    (item) => item.program_term_requirement_id === at.requirement,
  );
  const latest = submissions[0];
  const [shown, setShown] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  // Approved by mistake: the coordinator can take the approval back (it goes back to "under review").
  const [undoing, setUndoing] = useState(false);
  useEffect(() => {
    setShown(null);
    setReason("");
    setError("");
    setDone("");
    setUndoing(false);
  }, [at.row, at.requirement]);
  // Every document waiting for review on this page, in table order.
  const queue = rows.flatMap((row) =>
    row.requirements
      .filter(
        (r) =>
          r.requirement_type.kind === "document" &&
          !r.requirement_type.coordinator_provided &&
          cellStatus(row, r) === "To review",
      )
      .map((r) => ({ row: row.id, requirement: r.id })),
  );
  const next =
    queue.find(
      (q, i) => i > queue.findIndex((x) => x.row === at.row && x.requirement === at.requirement),
    ) ?? queue.find((q) => !(q.row === at.row && q.requirement === at.requirement));
  if (!record || !requirement) return null;
  const preview = submissions.find((s) => s.id === shown) ?? latest;
  const pending = !!latest && ["submitted", "under_review"].includes(latest.status);
  async function decide(status: "approved" | "rejected" | "under_review") {
    if (!latest) return;
    if (status === "rejected" && reason.trim().length < 5) {
      setError("Write the reason (at least 5 characters) so the student knows what to fix.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await mutate(`/submissions/${latest.id}/review`, {
        status,
        comments: status === "rejected" ? reason.trim() : null,
      });
      toast.success(
        status === "approved"
          ? "Approved"
          : status === "rejected"
            ? "Returned to the student"
            : "Marked as under review",
      );
      onDecided(latest.id, status);
      onChanged();
      // Stay on this document so the coordinator sees the result; "Next to review" moves on when they choose.
      setUndoing(false);
      setDone(
        status === "under_review" && latest.status === "approved"
          ? "Approval undone. Approve it again, or return it to the student with a reason."
          : status === "approved"
            ? "Approved. The student has been notified."
            : status === "rejected"
              ? "Returned to the student with your reason."
              : "Marked as under review.",
      );
      setReason("");
    } catch (cause) {
      setError(toFormError(cause, "Could not save the review.").message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <ViewModal
      open
      onClose={onClose}
      size="xl"
      title={`${requirement.requirement_type.name} · ${record.student?.user?.name ?? "Student"}`}
      description={`${record.student?.student_number ?? ""} · ${record.program_term.program.code} · ${record.program_term.academic_term.name}`}
    >
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0">
          {preview ? (
            <DocumentPreview key={preview.id} submission={preview} />
          ) : (
            <div className="flex h-[40vh] items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground">
              {reportsDone(record, requirement)
                ? "No file needed: an approved weekly report covers every week worked."
                : "The student has not uploaded this document yet."}
            </div>
          )}
        </div>
        <aside className="space-y-4 text-sm">
          <div>
            <p className="text-xs text-muted-foreground">Status</p>
            <div className="mt-1">
              <Pill tone={CELL_TONE[cellStatus(record, requirement)]}>
                {cellStatus(record, requirement)}
              </Pill>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {requirement.is_required ? "Required" : "Optional"}
              {requirement.due_at
                ? ` · due ${new Date(requirement.due_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`
                : ""}
            </p>
          </div>
          {submissions.length > 0 && (
            <div>
              <p className="text-xs text-muted-foreground">Revisions</p>
              <ul className="mt-1 space-y-1">
                {submissions.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => setShown(item.id)}
                      className={cx(
                        "w-full rounded-md border px-2.5 py-1.5 text-left",
                        preview?.id === item.id
                          ? "border-brand bg-brand-soft/40"
                          : "hover:bg-muted/50",
                      )}
                    >
                      <span className="font-medium">Revision {item.revision}</span>
                      <span className="text-muted-foreground">
                        {" "}
                        · {formatSubmission(item.status)}
                      </span>
                      {item.reviews.map(
                        (review, i) =>
                          review.comments && (
                            <span key={i} className="mt-0.5 block text-xs text-muted-foreground">
                              Returned with: {review.comments}
                            </span>
                          ),
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {user.role === "coordinator" && pending && (
            <div className="space-y-2 border-t pt-4">
              <Button className="w-full" disabled={busy} onClick={() => void decide("approved")}>
                Approve
              </Button>
              <label className="block">
                <span className="text-xs text-muted-foreground">Reason, if you return it</span>
                <textarea
                  rows={3}
                  maxLength={1000}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="For example: The file is not signed."
                  className={inputClass + " mt-1"}
                />
              </label>
              <Button
                className="w-full"
                variant="outline"
                disabled={busy}
                onClick={() => void decide("rejected")}
              >
                Return for correction
              </Button>
              {latest?.status === "submitted" && (
                <button
                  type="button"
                  className="w-full text-xs text-muted-foreground underline"
                  disabled={busy}
                  onClick={() => void decide("under_review")}
                >
                  Mark as under review (the student sees you are checking it)
                </button>
              )}
              {error && (
                <p role="alert" className="text-xs text-brand">
                  {error}
                </p>
              )}
            </div>
          )}
          {user.role === "coordinator" && latest?.status === "approved" && !done && (
            <div className="space-y-2 border-t pt-4">
              {!undoing ? (
                <button
                  type="button"
                  className="text-xs font-semibold text-brand hover:underline"
                  onClick={() => setUndoing(true)}
                >
                  Approved by mistake? Undo approval
                </button>
              ) : (
                <div className="rounded-lg border border-warn/40 bg-warn-soft p-3 text-xs">
                  <p className="font-semibold">Undo this approval?</p>
                  <p className="mt-1">
                    The document goes back to "under review". Then you can approve it again or
                    return it to the student with a reason. An approved placement is not changed.
                  </p>
                  <div className="mt-2 flex gap-2">
                    <Button size="sm" disabled={busy} onClick={() => void decide("under_review")}>
                      Undo approval
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => setUndoing(false)}
                    >
                      Keep approved
                    </Button>
                  </div>
                </div>
              )}
              {error && (
                <p role="alert" className="text-xs text-brand">
                  {error}
                </p>
              )}
            </div>
          )}
          {done && (
            <p role="status" className="rounded-lg bg-success-soft p-3 text-success">
              {done}
            </p>
          )}
          <div className="border-t pt-4">
            <Button
              className="w-full"
              variant={done && next ? "primary" : "ghost"}
              disabled={!next}
              onClick={() => next && onMove(next)}
            >
              {next
                ? `Next to review (${queue.length} waiting)`
                : "Nothing else waiting on this page"}
            </Button>
          </div>
        </aside>
      </div>
    </ViewModal>
  );
}

const formatSubmission = (status: string) =>
  ({
    submitted: "waiting for review",
    under_review: "under review",
    approved: "approved",
    rejected: "returned",
  })[status] ?? status.replaceAll("_", " ");

function EventRequirement({
  requirement,
  enrollmentId,
  attendance,
  onSaved,
}: {
  requirement: Requirement;
  enrollmentId: number;
  attendance: Attendance | undefined;
  onSaved: () => void;
}) {
  const user = useSessionUser();
  const [date, setDate] = useState(attendance?.attended_on ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => setDate(attendance?.attended_on ?? ""), [attendance?.attended_on]);
  async function save(confirm: boolean) {
    setBusy(true);
    setMessage("");
    try {
      const base = `/enrollments/${enrollmentId}/event-attendances`;
      await mutate(
        confirm ? `${base}/${attendance?.id}/confirm` : base,
        confirm ? {} : { requirement_id: requirement.id, attended_on: date },
      );
      onSaved();
      setMessage(
        confirm
          ? "Attendance confirmed."
          : "Attendance recorded; awaiting coordinator confirmation.",
      );
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Unable to save attendance.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="py-4">
      <h3 className="font-semibold">
        {requirement.requirement_type.name}
        {requirement.is_required ? " (required)" : " (optional)"}
      </h3>
      <p className="text-sm">
        {requirement.scheduled_on
          ? `Scheduled: ${requirement.scheduled_on}`
          : "Date not yet announced"}
      </p>
      <p className="text-sm">
        Status:{" "}
        {attendance?.confirmed_at
          ? "Confirmed"
          : attendance
            ? "Attended — awaiting confirmation"
            : "Not attended"}
        {attendance ? ` — Attended ${attendance.attended_on}` : ""}
      </p>
      {user.role === "student" && !attendance?.confirmed_at && (
        <form
          className="my-3 space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void save(false);
          }}
        >
          <FormField label="Attendance date" required>
            <input
              aria-label={`${requirement.requirement_type.name} attendance date`}
              name="attended_on"
              className={inputClass}
              type="date"
              required
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </FormField>
          <Button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Record attendance"}
          </Button>
        </form>
      )}
      {user.role === "coordinator" && attendance && !attendance.confirmed_at && (
        <ConfirmButton
          className="mt-3"
          title={`Confirm attendance at ${requirement.requirement_type.name}?`}
          description={`The student recorded attendance on ${attendance.attended_on}. Confirming completes this requirement.`}
          confirmLabel="Confirm attendance"
          success="Attendance confirmed"
          onConfirm={() =>
            mutate(`/enrollments/${enrollmentId}/event-attendances/${attendance.id}/confirm`, {})
          }
          onDone={onSaved}
        >
          Confirm attendance
        </ConfirmButton>
      )}
      {message && (
        <p role="status" className="mt-2 text-sm">
          {message}
        </p>
      )}
    </section>
  );
}
