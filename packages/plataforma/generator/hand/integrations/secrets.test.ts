// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { getWebhookSigningSecret, resolveIntegrationSecrets, splitSecrets } from "./secrets";

describe("splitSecrets", () => {
  it("keeps every non-secret key in the column and moves the secrets to the vault bag", () => {
    const { config, secrets } = splitSecrets("xero", {
      tenantId: "t-1",
      settings: { syncEnabled: true },
      credentials: { accessToken: "a", refreshToken: "r", expiresAt: "2026-12-01" }
    });
    expect(config).toEqual({
      tenantId: "t-1",
      settings: { syncEnabled: true },
      credentials: { expiresAt: "2026-12-01" }
    });
    expect(secrets).toEqual({ "credentials.accessToken": "a", "credentials.refreshToken": "r" });
  });

  it("drops a blank secret from both, so the vaulted value is kept", () => {
    expect(splitSecrets("resend", { apiKey: "", from: "a@b.mx" })).toEqual({
      config: { from: "a@b.mx" },
      secrets: {}
    });
  });

  it("never writes a secret-named key of an unmapped integration in plaintext", () => {
    expect(splitSecrets("sense", { apiKey: "k", siteId: "s" })).toEqual({
      config: { siteId: "s" },
      secrets: { apiKey: "k" }
    });
  });
});

describe("resolveIntegrationSecrets", () => {
  const vault = (data: unknown, error: unknown = null) =>
    ({ rpc: async () => ({ data, error }) }) as never;

  it("puts the vaulted secrets back at their paths", async () => {
    const resolved = await resolveIntegrationSecrets(
      vault({ "credentials.apiKey": "k", "credentials.providerMetadata.webhookToken": "w" }),
      "company-a",
      "rillet",
      { credentials: { type: "apiKey" } }
    );
    expect(resolved).toEqual({
      credentials: { type: "apiKey", apiKey: "k", providerMetadata: { webhookToken: "w" } }
    });
  });

  it("throws when the vault cannot be read, so the caller fails closed", async () => {
    await expect(
      resolveIntegrationSecrets(vault(null, { message: "denied" }), "company-a", "email", {})
    ).rejects.toThrow();
  });
});

describe("getWebhookSigningSecret", () => {
  const vault = (data: unknown, error: unknown = null) => ({ rpc: async () => ({ data, error }) }) as never;
  const installed = { metadata: {}, secretRef: "secret-ref" };

  it("answers the vaulted signing secret, or null when the integration has none", async () => {
    expect(await getWebhookSigningSecret(vault({ webhookSigningSecret: "s3cret" }), "c", "jira", installed)).toBe("s3cret");
    expect(await getWebhookSigningSecret(vault({ apiKey: "k" }), "c", "jira", installed)).toBeNull();
  });

  // Each of these would otherwise read as "no secret" and skip the signature check.
  it.each([
    ["the vault read fails", vault(null, { message: "down" }), installed],
    ["the vault entry is empty", vault(null), installed],
    ["the install has no vault reference", vault({ webhookSigningSecret: "s3cret" }), { metadata: {}, secretRef: null }]
  ])("throws when %s", async (_name, client, integration) => {
    await expect(getWebhookSigningSecret(client, "c", "jira", integration)).rejects.toThrow();
  });
});
