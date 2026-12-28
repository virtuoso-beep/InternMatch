import { useEffect, useState } from "react";
import { Check, ChevronRight } from "lucide-react";
import { api } from "@/lib/api";
import { AppLink } from "./ds";
import { cx } from "./ui";

type Step = { id: string; title: string; detail: string; to: string; done: boolean };

/**
 * "Getting started" for a new student: the steps before a placement, in order, each ticked from the
 * student's own saved data. It disappears once every step is done.
 */
export function GettingStarted({
  documentsUploaded,
  hasRecommendations,
  placed,
}: {
  documentsUploaded: boolean;
  hasRecommendations: boolean;
  placed: boolean;
}) {
  const [profile, setProfile] = useState<{
    contact_number: string | null;
    latitude: string | null;
  } | null>(null);
  const [skills, setSkills] = useState<number | null>(null);
  useEffect(() => {
    let active = true;
    api<{ data: { contact_number: string | null; latitude: string | null } }>("/profile")
      .then(({ data }) => active && setProfile(data))
      .catch(() => undefined);
    api<{ data: unknown[] }>("/competencies")
      .then(({ data }) => active && setSkills(data.length))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  if (!profile || skills === null) return null;

  const steps: Step[] = [
    {
      id: "profile",
      title: "Add your phone number and home location",
      detail: "So your coordinator can reach you and companies near you rank higher.",
      to: "/student/profile",
      done: !!profile.contact_number && !!profile.latitude,
    },
    {
      id: "skills",
      title: "Add your skills",
      detail: "Pick the skills you have and how good you are at each.",
      to: "/student/competencies",
      done: skills > 0,
    },
    {
      id: "documents",
      title: "Upload your documents",
      detail: "Resume, application letter and the other requirements.",
      to: "/student/requirements",
      done: documentsUploaded,
    },
    {
      id: "recommendations",
      title: "Get your recommendations",
      detail: "See the internships that match your skills best.",
      to: "/student/recommendations",
      done: hasRecommendations,
    },
    {
      id: "placement",
      title: "Wait for your placement",
      detail: "Your coordinator chooses your company. You will get a notification.",
      to: "/student/internship",
      done: placed,
    },
  ];
  const finished = steps.filter((step) => step.done).length;
  if (finished === steps.length) return null;
  const next = steps.find((step) => !step.done);

  return (
    <section
      aria-labelledby="getting-started"
      className="rounded-xl border border-border bg-card shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3.5">
        <div>
          <h2 id="getting-started" className="text-sm font-semibold">
            Getting started
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {finished} of {steps.length} steps done. Do them in order.
          </p>
        </div>
        <div className="h-2 w-40 overflow-hidden rounded-full bg-muted" aria-hidden="true">
          <div
            className="h-full rounded-full bg-success transition-[width] duration-500"
            style={{ width: `${(finished / steps.length) * 100}%` }}
          />
        </div>
      </div>
      <ol className="grid gap-px bg-border sm:grid-cols-5">
        {steps.map((step, index) => {
          const current = step.id === next?.id;
          return (
            <li key={step.id} className="bg-card">
              <AppLink
                to={step.to}
                className={cx(
                  "group flex h-full flex-col gap-2 p-4 transition-colors hover:bg-muted/50",
                  current && "bg-brand-soft/40",
                )}
              >
                <span className="flex items-center gap-2">
                  <span
                    className={cx(
                      "flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                      step.done
                        ? "bg-brand-solid text-brand-solid-foreground"
                        : current
                          ? "bg-brand-solid text-brand-solid-foreground"
                          : "bg-muted text-muted-foreground",
                    )}
                  >
                    {step.done ? <Check size={13} aria-hidden="true" /> : index + 1}
                  </span>
                  <span className="sr-only">{step.done ? "Done:" : current ? "Next:" : ""}</span>
                  <span className={cx("text-sm font-medium", step.done && "text-muted-foreground")}>
                    {step.title}
                  </span>
                </span>
                <span className="text-xs text-muted-foreground">{step.detail}</span>
                {current && (
                  <span className="mt-auto inline-flex items-center gap-0.5 text-xs font-semibold text-brand">
                    Do this now
                    <ChevronRight size={13} aria-hidden="true" />
                  </span>
                )}
              </AppLink>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
