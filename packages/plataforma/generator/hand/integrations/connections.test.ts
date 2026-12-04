// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { describe, expect, it } from "vitest";
import { missingScopes } from "./connections";

describe("missingScopes", () => {
  it("names the required scopes a comma-separated Slack grant lacks", () => {
    expect(missingScopes({ metadata: { scopes: "chat:write,commands" } }, ["chat:write", "channels:read", "commands"])).toEqual([
      "channels:read"
    ]);
  });

  it("reads a space-separated grant from the v2 backfill", () => {
    expect(missingScopes({ metadata: { scopes: "chat:write commands" } }, ["chat:write", "commands"])).toEqual([]);
  });

  it.each([{}, { metadata: {} }, { metadata: { scopes: "" } }, null])("never flags an unknown grant %j", (connection) => {
    expect(missingScopes(connection, ["chat:write"])).toEqual([]);
  });
});
