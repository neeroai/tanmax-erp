// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { Button } from "@carbon/react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useMemo, useState } from "react";
import { LuChevronDown } from "react-icons/lu";
import { DateTime } from "~/components/DateTime";
import { path } from "~/utils/path";
import {
  estimateMailHeight,
  hasRemoteImages,
  splitQuoted
} from "../../inbox.utils";
import type { InboxMessage } from "../../types";
import ChannelGlyph from "../List/ChannelGlyph";
import AttachmentList from "./AttachmentList";
import DeliveryState from "./DeliveryState";
import type { InboxAttachmentRow } from "./types";

/** One email of the thread: a header that opens and closes the body, which is a sandboxed frame for HTML. */
export default function EmailMessage({
  message,
  attachments,
  conversationId,
  viewerId,
  open,
  onToggle,
  canWrite,
  onResend
}: {
  message: InboxMessage;
  attachments: InboxAttachmentRow[];
  conversationId: string;
  viewerId: string;
  open: boolean;
  onToggle: () => void;
  canWrite?: boolean;
  onResend?: (message: InboxMessage) => void;
}) {
  const { t } = useLingui();
  const [images, setImages] = useState(false);
  const [quotedOpen, setQuotedOpen] = useState(false);
  const outbound = message.direction === "Outbound";
  const who =
    message.fromName || message.fromAddress || (outbound ? t`Us` : t`Unknown`);
  const preview = (message.bodyText ?? "").replace(/\s+/g, " ").slice(0, 120);
  const from = [message.fromName, message.fromAddress]
    .filter(Boolean)
    .join(" · ");
  const to = message.toAddresses.join(", ");
  const cc = message.ccAddresses.join(", ");
  const htmlUrl = path.to.inboxConversationHtml(conversationId, message.id);
  const remoteImages = useMemo(
    () => hasRemoteImages(message.bodyHtml),
    [message.bodyHtml]
  );
  const split = useMemo(
    () => splitQuoted(message.bodyText ?? ""),
    [message.bodyText]
  );

  return (
    <article className="rounded-2xl bg-card shadow-button-base">
      <div className="flex items-start gap-2 p-3">
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="flex min-w-0 flex-1 items-start gap-2 text-left"
        >
          <LuChevronDown
            aria-hidden
            className={
              open ? "mt-1 size-4 shrink-0" : "mt-1 size-4 shrink-0 -rotate-90"
            }
          />
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline gap-2">
              <ChannelGlyph channel="Email" />
              <span className="truncate text-sm font-medium">{who}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                <DateTime value={message.receivedAt} variant="relative" />
              </span>
            </span>
            {open ? (
              <span className="block space-y-0.5 text-xs text-muted-foreground">
                <span className="block break-words">
                  <Trans>From: {from || who}</Trans>
                </span>
                {to && (
                  <span className="block break-words">
                    <Trans>To: {to}</Trans>
                  </span>
                )}
                {cc && (
                  <span className="block break-words">
                    <Trans>Cc: {cc}</Trans>
                  </span>
                )}
              </span>
            ) : (
              <span className="block truncate text-xs text-muted-foreground">
                {preview}
              </span>
            )}
          </span>
        </button>
        <DeliveryState
          message={message}
          conversationId={conversationId}
          viewerId={viewerId}
          canWrite={canWrite}
          onResend={onResend}
        />
      </div>
      {open && (
        <div className="space-y-3 border-t p-3">
          {message.bodyHtml ? (
            <div>
              <div className="mb-1 flex items-center gap-3 text-xs">
                {remoteImages && !images && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setImages(true)}
                  >
                    <Trans>Show images</Trans>
                  </Button>
                )}
                <a
                  href={htmlUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-muted-foreground hover:text-foreground"
                >
                  <Trans>Open in full</Trans>
                </a>
              </div>
              <iframe
                title={t`Message from ${who}`}
                src={images ? `${htmlUrl}?images=1` : htmlUrl}
                sandbox="allow-popups allow-popups-to-escape-sandbox"
                referrerPolicy="no-referrer"
                loading="lazy"
                style={{
                  height: estimateMailHeight(
                    message.bodyText ||
                      message.bodyHtml.replace(
                        /<style[\s\S]*?<\/style>|<[^>]+>/gi,
                        " "
                      )
                  )
                }}
                className="w-full rounded-lg bg-white"
              />
            </div>
          ) : (
            <div>
              <p className="whitespace-pre-wrap break-words text-sm">
                {split.body}
              </p>
              {split.quoted && (
                <>
                  <button
                    type="button"
                    aria-expanded={quotedOpen}
                    className="mt-1 text-xs text-muted-foreground hover:text-foreground"
                    onClick={() => setQuotedOpen((v) => !v)}
                  >
                    {quotedOpen ? (
                      <Trans>Hide quoted text</Trans>
                    ) : (
                      <Trans>Show quoted text</Trans>
                    )}
                  </button>
                  {quotedOpen && (
                    <p className="mt-1 whitespace-pre-wrap break-words border-l-2 pl-2 text-sm text-muted-foreground">
                      {split.quoted}
                    </p>
                  )}
                </>
              )}
            </div>
          )}
          <AttachmentList
            conversationId={conversationId}
            attachments={attachments}
          />
        </div>
      )}
    </article>
  );
}
