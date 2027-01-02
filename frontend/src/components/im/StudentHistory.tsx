import { displayPhone } from "@/lib/phone";
import { useEffect, useState, type ReactNode } from "react";
import {
  Award,
  CalendarDays,
  ChevronRight,
  CircleUserRound,
  Mail,
  MapPin,
  Phone,
  UserRound,
  UserRoundCheck,
} from "lucide-react";
import { api, mutate } from "@/lib/api";
import { ConfirmButton } from "./actions";
import { ProgressBar } from "./DashboardSteps";
import { CheckRow, Mark, RecordAvatar, RecordCard, RecordPanel, RecordTabs } from "./RecordWindow";
import { Select } from "./Select";
import { termName } from "@/lib/term";
import { Pill, ViewModal, cx, studentName, type Tone } from "./ui";

type Requirement = {
  name: string;
  required: boolean;
  status: "approved" | "review" | "returned" | "missing" | "waiting_dean";
};
type StudentRecord = {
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
    hours_total?: number;
    hours_before?: number;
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

type Enrollment = StudentRecord["enrollments"][number];
type Placement = Enrollment["placements"][number];

/** Requirement groups in the order a coordinator acts on them; the note is read beside the name on the Overview. */
const GROUPS: { status: Requirement["status"]; label: string; note?: string }[] = [
  { status: "returned", label: "Returned to student", note: "Returned" },
  { status: "missing", label: "Not submitted" },
  { status: "review", label: "Waiting for review", note: "Waiting for review" },
  { status: "waiting_dean", label: "Waiting for the Dean", note: "Waiting for the Dean" },
  { status: "approved", label: "Approved" },
];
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

const ORDER = ["active", "completed", "incomplete", "approved", "pending"];
const rank = (status: string) => (ORDER.indexOf(status) + ORDER.length + 1) % (ORDER.length + 1);
/** "Aug 18 to Nov 16, 2026": the first year is left out when both are the same. */
const span = (from: string, to: string | null) => {
  if (!to) return `From ${day(from)}`;
  const start = from.slice(0, 4) === to.slice(0, 4) ? day(from).replace(/, \d{4}$/, "") : day(from);
  return `${start} to ${day(to)}`;
};
const hours = (value: number) => value.toLocaleString("en-PH", { maximumFractionDigits: 2 });
/** "1st Semester, AY 2026–2027" */
const semester = (record: Enrollment) =>
  termName(record.program_term.academic_term).split(" · ").reverse().join(", ");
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
    <div className="flex items-start gap-3">
      <Icon
        size={19}
        strokeWidth={1.7}
        aria-hidden="true"
        className="mt-0.5 shrink-0 text-muted-foreground"
      />
      <div className="min-w-0">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="text-[0.9375rem] font-medium break-words">{children}</p>
      </div>
    </div>
  );
}

/** Students → View: one semester at a time, in three tabs (Overview, Requirements, Personal details). */
export function StudentHistory({
  enrollment,
  onClose,
}: {
  enrollment: number;
  onClose: () => void;
}) {
  const [data, setData] = useState<StudentRecord | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [tab, setTab] = useState<Tab>("overview");
  const [chosen, setChosen] = useState(enrollment);
  useEffect(() => {
    let active = true;
    setError("");
    api<StudentRecord>(`/coordinator-students/${enrollment}/history`)
      .then((value) => active && setData(value))
      .catch((cause: Error) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, [enrollment, revision]);
  const record = data?.enrollments.find((item) => item.id === chosen) ?? data?.enrollments[0];
  const name = data ? studentName(data.student.user) : "Student";
  const open = record?.requirements?.filter((item) => item.status !== "approved") ?? [];
  const missing = open.filter(
    (item) => item.status === "missing" || item.status === "returned",
  ).length;
  const names = data?.enrollments.map(semester) ?? [];
  return (
    <ViewModal
      open
      onClose={onClose}
      size="record"
      title={name}
      description={
        data && record
          ? `Student ID ${data.student.student_number} · ${record.program_term.program.code}, Year ${record.year_level ?? "not recorded"}`
          : undefined
      }
      header={{
        lead: <RecordAvatar name={data ? name : ""} />,
        aside: data && record && (
          <Select
            aria-label="Semester"
            value={String(record.id)}
            onChange={(event) => setChosen(Number(event.target.value))}
            className="min-h-10 font-medium max-sm:w-full"
          >
            {data.enrollments.map((item, index) => (
              <option key={item.id} value={item.id}>
                {names[index]}
                {names.filter((other) => other === names[index]).length > 1
                  ? ` (${item.program_term.program.code}, enrolled ${day(item.enrolled_on)})`
                  : ""}
              </option>
            ))}
          </Select>
        ),
        tabs: (
          <RecordTabs
            id="student"
            label="Student record"
            value={tab}
            onChange={setTab}
            tabs={[
              { id: "overview", label: "Overview" },
              {
                id: "requirements",
                label: "Requirements",
                badge: missing
                  ? { count: missing, word: "missing" }
                  : { count: open.length, word: "waiting" },
              },
              { id: "details", label: "Personal details" },
            ]}
          />
        ),
      }}
    >
      {error && (
        <p role="alert" className="mb-4 text-[0.9375rem]">
          {error}{" "}
          <button
            type="button"
            className="font-semibold text-brand underline"
            onClick={() => setRevision((value) => value + 1)}
          >
            Try again
          </button>
        </p>
      )}
      {!data && !error && <p role="status">Loading profile…</p>}
      {data && record && (
        <RecordPanel id="student" tab={tab}>
          {tab === "overview" && (
            <Overview record={record} open={open} onRequirements={() => setTab("requirements")} />
          )}
          {tab === "requirements" && (
            <Requirements record={record} onSaved={() => setRevision((value) => value + 1)} />
          )}
          {tab === "details" && <Details student={data.student} record={record} />}
        </RecordPanel>
      )}
    </ViewModal>
  );
}

type Tab = "overview" | "requirements" | "details";

/** What happened to the enrollment itself: withdrawn, moved or not continuing. */
function TermNotes({ record }: { record: Enrollment }) {
  const notes = [
    record.status === "withdrawn" && "Withdrawn from this semester.",
    record.term_outcome === "moved" &&
      (record.moved_to_term ? `Moved to ${record.moved_to_term}.` : "Moved to another semester."),
    record.moved_from_term && `Moved here from ${record.moved_from_term}.`,
    record.term_outcome === "not_continuing" &&
      `Not continuing.${record.term_outcome_reason ? ` Reason: ${record.term_outcome_reason}` : ""}`,
  ].filter((note): note is string => !!note);
  if (!notes.length) return null;
  return (
    <div className="mb-4 rounded-xl bg-info-soft px-4 py-3 text-[0.9375rem] text-info">
      {notes.map((note) => (
        <p key={note}>{note}</p>
      ))}
    </div>
  );
}

function Overview({
  record,
  open,
  onRequirements,
}: {
  record: Enrollment;
  open: Requirement[];
  onRequirements: () => void;
}) {
  const total = record.requirements?.length ?? 0;
  const pending = record.clearance_list?.filter((item) => item.status === "pending").length ?? 0;
  const placements = [...record.placements].sort(
    (a, b) => rank(a.status) - rank(b.status) || b.starts_on.localeCompare(a.starts_on),
  );
  const [main, ...others] = placements;
  // Returned papers first, as on the Requirements tab.
  const rows = GROUPS.flatMap((group) =>
    open.filter((item) => item.status === group.status).map((item) => ({ item, note: group.note })),
  );
  return (
    <>
      <TermNotes record={record} />
      <div
        className={cx(
          "grid items-start gap-4 md:grid-cols-[5fr_4fr]",
          others.length === 0 && "md:items-stretch",
        )}
      >
        <div className="space-y-4">
          {!main && (
            <RecordCard className="h-full">
              <p className="text-sm text-muted-foreground">Internship</p>
              <h3 className="text-lg font-semibold">Not placed yet</h3>
              <p className="mt-1 mb-4 text-[0.9375rem] text-muted-foreground">
                No internship in this semester.
              </p>
              <Hours done={record.hours_total ?? 0} record={record} />
              <Letter record={record} className="mt-4" />
            </RecordCard>
          )}
          {main && <Internship placement={main} record={record} only={others.length === 0} />}
          {others.length > 0 && (
            <RecordCard>
              <h3 className="mb-2.5 text-base font-semibold">Other companies ({others.length})</h3>
              {others.map((placement) => (
                <OtherInternship key={placement.id} placement={placement} record={record} />
              ))}
            </RecordCard>
          )}
        </div>
        <RecordCard>
          <div className="flex items-baseline justify-between gap-3 pb-2.5">
            <h3 className="text-base font-semibold">
              {open.length === 0
                ? "Requirements"
                : open.every((item) => item.status === "missing")
                  ? "Still missing"
                  : "Not done yet"}
            </h3>
            {total > 0 && (
              <span className="shrink-0 text-[0.9375rem] text-muted-foreground tabular-nums">
                {total - open.length} of {total} done
              </span>
            )}
          </div>
          <ul>
            {rows.map(({ item, note }) => (
              <CheckRow key={item.name} done={false} note={note}>
                {item.name}
              </CheckRow>
            ))}
            {open.length === 0 && (
              <CheckRow done={total > 0}>
                {total > 0
                  ? "All requirements are approved"
                  : "No requirements set for this semester"}
              </CheckRow>
            )}
            {pending > 0 && (
              <CheckRow done={false} note={`${pending} pending`}>
                Health checks
              </CheckRow>
            )}
          </ul>
          {(total > 0 || (record.clearance_list?.length ?? 0) > 0) && (
            <button
              type="button"
              onClick={onRequirements}
              className="mt-1 min-h-9 rounded-md text-[0.9375rem] font-medium text-brand hover:underline focus-visible:outline-2 focus-visible:outline-brand"
            >
              {total > 0 ? `See all ${total} requirements` : "See health checks"}
            </button>
          )}
        </RecordCard>
      </div>
    </>
  );
}

function Hours({
  done,
  record,
  label = "Hours",
}: {
  done: number;
  record: Enrollment;
  label?: string;
}) {
  const required = record.required_minutes / 60;
  const before = record.hours_before ?? 0;
  return (
    <div>
      <div className="mb-2 flex justify-between gap-3 text-[0.9375rem] font-semibold">
        <span>{label}</span>
        <span className={cx("tabular-nums", required > 0 && done >= required && "text-success")}>
          {hours(done)} of {hours(required)}
        </span>
      </div>
      <ProgressBar done={done} of={required} />
      {before > 0 && (
        <p className="mt-1.5 text-sm text-muted-foreground">
          {hours(record.hours_total ?? 0)} in total, with {hours(before)} from the earlier semester
        </p>
      )}
    </div>
  );
}

function Letter({
  record,
  company,
  className,
}: {
  record: Enrollment;
  company?: string;
  className?: string;
}) {
  const letter = record.endorsement;
  if (!letter) return null;
  return (
    <ul className={className}>
      <CheckRow done>
        Endorsement letter received{letter.received_on ? ` ${day(letter.received_on)}` : ""}
        {letter.company && letter.company !== company ? ` (${letter.company})` : ""}
      </CheckRow>
    </ul>
  );
}

function Internship({
  placement,
  record,
  only,
}: {
  placement: Placement;
  record: Enrollment;
  /** The only internship of the semester; with more, the bar shows the hours of all of them together. */
  only: boolean;
}) {
  const state = PLACEMENT[placement.status] ?? { label: placement.status, tone: "muted" as Tone };
  const company = placement.host_establishment.name;
  // The bar is the whole requirement, so hours of other companies and of an earlier semester count in it.
  const done =
    !only || (record.hours_before ?? 0) > 0
      ? (record.hours_total ?? 0)
      : (placement.hours_done ?? 0);
  return (
    <RecordCard className={cx(only && "h-full")}>
      <div className="mb-5 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">Internship</p>
          <h3 className="text-lg leading-snug font-semibold break-words">{company}</h3>
          <p className="text-[0.9375rem] text-muted-foreground">
            {placement.opportunity?.title || "No position recorded"}
          </p>
        </div>
        <Pill tone={state.tone}>{state.label}</Pill>
      </div>
      <Hours done={done} record={record} label={only ? "Hours" : "Hours in all companies"} />
      <div className="mt-4 mb-4 grid gap-3 sm:grid-cols-2">
        <Line icon={UserRoundCheck} label="Supervisor">
          {placement.supervisor_name || "Not assigned"}
        </Line>
        <Line icon={CalendarDays} label="Dates">
          {span(placement.starts_on, placement.ends_on)}
        </Line>
      </div>
      <Checks placement={placement} record={record} />
      <Letter record={record} company={company} />
      <WhyEnded placement={placement} />
    </RecordCard>
  );
}

/** Areas covered and both evaluations of one internship. */
function Checks({ placement, record }: { placement: Placement; record: Enrollment }) {
  const areas = record.rotation_areas ?? [];
  const covered = areas.filter((area) =>
    placement.rotation_areas_done?.areas.includes(area),
  ).length;
  return (
    <ul>
      {areas.length > 0 && (
        <CheckRow done={covered === areas.length}>
          {covered} of {areas.length} areas covered
        </CheckRow>
      )}
      <CheckRow done={!!placement.supervisor_evaluated}>
        Supervisor’s evaluation {placement.supervisor_evaluated ? "submitted" : "not submitted yet"}
      </CheckRow>
      <CheckRow done={!!placement.intern_evaluated}>
        Student’s evaluation of the company{" "}
        {placement.intern_evaluated ? "submitted" : "not submitted yet"}
      </CheckRow>
    </ul>
  );
}

function WhyEnded({ placement }: { placement: Placement }) {
  if (!placement.closure_reason) return null;
  return (
    <p className="border-t border-border pt-2.5 text-[0.9375rem] text-muted-foreground">
      Why it ended: {placement.closure_reason}
    </p>
  );
}

/** Another internship of the same semester, such as an earlier station of a rotation: one line that opens. */
function OtherInternship({ placement, record }: { placement: Placement; record: Enrollment }) {
  const state = PLACEMENT[placement.status] ?? { label: placement.status, tone: "muted" as Tone };
  return (
    <details className="group border-t border-border">
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-md py-2.5 hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
        <ChevronRight
          size={17}
          aria-hidden="true"
          className="shrink-0 text-muted-foreground transition-transform group-open:rotate-90"
        />
        <span className="min-w-0 flex-1">
          <span className="block text-[0.9375rem] font-medium break-words">
            {placement.host_establishment.name}
          </span>
          <span className="block text-sm text-muted-foreground">
            {span(placement.starts_on, placement.ends_on)} · {hours(placement.hours_done ?? 0)}{" "}
            hours
          </span>
        </span>
        <Pill tone={state.tone}>{state.label}</Pill>
      </summary>
      <div className="pb-2 pl-7">
        <p className="mb-2.5 text-sm text-muted-foreground">
          {placement.opportunity?.title || "No position recorded"}
          <span className="block">Supervisor: {placement.supervisor_name || "Not assigned"}</span>
        </p>
        <Checks placement={placement} record={record} />
        <WhyEnded placement={placement} />
      </div>
    </details>
  );
}

function Requirements({ record, onSaved }: { record: Enrollment; onSaved: () => void }) {
  const all = record.requirements ?? [];
  const checks = record.clearance_list ?? [];
  return (
    <div className="space-y-4">
      {all.length === 0 && (
        <RecordCard>
          <p className="text-[0.9375rem] text-muted-foreground">
            No requirements set for this semester.
          </p>
        </RecordCard>
      )}
      {GROUPS.map((group) => {
        const items = all.filter((item) => item.status === group.status);
        if (!items.length) return null;
        const done = group.status === "approved";
        return (
          <RecordCard key={group.status}>
            <h3 className="mb-3 text-base font-semibold">
              {group.label} ({items.length})
            </h3>
            <ul className={cx("grid gap-x-6 gap-y-3.5 sm:grid-cols-2", done && "md:grid-cols-3")}>
              {items.map((item) => (
                <li key={item.name} className="flex items-start gap-3 text-[0.9375rem]">
                  <span className="mt-0.5">
                    <Mark done={done} />
                  </span>
                  <span className="min-w-0 break-words">{item.name}</span>
                </li>
              ))}
            </ul>
          </RecordCard>
        );
      })}
      {checks.length > 0 && (
        <RecordCard>
          <h3 className="text-base font-semibold">Health checks before deployment</h3>
          <p className="mb-3 text-sm text-muted-foreground">Only Cleared or Pending is kept.</p>
          <ul>
            {checks.map((check) => {
              const cleared = check.status === "cleared";
              return (
                <li
                  key={check.kind}
                  className="flex flex-wrap items-center gap-3 border-t border-border py-2.5 text-[0.9375rem]"
                >
                  <Mark done={cleared} />
                  <span className="min-w-0 flex-1">
                    {check.label}
                    {check.by && (
                      <span className="block text-sm text-muted-foreground">
                        Marked by {check.by}, {day(check.at)}
                      </span>
                    )}
                  </span>
                  <Pill tone={cleared ? "success" : "warn"}>{cleared ? "Cleared" : "Pending"}</Pill>
                  {record.status === "enrolled" && (
                    <ConfirmButton
                      size="sm"
                      variant="outline"
                      title={
                        cleared
                          ? `Mark ${check.label} as Pending?`
                          : `Mark ${check.label} as Cleared?`
                      }
                      description={
                        cleared
                          ? "The deployment cannot start until it is Cleared again."
                          : "Only the result is saved, with your name and the date. No health details are stored."
                      }
                      confirmLabel={cleared ? "Mark Pending" : "Mark Cleared"}
                      success="Saved"
                      onConfirm={() =>
                        mutate(`/coordinator-students/${record.id}/clearances`, {
                          kind: check.kind,
                          status: cleared ? "pending" : "cleared",
                        })
                      }
                      onDone={onSaved}
                    >
                      {cleared ? "Mark Pending" : "Mark Cleared"}
                    </ConfirmButton>
                  )}
                </li>
              );
            })}
          </ul>
        </RecordCard>
      )}
    </div>
  );
}

function Details({ student, record }: { student: StudentRecord["student"]; record: Enrollment }) {
  const profile = student.user.profile;
  const status = student.user.status;
  const certificates = profile?.certificates ?? [];
  const places = profile?.preferred_cities?.length
    ? profile.preferred_cities.join(", ")
    : profile?.preferred_internship_location || "No preference";
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <RecordCard>
        <h3 className="mb-3 text-base font-semibold">Contact</h3>
        <div className="space-y-3.5">
          <Line icon={Mail} label="Email">
            {student.user.email || "Not provided"}
          </Line>
          <Line icon={Phone} label="Contact number">
            {displayPhone(profile?.contact_number) || "Not provided"}
          </Line>
          <Line icon={MapPin} label="Address">
            {profile?.address || "Not provided"}
          </Line>
          <Line icon={UserRound} label="Gender">
            {student.sex === "male"
              ? "Male"
              : student.sex === "female"
                ? "Female"
                : "Not confirmed yet"}
          </Line>
          <Line icon={CircleUserRound} label="Account">
            {status === "pending"
              ? "Not activated yet (has not set a password)"
              : status === "disabled"
                ? "Disabled"
                : "Active"}
          </Line>
          <Line icon={CalendarDays} label="Enrolled this semester">
            {record.enrolled_on ? day(record.enrolled_on) : "Not recorded"}
          </Line>
        </div>
      </RecordCard>
      <RecordCard className="space-y-5">
        <div>
          <h3 className="mb-3 text-base font-semibold">Skills</h3>
          {student.skills?.length ? (
            <ul className="flex flex-wrap gap-2">
              {student.skills.map((skill) => (
                <li
                  key={skill}
                  className="rounded-full bg-muted px-3 py-1 text-sm font-medium text-muted-foreground"
                >
                  {skill}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[0.9375rem] text-muted-foreground">None recorded yet</p>
          )}
        </div>
        <div>
          <h3 className="mb-1 text-base font-semibold">Certificates</h3>
          {certificates.length ? (
            <ul className="divide-y divide-border">
              {certificates.map((item, index) => (
                <li key={index} className="flex items-start gap-3 py-2.5 text-[0.9375rem]">
                  <Award
                    size={19}
                    strokeWidth={1.7}
                    aria-hidden="true"
                    className="mt-0.5 shrink-0 text-warn"
                  />
                  <span className="min-w-0 break-words">
                    {item.name}
                    {(item.issuer || item.year) && (
                      <span className="block text-sm text-muted-foreground">
                        {[item.issuer, item.year].filter(Boolean).join(", ")}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[0.9375rem] text-muted-foreground">None listed</p>
          )}
        </div>
        <div>
          <h3 className="mb-0.5 text-base font-semibold">Preferred places</h3>
          <p className="text-[0.9375rem] text-muted-foreground">
            {places},{" "}
            {profile?.preferred_distance_km
              ? `within ${profile.preferred_distance_km} km`
              : "any distance"}
          </p>
        </div>
      </RecordCard>
    </div>
  );
}
