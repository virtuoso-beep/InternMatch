import type { Tone } from "@/lib/status";

/**
 * Attendance statuses, the same words on every screen (student, supervisor, coordinator). The stored values stay
 * as they were: "verified" is Approved and "flagged" is Rejected, so older records keep working.
 */
export const ATTENDANCE_STATUS: Record<string, { label: string; tone: Tone; meaning: string }> = {
  pending: { label: "Pending", tone: "info", meaning: "Waiting for the supervisor" },
  verified: { label: "Approved", tone: "success", meaning: "Verified: counts toward the hours" },
  flagged: { label: "Rejected", tone: "danger", meaning: "Needs correction" },
  returned: { label: "Returned", tone: "warn", meaning: "Sent back by the coordinator" },
  disputed: { label: "Disputed", tone: "brand", meaning: "The coordinator decides" },
};
