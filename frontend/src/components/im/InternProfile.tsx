import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { displayPhone } from "@/lib/phone";
import { Pill, ViewModal } from "./ui";

type Profile = {
  name: string;
  student_number: string;
  sex: string | null;
  email: string | null;
  contact_number: string | null;
  program: string;
  program_name: string | null;
  year_level: number | null;
  term: string | null;
  company: string | null;
  supervisor: string | null;
  status: string;
  starts_on: string | null;
  ends_on: string | null;
  approved_hours: number;
  required_hours: number | null;
  skills: string[];
  certificates: { name: string; issuer: string | null; year: number | null }[];
};

const STATUS: Record<string, string> = {
  active: "In progress",
  approved: "Starting soon",
  pending: "Waiting for approval",
  completed: "Completed",
  incomplete: "Incomplete (hours not finished)",
  withdrawn: "Withdrawn",
  cancelled: "Cancelled",
};
const date = (value: string | null) =>
  value
    ? new Date(`${value}T00:00:00`).toLocaleDateString("en-PH", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "Not set";

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium break-words">{children}</dd>
    </div>
  );
}

/**
 * An intern's profile for their supervisor: who they are, how to reach them, the internship and the approved
 * hours. Supervisors see only interns placed with them (checked by the server). The home address is not shown.
 */
export function InternProfile({
  placementId,
  onClose,
}: {
  placementId: number;
  onClose: () => void;
}) {
  const [data, setData] = useState<Profile | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api<{ data: Profile }>(`/placements/${placementId}/intern-profile`)
      .then((value) => active && setData(value.data))
      .catch((cause: Error) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, [placementId]);
  const percent =
    data?.required_hours && data.required_hours > 0
      ? Math.min(100, (data.approved_hours / data.required_hours) * 100)
      : null;
  return (
    <ViewModal
      open
      onClose={onClose}
      size="lg"
      title={data?.name ?? "Intern profile"}
      description={data ? `Student ID ${data.student_number}` : undefined}
    >
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading profile…</p>}
      {data && (
        <div className="space-y-4">
          <section>
            <h3 className="mb-2 text-sm font-semibold">Student</h3>
            <dl className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-2">
              <Line label="Program">
                {data.program}
                {data.program_name ? ` · ${data.program_name}` : ""}
              </Line>
              <Line label="Year level">{data.year_level ?? "Not set"}</Line>
              <Line label="Gender">
                {data.sex === "male"
                  ? "Male"
                  : data.sex === "female"
                    ? "Female"
                    : "Not confirmed yet"}
              </Line>
              <Line label="Semester">{data.term ?? "Not set"}</Line>
              <Line label="E-mail">{data.email || "Not provided"}</Line>
              <Line label="Contact number">
                {displayPhone(data.contact_number) || "Not provided"}
              </Line>
            </dl>
          </section>
          <section>
            <h3 className="mb-2 text-sm font-semibold">Internship</h3>
            <dl className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-2">
              <Line label="Status">
                <Pill tone={data.status === "active" ? "info" : "muted"}>
                  {STATUS[data.status] ?? data.status}
                </Pill>
              </Line>
              <Line label="Period">
                {date(data.starts_on)} – {date(data.ends_on)}
              </Line>
              <Line label="Company">{data.company ?? "Not set"}</Line>
              <Line label="Supervisor">{data.supervisor ?? "Not assigned yet"}</Line>
              <div className="sm:col-span-2">
                <dt className="text-xs text-muted-foreground">Approved hours</dt>
                <dd className="mt-0.5 text-sm font-medium">
                  {data.approved_hours} of {data.required_hours ?? "?"} hours
                </dd>
                {percent !== null && (
                  <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-brand"
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                )}
              </div>
            </dl>
          </section>
          <section>
            <h3 className="mb-2 text-sm font-semibold">Skills and certificates</h3>
            <div className="space-y-2 rounded-lg border border-border p-3 text-sm">
              {data.skills.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {data.skills.map((skill) => (
                    <Pill key={skill} tone="muted">
                      {skill}
                    </Pill>
                  ))}
                </div>
              ) : (
                <p className="text-muted-foreground">No skills listed.</p>
              )}
              {data.certificates.length > 0 ? (
                <ul className="list-disc pl-5">
                  {data.certificates.map((c, i) => (
                    <li key={`${c.name}-${i}`}>
                      {c.name}
                      {c.issuer ? ` · ${c.issuer}` : ""}
                      {c.year ? ` · ${c.year}` : ""}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground">No certificates listed.</p>
              )}
            </div>
          </section>
        </div>
      )}
    </ViewModal>
  );
}
