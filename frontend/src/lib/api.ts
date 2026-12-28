import { isPhone } from "./smallScreen";
import type { RoleKey } from "./internmatch";

export type SessionUser = {
  id: number;
  name: string;
  email: string | null;
  role: RoleKey;
  must_change_password?: boolean;
  privacy_consent_required?: boolean;
  student_number?: string | null;
  permissions: string[];
  program_codes?: string[];
  program_label?: string;
  /** Supervisors: the companies they are linked to (one supervisor can have several). */
  companies?: { id: number; name: string; city: string | null }[];
};

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Laravel validation errors (HTTP 422), keyed by field name, e.g. "capacities.0.capacity". */
    public errors?: Record<string, string[]>,
    /** Seconds to wait before retrying (HTTP 429), from retry_after or the Retry-After header. */
    public retryAfter?: number,
  ) {
    super(message);
  }
}

const base = "/api/v1";

/*
 * Page data is remembered for a short time, so going back to a page or tab you just saw shows it at once.
 * Any change you save (POST, PUT, PATCH, DELETE) forgets everything, and the refresh button forgets too,
 * so you never see your own change missing. Session, chat, the notification bell and exports are never kept.
 */
const FRESH_MS = 30_000;
const NEVER_KEEP = /^\/(csrf|session|chat|login|logout)|^\/notifications$|export=/;
const kept = new Map<string, { at: number; value: unknown }>();
const inFlight = new Map<string, Promise<unknown>>();

export function clearApiCache() {
  grown.clear();
  kept.clear();
}

/** Loading activity for the thin bar at the top of the page. */
let pending = 0;
const watchers = new Set<(count: number) => void>();
export function watchApiActivity(watcher: (count: number) => void) {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
}
const track = (delta: number) => {
  pending = Math.max(0, pending + delta);
  for (const watcher of watchers) watcher(pending);
};

/** Like api(), but quietly: it never shows the loading bar or fades the list (for loading ahead of time). */
export function quietApi<T>(path: string): Promise<T> {
  path = withTestData(path);
  const entry = kept.get(path);
  if (entry && Date.now() - entry.at < FRESH_MS) return Promise.resolve(entry.value as T);
  const running = inFlight.get(path);
  if (running) return running as Promise<T>;
  return load<T>(path, {}, false);
}

/** Load a page's data in the background (for example when the pointer rests on a sidebar link). */
export function preload(path: string) {
  path = withTestData(path);
  const entry = kept.get(path);
  if ((entry && Date.now() - entry.at < FRESH_MS) || inFlight.has(path)) return;
  void load(path, {}, false).catch(() => undefined);
}

/*
 * "Include test data" is one switch for the whole app. While it is on, every page's data request asks the
 * server for test records too; while it is off, none does, so the server leaves test records out everywhere.
 */
let includeTestData = false;
export function setIncludeTestData(on: boolean) {
  if (on === includeTestData) return;
  includeTestData = on;
  clearApiCache();
}
function withTestData(path: string) {
  if (!includeTestData || /[?&]include_synthetic=/.test(path)) return path;
  return `${path}${path.includes("?") ? "&" : "?"}include_synthetic=1`;
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  // Every request carries the "Test data" switch: reads show test records, and what is saved while the
  // switch is on is saved as test data (the server marks it).
  path = withTestData(path);
  if (method !== "GET") {
    try {
      return await load<T>(path, init, true);
    } finally {
      clearApiCache();
    }
  }
  if (init.body || NEVER_KEEP.test(path)) return load<T>(path, init, true);
  const entry = kept.get(path);
  if (entry && Date.now() - entry.at < FRESH_MS) return entry.value as T;
  const running = inFlight.get(path);
  if (running) return running as Promise<T>;
  return load<T>(path, init, true);
}

function load<T>(path: string, init: RequestInit, visible: boolean): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const keep = method === "GET" && !init.body && !NEVER_KEEP.test(path);
  if (visible) track(1);
  const promise = request<T>(path, init)
    .then((value) => {
      if (keep) kept.set(path, { at: Date.now(), value });
      return value;
    })
    .finally(() => {
      if (keep) inFlight.delete(path);
      if (visible) track(-1);
    });
  if (keep) inFlight.set(path, promise);
  return promise;
}

type ListAnswer = { data?: unknown; reports?: { data: unknown[] } };
/** Pages of a list already loaded on a phone; forgotten after any change is saved. */
const grown = new Map<string, unknown>();

/**
 * One page of a list. On a phone lists grow instead of turning pages, so page 3 answers with the records of pages
 * 1 to 3 (the pages already loaded are not asked for again until something is saved).
 */
export async function listApi<T>(path: string): Promise<T> {
  const page = Number(/[?&]page=(\d+)/.exec(path)?.[1] ?? 1);
  if (!isPhone()) return api<T>(path);
  const pages = await Promise.all(
    Array.from({ length: page }, async (_, index) => {
      const one = path.replace(/([?&]page=)\d+/, `$1${index + 1}`);
      const key = withTestData(one);
      // The first page is always asked again when the list starts over.
      if (page > 1 && grown.has(key)) return grown.get(key) as ListAnswer;
      const value = await api<ListAnswer>(one);
      grown.set(key, value);
      return value;
    }),
  );
  const last = pages[page - 1]!;
  if (page === 1) return last as T;
  if (last.reports)
    return {
      ...last,
      reports: { ...last.reports, data: pages.flatMap((one) => one.reports?.data ?? []) },
    } as T;
  return { ...last, data: pages.flatMap((one) => (one.data as unknown[]) ?? []) } as T;
}

async function request<T>(path: string, init: RequestInit): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body && !(init.body instanceof FormData))
    headers.set("Content-Type", "application/json");
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      ...init,
      headers,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    // Status 0: the request never reached the server (offline, DNS, server down).
    throw new ApiError(0, "Cannot reach InternMatch. Check your connection and try again.");
  }
  if (response.status === 204) return undefined as T;
  const json = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      response.status === 419
        ? "Your session expired. Please try again."
        : response.status === 429
          ? "Too many attempts. Please wait a minute and try again."
          : response.status >= 500
            ? "The service is unavailable. Please try again shortly."
            : (json?.message ?? "The request could not be completed.");
    const errors =
      response.status === 422 && json?.errors && typeof json.errors === "object"
        ? (json.errors as Record<string, string[]>)
        : undefined;
    const retryAfter =
      response.status === 429
        ? Number(json?.retry_after ?? response.headers.get("Retry-After") ?? 60) || 60
        : undefined;
    throw new ApiError(response.status, message, errors, retryAfter);
  }
  if (json === null) throw new ApiError(502, "The API returned an unexpected response.");
  return json as T;
}

export async function mutate<T>(path: string, body?: unknown, method = "POST"): Promise<T> {
  const { token } = await api<{ token: string }>("/csrf");
  return api<T>(path, {
    method,
    headers: { "X-CSRF-TOKEN": token },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

export async function upload<T>(path: string, body: FormData): Promise<T> {
  const { token } = await api<{ token: string }>("/csrf");
  return api<T>(path, { method: "POST", headers: { "X-CSRF-TOKEN": token }, body });
}

export async function currentUser(): Promise<SessionUser> {
  return (await api<{ data: SessionUser }>("/session")).data;
}

export async function login(
  email: string,
  password: string,
  remember: boolean,
  test = false,
): Promise<SessionUser> {
  // Test and real accounts are separate worlds; the flag is always sent so an earlier switch state never leaks in.
  const flag = test ? 1 : 0;
  return (
    await mutate<{ data: SessionUser }>(`/login?include_synthetic=${flag}`, {
      email,
      password,
      remember,
      include_synthetic: test,
    })
  ).data;
}

export async function logout(): Promise<void> {
  await mutate<void>("/logout");
}
