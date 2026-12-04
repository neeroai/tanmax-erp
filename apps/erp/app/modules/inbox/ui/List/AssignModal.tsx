// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  Avatar,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalHeader,
  ModalTitle
} from "@carbon/react";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useState } from "react";
import type { ViewPerson } from "./ViewsSidebar";

/** Picks who gets the conversations: the company's active employees, filtered by name. */
export default function AssignModal({
  count,
  team,
  onPick,
  onClose
}: {
  /** How many conversations are being assigned; the modal is open while this is above zero. */
  count: number;
  team: ViewPerson[];
  onPick: (userId: string) => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const [filter, setFilter] = useState("");
  const people = team.filter((person) =>
    person.name.toLowerCase().includes(filter.trim().toLowerCase())
  );
  return (
    <Modal
      open={count > 0}
      onOpenChange={(open) => {
        if (!open) {
          setFilter("");
          onClose();
        }
      }}
    >
      <ModalContent>
        <ModalHeader>
          <ModalTitle>{t`Assign to…`}</ModalTitle>
          <ModalDescription>
            {t`${plural(count, { one: "Give # conversation to…", other: "Give # conversations to…" })}`}
          </ModalDescription>
        </ModalHeader>
        <ModalBody>
          <Input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={t`Search people`}
            aria-label={t`Search people`}
            autoFocus
          />
          <ul className="mt-2 flex max-h-72 flex-col gap-0.5 overflow-y-auto">
            {people.map((person) => (
              <li key={person.id}>
                <button
                  type="button"
                  className="flex min-h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-accent max-md:min-h-11"
                  onClick={() => {
                    setFilter("");
                    onPick(person.id);
                  }}
                >
                  <Avatar
                    size="xs"
                    name={person.name}
                    src={person.avatarUrl ?? undefined}
                    decorative
                  />
                  <span className="truncate">{person.name}</span>
                </button>
              </li>
            ))}
            {people.length === 0 ? (
              <li className="px-2 py-3 text-sm text-muted-foreground">
                {t`Nobody matches.`}
              </li>
            ) : null}
          </ul>
        </ModalBody>
      </ModalContent>
    </Modal>
  );
}
