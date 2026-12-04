// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useEffect, useRef } from "react";
import { hiddenTabTitle } from "../../inbox.utils";

/**
 * While the tab is in the background, its title counts the new messages that
 * arrived ("(2) Inbox"); coming back takes the count away. Realtime reloads the
 * list, so a later `newest` is what says that something arrived.
 */
export function useHiddenTabNotice(newest: string) {
  const seen = useRef(newest);
  const changes = useRef(0);

  useEffect(() => {
    const arrived = newest > seen.current;
    seen.current = newest;
    if (!arrived || document.visibilityState !== "hidden") return;
    changes.current += 1;
    document.title = hiddenTabTitle(document.title, changes.current);
  }, [newest]);

  useEffect(() => {
    const clear = () => {
      if (document.visibilityState !== "visible") return;
      changes.current = 0;
      document.title = hiddenTabTitle(document.title, 0);
    };
    document.addEventListener("visibilitychange", clear);
    return () => document.removeEventListener("visibilitychange", clear);
  }, []);
}
