// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { assertNoForeignServiceVisitBridge } from "./service-visit-bridge";

describe("worksite identities in a restored backup", () => {
  const check = (locations: unknown[], drafts: unknown[]) =>
    assertNoForeignServiceVisitBridge(
      {
        manifest: { tables: [] },
        data: {
          serviceVisitLegacyLocation: locations,
          serviceVisitLegacyDraftWorksite: drafts
        }
      },
      false
    );

  it("rejects a UUID used by a draft and a location of the same company", () => {
    expect(() =>
      check(
        [{ companyId: "company", externalId: "AA-BB" }],
        [{ companyId: "company", externalId: "aa-bb" }]
      )
    ).toThrow(/shared by a draft/);
  });

  it("accepts distinct UUIDs or the same UUID in a different company", () => {
    expect(() =>
      check(
        [{ companyId: "one", externalId: "id-a" }],
        [
          { companyId: "one", externalId: "id-b" },
          { companyId: "two", externalId: "id-a" }
        ]
      )
    ).not.toThrow();
  });

  it("rejects malformed identities before a restore changes data", () => {
    expect(() =>
      check([{ companyId: "company", externalId: null }], [])
    ).toThrow(/invalid public identity/);
    expect(() => check([], [{ externalId: "id" }])).toThrow(
      /invalid public identity/
    );
  });
});
