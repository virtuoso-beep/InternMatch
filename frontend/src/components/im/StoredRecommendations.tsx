import { expiryText } from "@/lib/agreement";
import { scheduleText, type OpportunitySchedule } from "@/lib/opportunitySchedule";
import { Paged } from "./Paged";
import { useEffect, useState } from "react";
import { api, mutate } from "@/lib/api";
import { Button, Card, Field, Pill, ViewModal, formatSimilarity } from "./ui";
import { ConfirmButton } from "./actions";
import { SimilarityScoreLabel } from "./SimilarityScoreLabel";

type Skill = { name: string; listed?: boolean; level: number | null; minimum_level: number };
type Recommendation = {
  id: number;
  rank: number;
  opportunity_id: number;
  similarity_score: number;
  distance_km: number | null;
  capacity_at_time: number;
  moa_status_at_time: string;
  generated_at: string;
  snapshot: {
    opportunity_title?: string;
    host_name?: string;
    city?: string;
    description?: string;
    tasks?: string;
    model_name?: string;
    model_version?: string;
    competencies?: Skill[];
    past_results?: { rating: number; count: number } | null;
    qualifications?: string | null;
  };
};
type Available = OpportunitySchedule & {
  id: number;
  eligibility: { capacity_remaining: number; moa_expires_on: string };
};
type Sort = "Highest similarity" | "Nearest" | "Most slots";
type Freshness = { state: "current" | "outdated" | "missing" | "no_skills"; reasons: string[] };
type RecommendationList = { data: Recommendation[]; freshness?: Freshness; why_empty?: string[] };

/** Imported skills have no level; lists saved before `listed` existed only kept the level. */
const hasSkill = (skill: Skill) => skill.listed ?? skill.level !== null;

export function StoredRecommendations({ enrollmentId }: { enrollmentId: number }) {
  const [items, setItems] = useState<Recommendation[] | null>(null);
  const [available, setAvailable] = useState<Available[]>([]);
  const [interested, setInterested] = useState<number[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [filter, setFilter] = useState<Sort>("Highest similarity");
  const [details, setDetails] = useState<Recommendation | null>(null);
  const [freshness, setFreshness] = useState<Freshness | null>(null);
  const [whyEmpty, setWhyEmpty] = useState<string[]>([]);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setDetails(null);
    Promise.all([
      api<RecommendationList>("/enrollments/" + enrollmentId + "/recommendations"),
      api<{ data: number[] }>("/enrollments/" + enrollmentId + "/interests"),
      api<{ data: Available[] }>("/enrollments/" + enrollmentId + "/opportunities"),
    ])
      .then(([recommendations, interests, opportunities]) => {
        if (active) {
          setItems(recommendations.data);
          setFreshness(recommendations.freshness ?? null);
          setWhyEmpty(recommendations.why_empty ?? []);
          setInterested(interests.data);
          setAvailable(opportunities.data);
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
  const availability = new Map(available.map((item) => [item.id, item.eligibility]));
  const sorted = [...(items ?? [])]
    .filter((item) => availability.has(item.opportunity_id))
    .sort((a, b) => {
      const difference =
        filter === "Nearest"
          ? (a.distance_km ?? Infinity) - (b.distance_km ?? Infinity)
          : filter === "Most slots"
            ? availability.get(b.opportunity_id)!.capacity_remaining -
              availability.get(a.opportunity_id)!.capacity_remaining
            : a.rank - b.rank;
      return difference || a.rank - b.rank;
    });
  async function interest(item: Recommendation, next: boolean) {
    await mutate(
      "/enrollments/" + enrollmentId + "/opportunities/" + item.opportunity_id + "/interest",
      { interested: next },
    );
    setInterested((current) =>
      next
        ? [...new Set([...current, item.opportunity_id])]
        : current.filter((id) => id !== item.opportunity_id),
    );
  }
  async function regenerate() {
    const recommendations = await mutate<{ data: Recommendation[] }>(
      "/enrollments/" + enrollmentId + "/recommendations",
      {},
    );
    const opportunities = await api<{ data: Available[] }>(
      "/enrollments/" + enrollmentId + "/opportunities",
    );
    setItems(recommendations.data);
    setAvailable(opportunities.data);
    setDetails(null);
    // Read the list again for its freshness and any "why is it empty" note.
    setRevision((value) => value + 1);
  }
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div role="group" aria-label="Sort recommendations" className="flex flex-wrap gap-2">
          {(["Highest similarity", "Nearest", "Most slots"] as Sort[]).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={filter === option}
              onClick={() => setFilter(option)}
              className={
                "rounded-full border px-5 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand " +
                (filter === option
                  ? "border-brand bg-brand-solid text-brand-solid-foreground"
                  : "border-border bg-card hover:bg-muted")
              }
            >
              {option}
            </button>
          ))}
        </div>
        <ConfirmButton
          disabled={loading}
          title={items?.length ? "Refresh your recommendations?" : "Generate your recommendations?"}
          description="InternMatch compares your saved competencies with every opportunity you are eligible for. The new list replaces the current one; earlier lists stay in your history."
          confirmLabel={items?.length ? "Refresh recommendations" : "Generate recommendations"}
          success="Recommendations updated"
          onConfirm={regenerate}
        >
          {items?.length ? "Refresh recommendations" : "Generate recommendations"}
        </ConfirmButton>
      </div>
      {error && (
        <div role="alert" className="rounded-lg border border-brand/20 bg-brand-soft p-4 text-sm">
          {error}
          <button className="ml-3 underline" onClick={() => setRevision((value) => value + 1)}>
            Reload
          </button>
        </div>
      )}
      {loading && <p role="status">Checking recommendations and current availability…</p>}
      {!loading && items && (
        <p className="text-sm text-muted-foreground">
          {sorted.length} available {sorted.length === 1 ? "recommendation" : "recommendations"} ·
          Distances are straight-line kilometers.
        </p>
      )}
      {!loading && sorted.length > 0 && (
        <p role="status" className="text-sm text-muted-foreground">
          {filter === "Highest similarity"
            ? "Showing highest similarity scores first."
            : filter === "Most slots"
              ? "Showing the most available program slots first. Equal slot counts keep the similarity-score order."
              : sorted.every((item) => item.distance_km === null)
                ? "Distance is not recorded for these matches, so the similarity-score order is retained. Save your location in My profile and refresh recommendations; hosts also need saved coordinates."
                : "Showing the nearest recorded locations first. Matches without coordinates appear last."}
        </p>
      )}
      {!loading && freshness?.state === "outdated" && (
        <div className="rounded-xl border border-warn/40 bg-warn-soft px-4 py-3 text-sm text-warn">
          <p className="font-semibold">
            Your list is out of date. Refresh recommendations to update it.
          </p>
          <ul className="mt-1 list-disc pl-5">
            {freshness.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </div>
      )}
      {!loading && freshness?.state === "no_skills" && (
        <div className="rounded-xl border border-info/40 bg-info-soft px-4 py-3 text-sm text-info">
          <p className="font-semibold">Add your skills first.</p>
          <p className="mt-1">
            Recommendations compare your skills with each internship, so they cannot be made without
            them.{" "}
            <a className="font-semibold underline" href="/student/competencies">
              Go to Competencies
            </a>
          </p>
        </div>
      )}
      {!loading && items && sorted.length === 0 && (
        <Card>
          <h2 className="font-semibold">No available recommendations yet</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {items.length
              ? "Previously recommended opportunities no longer meet current eligibility. Refresh recommendations to check again."
              : freshness?.state === "missing"
                ? "You have not generated recommendations yet. Click Generate recommendations."
                : "Complete your competencies, then generate recommendations. Only opportunities with a valid agreement and available program capacity qualify."}
          </p>
          {whyEmpty.length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-sm">
              {whyEmpty.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          )}
          <div className="mt-4 flex flex-wrap gap-4 text-sm font-semibold text-brand">
            <a className="underline" href="/student/competencies">
              Review competencies
            </a>
            <a className="underline" href="/student/opportunities">
              Browse eligible opportunities
            </a>
          </div>
        </Card>
      )}
      {!loading && (
        <Paged items={sorted} noun="recommendations" perPage={6}>
          {(shown) => (
            <div className="grid gap-5 xl:grid-cols-2">
              {shown.map((item) => {
                const skills = item.snapshot.competencies;
                const recorded = skills?.filter(hasSkill) ?? [];
                const rated = recorded.filter((skill) => skill.level !== null);
                const average = rated.length
                  ? rated.reduce((sum, skill) => sum + (skill.level ?? 0), 0) / rated.length
                  : null;
                const eligible = availability.get(item.opportunity_id)!;
                const sent = interested.includes(item.opportunity_id);
                return (
                  <Card key={item.id} className="flex flex-col p-6">
                    <div className="flex flex-col items-start justify-between gap-4 sm:flex-row">
                      <div className="min-w-0">
                        <h3 className="text-xl font-semibold">
                          {item.snapshot.host_name ?? "Opportunity " + item.opportunity_id}
                        </h3>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {item.snapshot.opportunity_title}
                          {item.snapshot.city ? " · " + item.snapshot.city : ""}
                        </p>
                        {item.snapshot.past_results ? (
                          <p className="mt-1 text-sm">
                            Past internship results here:{" "}
                            <span className="font-semibold">
                              {item.snapshot.past_results.rating.toFixed(2)} of 5
                            </span>{" "}
                            <span className="text-muted-foreground">
                              ({item.snapshot.past_results.count}{" "}
                              {item.snapshot.past_results.count === 1
                                ? "evaluation"
                                : "evaluations"}
                              )
                            </span>
                          </p>
                        ) : null}
                      </div>
                      <span className="shrink-0">
                        <Pill tone="muted">
                          Rank {item.rank} · <SimilarityScoreLabel align="end" />{" "}
                          {formatSimilarity(item.similarity_score)}
                        </Pill>
                      </span>
                    </div>
                    {/* Why this match: which listed skills you have and which you do not (the ranking is unchanged). */}
                    {skills?.length ? (
                      <>
                        <p className="mt-5 text-sm font-semibold">
                          Matches {recorded.length} of {skills.length} skills
                        </p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {skills.map((skill) => (
                            <Pill key={skill.name} tone={hasSkill(skill) ? "success" : "muted"}>
                              {hasSkill(skill)
                                ? skill.name
                                : `${skill.name} · you do not have it yet`}
                            </Pill>
                          ))}
                        </div>
                        {average !== null && (
                          <p className="mt-2 text-xs text-muted-foreground">
                            Your average level on the matching skills: {average.toFixed(0)}%
                          </p>
                        )}
                      </>
                    ) : (
                      <p className="mt-5 text-xs text-muted-foreground">
                        {skills
                          ? "This company listed no required skills, so the match uses the internship's title, description and tasks."
                          : "The skill breakdown was not kept in this older list. Refresh recommendations to include it."}
                      </p>
                    )}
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
                        label="Memorandum of Agreement valid through"
                        value={expiryText(eligible.moa_expires_on)}
                      />
                      <Field
                        label="Available program slots"
                        value={String(eligible.capacity_remaining)}
                      />
                    </div>
                    <div className="mt-auto pt-6">
                      <div className="flex flex-wrap items-center gap-3">
                        {sent ? (
                          <>
                            <Pill tone="success">Interest sent</Pill>
                            <ConfirmButton
                              variant="ghost"
                              title={`Withdraw interest in ${item.snapshot.opportunity_title ?? "this opportunity"}?`}
                              description="Your coordinator will no longer see your interest in this opportunity. You can express interest again while it is available."
                              confirmLabel="Withdraw interest"
                              tone="danger"
                              success="Interest withdrawn"
                              onConfirm={() => interest(item, false)}
                            >
                              Withdraw interest
                            </ConfirmButton>
                          </>
                        ) : (
                          <ConfirmButton
                            variant="primary"
                            title={`Express interest in ${item.snapshot.opportunity_title ?? "this opportunity"}?`}
                            description="Your coordinator sees your interest when reviewing placements. It does not reserve a slot or approve a placement."
                            confirmLabel="Express interest"
                            success="Interest saved"
                            onConfirm={() => interest(item, true)}
                          >
                            Express interest
                          </ConfirmButton>
                        )}
                        <Button variant="outline" onClick={() => setDetails(item)}>
                          View details
                        </Button>
                      </div>
                      <p className="mt-4 text-xs text-muted-foreground">
                        Match generated {new Date(item.generated_at).toLocaleString()}. Availability
                        checked on page load; approval rechecks eligibility.
                      </p>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </Paged>
      )}
      {details && (
        <RecommendationDetails
          item={details}
          schedule={available.find((entry) => entry.id === details.opportunity_id)}
          onClose={() => setDetails(null)}
        />
      )}
    </div>
  );
}

function RecommendationDetails({
  item,
  schedule,
  onClose,
}: {
  item: Recommendation;
  schedule?: OpportunitySchedule | undefined;
  onClose: () => void;
}) {
  const place = `${item.snapshot.host_name ?? ""}${item.snapshot.city ? " · " + item.snapshot.city : ""}`;
  return (
    <ViewModal
      open
      onClose={onClose}
      title={item.snapshot.opportunity_title ?? "Recommendation details"}
      description={place || undefined}
    >
      <h3 className="font-semibold">About the opportunity</h3>
      <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">
        {item.snapshot.description || "No description recorded."}
      </p>
      <h3 className="mt-5 font-semibold">Tasks and responsibilities</h3>
      <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">
        {item.snapshot.tasks || "No tasks recorded."}
      </p>
      <h3 className="mt-5 font-semibold">Schedule</h3>
      <p className="mt-2 text-sm text-muted-foreground">{scheduleText(schedule ?? {})}</p>
      {item.snapshot.qualifications ? (
        <>
          <h3 className="mt-5 font-semibold">Company qualifications</h3>
          <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">
            {item.snapshot.qualifications}
          </p>
        </>
      ) : null}
      <div className="mt-5 rounded-lg bg-muted p-4 text-sm">
        <h3 className="font-semibold">How this recommendation was ranked</h3>
        <p className="mt-2 text-muted-foreground">
          Competency similarity determines rank; ties use straight-line distance. Program
          eligibility, valid Memorandum of Agreement and capacity are checked before generation.
          Expressing interest does not reserve a slot or approve placement.
        </p>
        <p className="mt-2 text-muted-foreground">
          At generation: rank {item.rank}, {item.capacity_at_time} available program slots,
          Memorandum of Agreement {item.moa_status_at_time}. These saved facts may differ from
          current availability.
        </p>
      </div>
    </ViewModal>
  );
}
