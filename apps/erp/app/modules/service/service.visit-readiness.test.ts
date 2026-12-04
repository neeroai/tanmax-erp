// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { expect, it } from "vitest";
import { visitNeedsPieces } from "./service.visits";

it("identifies the visits that cannot yet be validated without pieces", () => {
  for (const kind of ["Measurement", "Installation"] as const) {
    expect(visitNeedsPieces("To Validate", kind, 0)).toBe(true);
    expect(visitNeedsPieces("To Validate", kind, 1)).toBe(false);
    expect(visitNeedsPieces("In Progress", kind, 0)).toBe(false);
  }
  for (const kind of ["Service", "Delivery", "Pickup", undefined] as const) {
    expect(visitNeedsPieces("To Validate", kind, 0)).toBe(false);
  }
});
