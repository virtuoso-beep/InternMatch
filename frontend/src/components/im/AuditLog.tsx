import { Select } from "./Select";
import { useEffect, useState } from "react";
import { listApi, api } from "@/lib/api";
import { Button, Card, ListToolbar, PageHeader, downloadText, formatAction, ListPager } from "./ui";
import { useSessionUser } from "./SessionGuard";
import { inputClass, selectClass } from "./formUtils";

type AuditPage = {
  data: {
    id: number;
    actor_name: string | null;
    action: string;
    subject_id: number;
    created_at: string;
  }[];
  current_page: number;
  last_page: number;
  total?: number;
  actions?: Record<string, number>;
};
export function AuditLog() {
  const user = useSessionUser();
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AuditPage | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [revision, setRevision] = useState(0);
  const [action, setAction] = useState("");
  // Search and the action filter are applied by the server to every record, not only this page.
  const visible = data?.data ?? [];
  const [term, setTerm] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => {
      setTerm(search.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [search]);
  const query = (extra: Record<string, string>) => {
    const params = new URLSearchParams(extra);
    if (term) params.set("search", term);
    if (action) params.set("action", action);
    return `/audit-logs?${params}`;
  };
  useEffect(() => {
    let active = true;
    // Keep what is on screen until the new results arrive, so nothing jumps.
    setError("");
    listApi<AuditPage>(query({ page: String(page) }))
      .then((result) => {
        if (active) setData(result);
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- query() reads term and action, listed here
  }, [page, revision, term, action]);
  return (
    <>
      <PageHeader
        title="Audit trail"
        subtitle="Read-only actions within your authorized scope. Times are shown in Asia/Manila."
      />
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading audit records…</p>}
      <ListToolbar
        search={{
          value: search,
          onChange: setSearch,
          placeholder: "Find a person, action or record ID",
        }}
      >
        {user.role === "admin" && (
          <>
            <Select
              aria-label="Filter audit action"
              className={selectClass}
              value={action}
              onChange={(event) => {
                setAction(event.target.value);
                setPage(1);
              }}
            >
              <option value="">All actions</option>
              {Object.entries(data?.actions ?? {}).map(([value, n]) => (
                <option key={value} value={value}>
                  {formatAction(value)} ({n})
                </option>
              ))}
            </Select>
            <Button
              variant="outline"
              disabled={!data || !data.total}
              onClick={async () => {
                const all = await api<{ data: AuditPage["data"] }>(query({ export: "1" }));
                const cell = (value: unknown) => {
                  const raw = String(value ?? "");
                  return `"${(/^[\s]*[=+@-]/.test(raw) ? `'${raw}` : raw).replace(/"/g, '""')}"`;
                };
                const rows = all.data.map((item) => [
                  item.id,
                  item.created_at,
                  item.actor_name ?? "System / unavailable actor",
                  item.action,
                  item.subject_id,
                ]);
                downloadText(
                  "internmatch-audit.csv",
                  "\uFEFF" +
                    [["Audit ID", "Timestamp (ISO)", "Actor", "Action", "Record ID"], ...rows]
                      .map((row) => row.map(cell).join(","))
                      .join("\r\n"),
                  "text/csv;charset=utf-8",
                );
              }}
            >
              Export all matching
            </Button>
          </>
        )}
        {(search || action) && (
          <Button
            variant="ghost"
            className="h-9 min-h-0"
            onClick={() => {
              setAction("");
              setSearch("");
            }}
          >
            Clear
          </Button>
        )}
      </ListToolbar>
      {data && (
        <Card>
          <p className="mb-3 text-sm text-muted-foreground">
            {data.total ?? visible.length} records match. Export includes all of them (up to 5,000).
          </p>
          {visible.length === 0 ? (
            <p>No audit records match.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    <th className="p-2">Time</th>
                    <th className="p-2">Actor</th>
                    <th className="p-2">Action</th>
                    <th className="p-2">Record</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((item) => (
                    <tr key={item.id} className="border-t">
                      <td className="p-2">
                        {new Date(item.created_at).toLocaleString("en-PH", {
                          timeZone: "Asia/Manila",
                        })}
                      </td>
                      <td className="p-2">{item.actor_name ?? "System / unavailable actor"}</td>
                      <td className="p-2" title={item.action}>
                        {formatAction(item.action)}
                      </td>
                      <td className="p-2">{item.subject_id}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <ListPager
            page={page}
            lastPage={data.last_page}
            total={data.total}
            perPage={50}
            noun="records"
            onPage={setPage}
          />
        </Card>
      )}
    </>
  );
}
