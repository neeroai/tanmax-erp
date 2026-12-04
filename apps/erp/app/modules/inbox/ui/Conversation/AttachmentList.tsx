// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { LuFile, LuPaperclip } from "react-icons/lu";
import { path } from "~/utils/path";
import { formatFileSize } from "../../inbox.utils";
import type { InboxAttachmentRow } from "./types";

/** Files of a message as links; an inline image of the mail's own body is left out. */
export default function AttachmentList({
  conversationId,
  attachments
}: {
  conversationId: string;
  attachments: InboxAttachmentRow[];
}) {
  const shown = attachments.filter((a) => !a.contentId);
  if (shown.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-2">
      {shown.map((a) => (
        <li key={a.id}>
          <a
            href={path.to.inboxConversationFile(conversationId, a.id)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs shadow-button-base hover:bg-accent"
          >
            {a.contentType?.startsWith("image/") ? (
              <LuFile aria-hidden />
            ) : (
              <LuPaperclip aria-hidden />
            )}
            <span className="max-w-48 truncate">{a.name}</span>
            <span className="text-muted-foreground tabular-nums">
              {formatFileSize(a.size)}
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}
