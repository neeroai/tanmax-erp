// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useLingui } from "@lingui/react/macro";
import {
  LuFacebook,
  LuInstagram,
  LuMail,
  LuMessageCircle,
  LuTicket
} from "react-icons/lu";
import type { InboxChannel } from "../../inbox.utils";

/** The channel of a conversation as a small icon: mail, a chat bubble for WhatsApp, the network for Instagram and Messenger, a ticket for internal. */
export function useChannelLabel() {
  const { t } = useLingui();
  return (channel: InboxChannel) => {
    switch (channel) {
      case "Email":
        return t`Email`;
      case "WhatsApp":
        return t`WhatsApp`;
      case "Instagram":
        return t`Instagram`;
      case "Messenger":
        return t`Messenger`;
      default:
        return t`Internal`;
    }
  };
}

const ICONS = {
  Email: LuMail,
  WhatsApp: LuMessageCircle,
  Instagram: LuInstagram,
  Messenger: LuFacebook,
  Internal: LuTicket
} as const;

export default function ChannelGlyph({
  channel,
  account
}: {
  channel: InboxChannel;
  /** The mailbox or number the conversation came through. */
  account?: string | null;
}) {
  const label = useChannelLabel()(channel);
  const title = account ? `${label} · ${account}` : label;
  const Icon = ICONS[channel];
  return (
    <span
      role="img"
      aria-label={title}
      title={title}
      className="inline-flex size-4 shrink-0 items-center justify-center text-muted-foreground"
    >
      <Icon className="size-4" />
    </span>
  );
}
