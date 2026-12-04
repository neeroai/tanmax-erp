// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { serviceErrorMessage, useAction } from "@carbon/query";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  toast
} from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { useState } from "react";
import { usePermissions } from "~/hooks";
import { usePeople } from "~/stores";
import { path } from "~/utils/path";
import type { AssignmentRule } from "../../inbox.service";

const NONE = "";

/** Who receives the new conversations of each case type, edited as one table and saved in one request. */
export default function AssignmentRules({
  rules,
  fallbackAssignee
}: {
  rules: AssignmentRule[];
  fallbackAssignee: string | null;
}) {
  const { t } = useLingui();
  const permissions = usePermissions();
  const canEdit =
    permissions.has({ "inbox.direction": "Edit" }) ||
    permissions.has({ "inbox.settings": "Edit" });
  const [people] = usePeople();
  // Only what the person changed; the rest reads from the loader.
  const [edits, setEdits] = useState<Record<string, string>>({});
  const valueOf = (r: AssignmentRule) =>
    edits[r.caseTypeId] ?? r.assignee ?? NONE;
  const action = useAction<{ success?: boolean }>({
    onSuccess: () => {
      setEdits({});
      toast.success(t`Rules saved. They apply to new conversations.`);
    },
    onError: (result) =>
      toast.error(
        serviceErrorMessage(result) ?? t`The rules could not be saved`
      )
  });
  const changes = rules.flatMap((r) => {
    const now = valueOf(r);
    return now === (r.assignee ?? NONE)
      ? []
      : [{ caseTypeId: r.caseTypeId, assignee: now === NONE ? null : now }];
  });
  const fallbackName = people.find((p) => p.id === fallbackAssignee)?.name;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t`Assignment rules`}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          {fallbackName
            ? t`Apply to new conversations; they never change one somebody already owns. With no owner set, a conversation goes to the default owner: ${fallbackName}.`
            : t`Apply to new conversations; they never change one somebody already owns. With no owner set, a conversation stays unassigned until the default owner is chosen in General.`}
        </p>
        <ul className="divide-y">
          {rules.map((r) => (
            <li
              key={r.caseTypeId}
              className="grid gap-2 py-2 text-sm md:grid-cols-[minmax(0,1fr)_16rem_7rem] md:items-center md:gap-4"
            >
              <label
                htmlFor={`owner-${r.caseTypeId}`}
                className="flex min-w-0 items-center gap-2"
              >
                <span className="truncate font-medium">{r.name}</span>
                {!r.active && <Badge variant="yellow">{t`Inactive`}</Badge>}
              </label>
              <select
                id={`owner-${r.caseTypeId}`}
                value={valueOf(r)}
                disabled={!canEdit || action.isPending}
                onChange={(event) => {
                  const next = event.target.value;
                  setEdits((m) => ({ ...m, [r.caseTypeId]: next }));
                }}
                className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm"
              >
                <option value={NONE}>{t`No owner (default owner)`}</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <span className="text-xs tabular-nums text-muted-foreground md:text-right">
                {t`Last 30 days: ${r.cases30}`}
              </span>
            </li>
          ))}
          {rules.length === 0 && (
            <li className="py-2 text-sm text-muted-foreground">
              {t`No case types yet. Add them in Case types.`}
            </li>
          )}
        </ul>
        {canEdit && (
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              disabled={changes.length === 0 || action.isPending}
              onClick={() => setEdits({})}
            >
              {t`Cancel`}
            </Button>
            <Button
              disabled={changes.length === 0}
              isLoading={action.isPending}
              onClick={() =>
                action.submit(
                  { changes },
                  {
                    method: "post",
                    action: path.to.inboxAssignmentRules,
                    encType: "application/json"
                  }
                )
              }
            >
              {t`Save rules`}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
