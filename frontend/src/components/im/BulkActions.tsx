import { CheckCircle2 } from "lucide-react";

export type Outcome = { name: string; ok: boolean; message: string };

/** Runs one request per record, in order, and reports each result (used by the "selected" actions). */
export async function runEach<T>(
  list: T[],
  name: (t: T) => string,
  call: (t: T) => Promise<unknown>,
  progress: (done: number) => void,
): Promise<Outcome[]> {
  const out: Outcome[] = [];
  for (const t of list) {
    try {
      await call(t);
      out.push({ name: name(t), ok: true, message: "" });
    } catch (e) {
      out.push({ name: name(t), ok: false, message: e instanceof Error ? e.message : "Failed." });
    }
    progress(out.length);
  }
  return out;
}

export function Outcomes({ list }: { list: Outcome[] }) {
  const failed = list.filter((o) => !o.ok);
  return (
    <div className="space-y-3">
      <p className="flex items-center gap-2 font-medium">
        <CheckCircle2 size={18} aria-hidden="true" className="text-success" />
        {list.length - failed.length} of {list.length} done.
      </p>
      {failed.length > 0 && (
        <div className="rounded-lg border border-warn/40 bg-warn-soft p-3 text-sm">
          <p className="mb-1 font-medium">These could not be saved:</p>
          <ul className="space-y-1">
            {failed.map((o, i) => (
              <li key={`${o.name}-${i}`}>
                <span className="font-medium">{o.name}</span>: {o.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
