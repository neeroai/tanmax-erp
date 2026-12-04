// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  Avatar,
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import type { ReactNode } from "react";
import type { IconType } from "react-icons";
import {
  LuBan,
  LuBell,
  LuBot,
  LuChevronDown,
  LuGavel,
  LuInbox,
  LuPlus,
  LuUser,
  LuUserX
} from "react-icons/lu";
import { Link } from "react-router";
import { usePermissions } from "~/hooks";
import { path } from "~/utils/path";
import type { ViewCounts } from "../../inbox.service";
import {
  INBOX_VIEWS,
  type InboxChannel,
  type InboxListState,
  type InboxView,
  listSearch
} from "../../inbox.utils";

export type ViewPerson = { id: string; name: string; avatarUrl: string | null };
export type ViewAccount = {
  id: string;
  label: string;
  channel: InboxChannel;
  address: string;
};

type ViewItem = {
  view: InboxView;
  label: string;
  count: number;
  icon?: IconType;
  person?: ViewPerson;
  /** The heading this item sits under, shown before the first item of it. */
  section?: "team";
  /** A rule above the first item of the footer group. */
  footer?: boolean;
};

/** The pages of the inbox that are not views of the list. */
function usePageLinks() {
  const { t } = useLingui();
  const isAdmin = usePermissions().has({ "inbox.settings": "View" });
  return [
    { to: path.to.inboxHistory, label: t`History and reports` },
    isAdmin
      ? { to: path.to.inboxSettings, label: t`Inbox settings` }
      : { to: path.to.inboxSignature, label: t`My signature` }
  ];
}

/** The views the caller can pick, in order, with their counts. */
export function useViewItems(
  counts: ViewCounts,
  team: ViewPerson[],
  accounts: ViewAccount[]
): ViewItem[] {
  const { t } = useLingui();
  const permissions = usePermissions();
  const items: ViewItem[] = [];

  if (permissions.has({ "inbox.direction": "View" })) {
    items.push({
      view: INBOX_VIEWS.direction,
      label: t`Direction`,
      count: counts.direction,
      icon: LuGavel
    });
  }
  items.push(
    {
      view: INBOX_VIEWS.mine,
      label: t`Assigned to me`,
      count: counts.mine,
      icon: LuUser
    },
    {
      view: INBOX_VIEWS.team,
      label: t`Whole team`,
      count: counts.team,
      icon: LuInbox
    }
  );

  const people = counts.people
    .flatMap((load) => {
      const person = team.find((p) => p.id === load.userId);
      return person && load.count > 0 ? [{ person, count: load.count }] : [];
    })
    .sort((a, b) => a.person.name.localeCompare(b.person.name));
  for (const { person, count } of people) {
    items.push({
      view: INBOX_VIEWS.person(person.id),
      label: person.name,
      count,
      person,
      section: "team"
    });
  }

  items.push({
    view: INBOX_VIEWS.unassigned,
    label: t({ message: "No owner", context: "inbox" }),
    count: counts.unassigned,
    icon: LuUserX,
    footer: true
  });
  for (const account of accounts) {
    const load = counts.accounts.find((a) => a.accountId === account.id);
    items.push({
      view: INBOX_VIEWS.account(account.id),
      label: account.label,
      count: load?.count ?? 0,
      icon: LuInbox
    });
  }
  items.push(
    {
      view: INBOX_VIEWS.agent,
      label: t`Handled by the AI`,
      count: counts.agent,
      icon: LuBot
    },
    {
      view: INBOX_VIEWS.notices,
      label: t`Notices`,
      count: counts.notices,
      icon: LuBell
    },
    {
      view: INBOX_VIEWS.spam,
      label: t`Spam`,
      count: counts.spam,
      icon: LuBan
    }
  );
  return items;
}

function ItemLink({
  item,
  state,
  className
}: {
  item: ViewItem;
  state: InboxListState;
  className?: string;
}) {
  const active = item.view === state.view;
  const Icon = item.icon;
  return (
    <Link
      to={`${path.to.inbox}${listSearch(state, { view: item.view })}`}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex min-h-8 items-center gap-2 rounded-md px-2 text-sm hover:bg-accent aria-[current=page]:bg-accent aria-[current=page]:font-medium max-md:min-h-11",
        className
      )}
    >
      {item.person ? (
        <Avatar
          size="xxs"
          name={item.person.name}
          src={item.person.avatarUrl ?? undefined}
          decorative
        />
      ) : Icon ? (
        <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      ) : null}
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      <span className="tabular-nums text-xs text-muted-foreground">
        {item.count}
      </span>
    </Link>
  );
}

function NewTicketButton() {
  const { t } = useLingui();
  return (
    <Button asChild leftIcon={<LuPlus />} className="w-full">
      <Link to={`${path.to.inbox}/new`}>{t`New ticket`}</Link>
    </Button>
  );
}

/** The views of the inbox with their counts, and the button for a new ticket. */
export default function ViewsSidebar({
  state,
  counts,
  team,
  accounts,
  className
}: {
  state: InboxListState;
  counts: ViewCounts;
  team: ViewPerson[];
  accounts: ViewAccount[];
  className?: string;
}) {
  const { t } = useLingui();
  const canWrite = usePermissions().has({ "inbox.conversations": "Edit" });
  const pages = usePageLinks();
  const items = useViewItems(counts, team, accounts);
  const rows: ReactNode[] = [];
  items.forEach((item, index) => {
    const previous = items[index - 1];
    if (item.section === "team" && previous?.section !== "team") {
      rows.push(
        <p
          key="team-heading"
          className="px-2 pb-1 pt-3 text-xs font-medium text-muted-foreground"
        >
          {t`Team`}
        </p>
      );
    }
    if (item.footer) {
      rows.push(<hr key="footer-rule" className="my-2 border-border" />);
    }
    rows.push(<ItemLink key={item.view} item={item} state={state} />);
  });

  return (
    <aside
      className={cn(
        "w-56 shrink-0 flex-col gap-2 overflow-y-auto border-r p-2",
        className
      )}
    >
      {canWrite ? <NewTicketButton /> : null}
      <nav aria-label={t`Inbox views`} className="flex flex-col gap-0.5">
        {rows}
        <hr className="my-2 border-border" />
        {pages.map((page) => (
          <Link
            key={page.to}
            to={page.to}
            className="rounded-lg px-2 py-1.5 text-sm text-muted-foreground hover:bg-accent/50"
          >
            {page.label}
          </Link>
        ))}
      </nav>
    </aside>
  );
}

/** Below the desktop width the views are a menu in the list header. */
export function ViewsMenu({
  state,
  counts,
  team,
  accounts
}: {
  state: InboxListState;
  counts: ViewCounts;
  team: ViewPerson[];
  accounts: ViewAccount[];
}) {
  const { t } = useLingui();
  const canWrite = usePermissions().has({ "inbox.conversations": "Edit" });
  const pages = usePageLinks();
  const items = useViewItems(counts, team, accounts);
  const current = items.find((item) => item.view === state.view);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="secondary"
          size="sm"
          rightIcon={<LuChevronDown />}
          aria-label={t`Views`}
        >
          <span className="max-w-40 truncate">
            {current?.label ?? t`Views`}
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {items.map((item) => (
          <DropdownMenuItem key={item.view} asChild>
            <Link
              to={`${path.to.inbox}${listSearch(state, { view: item.view })}`}
              aria-current={item.view === state.view ? "page" : undefined}
            >
              <span className="flex-1 truncate">{item.label}</span>
              <span className="ml-4 tabular-nums text-xs text-muted-foreground">
                {item.count}
              </span>
            </Link>
          </DropdownMenuItem>
        ))}
        {canWrite ? (
          <DropdownMenuItem asChild>
            <Link to={`${path.to.inbox}/new`}>{t`New ticket`}</Link>
          </DropdownMenuItem>
        ) : null}
        {pages.map((page) => (
          <DropdownMenuItem key={page.to} asChild>
            <Link to={page.to}>{page.label}</Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
