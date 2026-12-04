// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useLingui } from "@lingui/react/macro";

/** The name of each case status, as people read it. */
export function useCaseStatusLabels() {
  const { t } = useLingui();
  return {
    Team: t`Team's turn`,
    Waiting: t`Waiting for the customer`,
    Ready: t`Ready to close`,
    Closed: t({ message: "Closed", context: "inbox status" }),
    Discarded: t`Discarded`
  };
}

/** The name of each side a ticket can be with. */
export function useCounterpartyLabels() {
  const { t } = useLingui();
  return {
    Customer: t`Customer`,
    Supplier: t`Supplier`,
    Internal: t({ message: "Internal", context: "inbox counterparty" }),
    System: t({ message: "System", context: "inbox counterparty" })
  };
}
