// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useLingui } from "@lingui/react/macro";
import { useSyncExternalStore } from "react";

// The partida fields (details route) and «Guardar» (header) share one status.
export type SaveStatus =
  | { phase: "idle" }
  | { phase: "saving" }
  | { phase: "saved"; at: Date }
  | { phase: "error" };

let current: SaveStatus = { phase: "idle" };
const listeners = new Set<() => void>();

export function setQuoteSaveStatus(status: SaveStatus) {
  current = status;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const IDLE: SaveStatus = { phase: "idle" };

export function useQuoteSaveStatus(): SaveStatus {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => IDLE
  );
}

export const SaveStatusText = ({ status }: { status: SaveStatus }) => {
  const { t } = useLingui();
  if (status.phase === "idle") return null;
  const text =
    status.phase === "saving"
      ? t({ message: "Saving…", context: "quote" })
      : status.phase === "error"
        ? t({ message: "Could not save", context: "quote" })
        : t({
            message: `Saved ${new Intl.DateTimeFormat("es-MX", {
              hour: "2-digit",
              minute: "2-digit",
              hour12: false
            }).format(status.at)}`,
            context: "quote"
          });
  return (
    <span
      role="status"
      className={
        status.phase === "error"
          ? "text-xs text-destructive"
          : "text-xs text-muted-foreground"
      }
    >
      {text}
    </span>
  );
};
