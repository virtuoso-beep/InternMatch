import { useCallback, useEffect, useState } from "react";
import { setIncludeTestData } from "@/lib/api";
import { clearListCache } from "@/lib/listQuery";
import { SYNTHETIC_ROLES } from "@/lib/synthetic";
import { useSessionUser } from "./SessionGuard";

/*
 * "Include test data" is one setting for the whole app: turn it on once and every page shows test data,
 * also after a reload, until you turn it off. It is remembered per account in this browser only (it is a
 * viewing preference, never stored on the server), and pages already open follow the change at once.
 */
const EVENT = "internmatch:include-test-data";
const keyFor = (userId: number) => `internmatch.includeTestData.${userId}`;
// Used when the browser blocks storage, so the choice still holds across pages until the tab closes.
const memory = new Map<number, boolean>();

function read(userId: number): boolean {
  try {
    return window.localStorage.getItem(keyFor(userId)) === "1";
  } catch {
    return memory.get(userId) ?? false;
  }
}

export function useIncludeSynthetic(): [boolean, (value: boolean) => void] {
  const user = useSessionUser();
  const allowed = SYNTHETIC_ROLES.includes(user.role);
  const [value, setValue] = useState(() => {
    const on = typeof window !== "undefined" && allowed && read(user.id);
    // Set during render so the very first requests of every page already follow the switch.
    setIncludeTestData(on);
    return on;
  });
  useEffect(() => {
    const sync = () => {
      const on = allowed && read(user.id);
      setIncludeTestData(on);
      setValue(on);
    };
    sync();
    window.addEventListener(EVENT, sync);
    // Another tab of the same browser changed it.
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [user.id, allowed]);
  const update = useCallback(
    (next: boolean) => {
      // Lists remembered for quick tabs were loaded with the old setting.
      clearListCache();
      setIncludeTestData(next);
      setValue(next);
      memory.set(user.id, next);
      try {
        if (next) window.localStorage.setItem(keyFor(user.id), "1");
        else window.localStorage.removeItem(keyFor(user.id));
      } catch {
        // Storage blocked (private window): the choice still applies until the page is closed.
      }
      window.dispatchEvent(new Event(EVENT));
    },
    [user.id],
  );
  return [value, update];
}
