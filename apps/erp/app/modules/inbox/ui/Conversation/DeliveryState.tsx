// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { Badge, Button } from "@carbon/react";
import { Trans, useLingui } from "@lingui/react/macro";
import { secondsUntil } from "../../inbox.utils";
import type { InboxMessage } from "../../types";
import { useNowIso } from "./useNowIso";
import { useTicketUndo } from "./useTicketUndo";

/** The state of an outbound message: scheduled with a countdown and «Undo», sending, sent, failed or undone. */
export default function DeliveryState({
  message,
  conversationId,
  viewerId,
  canWrite = false,
  onResend
}: {
  message: InboxMessage;
  conversationId: string;
  viewerId: string;
  /** The viewer may write in this inbox (needed to offer «Edit and resend»). */
  canWrite?: boolean;
  onResend?: (message: InboxMessage) => void;
}) {
  const { t } = useLingui();
  const scheduled = message.deliveryStatus === "Scheduled";
  const nowIso = useNowIso(scheduled ? 1000 : null);
  const undo = useTicketUndo(conversationId);
  if (message.direction !== "Outbound" || !message.deliveryStatus) return null;

  switch (message.deliveryStatus) {
    case "Scheduled": {
      const seconds = message.sendAt ? secondsUntil(message.sendAt, nowIso) : 0;
      return (
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          <Badge variant="yellow">
            {seconds > 0 ? t`Scheduled · ${seconds} s` : t`Scheduled`}
          </Badge>
          {message.sentBy === viewerId && (
            <Button
              size="sm"
              variant="secondary"
              isLoading={undo.isPending}
              onClick={() => undo.submit(message.id)}
            >
              <Trans>Undo</Trans>
            </Button>
          )}
        </span>
      );
    }
    case "Sending":
      return <Badge variant="blue">{t`Sending`}</Badge>;
    case "Sent":
      return <Badge variant="green">{t`Sent`}</Badge>;
    case "Cancelled":
      return <Badge variant="gray">{t`Undone`}</Badge>;
    case "Failed":
      return (
        <span className="flex items-center gap-2 text-xs text-destructive">
          <Badge variant="red">{t`Failed`}</Badge>
          {message.deliveryError}
          {canWrite && onResend && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onResend(message)}
            >
              <Trans>Edit and resend</Trans>
            </Button>
          )}
        </span>
      );
    default:
      return null;
  }
}
