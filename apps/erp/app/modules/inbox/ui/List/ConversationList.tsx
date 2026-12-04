// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Level } from "@carbon/database/access";
import { Button, Checkbox, cn, Count } from "@carbon/react";
import { getLocalTimeZone, today } from "@internationalized/date";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import Empty from "~/components/Empty";
import { usePermissions, useUser } from "~/hooks";
import { path } from "~/utils/path";
import type { ConversationRow as Row, ViewCounts } from "../../inbox.service";
import {
  canClose,
  GROUP_ORDER,
  type InboxGroup,
  type InboxListState,
  type InboxTab,
  idsBetween,
  listSearch,
  pageCount,
  stepIndex
} from "../../inbox.utils";
import AssignModal from "./AssignModal";
import BulkBar from "./BulkBar";
import ConversationRow, {
  type RowActions,
  wideActions,
  wideColumns
} from "./ConversationRow";
import ListHeader from "./ListHeader";
import ShortcutsDialog from "./ShortcutsDialog";
import { useHiddenTabNotice } from "./useHiddenTabNotice";
import { useInboxBulk } from "./useInboxBulk";
import { useInboxShortcuts } from "./useInboxShortcuts";
import type { ViewAccount, ViewPerson } from "./ViewsSidebar";

type Props = {
  state: InboxListState;
  rows: Row[];
  groupTotals: Record<InboxGroup, number>;
  tabTotals: Record<InboxTab, number>;
  counts: ViewCounts;
  onlyAuthorizerCloses?: boolean;
  team: ViewPerson[];
  accounts: ViewAccount[];
  caseTypes: { id: string; name: string }[];
};

function useGroupLabels() {
  const { t } = useLingui();
  return {
    overdue: t({ message: "Overdue", context: "inbox group" }),
    team: t`Team's turn`,
    customer: t`Waiting for the customer`,
    proposed: t`To close`
  } satisfies Record<InboxGroup, string>;
}

/** The header of a group: its name, its total and the link that expands it or pages it. */
function GroupHeader({
  group,
  total,
  shown,
  state
}: {
  group: InboxGroup;
  total: number;
  shown: number;
  state: InboxListState;
}) {
  const { t } = useLingui();
  const label = useGroupLabels()[group];
  const expanded = state.group === group;
  const pages = pageCount(total);
  const href = (patch: Partial<InboxListState>) =>
    `${path.to.inbox}${listSearch(state, patch)}`;
  return (
    <div className="sticky top-0 z-20 flex min-h-8 items-center gap-2 border-b bg-background px-3 py-1 @3xl:top-9 @3xl:px-4">
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </h3>
      <Count count={total} />
      <div className="ml-auto flex items-center gap-3 text-xs">
        {expanded ? (
          <>
            {pages > 1 ? (
              <span className="flex items-center gap-2 text-muted-foreground">
                {state.page > 0 ? (
                  <Link
                    className="hover:underline"
                    to={href({ page: state.page - 1 })}
                  >
                    {t`Previous`}
                  </Link>
                ) : null}
                <span className="tabular-nums">
                  {t`${state.page + 1} of ${pages}`}
                </span>
                {state.page + 1 < pages ? (
                  <Link
                    className="hover:underline"
                    to={href({ page: state.page + 1 })}
                  >
                    {t`Next`}
                  </Link>
                ) : null}
              </span>
            ) : null}
            <Link
              className="text-primary hover:underline"
              to={href({ group: null })}
            >
              {t`Back to all groups`}
            </Link>
          </>
        ) : total > shown ? (
          <Link className="text-primary hover:underline" to={href({ group })}>
            {t`See all ${total}`}
          </Link>
        ) : null}
      </div>
    </div>
  );
}

function useListSelection(rows: Row[]) {
  // Ids the person ticked; a row another request removed drops out here.
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const ids = useMemo(() => rows.map((row) => row.id), [rows]);
  const selected = useMemo(
    () => new Set(ids.filter((id) => ticked.has(id))),
    [ids, ticked]
  );

  const toggle = (id: string, range: boolean) => {
    const next = new Set(selected);
    if (range && anchor.current && ids.includes(anchor.current)) {
      const from = ids.indexOf(anchor.current);
      for (const between of idsBetween(ids, from, ids.indexOf(id))) {
        next.add(between);
      }
    } else if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    anchor.current = id;
    setTicked(next);
  };
  const clear = () => {
    anchor.current = null;
    setTicked(new Set());
  };
  const all = ids.length > 0 && selected.size === ids.length;
  const toggleAll = () => {
    anchor.current = null;
    setTicked(all ? new Set() : new Set(ids));
  };
  return { selected, toggle, clear, all, toggleAll };
}

/** The column names of the table, shown when the list has the width for it. */
function ColumnHeader({
  showAssignee,
  canWrite,
  all,
  some,
  onToggleAll
}: {
  showAssignee: boolean;
  canWrite: boolean;
  all: boolean;
  some: boolean;
  onToggleAll: () => void;
}) {
  const { t } = useLingui();
  return (
    <div className="sticky top-0 z-30 hidden h-9 items-center gap-3 border-b bg-muted px-4 text-xs font-medium text-muted-foreground @3xl:flex">
      {canWrite ? (
        <Checkbox
          isChecked={all}
          isIndeterminate={some && !all}
          aria-label={t`Select every conversation on screen`}
          onCheckedChange={onToggleAll}
        />
      ) : null}
      <div className={cn("min-w-0 flex-1 gap-3", wideColumns(showAssignee))}>
        <span>{t`Contact`}</span>
        <span>{t`Case`}</span>
        {showAssignee ? <span>{t`Assigned`}</span> : null}
        <span>{t`Follow-up`}</span>
        <span>{t({ message: "Last", context: "inbox column" })}</span>
      </div>
      <span aria-hidden className={wideActions(showAssignee)} />
    </div>
  );
}

/** The grouped list: rows, selection, bulk actions and the keys. */
export default function ConversationList({
  state,
  rows,
  groupTotals,
  tabTotals,
  counts,
  onlyAuthorizerCloses = true,
  team,
  accounts,
  caseTypes
}: Props) {
  const { t } = useLingui();
  const permissions = usePermissions();
  const user = useUser();
  const canWrite = permissions.has({ "inbox.conversations": "Edit" });
  const direction: Level = permissions.has({ "inbox.direction": "Edit" })
    ? "Edit"
    : permissions.has({ "inbox.direction": "View" })
      ? "View"
      : "None";
  const canCloseRow = (row: Row) =>
    canWrite &&
    canClose({ userId: user.id, direction }, row, { onlyAuthorizerCloses });
  const navigate = useNavigate();
  const { conversationId } = useParams();
  const searchRef = useRef<HTMLInputElement>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [assigning, setAssigning] = useState<string[]>([]);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const groupLabels = useGroupLabels();

  const timeZone = getLocalTimeZone();
  const todayIso = today(timeZone).toString();

  const groups = GROUP_ORDER.map((group) => ({
    group,
    rows: rows.filter((row) => row.group === group),
    total: groupTotals[group]
  })).filter((entry) => entry.rows.length > 0);
  // The order the person sees them in, which the keys walk.
  const ordered = useMemo(
    () => groups.flatMap((entry) => entry.rows),
    [groups]
  );

  const { selected, toggle, clear, all, toggleAll } = useListSelection(ordered);
  const showAssignee = state.view !== "mine";
  const accountLabels = useMemo(
    () =>
      new Map(
        accounts.map((account) => [
          `${account.channel}:${account.address}`,
          account.label
        ])
      ),
    [accounts]
  );
  const bulk = useInboxBulk({ onDone: clear });
  const caseTypeNames = useMemo(
    () => new Map(caseTypes.map((type) => [type.id, type.name])),
    [caseTypes]
  );
  const selectedRows = ordered.filter((row) => selected.has(row.id));
  const search = listSearch(state);
  const openIds = ordered
    .filter((row) => row.status === "Open" && canCloseRow(row))
    .map((row) => row.id);
  useHiddenTabNotice(
    ordered.reduce(
      (newest, row) =>
        (row.lastMessageAt ?? "") > newest ? (row.lastMessageAt ?? "") : newest,
      ""
    )
  );
  const hrefOf = (id: string) => `${path.to.inbox}/${id}${search}`;

  const highlightedIndex = ordered.findIndex((row) => row.id === highlightedId);
  const move = (delta: 1 | -1) => {
    const next = ordered[stepIndex(highlightedIndex, delta, ordered.length)];
    if (!next) return;
    setHighlightedId(next.id);
    document
      .getElementById(`inbox-row-${next.id}`)
      ?.scrollIntoView({ block: "nearest" });
  };
  // What a key acts on: the selection, else the highlighted row, else the open one.
  const targets = () =>
    selectedRows.length > 0
      ? selectedRows.map((row) => row.id)
      : [highlightedId ?? conversationId].filter((id): id is string => !!id);

  useInboxShortcuts({
    next: () => move(1),
    previous: () => move(-1),
    open: () => {
      if (highlightedId) navigate(hrefOf(highlightedId));
    },
    select: () => {
      if (canWrite && highlightedId) toggle(highlightedId, false);
    },
    close: () => {
      if (!canWrite) return;
      const closable = targets().filter((id) => {
        const row = ordered.find((r) => r.id === id);
        return row ? canCloseRow(row) : false;
      });
      if (closable.length > 0) bulk.run("close", closable);
    },
    spam: () => {
      if (canWrite) bulk.run("spam", targets());
    },
    search: () => searchRef.current?.focus(),
    clear
  });

  const actions: RowActions = {
    toggle,
    select: (id) => toggle(id, false),
    take: (id) => bulk.run("take", [id], undefined, ordered),
    assign: (id) => setAssigning([id]),
    spam: (id) => bulk.run("spam", [id]),
    notSpam: (id) => bulk.run("notSpam", [id]),
    close: (id) => bulk.run("close", [id]),
    read: (id) => bulk.run("read", [id])
  };

  return (
    <>
      <ListHeader
        state={state}
        counts={counts}
        tabTotals={tabTotals}
        team={team}
        accounts={accounts}
        searchRef={searchRef}
        onShortcuts={() => setShortcutsOpen(true)}
      />
      {canWrite && selectedRows.length > 0 ? (
        <BulkBar
          rows={selectedRows}
          canWrite={canWrite}
          canClose={canCloseRow}
          isPending={bulk.isPending}
          onAssign={setAssigning}
          onClose={(ids) => bulk.run("close", ids)}
          onSpam={(ids) => bulk.run("spam", ids)}
          onRead={(ids) => bulk.run("read", ids)}
          onClear={clear}
        />
      ) : null}
      {canWrite &&
      state.view === "notices" &&
      selectedRows.length === 0 &&
      openIds.length > 1 ? (
        <div className="flex justify-end border-b px-3 py-1.5">
          <Button
            size="sm"
            variant="secondary"
            isLoading={bulk.isPending}
            onClick={() => bulk.run("close", openIds)}
          >
            {t`Close these ${openIds.length}`}
          </Button>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto max-md:pb-[calc(var(--dock-height,0px)+1rem)]">
        {groups.length === 0 ? (
          <Empty
            title={t`Nothing here`}
            description={
              state.q
                ? t`No conversation matches this search.`
                : t`There are no conversations in this view.`
            }
          />
        ) : (
          <>
            <ColumnHeader
              showAssignee={showAssignee}
              canWrite={canWrite}
              all={all}
              some={selected.size > 0}
              onToggleAll={toggleAll}
            />
            {groups.map((entry) => (
              <section key={entry.group} aria-label={groupLabels[entry.group]}>
                <GroupHeader
                  group={entry.group}
                  total={entry.total}
                  shown={entry.rows.length}
                  state={state}
                />
                <ul>
                  {entry.rows.map((row) => (
                    <ConversationRow
                      key={row.id}
                      row={row}
                      href={hrefOf(row.id)}
                      caseTypeName={
                        row.caseTypeId
                          ? (caseTypeNames.get(row.caseTypeId) ?? null)
                          : null
                      }
                      accountLabel={
                        accountLabels.get(`${row.channel}:${row.account}`) ??
                        null
                      }
                      showAssignee={showAssignee}
                      selected={selected.has(row.id)}
                      selecting={selected.size > 0}
                      open={row.id === conversationId}
                      highlighted={row.id === highlightedId}
                      today={todayIso}
                      timeZone={timeZone}
                      canWrite={canWrite}
                      canClose={canCloseRow(row)}
                      actions={actions}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </>
        )}
      </div>
      <p className="sr-only" aria-live="polite">
        {t`${plural(ordered.length, { one: "# conversation", other: "# conversations" })}`}
      </p>
      <AssignModal
        count={assigning.length}
        team={team}
        onClose={() => setAssigning([])}
        onPick={(userId) => {
          bulk.run("assign", assigning, userId, ordered);
          setAssigning([]);
        }}
      />
      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </>
  );
}
