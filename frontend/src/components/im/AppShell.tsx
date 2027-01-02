import { Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  Activity,
  Award,
  Bell,
  BookOpen,
  Briefcase,
  Building,
  Building2,
  CalendarCheck,
  CalendarRange,
  ChartColumn,
  ChartSpline,
  ChevronDown,
  Circle,
  ClipboardCheck,
  ListChecks,
  Stamp,
  UserCheck,
  ClipboardList,
  Clock,
  DatabaseBackup,
  Download,
  FileCheck2,
  FileSignature,
  FileText,
  FlaskConical,
  GraduationCap,
  History,
  LayoutDashboard,
  ListOrdered,
  KeyRound,
  LogOut,
  MapPinned,
  Menu,
  MessageSquare,
  Monitor,
  Moon,
  Scale,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  TrendingUp,
  Upload,
  UserCog,
  UserRound,
  Users,
  X,
  type LucideIcon,
  Maximize2,
  Minimize2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ROLES, type RoleKey } from "@/lib/internmatch";
import { api, logout, preload, watchApiActivity } from "@/lib/api";
import { prefetchList } from "@/lib/listQuery";
import { applyTheme, readThemePreference, type ThemePreference } from "@/lib/theme";
import { ScreenPages } from "./ScreenPages";
import { ConfirmDialog, cx } from "./ui";
import { ChangePasswordModal } from "./ChangePassword";
// Small optimized copy of the seal (the original asset is 868 KB).
const sealUrl = "/images/brand/umtc-seal-128.webp";
import { SessionGuard, useSessionUser } from "./SessionGuard";
import { useIncludeSynthetic } from "./useIncludeSynthetic";
import { SYNTHETIC_ROLES } from "@/lib/synthetic";
import type { NotificationPage } from "./NotificationList";
import { notificationLink, openNotification } from "@/lib/notificationLink";
import { ChatWorkspace } from "./ChatWorkspace";
import {
  followsSemester,
  hasTabs,
  menuName,
  SemesterName,
  SemesterPicker,
  SideMenu,
  BottomMenu,
  SubTabs,
} from "./ShellChrome";
import { SemesterInBar, SemesterSpot, SimpleLook } from "./look";
import { useSemester } from "./useSemester";

/** Icon per navigation section (same section key means the same kind of page in every role). */
const SECTION_ICONS: Record<string, LucideIcon> = {
  "": LayoutDashboard,
  competencies: Award,
  opportunities: Briefcase,
  recommendations: ListOrdered,
  internship: CalendarCheck,
  requirements: FileCheck2,
  map: MapPinned,
  approvals: UserCheck,
  "dean-approvals": Stamp,
  "placement-list": ListChecks,
  "placement-lists": ListChecks,
  students: GraduationCap,
  hosts: Building2,
  moa: FileSignature,
  progress: Activity,
  "monitoring-settings": SlidersHorizontal,
  evaluations: ClipboardList,
  analytics: ChartColumn,
  "ai-model": ChartSpline,
  interns: Users,
  attendance: Clock,
  company: Building,
  performance: TrendingUp,
  equity: Scale,
  accreditation: FileText,
  export: Download,
  audit: History,
  notifications: Bell,
  users: UserCog,
  roles: ShieldCheck,
  "student-import": Upload,
  programs: BookOpen,
  terms: CalendarRange,
  "chat-settings": MessageSquare,
  backup: DatabaseBackup,
  settings: Settings,
  profile: UserRound,
};

const SCROLL_PAGES: Record<RoleKey, string[]> = {
  student: ["", "competencies", "internship", "opportunities", "recommendations", "profile"],
  coordinator: [""],
  supervisor: ["", "interns", "attendance", "evaluations", "company", "profile"],
  dean: ["", "performance", "equity", "hosts", "analytics", "profile"],
  admin: [],
};
const SIDEBAR_KEY = "internmatch:sidebar-collapsed";

export function AppShell({ role }: { role: RoleKey }) {
  return (
    <SessionGuard role={role}>
      <AuthenticatedShell role={role} />
    </SessionGuard>
  );
}

function AuthenticatedShell({ role }: { role: RoleKey }) {
  const user = useSessionUser();
  // One "Include test data" switch for every page (coordinator, dean, admin); see useIncludeSynthetic.
  const [testData, setTestData] = useIncludeSynthetic();
  const canSeeTestData = SYNTHETIC_ROLES.includes(user.role);
  const cfg = ROLES[role];
  const programLabel = user.program_label ?? "No program assigned";
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [narrow, setCollapsed] = useState(false);
  // As in Gmail: a closed menu opens over the page while the mouse or the keyboard is on it.
  const [peek, setPeek] = useState(false);
  const peekTimer = useRef(0);
  const look = (open: boolean) => {
    window.clearTimeout(peekTimer.current);
    // A short wait, so a mouse that only passes by does not open it.
    if (open) peekTimer.current = window.setTimeout(() => setPeek(true), 120);
    else setPeek(false);
  };
  useEffect(() => () => window.clearTimeout(peekTimer.current), []);
  // A maroon menu and a white top bar with the page name. The administrator keeps the older look.
  const simple = role !== "admin";
  // Lists keep to one screen at a time; dashboards and pages of cards or charts scroll.
  const scrolls = simple && SCROLL_PAGES[role].includes(pathname.split("/")[2] ?? "");
  const picker = simple && followsSemester(role, pathname);
  // Chosen on the Dashboard only; the other pages follow it and just name it.
  const onDashboard = !pathname.split("/")[2];
  const semesterSpot = !picker ? null : onDashboard ? (
    <SemesterPicker pathname={pathname} />
  ) : (
    <SemesterName pathname={pathname} />
  );
  const tabs = simple && hasTabs(role, pathname);
  const collapsed = narrow && !peek;
  const semester = useSemester();
  const [branding, setBranding] = useState({
    system_name: "InternMatch",
    institution: "University of Mindanao Tagum College",
    display_timezone: "Asia/Manila",
  });
  const [chatOpen, setChatOpen] = useState(false);
  const [chatBig, setChatBig] = useState(false);
  const canChat = ["student", "coordinator", "supervisor", "dean"].includes(role);
  const [menu, setMenu] = useState<"none" | "bell" | "user" | "theme">("none");
  const [notifications, setNotifications] = useState<NotificationPage | null>(null);
  const [notificationError, setNotificationError] = useState("");
  const [notificationRevision, setNotificationRevision] = useState(0);
  const [logoutError, setLogoutError] = useState("");
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [theme, setTheme] = useState<ThemePreference>("system");
  const barRef = useRef<HTMLDivElement>(null);
  const initials = user.name
    .split(" ")
    .map((part) => part[0])
    .slice(0, 2)
    .join("");
  const ThemeIcon = theme === "dark" ? Moon : theme === "light" ? Sun : Monitor;

  // Sidebar collapse preference (desktop) and theme preference are per browser.
  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(SIDEBAR_KEY) === "1");
    } catch {
      // Storage blocked: keep the expanded default.
    }
    setTheme(readThemePreference());
  }, []);
  const chooseTheme = (value: ThemePreference) => {
    setTheme(value);
    applyTheme(value);
    setMenu("none");
  };
  useEffect(() => {
    if (theme !== "system") return;
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => applyTheme("system");
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, [theme]);
  const toggleCollapsed = () =>
    setCollapsed((value) => {
      try {
        window.localStorage.setItem(SIDEBAR_KEY, value ? "0" : "1");
      } catch {
        // Not persisted when storage is blocked.
      }
      return !value;
    });

  // Windows and menus are drawn outside the shell, so the look is also set on the page itself.
  useEffect(() => {
    if (!simple) return;
    document.documentElement.dataset["look"] = "simple";
    return () => {
      delete document.documentElement.dataset["look"];
    };
  }, [simple]);

  useEffect(() => {
    let active = true;
    const refresh = () =>
      api<{ data: { system_name: string; institution: string; display_timezone: string } }>(
        "/branding",
      )
        .then((r) => {
          if (active) setBranding(r.data);
        })
        .catch(() => {});
    void refresh();
    window.addEventListener("internmatch:branding-updated", refresh);
    return () => {
      active = false;
      window.removeEventListener("internmatch:branding-updated", refresh);
    };
  }, []);

  useEffect(() => {
    let active = true;
    setNotificationError("");
    api<NotificationPage>("/notifications")
      .then((value) => {
        if (active) setNotifications(value);
      })
      .catch((cause: Error) => {
        if (active) {
          setNotifications(null);
          setNotificationError(cause.message);
        }
      });
    return () => {
      active = false;
    };
  }, [pathname, menu, notificationRevision]);

  useEffect(() => {
    const refresh = () => setNotificationRevision((value) => value + 1);
    window.addEventListener("internmatch:notifications-changed", refresh);
    return () => window.removeEventListener("internmatch:notifications-changed", refresh);
  }, []);

  useEffect(() => {
    setDrawerOpen(false);
    setMenu("none");
  }, [pathname]);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(event.target as Node)) setMenu("none");
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenu("none");
        setDrawerOpen(false);
        setChatOpen(false);
      }
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const signOut = useCallback(async () => {
    setSigningOut(true);
    setLogoutError("");
    try {
      await logout();
      await navigate({ to: "/auth", replace: true });
    } catch {
      setLogoutError("Sign-out failed. Try again.");
    } finally {
      setSigningOut(false);
    }
  }, [navigate]);

  const target = (section: string) => (section ? `${cfg.base}/${section}` : cfg.base);
  const isActive = (section: string) =>
    pathname === target(section) || pathname === `${target(section)}/`;
  const current = cfg.nav.flatMap((g) => g.items).find((item) => isActive(item.section));
  const currentGroup = cfg.nav.find((g) => g.items.some((item) => isActive(item.section)));
  // Pages reached from the account menu or notification bell are not in the sidebar.
  const segment = pathname.split("/").filter(Boolean)[1] ?? "";
  const pageFallback =
    segment === "profile"
      ? "My profile"
      : segment === "notifications"
        ? "Notifications"
        : segment
          ? segment.replaceAll("-", " ").replace(/^./, (c) => c.toUpperCase())
          : "Dashboard";
  const unread = notifications?.unread_count ?? 0;

  const navigation = (rail: boolean) => (
    <nav
      aria-label={`${cfg.title} navigation`}
      className="flex-1 space-y-5 overflow-y-auto px-3 py-4 im-hide-scrollbar"
    >
      {cfg.nav.map((group) => {
        return (
          <div key={group.group}>
            <p
              aria-hidden={rail}
              className={cx(
                "mb-1.5 h-4 overflow-hidden px-3 text-xs font-semibold whitespace-nowrap text-muted-foreground transition-opacity duration-300 ease-in-out",
                rail && "opacity-0",
              )}
            >
              {group.group}
            </p>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = SECTION_ICONS[item.section] ?? Circle;
                const active = isActive(item.section);
                return (
                  <li key={item.section} className="group/nav relative">
                    <Link
                      to={target(item.section)}
                      aria-current={active ? "page" : undefined}
                      aria-label={rail ? item.label : undefined}
                      onMouseEnter={() => preloadSection(item.section, user.role)}
                      onFocus={() => preloadSection(item.section, user.role)}
                      className={cx(
                        "flex items-center gap-3 overflow-hidden rounded-lg px-[15px] py-2 text-sm transition-colors duration-200 ease-in-out",
                        active
                          ? rail
                            ? "bg-brand-soft font-semibold text-brand"
                            : "bg-brand-soft font-semibold text-brand"
                          : rail
                            ? "text-foreground hover:bg-muted"
                            : "text-foreground hover:bg-muted",
                      )}
                    >
                      <Icon size={18} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />
                      <span
                        className={cx(
                          "truncate whitespace-nowrap transition-opacity duration-300 ease-in-out",
                          rail && "opacity-0",
                        )}
                      >
                        {item.label}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );

  const preloadPage = (section: string) => preloadSection(section, user.role);
  // Same height and place for the seal in every menu; the simple look's menu is maroon from top to bottom.
  const sideMenu = (rail: boolean) =>
    simple ? (
      <SideMenu role={role} pathname={pathname} onPreload={preloadPage} rail={rail} />
    ) : (
      navigation(rail)
    );

  const brandBlock = (rail: boolean, onBar = false) => (
    <Link
      to={cfg.base}
      className="flex min-w-0 items-center gap-3 overflow-hidden rounded-lg"
      title={branding.institution}
    >
      <img
        src={sealUrl}
        alt="UM Tagum College seal"
        className={cx("size-9 shrink-0", onBar && "rounded-full bg-white/95 p-0.5")}
      />
      <span
        aria-hidden={rail}
        className={cx(
          "min-w-0 whitespace-nowrap transition-opacity duration-300 ease-in-out",
          rail && "opacity-0",
        )}
      >
        <span
          className={cx(
            "block truncate text-base font-semibold",
            onBar ? (simple ? "text-white" : "text-header-foreground") : "text-brand",
          )}
        >
          {branding.system_name}
        </span>
        <span
          className={cx(
            "block truncate text-xs",
            onBar
              ? simple
                ? "text-white/75"
                : "text-header-foreground/75"
              : "text-muted-foreground",
          )}
        >
          {role === "supervisor" && simple ? "Company Supervisor" : cfg.title}
        </span>
      </span>
    </Link>
  );

  return (
    <SimpleLook.Provider value={simple}>
      <div
        data-look={simple ? "simple" : undefined}
        className="im-shell h-dvh overflow-hidden bg-background text-foreground"
      >
        <a
          href="#main-content"
          className="sr-only z-[60] rounded-md bg-card px-3 py-2 text-sm font-semibold focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
        >
          Skip to content
        </a>

        {/* Desktop sidebar */}
        <aside
          id="side-menu"
          onPointerLeave={() => look(false)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) look(false);
          }}
          className={cx(
            "fixed inset-y-0 left-0 z-30 hidden flex-col overflow-hidden transition-[width,box-shadow] duration-200 ease-out motion-reduce:transition-none lg:flex",
            collapsed ? "w-[4.5rem]" : "w-68",
            simple ? "bg-[var(--menu)]" : "bg-card",
            narrow && !collapsed
              ? "shadow-2xl"
              : !simple && "shadow-[inset_-1px_0_0_var(--color-border)]",
          )}
        >
          <div
            className={cx(
              "flex h-16 shrink-0 items-center gap-2 px-4",
              simple ? "text-white" : "bg-header text-header-foreground",
            )}
          >
            <button
              type="button"
              onClick={() => {
                look(false);
                toggleCollapsed();
              }}
              aria-expanded={!narrow}
              aria-controls="side-menu"
              aria-label="Main menu"
              title={narrow ? "Keep the menu open" : "Make the menu smaller"}
              className="grid size-10 shrink-0 place-items-center rounded-full transition-colors hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white"
            >
              <Menu size={21} aria-hidden="true" />
            </button>
            <div
              inert={collapsed}
              className={cx(
                "min-w-0 transition-opacity duration-200 motion-reduce:transition-none",
                collapsed && "opacity-0",
              )}
            >
              {brandBlock(false, true)}
            </div>
          </div>
          <div
            className="flex min-h-0 flex-1 flex-col"
            onPointerEnter={(event) => event.pointerType === "mouse" && look(true)}
            onFocus={(event) => event.target.matches(":focus-visible") && look(true)}
          >
            {sideMenu(collapsed)}
          </div>
        </aside>

        {/* Mobile drawer */}
        {drawerOpen && (
          <div className="fixed inset-0 z-40 lg:hidden">
            <button
              type="button"
              aria-label="Close navigation"
              className="absolute inset-0 bg-foreground/30 dark:bg-background/75 animate-in fade-in-0"
              onClick={() => setDrawerOpen(false)}
            />
            <aside
              role="dialog"
              aria-modal="true"
              aria-label="Navigation"
              className={cx(
                "absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col shadow-lg animate-in slide-in-from-left duration-200",
                simple ? "bg-[var(--menu)]" : "bg-card",
              )}
            >
              <div
                className={cx(
                  "flex h-16 items-center justify-between px-4",
                  !simple && "border-b border-border",
                )}
              >
                {brandBlock(false, simple)}
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close navigation"
                  className={cx(
                    "rounded-md p-1.5",
                    simple
                      ? "text-white hover:bg-white/10"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <X size={20} aria-hidden="true" />
                </button>
              </div>
              {sideMenu(false)}
            </aside>
          </div>
        )}

        <div
          className={cx(
            "flex h-full flex-col transition-[padding] duration-200 ease-out motion-reduce:transition-none",
            // Only the ☰ button moves the page; opening on hover does not.
            narrow ? "lg:pl-[4.5rem]" : "lg:pl-68",
          )}
        >
          <header
            className={cx(
              "relative z-20 flex h-16 shrink-0 items-center gap-3 bg-header px-4 text-header-foreground sm:px-6",
              simple && "border-b border-border",
            )}
          >
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation"
              className={cx(
                "-ml-1 rounded-lg p-2 text-header-foreground hover:bg-[var(--header-hover)] lg:hidden",
                simple && "hidden",
              )}
            >
              <Menu size={20} aria-hidden="true" />
            </button>
            {simple ? (
              <p className="min-w-0 flex-1 truncate text-sm font-semibold">
                {menuName(role, pathname) ?? current?.label ?? pageFallback}
              </p>
            ) : (
              <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
                <ol className="flex min-w-0 items-center gap-1.5 text-sm">
                  <li className="hidden shrink-0 text-header-foreground/80 sm:block">
                    {cfg.title}
                  </li>
                  {currentGroup && current?.section !== "" && (
                    <li className="hidden shrink-0 text-header-foreground/80 md:block">
                      <span aria-hidden="true" className="mr-1.5">
                        /
                      </span>
                      {currentGroup.group}
                    </li>
                  )}
                  <li
                    className="min-w-0 truncate font-semibold text-header-foreground"
                    aria-current="page"
                  >
                    <span
                      aria-hidden="true"
                      className="mr-1.5 hidden font-normal text-header-foreground/80 sm:inline"
                    >
                      /
                    </span>
                    {current?.label ?? pageFallback}
                  </li>
                </ol>
              </nav>
            )}

            <div ref={barRef} className="relative flex items-center gap-1">
              {/* Dashboards carry their own Batch and test-data controls in the page header. */}
              {!simple && canSeeTestData && pathname.replace(/\/+$/, "") !== `/${role}` && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={testData}
                  title={
                    testData
                      ? "Test data is shown on every page. Click to hide it everywhere."
                      : "Test data is hidden on every page. Click to show it everywhere."
                  }
                  onClick={() => setTestData(!testData)}
                  // Quiet on purpose: same look on or off, only the small switch moves.
                  className="mr-1 hidden h-8 items-center gap-1.5 rounded-lg px-2 text-[11px] font-medium text-header-foreground/60 transition-colors hover:bg-white/10 hover:text-header-foreground/90 sm:inline-flex"
                >
                  <span
                    aria-hidden="true"
                    className={cx(
                      "relative h-3.5 w-6 rounded-full transition-colors duration-200",
                      testData ? "bg-white/40" : "bg-white/15",
                    )}
                  >
                    <span
                      className={cx(
                        "absolute top-0.5 size-2.5 rounded-full bg-white/90 transition-[left] duration-200",
                        testData ? "left-3" : "left-0.5",
                      )}
                    />
                  </span>
                  Test data
                </button>
              )}
              {!simple && (
                <div className="relative">
                  <button
                    type="button"
                    aria-label="Colour theme"
                    title="Colour theme"
                    aria-expanded={menu === "theme"}
                    aria-haspopup="menu"
                    onClick={() => setMenu((v) => (v === "theme" ? "none" : "theme"))}
                    className="inline-flex size-9 items-center justify-center rounded-lg text-header-foreground hover:bg-[var(--header-hover)]"
                  >
                    <ThemeIcon size={18} strokeWidth={1.8} aria-hidden="true" />
                  </button>
                  {menu === "theme" && (
                    <div
                      role="menu"
                      className="absolute top-11 right-0 z-40 w-40 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md"
                    >
                      {(
                        [
                          ["light", "Light", Sun],
                          ["dark", "Dark", Moon],
                          ["system", "Match device", Monitor],
                        ] as const
                      ).map(([value, label, Icon]) => (
                        <button
                          key={value}
                          type="button"
                          role="menuitemradio"
                          aria-checked={theme === value}
                          onClick={() => chooseTheme(value)}
                          className={cx(
                            "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-sm hover:bg-muted",
                            theme === value && "font-semibold text-brand",
                          )}
                        >
                          <Icon size={16} aria-hidden="true" />
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {canChat && (
                <button
                  type="button"
                  aria-label={chatOpen ? "Close chat" : "Open chat"}
                  title="Chat"
                  aria-expanded={chatOpen}
                  onClick={() => setChatOpen((v) => !v)}
                  className={cx(
                    "inline-flex size-9 items-center justify-center rounded-lg text-header-foreground hover:bg-[var(--header-hover)]",
                    chatOpen && "bg-[var(--header-hover)]",
                  )}
                >
                  <MessageSquare size={18} strokeWidth={1.8} aria-hidden="true" />
                </button>
              )}

              <div className="relative">
                <button
                  type="button"
                  aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
                  title="Notifications"
                  aria-expanded={menu === "bell"}
                  aria-haspopup="dialog"
                  onClick={() => setMenu((v) => (v === "bell" ? "none" : "bell"))}
                  className="relative inline-flex size-9 items-center justify-center rounded-lg text-header-foreground hover:bg-[var(--header-hover)]"
                >
                  <Bell size={18} strokeWidth={1.8} aria-hidden="true" />
                  {unread > 0 && (
                    <span className="absolute top-1 right-1 min-w-4 rounded-full bg-[var(--header-badge)] px-1 text-center text-[10px] leading-4 font-semibold text-[var(--header-badge-text)] tabular-nums">
                      {unread > 99 ? "99+" : unread}
                    </span>
                  )}
                </button>
                {menu === "bell" && (
                  <div
                    role="dialog"
                    aria-label="Recent notifications"
                    className="absolute top-11 right-0 z-40 w-[22rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-md"
                  >
                    <div className="flex items-center justify-between border-b border-border px-4 py-3">
                      <p className="text-sm font-semibold">Notifications</p>
                      {unread > 0 && (
                        <p className="text-xs text-muted-foreground">{unread} unread</p>
                      )}
                    </div>
                    {notificationError && (
                      <p role="alert" className="px-4 py-3 text-sm text-brand">
                        Could not load notifications. {notificationError}
                      </p>
                    )}
                    {!notifications && !notificationError && (
                      <p role="status" className="px-4 py-3 text-sm text-muted-foreground">
                        Loading notifications…
                      </p>
                    )}
                    {notifications?.data.length === 0 && (
                      <p className="px-4 py-6 text-center text-sm text-muted-foreground">
                        No notifications yet.
                      </p>
                    )}
                    <ul className="max-h-80 divide-y divide-border overflow-y-auto">
                      {notifications?.data.slice(0, 5).map((item) => (
                        <li
                          key={item.id}
                          className={cx("text-sm", !item.read_at && "bg-brand-soft/50")}
                        >
                          {/* Click: marked read, and the page it is about opens. */}
                          <button
                            type="button"
                            className="flex w-full items-start gap-2 px-4 py-3 text-left hover:bg-muted"
                            onClick={() => {
                              setMenu("none");
                              void openNotification(user.role, item).then(() => {
                                if (!notificationLink(user.role, item.data))
                                  window.location.assign(target("notifications"));
                              });
                            }}
                          >
                            {!item.read_at && (
                              <span
                                aria-label="Unread"
                                className="mt-1.5 size-2 shrink-0 rounded-full bg-brand"
                              />
                            )}
                            <div className="min-w-0">
                              <p className="font-medium">{item.data.title}</p>
                              <p className="mt-0.5 text-muted-foreground">{item.data.body}</p>
                              <p className="mt-1 text-xs text-muted-foreground">
                                {new Date(item.created_at).toLocaleString("en-PH", {
                                  timeZone: branding.display_timezone,
                                  dateStyle: "medium",
                                  timeStyle: "short",
                                })}
                              </p>
                            </div>
                          </button>
                        </li>
                      ))}
                    </ul>
                    <Link
                      to={target("notifications")}
                      className="block border-t border-border px-4 py-2.5 text-center text-sm font-semibold text-brand hover:bg-muted"
                    >
                      View all notifications
                    </Link>
                  </div>
                )}
              </div>

              <div className="relative ml-1">
                <button
                  type="button"
                  id="account-menu-button"
                  aria-label="Account menu"
                  aria-expanded={menu === "user"}
                  aria-haspopup="menu"
                  onClick={() => setMenu((v) => (v === "user" ? "none" : "user"))}
                  className="flex items-center gap-2 rounded-lg p-1 pr-2 hover:bg-[var(--header-hover)]"
                >
                  <span className="flex size-8 items-center justify-center rounded-full bg-[var(--header-avatar)] text-xs font-semibold text-white">
                    {initials}
                  </span>
                  <span className="hidden max-w-44 truncate text-sm font-medium md:block">
                    {user.name}
                  </span>
                  <ChevronDown
                    size={16}
                    aria-hidden="true"
                    className="hidden text-header-foreground/80 md:block"
                  />
                </button>
                {menu === "user" && (
                  <div
                    role="menu"
                    className="absolute top-11 right-0 z-40 w-64 overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-md"
                  >
                    <div className="border-b border-border px-4 py-3">
                      <p className="truncate text-sm font-semibold">{user.name}</p>
                      {user.email && (
                        <p className="truncate text-xs text-muted-foreground">{user.email}</p>
                      )}
                      <p className="mt-1.5 text-xs text-muted-foreground">
                        {cfg.title}
                        {role !== "admin" && ` · ${programLabel}`}
                      </p>
                    </div>
                    <Link
                      to={target("profile")}
                      role="menuitem"
                      className="flex items-center gap-2.5 px-4 py-2.5 text-sm hover:bg-muted"
                    >
                      <UserRound size={16} aria-hidden="true" className="text-muted-foreground" />
                      My profile
                    </Link>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenu("none");
                        // The menu item disappears; focus returns to the menu button after the modal.
                        document.getElementById("account-menu-button")?.focus();
                        setPasswordOpen(true);
                      }}
                      className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm hover:bg-muted"
                    >
                      <KeyRound size={16} aria-hidden="true" className="text-muted-foreground" />
                      Change password
                    </button>
                    {simple && canSeeTestData && (
                      <button
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={testData}
                        onClick={() => setTestData(!testData)}
                        className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm hover:bg-muted"
                      >
                        <FlaskConical
                          size={16}
                          aria-hidden="true"
                          className="text-muted-foreground"
                        />
                        <span className="flex-1">Include test data</span>
                        <SwitchMark on={testData} />
                      </button>
                    )}
                    {simple && (
                      <div className="flex items-center gap-2.5 px-4 py-2 text-sm">
                        <ThemeIcon size={16} aria-hidden="true" className="text-muted-foreground" />
                        <span className="flex-1">Colours</span>
                        <span role="group" aria-label="Colours" className="flex gap-0.5">
                          {(
                            [
                              ["light", "Light", Sun],
                              ["dark", "Dark", Moon],
                              ["system", "Match device", Monitor],
                            ] as const
                          ).map(([value, label, Icon]) => (
                            <button
                              key={value}
                              type="button"
                              aria-label={label}
                              title={label}
                              aria-pressed={theme === value}
                              onClick={() => chooseTheme(value)}
                              className={cx(
                                "grid size-8 place-items-center rounded-md hover:bg-muted",
                                theme === value && "bg-brand-soft text-brand",
                              )}
                            >
                              <Icon size={16} aria-hidden="true" />
                            </button>
                          ))}
                        </span>
                      </div>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      disabled={signingOut}
                      onClick={() => {
                        setMenu("none");
                        // The menu item disappears; focus returns to the menu button after the modal.
                        document.getElementById("account-menu-button")?.focus();
                        setConfirmSignOut(true);
                      }}
                      className="flex w-full items-center gap-2.5 border-t border-border px-4 py-2.5 text-left text-sm hover:bg-muted disabled:opacity-60"
                    >
                      <LogOut size={16} aria-hidden="true" className="text-muted-foreground" />
                      {signingOut ? "Signing out…" : "Sign out"}
                    </button>
                    {logoutError && (
                      <p role="alert" className="px-4 pb-3 text-sm text-brand">
                        {logoutError}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          </header>

          <ActivityBar />
          <main
            key={pathname}
            id="main-content"
            tabIndex={-1}
            className="im-page-in flex min-h-0 w-full min-w-0 flex-1 flex-col outline-none"
          >
            {/* Switching Test data on or off reloads the page's records at once (no browser refresh needed). */}
            <div key={`${testData}-${simple ? JSON.stringify(semester) : ""}`} className="contents">
              <SemesterInBar.Provider value={picker}>
                <SemesterSpot.Provider value={tabs ? null : semesterSpot}>
                  <ScreenPages scroll={scrolls}>
                    {simple && (
                      <SubTabs
                        role={role}
                        pathname={pathname}
                        onPreload={preloadPage}
                        semester={semesterSpot}
                      />
                    )}
                    <Outlet />
                  </ScreenPages>
                </SemesterSpot.Provider>
              </SemesterInBar.Provider>
            </div>
          </main>
          {simple && (
            <BottomMenu
              role={role}
              pathname={pathname}
              onPreload={preloadPage}
              onMore={() => setDrawerOpen(true)}
            />
          )}
        </div>

        <ConfirmDialog
          open={confirmSignOut}
          title="Sign out?"
          description="You will need to sign in again to continue."
          confirmLabel="Sign out"
          busy={signingOut}
          error={logoutError || undefined}
          onCancel={() => setConfirmSignOut(false)}
          onConfirm={() => void signOut()}
        />
        <ChangePasswordModal open={passwordOpen} onClose={() => setPasswordOpen(false)} />
        {canChat && chatOpen && (
          <aside
            role="dialog"
            aria-modal="false"
            aria-label="Chat"
            className={cx(
              "fixed right-3 bottom-3 z-50 flex flex-col overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-2xl animate-in fade-in-0 slide-in-from-bottom-2 duration-150",
              chatBig
                ? "h-[calc(100dvh-5rem)] w-[min(1100px,calc(100vw-24px))]"
                : "h-[min(640px,calc(100dvh-5rem))] w-[min(420px,calc(100vw-24px))]",
            )}
          >
            <header className="flex items-center justify-between border-b border-border px-4 py-3">
              <div>
                <h2 className="font-semibold text-foreground">Chat</h2>
                <p className="text-xs text-muted-foreground">InternMatch messages</p>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setChatBig((v) => !v)}
                  aria-label={chatBig ? "Make the chat smaller" : "Enlarge the chat"}
                  title={chatBig ? "Smaller" : "Enlarge"}
                  className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  {chatBig ? (
                    <Minimize2 size={17} aria-hidden="true" />
                  ) : (
                    <Maximize2 size={17} aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setChatOpen(false)}
                  aria-label="Close chat"
                  title="Close chat"
                  className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
            </header>
            <div className="min-h-0 flex-1 p-2">
              <ChatWorkspace compact={!chatBig} />
            </div>
          </aside>
        )}
      </div>
    </SimpleLook.Provider>
  );
}

/** The on/off mark of a switch (the button around it carries the meaning). */
function SwitchMark({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        "relative h-4 w-7 shrink-0 rounded-full transition-colors duration-200",
        on ? "bg-brand-solid" : "bg-muted-foreground/30",
      )}
    >
      <span
        className={cx(
          "absolute top-0.5 size-3 rounded-full bg-white shadow transition-[left] duration-200",
          on ? "left-3.5" : "left-0.5",
        )}
      />
    </span>
  );
}

/**
 * What each sidebar page loads first. Resting the pointer on a link fetches it in the background, so the page
 * usually opens with its data already there.
 */
const SECTION_DATA: Record<string, string[]> = {
  "": ["/dashboard", "/program-analytics"],
  recommendations: ["/recommendation-reviews?page=1"],
  approvals: ["/allocation"],
  students: ["/enrollments"],
  progress: ["/internship-progress?page=1"],
  hosts: ["/hosts?page=1", "/placement-reference"],
  moa: ["/moas?page=1", "/placement-reference"],
  opportunities: ["/opportunities?page=1", "/placement-reference"],
  "monitoring-settings": ["/program-monitoring"],
  "ai-model": ["/matching-model"],
};
function preloadSection(section: string, role: string) {
  // These are the coordinator's pages; other roles' pages with the same names load their own data.
  if (role !== "coordinator") return;
  if (section === "requirements") {
    prefetchList("/requirement-tracking?page=1&show=needs_review");
    return;
  }
  for (const path of SECTION_DATA[section] ?? []) preload(path);
}

/** A thin bar across the very top while the page is waiting for the server. It never moves the layout. */
function ActivityBar() {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = watchApiActivity((count) => {
      clearTimeout(timer);
      // Quick answers show nothing; only a wait longer than a moment shows the bar.
      if (count > 0)
        timer = setTimeout(() => {
          setBusy(true);
          // Lists under a toolbar fade a little while new results load (see .im-toolbar in styles.css).
          document.body.dataset["loading"] = "";
        }, 150);
      else {
        setBusy(false);
        delete document.body.dataset["loading"];
      }
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, []);
  return (
    <div
      aria-hidden="true"
      className={cx(
        "pointer-events-none fixed inset-x-0 top-0 z-[60] h-0.5 overflow-hidden transition-opacity duration-300",
        busy ? "opacity-100" : "opacity-0",
      )}
    >
      <div className="im-activity h-full w-1/3 bg-warn-light" />
    </div>
  );
}
