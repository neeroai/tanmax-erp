// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { visitDeliveryRecoverySeconds } from "./service-visit-delivery-recovery";

describe("visit delivery recovery configuration", () => {
  it.each([undefined, "", "0", "-1", "1.5", " 60", "2147483648", "invalid"])(
    "does not enable recovery for an absent or invalid duration %s",
    (value) => expect(visitDeliveryRecoverySeconds(value)).toBeNull()
  );
  it("uses the explicitly configured whole-second duration", () => {
    expect(visitDeliveryRecoverySeconds("60")).toBe(60);
  });
});
