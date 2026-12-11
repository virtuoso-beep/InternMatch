import { Select } from "./Select";
import { useEffect, useRef, useState } from "react";
import type { Map as LeafletMap, Marker } from "leaflet";
import "leaflet/dist/leaflet.css";
import { api } from "@/lib/api";
import { Button, Card, CardTitle, cx, Pill } from "./ui";
import { useSessionUser } from "./SessionGuard";

type Point = { name: string; latitude: number; longitude: number };
type Host = {
  id: number;
  name: string;
  city: string;
  latitude: number | null;
  longitude: number | null;
  distance_km: number | null;
  current_placement?: boolean;
  /** Deployed view: how many deployed interns this company has. */
  interns_count?: number;
  eligible_opportunities?: {
    id: number;
    title: string;
    available_slots: number;
    moa_expires_on: string;
  }[];
};
/** A deployed intern: home location (coordinators and admins only) and the company they are assigned to. */
type Intern = {
  placement_id: number;
  name: string;
  host_id: number;
  latitude: number | null;
  longitude: number | null;
  distance_km: number | null;
};
type View = "deployed" | "all";
type Data = { student: Point | null; hosts: Host[]; interns?: Intern[]; view?: View };
type Pickable = { id: number; name: string; number: string };
const BANDS = ["Under 5 km", "5–10 km", "Over 10 km"] as const;
function band(distance: number | null) {
  return distance === null
    ? "No distance"
    : distance < 5
      ? "Under 5 km"
      : distance <= 10
        ? "5–10 km"
        : "Over 10 km";
}
function color(distance: number | null) {
  return distance === null
    ? "#64748b"
    : distance < 5
      ? "#008260"
      : distance <= 10
        ? "#b7790b"
        : "#701724";
}

export function AccessibilityMap({ note }: { note?: string }) {
  const user = useSessionUser();
  const [data, setData] = useState<Data | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [tileError, setTileError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All distances");
  const [sort, setSort] = useState("Nearest");
  // Staff: distances are measured from one student's saved home location, picked here.
  const staff = user.role === "coordinator" || user.role === "admin";
  const [students, setStudents] = useState<Pickable[] | null>(null);
  const [from, setFrom] = useState("");
  const [ready, setReady] = useState(false);
  // Deployed students and their companies by default; "all" lists every establishment.
  const [chosenView, setChosenView] = useState<View | null>(null);
  const view: View = chosenView ?? data?.view ?? "deployed";
  const deployedView = view === "deployed";
  const interns = data?.interns ?? [];
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const markers = useRef<Map<number, Marker>>(new Map());
  const visible = (data?.hosts ?? [])
    .filter(
      (host) =>
        (host.name + " " + host.city).toLowerCase().includes(search.trim().toLowerCase()) &&
        (filter === "All distances" || band(host.distance_km) === filter),
    )
    .sort(
      (a, b) =>
        (sort === "Nearest" ? (a.distance_km ?? Infinity) - (b.distance_km ?? Infinity) : 0) ||
        a.name.localeCompare(b.name),
    );
  const active = visible.find((host) => host.id === selected) ?? visible[0];
  useEffect(() => {
    if (!staff) return;
    let mounted = true;
    api<{
      data: {
        id: number;
        student: { student_number: string; user: { name: string } };
      }[];
    }>("/enrollments")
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
  }, [staff]);
  useEffect(() => {
    let mounted = true;
    setError("");
    const query = new URLSearchParams();
    if (chosenView) query.set("view", chosenView);
    if (from && chosenView === "all") query.set("enrollment_id", from);
    api<Data>(`/map${query.size ? `?${query}` : ""}`)
      .then((value) => {
        if (mounted) {
          setData(value);
          setSelected(value.hosts[0]?.id ?? null);
        }
      })
      .catch((cause: Error) => {
        if (mounted) setError(cause.message);
      });
    return () => {
      mounted = false;
    };
  }, [revision, from, chosenView]);
  useEffect(() => {
    if (!data || !container.current) return;
    let mounted = true;
    const hostMarkers = markers.current;
    setReady(false);
    setTileError(false);
    void import("leaflet")
      .then((L) => {
        if (!mounted || !container.current) return;
        const instance = L.map(container.current).setView([7.45, 125.8], 9);
        map.current = instance;
        L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
          attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        })
          .on("tileerror", () => {
            if (mounted) setTileError(true);
          })
          .addTo(instance);
        const points: [number, number][] = [];
        // Deployed view for staff: companies in one color (there is no single home to measure from).
        const companyColor = data.view === "deployed" && !data.student;
        function add(point: Point, host?: Host) {
          const coords: [number, number] = [point.latitude, point.longitude];
          points.push(coords);
          const label = document.createElement("span");
          label.textContent = host
            ? host.name
            : user.role === "student"
              ? "Your saved location"
              : `${point.name}'s saved location`;
          const marker = L.marker(coords, {
            title: label.textContent,
            icon: L.divIcon({
              className: "",
              html:
                '<span style="display:block;width:20px;height:20px;border:3px solid white;border-radius:50%;background:' +
                (host ? (companyColor ? "#701724" : color(host.distance_km)) : "#172554") +
                ';box-shadow:0 1px 4px #555"></span>',
              iconSize: [20, 20],
              iconAnchor: [10, 10],
            }),
          })
            .addTo(instance)
            .bindPopup(label);
          if (host) {
            markers.current.set(host.id, marker);
            marker.on("click", () => setSelected(host.id));
          }
        }
        if (data.student) add(data.student);
        // Deployed view: each intern's saved home, joined to their company by a dashed line.
        const byId = new Map(data.hosts.map((host) => [host.id, host]));
        (data.interns ?? []).forEach((intern) => {
          if (intern.latitude === null || intern.longitude === null) return;
          const home: [number, number] = [intern.latitude, intern.longitude];
          points.push(home);
          L.circleMarker(home, {
            radius: 6,
            color: "#ffffff",
            weight: 2,
            fillColor: "#172554",
            fillOpacity: 1,
          })
            .addTo(instance)
            .bindPopup(`${intern.name}: saved home location`);
          const host = byId.get(intern.host_id);
          if (host && host.latitude !== null && host.longitude !== null)
            L.polyline([home, [host.latitude, host.longitude]], {
              color: "#172554",
              weight: 1.5,
              opacity: 0.55,
              dashArray: "4 6",
            }).addTo(instance);
        });
        data.hosts.forEach((host) => {
          if (host.latitude !== null && host.longitude !== null)
            add({ ...host, latitude: host.latitude, longitude: host.longitude }, host);
        });
        if (points.length)
          instance.fitBounds(L.latLngBounds(points), { padding: [35, 35], maxZoom: 14 });
        setReady(true);
      })
      .catch((cause: Error) => {
        if (mounted) setError(cause.message);
      });
    return () => {
      mounted = false;
      map.current?.remove();
      map.current = null;
      hostMarkers.clear();
    };
  }, [data, user.role]);
  const visibleIds = visible.map((host) => host.id).join(",");
  useEffect(() => {
    if (!map.current || !ready) return;
    const ids = new Set(visibleIds.split(",").map(Number));
    markers.current.forEach((marker, id) => {
      if (ids.has(id)) marker.addTo(map.current!);
      else marker.remove();
    });
  }, [visibleIds, ready]);
  function choose(host: Host) {
    setSelected(host.id);
    if (host.latitude !== null && host.longitude !== null) {
      map.current?.setView([host.latitude, host.longitude], 14);
      markers.current.get(host.id)?.openPopup();
    }
  }
  function fit() {
    const points: [number, number][] = visible
      .filter((host) => host.latitude !== null && host.longitude !== null)
      .map((host) => [host.latitude!, host.longitude!]);
    if (data?.student) points.push([data.student.latitude, data.student.longitude]);
    if (points.length) map.current?.fitBounds(points, { padding: [35, 35], maxZoom: 14 });
  }
  const measured = !!data?.student;
  const counts = Object.fromEntries(
    [...BANDS, "No distance"].map((name) => [
      name,
      (data?.hosts ?? []).filter((host) => band(host.distance_km) === name).length,
    ]),
  );
  const pickedName = students?.find((s) => String(s.id) === from)?.name;
  return (
    <div className="space-y-5">
      {error && (
        <p role="alert" className="rounded-lg bg-brand-soft p-4 text-sm">
          {error}
          <button className="ml-3 underline" onClick={() => setRevision((value) => value + 1)}>
            Retry
          </button>
        </p>
      )}
      {!data && !error && <p role="status">Loading saved locations…</p>}
      {data && !data.student && user.role === "student" && (
        <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">
          Save your location to calculate student-to-host distances.{" "}
          <a href="/student/profile" className="font-semibold text-brand underline">
            Update My profile
          </a>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <div
          role="group"
          aria-label="What the map shows"
          className="inline-flex flex-wrap gap-1 rounded-xl border bg-card p-1"
        >
          {(
            [
              ["deployed", user.role === "student" ? "My placement" : "Deployed students"],
              ["all", user.role === "student" ? "Companies I can apply to" : "All establishments"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={view === value}
              onClick={() => {
                setChosenView(value);
                setFilter("All distances");
                setSearch("");
              }}
              className={cx(
                "rounded-lg px-4 py-2 text-sm font-medium transition-colors",
                view === value ? "bg-brand text-brand-foreground shadow-xs" : "hover:bg-muted",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search company or city"
            aria-label="Search establishments"
            className="w-56 rounded-lg border bg-card px-3 py-2 text-sm"
          />
          {!(deployedView && user.role !== "student") && (
            <Select
              value={sort}
              onChange={(event) => setSort(event.target.value)}
              aria-label="Sort establishments"
              className="rounded-lg border bg-card px-3 py-2 text-sm"
            >
              <option value="Nearest">Nearest first</option>
              <option value="Name">Name (A to Z)</option>
            </Select>
          )}
        </div>
      </div>
      {deployedView &&
        data &&
        user.role !== "student" &&
        (interns.length === 0 ? (
          <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">
            No student is deployed right now. Choose All establishments to see every company.
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="rounded-full border bg-card px-3 py-1 font-medium">
              {interns.length} {interns.length === 1 ? "student" : "students"} deployed
            </span>
            <span className="rounded-full border bg-card px-3 py-1 font-medium">
              {data.hosts.length} {data.hosts.length === 1 ? "company" : "companies"}
            </span>
            {user.role !== "dean" && (
              <span className="flex items-center gap-1.5 px-1 text-muted-foreground">
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ background: "#172554" }}
                  aria-hidden="true"
                />
                Student home
              </span>
            )}
          </div>
        ))}
      {deployedView && data && user.role === "student" && data.hosts.length === 0 && (
        <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">
          You are not deployed yet. Choose "Companies I can apply to" to see where you can go.
        </p>
      )}
      {staff && !deployedView && (
        <Card className="flex flex-wrap items-end gap-4 p-5">
          <label className="min-w-0 flex-1 basis-72 text-sm font-medium">
            Measure distance from
            <Select
              value={from}
              onChange={(event) => setFrom(event.target.value)}
              className="mt-2 block w-full rounded-lg border bg-card px-3 py-2.5"
            >
              <option value="">Pick a student…</option>
              {(students ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.number})
                </option>
              ))}
            </Select>
          </label>
          <p className="min-w-0 flex-1 basis-72 text-sm text-muted-foreground">
            {!from
              ? "Pick a student to see how far each company is from their home. Distances are straight-line kilometers."
              : measured
                ? `Showing companies this student can apply to, measured from ${pickedName ?? "the student"}'s saved home location.`
                : `${pickedName ?? "This student"} has no saved home location yet, so distances cannot be measured. The student can add it in My profile.`}
          </p>
        </Card>
      )}
      {data && user.role === "dean" && !deployedView && (
        <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">
          Company locations of your programs. Distances need a student's home location, which
          coordinators can measure from on their map.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {!(deployedView && user.role !== "student") &&
          ["All distances", ...BANDS, ...(measured ? [] : ["No distance"])].map((name) => {
            const n = name === "All distances" ? (data?.hosts.length ?? 0) : (counts[name] ?? 0);
            const on = filter === name;
            return (
              <button
                key={name}
                type="button"
                aria-pressed={on}
                onClick={() => setFilter(name)}
                disabled={!measured && name !== "All distances" && name !== "No distance"}
                className={cx(
                  "flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                  on
                    ? "border-brand bg-brand text-brand-foreground shadow-xs"
                    : "bg-card hover:bg-muted",
                )}
              >
                {name !== "All distances" && (
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{
                      background: color(
                        name === "Under 5 km"
                          ? 2
                          : name === "5–10 km"
                            ? 7
                            : name === "Over 10 km"
                              ? 12
                              : null,
                      ),
                    }}
                  />
                )}
                {name}
                <span className={cx("text-xs", on ? "opacity-80" : "text-muted-foreground")}>
                  {n}
                </span>
              </button>
            );
          })}
      </div>
      <div className="grid items-start gap-6 xl:grid-cols-[1.6fr_1fr]">
        <Card className="overflow-hidden p-0">
          <div className="space-y-3 px-6 py-5">
            <h2 className="text-lg font-semibold">
              Geographic distribution of host establishments
            </h2>
            <p className="text-sm text-muted-foreground">
              {note ??
                (deployedView && user.role !== "student"
                  ? "Red markers are the companies where students are deployed now, at their registered location."
                  : measured
                    ? "Marker colors show the straight-line distance from the student's home. The blue marker is the home."
                    : "Each marker is a company. Colors appear once a student's home location is known.")}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={
                  !ready || (!data?.student && !visible.some((host) => host.latitude !== null))
                }
                onClick={fit}
              >
                Show all visible locations
              </Button>
              {user.role === "student" && (
                <Button
                  variant="outline"
                  disabled={!ready || !data?.student}
                  onClick={() => {
                    if (data?.student)
                      map.current?.setView([data.student.latitude, data.student.longitude], 14);
                  }}
                >
                  My saved location
                </Button>
              )}
            </div>
            {tileError && (
              <p role="status" className="text-xs text-muted-foreground">
                Base-map tiles are unavailable. Saved markers and host details still work.
              </p>
            )}
          </div>
          <div
            ref={container}
            aria-label="InternMatch location map"
            className="relative z-0 h-[400px] bg-muted sm:h-[520px]"
          />
          <div className="flex flex-wrap gap-x-5 gap-y-2 border-t p-4 text-xs text-muted-foreground">
            {deployedView && user.role !== "student" && (
              <span className="flex items-center gap-2">
                <span className="h-3 w-3 rounded-full" style={{ background: "#701724" }} />
                Company with deployed students
              </span>
            )}
            {!(deployedView && user.role !== "student") &&
              ["Under 5 km", "5–10 km", "Over 10 km", "No distance yet"].map((label, index) => (
                <span key={label} className="flex items-center gap-2">
                  <span
                    className="h-3 w-3 rounded-full"
                    style={{ background: color([2, 7, 12, null][index] ?? null) }}
                  />
                  {label}
                </span>
              ))}
            <span className="flex items-center gap-2">
              <span className="h-3 w-3 rounded-full bg-blue-950" />
              Saved student location
            </span>
          </div>
        </Card>
        <div className="space-y-5">
          <Card className="p-6">
            <CardTitle>{active?.name ?? "Host details"}</CardTitle>
            {active ? (
              <div className="space-y-4 text-sm">
                {active.current_placement && <Pill tone="info">Your placement host</Pill>}
                {deployedView && user.role !== "student" && (
                  <div>
                    <p className="mb-1 text-muted-foreground">
                      Deployed here: {active.interns_count ?? 0}
                    </p>
                    <ul className="space-y-1">
                      {interns
                        .filter((intern) => intern.host_id === active.id)
                        .map((intern) => (
                          <li key={intern.placement_id} className="flex justify-between gap-3">
                            <span>{intern.name}</span>
                            {intern.distance_km !== null && (
                              <span className="text-muted-foreground">
                                {intern.distance_km.toFixed(1)} km from home
                              </span>
                            )}
                          </li>
                        ))}
                    </ul>
                  </div>
                )}
                <Line label="Location" value={active.city || "Not recorded"} />
                {!(deployedView && user.role !== "student") && (
                  <Line
                    label="Distance from the student's home"
                    value={
                      active.distance_km !== null
                        ? active.distance_km.toFixed(2) + " km straight-line"
                        : active.latitude === null
                          ? "Company location not saved yet"
                          : staff && !from
                            ? "Pick a student above"
                            : "Student home location not saved"
                    }
                  />
                )}
                {active.distance_km !== null && (
                  <Line label="Distance band" value={band(active.distance_km)} />
                )}
                {(active.eligible_opportunities ?? []).map((opportunity) => (
                  <section key={opportunity.id} className="rounded-lg border p-3">
                    <h3 className="font-semibold">{opportunity.title}</h3>
                    <p className="mt-2 text-muted-foreground">
                      {opportunity.available_slots} program slots available
                    </p>
                    <p className="mt-1 text-muted-foreground">
                      Memorandum of Agreement valid through {opportunity.moa_expires_on}
                    </p>
                  </section>
                ))}
                {user.role === "student" && !active.eligible_opportunities?.length && (
                  <p className="text-muted-foreground">
                    No currently eligible opportunities at this host. A current placement host
                    remains visible for reference.
                  </p>
                )}
                {user.role === "student" && (
                  <a
                    href="/student/opportunities"
                    className="inline-block font-semibold text-brand underline"
                  >
                    Browse opportunities
                  </a>
                )}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {data?.hosts.length
                  ? "No establishments match your filters."
                  : "No host records are available within your access scope."}
              </p>
            )}
          </Card>
          <Card>
            <CardTitle>
              {deployedView && user.role !== "student" ? "Deployed students" : "All establishments"}
            </CardTitle>
            <p role="status" className="mb-3 text-xs text-muted-foreground">
              {deployedView && user.role !== "student"
                ? `${interns.length} students at ${data?.hosts.length ?? 0} companies`
                : `${visible.length} of ${data?.hosts.length ?? 0} hosts shown`}
            </p>
            {deployedView && user.role !== "student" ? (
              <div className="max-h-80 space-y-1 overflow-y-auto">
                {interns
                  .filter((intern) => {
                    const host = data?.hosts.find((h) => h.id === intern.host_id);
                    return `${intern.name} ${host?.name ?? ""} ${host?.city ?? ""}`
                      .toLowerCase()
                      .includes(search.trim().toLowerCase());
                  })
                  .map((intern) => {
                    const host = data?.hosts.find((h) => h.id === intern.host_id);
                    return (
                      <button
                        key={intern.placement_id}
                        type="button"
                        aria-pressed={active?.id === intern.host_id}
                        onClick={() => host && choose(host)}
                        className={cx(
                          "flex w-full items-center justify-between gap-3 rounded-lg px-3 py-3 text-left text-sm",
                          active?.id === intern.host_id
                            ? "bg-brand-soft font-semibold text-brand"
                            : "hover:bg-muted",
                        )}
                      >
                        <span className="min-w-0">
                          <span className="block truncate">{intern.name}</span>
                          <span className="block truncate text-xs font-normal text-muted-foreground">
                            {host?.name ?? "Company"}
                            {host && host.latitude === null ? " (location not saved)" : ""}
                          </span>
                        </span>
                        {intern.distance_km !== null && (
                          <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-foreground">
                            {intern.distance_km.toFixed(1)} km
                          </span>
                        )}
                      </button>
                    );
                  })}
              </div>
            ) : (
              <div className="max-h-80 space-y-1 overflow-y-auto">
                {visible.map((host) => (
                  <button
                    key={host.id}
                    type="button"
                    aria-pressed={active?.id === host.id}
                    onClick={() => choose(host)}
                    className={cx(
                      "flex w-full items-center justify-between gap-3 rounded-lg px-3 py-3 text-left text-sm",
                      active?.id === host.id
                        ? "bg-brand-soft font-semibold text-brand"
                        : "hover:bg-muted",
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ background: color(host.distance_km) }}
                      />
                      <span className="min-w-0">
                        <span className="block truncate">{host.name}</span>
                        <span className="block text-xs font-normal text-muted-foreground">
                          {host.latitude === null
                            ? "Location not saved"
                            : host.city || "City not recorded"}
                        </span>
                      </span>
                    </span>
                    {host.distance_km !== null && (
                      <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-foreground">
                        {host.distance_km.toFixed(1)} km
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
            {(search || filter !== "All distances") && (
              <Button
                className="mt-4"
                variant="outline"
                onClick={() => {
                  setSearch("");
                  setFilter("All distances");
                }}
              >
                Clear filters
              </Button>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 border-b pb-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium">{value}</span>
    </div>
  );
}
