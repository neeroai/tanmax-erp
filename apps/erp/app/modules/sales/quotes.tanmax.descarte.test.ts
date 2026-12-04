// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  DISCARD_REASON_REQUIRED,
  discardRefusal,
  isDiscardable,
  normalizeReason,
  readDescarte,
  withDescarte
} from "./quotes.tanmax.descarte";

describe("normalizeReason", () => {
  it("trims, and returns null for anything empty or not text", () => {
    expect(normalizeReason("  cliente se arrepintió ")).toBe(
      "cliente se arrepintió"
    );
    expect(normalizeReason("   ")).toBeNull();
    expect(normalizeReason("")).toBeNull();
    expect(normalizeReason(undefined)).toBeNull();
    expect(normalizeReason(5)).toBeNull();
  });
});

describe("discardRefusal", () => {
  it("refuses a Discard Requested without a reason", () => {
    expect(discardRefusal("Discard Requested", undefined)).toBe(
      DISCARD_REASON_REQUIRED
    );
    expect(discardRefusal("Discard Requested", "  ")).toBe(
      DISCARD_REASON_REQUIRED
    );
  });

  it("accepts it with a reason, and ignores other statuses", () => {
    expect(discardRefusal("Discard Requested", "duplicada")).toBeNull();
    expect(discardRefusal("Draft", undefined)).toBeNull();
  });
});

describe("isDiscardable", () => {
  it("follows the state machine", () => {
    for (const s of ["Measuring", "Draft", "Approved", "Sent", "Accepted"])
      expect(isDiscardable(s)).toBe(true);
    for (const s of ["Ordered", "Cancelled", "Discard Requested", "Expired"])
      expect(isDiscardable(s)).toBe(false);
  });
});

describe("withDescarte / readDescarte", () => {
  const entry = {
    reason: "duplicada",
    by: "user-1",
    at: "2026-12-02T10:00:00Z"
  };

  it("stores motivo, por and en and keeps the other custom fields", () => {
    const next = withDescarte({ proyecto: "Torre", origen: "sae" }, entry);
    expect(next).toEqual({
      proyecto: "Torre",
      origen: "sae",
      descarte: { motivo: "duplicada", por: "user-1", en: entry.at }
    });
  });

  it("starts from nothing", () => {
    expect(withDescarte(null, entry).descarte).toBeDefined();
  });

  it("shows it only while Discard Requested or Cancelled", () => {
    const cf = withDescarte({}, entry);
    expect(readDescarte(cf, "Discard Requested")?.motivo).toBe("duplicada");
    expect(readDescarte(cf, "Cancelled")?.por).toBe("user-1");
    expect(readDescarte(cf, "Draft")).toBeNull();
    expect(readDescarte({}, "Cancelled")).toBeNull();
    expect(readDescarte({ descarte: "x" }, "Cancelled")).toBeNull();
  });
});
