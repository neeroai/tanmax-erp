// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  Button,
  Combobox,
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
import { useCustomers } from "~/stores";

/** Links the conversation to a customer. */
export default function CustomerDialog({
  open,
  current,
  isPending,
  onSubmit,
  onClose
}: {
  open: boolean;
  current: string | null;
  isPending: boolean;
  onSubmit: (customerId: string) => void;
  onClose: () => void;
}) {
  return (
    <Modal open={open} onOpenChange={(next) => !next && onClose()}>
      <ModalContent>
        <CustomerBody
          current={current}
          isPending={isPending}
          onSubmit={onSubmit}
          onClose={onClose}
        />
      </ModalContent>
    </Modal>
  );
}

function CustomerBody({
  current,
  isPending,
  onSubmit,
  onClose
}: {
  current: string | null;
  isPending: boolean;
  onSubmit: (customerId: string) => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const [customers] = useCustomers();
  const [customerId, setCustomerId] = useState(current ?? "");
  return (
    <>
      <ModalHeader>
        <ModalTitle>
          <Trans>Link a customer</Trans>
        </ModalTitle>
      </ModalHeader>
      <ModalBody>
        <label
          className="mb-1 block text-sm font-medium"
          htmlFor="inbox-customer"
        >
          <Trans>Customer</Trans>
        </label>
        <Combobox
          id="inbox-customer"
          value={customerId}
          onChange={setCustomerId}
          options={customers.map((c) => ({ value: c.id, label: c.name }))}
          placeholder={t`No customer`}
          isClearable
        />
      </ModalBody>
      <ModalFooter>
        <HStack>
          <Button isLoading={isPending} onClick={() => onSubmit(customerId)}>
            <Trans>Save</Trans>
          </Button>
          <Button variant="solid" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
        </HStack>
      </ModalFooter>
    </>
  );
}
