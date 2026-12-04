// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { addressForMap, mapUrl, siteLine } from "./visit-location";

describe("visit location", () => {
  it("keeps the site name visible but does not navigate to a name alone", () => {
    const site = { name: "North warehouse", address: null };
    expect(siteLine(site)).toBe("North warehouse");
    expect(addressForMap(site)).toBeNull();
    expect(addressForMap(null)).toBeNull();
  });

  it("does not navigate to a partial address without a street", () => {
    const site = {
      name: "North warehouse",
      address: {
        addressLine1: " ",
        addressLine2: null,
        city: "Monterrey",
        stateProvince: "NL",
        postalCode: null
      }
    };
    expect(addressForMap(site)).toBeNull();
  });

  it("maps a street address with its locality, safely encoded", () => {
    const site = {
      name: "North warehouse",
      address: {
        addressLine1: "Av. Norte #5",
        addressLine2: "Suite 2",
        city: "Monterrey",
        stateProvince: "NL",
        postalCode: "64000"
      }
    };
    const address = addressForMap(site);
    expect(address).toBe("Av. Norte #5, Suite 2, Monterrey, NL, 64000");
    expect(mapUrl(address!)).toBe(
      "https://www.google.com/maps/search/?api=1&query=Av.%20Norte%20%235%2C%20Suite%202%2C%20Monterrey%2C%20NL%2C%2064000"
    );
  });
});
