// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  type SvixHeaders,
  verifyMetaSignature,
  verifySvixSignature
} from "./inbox-signature.server";

// Svix's published test vector (docs.svix.com, "verifying payloads manually").
const SVIX_SECRET = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
const SVIX_BODY = '{"test": 2432232314}';
const SVIX_TS = 1614265330;
const svix = (overrides: Partial<SvixHeaders> = {}): SvixHeaders => ({
  id: "msg_p5jXN8AQM9LWM0D4loKWxJek",
  timestamp: String(SVIX_TS),
  signature: "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
  ...overrides
});

describe("verifySvixSignature", () => {
  it("accepts the published vector inside the tolerance", () => {
    expect(
      verifySvixSignature(SVIX_BODY, svix(), SVIX_SECRET, SVIX_TS + 10)
    ).toBe(true);
  });

  it("accepts a secret without the whsec_ prefix", () => {
    expect(
      verifySvixSignature(
        SVIX_BODY,
        svix(),
        SVIX_SECRET.slice("whsec_".length),
        SVIX_TS
      )
    ).toBe(true);
  });

  it("accepts when any signature of the list matches", () => {
    const signature = `v1,AAAA v2,zzzz ${svix().signature}`;
    expect(
      verifySvixSignature(SVIX_BODY, svix({ signature }), SVIX_SECRET, SVIX_TS)
    ).toBe(true);
  });

  it.each([
    ["a changed body", '{"test": 2432232315}', svix(), SVIX_SECRET, SVIX_TS],
    [
      "another secret",
      SVIX_BODY,
      svix(),
      "whsec_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      SVIX_TS
    ],
    ["no id", SVIX_BODY, svix({ id: null }), SVIX_SECRET, SVIX_TS],
    [
      "no timestamp",
      SVIX_BODY,
      svix({ timestamp: null }),
      SVIX_SECRET,
      SVIX_TS
    ],
    [
      "no signature",
      SVIX_BODY,
      svix({ signature: null }),
      SVIX_SECRET,
      SVIX_TS
    ],
    ["an empty secret", SVIX_BODY, svix(), "", SVIX_TS],
    [
      "a non numeric timestamp",
      SVIX_BODY,
      svix({ timestamp: "12ab" }),
      SVIX_SECRET,
      SVIX_TS
    ],
    ["a timestamp 301 s old", SVIX_BODY, svix(), SVIX_SECRET, SVIX_TS + 301],
    [
      "a timestamp 301 s in the future",
      SVIX_BODY,
      svix(),
      SVIX_SECRET,
      SVIX_TS - 301
    ],
    [
      "a signature of another version",
      SVIX_BODY,
      svix({ signature: "v2,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=" }),
      SVIX_SECRET,
      SVIX_TS
    ]
  ])("refuses %s", (_name, body, headers, secret, now) => {
    expect(verifySvixSignature(body, headers, secret, now)).toBe(false);
  });

  it("accepts a timestamp exactly 300 s away", () => {
    expect(
      verifySvixSignature(SVIX_BODY, svix(), SVIX_SECRET, SVIX_TS + 300)
    ).toBe(true);
  });
});

// HMAC-SHA256 of BODY with "app-secret-1", computed once with node:crypto.
const META_BODY = '{"object":"whatsapp_business_account","entry":[]}';
const META_HEX =
  "0ca28c0f1996234eb6829e59ad3c11a18161f6eb043943d601e420c312432cdf";

describe("verifyMetaSignature", () => {
  it("accepts the HMAC of the raw body", () => {
    expect(
      verifyMetaSignature(META_BODY, `sha256=${META_HEX}`, "app-secret-1")
    ).toBe(true);
  });

  it("accepts an uppercase hex digest", () => {
    expect(
      verifyMetaSignature(
        META_BODY,
        `sha256=${META_HEX.toUpperCase()}`,
        "app-secret-1"
      )
    ).toBe(true);
  });

  it.each([
    ["a changed body", `${META_BODY} `, `sha256=${META_HEX}`, "app-secret-1"],
    ["another secret", META_BODY, `sha256=${META_HEX}`, "app-secret-2"],
    ["no secret", META_BODY, `sha256=${META_HEX}`, undefined],
    ["an empty secret", META_BODY, `sha256=${META_HEX}`, ""],
    ["no header", META_BODY, null, "app-secret-1"],
    [
      "a header without the sha256= prefix",
      META_BODY,
      META_HEX,
      "app-secret-1"
    ],
    ["a short digest", META_BODY, "sha256=0ca28c0f", "app-secret-1"],
    ["a non hex digest", META_BODY, `sha256=${"z".repeat(64)}`, "app-secret-1"]
  ])("refuses %s", (_name, body, header, secret) => {
    expect(verifyMetaSignature(body, header, secret)).toBe(false);
  });
});
