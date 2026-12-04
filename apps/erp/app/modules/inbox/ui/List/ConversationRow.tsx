// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  Avatar,
  Badge,
  Button,
  Checkbox,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuIcon,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton
} from "@carbon/react";
import { formatTimeAgo } from "@carbon/utils";
import { useLingui } from "@lingui/react/macro";
import { useLocale } from "@react-aria/i18n";
import { useRef } from "react";
import {
  LuBan,
  LuCircleCheck,
  LuEllipsisVertical,
  LuHand,
  LuInbox,
  LuMailOpen,
  LuUserPlus
} from "react-icons/lu";
import { Link } from "react-router";
import { useDateFormatter } from "~/hooks";
import type { ConversationRow as Row } from "../../inbox.service";
import { followUpKind, localDay } from "../../inbox.utils";
import ChannelGlyph from "./ChannelGlyph";

export type RowActions = {
  toggle: (id: string, range: boolean) => void;
  /** A long press on a touch screen starts a selection. */
  select: (id: string) => void;
  take: (id: string) => void;
  assign: (id: string) => void;
  spam: (id: string) => void;
  notSpam: (id: string) => void;
  close: (id: string) => void;
  read: (id: string) => void;
};

/** The columns of a row when the list is wide enough to be a table. */
export const wideColumns = (showAssignee: boolean) =>
  showAssignee
    ? "grid grid-cols-[12.5rem_minmax(0,1fr)_8.75rem_8rem_4rem] items-center"
    : "grid grid-cols-[13.75rem_minmax(0,1fr)_8rem_4rem] items-center";

/** The actions at the end of a wide row: a fixed width, so the columns line up. */
export const wideActions = (showAssignee: boolean) =>
  showAssignee ? "@3xl:w-28" : "@3xl:w-8";

type Props = {
  row: Row;
  href: string;
  caseTypeName: string | null;
  /** The label of its account, when that account has a view of its own. */
  accountLabel: string | null;
  showAssignee: boolean;
  selected: boolean;
  /** Some row is selected: a tap on a touch screen selects instead of opening. */
  selecting: boolean;
  /** The conversation open in the detail column. */
  open: boolean;
  /** The row the keys act on. */
  highlighted: boolean;
  today: string;
  timeZone: string;
  canWrite?: boolean;
  canClose?: boolean;
  actions: RowActions;
};

const LONG_PRESS_MS = 500;

/** A touch-and-hold that selects the row; the click it ends with does not open it. */
function useLongPress(onLongPress: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const fired = useRef(false);
  const touch = useRef(false);
  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = undefined;
  };
  return {
    isTouch: () => touch.current,
    consumeLongPress: () => {
      const was = fired.current;
      fired.current = false;
      return was;
    },
    handlers: {
      onPointerDown: (event: React.PointerEvent) => {
        touch.current = event.pointerType === "touch";
        if (!touch.current) return;
        fired.current = false;
        clear();
        timer.current = setTimeout(() => {
          fired.current = true;
          onLongPress();
        }, LONG_PRESS_MS);
      },
      onPointerUp: clear,
      onPointerCancel: clear,
      onPointerMove: clear,
      onContextMenu: (event: React.MouseEvent) => {
        if (touch.current) event.preventDefault();
      }
    }
  };
}

export default function ConversationRow({
  row,
  href,
  caseTypeName,
  accountLabel,
  showAssignee,
  selected,
  selecting,
  open,
  highlighted,
  today,
  timeZone,
  canWrite = true,
  canClose = true,
  actions
}: Props) {
  const { t } = useLingui();
  const { locale } = useLocale();
  const { formatDate } = useDateFormatter();
  const press = useLongPress(() => {
    if (canWrite) actions.select(row.id);
  });

  const contact =
    row.contactName ||
    row.contactEmail ||
    row.contactPhone ||
    row.contactExternalId ||
    t`Unknown contact`;
  const shortDate = (day: string) =>
    formatDate(day, { day: "numeric", month: "short" });

  const day = localDay(row.lastMessageAt, timeZone);
  const lastActivity =
    day === today ? formatTimeAgo(row.lastMessageAt, locale) : shortDate(day);

  let followUp: { label: string; variant: "red" | "yellow" | "gray" } | null =
    null;
  if (row.followUpDate) {
    const kind = followUpKind(row.followUpDate, today);
    const date = shortDate(row.followUpDate.slice(0, 10));
    followUp =
      kind === "past"
        ? { label: t`Was due ${date}`, variant: "red" }
        : kind === "today"
          ? { label: t`Today`, variant: "yellow" }
          : kind === "tomorrow"
            ? { label: t`Tomorrow`, variant: "gray" }
            : { label: date, variant: "gray" };
  }

  const subject =
    row.caseMissing.length > 0
      ? t`Missing: ${row.caseMissing.join(", ")}`
      : row.subject;
  const kindOfTicket = caseTypeName ?? row.caseTitle;

  const onOpen = (event: React.MouseEvent) => {
    if (press.consumeLongPress()) {
      event.preventDefault();
      return;
    }
    if (canWrite && selecting && press.isTouch()) {
      event.preventDefault();
      actions.select(row.id);
    }
  };

  return (
    <li
      id={`inbox-row-${row.id}`}
      data-state={open ? "open" : undefined}
      className={cn(
        "group relative flex gap-2 border-b px-3 py-2 hover:bg-accent/50 @3xl:min-h-12 @3xl:items-center @3xl:gap-3 @3xl:px-4",
        open && "bg-accent",
        selected && "bg-primary/5",
        highlighted && "outline outline-2 -outline-offset-2 outline-ring"
      )}
      {...press.handlers}
    >
      {canWrite ? (
        <div className="relative z-10 flex items-start pt-0.5 @3xl:pt-0">
          <Checkbox
            isChecked={selected}
            aria-label={t`Select ${contact}`}
            onClick={(event) => actions.toggle(row.id, event.shiftKey)}
          />
        </div>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 @3xl:hidden">
        <div className="flex items-center gap-1.5">
          {row.unread ? (
            <span
              role="img"
              aria-label={t`Unread`}
              className="size-2 shrink-0 rounded-full bg-primary"
            />
          ) : null}
          <ChannelGlyph channel={row.channel} account={row.account} />
          <Link
            to={href}
            className={cn(
              "min-w-0 flex-1 truncate text-sm after:absolute after:inset-0",
              row.unread ? "font-semibold" : "font-medium"
            )}
            onClick={onOpen}
          >
            {contact}
          </Link>
          <time
            dateTime={row.lastMessageAt}
            suppressHydrationWarning
            className="shrink-0 text-xs text-muted-foreground"
          >
            {lastActivity}
          </time>
        </div>
        <p className="truncate text-xs text-muted-foreground">
          {row.ticketNumber !== null ? (
            <span className="font-medium text-foreground/80">
              #{row.ticketNumber}
            </span>
          ) : null}
          {kindOfTicket ? <> · {kindOfTicket}</> : null}
          {subject ? <> · {subject}</> : null}
        </p>
        {followUp || row.overdueReason || (showAssignee && row.assignee) ? (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {row.group === "overdue" && row.overdueReason ? (
              <Badge variant="red" className="min-h-5 px-2 text-xs">
                {row.overdueReason === "response"
                  ? t`Response late`
                  : t`Follow-up overdue`}
              </Badge>
            ) : null}
            {followUp ? (
              <Badge
                variant={followUp.variant}
                className="min-h-5 px-2 text-xs"
              >
                {followUp.label}
              </Badge>
            ) : null}
            {showAssignee && row.assignee ? (
              <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                <Avatar
                  size="xxs"
                  name={row.assigneeName ?? undefined}
                  decorative
                />
                <span className="truncate">{row.assigneeName}</span>
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      <div
        className={cn(
          "min-w-0 flex-1 gap-3 text-sm @max-3xl:hidden",
          wideColumns(showAssignee)
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex w-2 shrink-0">
            {row.unread ? (
              <span
                role="img"
                aria-label={t`Unread`}
                className="size-2 rounded-full bg-primary"
              />
            ) : null}
          </span>
          <ChannelGlyph channel={row.channel} account={row.account} />
          <Link
            to={href}
            className={cn(
              "min-w-0 truncate after:absolute after:inset-0",
              row.unread ? "font-semibold" : "font-medium"
            )}
            onClick={onOpen}
          >
            {contact}
          </Link>
        </div>
        <div className="flex min-w-0 items-center gap-2">
          {accountLabel ? (
            <Badge variant="gray" className="max-w-32 shrink-0">
              <span className="truncate">{accountLabel}</span>
            </Badge>
          ) : null}
          <span className="min-w-0 truncate text-muted-foreground">
            {row.ticketNumber !== null ? <>#{row.ticketNumber} · </> : null}
            {kindOfTicket ?? t({ message: "Unclassified", context: "inbox" })}
            {subject ? <> · {subject}</> : null}
          </span>
        </div>
        {showAssignee ? (
          <span className="flex min-w-0 items-center gap-1.5">
            {row.assignee ? (
              <>
                <Avatar
                  size="xxs"
                  name={row.assigneeName ?? undefined}
                  decorative
                />
                <span className="truncate">{row.assigneeName}</span>
              </>
            ) : (
              <span className="text-muted-foreground">—</span>
            )}
          </span>
        ) : null}
        <span className="flex min-w-0 flex-wrap items-center">
          {/* A late reply outranks a follow-up that is not due yet: it is why
              the row sits under Overdue. */}
          {row.group === "overdue" &&
          row.overdueReason === "response" &&
          followUp?.variant !== "red" ? (
            <Badge variant="red">{t`Response late`}</Badge>
          ) : followUp ? (
            <Badge variant={followUp.variant}>{followUp.label}</Badge>
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
        </span>
        <time
          dateTime={row.lastMessageAt}
          suppressHydrationWarning
          className="whitespace-nowrap text-xs tabular-nums"
        >
          {lastActivity}
        </time>
      </div>
      <div
        className={cn(
          "relative z-10 flex shrink-0 items-start justify-end gap-1 @3xl:items-center",
          wideActions(showAssignee)
        )}
      >
        {canWrite && !row.assignee && row.status === "Open" ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => actions.take(row.id)}
          >
            {t`Take`}
          </Button>
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton
              aria-label={t`More actions`}
              icon={<LuEllipsisVertical />}
              variant="ghost"
              size="sm"
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {canWrite ? (
              <>
                <DropdownMenuItem
                  disabled={row.status !== "Open"}
                  onClick={() => actions.assign(row.id)}
                >
                  <DropdownMenuIcon icon={<LuUserPlus />} />
                  {t`Assign to…`}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={row.status !== "Open"}
                  onClick={() => actions.take(row.id)}
                >
                  <DropdownMenuIcon icon={<LuHand />} />
                  {t`Take`}
                </DropdownMenuItem>
                {row.status === "Open" && canClose ? (
                  <DropdownMenuItem onClick={() => actions.close(row.id)}>
                    <DropdownMenuIcon icon={<LuCircleCheck />} />
                    {t({ message: "Close", context: "inbox action" })}
                  </DropdownMenuItem>
                ) : null}
                {row.isSpam || row.isNoise ? (
                  <DropdownMenuItem onClick={() => actions.notSpam(row.id)}>
                    <DropdownMenuIcon icon={<LuInbox />} />
                    {t`Move to the inbox`}
                  </DropdownMenuItem>
                ) : null}
                {row.isSpam ? null : (
                  <DropdownMenuItem onClick={() => actions.spam(row.id)}>
                    <DropdownMenuIcon icon={<LuBan />} />
                    {t`Mark as spam`}
                  </DropdownMenuItem>
                )}
              </>
            ) : null}
            <DropdownMenuItem
              disabled={!row.unread}
              onClick={() => actions.read(row.id)}
            >
              <DropdownMenuIcon icon={<LuMailOpen />} />
              {t`Mark as read`}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}
