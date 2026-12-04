// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { verifySaeSignature } from "./sae-signature.server";

// HMAC-SHA256 independently computed with OpenSSL over the literal bytes.
const valid = {
  companyId: "company-a",
  timestamp: "1700000000",
  nowSeconds: 1700000000,
  body: Buffer.from('{"companyId":"company-a"}', "utf8"),
  secret: Buffer.alloc(32, 0x11).toString("base64"),
  signature:
    "v1=a22d11effa0397a75e9fbc977ba4b5ed0632b8d471aec492e65c89eea7e525ac"
};

describe("SAE signature", () => {
  it("accepts the signed company and unmodified bytes at the five-minute boundary", () => {
    expect(verifySaeSignature(valid)).toBe(true);
    expect(verifySaeSignature({ ...valid, nowSeconds: 1700000300 })).toBe(true);
    expect(verifySaeSignature({ ...valid, nowSeconds: 1699999700 })).toBe(true);
  });

  it("rejects a changed company, body, key, signature or stale timestamp", () => {
    for (const input of [
      { ...valid, companyId: "company-b" },
      { ...valid, body: Buffer.from('{"companyId":"company-b"}') },
      { ...valid, secret: Buffer.alloc(32, 0x12).toString("base64") },
      { ...valid, signature: "v1=" + "0".repeat(64) },
      { ...valid, nowSeconds: 1700000301 },
      { ...valid, nowSeconds: 1699999699 }
    ])
      expect(verifySaeSignature(input)).toBe(false);
  });

  it("rejects missing, malformed and weak signing inputs", () => {
    for (const input of [
      { ...valid, secret: null },
      { ...valid, secret: "not base64" },
      { ...valid, secret: Buffer.alloc(31).toString("base64") },
      { ...valid, timestamp: "1700000000x" },
      { ...valid, signature: "v1=xyz" },
      { ...valid, nowSeconds: Number.NaN }
    ])
      expect(verifySaeSignature(input)).toBe(false);
  });
});
