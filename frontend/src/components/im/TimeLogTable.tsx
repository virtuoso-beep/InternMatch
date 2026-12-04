import { useState } from "react";
import { FilterTabs, Pill, type Tone } from "./ui";
import { Paged } from "./Paged";

type Log = {
  id: number;
  time_in: string;
  time_out: string;
  break_minutes: number;
  credited_minutes: number | null;
  status: string;
  notes: string | null;
};

const STATUS: Record<string, { label: string; tone: Tone }> = {
  verified: { label: "Certified", tone: "success" },
  pending: { label: "Waiting for supervisor", tone: "info" },
  flagged: { label: "Returned for correction", tone: "warn" },
};
const day = (value: string) =>
  new Date(value).toLocaleDateString("en-PH", {
    timeZone: "Asia/Manila",
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
const clock = (value: string) =>
  new Date(value).toLocaleTimeString("en-PH", {
    timeZone: "Asia/Manila",
    hour: "numeric",
    minute: "2-digit",
  });
const hours = (minutes: number) => {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return m ? `${h} h ${m} min` : `${h} h`;
};

/**
 * The intern's daily time records for the coordinator (read-only): totals on top, a filter by state, then one row
 * per day with time in, time out, break, hours counted and the state in plain words. Ten days per page.
 */
export function TimeLogTable({ logs }: { logs: Log[] }) {
  const [show, setShow] = useState("all");
  const count = (status: string) => logs.filter((log) => log.status === status).length;
  const certified = logs.reduce((sum, log) => sum + (log.credited_minutes ?? 0), 0);
  const shown = [...logs]
    .filter((log) => show === "all" || log.status === show)
    .sort((a, b) => b.time_in.localeCompare(a.time_in));
  if (logs.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
        The intern has not recorded any time yet.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-4">
        {[
          ["Days recorded", String(logs.length)],
          ["Hours certified", hours(certified)],
          ["Waiting for supervisor", String(count("pending"))],
          ["Returned for correction", String(count("flagged"))],
        ].map(([label, value]) => (
          <div key={label} className="rounded-lg border border-border bg-muted/30 px-3 py-2">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="text-lg font-semibold tabular-nums">{value}</p>
          </div>
        ))}
      </div>
      <FilterTabs
        label="Show time logs"
        value={show}
        onChange={setShow}
        options={[
          ["all", "All", logs.length],
          ["verified", "Certified", count("verified")],
          ["pending", "Waiting for supervisor", count("pending")],
          ["flagged", "Returned", count("flagged")],
        ]}
      />
      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">No time logs in this group.</p>
      ) : (
        <Paged key={show} items={shown} noun="days">
          {(page) => (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Date</th>
                    <th className="px-3 py-2 font-medium">Time in – out</th>
                    <th className="px-3 py-2 font-medium">Break</th>
                    <th className="px-3 py-2 text-right font-medium">Hours counted</th>
                    <th className="px-3 py-2 font-medium">State</th>
                  </tr>
                </thead>
                <tbody>
                  {page.map((log) => {
                    const state = STATUS[log.status] ?? {
                      label: log.status,
                      tone: "muted" as Tone,
                    };
                    return (
                      <tr key={log.id} className="border-t border-border align-top">
                        <td className="px-3 py-2 font-medium whitespace-nowrap">
                          {day(log.time_in)}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap tabular-nums">
                          {clock(log.time_in)} – {clock(log.time_out)}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {log.break_minutes ? `${log.break_minutes} min` : "None"}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {log.credited_minutes === null ? "—" : hours(log.credited_minutes)}
                        </td>
                        <td className="px-3 py-2">
                          <Pill tone={state.tone}>{state.label}</Pill>
                          {log.notes && (
                            <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                              {log.status === "flagged" ? "Why: " : "Note: "}
                              {log.notes}
                            </p>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Paged>
      )}
    </div>
  );
}
