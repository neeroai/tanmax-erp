// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useLingui } from "@lingui/react/macro";
import { DateTime } from "~/components/DateTime";
import { useDateFormatter } from "~/hooks";
import type { InboxEvent } from "../../types";
import { useCaseStatusLabels, useCounterpartyLabels } from "./useInboxLabels";
import { usePersonName } from "./usePersonName";

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

/** One muted line of the thread: who did what, and when. */
export default function EventLine({ event }: { event: InboxEvent }) {
  const { t } = useLingui();
  const { formatDate } = useDateFormatter();
  const nameOf = usePersonName();
  const statuses: Record<string, string> = useCaseStatusLabels();
  const counterparties: Record<string, string> = useCounterpartyLabels();
  const statusName = (key: string | null) =>
    key ? (statuses[key] ?? key) : "";
  const counterpartyName = (key: string) => counterparties[key] ?? key;
  const data = (event.data ?? {}) as Record<string, unknown>;
  const actor = nameOf(event.createdBy);
  const to = text(data.to);
  const note = text(data.note);
  const reason = text(data.reason);

  let line: string;
  switch (event.type) {
    case "Assigned":
      line = to
        ? t`${actor} assigned to ${nameOf(to)}`
        : t`${actor} unassigned the ticket`;
      break;
    case "Transferred":
      line = t`${actor} transferred to ${nameOf(to)}`;
      if (note) line = t`${line}: ${note}`;
      break;
    case "Closed":
      line = t`${actor} closed the ticket`;
      break;
    case "Reopened":
      line =
        event.createdBy === "system"
          ? t`Reopened by the customer`
          : t`Reopened by ${actor}`;
      break;
    case "CloseProposed":
      line = note ? t`Close proposed: ${note}` : t`${actor} proposed closing`;
      break;
    case "CloseReturned":
      line = reason
        ? t`${actor} returned the close proposal: ${reason}`
        : t`${actor} withdrew the close proposal`;
      break;
    case "Spam":
      line = t`${actor} marked it as spam`;
      break;
    case "NotSpam":
      line = t`${actor} took it out of spam`;
      break;
    case "AttendedBy":
      line =
        to === "Agent"
          ? t`${actor} handed it to the agent`
          : t`${actor} took it from the agent`;
      break;
    case "FollowUp":
      line = to
        ? t`${actor} set the follow-up to ${formatDate(to)}`
        : t`${actor} cleared the follow-up`;
      break;
    case "CaseOpened":
      line = t`${actor} opened the case ${text(data.title) ?? ""}`;
      break;
    case "CaseStatus":
      line = t`${actor} moved a case to ${statusName(to)}`;
      break;
    case "CaseType":
      line = t`${actor} changed the type of a case`;
      break;
    case "CaseMerged":
      line = t`${actor} merged a case into another`;
      break;
    case "CaseDiscarded":
      line = reason
        ? t`${actor} discarded a case: ${reason}`
        : t`${actor} discarded a case`;
      break;
    case "Counterparty":
      line = to
        ? t`${actor} set the counterparty to ${counterpartyName(to)}`
        : t`${actor} cleared the counterparty`;
      break;
    case "CustomerLinked":
      line = to
        ? t`${actor} linked a customer`
        : t`${actor} unlinked the customer`;
      break;
    default:
      line = actor;
  }

  return (
    <p className="text-center text-xs text-muted-foreground">
      {line} ·{" "}
      <DateTime value={event.createdAt} variant="relative" className="inline" />
    </p>
  );
}
