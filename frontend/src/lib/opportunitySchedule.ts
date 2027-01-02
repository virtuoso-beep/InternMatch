/** Working days of an opportunity, in week order (keys match backend Opportunity::WORK_DAYS). */
export const WORK_DAYS = [
  ["mon", "Mon"],
  ["tue", "Tue"],
  ["wed", "Wed"],
  ["thu", "Thu"],
  ["fri", "Fri"],
  ["sat", "Sat"],
  ["sun", "Sun"],
] as const;

export type OpportunitySchedule = {
  work_days?: string[] | null;
  daily_start?: string | null;
  daily_end?: string | null;
};

const clock = (value: string) => {
  const [hour = 0, minute = 0] = value.split(":").map(Number);
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
};

/** "Mon to Fri, 8:00 AM to 5:00 PM". Three or more days in a row are shortened to a range. */
export function scheduleText({ work_days, daily_start, daily_end }: OpportunitySchedule): string {
  const picked = WORK_DAYS.map(([key], index) => (work_days?.includes(key) ? index : -1)).filter(
    (index) => index >= 0,
  );
  const first = picked[0];
  const last = picked[picked.length - 1];
  const inARow =
    first !== undefined &&
    last !== undefined &&
    picked.length > 2 &&
    last - first === picked.length - 1;
  const days = inARow
    ? `${WORK_DAYS[first]![1]} to ${WORK_DAYS[last]![1]}`
    : picked.map((index) => WORK_DAYS[index]![1]).join(", ");
  const hours =
    daily_start && daily_end
      ? `${clock(daily_start)} to ${clock(daily_end)}${daily_end < daily_start ? " (next day)" : ""}`
      : "";
  return [days, hours].filter(Boolean).join(", ") || "Not set";
}
