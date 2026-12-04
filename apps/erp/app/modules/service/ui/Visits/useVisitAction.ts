// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useRevalidator } from "@carbon/query";
import { useLingui } from "@lingui/react/macro";
import { useEffect, useRef, useState } from "react";
import { useFetcher } from "react-router";
import { type VisitActionResult, visitRefusal } from "../../service.visits";

/**
 * A fetcher of one visit action and the words of its refusal. A refused action
 * reloads the page, so a stale visit shows what is true now.
 */
export function useVisitAction(onDone?: () => void) {
  const { t } = useLingui();
  const fetcher = useFetcher<VisitActionResult>();
  const revalidator = useRevalidator();
  const handled = useRef<unknown>(null);
  const [processed, setProcessed] = useState<unknown>(null);

  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    if (handled.current === fetcher.data) return;
    handled.current = fetcher.data;
    setProcessed(fetcher.data);
    if (fetcher.data.ok) onDone?.();
    else revalidator.revalidate();
  }, [fetcher.state, fetcher.data, onDone, revalidator]);

  const result = fetcher.data;
  const refusal =
    !result || result.ok
      ? null
      : result.code
        ? t(visitRefusal[result.code])
        : t({
            message: "The action could not be completed",
            context: "visit"
          });
  return {
    fetcher,
    isSubmitting:
      fetcher.state !== "idle" ||
      (!!fetcher.data && processed !== fetcher.data),
    refusal
  };
}
