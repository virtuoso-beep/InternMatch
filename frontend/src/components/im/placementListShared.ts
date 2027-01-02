/** Shared types and helpers of the final placement list screens. */
export type ListStudent = {
  enrollment_id: number;
  student: string;
  student_number: string;
  places: {
    host_id: number;
    company: string;
    starts_on: string | null;
    ends_on: string | null;
    supervisor: string | null;
  }[];
};
export type ListChange = {
  type: "added" | "moved" | "removed";
  student: string;
  student_number: string;
  from: string[];
  to: string[];
};
export type NotReady = {
  no_company: { name: string; waiting: boolean }[];
  agreement: { company: string; students: number; none: boolean }[];
  slots: { company: string; students: number; slots: number }[];
};
export type ListVersion = {
  id: number;
  program: string;
  batch: string | null;
  version: number;
  file_name: string;
  file_size: number;
  is_pdf: boolean;
  /** Null: sent as a file only, before the system made the list. */
  student_count: number | null;
  changes: ListChange[] | null;
  /** Every internship of this batch has ended. */
  finished: boolean;
  coordinator_notes: string | null;
  status: "pending" | "approved" | "returned";
  status_label: string;
  submitted_by: string | null;
  submitted_at: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  dean_remarks: string | null;
  can_review: boolean;
};
export type BatchState = {
  programs: { id: number; code: string }[];
  program_id: number;
  status: "not_submitted" | ListVersion["status"];
  status_label: string;
  can_submit: boolean;
  finished: boolean;
  versions: ListVersion[];
  /** Only when asked for (with=list). */
  list?: {
    students: ListStudent[];
    changes: ListChange[];
    not_ready: NotReady | null;
    fingerprint: string;
  };
};

export const LIST_TONE: Record<BatchState["status"], "muted" | "success" | "warn" | "danger"> = {
  not_submitted: "muted",
  pending: "warn",
  approved: "success",
  returned: "danger",
};
export const when = (value: string | null) =>
  value
    ? new Date(value).toLocaleDateString("en-PH", {
        month: "long",
        day: "numeric",
        year: "numeric",
      })
    : "—";
export const fileUrl = (id: number, download = false) =>
  `/api/v1/placement-lists/${id}/file${download ? "?download=1" : ""}`;

/** The Dean's approval slip (a generated PDF carrying the Dean's saved signature). */
export const slipUrl = (id: number) => `/api/v1/placement-lists/${id}/slip`;

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** Everything that is not ready, in plain words, with the page where it is fixed. */
export function notReadyRows(notReady: NotReady | null) {
  if (!notReady) return [];
  return [
    ...notReady.no_company.map((s) => ({
      name: s.name,
      why: s.waiting ? "The company is waiting for your approval" : "No company yet",
      href: "/coordinator/approvals",
    })),
    ...notReady.agreement.map((a) => ({
      name: a.company,
      why: `${a.none ? "No valid agreement" : "The agreement does not cover the internship dates"} (${plural(a.students, "student")})`,
      href: "/coordinator/moa",
    })),
    ...notReady.slots.map((c) => ({
      name: c.company,
      why: `${plural(c.students, "student")} for ${plural(c.slots, "slot")}`,
      href: "/coordinator/hosts",
    })),
  ];
}

/** "2 added, 1 moved" */
export function changeSummary(changes: ListChange[]) {
  return (["added", "moved", "removed"] as const)
    .map((type) => [changes.filter((c) => c.type === type).length, type] as const)
    .filter(([count]) => count > 0)
    .map(([count, type]) => `${count} ${type}`)
    .join(", ");
}

/** "Aug 10 to Dec 18, 2026" */
export function dates(from: string | null, to: string | null) {
  const day = (value: string, year: boolean) =>
    new Date(`${value}T00:00:00`).toLocaleDateString("en-PH", {
      month: "short",
      day: "numeric",
      ...(year ? { year: "numeric" } : {}),
    });
  if (!from) return "No dates yet";
  if (!to) return `From ${day(from, true)}`;
  return `${day(from, from.slice(0, 4) !== to.slice(0, 4))} to ${day(to, true)}`;
}
