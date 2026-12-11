/** Shared types and helpers of the final placement list screens. */
export type ListVersion = {
  id: number;
  program: string;
  batch: string | null;
  version: number;
  file_name: string;
  file_size: number;
  is_pdf: boolean;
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
  versions: ListVersion[];
};

export const LIST_TONE: Record<BatchState["status"], "muted" | "info" | "success" | "warn"> = {
  not_submitted: "muted",
  pending: "info",
  approved: "success",
  returned: "warn",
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
