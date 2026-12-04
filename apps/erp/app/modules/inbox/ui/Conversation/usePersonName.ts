// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useLingui } from "@lingui/react/macro";
import { usePeople } from "~/stores";

/** A function that names a user id: the person, "The system" or "Someone". */
export function usePersonName() {
  const { t } = useLingui();
  const [people] = usePeople();
  return (id: string | null | undefined) => {
    if (!id) return t`Nobody`;
    if (id === "system") return t`The system`;
    return people.find((p) => p.id === id)?.name?.trim() || t`Someone`;
  };
}
