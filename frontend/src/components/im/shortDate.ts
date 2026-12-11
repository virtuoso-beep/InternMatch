/** "Dec 19, 2026" from "2026-12-19"; empty when there is no date. */
export const shortDate = (value: string | null) =>
  value
    ? new Date(`${value}T00:00:00`).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "";
