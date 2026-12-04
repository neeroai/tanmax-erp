// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  Button,
  Label,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  toast
} from "@carbon/react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useEffect, useRef } from "react";
import { useFetcher } from "react-router";
import { usePeople } from "~/stores";
import { path } from "~/utils/path";

type Result = { error?: unknown; data?: unknown } | null;

/** «Asignar ejecutivo» on the selected quotes, all or none (COT-A22). */
export default function QuoteAssignModal({
  quoteIds,
  open,
  onClose,
  onAssigned
}: {
  quoteIds: string[];
  open: boolean;
  onClose: () => void;
  onAssigned: () => void;
}) {
  const { t } = useLingui();
  const [people] = usePeople();
  const fetcher = useFetcher<Result>();
  const handled = useRef<unknown>(null);

  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    if (handled.current === fetcher.data) return;
    handled.current = fetcher.data;
    if (fetcher.data.error) {
      toast.error(
        t({ message: "Could not assign the sales person", context: "quote" })
      );
      return;
    }
    toast.success(t({ message: "Sales person assigned", context: "quote" }));
    onAssigned();
  }, [fetcher.state, fetcher.data, onAssigned, t]);

  const count = quoteIds.length;

  return (
    <Modal open={open} onOpenChange={(next) => (next ? null : onClose())}>
      <ModalContent>
        <fetcher.Form method="post" action={path.to.bulkUpdateQuote}>
          <input type="hidden" name="field" value="salesPersonId" />
          {quoteIds.map((id) => (
            <input key={id} type="hidden" name="ids" value={id} />
          ))}
          <ModalHeader>
            <ModalTitle>
              <Trans context="quote">Assign sales person</Trans>
            </ModalTitle>
            <ModalDescription>
              {t({ message: `Selected quotes: ${count}`, context: "quote" })}
            </ModalDescription>
          </ModalHeader>
          <ModalBody>
            <div className="flex flex-col gap-1">
              <Label htmlFor="assign-sales-person">
                {t({ message: "Sales Person", context: "quote" })}
              </Label>
              <select
                id="assign-sales-person"
                name="value"
                required
                defaultValue=""
                className="min-h-11 w-full rounded-md border bg-background px-3 text-sm focus-visible:outline-2"
              >
                <option value="" disabled>
                  {t({ message: "Pick a person", context: "quote" })}
                </option>
                {people.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </select>
            </div>
          </ModalBody>
          <ModalFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              <Trans>Cancel</Trans>
            </Button>
            <Button
              type="submit"
              isLoading={fetcher.state !== "idle"}
              isDisabled={fetcher.state !== "idle"}
            >
              <Trans context="quote">Assign sales person</Trans>
            </Button>
          </ModalFooter>
        </fetcher.Form>
      </ModalContent>
    </Modal>
  );
}
