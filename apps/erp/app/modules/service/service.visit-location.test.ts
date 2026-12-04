// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { resolveVisitLocation } from "./service.visit-location";

describe("preserved visit location", () => {
  const carbon = { name: "Site", addressLine1: "Original", city: "Mexico" };
  it("reads the Carbon creation snapshot instead of a current site", () => {
    expect(resolveVisitLocation(carbon, null)).toEqual({
      site: "Site",
      address: "Original, Mexico",
      destination: null,
      origin: "carbon"
    });
    expect(resolveVisitLocation(null, null)).toBeNull();
    expect(resolveVisitLocation(carbon, null, "Gate A")?.destination).toBe(
      "Gate A"
    );
  });
  it("keeps the destination from a converted customer request", () => {
    expect(
      resolveVisitLocation(carbon, {
        provenance: "carbon-compatibility",
        legacySnapshot: { destination: "Floor 2" }
      })?.destination
    ).toBe("Floor 2");
    expect(
      resolveVisitLocation(null, {
        provenance: "carbon-compatibility",
        legacySnapshot: { destination: "Floor 2" }
      })
    ).toEqual({
      site: null,
      address: null,
      destination: "Floor 2",
      origin: "carbon"
    });
  });
  it("uses the original legacy snapshot instead of the Carbon placeholder", () => {
    const appointment = {
      provenance: "legacy-import",
      legacySnapshot: {
        location_snapshot: {
          name: "Old site",
          address: { street: "Old street", city: "Puebla" }
        },
        destination: "Gate B"
      }
    };
    expect(resolveVisitLocation(carbon, appointment)).toEqual({
      site: "Old site",
      address: "Old street, Puebla",
      destination: "Gate B",
      origin: "legacy"
    });
    expect(
      resolveVisitLocation(carbon, { ...appointment, legacySnapshot: {} })
    ).toBeNull();
    expect(
      resolveVisitLocation(carbon, {
        ...appointment,
        legacySnapshot: { destination: "Gate B" }
      })
    ).toEqual({
      site: null,
      address: null,
      destination: "Gate B",
      origin: "legacy"
    });
  });
  it("does not guess a location for unverified provenance", () => {
    expect(
      resolveVisitLocation(carbon, {
        provenance: "unverified",
        legacySnapshot: {}
      })
    ).toBeNull();
    expect(
      resolveVisitLocation(carbon, {
        provenance: "future-kind",
        legacySnapshot: {}
      })
    ).toBeNull();
  });
});
