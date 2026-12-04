// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { IconButton } from "@carbon/react";
import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { LuTrash2 } from "react-icons/lu";
import { DateTime } from "~/components/DateTime";
import EmployeeAvatar from "~/components/EmployeeAvatar";
import type { InboxCase, InboxNote } from "../../types";
import AttachmentList from "./AttachmentList";
import type { InboxAttachmentRow } from "./types";
import { usePersonName } from "./usePersonName";
import { useTicketAction } from "./useTicketAction";

/** An internal note, in amber: the author may delete their own. */
export default function NoteItem({
  note,
  conversationId,
  viewerId,
  noteCase,
  attachments = []
}: {
  note: InboxNote;
  conversationId: string;
  viewerId: string;
  noteCase?: InboxCase;
  attachments?: InboxAttachmentRow[];
}) {
  const { t } = useLingui();
  const action = useTicketAction(conversationId);
  const nameOf = usePersonName();
  if (note.deletedAt) {
    return (
      <article className="rounded-2xl border border-dashed p-3 text-xs text-muted-foreground">
        <Trans>
          Deleted note · {nameOf(note.deletedBy)} ·{" "}
          <DateTime
            value={note.deletedAt}
            variant="relative"
            className="inline"
          />
        </Trans>
      </article>
    );
  }
  const fileCount = attachments.filter((a) => !a.contentId).length;
  return (
    <article className="rounded-2xl border border-warning/20 bg-warning-subtle p-3">
      <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
        <EmployeeAvatar employeeId={note.createdBy} />
        <span>
          <DateTime value={note.createdAt} variant="relative" />
        </span>
        {noteCase?.title && (
          <span className="truncate">· {noteCase.title}</span>
        )}
        {note.createdBy === viewerId && (
          <IconButton
            aria-label={t`Delete note`}
            icon={<LuTrash2 />}
            size="sm"
            variant="ghost"
            className="ml-auto"
            isDisabled={action.isPending}
            onClick={() => action.submit("deleteNote", { noteId: note.id })}
          />
        )}
      </div>
      {note.body ? (
        <p className="whitespace-pre-wrap break-words text-sm">{note.body}</p>
      ) : (
        fileCount > 0 && (
          <p className="text-sm text-muted-foreground">
            {t`${plural(fileCount, { one: "Attached # file.", other: "Attached # files." })}`}
          </p>
        )
      )}
      <AttachmentList
        conversationId={conversationId}
        attachments={attachments}
      />
    </article>
  );
}
