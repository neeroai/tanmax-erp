// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { expect, it } from "vitest";
import {
  createTechnicianAccessToken,
  hashTechnicianAccessToken
} from "./service.service";

it("creates a canonical opaque bearer whose stored hash resolves only the same token", () => {
  const first = createTechnicianAccessToken();
  const second = createTechnicianAccessToken();
  expect(first.token.length).toBe(43);
  expect(first.hash.length).toBe(64);
  expect(hashTechnicianAccessToken(first.token) === first.hash).toBe(true);
  expect(hashTechnicianAccessToken(second.token) === first.hash).toBe(false);
});

it("rejects malformed, padded and noncanonical bearer encodings", () => {
  for (const value of [
    null,
    "",
    "A".repeat(43) + "=",
    "A".repeat(42) + "B",
    " ".repeat(43)
  ]) {
    expect(hashTechnicianAccessToken(value)).toBeNull();
  }
});
