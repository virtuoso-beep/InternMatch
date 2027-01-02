type Words = {
  host_name: string;
  title: string;
  description?: string | null;
  tasks?: string | null;
};

/** What the import writes by itself: "Law Enforcement (PNP). Law Enforcement (PNP). Rotation code DNPPO. Location: …" */
const NOTE = /\bRotation code \S+\. Location: /;

/**
 * An opening in words for a student. A title that only repeats the company ("Practicum at …") gives way to the type
 * of work, and texts the import filled in by itself are left out. Everything a coordinator wrote is shown as it is.
 */
export function openingText({ host_name, title, description, tasks }: Words) {
  const about = description?.trim() ?? "";
  const note = NOTE.test(about);
  const repeats = title.trim() === `Practicum at ${host_name}`;
  return {
    type: repeats ? (note && about.split(". ")[0]) || "Practicum" : title,
    about: note ? "" : about,
    tasks: tasks?.trim().startsWith(`Practicum work at ${host_name}`) ? "" : (tasks?.trim() ?? ""),
  };
}

/** "UM Tagum College - In-Campus Criminology Practicum" is said as "UM Tagum College". */
export const campusName = (name: string) => name.split(/ [-–] In-Campus\b/i)[0]!;
