// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useAction } from "@carbon/query";
import {
  Button,
  HStack,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  Textarea,
  toast
} from "@carbon/react";
import { formatDateTime } from "@carbon/utils";
import { Trans, useLingui } from "@lingui/react/macro";
import { useState } from "react";
import { useNavigate } from "react-router";
import { path } from "~/utils/path";
import {
  formatFileSize,
  forwardDraft,
  uniqueAddresses
} from "../../inbox.utils";
import type { InboxMessage } from "../../types";
import { toastFieldError } from "./useTicketAction";

type ForwardableFile = {
  id: string;
  name: string;
  size: number | null;
  storagePath: string | null;
};

type Props = {
  open: boolean;
  /** The message whose files go. */
  message: InboxMessage | null;
  contact: string;
  conversationId: string;
  attachments: ForwardableFile[];
  onClose: () => void;
};

/**
 * Sends files of the conversation by email as a new email conversation. This is
 * how a WhatsApp conversation's files go by email: the sender picks the channel
 * from the conversation, so they cannot be added to a reply of the same one.
 */
export default function ForwardFilesDialog({ open, message, ...rest }: Props) {
  return (
    <Modal open={open} onOpenChange={(next) => !next && rest.onClose()}>
      <ModalContent>
        {message && (
          <ForwardBody key={message.id} message={message} {...rest} />
        )}
      </ModalContent>
    </Modal>
  );
}

function ForwardBody({
  message,
  contact,
  conversationId,
  attachments,
  onClose
}: Omit<Props, "open" | "message"> & { message: InboxMessage }) {
  const { t, i18n } = useLingui();
  const navigate = useNavigate();
  const stored = attachments.filter((a) => a.storagePath);
  const names = stored.map((a) => a.name);
  const lost = attachments
    .filter((a) => !a.storagePath)
    .map((a) => a.name)
    .join(", ");
  const count = stored.length;
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState(() =>
    forwardDraft({ contact, files: names, countLabel: t`${count} files` })
  );
  const [text, setText] = useState(() =>
    [
      t`Forwarded from ${contact}`,
      formatDateTime(message.receivedAt, i18n.locale),
      ...(lost ? [t`Not saved, so not sent: ${lost}`] : []),
      ...(message.bodyText?.trim() ? ["", message.bodyText.trim()] : [])
    ].join("\n")
  );
  const [chosen, setChosen] = useState<string[]>(() => stored.map((a) => a.id));
  const send = useAction<{
    data?: { conversationId: string; ticketNumber: number } | null;
  }>({
    onSuccess: (result) => {
      onClose();
      const opened = result.data;
      if (!opened) return;
      toast.success(t`Forwarded in ticket #${opened.ticketNumber}`, {
        action: {
          label: t`Open`,
          onClick: () =>
            navigate(path.to.inboxConversation(opened.conversationId))
        }
      });
    },
    onSettled: toastFieldError
  });
  const recipients = uniqueAddresses(to.split(/[\s,;]+/));
  const valid =
    recipients.length > 0 && subject.trim().length > 0 && chosen.length > 0;

  function submit() {
    const form = new FormData();
    for (const address of recipients) form.append("to", address);
    for (const id of chosen) form.append("attachmentIds", id);
    form.set("subject", subject.trim());
    form.set("body", text.trim());
    send.submit(form, {
      method: "post",
      action: path.to.inboxConversationForwardFiles(conversationId)
    });
  }

  return (
    <>
      <ModalHeader>
        <ModalTitle>
          <Trans>Forward files by email</Trans>
        </ModalTitle>
      </ModalHeader>
      <ModalBody>
        <div className="space-y-3">
          <label className="block text-sm">
            <span className="mb-1 block font-medium">
              <Trans>To</Trans>
            </span>
            <input
              value={to}
              placeholder={t`name@company.com, other@company.com`}
              onChange={(e) => setTo(e.target.value)}
              className="h-9 w-full rounded-lg bg-background px-2 text-sm shadow-button-base max-md:h-11 max-md:text-base"
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">
              <Trans>Subject</Trans>
            </span>
            <input
              value={subject}
              maxLength={300}
              onChange={(e) => setSubject(e.target.value)}
              className="h-9 w-full rounded-lg bg-background px-2 text-sm shadow-button-base max-md:h-11 max-md:text-base"
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">
              <Trans>Message</Trans>
            </span>
            <Textarea
              rows={4}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <fieldset className="space-y-1">
            <legend className="mb-1 text-sm font-medium">
              <Trans>Files</Trans>
            </legend>
            {stored.map((a) => (
              <label key={a.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={chosen.includes(a.id)}
                  onChange={(e) =>
                    setChosen((list) =>
                      e.target.checked
                        ? [...list, a.id]
                        : list.filter((id) => id !== a.id)
                    )
                  }
                />
                <span className="min-w-0 truncate">{a.name}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {formatFileSize(a.size)}
                </span>
              </label>
            ))}
          </fieldset>
        </div>
      </ModalBody>
      <ModalFooter>
        <HStack>
          <Button
            isDisabled={!valid}
            isLoading={send.isPending}
            onClick={submit}
          >
            <Trans>Send</Trans>
          </Button>
          <Button variant="solid" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
        </HStack>
      </ModalFooter>
    </>
  );
}
