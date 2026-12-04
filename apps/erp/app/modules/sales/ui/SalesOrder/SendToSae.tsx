// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { Button, toast } from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { useEffect } from "react";
import { LuSend } from "react-icons/lu";
import { RecordAction } from "~/components/Layout/RecordHeader";
import { usePermissions } from "~/hooks";
import { path } from "~/utils/path";
import { useOrderAction } from "./useOrderAction";

const NOT_APPROVED = ["Draft", "Needs Approval", "Cancelled", "Closed"];

/**
 * Releases an approved order to SAE, where a person registers it by hand. A
 * money operation: disabled without the Full level of the orders page.
 */
export function SendToSaeAction({
  orderId,
  status
}: {
  orderId: string;
  status: string;
}) {
  const { t } = useLingui();
  const permissions = usePermissions();
  const { fetcher, busy, refusals, refusal } = useOrderAction(() =>
    toast.success(
      t({ message: "The order is on the SAE work list", context: "order" })
    )
  );

  useEffect(() => {
    if (refusals > 0 && refusal) toast.error(refusal);
  }, [refusals, refusal]);

  if (NOT_APPROVED.includes(status)) return null;

  return (
    <RecordAction slot="secondary">
      <Button
        leftIcon={<LuSend />}
        variant="secondary"
        isDisabled={busy || !permissions.has({ "sales.salesOrders": "Full" })}
        isLoading={busy}
        onClick={() =>
          fetcher.submit(
            {},
            { method: "post", action: path.to.salesOrderSendToSae(orderId) }
          )
        }
      >
        {t({ message: "Send to SAE", context: "order" })}
      </Button>
    </RecordAction>
  );
}
