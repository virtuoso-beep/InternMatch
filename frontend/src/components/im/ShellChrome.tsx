import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  Activity,
  Award,
  BookOpen,
  Building2,
  Calendar,
  CalendarCheck,
  ChartColumn,
  Check,
  ChevronDown,
  ChevronLeft,
  Circle,
  ClipboardList,
  Clock,
  FileCheck2,
  Ellipsis,
  GraduationCap,
  LayoutDashboard,
  Settings,
  Stamp,
  UserCheck,
  type LucideIcon,
} from "lucide-react";
import { api } from "@/lib/api";
import { ROLES, type NavGroup, type NavItem, type RoleKey } from "@/lib/internmatch";
import { cx } from "./ui";
import { studentsIn, type Batch } from "./useBatch";
import { useIncludeSynthetic } from "./useIncludeSynthetic";
import { chooseSemester, useSemester } from "./useSemester";

/* The frame of the simple look: maroon menu, tabs of the open menu line, and the semester. */

const SETTINGS = ROLES.coordinator.nav.find((group) => group.group === "Settings")!;

const ICONS: Record<string, LucideIcon> = {
  Dashboard: LayoutDashboard,
  Students: GraduationCap,
  Companies: Building2,
  Placement: UserCheck,
  Monitoring: Activity,
  Reports: ChartColumn,
  Settings,
  Skills: Award,
  "My internship": CalendarCheck,
  Requirements: FileCheck2,
  Interns: GraduationCap,
  Hours: Clock,
  Evaluations: ClipboardList,
  Company: Building2,
  Approvals: Stamp,
  Programs: BookOpen,
};

const pathOf = (role: RoleKey, section: string) =>
  section ? `${ROLES[role].base}/${section}` : ROLES[role].base;
const sectionOf = (pathname: string) => pathname.split("/")[2] ?? "";
const groupOf = (role: RoleKey, pathname: string): NavGroup | undefined =>
  ROLES[role].nav.find((group) => group.items.some((item) => item.section === sectionOf(pathname)));

export function SideMenu({
  role,
  pathname,
  onPreload,
  rail = false,
}: {
  role: RoleKey;
  pathname: string;
  onPreload: (section: string) => void;
  /** Closed: only the icons show. */
  rail?: boolean;
}) {
  const open = groupOf(role, pathname);
  const line = (group: NavGroup) => {
    const Icon = ICONS[group.group] ?? Circle;
    const first = group.items[0]!.section;
    return (
      <li key={group.group}>
        <Link
          to={pathOf(role, first)}
          aria-current={group === open ? "page" : undefined}
          onMouseEnter={() => onPreload(first)}
          onFocus={() => onPreload(first)}
          className={cx(
            "flex h-12 items-center gap-3.5 overflow-hidden rounded-xl px-3.5 text-[0.9375rem] transition-colors",
            group === open
              ? "bg-white font-bold text-[var(--menu)]"
              : "font-medium text-white/95 hover:bg-white/10",
          )}
        >
          <Icon size={20} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />
          <span
            className={cx(
              "whitespace-nowrap transition-opacity duration-200 motion-reduce:transition-none",
              rail && "opacity-0",
            )}
          >
            {group.group}
          </span>
        </Link>
      </li>
    );
  };
  return (
    <nav
      aria-label={`${ROLES[role].title} navigation`}
      className="im-hide-scrollbar flex flex-1 flex-col overflow-y-auto px-3 py-4"
    >
      <ul className="space-y-1">
        {ROLES[role].nav.filter((group) => group !== SETTINGS).map(line)}
      </ul>
      {role === "coordinator" && (
        <ul className="mt-auto border-t border-white/20 pt-3.5">{line(SETTINGS)}</ul>
      )}
    </nav>
  );
}

/**
 * The phone's menu: one tab per menu line along the bottom, the open one in white. With more than five lines
 * the first four show and "More" opens the full menu.
 */
export function BottomMenu({
  role,
  pathname,
  onPreload,
  onMore,
}: {
  role: RoleKey;
  pathname: string;
  onPreload: (section: string) => void;
  onMore: () => void;
}) {
  const open = groupOf(role, pathname);
  const groups = ROLES[role].nav;
  const crowded = groups.length > 5;
  const shown = crowded ? groups.slice(0, 4) : groups;
  const tab =
    "flex min-w-0 flex-1 flex-col items-center gap-1 rounded-xl px-1 py-2 text-[0.6875rem] leading-tight";
  return (
    <nav
      aria-label={`${ROLES[role].title} navigation`}
      className="flex shrink-0 items-stretch gap-1 bg-[var(--menu)] px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:hidden"
    >
      {shown.map((group) => {
        const Icon = ICONS[group.group] ?? Circle;
        const first = group.items[0]!.section;
        const here = group === open;
        return (
          <Link
            key={group.group}
            to={pathOf(role, first)}
            aria-current={here ? "page" : undefined}
            onTouchStart={() => onPreload(first)}
            className={cx(
              tab,
              here ? "bg-white font-bold text-[var(--menu)]" : "font-medium text-white/90",
            )}
          >
            <Icon size={20} strokeWidth={1.8} aria-hidden="true" />
            <span className="max-w-full truncate">{group.group}</span>
          </Link>
        );
      })}
      {crowded && (
        <button
          type="button"
          onClick={onMore}
          className={cx(
            tab,
            groups.slice(4).includes(open as NavGroup)
              ? "bg-white font-bold text-[var(--menu)]"
              : "font-medium text-white/90",
          )}
        >
          <Ellipsis size={20} strokeWidth={1.8} aria-hidden="true" />
          <span>More</span>
        </button>
      )}
    </nav>
  );
}

/** This page has a row of tabs, and the semester's name stands at its end. */
export function hasTabs(role: RoleKey, pathname: string) {
  const group = groupOf(role, pathname);
  return !!group && group !== SETTINGS && group.items.length > 1;
}

/** The open menu line, for the top bar. */
export const menuName = (role: RoleKey, pathname: string) => groupOf(role, pathname)?.group;

/** The pages of the open menu line; on a settings page, the way back to all settings. */
export function SubTabs({
  role,
  pathname,
  onPreload,
  semester,
}: {
  role: RoleKey;
  pathname: string;
  onPreload: (section: string) => void;
  /** The semester's name, at the right end of the row. */
  semester: ReactNode;
}) {
  const group = groupOf(role, pathname);
  const section = sectionOf(pathname);
  const active = useRef<HTMLAnchorElement>(null);
  // On a phone the open tab can be outside the row.
  useEffect(() => {
    active.current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [section]);
  if (group === SETTINGS)
    return section === "all-settings" ? null : (
      <Link
        to={pathOf(role, "all-settings")}
        className="mb-5 inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft size={17} aria-hidden="true" />
        All settings
      </Link>
    );
  if (!group || !hasTabs(role, pathname)) return null;
  return (
    <div className="mb-7 flex justify-between gap-x-6 gap-y-3 max-md:flex-col md:items-end md:border-b md:border-border max-sm:mb-5">
      <nav
        aria-label={`${group.group} pages`}
        className="im-hide-scrollbar flex min-w-0 gap-7 overflow-x-auto max-md:border-b max-md:border-border"
      >
        {group.items.map((item) => (
          <Link
            key={item.section}
            ref={item.section === section ? active : undefined}
            to={pathOf(role, item.section)}
            aria-current={item.section === section ? "page" : undefined}
            onMouseEnter={() => onPreload(item.section)}
            onFocus={() => onPreload(item.section)}
            className={cx(
              "border-b-[3px] pt-1 pb-3 text-[0.9375rem] whitespace-nowrap transition-colors",
              item.section === section
                ? "border-brand font-bold text-brand"
                : "border-transparent font-medium text-muted-foreground hover:text-foreground",
            )}
          >
            {item.label}
          </Link>
        ))}
      </nav>
      {semester && <div className="shrink-0 empty:hidden md:pb-2">{semester}</div>}
    </div>
  );
}

/** Settings pages, for the "All settings" page. */
export const SETTINGS_PAGES: (NavItem & { to: string })[] = SETTINGS.items
  .filter((item) => item.about)
  .map((item) => ({ ...item, to: pathOf("coordinator", item.section) }));

/** "AY 2026–2027 · 1st Semester" is said as "1st Semester, AY 2026–2027". */
const semesterName = (label: string) => {
  const [year, ...rest] = label.split(" · ");
  return rest.length ? `${rest.join(" · ")}, ${year}` : label;
};

/** Pages whose records are those of the chosen semester: they show its name. */
const NAMED = [
  "students",
  "requirements",
  "opportunities",
  "recommendations",
  "placement-list",
  "progress",
  "evaluations",
  "analytics",
  "monitoring-settings",
  "interns",
  "attendance",
  "performance",
  "equity",
];
/** Results: "All past semesters" shows every semester on record. */
const RESULTS = ["analytics", "performance", "equity"];

/** Pages that show one semester at a time, so "All past semesters" does not apply to them. */
const ONE_SEMESTER = ["", "placement-list", "monitoring-settings"];

/**
 * Pages of the dean and the supervisor that show one semester; the others cover every semester. All pages of the
 * coordinator follow the Dashboard. A student's own pages need none.
 */
const SEMESTER_PAGES: Partial<Record<RoleKey, string[]>> = {
  dean: ["", "performance", "equity"],
  supervisor: ["", "interns", "attendance", "evaluations", "opportunities"],
};
export const followsSemester = (role: RoleKey, pathname: string) =>
  role === "coordinator" || !!SEMESTER_PAGES[role]?.includes(sectionOf(pathname));

/** Kept outside the picker: a page that reloads for another semester, or for test data, draws a new picker. */
const last: { testData: boolean | null; picked: boolean } = { testData: null, picked: false };

/** The semesters to choose from. When test data is turned on or off, the choice moves to a semester of that list. */
function useSemesterList() {
  const [testData] = useIncludeSynthetic();
  const [list, setList] = useState<{ data: Batch[]; current_id: number | null } | null>(null);
  useEffect(() => {
    let active = true;
    api<{ data: Batch[]; current_id: number | null }>("/batches")
      .then((value) => {
        if (!active) return;
        setList(value);
        if (last.testData !== null && last.testData !== testData) {
          // Real and test semesters are different lists. Test data opens on a semester that has test students.
          const current = value.data.find((item) => item.id === value.current_id);
          const filled = value.data.find((item) => (item.test_students ?? 0) > 0);
          chooseSemester(
            testData && filled && !current?.test_students
              ? { kind: "term", id: filled.id, closed: !filled.is_open }
              : { kind: "current" },
          );
        }
        last.testData = testData;
      })
      .catch(() => {
        // Without the list every page still shows the current semester.
      });
    return () => {
      active = false;
    };
  }, [testData]);
  return list;
}

/** Every page but the Dashboard: the semester it shows, as plain text. It is changed only on the Dashboard. */
export function SemesterName({ pathname }: { pathname: string }) {
  const list = useSemesterList();
  const choice = useSemester();
  const section = sectionOf(pathname);
  if (!NAMED.includes(section)) return null;
  // The place is kept while the list loads, so nothing moves.
  if (!list) return <div aria-hidden="true" className="h-6" />;
  const past = choice.kind === "past" && !ONE_SEMESTER.includes(section);
  const id = choice.kind === "term" ? choice.id : list.current_id;
  const shown = list.data.find((item) => item.id === id);
  if (!past && !shown) return null;
  return (
    <p className="flex min-h-6 items-center gap-2 text-sm text-muted-foreground">
      <Calendar size={16} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />
      <span>
        <span className="sr-only">Semester: </span>
        {!past
          ? semesterName(shown!.label)
          : RESULTS.includes(section)
            ? "All semesters"
            : "All past semesters"}
        {!past && shown!.id !== list.current_id && (
          <span className="font-medium text-warn"> · Not current</span>
        )}
      </span>
    </p>
  );
}

/** The one place to choose the semester: the Dashboard. Every other page follows it. */
export function SemesterPicker({ pathname }: { pathname: string }) {
  const [testData] = useIncludeSynthetic();
  const list = useSemesterList();
  const choice = useSemester();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      box.current?.querySelector("button")?.focus();
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  // The keyboard stays on the picker after a choice.
  const ready = !!list?.data.length;
  useEffect(() => {
    if (!ready || !last.picked) return;
    last.picked = false;
    box.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [ready]);
  // The place is kept while the list loads, so nothing moves.
  if (!list) return <div aria-hidden="true" className="h-11 w-52 max-sm:w-full" />;
  if (!ready) return null;
  const supervisor = pathname.startsWith(ROLES.supervisor.base);
  const past = choice.kind === "past";
  const id = choice.kind === "term" ? choice.id : past ? null : list.current_id;
  const shown = list.data.find((item) => item.id === id);
  // "1st Semester" over "AY 2026–2027 · Current"
  const [year = "", ...rest] = (shown?.label ?? "").split(" · ");
  const title = past
    ? "All past semesters"
    : shown
      ? rest.join(" · ") || year
      : "Choose a semester";
  const under = past
    ? "On the other pages"
    : [rest.length > 0 && year, shown && (shown.id === list.current_id ? "Current" : "Not current")]
        .filter(Boolean)
        .join(" · ");
  const option = (key: string, name: string, about: string, checked: boolean, pick: () => void) => (
    <button
      key={key}
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      onClick={() => {
        setOpen(false);
        last.picked = !checked;
        pick();
      }}
      className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-muted"
    >
      <span className="min-w-0 flex-1">
        <span className={cx("block text-sm", checked && "font-semibold text-brand")}>{name}</span>
        <span className="block text-xs text-muted-foreground">{about}</span>
      </span>
      {checked && <Check size={16} aria-hidden="true" className="shrink-0 text-brand" />}
    </button>
  );
  return (
    <div ref={box} className="relative min-w-0 max-sm:w-full">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Semester: ${past ? "All past semesters" : shown ? semesterName(shown.label) : "none"}`}
        onClick={() => setOpen(!open)}
        className="flex h-11 max-w-full min-w-52 items-center gap-3 rounded-xl border border-border bg-card px-3.5 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand max-sm:w-full"
      >
        <Calendar size={17} strokeWidth={1.8} aria-hidden="true" className="shrink-0 text-brand" />
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block truncate text-sm font-semibold">{title}</span>
          <span className="block truncate text-xs text-muted-foreground">{under}</span>
        </span>
        <ChevronDown size={16} aria-hidden="true" className="shrink-0" />
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Semester"
          className="absolute top-[3.25rem] right-0 z-40 max-h-[60vh] w-80 max-w-full sm:max-w-[calc(100vw-5rem)] overflow-y-auto rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-md"
        >
          {list.data.map((item) => {
            const students = studentsIn(item, testData);
            const about = [
              item.id === list.current_id && "Current",
              item.is_synthetic && "Test data",
              // The server does not count a supervisor's interns per semester.
              !supervisor &&
                (students === 0
                  ? "No students yet"
                  : `${students} ${students === 1 ? "student" : "students"}`),
            ];
            return option(
              String(item.id),
              semesterName(item.label),
              about.filter(Boolean).join(" · "),
              item.id === shown?.id && !past,
              () =>
                chooseSemester(
                  item.id === list.current_id
                    ? { kind: "current" }
                    : { kind: "term", id: item.id, closed: !item.is_open },
                ),
            );
          })}
          {list.data.some((item) => !item.is_open) &&
            option(
              "past",
              "All past semesters",
              "For the lists on other pages. The Dashboard shows the current semester.",
              past,
              () => chooseSemester({ kind: "past" }),
            )}
        </div>
      )}
    </div>
  );
}
