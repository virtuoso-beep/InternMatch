import { useEffect, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  Building2,
  CalendarDays,
  ClipboardCheck,
  Clock,
  Users,
} from "lucide-react";
import { useListQuery } from "@/lib/listQuery";
import { useSessionUser } from "./SessionGuard";
import type { Placement } from "./MonitoringWorkspace";
import { PlacementMonitoring } from "./MonitoringWorkspace";
import { Select } from "./Select";
import { selectClass } from "./formUtils";
import {
  Button,
  FilterTabs,
  ListPager,
  ListToolbar,
  PageHeader,
  Pill,
  ViewModal,
  cx,
  statusTone,
  studentName,
} from "./ui";

type Page = {
  data: Placement[];
  last_page: number;
  total: number;
  counts?: {
    all: number;
    attention: number;
    no_evaluation: number;
    hosts?: Record<string, number>;
  };
};
const SECTIONS = [
  {
    key: "Time logs",
    label: "Attendance",
    icon: Clock,
    hint: "Check your intern's time in and time out, then approve or reject.",
  },
  {
    key: "Weekly journals",
    label: "Journals",
    icon: BookOpen,
    hint: "Read the weekly reports and send feedback.",
  },
  {
    key: "Evaluations",
    label: "Evaluate",
    icon: ClipboardCheck,
    hint: "Score your intern with the program's rubric.",
  },
] as const;
type Section = (typeof SECTIONS)[number]["key"];

const day = (value: string | null) =>
  value
    ? new Date(value).toLocaleDateString("en-PH", {
        timeZone: "Asia/Manila",
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "not set";
const initials = (name: string) =>
  name
    .split(" ")
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

/**
 * Host supervisor's interns: one card each, with hours toward the requirement, anything needing attention and
 * the final evaluation. Hours, Journals and Evaluate open the intern in a window (switch between them there),
 * so the list stays in place. A supervisor linked to several companies can show one company at a time.
 */
export function AssignedInterns() {
  const user = useSessionUser();
  const companies = user.companies ?? [];
  const [show, setShow] = useState("all");
  const [company, setCompany] = useState("");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [open, setOpen] = useState<{ placement: Placement; section: Section } | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(query.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [query]);
  const params = new URLSearchParams({ page: String(page), include: "progress,evaluations" });
  if (show !== "all") params.set("show", show);
  if (company) params.set("host_id", company);
  if (search) params.set("search", search);
  const { data, error } = useListQuery<Page>(`/placements?${params}`, revision);
  const counts = data?.counts;
  const places =
    companies.length === 1
      ? companies[0]!.name
      : companies.length > 1
        ? `${companies.length} companies`
        : "your company";

  return (
    <>
      <PageHeader
        title="Assigned interns"
        subtitle={`Interns you supervise at ${places}. Open Hours, Journals or Evaluate on a card.`}
      />
      {companies.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {companies.map((c) => (
            <span
              key={c.id}
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-xs"
            >
              <Building2 size={13} aria-hidden="true" className="text-muted-foreground" />
              <span className="font-medium">{c.name}</span>
              {c.city && <span className="text-muted-foreground">· {c.city}</span>}
              {counts?.hosts && (
                <span className="text-muted-foreground tabular-nums">
                  · {counts.hosts[String(c.id)] ?? 0}{" "}
                  {(counts.hosts[String(c.id)] ?? 0) === 1 ? "intern" : "interns"}
                </span>
              )}
            </span>
          ))}
        </div>
      )}
      <ListToolbar
        tabs={
          <FilterTabs
            label="Show interns"
            options={[
              ["all", "All", counts?.all],
              ["attention", "Needs attention", counts?.attention],
              ["no_evaluation", "Not yet evaluated", counts?.no_evaluation],
            ]}
            value={show}
            onChange={(value) => {
              setShow(value);
              setPage(1);
            }}
          />
        }
        search={{ value: query, onChange: setQuery, placeholder: "Find an intern or company" }}
      >
        {companies.length > 1 && (
          <Select
            aria-label="Company"
            className={selectClass}
            value={company}
            onChange={(event) => {
              setCompany(event.target.value);
              setPage(1);
            }}
          >
            <option value="">All companies</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        )}
      </ListToolbar>

      {error && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          {error}
        </p>
      )}
      {!data && !error && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-64 animate-pulse rounded-xl border border-border bg-card" />
          ))}
        </div>
      )}
      {data && data.data.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-border bg-card px-5 py-12 text-center">
          <span className="rounded-full bg-muted p-3 text-muted-foreground">
            <Users size={22} aria-hidden="true" />
          </span>
          <p className="text-sm font-medium">
            {show === "all" && !search ? "No interns are assigned to you yet" : "No intern matches"}
          </p>
          <p className="text-xs text-muted-foreground">
            {show === "all" && !search
              ? "Interns appear here after a coordinator places them with you."
              : "Try another tab or search."}
          </p>
        </div>
      )}
      {data && data.data.length > 0 && (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {data.data.map((item) => (
            <InternCard
              key={item.id}
              item={item}
              onOpen={(section) => setOpen({ placement: item, section })}
            />
          ))}
        </ul>
      )}
      {data && (
        <ListPager
          page={page}
          lastPage={data.last_page}
          total={data.total}
          perPage={30}
          noun="interns"
          onPage={setPage}
        />
      )}

      {open && (
        <ViewModal
          open
          size="xl"
          onClose={() => {
            setOpen(null);
            setRevision((v) => v + 1);
          }}
          title={studentName(open.placement.student_enrollment.student.user)}
          description={`${open.placement.opportunity.title} · ${open.placement.host_establishment.name}`}
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <FilterTabs
              label="Intern section"
              options={SECTIONS.map((s) => [s.key, s.label, undefined] as const)}
              value={open.section}
              onChange={(value) => setOpen({ ...open, section: value as Section })}
            />
            <p className="text-xs text-muted-foreground">
              {SECTIONS.find((s) => s.key === open.section)?.hint}
            </p>
          </div>
          <PlacementMonitoring
            key={`${open.placement.id}-${open.section}`}
            placement={open.placement}
            section={open.section}
          />
        </ViewModal>
      )}
    </>
  );
}

function InternCard({ item, onOpen }: { item: Placement; onOpen: (section: Section) => void }) {
  const name = studentName(item.student_enrollment.student.user);
  const progress = item.progress;
  const hours = progress ? progress.completed_minutes / 60 : null;
  const required = progress?.required_hours ?? null;
  const percent = hours !== null && required ? Math.min(100, (hours / required) * 100) : null;
  const flags = progress?.flags ?? [];
  const final = (item.evaluations ?? []).filter((e) => e.status === "submitted").at(-1);
  return (
    <li className="flex flex-col rounded-xl border border-border bg-card shadow-xs">
      <div className="flex items-start gap-3 p-5 pb-4">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-soft text-sm font-semibold text-brand">
          {initials(name)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="truncate font-semibold">{name}</p>
            <Pill tone={statusTone(item.status)}>{item.status}</Pill>
          </div>
          <p className="truncate text-sm text-muted-foreground">
            {item.student_enrollment.program_term.program.code} · {item.opportunity.title}
          </p>
        </div>
      </div>
      <dl className="space-y-1.5 px-5 text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          <Building2 size={13} aria-hidden="true" />
          <dt className="sr-only">Company</dt>
          <dd className="truncate">{item.host_establishment.name}</dd>
        </div>
        <div className="flex items-center gap-2">
          <CalendarDays size={13} aria-hidden="true" />
          <dt className="sr-only">Dates</dt>
          <dd>
            {day(item.starts_on)} to {day(item.ends_on)}
          </dd>
        </div>
      </dl>
      <div className="mt-4 space-y-3 border-t border-border px-5 py-4">
        <div>
          <div className="mb-1.5 flex items-baseline justify-between text-sm">
            <span className="text-muted-foreground">Certified hours</span>
            <span>
              <span className="font-semibold tabular-nums">
                {hours === null ? "—" : hours.toFixed(1)}
              </span>
              <span className="text-muted-foreground">
                {" "}
                of {required === null ? "not set" : required}
              </span>
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-success transition-[width] duration-500"
              style={{ width: `${percent ?? 0}%` }}
            />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {flags.length ? (
            <span
              className="inline-flex items-center gap-1 rounded-full bg-warn-soft px-2.5 py-0.5 text-xs font-medium text-warn"
              title={flags.map((f) => f.description).join("\n")}
            >
              <AlertTriangle size={12} aria-hidden="true" />
              {flags.length} {flags.length === 1 ? "thing needs" : "things need"} attention
            </span>
          ) : (
            <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs text-muted-foreground">
              On track
            </span>
          )}
          <span
            className={cx(
              "rounded-full px-2.5 py-0.5 text-xs",
              final ? "bg-success-soft text-success" : "bg-muted text-muted-foreground",
            )}
          >
            {final
              ? `Evaluated${final.weighted_percentage !== null ? ` · ${Number(final.weighted_percentage).toFixed(0)}%` : ""}`
              : "Not yet evaluated"}
          </span>
        </div>
      </div>
      <div className="mt-auto grid grid-cols-3 gap-2 border-t border-border p-3">
        {SECTIONS.map((section) => (
          <Button
            key={section.key}
            size="sm"
            variant={section.key === "Evaluations" && !final ? "primary" : "outline"}
            title={section.hint}
            onClick={() => onOpen(section.key)}
          >
            <section.icon size={14} aria-hidden="true" />
            {section.label}
          </Button>
        ))}
      </div>
    </li>
  );
}
