// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { cn } from "@carbon/react";
import { useLingui } from "@lingui/react/macro";

/** How many days of vigencia are left (COT-C14); nothing once it is over. */
export default function QuoteDaysLeft({
  days
}: {
  days: number | null | undefined;
}) {
  const { t } = useLingui();
  if (days == null || days < 0) return null;
  return (
    <span
      className={cn(
        "whitespace-nowrap text-xs",
        days <= 3 ? "font-medium text-amber-800" : "text-muted-foreground"
      )}
    >
      {days === 0
        ? t({ message: "Last day", context: "quote" })
        : days === 1
          ? t({ message: "1 day left", context: "quote" })
          : t({ message: `${days} days left`, context: "quote" })}
    </span>
  );
}
