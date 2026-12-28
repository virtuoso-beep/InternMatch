import { expiryText } from "@/lib/agreement";
import { scheduleText, type OpportunitySchedule } from "@/lib/opportunitySchedule";
import { Select } from "./Select";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useSessionUser } from "./SessionGuard";
import { Button, Card, CardTitle, Field, PageHeader, Pill, ViewModal } from "./ui";
import { StoredRecommendations } from "./StoredRecommendations";

type Enrollment = {
  id: number;
  year_level: number | null;
  status: string;
  program_term: {
    program: { code: string; name: string; required_ojt_hours: number | null };
    academic_term: { name: string };
  };
  current_placement: null | {
    status: string;
    host_establishment: { name: string };
    opportunity: { title: string };
  };
};
type Opportunity = OpportunitySchedule & {
  starts_on?: string | null;
  ends_on?: string | null;
  distance_km: number | null;
  id: number;
  title: string;
  description: string;
  tasks?: string;
  host_name: string;
  city: string;
  eligibility: { capacity_remaining: number; moa_expires_on: string };
};

export function StudentOverview({
  opportunities = false,
  recommendations = false,
}: {
  opportunities?: boolean;
  recommendations?: boolean;
}) {
  const user = useSessionUser();
  const [enrollments, setEnrollments] = useState<Enrollment[] | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setError("");
    api<{ data: Enrollment[] }>("/enrollments")
      .then(({ data }) => {
        if (active) setEnrollments(data);
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message);
      });
    return () => {
      active = false;
    };
  }, [revision]);
  return (
    <>
      <PageHeader
        title={
          recommendations
            ? "Recommended internships"
            : opportunities
              ? "Internship opportunities"
              : "Welcome, " + user.name
        }
        subtitle={
          recommendations
            ? "These internships are ordered by how well they fit your skills and how close they are to you. Your coordinator makes the final placement."
            : opportunities
              ? "Explore eligible hosts with valid agreements and available slots for your program."
              : "Your current academic and placement records."
        }
      />
      {error && (
        <p role="alert" className="mb-4 rounded-lg bg-brand-soft p-4 text-sm">
          {error}
          <button className="ml-3 underline" onClick={() => setRevision((value) => value + 1)}>
            Retry
          </button>
        </p>
      )}
      {!enrollments && !error && <p role="status">Loading your records…</p>}
      {enrollments?.length === 0 && (
        <Card>
          No enrollment has been linked to your account. Contact your practicum coordinator.
        </Card>
      )}
      <div className="space-y-8">
        {enrollments?.map((enrollment) => (
          <section
            key={enrollment.id}
            aria-label={
              enrollment.program_term.program.code +
              (recommendations ? " recommendations" : " opportunities")
            }
          >
            {(enrollments.length > 1 || opportunities) && (
              <div className="mb-5 flex flex-wrap items-center gap-3 rounded-lg border bg-card px-4 py-3 text-sm">
                <span className="font-semibold">{enrollment.program_term.program.code}</span>
                <span className="text-muted-foreground">
                  {enrollment.program_term.academic_term.name}
                </span>
                <Pill>{enrollment.status}</Pill>
              </div>
            )}
            {recommendations ? (
              <StoredRecommendations enrollmentId={enrollment.id} />
            ) : opportunities ? (
              <EligibleOpportunities enrollmentId={enrollment.id} />
            ) : (
              <Card>
                <CardTitle>
                  {enrollment.program_term.program.code} ·{" "}
                  {enrollment.program_term.academic_term.name}
                </CardTitle>
                <p>
                  Enrollment: {enrollment.status} · Year level:{" "}
                  {enrollment.year_level ?? "Not recorded"}
                </p>
                <p>
                  Required hours:{" "}
                  {enrollment.program_term.program.required_ojt_hours ??
                    "Awaiting department confirmation"}
                </p>
                {enrollment.current_placement ? (
                  <p>
                    {enrollment.current_placement.host_establishment.name} ·{" "}
                    {enrollment.current_placement.opportunity.title} ·{" "}
                    {enrollment.current_placement.status}
                  </p>
                ) : (
                  <p>No current placement recorded.</p>
                )}
              </Card>
            )}
          </section>
        ))}
      </div>
    </>
  );
}

type RequiredTraining = { id: number; title: string; host_name: string; city: string | null };

function EligibleOpportunities({ enrollmentId }: { enrollmentId: number }) {
  const [items, setItems] = useState<Opportunity[] | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("Title");
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [details, setDetails] = useState<Opportunity | null>(null);
  // In-campus training every student must attend (not a choice, so not in the list below).
  const [required, setRequired] = useState<RequiredTraining[]>([]);
  // Location filters, preset from the student's profile preferences and changeable here.
  const [preferred, setPreferred] = useState<string[]>([]);
  const [maxKm, setMaxKm] = useState("");
  const [place, setPlace] = useState("all");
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
        // Without the profile the filters simply start at "any distance" and "all places".
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setDetails(null);
    api<{ data: Opportunity[]; required?: RequiredTraining[] }>(
      "/enrollments/" + enrollmentId + "/opportunities",
    )
      .then(({ data, required }) => {
        if (active) {
          setItems(data);
          setRequired(required ?? []);
        }
      })
      .catch((cause: Error) => {
        if (active) {
          setItems(null);
          setError(cause.message);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [enrollmentId, revision]);
  const query = search.trim().toLocaleLowerCase();
  const sameCity = (a: string | null, b: string) =>
    (a ?? "").trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
  const inPlace = (item: Opportunity) =>
    place === "all" ||
    (place === "preferred"
      ? preferred.some((city) => sameCity(item.city, city))
      : sameCity(item.city, place));
  const byLocation = (items ?? []).filter(
    (item) =>
      inPlace(item) && (!maxKm || (item.distance_km !== null && item.distance_km <= Number(maxKm))),
  );
  const unmeasured = maxKm
    ? (items ?? []).filter((item) => item.distance_km === null && inPlace(item)).length
    : 0;
  const cities = [
    ...new Set((items ?? []).map((item) => item.city).filter((city): city is string => !!city)),
  ].sort();
  const filtered = byLocation
    .filter((item) =>
      [item.title, item.host_name, item.city, item.description].some((value) =>
        value?.toLocaleLowerCase().includes(query),
      ),
    )
    .sort(
      (a, b) =>
        (sort === "Nearest"
          ? (a.distance_km ?? Infinity) - (b.distance_km ?? Infinity)
          : sort === "Most slots"
            ? b.eligibility.capacity_remaining - a.eligibility.capacity_remaining
            : 0) || a.title.localeCompare(b.title),
    );
  return (
    <div className="space-y-5">
      {required.map((training) => (
        <div
          key={training.id}
          className="rounded-xl border border-info/40 bg-info-soft px-4 py-3 text-sm text-info"
        >
          <p className="font-semibold">Required for all students: {training.host_name}</p>
          <p className="mt-1">
            Every student of your program trains here. You do not need to choose it, and it is not
            part of your recommendations.
          </p>
        </div>
      ))}
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-0 flex-1 basis-64 text-sm font-medium">
          Search opportunities
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Role, host, city or keyword"
            className="mt-2 block w-full rounded-lg border bg-card px-4 py-2.5 font-normal focus:border-brand focus:ring-2 focus:ring-brand/20"
          />
        </label>
        <label className="text-sm font-medium">
          Distance
          <Select
            value={maxKm}
            onChange={(event) => setMaxKm(event.target.value)}
            className="mt-2 block rounded-lg border bg-card px-4 py-2.5 font-normal"
          >
            <option value="">Any distance</option>
            <option value="5">Within 5 km</option>
            <option value="10">Within 10 km</option>
            <option value="20">Within 20 km</option>
          </Select>
        </label>
        <label className="text-sm font-medium">
          Place
          <Select
            value={place}
            onChange={(event) => setPlace(event.target.value)}
            className="mt-2 block rounded-lg border bg-card px-4 py-2.5 font-normal"
          >
            <option value="all">All places</option>
            {preferred.length > 0 && (
              <option value="preferred">My preferred places ({preferred.join(", ")})</option>
            )}
            {cities.map((city) => (
              <option key={city} value={city}>
                {city}
              </option>
            ))}
          </Select>
        </label>
        <label className="text-sm font-medium">
          Sort by
          <Select
            value={sort}
            onChange={(event) => setSort(event.target.value)}
            className="mt-2 block rounded-lg border bg-card px-4 py-2.5 font-normal"
          >
            <option>Title</option>
            <option>Nearest</option>
            <option>Most slots</option>
          </Select>
        </label>
        <Button
          variant="outline"
          disabled={loading}
          onClick={() => setRevision((value) => value + 1)}
        >
          {loading ? "Checking…" : "Refresh listings"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="rounded-lg bg-brand-soft p-4 text-sm">
          {error}
          <button className="ml-3 underline" onClick={() => setRevision((value) => value + 1)}>
            Retry
          </button>
        </p>
      )}
      {loading && <p role="status">Checking current eligibility…</p>}
      {!loading && items && (
        <>
          <p role="status" className="text-sm text-muted-foreground">
            {filtered.length} of {items.length} eligible opportunities · Straight-line distance in
            km
            {unmeasured > 0 &&
              ` · ${unmeasured} hidden because their distance is not known (add your home location in your profile, or choose "Any distance")`}
          </p>
          {filtered.length === 0 && (
            <Card>
              <h2 className="font-semibold">
                {items.length ? "No matching opportunities" : "No eligible opportunities right now"}
              </h2>
              <p className="mt-2 text-sm text-muted-foreground">
                {items.length
                  ? "Try another distance or place, or clear your search."
                  : "Listings require an active program enrollment, valid Memorandum of Agreement and available program capacity. Check again later or contact your coordinator."}
              </p>
              {(search || maxKm || place !== "all") && (
                <Button
                  className="mt-4"
                  variant="outline"
                  onClick={() => {
                    setSearch("");
                    setMaxKm("");
                    setPlace("all");
                  }}
                >
                  Clear search and filters
                </Button>
              )}
            </Card>
          )}
          <div className="grid gap-5 xl:grid-cols-2">
            {filtered.map((item) => (
              <Card key={item.id} className="flex flex-col p-6">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-xl font-semibold">{item.title}</h3>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {item.host_name}
                      {item.city ? " · " + item.city : ""}
                    </p>
                  </div>
                  <Pill tone="success">Eligible</Pill>
                </div>
                <p className="mt-4 line-clamp-3 text-sm leading-relaxed text-muted-foreground">
                  {item.description || "Open the details to learn more about this opportunity."}
                </p>
                <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3">
                  <Field
                    label="Straight-line distance"
                    value={
                      item.distance_km === null
                        ? "Not recorded"
                        : item.distance_km.toFixed(2) + " km"
                    }
                  />
                  <Field
                    label="Available program slots"
                    value={String(item.eligibility.capacity_remaining)}
                  />
                  <Field
                    label="Memorandum of Agreement valid through"
                    value={expiryText(item.eligibility.moa_expires_on)}
                  />
                </div>
                <p className="mt-4 text-sm">
                  <span className="font-medium">Schedule:</span> {scheduleText(item)}
                </p>
                <div className="mt-auto flex flex-wrap items-center gap-4 pt-6">
                  <Button variant="outline" onClick={() => setDetails(item)}>
                    View details
                  </Button>
                  <a
                    href="/student/recommendations"
                    className="text-sm font-semibold text-brand underline-offset-4 hover:underline"
                  >
                    See my recommendations →
                  </a>
                </div>
              </Card>
            ))}
          </div>
          {items.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Availability is checked when listings load. Your coordinator reviews and approves
              placements; browsing does not reserve a slot.
            </p>
          )}
        </>
      )}
      {details && <OpportunityDetails item={details} onClose={() => setDetails(null)} />}
    </div>
  );
}

function OpportunityDetails({ item, onClose }: { item: Opportunity; onClose: () => void }) {
  return (
    <ViewModal
      open
      onClose={onClose}
      title={item.title}
      description={`${item.host_name} · ${item.city}`}
    >
      <h3 className="font-semibold">About the opportunity</h3>
      <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">
        {item.description || "No description recorded."}
      </p>
      <h3 className="mt-5 font-semibold">Tasks and responsibilities</h3>
      <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">
        {item.tasks || "No tasks recorded."}
      </p>
      <h3 className="mt-5 font-semibold">Schedule</h3>
      <p className="mt-2 text-sm text-muted-foreground">
        {scheduleText(item)}
        {item.starts_on || item.ends_on
          ? ` · ${item.starts_on ? `from ${item.starts_on}` : ""}${item.starts_on && item.ends_on ? " " : ""}${item.ends_on ? `until ${item.ends_on}` : ""}`
          : ""}
      </p>
      <p className="mt-5 rounded-lg bg-muted p-4 text-sm">
        {item.eligibility.capacity_remaining} program slots available · Memorandum of Agreement
        valid through: {expiryText(item.eligibility.moa_expires_on)}. Placement remains subject to
        coordinator approval.
      </p>
    </ViewModal>
  );
}
