// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { integrations, withEmailDelivery } from "../../../../packages/plataforma/src/index";
import { companyMailRoute, companyTransport } from "../../../../packages/plataforma/src/email/delivery";
import { splitSecrets } from "../../../../packages/plataforma/src/integrations/secrets";

describe("company email configuration", () => {
  it("offers Resend through the existing company form and keeps its credential in the vault bag", () => {
    const email = integrations.find((entry) => entry.id === "email");
    const raw = { provider: "resend", fromEmail: "sender@example.invalid", resendDomainId: "20000000-0000-4000-8000-000000000001", apiKey: "synthetic" };
    expect(email?.schema.safeParse(raw).success).toBe(true);
    expect(email?.schema.safeParse({ ...raw, resendDomainId: "invalid" }).success).toBe(false);
    const separated = splitSecrets("email", raw);
    expect(separated.config).toEqual({ provider: "resend", fromEmail: raw.fromEmail, resendDomainId: raw.resendDomainId });
    expect(separated.secrets).toEqual({ apiKey: "synthetic" });
    expect(splitSecrets("email", { ...raw, apiKey: "" }).secrets).toEqual({});
  });

  it("selects the company's Resend explicitly without silently falling back", () => {
    const metadata = { provider: "resend", fromEmail: "sender@example.invalid" };
    const own = { id: "email", companyId: "company-a", active: true, metadata, secretRef: "vault-reference", updatedBy: "user" };
    expect(companyMailRoute(own, true)).toEqual({ route: "own", integration: own });
    expect(companyMailRoute({ ...own, secretRef: null }, true)).toEqual({ route: "unusable" });
    expect(companyMailRoute({ ...own, metadata: { ...metadata, fromEmail: "" } }, true)).toEqual({ route: "unusable" });
    expect(companyTransport({ ...metadata, apiKey: "synthetic" })).toEqual({ kind: "smtp", host: "smtp.resend.com", port: 465,
      secure: true, user: "resend", pass: "synthetic", fromEmail: "sender@example.invalid" });
    expect(() => companyTransport(metadata)).toThrow(/incomplete/);
    expect(withEmailDelivery([own], "company-a", false)).toEqual([own]);
    expect(withEmailDelivery([{ ...own, secretRef: "" }], "company-a", true)).toEqual([]);
  });

  it("preserves the existing shared route for other providers and inactive integrations", () => {
    for (const provider of ["smtp", "gmail", "server", undefined]) {
      const row = { id: "email", active: true, metadata: { provider }, secretRef: "x" };
      expect(companyMailRoute(row, true)).toEqual({ route: "shared", delivery: null });
      expect(companyMailRoute(row, false)).toEqual({ route: "unusable" });
    }
    expect(companyMailRoute({ active: false, metadata: { provider: "resend" } }, true)).toEqual({ route: "shared", delivery: null });
    expect(withEmailDelivery([], "company-a", true)).toEqual([{ id: "email", active: true }]);
    expect(withEmailDelivery([], "company-a", false)).toEqual([]);
  });
});
