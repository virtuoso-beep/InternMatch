import { useEffect, useRef, useState } from "react";
import { listApi, quietApi } from "./api";

/**
 * Loads a list page and remembers the answer for this browser tab, so going back to a tab, filter or page
 * you have already seen shows it at once (then quietly refreshes it). While a new answer is on its way the
 * previous one stays on screen and `loading` is true, so the page can dim the list instead of jumping.
 * Only the newest request wins: a slower, older answer never replaces a newer one.
 */
const cache = new Map<string, unknown>();

export function clearListCache(prefix = "") {
  for (const key of cache.keys()) if (key.startsWith(prefix)) cache.delete(key);
}

/** Load a URL into the cache in the background (for tabs the user is likely to open next). */
export function prefetchList(url: string) {
  if (cache.has(url)) return;
  void quietApi(url)
    .then((value) => cache.set(url, value))
    .catch(() => undefined);
}

export function useListQuery<T>(url: string | null, revision = 0) {
  const [data, setData] = useState<T | null>(() => (url ? ((cache.get(url) as T) ?? null) : null));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const latest = useRef(0);
  const lastRevision = useRef(revision);
  useEffect(() => {
    if (!url) return;
    const ticket = ++latest.current;
    // A refresh (revision changed) must not show the remembered answer as if it were new.
    if (revision !== lastRevision.current) {
      lastRevision.current = revision;
      // Something changed (a review, an upload): forget every remembered page of this list.
      clearListCache(url.split("?")[0]);
    }
    const remembered = cache.get(url) as T | undefined;
    if (remembered) setData(remembered);
    setLoading(true);
    setError("");
    listApi<T>(url)
      .then((value) => {
        cache.set(url, value);
        if (ticket === latest.current) setData(value);
      })
      .catch((cause: Error) => {
        if (ticket === latest.current) setError(cause.message);
      })
      .finally(() => {
        if (ticket === latest.current) setLoading(false);
      });
  }, [url, revision]);
  return { data, loading, error };
}
