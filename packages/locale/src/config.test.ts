// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { localeForRequest } from "./config";

// The product ships in Spanish for Mexico: a browser set to English does not
// turn the app English; only a language the person picked (the cookie) does.
describe("localeForRequest", () => {
  it("renders Mexican Spanish when no language was picked, whatever the browser says", () => {
    expect(localeForRequest(null, "en-US")).toBe("es-MX");
    expect(localeForRequest("theme=zinc; mode=dark", "en-US")).toBe("es-MX");
  });

  it("keeps the browser's own Spanish region when the browser is Spanish", () => {
    expect(localeForRequest(null, "es-AR")).toBe("es-AR");
  });

  it("keeps the language the person picked", () => {
    expect(localeForRequest("theme=zinc; locale=en", "en-US")).toBe("en-US");
    expect(localeForRequest("locale=fr", "fr")).toBe("fr");
  });
});
