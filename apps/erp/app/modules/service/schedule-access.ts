// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { anyOf } from "@carbon/database/access";

export const SERVICE_AGENDA_GATE = anyOf(
  ["service.schedule", "service.visits"],
  "View"
);
