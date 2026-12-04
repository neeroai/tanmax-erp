// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useRevalidator } from "@carbon/query";
import { useLingui } from "@lingui/react/macro";
import { useEffect, useRef, useState } from "react";
import { useFetcher } from "react-router";
import type { OrderActionResult } from "../../orders.tanmax.historial";
import { orderRefusal } from "../../orders.tanmax.reglas";

/**
 * A fetcher of one order action and the words of its refusal. A refused action
 * reloads the record, so a stale version or a frozen order shows what is true
 * now; `onDone` runs once when the action succeeded.
 */
export function useOrderAction(onDone?: () => void) {
  const { t } = useLingui();
  const fetcher = useFetcher<OrderActionResult>();
  const revalidator = useRevalidator();
  const handled = useRef<unknown>(null);
  // Counts refusals: a field keyed on it goes back to the stored value.
  const [refusals, setRefusals] = useState(0);

  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    if (handled.current === fetcher.data) return;
    handled.current = fetcher.data;
    if (fetcher.data.ok) onDone?.();
    else {
      setRefusals((count) => count + 1);
      revalidator.revalidate();
    }
  }, [fetcher.state, fetcher.data, onDone, revalidator]);

  const result = fetcher.data;
  const refusal = (): string | null => {
    if (!result || result.ok) return null;
    if (result.code) return t(orderRefusal[result.code]);
    switch (result.reason) {
      case "amount":
        return t({
          message: "Type an amount above zero, with up to two decimals",
          context: "order"
        });
      case "date":
        return t({ message: "Pick the payment date", context: "order" });
      case "notes":
        return t({ message: "A reason is required", context: "order" });
      case "file":
        switch (result.detail) {
          case "The receipt is empty":
            return t({ message: "The receipt is empty", context: "order" });
          case "The receipt is larger than 4 MB":
            return t({
              message: "The receipt is larger than 4 MB",
              context: "order"
            });
          case "The receipt must be a PDF or an image":
            return t({
              message: "The receipt must be a PDF or an image",
              context: "order"
            });
          default:
            return t({
              message: "The receipt could not be saved",
              context: "order"
            });
        }
      case "edit":
        return t({
          message: "That change is not valid",
          context: "order"
        });
      default:
        return t({
          message: "The action could not be completed",
          context: "order"
        });
    }
  };

  return {
    fetcher,
    refusals,
    busy: fetcher.state !== "idle",
    refusal: refusal()
  };
}
