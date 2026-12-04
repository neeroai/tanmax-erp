// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { saveApiKey } from "./api-keys.server";

/** A Kysely stand-in whose admin lookup answers `admin`; records whether a transaction opened. */
function db(admin: boolean) {
  const seen = { transaction: false };
  const chain: any = new Proxy(
    {},
    {
      get: (_t, prop) =>
        prop === "executeTakeFirst"
          ? async () => (admin ? { id: "user-1" } : undefined)
          : prop === "execute"
            ? async () => (admin ? [{ id: "user-1" }] : [])
            : () => chain
    }
  );
  const pg = {
    selectFrom: () => chain,
    transaction: () => {
      seen.transaction = true;
      return { execute: async () => null };
    }
  };
  return { pg: pg as never, seen };
}

const newKey = {
  name: "Agent",
  keyHash: "hash-1",
  keyPreview: "abcde"
};

describe("saveApiKey", () => {
  it("refuses a non-Admin before writing anything, so an editor cannot mint a key above their own access", async () => {
    const { pg, seen } = db(false);
    const result = await saveApiKey(null as never, pg, {
      companyId: "company-1",
      actor: { type: "user", userId: "user-1" },
      actorId: "user-1",
      key: newKey,
      grants: [{ module: "Sales", page: null, level: "Full" }]
    });
    expect(result.error?.category).toBe("forbidden");
    expect(seen.transaction).toBe(false);
  });

  it("lets an Admin write and reports a key that no row matched as not found", async () => {
    const { pg, seen } = db(true);
    const result = await saveApiKey(null as never, pg, {
      companyId: "company-1",
      actor: { type: "user", userId: "user-1" },
      actorId: "user-1",
      key: { id: "key-1", name: "Agent" },
      grants: []
    });
    expect(seen.transaction).toBe(true);
    expect(result.error?.category).toBe("notFound");
  });

  it("refuses a key acting for an Admin creator", async () => {
    const { pg, seen } = db(true);
    const result = await saveApiKey(null as never, pg, {
      companyId: "company-1",
      actor: { type: "apiKey", createdBy: "user-1" },
      actorId: "user-1",
      key: newKey,
      grants: [{ module: "Sales", page: null, level: "Full" }]
    });
    expect(result.error?.category).toBe("forbidden");
    expect(seen.transaction).toBe(false);
  });
});
