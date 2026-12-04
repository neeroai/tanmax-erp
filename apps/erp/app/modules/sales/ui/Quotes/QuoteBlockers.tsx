// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useLingui } from "@lingui/react/macro";
import { LuTriangleAlert } from "react-icons/lu";
import type { QuoteBlocker } from "../../quotes.tanmax.bloqueos";

/** What stops «Aprobar», listed above it (COT-D2). Nothing when none. */
export default function QuoteBlockers({
  blockers
}: {
  blockers: readonly QuoteBlocker[];
}) {
  const { t } = useLingui();
  if (blockers.length === 0) return null;
  const text = (blocker: QuoteBlocker) => {
    const positions = blocker.positions.join(", ");
    switch (blocker.id) {
      case "no-lines":
        return t({ message: "Add at least one partida.", context: "quote" });
      case "no-price":
        return t({
          message: `Partida ${positions} has no price or a price of 0. Set it in the catalogue.`,
          context: "quote"
        });
      case "no-quantity":
        return t({
          message: `Partida ${positions} has no quantity.`,
          context: "quote"
        });
    }
  };
  return (
    <ul
      role="alert"
      className="flex flex-col gap-1 rounded-md border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive"
    >
      {blockers.map((blocker) => (
        <li key={blocker.id} className="flex items-start gap-1">
          <LuTriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>{text(blocker)}</span>
        </li>
      ))}
    </ul>
  );
}
