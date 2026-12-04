// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { serviceErrorMessage, useAction } from "@carbon/query";
import { toast } from "@carbon/react";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useCallback, useRef } from "react";
import { useUser } from "~/hooks";
import { path } from "~/utils/path";

export type BulkIntent =
  | "assign"
  | "take"
  | "close"
  | "spam"
  | "notSpam"
  | "restore"
  | "read";

/** How long the toast that offers the undo stays. */
const UNDO_MS = 8000;

/** What an undo needs: who holds the tickets now, and who had each before. */
type UndoOf =
  | { intent: "notSpam" }
  | {
      intent: "restore";
      from: string;
      before: { conversationId: string; assignee: string | null }[];
    };

/** The action-only route of the list's bulk actions (`_list.bulk.tsx`). */
export const INBOX_BULK_PATH = `${path.to.inbox}/bulk`;

/** What `_list.bulk.tsx` answers: the rows changed and the rows left as they were. */
export type BulkResult = {
  success: boolean;
  intent?: BulkIntent;
  done?: number;
  skipped?: number;
  ids?: string[];
  message?: string;
};

/**
 * One request per bulk action, with every id. The answer is toasted: how many
 * rows changed and how many the server left alone (a row it may not close, a
 * row another person moved first).
 */
export function useInboxBulk({ onDone }: { onDone?: () => void } = {}) {
  const { t } = useLingui();
  const { id: userId } = useUser();
  const undo = useRef<UndoOf | null>(null);

  const action = useAction<BulkResult>({
    onSuccess: (result) => {
      const done = result.done ?? 0;
      const skipped = result.skipped ?? 0;
      const base = doneMessage(result.intent, done);
      const offered = undo.current;
      undo.current = null;
      const ids = result.ids ?? [];
      toast.success(
        skipped > 0
          ? `${base} ${t`${plural(skipped, { one: "# was left as it was.", other: "# were left as they were." })}`}`
          : base,
        offered && ids.length > 0
          ? {
              duration: UNDO_MS,
              action: {
                label: t`Undo`,
                onClick: () => undoMoves(offered, ids)
              }
            }
          : undefined
      );
      onDone?.();
    },
    onError: (result) => {
      const message =
        serviceErrorMessage(result) ??
        (result as { message?: string }).message ??
        t`The action failed`;
      toast.error(message);
    }
  });

  function undoMoves(offered: UndoOf, ids: string[]) {
    const options = {
      method: "post",
      action: INBOX_BULK_PATH,
      encType: "application/json"
    } as const;
    if (offered.intent === "notSpam") {
      action.submit({ intent: "notSpam", conversationIds: ids }, options);
      return;
    }
    action.submit(
      {
        intent: "restore",
        from: offered.from,
        moves: offered.before.filter((m) => ids.includes(m.conversationId))
      },
      options
    );
  }

  function doneMessage(intent: BulkIntent | undefined, n: number) {
    switch (intent) {
      case "assign":
        return t`${plural(n, { one: "# conversation assigned.", other: "# conversations assigned." })}`;
      case "take":
        return t`${plural(n, { one: "# conversation taken.", other: "# conversations taken." })}`;
      case "close":
        return t`${plural(n, { one: "# conversation closed.", other: "# conversations closed." })}`;
      case "spam":
        return t`${plural(n, { one: "# conversation marked as spam.", other: "# conversations marked as spam." })}`;
      case "notSpam":
        return t`${plural(n, { one: "# conversation back in the inbox.", other: "# conversations back in the inbox." })}`;
      case "restore":
        return t`Undone.`;
      default:
        return t`${plural(n, { one: "# conversation marked as read.", other: "# conversations marked as read." })}`;
    }
  }

  const run = useCallback(
    (
      intent: BulkIntent,
      conversationIds: string[],
      assignee?: string,
      rows: { id: string; assignee: string | null }[] = []
    ) => {
      if (conversationIds.length === 0) return;
      const from = intent === "take" ? userId : assignee;
      const before = rows
        .filter((r) => conversationIds.includes(r.id))
        .map((r) => ({ conversationId: r.id, assignee: r.assignee }));
      undo.current =
        intent === "spam"
          ? { intent: "notSpam" }
          : (intent === "assign" || intent === "take") &&
              from &&
              before.length === conversationIds.length
            ? { intent: "restore", from, before }
            : null;
      action.submit(
        { intent, conversationIds, ...(assignee ? { assignee } : {}) },
        { method: "post", action: INBOX_BULK_PATH, encType: "application/json" }
      );
    },
    [action, userId]
  );

  return { run, isPending: action.isPending };
}
