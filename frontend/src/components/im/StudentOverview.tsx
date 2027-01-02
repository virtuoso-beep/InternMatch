import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useSessionUser } from "./SessionGuard";
import { Card, CardTitle, PageHeader, Pill } from "./ui";
import { StoredRecommendations } from "./StoredRecommendations";

type Enrollment = {
  id: number;
  year_level: number | null;
  status: string;
  program_term: {
    program: { code: string; name: string; required_ojt_hours: number | null };
    academic_term: { name: string };
  };
  current_placement: null | {
    status: string;
    host_establishment: { name: string };
    opportunity: { title: string };
  };
};
export function StudentOverview({ recommendations = false }: { recommendations?: boolean }) {
  const user = useSessionUser();
  const [enrollments, setEnrollments] = useState<Enrollment[] | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setError("");
    api<{ data: Enrollment[] }>("/enrollments")
      .then(({ data }) => {
        if (active) setEnrollments(data);
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message);
      });
    return () => {
      active = false;
    };
  }, [revision]);
  return (
    <>
      <PageHeader
        title={recommendations ? "Suggestions" : "Welcome, " + user.name}
        subtitle={
          recommendations
            ? "Companies that fit your skills and are close to you. Your coordinator makes the final placement."
            : "Your current academic and placement records."
        }
      />
      {error && (
        <p role="alert" className="mb-4 rounded-lg bg-brand-soft p-4 text-sm">
          {error}
          <button className="ml-3 underline" onClick={() => setRevision((value) => value + 1)}>
            Retry
          </button>
        </p>
      )}
      {!enrollments && !error && <p role="status">Loading your records…</p>}
      {enrollments?.length === 0 && (
        <Card>
          No enrollment has been linked to your account. Contact your practicum coordinator.
        </Card>
      )}
      <div className="space-y-8">
        {enrollments?.map((enrollment) => (
          <section
            key={enrollment.id}
            aria-label={
              enrollment.program_term.program.code +
              (recommendations ? " recommendations" : " record")
            }
          >
            {enrollments.length > 1 && (
              <div className="mb-5 flex flex-wrap items-center gap-3 rounded-lg border bg-card px-4 py-3 text-sm">
                <span className="font-semibold">{enrollment.program_term.program.code}</span>
                <span className="text-muted-foreground">
                  {enrollment.program_term.academic_term.name}
                </span>
                <Pill>{enrollment.status}</Pill>
              </div>
            )}
            {recommendations ? (
              <StoredRecommendations enrollmentId={enrollment.id} />
            ) : (
              <Card>
                <CardTitle>
                  {enrollment.program_term.program.code} ·{" "}
                  {enrollment.program_term.academic_term.name}
                </CardTitle>
                <p>
                  Enrollment: {enrollment.status} · Year level:{" "}
                  {enrollment.year_level ?? "Not recorded"}
                </p>
                <p>
                  Required hours:{" "}
                  {enrollment.program_term.program.required_ojt_hours ??
                    "Awaiting department confirmation"}
                </p>
                {enrollment.current_placement ? (
                  <p>
                    {enrollment.current_placement.host_establishment.name} ·{" "}
                    {enrollment.current_placement.opportunity.title} ·{" "}
                    {enrollment.current_placement.status}
                  </p>
                ) : (
                  <p>No current placement recorded.</p>
                )}
              </Card>
            )}
          </section>
        ))}
      </div>
    </>
  );
}
