// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { integrations } from "@tanmax/plataforma";
import { splitSecrets } from "@tanmax/plataforma/integrations/secrets";
import { describe, expect, it } from "vitest";

const config = integrations.find((integration) => integration.id === "sae")!;

describe("SAE integration configuration", () => {
  it("stores the signing key only in the vault bag and keeps the age setting", () => {
    const key = Buffer.alloc(32, 17).toString("base64");
    const parsed = config.schema.parse({
      webhookSigningSecret: key,
      maxAgeSeconds: "900"
    });
    expect(splitSecrets("sae", parsed)).toEqual({
      config: { maxAgeSeconds: 900 },
      secrets: { webhookSigningSecret: key }
    });
  });

  it("keeps a vaulted key on an empty field and rejects bad ages or keys", () => {
    const parsed = config.schema.parse({
      webhookSigningSecret: "",
      maxAgeSeconds: "900"
    });
    expect(splitSecrets("sae", parsed)).toEqual({
      config: { maxAgeSeconds: 900 },
      secrets: {}
    });
    expect(
      config.schema.safeParse({
        webhookSigningSecret: "short",
        maxAgeSeconds: 900
      }).success
    ).toBe(false);
    expect(config.schema.safeParse({ maxAgeSeconds: 0 }).success).toBe(false);
    expect(config.schema.safeParse({ maxAgeSeconds: 86401 }).success).toBe(
      false
    );
  });
});
