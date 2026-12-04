// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useAction } from "@carbon/query";
import {
  Button,
  HStack,
  IconButton,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  Textarea
} from "@carbon/react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useState } from "react";
import { LuPaperclip, LuX } from "react-icons/lu";
import { usePeople } from "~/stores";
import { path } from "~/utils/path";
import {
  attachmentsFit,
  formatFileSize,
  MAX_REPLY_ATTACHMENT_BYTES
} from "../../inbox.utils";
import { useStagedUploads } from "./useStagedUploads";
import { toastFieldError } from "./useTicketAction";

type Props = {
  open: boolean;
  conversationId: string;
  currentAssignee: string | null;
  /** Whether the viewer may move the follow-up day. */
  mayFollowUp: boolean;
  onClose: () => void;
};

/** Hands the ticket to another employee, with the reason and files for them. */
export default function TransferDialog({ open, onClose, ...rest }: Props) {
  return (
    <Modal open={open} onOpenChange={(next) => !next && onClose()}>
      <ModalContent>
        <TransferBody {...rest} onClose={onClose} />
      </ModalContent>
    </Modal>
  );
}

function TransferBody({
  conversationId,
  currentAssignee,
  mayFollowUp,
  onClose
}: Omit<Props, "open">) {
  const { t } = useLingui();
  const [people] = usePeople();
  const [assignee, setAssignee] = useState("");
  const [note, setNote] = useState("");
  const [followUp, setFollowUp] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const uploads = useStagedUploads(conversationId);
  const action = useAction({ onSuccess: onClose, onSettled: toastFieldError });
  const fits = attachmentsFit(files.map((f) => f.size));
  const valid = assignee !== "" && note.trim().length >= 3 && fits;

  async function submit() {
    const form = new FormData();
    form.set("intent", "transfer");
    form.set("assignee", assignee);
    form.set("note", note.trim());
    if (followUp) form.set("followUpDate", followUp);
    if (!(await uploads.attach(form, files))) return;
    action.submit(form, {
      method: "post",
      encType: "multipart/form-data",
      action: path.to.inboxConversationTicket(conversationId)
    });
  }

  return (
    <>
      <ModalHeader>
        <ModalTitle>
          <Trans>Transfer ticket</Trans>
        </ModalTitle>
      </ModalHeader>
      <ModalBody>
        <label
          className="mb-1 block text-sm font-medium"
          htmlFor="inbox-transfer-to"
        >
          <Trans>New assignee</Trans>
        </label>
        <select
          id="inbox-transfer-to"
          value={assignee}
          onChange={(e) => setAssignee(e.target.value)}
          className="mb-3 h-9 w-full rounded-lg bg-background px-2 text-sm shadow-button-base max-md:h-11 max-md:text-base"
        >
          <option value="">{t`Choose someone`}</option>
          {people
            .filter((p) => p.active !== false && p.id !== currentAssignee)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </select>
        <label
          className="mb-1 block text-sm font-medium"
          htmlFor="inbox-transfer-note"
        >
          <Trans>Reason</Trans>
        </label>
        <Textarea
          id="inbox-transfer-note"
          rows={3}
          maxLength={2000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <label className="mt-2 inline-flex cursor-pointer items-center gap-1 text-sm text-muted-foreground hover:text-foreground max-md:min-h-11">
          <LuPaperclip aria-hidden />
          <Trans>Attach</Trans>
          <input
            type="file"
            multiple
            className="sr-only"
            onChange={(e) => {
              // Read before the reset: the updater runs after it, on an empty list.
              const picked = Array.from(e.target.files ?? []);
              setFiles((list) => [...list, ...picked]);
              e.target.value = "";
            }}
          />
        </label>
        {files.length > 0 && (
          <ul className="space-y-1 text-xs">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex items-center gap-2">
                <span className="min-w-0 truncate">{f.name}</span>
                <span className="text-muted-foreground tabular-nums">
                  {formatFileSize(f.size)}
                </span>
                <IconButton
                  aria-label={t`Remove ${f.name}`}
                  icon={<LuX />}
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setFiles((list) => list.filter((_, n) => n !== i))
                  }
                />
              </li>
            ))}
          </ul>
        )}
        {!fits && (
          <p className="text-xs text-destructive">
            <Trans>
              The files are over {formatFileSize(MAX_REPLY_ATTACHMENT_BYTES)}{" "}
              together.
            </Trans>
          </p>
        )}
        {uploads.error && (
          <p className="text-xs text-destructive">{uploads.error}</p>
        )}
        {mayFollowUp && (
          <label className="mt-3 block text-sm">
            <span className="mb-1 block font-medium">
              <Trans>Follow-up day (optional)</Trans>
            </span>
            <input
              type="date"
              value={followUp}
              onChange={(e) => setFollowUp(e.target.value)}
              className="h-9 w-full rounded-lg bg-background px-2 text-sm shadow-button-base max-md:h-11 max-md:text-base"
            />
          </label>
        )}
      </ModalBody>
      <ModalFooter>
        <HStack>
          <Button
            isDisabled={!valid}
            isLoading={uploads.isUploading || action.isPending}
            onClick={submit}
          >
            <Trans context="inbox action">Transfer</Trans>
          </Button>
          <Button variant="solid" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
        </HStack>
      </ModalFooter>
    </>
  );
}
