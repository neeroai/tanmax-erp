// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useRevalidator } from "@carbon/query";
import {
  Button,
  Count,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  Heading,
  IconButton,
  Input,
  Tabs,
  TabsList,
  TabsTrigger
} from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import type { Ref } from "react";
import {
  LuChevronDown,
  LuKeyboard,
  LuRefreshCw,
  LuSearch
} from "react-icons/lu";
import { useNavigate } from "react-router";
import { path } from "~/utils/path";
import type { ViewCounts } from "../../inbox.service";
import {
  type InboxChannel,
  type InboxListState,
  type InboxOrder,
  type InboxTab,
  listSearch
} from "../../inbox.utils";
import { useChannelLabel } from "./ChannelGlyph";
import {
  useViewItems,
  type ViewAccount,
  type ViewPerson,
  ViewsMenu
} from "./ViewsSidebar";

const CHANNELS: InboxChannel[] = [
  "Email",
  "WhatsApp",
  "Instagram",
  "Messenger",
  "Internal"
];
const ORDERS: InboxOrder[] = [
  "lastActivity",
  "created",
  "waitingSince",
  "followUp"
];

/** The tabs, filters and search of the list. Every choice is a search param. */
export default function ListHeader({
  state,
  counts,
  tabTotals,
  team,
  accounts,
  searchRef,
  onShortcuts
}: {
  state: InboxListState;
  counts: ViewCounts;
  tabTotals: Record<InboxTab, number>;
  team: ViewPerson[];
  accounts: ViewAccount[];
  searchRef: Ref<HTMLInputElement>;
  onShortcuts: () => void;
}) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const channelLabel = useChannelLabel();
  const revalidator = useRevalidator();
  const title = useViewItems(counts, team, accounts).find(
    (item) => item.view === state.view
  )?.label;
  const go = (patch: Partial<InboxListState>) =>
    navigate(`${path.to.inbox}${listSearch(state, patch)}`);

  const orderLabels: Record<InboxOrder, string> = {
    lastActivity: t`Last activity`,
    created: t`Created`,
    waitingSince: t`Waiting since`,
    followUp: t`Follow-up`
  };
  const tabLabels: Record<InboxTab, string> = {
    Open: t({ message: "Open", context: "inbox tab" }),
    Closed: t({ message: "Closed", context: "inbox tab" }),
    All: t({ message: "All", context: "inbox tab" })
  };

  return (
    <header className="flex shrink-0 flex-col gap-2 border-b p-2 @3xl:px-4">
      <div className="flex items-center gap-2">
        <div className="lg:hidden">
          <ViewsMenu
            state={state}
            counts={counts}
            team={team}
            accounts={accounts}
          />
        </div>
        <Heading
          size="h3"
          className="hidden min-w-0 shrink-0 truncate pr-2 @3xl:block"
        >
          {title}
        </Heading>
        <form
          role="search"
          className="min-w-0 flex-1 @3xl:max-w-sm"
          onSubmit={(event) => {
            event.preventDefault();
            const q = String(new FormData(event.currentTarget).get("q") ?? "");
            go({ q });
          }}
        >
          <div className="relative">
            <LuSearch
              aria-hidden
              className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              key={state.q}
              ref={searchRef}
              name="q"
              type="search"
              defaultValue={state.q}
              placeholder={t`Search subject or contact`}
              aria-label={t`Search subject, contact or #ticket`}
              aria-keyshortcuts="/"
              className="pl-8"
            />
          </div>
        </form>
        <Button
          variant="secondary"
          leftIcon={<LuRefreshCw />}
          isLoading={revalidator.state !== "idle"}
          className="ml-auto hidden @3xl:inline-flex"
          onClick={() => revalidator.revalidate()}
        >
          {t`Refresh`}
        </Button>
        <IconButton
          aria-label={t`Keyboard shortcuts`}
          icon={<LuKeyboard />}
          variant="ghost"
          size="sm"
          className="max-md:hidden"
          onClick={onShortcuts}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Tabs
          value={state.tab}
          onValueChange={(tab) => go({ tab: tab as InboxTab })}
        >
          <TabsList>
            {(["Open", "Closed", "All"] as const).map((tab) => (
              <TabsTrigger key={tab} value={tab}>
                {tabLabels[tab]}
                <Count
                  count={tabTotals[tab]}
                  className="ml-2 hidden @3xl:inline-flex"
                />
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="ml-auto flex items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="secondary"
                size="sm"
                rightIcon={<LuChevronDown />}
              >
                {state.channel ? channelLabel(state.channel) : t`All channels`}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuRadioGroup
                value={state.channel ?? "all"}
                onValueChange={(value) =>
                  go({
                    channel: value === "all" ? null : (value as InboxChannel)
                  })
                }
              >
                <DropdownMenuRadioItem value="all">
                  {t`All channels`}
                </DropdownMenuRadioItem>
                {CHANNELS.map((channel) => (
                  <DropdownMenuRadioItem key={channel} value={channel}>
                    {channelLabel(channel)}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="secondary"
                size="sm"
                rightIcon={<LuChevronDown />}
                aria-label={t({ message: "Order", context: "inbox sort" })}
              >
                {orderLabels[state.order]}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuRadioGroup
                value={state.order}
                onValueChange={(value) => go({ order: value as InboxOrder })}
              >
                {ORDERS.map((order) => (
                  <DropdownMenuRadioItem key={order} value={order}>
                    {orderLabels[order]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  );
}
