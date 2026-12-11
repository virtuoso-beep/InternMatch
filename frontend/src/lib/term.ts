/**
 * A term as people say it, the same rule as the server (AcademicCalendar::label): "AY 2026–2027 · 1st Semester".
 * Works with the stored name ("First Semester") and academic year ("2026-2027"), or a name that already holds
 * the year ("AY 2025–2026 First Semester"). A label sent by the server is used as it is.
 */
export function termName(
  term?: { name?: string | null; academic_year?: string | null; label?: string | null } | null,
): string {
  if (!term) return "";
  if (term.label) return term.label;
  const name = (term.name ?? "").trim();
  let semester = /\b(first|1st)\b/i.test(name)
    ? "1st Semester"
    : /\b(second|2nd)\b/i.test(name)
      ? "2nd Semester"
      : /\bsummer\b/i.test(name)
        ? "Summer"
        : name;
  // A tag in brackets tells two terms of the same semester apart, e.g. "First Semester (Real history)".
  const tag = name.match(/\(([^)]+)\)\s*$/);
  if (semester !== name && tag?.[1]) semester += ` (${tag[1].trim()})`;
  let year = (term.academic_year ?? "").trim();
  if (!year) {
    const found = name.match(/(20\d\d)\s*[-–]\s*(20\d\d)/);
    if (found) year = `${found[1]}-${found[2]}`;
  }
  return year ? `AY ${year.replace("-", "–")} · ${semester}` : semester;
}

type DatedTerm = {
  name?: string | null;
  academic_year?: string | null;
  label?: string | null;
  label_with_dates?: string | null;
  starts_on?: string | null;
  ends_on?: string | null;
  dates_approximate?: boolean | null;
};

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * A term in a dropdown, with its dates, the same rule as the server (AcademicCalendar::label with dates):
 * "AY 2026–2027 · 1st Semester · Aug – Dec 18, 2026"; across years "· Nov 2025 – Mar 27, 2026"; a term
 * without exact days "· Jan – May 2026". Without dates it is the plain name.
 */
export function termWithDates(term?: DatedTerm | null): string {
  if (!term) return "";
  if (term.label_with_dates) return term.label_with_dates;
  const name = termName(term);
  if (!term.starts_on || !term.ends_on) return name;
  const from = new Date(`${term.starts_on.slice(0, 10)}T00:00:00`);
  const to = new Date(`${term.ends_on.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return name;
  const sameYear = from.getFullYear() === to.getFullYear();
  const start = sameYear
    ? MONTH[from.getMonth()]
    : `${MONTH[from.getMonth()]} ${from.getFullYear()}`;
  const end = term.dates_approximate
    ? `${MONTH[to.getMonth()]} ${to.getFullYear()}`
    : `${MONTH[to.getMonth()]} ${to.getDate()}, ${to.getFullYear()}`;
  return `${name} · ${start} – ${end}`;
}
