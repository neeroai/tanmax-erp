// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { serviceErrorMessage, useAction } from "@carbon/query";
import {
  Badge,
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  Heading,
  IconButton,
  toast
} from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { useRef, useState } from "react";
import {
  LuPanelRightClose,
  LuPanelRightOpen,
  LuSlidersHorizontal
} from "react-icons/lu";
import { useLoaderData, useNavigate } from "react-router";
import { path } from "~/utils/path";
import type { InboxChannel } from "../../inbox.utils";
import type { InboxMessage } from "../../types";
import { useChannelLabel } from "../List/ChannelGlyph";
import Composer, { type ComposerDraft, type ComposerHandle } from "./Composer";
import ForwardFilesDialog from "./ForwardFilesDialog";
import Thread from "./Thread";
import TicketPanel from "./TicketPanel";
import { type ComposerTab, type ConversationData, isActiveCase } from "./types";
import { useConversationShortcuts } from "./useConversationShortcuts";
import { useTicketAction } from "./useTicketAction";

/** A conversation: the thread and composer on the left, the ticket panel on the right (a sheet on phones). */
export default function ConversationDetail() {
  const data = useLoaderData() as ConversationData;
  return <ConversationDetailBody key={data.conversation.id} data={data} />;
}

function ConversationDetailBody({ data }: { data: ConversationData }) {
  const { t } = useLingui();
  const { conversation, cases } = data;
  const navigate = useNavigate();
  const channelLabel = useChannelLabel();
  const composer = useRef<ComposerHandle>(null);
  const [tab, setTab] = useState<ComposerTab>("reply");
  const [panelOpen, setPanelOpen] = useState(true);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [pickedCase, setPickedCase] = useState<string | null>(null);
  const unread = useTicketAction(conversation.id, {
    onSuccess: () => navigate(path.to.inbox)
  });

  // The message stays while the dialog closes, so it does not empty on screen.
  const [forwarding, setForwarding] = useState<InboxMessage | null>(null);
  const [forwardOpen, setForwardOpen] = useState(false);
  const draftWithAI = useAction<{ data?: { text?: string } | null }>({
    onSuccess: (result) => {
      const text = result.data?.text;
      if (text) draft({ tab: tab === "note" ? "reply" : tab, text });
    },
    onError: (result) =>
      toast.error(serviceErrorMessage(result) ?? t`The AI gave no draft`)
  });

  const selectedCase =
    cases.find((c) => c.id === pickedCase) ?? cases.find(isActiveCase) ?? null;
  const isInternal = conversation.channel === "Internal";
  const isEmail = conversation.channel === "Email";

  const focusAs = (next: ComposerTab) => {
    setTab(next);
    requestAnimationFrame(() => composer.current?.focus());
  };
  useConversationShortcuts({
    onReply: () => !isInternal && focusAs("reply"),
    onReplyAll: () => isEmail && focusAs("replyAll"),
    onNote: () => focusAs("note"),
    onMarkUnread: () => unread.submit("markUnread"),
    disabled: !data.viewer.canWrite
  });

  function draft(next: ComposerDraft) {
    setSheetOpen(false);
    composer.current?.setDraft(next);
  }
  const resend = (message: InboxMessage) =>
    draft({
      tab: "reply",
      text: message.bodyText ?? "",
      to: isEmail ? message.toAddresses : undefined,
      subject: message.subject ?? undefined,
      attachmentIds: data.attachments
        .filter((a) => a.messageId === message.id && a.storagePath)
        .map((a) => a.id)
    });

  const contact =
    conversation.contactName ||
    conversation.contactEmail ||
    conversation.contactPhone ||
    conversation.contactExternalId ||
    "";
  const panel = (
    <TicketPanel
      data={data}
      selectedCaseId={selectedCase?.id ?? null}
      onSelectCase={setPickedCase}
      onDraft={draft}
    />
  );

  return (
    <div className="flex h-full min-h-0 w-full">
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-2 border-b px-4 py-3">
          <div className="min-w-0 flex-1">
            <Heading size="h4" className="truncate">
              {conversation.subject || contact || t`(no subject)`}
            </Heading>
            <div className="flex items-center gap-2 truncate text-xs text-muted-foreground">
              <Badge variant="gray">
                {channelLabel(conversation.channel as InboxChannel)}
              </Badge>
              {contact}
            </div>
          </div>
          <IconButton
            aria-label={t`Show the ticket panel`}
            icon={<LuSlidersHorizontal />}
            variant="ghost"
            className="max-md:size-11 lg:hidden"
            onClick={() => setSheetOpen(true)}
          />
          <IconButton
            aria-label={
              panelOpen ? t`Hide the ticket panel` : t`Show the ticket panel`
            }
            icon={panelOpen ? <LuPanelRightClose /> : <LuPanelRightOpen />}
            variant="ghost"
            className="hidden lg:inline-flex"
            onClick={() => setPanelOpen((v) => !v)}
          />
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <Thread
            data={data}
            onResend={data.viewer.canWrite ? resend : undefined}
            onForwardFiles={
              data.viewer.canWrite
                ? (message) => {
                    setForwarding(message);
                    setForwardOpen(true);
                  }
                : undefined
            }
          />
        </div>
        <Composer
          ref={composer}
          data={data}
          tab={isInternal ? "note" : tab}
          onTabChange={setTab}
          caseId={selectedCase?.id ?? null}
          onDraftWithAI={
            data.canDraft
              ? () =>
                  draftWithAI.submit(null, {
                    method: "post",
                    action: path.to.inboxConversationDraft(conversation.id)
                  })
              : undefined
          }
          isDrafting={draftWithAI.isPending}
        />
      </section>
      {panelOpen && (
        <aside className="hidden w-80 shrink-0 overflow-y-auto border-l lg:block">
          {panel}
        </aside>
      )}
      <ForwardFilesDialog
        open={forwardOpen}
        message={forwarding}
        contact={contact}
        conversationId={conversation.id}
        attachments={data.attachments.filter(
          (a) => a.messageId === forwarding?.id && !a.contentId
        )}
        onClose={() => setForwardOpen(false)}
      />
      <Drawer open={sheetOpen} onOpenChange={setSheetOpen}>
        <DrawerContent>
          <DrawerHeader>
            <DrawerTitle>#{conversation.ticketNumber}</DrawerTitle>
          </DrawerHeader>
          <DrawerBody>{panel}</DrawerBody>
        </DrawerContent>
      </Drawer>
    </div>
  );
}
