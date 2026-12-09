/** Types and helpers for the official UM evaluation forms (see OfficialEvaluationForm.tsx). */
export const STUDENT_FORM = "F-13050-010";
export const HTE_FORM = "F-13050-026";

export type FormCriterion = { id: number; name: string; max_score: string; weight: string };
export type TaskLine = { task: string; hours: string; rating: string };
export type FormDetails = {
  course: string;
  department: string;
  subject: string;
  company_department: string;
  semester: string;
  school_year: string;
  duration: string;
  hours: string;
  hte_supervisor: string;
  coordinator: string;
  tasks: TaskLine[];
  /** Who signed F-13050-010 and when. The images stay on the server and appear only in the generated PDF. */
  supervisor_signed_by?: string | undefined;
  supervisor_signed_at?: string | undefined;
  coordinator_signed_by?: string | undefined;
  coordinator_signed_at?: string | undefined;
};
export type FormContext = {
  student_name: string;
  student_number: string;
  college: string;
  branch: string;
  program: string;
  program_code: string;
  hte_name: string;
  hte_address: string;
  semester: string;
  school_year: string;
  duration: string;
  hours: string;
  supervisor: string;
  coordinator: string;
};
export type StoredDetails = Partial<Omit<FormDetails, "tasks">> & {
  tasks?: {
    task?: string | null;
    hours?: number | string | null;
    rating?: number | string | null;
  }[];
  /** Set by the server when the coordinator returns a submitted form for correction. */
  returned_reason?: string;
  returned_by?: string;
  returned_at?: string;
};

/** Stored blanks, with the internship's own values where nothing was written (same rule as the PDF). */
export function detailsFrom(
  stored: StoredDetails | null | undefined,
  context: FormContext,
): FormDetails {
  const pick = (value: string | null | undefined, fallback: string) =>
    value !== undefined && value !== null && value !== "" ? value : fallback;
  const tasks = (stored?.tasks ?? []).map((line) => ({
    task: line.task ?? "",
    hours: line.hours === null || line.hours === undefined ? "" : String(Number(line.hours)),
    rating: line.rating === null || line.rating === undefined ? "" : String(Number(line.rating)),
  }));
  return {
    course: pick(stored?.course, "Practicum"),
    department: pick(stored?.department, ""),
    subject: pick(stored?.subject, "Practicum"),
    company_department: pick(stored?.company_department, ""),
    semester: pick(stored?.semester, context.semester),
    school_year: pick(stored?.school_year, context.school_year),
    duration: pick(stored?.duration, context.duration),
    hours: pick(stored?.hours, context.hours),
    hte_supervisor: pick(stored?.hte_supervisor, context.supervisor),
    coordinator: pick(stored?.coordinator, context.coordinator),
    tasks: Array.from({ length: 7 }, (_, i) => tasks[i] ?? { task: "", hours: "", rating: "" }),
    supervisor_signed_by: stored?.supervisor_signed_by ?? undefined,
    supervisor_signed_at: stored?.supervisor_signed_at ?? undefined,
    coordinator_signed_by: stored?.coordinator_signed_by ?? undefined,
    coordinator_signed_at: stored?.coordinator_signed_at ?? undefined,
  };
}
