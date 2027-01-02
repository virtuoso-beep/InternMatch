import { useSimpleLook } from "./look";
import { Fragment, useState } from "react";
import { pageRows } from "@/lib/smallScreen";
import { Card, FilterTabs, ListPager, Modal, Pill, Row, Table } from "./ui";
import {
  dates,
  notReadyRows,
  type ListChange,
  type ListStudent,
  type NotReady,
} from "./placementListShared";

/** One student per row. A student who moves between stations opens the full schedule. */
function Students({ rows }: { rows: ListStudent[] }) {
  const simple = useSimpleLook();
  const [open, setOpen] = useState<ListStudent | null>(null);
  return (
    <>
      <Table
        head={
          simple
            ? ["Student", "Company", "Supervisor"]
            : ["Student", "Company", "Dates", "Supervisor"]
        }
      >
        {rows.map((s) => {
          const first = s.places[0];
          const many = s.places.length > 1;
          const ends = s.places.map((p) => p.ends_on ?? "").sort();
          const period = dates(first?.starts_on ?? null, ends[ends.length - 1] || null);
          return (
            <Row key={s.enrollment_id}>
              <td>
                <div>
                  <span className="font-semibold">{s.student}</span>
                  <span className="block text-xs text-muted-foreground">{s.student_number}</span>
                </div>
              </td>
              <td>
                <div>
                  {many ? (
                    <button
                      type="button"
                      onClick={() => setOpen(s)}
                      className="text-left font-medium text-primary hover:underline"
                      aria-label={`${s.places.length} stations of ${s.student}`}
                    >
                      {s.places.length} stations
                    </button>
                  ) : (
                    first?.company
                  )}
                  {simple && <span className="block text-xs text-muted-foreground">{period}</span>}
                </div>
              </td>
              {!simple && <td className="whitespace-nowrap">{period}</td>}
              <td>{many ? "One per station" : (first?.supervisor ?? "None yet")}</td>
            </Row>
          );
        })}
      </Table>
      {open && (
        <Modal open size="lg" onClose={() => setOpen(null)} title={open.student}>
          <Table head={["Station", "Dates", "Supervisor"]}>
            {open.places.map((p, i) => (
              <Row key={i}>
                <td>{p.company}</td>
                <td>{dates(p.starts_on, p.ends_on)}</td>
                <td>{p.supervisor ?? "None yet"}</td>
              </Row>
            ))}
          </Table>
        </Modal>
      )}
    </>
  );
}

const CHANGE = {
  added: ["Added", "success"],
  moved: ["Moved", "warn"],
  removed: ["Removed", "danger"],
} as const;

function Changes({ rows }: { rows: ListChange[] }) {
  return (
    <Table head={["Student", "Change", "Before", "Now"]}>
      {rows.map((c) => {
        const [label, tone] = CHANGE[c.type];
        const from = c.from.join(", ");
        const to = c.to.join(", ");
        return (
          <Row key={`${c.student_number}-${c.type}`}>
            <td>
              <span className="font-medium">{c.student}</span>
              <span className="block text-xs text-muted-foreground">{c.student_number}</span>
            </td>
            <td>
              <Pill tone={tone}>{label}</Pill>
            </td>
            <td>{from || "None"}</td>
            <td>{to || "None"}</td>
          </Row>
        );
      })}
    </Table>
  );
}

function NotReadyList({ rows, links }: { rows: ReturnType<typeof notReadyRows>; links: boolean }) {
  return (
    <Table head={links ? ["Name", "Not ready because", "Open"] : ["Name", "Not ready because"]}>
      {rows.map((r) => (
        <Row key={`${r.href}-${r.name}`}>
          <td className="font-medium">{r.name}</td>
          <td>{r.why}</td>
          {links && (
            <td>
              <a
                href={r.href}
                aria-label={`Fix: ${r.name}`}
                className="font-medium text-primary hover:underline"
              >
                Fix
              </a>
            </td>
          )}
        </Row>
      ))}
    </Table>
  );
}

/**
 * The students of a final placement list, with a tab for what changed since the approved list and a tab for what is
 * not ready. Tabs show only when there is something in them. Opens on the changes when there are any.
 */
export function PlacementListTables({
  students,
  changes,
  notReady,
  links = false,
  perPage = 15,
}: {
  students: ListStudent[];
  changes: ListChange[];
  notReady: NotReady | null;
  /** Coordinator: a link to the page where each thing is fixed. */
  links?: boolean;
  perPage?: number;
}) {
  const problems = notReadyRows(notReady);
  // The coordinator's table is the card itself.
  const Box = useSimpleLook() ? Card : Fragment;
  const [tab, setTab] = useState(changes.length ? "changes" : "students");
  const [page, setPage] = useState(1);
  const tabs: [string, string, number][] = [
    ["changes", "Changes", changes.length],
    ["students", "Students", students.length],
    ["not_ready", "Not ready", problems.length],
  ];
  const shown = tabs.filter(([key, , count]) => count > 0 || key === "students");
  const total = tabs.find(([key]) => key === tab)![2];
  return (
    <div>
      {shown.length > 1 && (
        <div className="mb-4">
          <FilterTabs
            label="Show"
            value={tab}
            onChange={(v) => {
              setTab(v);
              setPage(1);
            }}
            options={shown}
          />
        </div>
      )}
      <Box>
        {tab === "changes" && <Changes rows={pageRows(changes, page, perPage)} />}
        {tab === "students" && <Students rows={pageRows(students, page, perPage)} />}
        {tab === "not_ready" && (
          <NotReadyList rows={pageRows(problems, page, perPage)} links={links} />
        )}
      </Box>
      <ListPager
        key={tab}
        page={page}
        lastPage={Math.max(1, Math.ceil(total / perPage))}
        total={total}
        perPage={perPage}
        noun={tab === "students" ? "students" : tab === "changes" ? "changes" : "things"}
        onPage={setPage}
      />
    </div>
  );
}
