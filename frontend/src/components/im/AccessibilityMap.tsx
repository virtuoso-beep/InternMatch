import { useSimpleLook } from "./look";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  ArrowDownAZ,
  ChevronDown,
  House,
  Maximize,
  Minus,
  Plus,
  Route,
  Search,
  X,
} from "lucide-react";
import { expiryText } from "@/lib/agreement";
import { api } from "@/lib/api";
import {
  bandOf,
  MapCanvas,
  type Band,
  type Host,
  type Intern,
  type MapData,
  type MapHandle,
} from "./MapCanvas";
import { Select } from "./Select";
import { useSessionUser } from "./SessionGuard";
import { cx, Pill } from "./ui";

type View = "deployed" | "all";
type Pickable = { id: number; name: string; number: string };
type Snap = "low" | "half" | "full";

const BANDS: { id: Band; label: string }[] = [
  { id: "near", label: "Under 5 km" },
  { id: "mid", label: "5–10 km" },
  { id: "far", label: "Over 10 km" },
  { id: "none", label: "No distance" },
];
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Where companies and students are, on one screen: the map, with one panel to switch the view, search, measure from a
 * home and read a company's details (they open inside its row). On a phone the panel is a sheet over the map.
 */
export function AccessibilityMap({
  note,
  embedded = false,
}: {
  note?: string;
  /** Inside a longer page: a fixed height instead of the whole screen. */
  embedded?: boolean;
}) {
  const user = useSessionUser();
  const student = user.role === "student";
  // Staff: distances are measured from one student's saved home location, picked here.
  const staff = user.role === "coordinator" || user.role === "admin";
  const [data, setData] = useState<MapData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  // Deployed students and their companies by default; "all" lists every establishment.
  // "Show on map" (student openings) opens the page on one company: /student/map#opening-12.
  const [opening] = useState(() =>
    typeof window === "undefined"
      ? null
      : Number(/^#opening-(\d+)$/.exec(window.location.hash)?.[1] ?? 0) || null,
  );
  const [openOn, setOpenOn] = useState<number | null>(null);
  const [chosenView, setChosenView] = useState<View | null>(opening ? "all" : null);
  const [from, setFrom] = useState("");
  const [students, setStudents] = useState<Pickable[] | null>(null);
  const [search, setSearch] = useState("");
  const [bandFilter, setBandFilter] = useState<Band | null>(null);
  const [sort, setSort] = useState<"distance" | "name">("distance");
  const [selected, setSelected] = useState<number | null>(null);
  const [highlighted, setHighlighted] = useState<number | null>(null);
  const [tiles, setTiles] = useState(true);
  const [snap, setSnap] = useState<Snap>("half");
  const [drag, setDrag] = useState<number | null>(null);
  const [frame, setFrame] = useState({ height: 0, phone: false });
  const root = useRef<HTMLElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const map = useRef<MapHandle>(null);

  const view: View = chosenView ?? data?.view ?? "deployed";
  // The list follows the records on screen, so it never mixes two views while the next one loads.
  const deployed = (data?.view ?? view) === "deployed";
  const byStudents = deployed && !student;
  const measured = !!data?.student;
  const pickStudent = staff && view === "all";

  useEffect(() => {
    if (!pickStudent || students) return;
    let mounted = true;
    api<{ data: { id: number; student: { student_number: string; user: { name: string } } }[] }>(
      "/enrollments",
    )
      .then((value) => {
        if (mounted)
          setStudents(
            value.data
              .map((e) => ({
                id: e.id,
                name: e.student.user.name,
                number: e.student.student_number,
              }))
              .sort((a, b) => a.name.localeCompare(b.name)),
          );
      })
      .catch(() => mounted && setStudents([]));
    return () => {
      mounted = false;
    };
  }, [pickStudent, students]);

  useEffect(() => {
    let mounted = true;
    setError("");
    setLoading(true);
    const query = new URLSearchParams();
    if (chosenView) query.set("view", chosenView);
    if (from && chosenView === "all") query.set("enrollment_id", from);
    api<MapData>(`/map${query.size ? `?${query}` : ""}`)
      .then((value) => {
        if (!mounted) return;
        setData(value);
        const asked = value.hosts.find(
          (host) => !!opening && host.eligible_opportunities?.some((item) => item.id === opening),
        );
        setOpenOn(asked?.id ?? null);
        setSelected(asked?.id ?? (value.hosts.length === 1 ? value.hosts[0]!.id : null));
      })
      .catch((cause: Error) => mounted && setError(cause.message))
      .finally(() => mounted && setLoading(false));
    return () => {
      mounted = false;
    };
  }, [revision, from, chosenView, opening]);

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const phone = window.matchMedia("(max-width: 767px)");
    const read = () => setFrame({ height: element.clientHeight, phone: phone.matches });
    const observer = new ResizeObserver(read);
    observer.observe(element);
    phone.addEventListener("change", read);
    return () => {
      observer.disconnect();
      phone.removeEventListener("change", read);
    };
  }, []);

  const simple = useSimpleLook();
  const words = search.trim().toLowerCase();
  const internsOf = useMemo(() => {
    const groups = new Map<number, Intern[]>();
    (data?.interns ?? []).forEach((intern) =>
      groups.set(intern.host_id, [...(groups.get(intern.host_id) ?? []), intern]),
    );
    return groups;
  }, [data]);
  const visible = useMemo(
    () =>
      (data?.hosts ?? [])
        .filter(
          (host) =>
            (!bandFilter || bandOf(host.distance_km) === bandFilter) &&
            (`${host.name} ${host.city}`.toLowerCase().includes(words) ||
              (internsOf.get(host.id) ?? []).some((i) => i.name.toLowerCase().includes(words))),
        )
        .sort(
          (a, b) =>
            (sort === "distance" ? (a.distance_km ?? 1e9) - (b.distance_km ?? 1e9) : 0) ||
            a.name.localeCompare(b.name),
        ),
    [data, bandFilter, words, sort, internsOf],
  );
  const visibleStudents = visible.reduce((sum, host) => sum + (host.interns_count ?? 0), 0);
  const counts = (data?.hosts ?? []).reduce(
    (sum, host) => {
      sum[bandOf(host.distance_km)] += 1;
      return sum;
    },
    { near: 0, mid: 0, far: 0, none: 0 } as Record<Band, number>,
  );
  const pickedName = students?.find((s) => String(s.id) === from)?.name;
  const homeLabel = student
    ? "Your saved location"
    : `${data?.student?.name ?? "The student"}'s saved location`;
  const filtered = !!words || !!bandFilter;

  const heights: Record<Snap, number> = {
    low: 148,
    half: Math.round(frame.height * 0.54),
    full: Math.max(148, frame.height - 56),
  };
  const sheet = drag ?? heights[snap];

  // A company chosen on the map: its row opens and scrolls into sight (only the list moves, never the page).
  const pick = useCallback((id: number | null) => {
    setSelected(id);
    if (id !== null) setSnap((now) => (now === "low" ? "half" : now));
  }, []);
  useEffect(() => {
    const box = list.current;
    const row =
      selected === null ? null : box?.querySelector<HTMLElement>(`[data-host="${selected}"]`);
    if (!box || !row) return;
    const seen = box.getBoundingClientRect();
    const rect = row.getBoundingClientRect();
    if (rect.top >= seen.top && (rect.bottom <= seen.bottom || rect.height > seen.height)) return;
    const by =
      rect.top < seen.top || rect.height > seen.height
        ? rect.top - seen.top - 4
        : rect.bottom - seen.bottom + 8;
    box.scrollBy({
      top: by,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }, [selected]);

  const toggle = (host: Host) => {
    if (selected === host.id) return setSelected(null);
    setSelected(host.id);
    if (snap === "full") setSnap("half");
    map.current?.focus(host);
  };
  const clear = () => {
    setSearch("");
    setBandFilter(null);
  };
  const change = (next: View) => {
    if (next === view) return;
    setChosenView(next);
    clear();
  };

  const start = useRef<{ y: number; height: number; moved: boolean } | null>(null);
  const grip = {
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
      event.currentTarget.setPointerCapture(event.pointerId);
      start.current = { y: event.clientY, height: sheet, moved: false };
    },
    onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
      if (!start.current) return;
      const by = start.current.y - event.clientY;
      if (Math.abs(by) > 5) start.current.moved = true;
      if (start.current.moved)
        setDrag(Math.min(heights.full, Math.max(heights.low, start.current.height + by)));
    },
    onPointerUp: () => {
      if (start.current?.moved && drag !== null) {
        const order: Snap[] = ["low", "half", "full"];
        setSnap(
          order.reduce((best, one) =>
            Math.abs(heights[one] - drag) < Math.abs(heights[best] - drag) ? one : best,
          ),
        );
      }
      setDrag(null);
    },
    onPointerCancel: () => {
      start.current = null;
      setDrag(null);
    },
    onClick: () => {
      if (!start.current?.moved)
        setSnap(snap === "full" ? "low" : snap === "half" ? "full" : "half");
      start.current = null;
    },
  };

  const views: [View, string][] = student
    ? [
        ["deployed", "My placement"],
        ["all", "Can apply to"],
      ]
    : [
        ["deployed", "Deployed"],
        ["all", "All companies"],
      ];

  return (
    <section
      ref={root}
      aria-label="Accessibility map"
      className={cx(
        "im-map relative isolate flex overflow-hidden border bg-card",
        embedded
          ? "h-[min(38rem,calc(100dvh-10rem))] rounded-2xl"
          : "-mx-4 -mb-6 h-[calc(100dvh-9rem)] min-h-[28rem] border-x-0 border-b-0 sm:-mx-6 md:mx-0 md:mb-0 md:h-[calc(100dvh-10rem)] md:rounded-2xl md:border lg:h-[calc(100dvh-11.5rem)]",
        // Room for the tabs and the longer heading above it.
        simple &&
          !embedded &&
          "h-[calc(100dvh-13rem)] md:h-[calc(100dvh-16rem)] lg:h-[calc(100dvh-16rem)]",
      )}
    >
      <aside
        aria-label="Companies"
        style={frame.phone ? { height: sheet } : undefined}
        className={cx(
          "absolute inset-x-0 bottom-0 z-10 flex h-[54%] flex-col rounded-t-3xl bg-card shadow-[0_-8px_30px_rgb(15_23_42/0.16)]",
          "md:static md:h-full md:w-80 md:shrink-0 md:rounded-none md:border-r md:shadow-none xl:w-[23rem]",
          drag === null &&
            "transition-[height] duration-300 ease-out motion-reduce:transition-none",
        )}
      >
        <button
          type="button"
          {...grip}
          aria-expanded={snap !== "low"}
          aria-label={snap === "full" ? "Show the map" : "Show more of the list"}
          className="flex h-6 w-full shrink-0 cursor-grab touch-none items-center justify-center rounded-t-3xl md:hidden"
        >
          <span className="h-1 w-10 rounded-full bg-muted-foreground/35" aria-hidden="true" />
        </button>

        <div className="shrink-0 space-y-3 px-4 pb-3 md:pt-4">
          <div
            role="group"
            aria-label="What the map shows"
            className="grid grid-cols-2 rounded-xl bg-muted p-1"
          >
            {views.map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={view === value}
                onClick={() => change(value)}
                className={cx(
                  "h-9 rounded-lg text-sm font-medium transition-colors",
                  view === value
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="relative">
            <Search
              size={16}
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
            />
            <input
              type="text"
              inputMode="search"
              enterKeyHint="search"
              value={search}
              onFocus={() => frame.phone && setSnap("full")}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={
                byStudents && user.role !== "dean" ? "Company, city or student" : "Company or city"
              }
              aria-label="Search the map"
              className="h-10 w-full rounded-xl border bg-background pr-10 pl-9 text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 md:text-sm"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearch("")}
                className="absolute top-0 right-0 grid size-10 place-items-center text-muted-foreground hover:text-foreground"
              >
                <X size={16} aria-hidden="true" />
              </button>
            )}
          </div>
          {pickStudent && (
            <Select
              value={from}
              onChange={(event) => {
                setFrom(event.target.value);
                setBandFilter(null);
              }}
              aria-label="Measure distance from a student's home"
              className="h-10 w-full rounded-xl border bg-background px-3 text-sm"
            >
              <option value="">
                {students ? "Measure from a student's home" : "Loading students…"}
              </option>
              {(students ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.number})
                </option>
              ))}
            </Select>
          )}
          {measured && !!data?.hosts.length && (
            <div role="group" aria-label="Distance from home" className="flex gap-1.5">
              {BANDS.filter(({ id }) => id !== "none" || counts.none > 0).map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={bandFilter === id}
                  disabled={!counts[id]}
                  onClick={() => setBandFilter(bandFilter === id ? null : id)}
                  className={cx(
                    "min-w-0 flex-1 rounded-xl border px-2 py-1.5 text-left transition-colors disabled:opacity-45",
                    bandFilter === id ? "border-foreground bg-muted" : "enabled:hover:bg-muted",
                  )}
                >
                  <span className="flex items-center gap-1.5 text-base leading-tight font-semibold tabular-nums">
                    <span className={cx("size-2 rounded-full", `im-bg-${id}`)} aria-hidden="true" />
                    {counts[id]}
                  </span>
                  <span className="block truncate text-[11px] text-muted-foreground">{label}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex h-9 shrink-0 items-center justify-between gap-3 border-t px-4 text-xs text-muted-foreground">
          <p role="status" className="truncate">
            {!data
              ? "Loading"
              : byStudents
                ? `${plural(visibleStudents, "student", "students")} at ${plural(visible.length, "company", "companies")}`
                : filtered
                  ? `${visible.length} of ${plural(data.hosts.length, "company", "companies")}`
                  : plural(data.hosts.length, "company", "companies")}
          </p>
          <span className="flex shrink-0 items-center gap-3">
            {filtered && (
              <button
                type="button"
                onClick={clear}
                className="font-medium text-brand hover:underline dark:text-foreground"
              >
                Clear
              </button>
            )}
            {measured && visible.length > 1 && (
              <button
                type="button"
                onClick={() => setSort(sort === "distance" ? "name" : "distance")}
                aria-label={
                  sort === "distance"
                    ? "Nearest first. Sort by name"
                    : "Name A to Z. Sort by distance"
                }
                className="flex items-center gap-1 font-medium text-foreground"
              >
                {sort === "distance" ? (
                  <Route size={13} aria-hidden="true" />
                ) : (
                  <ArrowDownAZ size={13} aria-hidden="true" />
                )}
                {sort === "distance" ? "Nearest" : "A to Z"}
              </button>
            )}
          </span>
        </div>

        <ul
          ref={list}
          aria-busy={loading}
          className={cx(
            "min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3 transition-opacity",
            loading && data && "opacity-50",
          )}
        >
          {!data && !error && <Skeleton />}
          {data && student && !measured && (
            <Message>
              Add your home location to see how far each company is.{" "}
              <a
                href="/student/profile"
                className="font-semibold text-brand underline dark:text-foreground"
              >
                Update My profile
              </a>
            </Message>
          )}
          {data && from && view === "all" && !loading && !measured && (
            <Message>
              {pickedName ?? "This student"} has no saved home location yet, so distances cannot be
              measured. The student can add it in My profile.
            </Message>
          )}
          {data && !data.hosts.length && deployed && (
            <Message
              action={
                <button
                  type="button"
                  onClick={() => change("all")}
                  className="mt-3 h-9 rounded-lg bg-brand-solid px-3.5 text-sm font-semibold text-brand-solid-foreground"
                >
                  {student ? "See companies I can apply to" : "See all companies"}
                </button>
              }
            >
              {student ? "You are not deployed yet." : "No student is deployed right now."}
            </Message>
          )}
          {data && !data.hosts.length && !deployed && (
            <Message>
              {from
                ? "This student has no company to apply to right now."
                : "There are no companies to show yet."}
            </Message>
          )}
          {data && !!data.hosts.length && !visible.length && (
            <Message>No company matches. Try another word, or clear the search.</Message>
          )}
          {data &&
            visible.map((host) => (
              <Row
                key={host.id}
                host={host}
                open={selected === host.id}
                byStudents={byStudents}
                student={student}
                interns={internsOf.get(host.id) ?? []}
                words={words}
                missing={
                  host.latitude === null
                    ? "The company's location is not saved yet."
                    : measured
                      ? ""
                      : student
                        ? "Your home location is not saved."
                        : from
                          ? "The student's home location is not saved."
                          : ""
                }
                onToggle={() => toggle(host)}
                onPoint={setHighlighted}
              />
            ))}
        </ul>
        {note && (
          <p className="shrink-0 border-t px-4 py-2.5 text-xs text-muted-foreground">{note}</p>
        )}
      </aside>

      <div className="relative min-w-0 flex-1 bg-muted">
        <MapCanvas
          handle={map}
          data={data}
          visible={visible}
          counts={byStudents}
          start={openOn}
          selected={selected}
          highlighted={highlighted}
          covered={frame.phone ? heights[snap === "full" ? "half" : snap] : 0}
          homeLabel={homeLabel}
          onSelect={pick}
          onTiles={setTiles}
          onError={setError}
        />
        <div className="absolute top-3 right-3 z-[5] flex flex-col gap-2 md:top-4 md:right-4">
          <div className="flex flex-col overflow-hidden rounded-xl border bg-card shadow-md">
            <Tool label="Zoom in" onClick={() => map.current?.zoom(1)}>
              <Plus size={18} aria-hidden="true" />
            </Tool>
            <span className="mx-2 h-px bg-border" aria-hidden="true" />
            <Tool label="Zoom out" onClick={() => map.current?.zoom(-1)}>
              <Minus size={18} aria-hidden="true" />
            </Tool>
          </div>
          <div className="flex flex-col overflow-hidden rounded-xl border bg-card shadow-md">
            <Tool
              label="Show everything"
              disabled={!visible.some((host) => host.latitude !== null) && !measured}
              onClick={() => map.current?.fit()}
            >
              <Maximize size={17} aria-hidden="true" />
            </Tool>
            {measured && (
              <>
                <span className="mx-2 h-px bg-border" aria-hidden="true" />
                <Tool
                  label={student ? "Go to my home" : "Go to the student's home"}
                  onClick={() => map.current?.home()}
                >
                  <House size={17} aria-hidden="true" />
                </Tool>
              </>
            )}
          </div>
        </div>
        {(error || !tiles) && (
          <div
            role={error ? "alert" : "status"}
            className="absolute top-3 left-3 z-[5] mr-16 flex max-w-sm items-center gap-3 rounded-xl border bg-card px-3.5 py-2.5 text-sm shadow-md md:top-4 md:left-4"
          >
            <span>
              {error || "The background map cannot load right now. Markers and details still work."}
            </span>
            {error && (
              <button
                type="button"
                className="shrink-0 font-semibold text-brand hover:underline dark:text-foreground"
                onClick={() => setRevision((value) => value + 1)}
              >
                Try again
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function Row({
  host,
  open,
  byStudents,
  student,
  interns,
  words,
  missing,
  onToggle,
  onPoint,
}: {
  host: Host;
  open: boolean;
  byStudents: boolean;
  student: boolean;
  interns: Intern[];
  words: string;
  /** Why there is no distance; empty when there is one, or when none is expected. */
  missing: string;
  onToggle: () => void;
  onPoint: (id: number | null) => void;
}) {
  const simple = useSimpleLook();
  // A search for a student shows that student under the company without opening it.
  const found = words ? interns.filter((i) => i.name.toLowerCase().includes(words)) : [];
  const people = found.length ? found : open ? interns : [];
  const openings = host.eligible_opportunities ?? [];
  return (
    <li
      data-host={host.id}
      onPointerEnter={() => onPoint(host.id)}
      onPointerLeave={() => onPoint(null)}
      className={cx("rounded-xl transition-colors", open ? "bg-muted" : "hover:bg-muted/60")}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex min-h-14 w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left"
      >
        <span
          aria-hidden="true"
          className={cx(
            "grid shrink-0 place-items-center rounded-full text-xs font-semibold text-white tabular-nums",
            byStudents ? "im-bg-near size-8" : `size-3 im-bg-${bandOf(host.distance_km)}`,
          )}
        >
          {byStudents ? (host.interns_count ?? 0) : null}
        </span>
        <span className="min-w-0 flex-1">
          <span className={cx("block text-sm font-medium text-foreground", !open && "truncate")}>
            {host.name}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {host.current_placement
              ? "Your placement"
              : host.latitude === null && !simple
                ? "Location not saved"
                : host.city || "City not recorded"}
          </span>
        </span>
        {simple && host.latitude === null && <Pill tone="danger">Missing</Pill>}
        {host.distance_km !== null && (
          <span className="shrink-0 text-sm font-semibold text-foreground tabular-nums">
            {host.distance_km.toFixed(1)}
            <span className="text-xs font-normal text-muted-foreground"> km</span>
          </span>
        )}
        <ChevronDown
          size={15}
          aria-hidden="true"
          className={cx(
            "shrink-0 text-muted-foreground transition-transform duration-200",
            open && "rotate-180",
          )}
        />
      </button>
      {people.length > 0 && (
        <ul className="px-2.5 pb-3 pl-[3.375rem] text-sm">
          {people.map((intern) => (
            <li key={intern.placement_id} className="flex justify-between gap-3 py-1">
              <span className="min-w-0 truncate text-foreground">{intern.name}</span>
              {intern.distance_km !== null && (
                <span className="shrink-0 text-xs leading-5 text-muted-foreground tabular-nums">
                  {intern.distance_km.toFixed(1)} km from home
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {open && !byStudents && (
        <div className="space-y-2.5 px-2.5 pb-3.5 pl-[2.125rem] text-sm text-muted-foreground">
          {host.distance_km !== null ? (
            <p>
              <span className="font-medium text-foreground">{host.distance_km.toFixed(2)} km</span>{" "}
              from home in a straight line
              {host.current_placement && host.city ? `, ${host.city}` : ""}
            </p>
          ) : (
            <p>{missing || "Choose a student above to measure the distance."}</p>
          )}
          {openings.map((opening) => (
            <div key={opening.id} className="rounded-lg bg-card px-3 py-2.5">
              <p className="font-medium text-foreground">{opening.title}</p>
              <p className="mt-0.5 text-xs">
                {plural(opening.available_slots, "slot", "slots")} open
              </p>
              <p className="text-xs">
                Agreement valid through {expiryText(opening.moa_expires_on)}
              </p>
            </div>
          ))}
          {student && !openings.length && <p>No opening you can apply to here right now.</p>}
          {student && (
            <a
              href="/student/opportunities"
              className="inline-block font-semibold text-brand hover:underline dark:text-foreground"
            >
              Browse opportunities
            </a>
          )}
        </div>
      )}
    </li>
  );
}

function Tool({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="grid size-10 place-items-center text-foreground transition-colors enabled:hover:bg-muted disabled:opacity-40"
    >
      {children}
    </button>
  );
}

function Message({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <li className="px-2.5 py-3 text-sm leading-relaxed text-muted-foreground">
      {children}
      {action && <div>{action}</div>}
    </li>
  );
}

function Skeleton() {
  return Array.from({ length: 6 }, (_, i) => (
    <li key={i} aria-hidden="true" className="flex items-center gap-3 px-2.5 py-3">
      <span className="size-8 rounded-full bg-muted" />
      <span className="flex-1 space-y-2">
        <span className="block h-3 w-3/4 rounded bg-muted" />
        <span className="block h-2.5 w-1/3 rounded bg-muted" />
      </span>
    </li>
  ));
}
