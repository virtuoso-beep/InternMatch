import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  ChevronLeft,
  Clock,
  FileCheck2,
  GraduationCap,
  Heart,
  MapPin,
  MapPinned,
  RefreshCw,
  Search,
  Users,
  type LucideIcon,
} from "lucide-react";
import { expiryText } from "@/lib/agreement";
import { api, mutate } from "@/lib/api";
import { scheduleText, type OpportunitySchedule } from "@/lib/opportunitySchedule";
import { campusName, openingText } from "@/lib/openingText";
import { usePhone } from "@/lib/smallScreen";
import { termName } from "@/lib/term";
import { ConfirmButton } from "./actions";
import { ErrorState, LoadingBlock } from "./ds";
import { Select } from "./Select";
import { Button, Card, PageHeader, cx } from "./ui";

type Enrollment = {
  id: number;
  status: string;
  program_term: {
    program: { code: string };
    academic_term: { name: string; academic_year?: string };
  };
};
type Opening = OpportunitySchedule & {
  id: number;
  title: string;
  description: string | null;
  tasks?: string | null;
  starts_on?: string | null;
  ends_on?: string | null;
  distance_km: number | null;
  host_name: string;
  city: string | null;
  eligibility: { capacity_remaining: number; moa_expires_on: string };
};
type Required = { id: number; host_name: string };
type Sort = "nearest" | "slots" | "name";

const LIMITS = ["5", "10", "20"];
const same = (a: string | null, b: string) =>
  (a ?? "").trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
const day = (value: string) =>
  new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
const slots = (n: number) => `${n} ${n === 1 ? "slot" : "slots"}`;
/** "320 m" or "3.3 km" */
const distance = (km: number) =>
  Math.round(km * 1000) < 1000
    ? `${Math.max(10, Math.round(km * 100) * 10)} m`
    : `${km.toFixed(1)} km`;
/** "Mon to Sat, 6 AM to 12 PM" */
const hours = (item: Opening) => scheduleText(item).replace(/:00(?= [AP]M)/g, "");

/** Student: the companies they can join. A list on the left, the chosen company beside it. */
export function StudentOpenings() {
  const [enrollments, setEnrollments] = useState<Enrollment[] | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setError("");
    api<{ data: Enrollment[] }>("/enrollments")
      .then(({ data }) => active && setEnrollments(data))
      .catch((cause: Error) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, [revision]);
  // The semester the student is in now; an earlier one can be picked when there are several.
  const enrollment =
    enrollments?.find((item) => item.id === chosen) ??
    enrollments?.find((item) => item.status === "enrolled") ??
    enrollments?.[0];
  return (
    <>
      <PageHeader
        title="Openings"
        subtitle={
          enrollment
            ? `Companies you can join as a ${enrollment.program_term.program.code} student this semester.`
            : "Companies you can join this semester."
        }
        action={
          enrollment &&
          enrollments!.length > 1 && (
            <Select
              aria-label="Enrollment"
              value={enrollment.id}
              onChange={(event) => setChosen(Number(event.target.value))}
              className="min-h-10 max-sm:w-full"
            >
              {enrollments!.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.program_term.program.code}, {termName(item.program_term.academic_term)}
                </option>
              ))}
            </Select>
          )
        }
      />
      {error && (
        <ErrorState
          title="Could not load your records"
          message={error}
          onRetry={() => setRevision((value) => value + 1)}
        />
      )}
      {!enrollments && !error && <LoadingBlock label="Loading openings" />}
      {enrollments?.length === 0 && (
        <Card>You are not enrolled in a program yet. Please ask your practicum coordinator.</Card>
      )}
      {enrollment && <Openings key={enrollment.id} enrollment={enrollment} />}
    </>
  );
}

function Openings({ enrollment }: { enrollment: Enrollment }) {
  const [items, setItems] = useState<Opening[] | null>(null);
  // In-campus training every student must attend: not a choice, so not in the list.
  const [required, setRequired] = useState<Required[]>([]);
  const [interested, setInterested] = useState<number[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>("nearest");
  // Preset from the student's profile, and changeable here.
  const [preferred, setPreferred] = useState<string[]>([]);
  const [maxKm, setMaxKm] = useState("");
  const [place, setPlace] = useState("all");
  const [selected, setSelected] = useState<number | null>(null);
  // On a phone the chosen company takes the place of the list.
  const [reading, setReading] = useState(false);
  const phone = usePhone();
  const panes = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const base = `/enrollments/${enrollment.id}`;

  useEffect(() => {
    let active = true;
    api<{ data: { preferred_distance_km?: number | null; preferred_cities?: string[] } }>(
      "/profile",
    )
      .then(({ data }) => {
        if (!active) return;
        const cities = data.preferred_cities ?? [];
        setPreferred(cities);
        setMaxKm(data.preferred_distance_km ? String(data.preferred_distance_km) : "");
        setPlace(cities.length ? "preferred" : "all");
      })
      .catch(() => {
        // Without the profile the filters start at "Any distance" and "All places".
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    Promise.all([
      api<{ data: Opening[]; required?: Required[] }>(`${base}/opportunities`),
      api<{ data: number[] }>(`${base}/interests`),
    ])
      .then(([openings, interests]) => {
        if (!active) return;
        setItems(openings.data);
        setRequired(openings.required ?? []);
        setInterested(interests.data);
      })
      .catch((cause: Error) => active && setError(cause.message))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [base, revision]);

  // The two panes reach the bottom of the screen; long text scrolls inside them.
  const [height, setHeight] = useState<number>();
  useLayoutEffect(() => {
    const box = panes.current;
    const screen = box?.closest<HTMLElement>("[data-screen]");
    const content = box?.closest<HTMLElement>("[data-screen-content]");
    if (!box || !screen || !content || phone) {
      setHeight(undefined);
      return;
    }
    const measure = () => {
      const above = box.getBoundingClientRect().top - content.getBoundingClientRect().top;
      const below = parseFloat(getComputedStyle(content).paddingBottom);
      setHeight(Math.max(360, Math.floor(screen.clientHeight - above - below)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(screen);
    observer.observe(content);
    return () => observer.disconnect();
  }, [phone, items === null]); // eslint-disable-line react-hooks/exhaustive-deps

  const cities = [
    ...new Set((items ?? []).map((item) => item.city).filter((city): city is string => !!city)),
  ].sort();
  // One preferred place that is in the list is simply that place.
  const only =
    preferred.length === 1 ? cities.find((city) => same(city, preferred[0]!)) : undefined;
  const where = place === "preferred" && only ? only : place;
  const inPlace = (item: Opening) =>
    where === "all" ||
    (where === "preferred"
      ? preferred.some((city) => same(item.city, city))
      : same(item.city, where));
  const query = search.trim().toLocaleLowerCase();
  const shown = (items ?? [])
    .filter(
      (item) =>
        inPlace(item) &&
        (!maxKm || (item.distance_km !== null && item.distance_km <= Number(maxKm))) &&
        [item.title, item.host_name, item.city, item.description].some((value) =>
          value?.toLocaleLowerCase().includes(query),
        ),
    )
    .sort(
      (a, b) =>
        (sort === "nearest"
          ? (a.distance_km ?? 1e9) - (b.distance_km ?? 1e9)
          : sort === "slots"
            ? b.eligibility.capacity_remaining - a.eligibility.capacity_remaining
            : 0) ||
        a.host_name.localeCompare(b.host_name) ||
        a.title.localeCompare(b.title),
    );
  const unmeasured = maxKm
    ? (items ?? []).filter((item) => item.distance_km === null && inPlace(item)).length
    : 0;
  const current = shown.find((item) => item.id === selected) ?? shown[0];
  const words = current && openingText(current);
  const showDetail = phone && reading && !!current;

  const open = (id: number) => {
    setSelected(id);
    if (!phone) return;
    setReading(true);
    requestAnimationFrame(() => {
      panes.current?.scrollIntoView({ block: "start" });
      back.current?.focus({ preventScroll: true });
    });
  };
  const close = () => {
    setReading(false);
    requestAnimationFrame(() =>
      panes.current?.querySelector<HTMLElement>(`[data-opening="${current?.id}"]`)?.focus(),
    );
  };
  const interest = async (id: number, next: boolean) => {
    await mutate(`${base}/opportunities/${id}/interest`, { interested: next });
    setInterested((list) => (next ? [...new Set([...list, id])] : list.filter((x) => x !== id)));
  };

  if (!items)
    return error ? (
      <ErrorState
        title="Could not load the openings"
        message={error}
        onRetry={() => setRevision((value) => value + 1)}
      />
    ) : (
      <LoadingBlock label="Loading openings" />
    );
  return (
    <div className="-mt-2 space-y-3.5">
      {required.length > 0 && (
        <p className="flex items-center gap-3 rounded-xl bg-info-soft px-4 py-3 text-[0.9375rem]">
          <GraduationCap size={19} aria-hidden="true" className="shrink-0" />
          <span>
            <strong className="font-semibold">
              {[...new Set(required.map((item) => campusName(item.host_name)))].join(" and ")}
            </strong>{" "}
            is required for everyone in {enrollment.program_term.program.code}, so you do not need
            to choose it.
          </span>
        </p>
      )}
      <div className="grid gap-3 max-md:grid-cols-2 md:grid-cols-[minmax(0,1fr)_repeat(3,minmax(0,11.5rem))]">
        <div className="relative max-md:col-span-2">
          <Search
            size={18}
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-muted-foreground"
          />
          <input
            type="search"
            aria-label="Search openings"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search a company or type of work"
            className="h-12 w-full rounded-xl border border-input bg-card pr-3 pl-11 text-[0.9375rem] outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
          />
        </div>
        <Select
          aria-label="Distance"
          value={maxKm}
          onChange={(event) => setMaxKm(event.target.value)}
          className="h-12 w-full rounded-xl pl-4 text-[0.9375rem]"
        >
          <option value="">Any distance</option>
          {[...new Set([...LIMITS, ...(maxKm ? [maxKm] : [])])]
            .sort((a, b) => Number(a) - Number(b))
            .map((km) => (
              <option key={km} value={km}>
                Within {km} km
              </option>
            ))}
        </Select>
        <Select
          aria-label="Place"
          value={where}
          onChange={(event) => setPlace(event.target.value)}
          className="h-12 w-full rounded-xl pl-4 text-[0.9375rem]"
        >
          <option value="all">All places</option>
          {preferred.length > 0 && !only && (
            <option value="preferred">My places ({preferred.join(", ")})</option>
          )}
          {cities.map((city) => (
            <option key={city} value={city}>
              {city}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Sort by"
          value={sort}
          onChange={(event) => setSort(event.target.value as Sort)}
          className="h-12 w-full rounded-xl pl-4 text-[0.9375rem] max-md:col-span-2"
        >
          <option value="nearest">Nearest first</option>
          <option value="slots">Most slots first</option>
          <option value="name">A to Z</option>
        </Select>
      </div>
      {error && (
        <p role="alert" className="rounded-xl bg-brand-soft px-4 py-3 text-sm">
          The list could not be refreshed. {error}
        </p>
      )}
      <div
        ref={panes}
        style={height ? { height } : undefined}
        className="grid scroll-mt-4 gap-4 md:grid-cols-[minmax(16rem,2fr)_minmax(0,3.8fr)]"
      >
        {!showDetail && (
          <section
            aria-label="List of openings"
            className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card"
          >
            <div className="flex shrink-0 items-center justify-between gap-3 pt-3 pr-3 pb-1.5 pl-5">
              <h2 role="status" className="text-[0.9375rem] font-semibold">
                {shown.length} {shown.length === 1 ? "opening" : "openings"}
              </h2>
              <button
                type="button"
                aria-label="Refresh the list"
                title="Refresh the list"
                disabled={loading}
                onClick={() => setRevision((value) => value + 1)}
                className="grid size-9 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-60 max-md:size-11"
              >
                <RefreshCw
                  size={16}
                  aria-hidden="true"
                  className={cx(loading && "animate-spin motion-reduce:animate-none")}
                />
              </button>
            </div>
            <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
              {shown.map((item) => {
                const on = !phone && item.id === current?.id;
                return (
                  <li
                    key={item.id}
                    className="border-b border-border py-1 last:border-b-0 first:pt-0"
                  >
                    <button
                      type="button"
                      data-opening={item.id}
                      aria-current={on ? "true" : undefined}
                      onClick={() => open(item.id)}
                      className={cx(
                        "block w-full rounded-xl px-3.5 py-3 text-left -outline-offset-2 focus-visible:outline-2 focus-visible:outline-brand",
                        on ? "bg-brand-soft" : "hover:bg-muted",
                      )}
                    >
                      <span
                        className={cx("block text-[0.9375rem] font-semibold", on && "text-brand")}
                      >
                        {item.host_name}
                      </span>
                      <span className="block text-[0.9375rem] text-muted-foreground">
                        {openingText(item).type}
                      </span>
                      <span className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5">
                          <MapPin size={15} aria-hidden="true" />
                          {item.distance_km === null
                            ? (item.city ?? "Distance not known")
                            : `${distance(item.distance_km)} away`}
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <Users size={15} aria-hidden="true" />
                          {slots(item.eligibility.capacity_remaining)}
                        </span>
                        {interested.includes(item.id) && (
                          <span className="inline-flex items-center gap-1.5 font-medium text-brand">
                            <Heart size={14} aria-hidden="true" className="fill-current" />
                            Interested
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
              {shown.length === 0 && (
                <li className="px-3.5 py-3 text-[0.9375rem]">
                  <p className="font-medium">
                    {items.length ? "No opening matches" : "No openings right now"}
                  </p>
                  <p className="mt-1 text-muted-foreground">
                    {items.length
                      ? "Try another distance, place or word."
                      : "Openings appear when a company has free slots and a valid agreement. Check again later or ask your coordinator."}
                  </p>
                  {items.length > 0 && (
                    <Button
                      className="mt-3"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setSearch("");
                        setMaxKm("");
                        setPlace("all");
                      }}
                    >
                      Show all {items.length} openings
                    </Button>
                  )}
                </li>
              )}
              {unmeasured > 0 && (
                <li className="px-3.5 py-3 text-sm text-muted-foreground">
                  {unmeasured} not shown because the distance is not known. Choose “Any distance”,
                  or{" "}
                  <Link
                    to="/student/$section"
                    params={{ section: "profile" }}
                    className="font-semibold text-brand hover:underline"
                  >
                    save your home location
                  </Link>
                  .
                </li>
              )}
            </ul>
            <p className="shrink-0 border-t border-border px-5 py-3 text-sm text-muted-foreground">
              Company not here?{" "}
              <Link
                to="/student/$section"
                params={{ section: "internship" }}
                className="font-semibold text-brand hover:underline"
              >
                Propose a place
              </Link>
            </p>
          </section>
        )}
        {current && (!phone || showDetail) && (
          <section
            aria-label="Chosen opening"
            className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card"
          >
            {/* Each company opens at its top. */}
            <div
              key={current.id}
              className="min-h-0 flex-1 overflow-y-auto px-7 pt-6 pb-4 max-md:px-5 max-md:pt-3"
            >
              {phone && (
                <button
                  ref={back}
                  type="button"
                  onClick={close}
                  className="mb-2 -ml-1 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-muted-foreground"
                >
                  <ChevronLeft size={17} aria-hidden="true" />
                  All openings
                </button>
              )}
              <p className="w-fit rounded-full bg-info-soft px-3 py-1 text-sm font-medium">
                {words?.type}
              </p>
              <h2 className="mt-3 text-2xl leading-tight font-semibold">{current.host_name}</h2>
              {current.city && (
                <p className="mt-1.5 text-[0.9375rem] text-muted-foreground">{current.city}</p>
              )}
              <dl className="mt-5 grid gap-x-6 gap-y-4 sm:grid-cols-2">
                <Fact icon={MapPin} label="Distance from you">
                  {current.distance_km === null
                    ? "Not known"
                    : `${distance(current.distance_km)} in a straight line`}
                </Fact>
                <Fact icon={Users} label="Free slots">
                  {slots(current.eligibility.capacity_remaining)}
                </Fact>
                <Fact icon={Clock} label="Schedule">
                  {hours(current)}
                </Fact>
                <Fact icon={FileCheck2} label="Agreement valid until">
                  {expiryText(current.eligibility.moa_expires_on, "Not recorded", day)}
                </Fact>
              </dl>
              {(current.starts_on || current.ends_on) && (
                <Words title="Dates">
                  {[
                    current.starts_on && `From ${day(current.starts_on)}`,
                    current.ends_on &&
                      `${current.starts_on ? "until" : "Until"} ${day(current.ends_on)}`,
                  ]
                    .filter(Boolean)
                    .join(" ")}
                </Words>
              )}
              {words?.about && <Words title="About">{words.about}</Words>}
              {words?.tasks && <Words title="What you will do">{words.tasks}</Words>}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-3 px-7 pt-2 pb-6 max-md:px-5 max-md:pb-5">
              {interested.includes(current.id) ? (
                <>
                  <span className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-success-soft px-4 text-[0.9375rem] font-semibold text-success">
                    <Heart size={17} aria-hidden="true" className="fill-current" />
                    Interest sent
                  </span>
                  <ConfirmButton
                    key={`withdraw-${current.id}`}
                    variant="ghost"
                    className="min-h-11"
                    title={`Withdraw your interest in ${current.host_name}?`}
                    description="Your coordinator will no longer see it. You can send it again while the opening is available."
                    confirmLabel="Withdraw"
                    tone="danger"
                    success="Interest withdrawn"
                    onConfirm={() => interest(current.id, false)}
                  >
                    Withdraw
                  </ConfirmButton>
                </>
              ) : (
                <ConfirmButton
                  key={`send-${current.id}`}
                  variant="primary"
                  className="min-h-11 px-5"
                  disabled={enrollment.status !== "enrolled"}
                  title={`Tell your coordinator you are interested in ${current.host_name}?`}
                  description="Your coordinator sees it when choosing your company. It does not reserve a slot."
                  confirmLabel="Yes, I am interested"
                  success="Interest sent to your coordinator"
                  onConfirm={() => interest(current.id, true)}
                >
                  <Heart size={17} aria-hidden="true" />I am interested
                </ConfirmButton>
              )}
              <Link
                to="/student/$section"
                params={{ section: "map" }}
                hash={`opening-${current.id}`}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-card px-5 text-sm font-semibold hover:bg-muted"
              >
                <MapPinned size={17} aria-hidden="true" />
                Show on map
              </Link>
              {enrollment.status !== "enrolled" && (
                <p className="w-full text-sm text-muted-foreground">
                  Only for students who are enrolled now.
                </p>
              )}
            </div>
          </section>
        )}
        {!current && !phone && (
          <section className="grid place-items-center rounded-2xl border border-border bg-card p-6 text-[0.9375rem] text-muted-foreground">
            Choose an opening to see its details.
          </section>
        )}
      </div>
    </div>
  );
}

function Fact({
  icon: Icon,
  label,
  children,
}: {
  icon: LucideIcon;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-3.5">
      <span
        aria-hidden="true"
        className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand"
      >
        <Icon size={19} />
      </span>
      <div className="min-w-0">
        <dt className="text-sm text-muted-foreground">{label}</dt>
        <dd className="text-[0.9375rem] font-semibold">{children}</dd>
      </div>
    </div>
  );
}

function Words({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-5">
      <h3 className="text-[0.9375rem] font-semibold">{title}</h3>
      <p className="mt-1 max-w-prose text-[0.9375rem] whitespace-pre-wrap text-muted-foreground">
        {children}
      </p>
    </div>
  );
}
