import { useSyncExternalStore } from "react";

const QUERY = "(max-width: 767px)";

/** A phone-sized window: pages scroll and lists grow, instead of Previous and Next. */
export function isPhone() {
  return typeof window !== "undefined" && window.matchMedia(QUERY).matches;
}

function watch(changed: () => void) {
  const query = window.matchMedia(QUERY);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
}

export function usePhone() {
  return useSyncExternalStore(watch, isPhone, () => false);
}

const SHORT_TABLET = "(min-width: 768px) and (max-width: 1279px) and (max-height: 949px)";

/** A tablet on its side, or a small window: too narrow for two parts side by side and too short to stack them. */
export function useShortTablet() {
  return useSyncExternalStore(
    (changed) => {
      const query = window.matchMedia(SHORT_TABLET);
      query.addEventListener("change", changed);
      return () => query.removeEventListener("change", changed);
    },
    () => window.matchMedia(SHORT_TABLET).matches,
    () => false,
  );
}

/** The rows of a list to draw: one page of them, or on a phone everything up to that page. */
export function pageRows<T>(items: T[], page: number, perPage: number) {
  return items.slice(isPhone() ? 0 : (page - 1) * perPage, page * perPage);
}
