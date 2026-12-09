import { CalendarClock, MapPin } from "lucide-react";
import { Pill } from "./ui";
import { shortDate } from "./shortDate";

/** Hours plan from the server: rendered hours, projection and status, using the batch's own settings. */
export type HoursPlan = {
  required_hours: number | null;
  rendered_hours: number;
  hours_left: number | null;
  hours_per_day: number;
  status: "on_track" | "at_risk" | "completed" | null;
  status_label: string | null;
  progress_text: string | null;
  projected_on: string | null;
  ends_on: string | null;
  duty_days_needed: number | null;
  duty_days_left: number | null;
  warning: string | null;
};

/** "This week: Tagum City Jail - Female Dormitory, 6:00 AM - 12:00 PM" (programs with station rotation). */
export type ThisWeek = { phase: string; station: string | null; platoon?: string; text: string };

const TONES = { on_track: "success", at_risk: "warn", completed: "info" } as const;

/** On Track (green), At Risk (amber), Completed (blue). Always with text, never colour alone. */
export function PlanBadge({ plan }: { plan: HoursPlan | null | undefined }) {
  if (!plan?.status || !plan.status_label) return null;
  return <Pill tone={TONES[plan.status]}>{plan.status_label}</Pill>;
}

/** Badge, "324 of 540 hours - 216 hours left" and the projected finish date. */
export function PlanSummary({
  plan,
  hideWarning = false,
}: {
  plan: HoursPlan | null | undefined;
  /** True where the same warning is already listed as a monitoring flag. */
  hideWarning?: boolean;
}) {
  if (!plan?.progress_text) return null;
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <PlanBadge plan={plan} />
        <span className="text-sm font-medium tabular-nums">{plan.progress_text}</span>
      </div>
      {plan.status !== "completed" && plan.projected_on && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <CalendarClock size={13} aria-hidden="true" />
          Projected to finish {shortDate(plan.projected_on)} at {plan.hours_per_day} hours a duty
          day
          {plan.ends_on ? ` · deadline ${shortDate(plan.ends_on)}` : ""}
        </p>
      )}
      {plan.warning && !hideWarning && (
        <p role="status" className="rounded-lg border border-warn/30 bg-warn/10 p-2.5 text-sm">
          {plan.warning}
        </p>
      )}
    </div>
  );
}

export function ThisWeekLine({ week }: { week: ThisWeek | null | undefined }) {
  if (!week) return null;
  return (
    <p className="flex items-start gap-2 rounded-lg border border-brand/20 bg-brand/5 p-3 text-sm font-medium">
      <MapPin size={16} className="mt-0.5 shrink-0 text-brand" aria-hidden="true" />
      <span>
        {week.text}
        {week.platoon ? (
          <span className="font-normal text-muted-foreground"> · Platoon {week.platoon}</span>
        ) : null}
      </span>
    </p>
  );
}
