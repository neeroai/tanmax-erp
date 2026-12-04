// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useEffect, useState } from "react";
import { path } from "~/utils/path";

/** Renewed well inside the 5 minutes the lock lasts. */
const RENEW_MS = 2 * 60 * 1000;

/**
 * Holds the quote while it is open and visible. Answers the id of the other
 * person who holds it, or null when this person may edit.
 */
export function useQuoteLock(quoteId: string, enabled: boolean) {
  const [heldBy, setHeldBy] = useState<string | null>(null);

  useEffect(() => {
    setHeldBy(null);
    if (!enabled) return;
    let alive = true;
    const claim = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const response = await fetch(path.to.quoteLock(quoteId), {
          method: "POST"
        });
        if (!response.ok) return;
        const result: { holder: string | null; mine: boolean } =
          await response.json();
        if (alive) setHeldBy(result.mine ? null : result.holder);
      } catch {
        // Offline: the save itself is refused if somebody else holds it.
      }
    };
    void claim();
    const timer = setInterval(() => void claim(), RENEW_MS);
    document.addEventListener("visibilitychange", claim);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", claim);
    };
  }, [quoteId, enabled]);

  return heldBy;
}
