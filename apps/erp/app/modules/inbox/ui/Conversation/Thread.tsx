// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { Button } from "@carbon/react";
import { Trans } from "@lingui/react/macro";
import { useState } from "react";
import {
  buildTimeline,
  isChatChannel,
  THREAD_PAGE,
  windowTimeline
} from "../../inbox.utils";
import type { InboxMessage } from "../../types";
import ChatBubble from "./ChatBubble";
import EmailMessage from "./EmailMessage";
import EventLine from "./EventLine";
import NoteItem from "./NoteItem";
import type { ConversationData } from "./types";
import { useScrollToLast } from "./useScrollToLast";

type ThreadProps = {
  data: ConversationData;
  /** Edit and resend a failed message; without it the button is not shown. */
  onResend?: (message: InboxMessage) => void;
  /** Forward a chat message's files by email; without it the button is not shown. */
  onForwardFiles?: (message: InboxMessage) => void;
};

/**
 * The conversation in time order: messages, internal notes and one-line events.
 * Keyed by conversation: opened rows and the revealed window start over with each one.
 */
export default function Thread(props: ThreadProps) {
  return <ThreadBody key={props.data.conversation.id} {...props} />;
}

function ThreadBody({ data, onResend, onForwardFiles }: ThreadProps) {
  const { conversation, messages, notes, events, cases, attachments, viewer } =
    data;
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [extra, setExtra] = useState(0);
  const timeline = buildTimeline(messages, notes, events);
  const { entries, hidden } = windowTimeline(timeline, THREAD_PAGE + extra);
  const ref = useScrollToLast(conversation.id, timeline.at(-1)?.id);
  const canWrite = viewer.canWrite;
  const revealed = Math.min(hidden, THREAD_PAGE);
  const latestMessageId = messages.at(-1)?.id;
  const chat = isChatChannel(conversation.channel);

  return (
    <div ref={ref} className="space-y-3 p-4">
      {hidden > 0 && (
        <div className="text-center">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setExtra((n) => n + THREAD_PAGE)}
          >
            <Trans>Show {revealed} earlier messages</Trans>
          </Button>
        </div>
      )}
      {entries.map((entry) => {
        if (entry.kind === "event")
          return <EventLine key={`e-${entry.id}`} event={entry.item} />;
        if (entry.kind === "note") {
          return (
            <NoteItem
              key={`n-${entry.id}`}
              note={entry.item}
              conversationId={conversation.id}
              viewerId={viewer.userId}
              noteCase={cases.find((c) => c.id === entry.item.caseId)}
              attachments={attachments.filter(
                (a) => a.noteId === entry.item.id
              )}
            />
          );
        }
        const message = entry.item;
        const files = attachments.filter((a) => a.messageId === message.id);
        if (chat) {
          return (
            <ChatBubble
              key={`m-${message.id}`}
              message={message}
              attachments={files}
              channel={conversation.channel}
              conversationId={conversation.id}
              viewerId={viewer.userId}
              canWrite={canWrite}
              onResend={onResend}
              onForwardFiles={onForwardFiles}
            />
          );
        }
        return (
          <EmailMessage
            key={`m-${message.id}`}
            message={message}
            attachments={files}
            conversationId={conversation.id}
            viewerId={viewer.userId}
            canWrite={canWrite}
            onResend={onResend}
            open={
              message.deliveryStatus === "Failed" ||
              (toggled[message.id] ?? message.id === latestMessageId)
            }
            onToggle={() =>
              setToggled((s) => ({
                ...s,
                [message.id]: !(s[message.id] ?? message.id === latestMessageId)
              }))
            }
          />
        );
      })}
    </div>
  );
}
