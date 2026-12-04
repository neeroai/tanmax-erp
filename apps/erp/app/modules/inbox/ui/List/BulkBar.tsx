// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { Button, IconButton } from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { LuBan, LuCheck, LuMailOpen, LuUserPlus, LuX } from "react-icons/lu";
import type { ConversationRow } from "../../inbox.service";

/** The rows each bulk action applies to; the server still decides what it does to them. */
export function eligibleFor(
  rows: ConversationRow[],
  options?: {
    canWrite?: boolean;
    canClose?: (row: ConversationRow) => boolean;
  }
) {
  const canWrite = options?.canWrite ?? true;
  const canCloseRow = options?.canClose ?? (() => true);
  return {
    assign: canWrite ? rows.filter((row) => row.status === "Open") : [],
    close: canWrite
      ? rows.filter((row) => row.status === "Open" && canCloseRow(row))
      : [],
    spam: canWrite ? rows.filter((row) => !row.isSpam) : [],
    read: rows.filter((row) => row.unread)
  };
}

/** What can be done to the selected conversations, with how many each action applies to. */
export default function BulkBar({
  rows,
  canWrite = true,
  canClose,
  isPending,
  onAssign,
  onClose,
  onSpam,
  onRead,
  onClear
}: {
  rows: ConversationRow[];
  canWrite?: boolean;
  canClose?: (row: ConversationRow) => boolean;
  isPending: boolean;
  onAssign: (ids: string[]) => void;
  onClose: (ids: string[]) => void;
  onSpam: (ids: string[]) => void;
  onRead: (ids: string[]) => void;
  onClear: () => void;
}) {
  const { t } = useLingui();
  const eligible = eligibleFor(rows, { canWrite, canClose });
  const ids = (list: ConversationRow[]) => list.map((row) => row.id);
  return (
    <div
      role="toolbar"
      aria-label={t`Actions on the selection`}
      className="flex shrink-0 flex-wrap items-center gap-1.5 border-b bg-muted/50 px-2 py-1.5"
    >
      <IconButton
        aria-label={t`Clear the selection`}
        icon={<LuX />}
        variant="ghost"
        size="sm"
        onClick={onClear}
      />
      <span className="mr-1 text-sm font-medium">
        {t`${rows.length} selected`}
      </span>
      {canWrite ? (
        <>
          <Button
            size="sm"
            variant="secondary"
            leftIcon={<LuUserPlus />}
            isDisabled={isPending || eligible.assign.length === 0}
            onClick={() => onAssign(ids(eligible.assign))}
          >
            {t`Assign to…`}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            leftIcon={<LuCheck />}
            isDisabled={isPending || eligible.close.length === 0}
            onClick={() => onClose(ids(eligible.close))}
          >
            {t`Close (${eligible.close.length})`}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            leftIcon={<LuBan />}
            isDisabled={isPending || eligible.spam.length === 0}
            onClick={() => onSpam(ids(eligible.spam))}
          >
            {t`Spam (${eligible.spam.length})`}
          </Button>
        </>
      ) : null}
      <Button
        size="sm"
        variant="secondary"
        leftIcon={<LuMailOpen />}
        isDisabled={isPending || eligible.read.length === 0}
        onClick={() => onRead(ids(eligible.read))}
      >
        {t`Read (${eligible.read.length})`}
      </Button>
    </div>
  );
}
