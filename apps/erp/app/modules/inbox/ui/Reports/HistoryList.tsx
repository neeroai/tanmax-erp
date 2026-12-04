// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { Badge, Button, Input } from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { Form, Link, useNavigation } from "react-router";
import { useDateFormatter } from "~/hooks";
import { path } from "~/utils/path";
import type { HistoryRow } from "../../inbox.service";
import {
  HISTORY_STATES,
  type HistoryFilters,
  type HistoryState,
  historySearch,
  LIST_PAGE_SIZE,
  pageCount
} from "../../inbox.utils";
import { usePersonName } from "../Conversation/usePersonName";

type Option = { id: string; name: string };

const FIELD =
  "h-9 min-w-0 rounded-md border border-input bg-background px-2 text-sm";

/** Closed, discarded and merged cases with their filters. Read-only: a row opens its conversation. */
export default function HistoryList({
  rows,
  count,
  filters,
  caseTypes,
  team
}: {
  rows: HistoryRow[];
  count: number;
  filters: HistoryFilters;
  caseTypes: Option[];
  team: Option[];
}) {
  const { t } = useLingui();
  const { formatDateTime } = useDateFormatter();
  const personName = usePersonName();
  const navigation = useNavigation();
  const typeName = new Map(caseTypes.map((c) => [c.id, c.name]));
  const stateLabel: Record<HistoryState, string> = {
    Closed: t`Closed`,
    Discarded: t`Discarded`,
    Merged: t`Merged`
  };
  const stateColor = {
    Closed: "green",
    Discarded: "gray",
    Merged: "blue"
  } as const;
  const pages = pageCount(count);
  const link = (patch: Partial<HistoryFilters>) =>
    `${path.to.inboxHistory}${historySearch(filters, patch)}`;

  return (
    <div className="space-y-3">
      <nav aria-label={t`State`} className="flex flex-wrap gap-2">
        {[
          { id: "" as const, label: t`All` },
          ...HISTORY_STATES.map((s) => ({ id: s, label: stateLabel[s] }))
        ].map((pill) => (
          <Link
            key={pill.id || "all"}
            to={link({ state: pill.id })}
            aria-current={filters.state === pill.id ? "page" : undefined}
            className="rounded-full border px-3 py-1 text-sm hover:bg-accent aria-[current=page]:bg-accent aria-[current=page]:font-medium"
          >
            {pill.label}
          </Link>
        ))}
      </nav>
      <Form
        method="get"
        action={path.to.inboxHistory}
        className="flex flex-wrap items-end gap-2"
      >
        {filters.state && (
          <input type="hidden" name="state" value={filters.state} />
        )}
        <Input
          name="q"
          type="search"
          defaultValue={filters.q}
          placeholder={t`Customer, ticket number, subject or email`}
          aria-label={t`Search`}
          className="min-w-48 flex-1"
        />
        <select
          name="caseType"
          defaultValue={filters.caseTypeId}
          aria-label={t`Case type`}
          className={FIELD}
        >
          <option value="">{t`All case types`}</option>
          {caseTypes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          name="owner"
          defaultValue={filters.owner}
          aria-label={t({ message: "Owner", context: "inbox" })}
          className={FIELD}
        >
          <option value="">{t`Everyone`}</option>
          {team.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {t({ message: "From", context: "inbox date range" })}
          <input
            type="date"
            name="from"
            defaultValue={filters.from}
            className={FIELD}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {t({ message: "To", context: "inbox date range" })}
          <input
            type="date"
            name="to"
            defaultValue={filters.to}
            className={FIELD}
          />
        </label>
        <Button
          type="submit"
          variant="secondary"
          isLoading={navigation.state !== "idle"}
        >
          {t`Search`}
        </Button>
        <Button asChild variant="ghost">
          <Link to={path.to.inboxHistory}>{t`Clear`}</Link>
        </Button>
      </Form>

      {rows.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          {filters.q
            ? t`No results for "${filters.q}".`
            : t`No cases with these filters.`}
        </p>
      ) : (
        <ul className="space-y-2">
          {rows.map((row) => {
            // A merged case opens the conversation it went into.
            const target =
              row.state === "Merged" && row.destinationConversationId
                ? row.destinationConversationId
                : row.conversationId;
            return (
              <li key={row.caseId}>
                <Link
                  to={path.to.inboxConversation(target)}
                  className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 rounded-lg border p-3 hover:bg-accent/40"
                >
                  <span className="flex min-w-0 flex-1 basis-80 flex-col gap-1 text-sm">
                    <span className="break-words">
                      <span className="font-medium">
                        {row.ticketNumber ? `#${row.ticketNumber} ` : ""}
                        {row.customer || t`Unknown contact`}
                      </span>
                      <span className="text-muted-foreground">
                        {" · "}
                        {(row.caseTypeId && typeName.get(row.caseTypeId)) ||
                          t`No type`}
                      </span>
                    </span>
                    <span className="break-words">{row.title ?? ""}</span>
                    <span>
                      <Badge variant={stateColor[row.state]}>
                        {row.state === "Discarded" && row.discardReason
                          ? `${stateLabel.Discarded} · ${row.discardReason}`
                          : row.state === "Merged" && row.destinationTitle
                            ? t`Merged into "${row.destinationTitle}"`
                            : stateLabel[row.state]}
                      </Badge>
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col gap-0.5 text-xs text-muted-foreground sm:items-end">
                    <span>{t`Owner: ${personName(row.owner)}`}</span>
                    <span>
                      {row.endedBy
                        ? t`${stateLabel[row.state]} by: ${personName(row.endedBy)}`
                        : t`${stateLabel[row.state]} by: unknown`}
                    </span>
                    <span>
                      {row.endedAt ? formatDateTime(row.endedAt) : "—"}
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {pages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">
            {t`${count} cases, ${LIST_PAGE_SIZE} per page`}
          </span>
          <span className="flex gap-2">
            {filters.page > 0 && (
              <Button asChild variant="secondary" size="sm">
                <Link to={link({ page: filters.page - 1 })}>{t`Previous`}</Link>
              </Button>
            )}
            {filters.page + 1 < pages && (
              <Button asChild variant="secondary" size="sm">
                <Link to={link({ page: filters.page + 1 })}>{t`Next`}</Link>
              </Button>
            )}
          </span>
        </div>
      )}
    </div>
  );
}
