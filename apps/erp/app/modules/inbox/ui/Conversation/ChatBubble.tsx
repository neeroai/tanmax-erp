// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { Button, cn } from "@carbon/react";
import { Trans } from "@lingui/react/macro";
import { LuFile } from "react-icons/lu";
import { DateTime } from "~/components/DateTime";
import EmployeeAvatar from "~/components/EmployeeAvatar";
import { path } from "~/utils/path";
import type { InboxChannel } from "../../inbox.utils";
import type { InboxMessage } from "../../types";
import ChannelGlyph from "../List/ChannelGlyph";
import DeliveryState from "./DeliveryState";
import type { InboxAttachmentRow } from "./types";

/** One chat message as a chat bubble, with its media and the transcript under a voice note. */
export default function ChatBubble({
  message,
  attachments,
  channel,
  conversationId,
  viewerId,
  canWrite,
  onResend,
  onForwardFiles
}: {
  message: InboxMessage;
  attachments: InboxAttachmentRow[];
  channel: InboxChannel;
  conversationId: string;
  viewerId: string;
  canWrite?: boolean;
  onResend?: (message: InboxMessage) => void;
  onForwardFiles?: (message: InboxMessage) => void;
}) {
  const outbound = message.direction === "Outbound";
  const agent = outbound && message.byAgent;
  return (
    <div className={cn("flex", outbound ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[80%] space-y-2 rounded-2xl px-3 py-2 text-sm shadow-button-base",
          agent
            ? "border border-dashed border-primary/40 bg-accent"
            : outbound
              ? "bg-primary/10"
              : "bg-card"
        )}
      >
        {attachments.map((a) => {
          if (!a.storagePath) {
            return (
              <p
                key={a.id}
                className="flex items-center gap-1.5 text-xs text-muted-foreground"
              >
                <LuFile aria-hidden />
                <Trans>{a.name} · the file could not be kept</Trans>
              </p>
            );
          }
          const url = path.to.inboxConversationFile(conversationId, a.id);
          if (a.contentType?.startsWith("image/")) {
            return (
              <a key={a.id} href={url} target="_blank" rel="noreferrer">
                <img
                  src={url}
                  alt={a.name}
                  loading="lazy"
                  className="max-h-64 rounded-lg"
                />
              </a>
            );
          }
          if (a.contentType?.startsWith("audio/")) {
            return (
              <div key={a.id} className="space-y-1">
                <audio
                  controls
                  preload="none"
                  src={url}
                  className="max-w-full"
                />
                {a.transcript && (
                  <p className="text-xs italic text-muted-foreground">
                    {a.transcript}
                  </p>
                )}
              </div>
            );
          }
          return (
            <a
              key={a.id}
              href={url}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1.5 text-xs underline"
            >
              <LuFile aria-hidden />
              {a.name}
            </a>
          );
        })}
        {message.bodyText && (
          <p className="whitespace-pre-wrap break-words">{message.bodyText}</p>
        )}
        {canWrite !== false &&
          onForwardFiles &&
          attachments.some((a) => a.storagePath) && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onForwardFiles(message)}
            >
              <Trans>Forward by email</Trans>
            </Button>
          )}
        <div className="flex items-center justify-end gap-2 text-xs text-muted-foreground">
          <ChannelGlyph channel={channel} />
          {agent ? (
            <span className="font-medium">
              <Trans>AI agent</Trans>
            </span>
          ) : (
            outbound &&
            message.sentBy && (
              <EmployeeAvatar employeeId={message.sentBy} size="xs" />
            )
          )}
          <DateTime value={message.receivedAt} variant="time" />
          <DeliveryState
            message={message}
            conversationId={conversationId}
            viewerId={viewerId}
            canWrite={canWrite}
            onResend={onResend}
          />
        </div>
      </div>
    </div>
  );
}
