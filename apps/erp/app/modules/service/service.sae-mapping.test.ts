// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { expect, it } from "vitest";
import { saeOrderMappingValidator } from "./service.visits";

it("requires the operator to verify a non-empty SAE folio", () => {
  expect(
    saeOrderMappingValidator.safeParse({ folio: " P-1 ", verified: "on" })
  ).toMatchObject({ success: true, data: { folio: "P-1", verified: true } });
  expect(saeOrderMappingValidator.safeParse({ folio: "P-1" }).success).toBe(
    false
  );
  expect(
    saeOrderMappingValidator.safeParse({ folio: " ", verified: "on" }).success
  ).toBe(false);
});
