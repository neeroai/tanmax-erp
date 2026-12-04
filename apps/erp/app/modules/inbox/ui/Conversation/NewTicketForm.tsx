// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { ValidatedForm } from "@carbon/form";
import {
  Button,
  HStack,
  ModalDrawer,
  ModalDrawerBody,
  ModalDrawerContent,
  ModalDrawerFooter,
  ModalDrawerHeader,
  ModalDrawerProvider,
  ModalDrawerTitle,
  VStack
} from "@carbon/react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useState } from "react";
import { LuPaperclip } from "react-icons/lu";
import {
  DatePicker,
  Employee,
  Input,
  Submit,
  TextArea
} from "~/components/Form";
import { usePermissions } from "~/hooks";
import { path } from "~/utils/path";
import { internalTicketForm } from "../../inbox.models";
import {
  attachmentsFit,
  formatFileSize,
  MAX_REPLY_ATTACHMENT_BYTES
} from "../../inbox.utils";

/** «Nuevo ticket»: an internal ticket for a colleague, due at 18:00 on the day chosen. */
export default function NewTicketForm({
  open,
  onClose,
  today
}: {
  open: boolean;
  onClose: () => void;
  today: string;
}) {
  const { t } = useLingui();
  const permissions = usePermissions();
  const [files, setFiles] = useState<File[]>([]);
  const fits = attachmentsFit(files.map((f) => f.size));
  return (
    <ModalDrawerProvider type="drawer">
      <ModalDrawer open={open} onOpenChange={(next) => !next && onClose()}>
        <ModalDrawerContent>
          <ValidatedForm
            validator={internalTicketForm}
            method="post"
            encType="multipart/form-data"
            action={path.to.inboxNew}
            defaultValues={{
              assignee: "",
              subject: "",
              followUpDate: today,
              detail: ""
            }}
            className="flex h-full flex-col"
          >
            <ModalDrawerHeader>
              <ModalDrawerTitle>
                <Trans>New ticket</Trans>
              </ModalDrawerTitle>
            </ModalDrawerHeader>
            <ModalDrawerBody>
              <VStack spacing={4}>
                <Employee name="assignee" label={t`For`} />
                <Input name="subject" label={t`What is needed`} />
                <DatePicker
                  name="followUpDate"
                  label={t`By when`}
                  helperText={t`Due at 18:00 on that day`}
                />
                <TextArea name="detail" label={t`Detail`} />
                <label className="inline-flex cursor-pointer items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
                  <LuPaperclip aria-hidden />
                  <Trans>Attach</Trans>
                  <input
                    type="file"
                    name="files"
                    multiple
                    className="sr-only"
                    onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
                  />
                </label>
                {files.length > 0 && (
                  <ul className="space-y-1 text-xs">
                    {files.map((f, i) => (
                      <li key={`${f.name}-${i}`} className="flex gap-2">
                        <span className="truncate">{f.name}</span>
                        <span className="text-muted-foreground tabular-nums">
                          {formatFileSize(f.size)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {!fits && (
                  <p className="text-xs text-destructive">
                    <Trans>
                      The files are over{" "}
                      {formatFileSize(MAX_REPLY_ATTACHMENT_BYTES)} together.
                    </Trans>
                  </p>
                )}
              </VStack>
            </ModalDrawerBody>
            <ModalDrawerFooter>
              <HStack>
                <Submit
                  isDisabled={
                    !fits || !permissions.has({ "inbox.conversations": "Edit" })
                  }
                >
                  <Trans>Create ticket</Trans>
                </Submit>
                <Button variant="solid" onClick={onClose}>
                  <Trans>Cancel</Trans>
                </Button>
              </HStack>
            </ModalDrawerFooter>
          </ValidatedForm>
        </ModalDrawerContent>
      </ModalDrawer>
    </ModalDrawerProvider>
  );
}
