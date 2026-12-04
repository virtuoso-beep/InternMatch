/**
 * When an internship should finish: the program's required hours at the daily limit, counting working days
 * only (Monday to Friday, skipping holidays). Used for placement end dates and enrollment target completion.
 */
export type Plan = { hours: number; perDay: number; holidays: string[] };

export const isoDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** The last working day when starting on `start` (YYYY-MM-DD), and how many working days that is. */
export function endAfter(start: string, plan: Plan): { end: string; days: number } {
  const days = Math.max(1, Math.ceil(plan.hours / plan.perDay));
  const d = new Date(`${start}T00:00:00`);
  let counted = 0;
  for (let guard = 0; guard < 2000; guard++) {
    const iso = isoDate(d);
    if (d.getDay() !== 0 && d.getDay() !== 6 && !plan.holidays.includes(iso)) {
      counted++;
      if (counted === days) return { end: iso, days };
    }
    d.setDate(d.getDate() + 1);
  }
  return { end: start, days };
}
