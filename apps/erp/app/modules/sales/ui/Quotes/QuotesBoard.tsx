// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  DEFAULT_CURRENCY_DECIMALS,
  formatMoney,
  formatQuantity
} from "@carbon/utils";
import { useLingui } from "@lingui/react/macro";
import { LuTriangleAlert } from "react-icons/lu";
import { Link } from "react-router";
import { path } from "~/utils/path";
import { type QuoteListAggregate, quoteTabs, tabOf } from "../../quotes.tanmax";
import { sortByClose } from "../../quotes.tanmax.seguimiento";
import QuoteClose from "./QuoteClose";
import QuoteDaysLeft from "./QuoteDaysLeft";
import QuoteStatus from "./QuoteStatus";

export type QuoteBoardRow = {
  id: string | null;
  quoteId: string | null;
  status: string | null;
  customFields: unknown;
  tmx?: QuoteListAggregate;
};

/**
 * Tanmax v1: one column per quote tab (no drag and drop). Carbon's Schedule
 * kanban is bound to jobs and drag lifecycles, so this board is its own grid.
 */
export default function QuotesBoard({ rows }: { rows: QuoteBoardRow[] }) {
  const { t } = useLingui();
  const columns = quoteTabs
    .filter((tab) => tab.key !== "todas")
    .map((tab) => ({
      tab,
      // Closest expected close first; those without one stay last (PED-I5).
      cards: sortByClose(
        rows.filter((row) => tabOf(row.status, row.tmx?.estado) === tab.key),
        (row) => row.tmx?.cierre
      )
    }));

  return (
    <div
      className="grid min-h-0 flex-1 gap-3 overflow-x-auto pb-4"
      // Every column keeps a minimum width so its full label shows; the board scrolls sideways when they do not fit.
      style={{
        gridTemplateColumns: columns
          .map(({ cards }) =>
            cards.length ? "minmax(190px,1fr)" : "minmax(190px,0.6fr)"
          )
          .join(" ")
      }}
    >
      {columns.map(({ tab: column, cards }) => {
        return (
          <div
            key={column.key}
            className="flex min-w-0 flex-col gap-2 rounded-md bg-muted/30 p-2"
            title={cards.length ? undefined : t(column.label)}
          >
            <div className="flex items-center justify-between px-1 text-sm font-semibold">
              <span className="min-w-0 truncate" title={t(column.label)}>
                {t(column.label)}
              </span>
              <span className="rounded-full bg-muted px-2 text-xs font-normal">
                {cards.length}
              </span>
            </div>
            <div className="flex flex-col gap-2 overflow-y-auto">
              {cards.map((row) => {
                const proyecto = (
                  row.customFields as Record<string, unknown> | null
                )?.proyecto as string | undefined;
                return (
                  <Link
                    key={row.id}
                    to={path.to.quoteDetails(row.id!)}
                    className="flex flex-col gap-1 rounded-md border bg-card p-3 text-sm shadow-sm hover:bg-accent/40"
                  >
                    <span className="flex items-center gap-1 self-start">
                      {row.status === "Draft" ? (
                        <LuTriangleAlert
                          className="size-4 shrink-0 text-amber-500"
                          role="img"
                          aria-label={t({
                            message: "Needs attention",
                            context: "quote"
                          })}
                          title={t({
                            message: "Needs attention",
                            context: "quote"
                          })}
                        />
                      ) : null}
                      <QuoteStatus
                        status={
                          (row.tmx?.estado ?? row.status) as Parameters<
                            typeof QuoteStatus
                          >[0]["status"]
                        }
                      />
                    </span>
                    <span className="truncate font-bold" title={proyecto}>
                      {proyecto ||
                        t({ message: "Without project", context: "quote" })}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {row.quoteId}
                    </span>
                    <span
                      className="truncate text-muted-foreground"
                      title={row.tmx?.cliente ?? undefined}
                    >
                      {row.tmx?.cliente ?? ""}
                    </span>
                    <QuoteClose tmx={row.tmx} />
                    <QuoteDaysLeft days={row.tmx?.quedan} />
                    <div className="flex items-baseline justify-between">
                      <span className="text-xs text-muted-foreground">
                        {formatQuantity(row.tmx?.m2 ?? 0, "en-US")} m²
                      </span>
                      <span className="flex items-center gap-1 font-bold">
                        {row.tmx?.incompleto ? (
                          <span
                            role="status"
                            className="rounded-full bg-destructive/10 px-1.5 py-0.5 text-xs font-medium text-destructive"
                          >
                            {t({ message: "Incomplete", context: "quote" })}
                          </span>
                        ) : null}
                        {formatMoney(
                          row.tmx?.total ?? 0,
                          "en-US",
                          "USD",
                          DEFAULT_CURRENCY_DECIMALS
                        )}
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
