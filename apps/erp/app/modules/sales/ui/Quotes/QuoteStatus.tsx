// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { Status } from "@carbon/react";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { quoteStatusColorTanmax, quoteStatusLabel } from "../../quotes.tanmax";
import { OVERDUE } from "../../quotes.tanmax.ciclo";
import type { quoteStatusType } from "../../sales.models";

type QuoteStatusProps = {
  /** The stored status, or "Overdue": the computed label of COT-E7. */
  status?: (typeof quoteStatusType)[number] | typeof OVERDUE | null;
};

const overdueLabel = msg({ message: "Overdue", context: "quote" });

const QuoteStatus = ({ status }: QuoteStatusProps) => {
  const { t } = useLingui();
  if (!status) return null;

  if (status === OVERDUE) {
    return <Status color="orange">{t(overdueLabel)}</Status>;
  }

  const color = quoteStatusColorTanmax[status];
  if (!color) return null;

  return <Status color={color}>{t(quoteStatusLabel[status])}</Status>;
};

export default QuoteStatus;
