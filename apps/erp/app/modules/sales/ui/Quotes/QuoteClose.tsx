// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { formatDate } from "@carbon/utils";
import { useLingui } from "@lingui/react/macro";
import type { QuoteListAggregate } from "../../quotes.tanmax";

/** The expected close date with its mark, and «Received» (PED-I4, PED-I5). */
export default function QuoteClose({ tmx }: { tmx?: QuoteListAggregate }) {
  const { t } = useLingui();
  if (!tmx?.cierre && !tmx?.recibida) return null;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1 text-xs">
      {tmx.recibida ? (
        <span className="rounded-full bg-emerald-100 px-1.5 py-0.5 font-medium text-emerald-800">
          {t({ message: "Received", context: "quote" })}
        </span>
      ) : null}
      {tmx.cierre ? (
        <span className="text-muted-foreground">
          {formatDate(tmx.cierre, undefined, "es-MX")}
        </span>
      ) : null}
      {tmx.marca === "soon" ? (
        <span className="rounded-full bg-amber-100 px-1.5 py-0.5 font-medium text-amber-800">
          {t({ message: "Closes soon", context: "quote" })}
        </span>
      ) : null}
      {tmx.marca === "past" ? (
        <span className="rounded-full bg-destructive/10 px-1.5 py-0.5 font-medium text-destructive">
          {t({ message: "Close date passed", context: "quote" })}
        </span>
      ) : null}
    </span>
  );
}
