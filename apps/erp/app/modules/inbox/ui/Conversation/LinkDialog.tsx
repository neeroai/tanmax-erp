// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useLoaderQuery } from "@carbon/query";
import {
  Button,
  HStack,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalTitle
} from "@carbon/react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useState } from "react";
import type { loader } from "~/routes/x+/inbox+/_list.links";
import { path } from "~/utils/path";

export type LinkDocumentType = "quote" | "salesOrder";

/** Finds a quote or a sales order of this company by its number and picks one to link to the case. */
export default function LinkDialog({
  open,
  documentType,
  customerId,
  isPending,
  onSubmit,
  onClose
}: {
  open: boolean;
  documentType: LinkDocumentType;
  /** Its newest documents are offered before any search. */
  customerId?: string | null;
  isPending: boolean;
  onSubmit: (documentId: string) => void;
  onClose: () => void;
}) {
  return (
    <Modal open={open} onOpenChange={(next) => !next && onClose()}>
      <ModalContent>
        <LinkBody
          documentType={documentType}
          customerId={customerId}
          isPending={isPending}
          onSubmit={onSubmit}
          onClose={onClose}
        />
      </ModalContent>
    </Modal>
  );
}

function LinkBody({
  documentType,
  customerId,
  isPending,
  onSubmit,
  onClose
}: {
  documentType: LinkDocumentType;
  customerId?: string | null;
  isPending: boolean;
  onSubmit: (documentId: string) => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const [draft, setDraft] = useState("");
  const [term, setTerm] = useState("");
  const [picked, setPicked] = useState("");
  const searched = term.trim().length >= 2;
  const results = useLoaderQuery<typeof loader>(
    searched
      ? path.to.inboxLinks(documentType, term.trim())
      : customerId
        ? path.to.inboxLinks(documentType, "", customerId)
        : null
  );
  const found = results.data?.data ?? [];
  return (
    <>
      <ModalHeader>
        <ModalTitle>
          {documentType === "quote" ? (
            <Trans>Link a quote</Trans>
          ) : (
            <Trans>Link a sales order</Trans>
          )}
        </ModalTitle>
      </ModalHeader>
      <ModalBody>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setPicked("");
            setTerm(draft);
          }}
        >
          <input
            aria-label={t`Search by number`}
            placeholder={t`Search by number`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="h-9 flex-1 rounded-lg bg-background px-2 text-sm shadow-button-base max-md:h-11 max-md:text-base"
          />
          <Button
            type="submit"
            variant="secondary"
            isLoading={results.isLoading}
            isDisabled={results.isLoading}
          >
            <Trans>Search</Trans>
          </Button>
        </form>
        {results.data?.error && (
          <p className="mt-2 text-sm text-destructive">
            <Trans>The search failed.</Trans>
          </p>
        )}
        {!searched && found.length > 0 && (
          <p className="mt-3 text-sm font-medium">
            <Trans>Latest of this customer</Trans>
          </p>
        )}
        {(searched || customerId) && !results.isFetching && (
          <ul className="mt-2 space-y-1">
            {found.map((doc) => (
              <li key={doc.id}>
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="link-document"
                    checked={picked === doc.id}
                    onChange={() => setPicked(doc.id)}
                  />
                  {doc.readableId}
                </label>
              </li>
            ))}
            {searched && found.length === 0 && !results.data?.error && (
              <li className="text-sm text-muted-foreground">
                <Trans>Nothing found.</Trans>
              </li>
            )}
          </ul>
        )}
      </ModalBody>
      <ModalFooter>
        <HStack>
          <Button
            isDisabled={!picked}
            isLoading={isPending}
            onClick={() => onSubmit(picked)}
          >
            <Trans context="inbox action">Link</Trans>
          </Button>
          <Button variant="solid" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
        </HStack>
      </ModalFooter>
    </>
  );
}
