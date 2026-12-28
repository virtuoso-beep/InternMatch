import { displayPhone } from "@/lib/phone";
import { useEffect, useState, type ReactNode } from "react";
import {
  Award,
  Building2,
  CalendarDays,
  FileCheck2,
  HeartPulse,
  Mail,
  MapPin,
  Phone,
  UserRound,
} from "lucide-react";
import { api, mutate } from "@/lib/api";
import { ConfirmButton } from "./actions";
import { termName } from "@/lib/term";
import { Pill, ViewModal, studentName, type Tone } from "./ui";

type Requirement = {
  name: string;
  required: boolean;
  status: "approved" | "review" | "returned" | "missing" | "waiting_dean";
};
type History = {
  student: {
    student_number: string;
    /** As on the school record, recorded by the student in their Profile. */
    sex?: string | null;
    skills?: string[];
    user: {
      name: string;
      email: string | null;
      status?: string;
      profile: null | {
        address: string | null;
        contact_number: string | null;
        bio: string | null;
        preferred_internship_location: string | null;
        preferred_distance_km: number | null;
        preferred_cities: string[] | null;
        certificates?: { name: string; issuer: string | null; year: number | null }[] | null;
      };
    };
  };
  enrollments: {
    id: number;
    year_level: number;
    status: string;
    required_minutes: number;
    enrolled_on: string | null;
    term_label?: string | null;
    term_outcome?: "moved" | "not_continuing" | null;
    term_outcome_reason?: string | null;
    moved_to_term?: string | null;
    moved_from_term?: string | null;
    requirements?: Requirement[];
    endorsement?: { received_on: string | null; company: string | null } | null;
    clearance_list?: {
      kind: string;
      label: string;
      status: "cleared" | "pending";
      by: string | null;
      at: string | null;
    }[];
    rotation_areas?: string[];
    program_term: {
      program: { code: string };
      academic_term: { name: string; academic_year?: string };
    };
    placements: {
      id: number;
      status: string;
      starts_on: string;
      ends_on: string | null;
      closure_reason?: string | null;
      hours_done?: number;
      supervisor_name?: string | null;
      supervisor_evaluated?: boolean;
      intern_evaluated?: boolean;
      rotation_areas_done?: { areas: string[] } | null;
      host_establishment: { name: string };
      opportunity: { title: string } | null;
    }[];
  }[];
};

const REQ: Record<Requirement["status"], { label: string; tone: Tone }> = {
  approved: { label: "Approved", tone: "success" },
  review: { label: "Waiting for review", tone: "info" },
  waiting_dean: { label: "Waiting for the Dean", tone: "info" },
  returned: { label: "Returned to student", tone: "warn" },
  missing: { label: "Not submitted", tone: "muted" },
};
const PLACEMENT: Record<string, { label: string; tone: Tone }> = {
  completed: { label: "Completed", tone: "success" },
  incomplete: { label: "Incomplete (hours not finished)", tone: "warn" },
  active: { label: "Interning now", tone: "info" },
  approved: { label: "Approved, not started", tone: "info" },
  pending: { label: "Waiting for approval", tone: "muted" },
  cancelled: { label: "Cancelled", tone: "muted" },
  rejected: { label: "Not approved", tone: "muted" },
};
const day = (value: string | null | undefined) =>
  value
    ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString("en-PH", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "—";

function Line({
  icon: Icon,
  label,
  children,
}: {
  icon: typeof Mail;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-2">
      <Icon size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-muted-foreground" />
      <div className="min-w-0">
        <span className="text-xs text-muted-foreground">{label}</span>
        <p className="break-words">{children}</p>
      </div>
    </div>
  );
}

/** Student profiles → a student: contact details, then each semester with its requirements and internship. */
export function StudentHistory({
  enrollment,
  onClose,
}: {
  enrollment: number;
  onClose: () => void;
}) {
  const [data, setData] = useState<History | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    api<History>(`/coordinator-students/${enrollment}/history`)
      .then((value) => active && setData(value))
      .catch((cause: Error) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, [enrollment, revision]);
  const profile = data?.student.user.profile;
  return (
    <ViewModal
      open
      onClose={onClose}
      size="lg"
      title={data ? studentName(data.student.user) : "Student profile"}
      description={data ? `Student ID ${data.student.student_number}` : undefined}
    >
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading profile…</p>}
      {data && (
        <div className="space-y-4">
          <section className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-2">
            <Line icon={Mail} label="E-mail">
              {data.student.user.email || "Not provided"}
            </Line>
            <Line icon={UserRound} label="Gender">
              {data.student.sex === "male"
                ? "Male"
                : data.student.sex === "female"
                  ? "Female"
                  : "Not confirmed yet"}
            </Line>
            <Line icon={Phone} label="Contact number">
              {displayPhone(profile?.contact_number) || "Not provided"}
            </Line>
            <Line icon={MapPin} label="Address">
              {profile?.address || "Not provided"}
            </Line>
            <Line icon={UserRound} label="Account">
              {data.student.user.status === "pending"
                ? "Not activated yet (has not set a password)"
                : data.student.user.status === "disabled"
                  ? "Disabled"
                  : "Active"}
            </Line>
            <Line icon={Building2} label="Preferred places">
              {profile?.preferred_cities?.length
                ? profile.preferred_cities.join(", ")
                : profile?.preferred_internship_location || "No preference"}
              {" · "}
              {profile?.preferred_distance_km
                ? `within ${profile.preferred_distance_km} km`
                : "any distance"}
            </Line>
            <Line icon={FileCheck2} label="Skills">
              {data.student.skills?.length ? data.student.skills.join(", ") : "None recorded yet"}
            </Line>
            <Line icon={Award} label="Certificates">
              {profile?.certificates?.length
                ? profile.certificates
                    .map((c) =>
                      [c.name, c.issuer, c.year ? String(c.year) : null].filter(Boolean).join(", "),
                    )
                    .join(" · ")
                : "None listed"}
            </Line>
          </section>

          <h3 className="text-sm font-semibold">Semesters</h3>
          {data.enrollments.map((record) => {
            const required = record.required_minutes / 60;
            const reqs = record.requirements ?? [];
            const approved = reqs.filter((r) => r.status === "approved").length;
            return (
              <section key={record.id} className="rounded-lg border border-border">
                <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-2">
                  <p className="font-semibold">
                    {record.program_term.program.code} ·{" "}
                    {record.term_label ?? termName(record.program_term.academic_term)}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {record.term_outcome === "moved" && <Pill tone="muted">Moved</Pill>}
                    {record.term_outcome === "not_continuing" && (
                      <Pill tone="muted">Not continuing</Pill>
                    )}
                    {record.status === "withdrawn" && <Pill tone="muted">Withdrawn</Pill>}
                    <span className="text-xs text-muted-foreground">
                      Year {record.year_level} · {required} hours required · enrolled{" "}
                      {day(record.enrolled_on)}
                    </span>
                  </div>
                </header>
                <div className="space-y-3 px-3 py-3">
                  {record.term_outcome === "moved" && record.moved_to_term && (
                    <p className="text-xs text-muted-foreground">
                      Moved to {record.moved_to_term}.
                    </p>
                  )}
                  {record.moved_from_term && (
                    <p className="text-xs text-muted-foreground">
                      Moved here from {record.moved_from_term}.
                    </p>
                  )}
                  {record.term_outcome === "not_continuing" && (
                    <p className="text-xs text-muted-foreground">
                      Reason: {record.term_outcome_reason}
                    </p>
                  )}

                  <div>
                    <p className="mb-1 text-xs font-semibold text-muted-foreground">
                      Requirements: {approved} of {reqs.length} done
                    </p>
                    <ul className="grid gap-1 sm:grid-cols-2">
                      {reqs.map((r) => (
                        <li
                          key={r.name}
                          className="flex items-center justify-between gap-2 rounded-md bg-muted/30 px-2 py-1 text-xs"
                        >
                          <span className="truncate">{r.name}</span>
                          <Pill tone={REQ[r.status].tone}>{REQ[r.status].label}</Pill>
                        </li>
                      ))}
                    </ul>
                    {record.endorsement && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Endorsement letter received {day(record.endorsement.received_on)}
                        {record.endorsement.company ? ` (${record.endorsement.company})` : ""}.
                      </p>
                    )}
                  </div>

                  {(record.clearance_list?.length ?? 0) > 0 && (
                    <div>
                      <p className="mb-1 flex items-center gap-1 text-xs font-semibold text-muted-foreground">
                        <HeartPulse size={13} aria-hidden="true" />
                        Health checks before deployment (only Cleared or Pending is kept)
                      </p>
                      <ul className="grid gap-1 sm:grid-cols-2">
                        {record.clearance_list!.map((c) => (
                          <li
                            key={c.kind}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/30 px-2 py-1 text-xs"
                          >
                            <span className="min-w-0">
                              {c.label}
                              {c.by && (
                                <span className="block text-muted-foreground">
                                  Marked by {c.by}, {day(c.at)}
                                </span>
                              )}
                            </span>
                            <span className="flex items-center gap-1.5">
                              <Pill tone={c.status === "cleared" ? "success" : "warn"}>
                                {c.status === "cleared" ? "Cleared" : "Pending"}
                              </Pill>
                              {record.status === "enrolled" && (
                                <ConfirmButton
                                  size="sm"
                                  variant="outline"
                                  title={
                                    c.status === "cleared"
                                      ? `Mark ${c.label} as Pending?`
                                      : `Mark ${c.label} as Cleared?`
                                  }
                                  description={
                                    c.status === "cleared"
                                      ? "The deployment cannot start until it is Cleared again."
                                      : "Only the result is saved, with your name and the date. No health details are stored."
                                  }
                                  confirmLabel={
                                    c.status === "cleared" ? "Mark Pending" : "Mark Cleared"
                                  }
                                  success="Saved"
                                  onConfirm={() =>
                                    mutate(`/coordinator-students/${record.id}/clearances`, {
                                      kind: c.kind,
                                      status: c.status === "cleared" ? "pending" : "cleared",
                                    })
                                  }
                                  onDone={() => setRevision((v) => v + 1)}
                                >
                                  {c.status === "cleared" ? "Mark Pending" : "Mark Cleared"}
                                </ConfirmButton>
                              )}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {record.placements.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No internship in this semester (not placed).
                    </p>
                  ) : (
                    record.placements.map((placement) => {
                      const state = PLACEMENT[placement.status] ?? {
                        label: placement.status,
                        tone: "muted" as Tone,
                      };
                      const done = placement.hours_done ?? 0;
                      const percent = required
                        ? Math.min(100, Math.round((done / required) * 100))
                        : 0;
                      return (
                        <div key={placement.id} className="rounded-md border border-border p-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="font-medium">{placement.host_establishment.name}</p>
                            <Pill tone={state.tone}>{state.label}</Pill>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {placement.opportunity?.title || "No opportunity recorded"}
                            {placement.supervisor_name
                              ? ` · Supervisor: ${placement.supervisor_name}`
                              : ""}
                          </p>
                          <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                            <CalendarDays size={13} aria-hidden="true" />
                            {day(placement.starts_on)} – {day(placement.ends_on)}
                          </p>
                          <div className="mt-2">
                            <div className="flex justify-between text-xs">
                              <span>Hours</span>
                              <span className="tabular-nums">
                                {done} of {required}
                              </span>
                            </div>
                            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                              <div
                                className="h-full rounded-full bg-brand"
                                style={{ width: `${percent}%` }}
                              />
                            </div>
                          </div>
                          {(record.rotation_areas?.length ?? 0) > 0 && (
                            <p className="mt-2 text-xs text-muted-foreground">
                              Areas covered:{" "}
                              {
                                record.rotation_areas!.filter((area) =>
                                  placement.rotation_areas_done?.areas.includes(area),
                                ).length
                              }{" "}
                              of {record.rotation_areas!.length}
                            </p>
                          )}
                          <p className="mt-2 text-xs text-muted-foreground">
                            Supervisor's evaluation:{" "}
                            {placement.supervisor_evaluated ? "submitted" : "not yet"} · Intern's
                            evaluation of the company:{" "}
                            {placement.intern_evaluated ? "submitted" : "not yet"}
                          </p>
                          {placement.closure_reason && (
                            <p className="mt-1 text-xs text-muted-foreground">
                              Why it ended: {placement.closure_reason}
                            </p>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </ViewModal>
  );
}
