// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { Button } from "@carbon/react";
import { useFetcher } from "react-router";

/** A one-button form on a list row: posts `fields` to `action` and stays busy while it runs. */
export default function RowAction({
  action,
  fields,
  label,
  variant = "secondary"
}: {
  action: string;
  fields: Record<string, string>;
  label: string;
  variant?: "secondary" | "destructive";
}) {
  const fetcher = useFetcher();
  return (
    <fetcher.Form method="post" action={action}>
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <Button
        type="submit"
        size="sm"
        variant={variant}
        isLoading={fetcher.state !== "idle"}
      >
        {label}
      </Button>
    </fetcher.Form>
  );
}
