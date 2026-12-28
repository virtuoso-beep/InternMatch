import { useEffect, useRef, useState } from "react";
import { GenderField } from "./StudentSexConfirm";
import { toast } from "sonner";
import { Button, Card, CardTitle, ConfirmDialog, Modal, PageHeader } from "@/components/im/ui";
import { MySignature } from "./MySignature";
import { Certificates, type Certificate } from "./Certificates";
import { displayPhone } from "@/lib/phone";
import { PhoneInput, type PhoneStatus } from "./PhoneInput";
import { api, mutate, upload } from "@/lib/api";
import { ROLES, type RoleKey } from "@/lib/internmatch";
import { useSessionUser, useUpdateSessionUser } from "./SessionGuard";
import { ChangePasswordModal } from "./ChangePassword";
import { MyPlatoon } from "./MyPlatoon";

type Profile = {
  id: number;
  name: string;
  email: string | null;
  role: RoleKey;
  avatar_url?: string | null;
  contact_number: string | null;
  address: string | null;
  bio: string | null;
  latitude: string | null;
  longitude: string | null;
  preferred_internship_location: string | null;
  /** Students only: cities where their program's host establishments are. */
  location_options?: string[];
  /** How far the student can travel from home in km (null = anywhere). */
  preferred_distance_km?: number | null;
  /** Up to three preferred places, from location_options. */
  preferred_cities?: string[];
  knowledge_areas: string | null;
  notify_email: boolean;
  notify_digest: boolean;
  student_number: string | null;
  /** Students only: the certificates they hold. */
  certificates?: Certificate[];
  enrollments: Array<{
    id: number;
    program: string;
    term: string;
    year_level: number | null;
    status: string;
  }>;
};
type Form = {
  name: string;
  contact_number: string;
  address: string;
  bio: string;
  preferred_internship_location: string;
  preferred_distance_km: number | null;
  preferred_cities: string[];
  knowledge_areas: string;
  latitude: string;
  longitude: string;
  notify_email: boolean;
  notify_digest: boolean;
};
const toForm = (profile: Profile): Form => ({
  name: profile.name,
  contact_number: profile.contact_number ?? "",
  address: profile.address ?? "",
  bio: profile.bio ?? "",
  latitude: profile.latitude ?? "",
  longitude: profile.longitude ?? "",
  preferred_internship_location: profile.preferred_internship_location ?? "",
  preferred_distance_km: profile.preferred_distance_km ?? null,
  preferred_cities: profile.preferred_cities ?? [],
  knowledge_areas: profile.knowledge_areas ?? "",
  notify_email: profile.notify_email,
  notify_digest: profile.notify_digest,
});
const inputClass =
  "mt-1 w-full rounded-lg border border-border bg-background px-3 py-2.5 text-sm focus:border-brand focus:ring-2 focus:ring-brand/25";
const labelClass = "block text-sm font-medium text-foreground";

/** Compute profile completeness (0–100) from filled fields. */
function profileCompleteness(profile: Profile, role: RoleKey): number {
  const checks: boolean[] = [
    !!profile.name,
    !!profile.contact_number,
    !!profile.address,
    !!profile.bio,
    !!profile.avatar_url,
  ];
  if (role === "student") {
    checks.push(
      !!profile.preferred_cities?.length ||
        profile.preferred_distance_km != null ||
        !!profile.preferred_internship_location,
      !!profile.knowledge_areas,
    );
    checks.push(profile.enrollments.length > 0);
  }
  checks.push(!!profile.latitude && !!profile.longitude);
  const filled = checks.filter(Boolean).length;
  return Math.round((filled / checks.length) * 100);
}

/** Initials from a name (up to 2 letters). */
function initials(name: string) {
  return name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("");
}

export function ProfileEditor({ role }: { role: RoleKey }) {
  const session = useSessionUser();
  const updateSession = useUpdateSessionUser();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [pendingPhoto, setPendingPhoto] = useState<{ file: File; url: string } | null>(null);
  const [photoError, setPhotoError] = useState("");
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [locating, setLocating] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [phone, setPhone] = useState<PhoneStatus>({ number: null, blocking: false });
  // Replacing a saved contact number asks first (old and new are shown).
  const [confirmNumber, setConfirmNumber] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    setError(null);
    api<{ data: Profile }>("/profile")
      .then(({ data }) => {
        if (active) {
          setProfile(data);
          setForm(toForm(data));
        }
      })
      .catch((cause: unknown) => {
        if (active)
          setError(cause instanceof Error ? cause.message : "Unable to load your profile.");
      });
    return () => {
      active = false;
    };
  }, [retry]);

  if (!profile || !form)
    return (
      <section aria-live="polite">
        <PageHeader title="My profile" subtitle={ROLES[role].title} />
        <p>{error ?? "Loading your profile…"}</p>
        {error && (
          <button className="mt-3 underline" onClick={() => setRetry((value) => value + 1)}>
            Try again
          </button>
        )}
      </section>
    );

  const dirty = JSON.stringify(form) !== JSON.stringify(toForm(profile));
  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((previous) => (previous ? { ...previous, [key]: value } : previous));
    setMessage(null);
  };

  const numberChanged = form.contact_number !== (profile.contact_number ?? "");
  const save = async () => {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const { data } = await mutate<{ data: Profile }>(
        "/profile",
        {
          ...form,
          // An untouched number is not sent, so an old number never blocks saving other fields.
          contact_number: numberChanged ? phone.number : undefined,
          address: form.address.trim() || null,
          bio: form.bio.trim() || null,
          latitude: form.latitude === "" ? null : Number(form.latitude),
          longitude: form.longitude === "" ? null : Number(form.longitude),
        },
        "PATCH",
      );
      setProfile(data);
      setForm(toForm(data));
      updateSession({ ...session, name: data.name });
      setMessage("Profile saved. Your changes are stored in InternMatch.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  /** Validate a chosen photo, then ask for confirmation with a preview before uploading. */
  const handlePhotoFile = async (file: File) => {
    setError(null);
    setPhotoError("");
    if (
      !["image/jpeg", "image/png"].includes(file.type) ||
      file.size > 2 * 1024 * 1024 ||
      file.size === 0
    ) {
      setError("Choose a JPG or PNG photo up to 2 MB.");
      return;
    }
    setPendingPhoto({ file, url: URL.createObjectURL(file) });
  };
  const closePhoto = () => {
    if (pendingPhoto) URL.revokeObjectURL(pendingPhoto.url);
    setPendingPhoto(null);
  };
  const uploadPhoto = async () => {
    if (!pendingPhoto || photoBusy) return;
    setPhotoBusy(true);
    setPhotoError("");
    try {
      const payload = new FormData();
      payload.set("photo", pendingPhoto.file);
      const { data } = await upload<{ data: Profile }>("/profile/photo", payload);
      setProfile((current) => current && { ...current, avatar_url: data.avatar_url ?? null });
      closePhoto();
      toast.success("Profile photo saved");
    } catch (cause) {
      setPhotoError(cause instanceof Error ? cause.message : "Unable to upload photo.");
    } finally {
      setPhotoBusy(false);
    }
  };

  const field = (
    key:
      | "name"
      | "contact_number"
      | "address"
      | "preferred_internship_location"
      | "latitude"
      | "longitude",
    label: string,
  ) =>
    key === "contact_number" ? (
      // Philippine mobile number; the same rule as the server (lib/phone.ts). Nothing typed is changed.
      <label className="block">
        <span className={labelClass}>{label}</span>
        <PhoneInput
          kind="mobile"
          checkFor="profile"
          value={form.contact_number}
          onChange={(value) => set("contact_number", value)}
          onStatus={setPhone}
        />
      </label>
    ) : (
      <label className="block">
        <span className={labelClass}>{label}</span>
        <input
          className={inputClass}
          value={form[key]}
          required={key === "name"}
          type={key === "latitude" || key === "longitude" ? "number" : "text"}
          step="any"
          min={key === "latitude" ? -90 : key === "longitude" ? -180 : undefined}
          max={key === "latitude" ? 90 : key === "longitude" ? 180 : undefined}
          maxLength={255}
          onChange={(event) => set(key, event.target.value)}
        />
      </label>
    );

  /** Read-only field matching the reference look. */
  const readOnlyField = (label: string, value: string) => (
    <label className="block">
      <span className={labelClass}>{label}</span>
      <input
        className={inputClass + " cursor-default bg-muted/40"}
        value={value}
        readOnly
        tabIndex={-1}
      />
    </label>
  );

  const completeness = profileCompleteness(profile, role);

  /** Primary enrollment for student display. */
  const primaryEnrollment = profile.enrollments[0];
  const programAndYear = primaryEnrollment
    ? `${primaryEnrollment.program}${primaryEnrollment.year_level ? ` · ${primaryEnrollment.year_level}${["st", "nd", "rd"][primaryEnrollment.year_level - 1] ?? "th"} Year` : ""}`
    : null;

  return (
    <>
      <PageHeader
        title="My profile"
        subtitle="Update your account details — these are used across InternMatch."
        action={
          <span
            role="status"
            className={`rounded-lg px-4 py-2 text-sm font-semibold ${
              dirty ? "bg-warn-soft text-warn" : "bg-brand-solid px-5 text-brand-solid-foreground"
            }`}
          >
            {saving ? "Saving…" : dirty ? "Unsaved changes" : "Saved"}
          </span>
        }
      />
      {error && (
        <p role="alert" className="mb-4 rounded-lg bg-brand-soft p-3 text-sm text-brand">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="mb-4 rounded-lg bg-success-soft p-3 text-sm text-success">
          {message}
        </p>
      )}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              if (saving || locating || photoBusy || !dirty) return;
              if ((form.latitude === "") !== (form.longitude === "")) {
                setError("Provide both coordinates, or clear both together.");
                return;
              }
              if (numberChanged && phone.blocking) {
                setError("Check the contact number first: the message under it says what to fix.");
                return;
              }
              if (
                numberChanged &&
                profile.contact_number &&
                phone.number !== profile.contact_number
              ) {
                setConfirmNumber(true);
                return;
              }
              await save();
            }}
          >
            {/* ── Left column: Account details ── */}
            <Card>
              <CardTitle>Account details</CardTitle>
              <fieldset disabled={saving} className="mt-4 grid gap-5 sm:grid-cols-2">
                {field("name", "Full name")}
                {readOnlyField("Email", profile.email || "Not provided")}
                {field("contact_number", "Contact number")}
                {role === "student" && programAndYear
                  ? readOnlyField("Program & year", programAndYear)
                  : null}
                {role === "student" && <GenderField labelClass={labelClass} />}
                {(role === "coordinator" || role === "supervisor") &&
                  field("address", "Unit / organization")}
                {role === "student" && field("address", "Location")}

                {role === "student" && (
                  <LocationPreferences
                    form={form}
                    options={profile.location_options ?? []}
                    hasHome={!!form.latitude && !!form.longitude}
                    onDistance={(km) => set("preferred_distance_km", km)}
                    onCities={(cities) => set("preferred_cities", cities)}
                  />
                )}

                <label className="block sm:col-span-2">
                  <span className={labelClass}>About</span>
                  <textarea
                    aria-label="About"
                    className={inputClass}
                    rows={4}
                    maxLength={2000}
                    value={form.bio}
                    onChange={(event) => set("bio", event.target.value)}
                  />
                </label>

                {role === "student" && (
                  <label className="block sm:col-span-2">
                    <span className={labelClass}>Knowledge / areas of expertise</span>
                    <textarea
                      aria-label="Knowledge / areas of expertise"
                      className={inputClass}
                      rows={3}
                      maxLength={2000}
                      value={form.knowledge_areas}
                      onChange={(event) => set("knowledge_areas", event.target.value)}
                    />
                  </label>
                )}

                {/* Coordinates – collapsed under a summary for cleaner look */}
                <details className="sm:col-span-2">
                  <summary className="cursor-pointer text-sm font-medium text-brand hover:underline">
                    Location coordinates (optional)
                  </summary>
                  <div className="mt-3 grid gap-4 sm:grid-cols-2">
                    {field("latitude", "Latitude")}
                    {field("longitude", "Longitude")}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-3">
                    <Button
                      variant="outline"
                      disabled={locating}
                      onClick={() => {
                        if (!navigator.geolocation) {
                          setError(
                            "This browser does not support location. Enter both coordinates manually.",
                          );
                          return;
                        }
                        setLocating(true);
                        setError(null);
                        navigator.geolocation.getCurrentPosition(
                          (position) => {
                            setForm(
                              (current) =>
                                current && {
                                  ...current,
                                  latitude: position.coords.latitude.toFixed(7),
                                  longitude: position.coords.longitude.toFixed(7),
                                },
                            );
                            setMessage("Location filled in. Review it, then save your changes.");
                            setLocating(false);
                          },
                          () => {
                            setError(
                              "Location was unavailable or permission was denied. You can enter both coordinates manually.",
                            );
                            setLocating(false);
                          },
                          { timeout: 10000, maximumAge: 0 },
                        );
                      }}
                    >
                      {locating ? "Locating…" : "Use my current location"}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={!form.latitude && !form.longitude}
                      onClick={() => {
                        setForm(
                          (current) => current && { ...current, latitude: "", longitude: "" },
                        );
                        setMessage(null);
                      }}
                    >
                      Clear coordinates
                    </Button>
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Coordinates support straight-line distance calculations, not continuous
                    tracking.
                  </p>
                </details>
              </fieldset>
              <div className="mt-5 flex gap-3 border-t border-border pt-5">
                <button
                  type="submit"
                  disabled={!dirty || saving || locating || photoBusy}
                  className="rounded-lg bg-brand-solid px-5 py-2.5 text-sm font-semibold text-brand-solid-foreground shadow-sm transition-opacity disabled:opacity-50"
                >
                  {saving ? "Saving…" : "Save changes"}
                </button>
                <button
                  type="button"
                  disabled={!dirty || saving || locating || photoBusy}
                  className="rounded-lg border border-border px-5 py-2.5 text-sm font-medium transition-opacity disabled:opacity-50"
                  onClick={() => {
                    setForm(toForm(profile));
                    setError(null);
                    setMessage(null);
                  }}
                >
                  Cancel
                </button>
              </div>
            </Card>
          </form>
          {/* Documents for this role: the student's certificates; the signer's saved signature. */}
          {role === "student" && primaryEnrollment && (
            <MyPlatoon enrollmentId={primaryEnrollment.id} />
          )}
          {role === "student" && profile && (
            <Certificates
              certificates={profile.certificates ?? []}
              onChanged={(change) => setProfile((current) => current && { ...current, ...change })}
            />
          )}
          <MySignature role={role} name={session.name} />
        </div>

        {/* ── Right column: Photo, Role, Notifications ── */}
        <div className="space-y-5">
          {/* Profile photo */}
          <Card>
            <CardTitle>Profile photo</CardTitle>
            <div
              className={`mt-3 flex flex-col items-center gap-4 rounded-lg border-2 border-dashed p-4 transition-colors ${
                dragOver ? "border-brand bg-brand-soft/30" : "border-border"
              }`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={async (e) => {
                e.preventDefault();
                setDragOver(false);
                const file = e.dataTransfer.files[0];
                if (file) await handlePhotoFile(file);
              }}
            >
              {profile.avatar_url ? (
                <img
                  src={profile.avatar_url}
                  alt="Your profile"
                  className="h-20 w-20 rounded-full object-cover ring-4 ring-brand/10"
                />
              ) : (
                <span className="flex h-20 w-20 items-center justify-center rounded-full bg-brand-solid text-xl font-bold text-brand-solid-foreground ring-4 ring-brand/10">
                  {initials(profile.name)}
                </span>
              )}
              <div className="text-center">
                <Button
                  variant="outline"
                  disabled={photoBusy || saving}
                  onClick={() => photoInputRef.current?.click()}
                >
                  {photoBusy ? "Uploading…" : "Upload photo"}
                </Button>
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/jpeg,image/png"
                  className="hidden"
                  onChange={async (event) => {
                    const input = event.currentTarget;
                    const file = input.files?.[0];
                    if (file) await handlePhotoFile(file);
                    input.value = "";
                  }}
                />
                <p className="mt-2 text-xs text-muted-foreground">
                  JPG or <span className="text-brand">PNG</span>, up to 2 MB. Drag and drop works
                  too.
                </p>
              </div>
            </div>
            <Modal
              open={pendingPhoto !== null}
              onClose={closePhoto}
              size="sm"
              dismissible={!photoBusy}
              title="Use this profile photo?"
              description="The photo replaces your current one everywhere in InternMatch."
              footer={
                <>
                  <Button variant="outline" disabled={photoBusy} onClick={closePhoto} autoFocus>
                    Cancel
                  </Button>
                  <Button disabled={photoBusy} onClick={() => void uploadPhoto()}>
                    {photoBusy ? "Uploading…" : "Upload photo"}
                  </Button>
                </>
              }
            >
              {pendingPhoto && (
                <div className="flex flex-col items-center gap-3 text-sm">
                  <img
                    src={pendingPhoto.url}
                    alt="Selected profile photo preview"
                    className="h-28 w-28 rounded-full object-cover ring-4 ring-brand/10"
                  />
                  <p className="break-all text-center text-muted-foreground">
                    {pendingPhoto.file.name} ·{" "}
                    {pendingPhoto.file.type === "image/png" ? "PNG" : "JPG"} ·{" "}
                    {(pendingPhoto.file.size / 1024).toFixed(0)} KB (maximum 2 MB)
                  </p>
                  {photoError && (
                    <p
                      role="alert"
                      className="w-full rounded-lg border border-brand/20 bg-brand-soft px-3 py-2 text-brand"
                    >
                      {photoError}
                    </p>
                  )}
                </div>
              )}
            </Modal>
          </Card>

          {/* Password */}
          <Card>
            <CardTitle>Password</CardTitle>
            <p className="mt-2 mb-3 text-sm text-muted-foreground">
              Change the password you use to sign in.
            </p>
            <Button variant="outline" onClick={() => setPasswordOpen(true)}>
              Change password
            </Button>
            <ChangePasswordModal open={passwordOpen} onClose={() => setPasswordOpen(false)} />
          </Card>

          {/* Role card */}
          <Card>
            <CardTitle>Role</CardTitle>
            <div className="mt-3 flex items-center gap-3">
              {profile.avatar_url ? (
                <img
                  src={profile.avatar_url}
                  alt=""
                  className="h-11 w-11 rounded-full object-cover"
                />
              ) : (
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-brand-solid text-sm font-bold text-brand-solid-foreground">
                  {initials(profile.name)}
                </span>
              )}
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{ROLES[role].title}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {profile.email || "Email not provided"}
                </p>
              </div>
            </div>
            <div className="mt-4">
              <p className="text-xs text-muted-foreground">Profile completeness</p>
              <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-success transition-all duration-500"
                  style={{ width: `${completeness}%` }}
                />
              </div>
              <p className="mt-1 text-right text-xs font-medium text-success">{completeness}%</p>
            </div>
            {profile.student_number && (
              <p className="mt-3 text-xs text-muted-foreground">
                Student number: {profile.student_number}
              </p>
            )}
            {profile.enrollments.length > 1 && (
              <ul className="mt-3 space-y-2">
                {profile.enrollments.slice(1).map((enrollment) => (
                  <li key={enrollment.id} className="rounded-md border p-2.5 text-xs">
                    <p className="font-semibold">{enrollment.program}</p>
                    <p>{enrollment.term}</p>
                    {enrollment.year_level !== null && <p>Year {enrollment.year_level}</p>}
                    <p className="text-muted-foreground">{enrollment.status}</p>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs text-muted-foreground">
              Account email, role and academic records are managed by authorized staff.
            </p>
          </Card>

          {/* Notifications preferences */}
          <Card>
            <CardTitle>Notifications</CardTitle>
            <fieldset disabled={saving} className="mt-3 space-y-3">
              <label className="flex items-start gap-3 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 rounded border-border text-brand accent-brand"
                  checked={form.notify_email}
                  onChange={(event) => set("notify_email", event.target.checked)}
                />
                Email me about placement updates
              </label>
              <label className="flex items-start gap-3 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 rounded border-border text-brand accent-brand"
                  checked={form.notify_digest}
                  onChange={(event) => set("notify_digest", event.target.checked)}
                />
                Send a weekly digest summary
              </label>
            </fieldset>
            <p className="mt-3 text-xs text-muted-foreground">
              Preferences are saved with your profile. Email delivery is still under development.
            </p>
          </Card>
        </div>
      </div>
      <ConfirmDialog
        open={confirmNumber}
        tone="primary"
        title="Replace your contact number?"
        description={`Your coordinator and supervisor will use the new number. Saved now: ${displayPhone(profile.contact_number)}. New: ${phone.number ? displayPhone(phone.number) : "none (the number is removed)"}.`}
        confirmLabel={phone.number ? "Replace number" : "Remove number"}
        busy={saving}
        onCancel={() => setConfirmNumber(false)}
        onConfirm={() => {
          setConfirmNumber(false);
          void save();
        }}
      />
    </>
  );
}

const DISTANCES: { km: number | null; label: string }[] = [
  { km: null, label: "Anywhere" },
  { km: 5, label: "Within 5 km" },
  { km: 10, label: "Within 10 km" },
  { km: 20, label: "Within 20 km" },
];

/**
 * Where the student would like their internship: how far they can travel from home and up to three places
 * (cities where their program has host establishments). Coordinators see both; on Opportunities they preset
 * the filters. Recommendations do not use them.
 */
function LocationPreferences({
  form,
  options,
  hasHome,
  onDistance,
  onCities,
}: {
  form: Form;
  options: string[];
  hasHome: boolean;
  onDistance: (km: number | null) => void;
  onCities: (cities: string[]) => void;
}) {
  const places = [...options, ...form.preferred_cities.filter((city) => !options.includes(city))];
  const full = form.preferred_cities.length >= 3;
  return (
    <fieldset className="space-y-4 rounded-lg border border-border p-4 sm:col-span-2">
      <legend className="px-1 text-sm font-semibold">Internship location preferences</legend>
      <div>
        <p className={labelClass} id="travel-label">
          How far can you travel from home?
        </p>
        <div
          role="radiogroup"
          aria-labelledby="travel-label"
          className="mt-2 grid grid-cols-2 gap-1 rounded-lg border border-border bg-muted/50 p-0.5 sm:inline-grid sm:grid-cols-4"
        >
          {DISTANCES.map((option) => {
            const on = form.preferred_distance_km === option.km;
            return (
              <button
                key={option.label}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => onDistance(option.km)}
                className={
                  "rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors " +
                  (on
                    ? "bg-brand-solid text-brand-solid-foreground shadow-xs"
                    : "text-muted-foreground hover:bg-background hover:text-foreground")
                }
              >
                {option.label}
              </button>
            );
          })}
        </div>
        {form.preferred_distance_km !== null && !hasHome && (
          <p className="mt-2 text-xs text-warn">
            Add your home location (below) so internships can be measured from your home.
          </p>
        )}
      </div>
      <div>
        <p className={labelClass} id="places-label">
          Preferred places <span className="font-normal text-muted-foreground">(up to 3)</span>
        </p>
        {places.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            No host establishments are listed for your program yet.
          </p>
        ) : (
          <div role="group" aria-labelledby="places-label" className="mt-2 flex flex-wrap gap-2">
            {places.map((city) => {
              const on = form.preferred_cities.includes(city);
              return (
                <label
                  key={city}
                  className={
                    "inline-flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 " +
                    (on
                      ? "border-brand bg-brand-soft text-brand"
                      : "border-border bg-background hover:border-brand/50")
                  }
                >
                  <input
                    type="checkbox"
                    className="accent-[var(--color-brand)]"
                    checked={on}
                    disabled={!on && full}
                    onChange={() =>
                      onCities(
                        on
                          ? form.preferred_cities.filter((c) => c !== city)
                          : [...form.preferred_cities, city],
                      )
                    }
                  />
                  {city}
                </label>
              );
            })}
          </div>
        )}
        {form.preferred_internship_location && form.preferred_cities.length === 0 && (
          <p className="mt-2 text-xs text-muted-foreground">
            Your earlier answer: “{form.preferred_internship_location}”. Choose places above to
            replace it.
          </p>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Your coordinator sees these when arranging placements. On Opportunities they preset the
        filters, which you can change there.
      </p>
    </fieldset>
  );
}
