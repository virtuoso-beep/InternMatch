import { useEffect, useState } from "react";
import { BookOpen, Building2, ClipboardCheck, Clock, Users } from "lucide-react";
import { useListQuery } from "@/lib/listQuery";
import { useTermChoice } from "./useSemester";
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
  const { period, historyTerm } = useTermChoice();
  const params = new URLSearchParams({ page: String(page), include: "progress,evaluations" });
  if (show !== "all") params.set("show", show);
  if (company) params.set("host_id", company);
  if (search) params.set("search", search);
  if (period === "history") {
    params.set("period", "history");
    if (historyTerm) params.set("history_term_id", historyTerm);
  }
  const { data, error } = useListQuery<Page>(`/placements?${params}`, revision);
  const counts = data?.counts;
  // The search and filters only matter once the list is long, or while one of them is in use.
  const many = (counts?.all ?? 0) > 6;
  const ready = (data?.data ?? []).filter(isReady).length;
  const places =
    companies.length === 1
      ? companies[0]!.name
      : companies.length > 1
        ? `${companies.length} companies`
        : "your company";

  return (
    <>
      <PageHeader title="Interns" subtitle={`Students you supervise at ${places}`} />
      {ready > 0 && (
        <p
          role="status"
          className="mb-4 flex items-center gap-3 rounded-xl bg-warn-soft px-4 py-3 text-sm text-warn"
        >
          <ClipboardCheck size={18} aria-hidden="true" className="shrink-0" />
          <span>
            <strong>
              {ready} {ready === 1 ? "intern finished" : "interns finished"} their hours.
            </strong>{" "}
            Evaluate {ready === 1 ? "them" : "them"} so their internship can be marked Completed.
          </span>
        </p>
      )}
      {companies.length > 1 && (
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
      {(many || show !== "all" || search) && (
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
      )}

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
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
          {data.data.map((item) => (
            <InternRow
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
          loose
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

/** Hours finished and no submitted evaluation yet. */
function isReady(item: Placement) {
  const progress = item.progress;
  if (!progress?.required_hours) return false;
  const done = progress.completed_minutes / 60 >= progress.required_hours;
  const evaluated = (item.evaluations ?? []).some((e) => e.status === "submitted");
  return done && !evaluated;
}

const range = (from: string | null, to: string | null) => {
  if (!from) return "dates not set";
  const short = (value: string, year: boolean) =>
    new Date(value).toLocaleDateString("en-PH", {
      timeZone: "Asia/Manila",
      month: "short",
      day: "numeric",
      ...(year ? { year: "numeric" } : {}),
    });
  if (!to) return `Started ${short(from, true)}`;
  const sameYear = new Date(from).getFullYear() === new Date(to).getFullYear();
  return `${short(from, !sameYear)} to ${short(to, true)}`;
};

function InternRow({ item, onOpen }: { item: Placement; onOpen: (section: Section) => void }) {
  const name = studentName(item.student_enrollment.student.user);
  const progress = item.progress;
  const hours = progress ? progress.completed_minutes / 60 : null;
  const required = progress?.required_hours ?? null;
  const percent = hours !== null && required ? Math.min(100, (hours / required) * 100) : null;
  const flags = progress?.flags ?? [];
  const final = (item.evaluations ?? []).filter((e) => e.status === "submitted").at(-1);
  const ready = isReady(item);
  const evaluated =
    final?.weighted_percentage != null
      ? `Evaluated · ${Number(final.weighted_percentage).toFixed(0)}%`
      : "Evaluated";
  return (
    <li className="flex flex-col gap-4 px-4 py-4 sm:px-7 lg:flex-row lg:items-center lg:gap-5">
      <div className="flex min-w-0 items-center gap-4 lg:w-[19rem]">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-brand-soft text-sm font-semibold text-brand">
          {initials(name)}
        </span>
        <div className="min-w-0">
          <p className="truncate text-[1.0625rem] font-semibold">{name}</p>
          <p className="truncate text-sm text-muted-foreground">
            {item.student_enrollment.program_term.program.code} ·{" "}
            {range(item.starts_on, item.ends_on)}
          </p>
        </div>
      </div>
      <div className="lg:w-64">
        <div className="mb-1.5 flex items-baseline justify-between text-sm">
          <span className="text-muted-foreground">Approved hours</span>
          <span>
            <span className="font-semibold tabular-nums">
              {hours === null ? "—" : Math.round(hours * 10) / 10}
            </span>
            <span className="text-muted-foreground">
              {" "}
              of {required === null ? "not set" : required}
            </span>
          </span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-muted">
          <div
            className={cx(
              "h-full rounded-full transition-[width] duration-500",
              percent !== null && percent >= 100 ? "bg-success" : "bg-warn",
            )}
            style={{ width: `${percent ?? 0}%` }}
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 lg:flex-1">
        {final ? (
          <Pill tone="success">{evaluated}</Pill>
        ) : ready ? (
          <Pill tone="warn">Ready to evaluate</Pill>
        ) : flags.length ? (
          <span title={flags.map((f) => f.description).join("\n")}>
            <Pill tone="warn">
              {flags.length} {flags.length === 1 ? "thing needs" : "things need"} attention
            </Pill>
          </span>
        ) : (
          <Pill tone={statusTone(item.status)}>{item.status}</Pill>
        )}
      </div>
      <div className="flex flex-wrap gap-2 lg:justify-end">
        {SECTIONS.map((section) => (
          <Button
            key={section.key}
            variant={section.key === "Evaluations" && !final ? "primary" : "outline"}
            title={section.hint}
            onClick={() => onOpen(section.key)}
          >
            {section.key === "Time logs"
              ? "Hours"
              : section.key === "Evaluations"
                ? final
                  ? "View rating"
                  : "Evaluate"
                : section.label}
          </Button>
        ))}
      </div>
    </li>
  );
}
