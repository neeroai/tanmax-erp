// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// COT-B6: a typed quantity records its author.

import { describe, expect, it } from "vitest";
import { withCantidadOrigen } from "./quotes.tanmax.cantidad";

describe("withCantidadOrigen", () => {
  it("records override, author and time and keeps the other fields", () => {
    expect(
      withCantidadOrigen(
        { origen: "manual", zona: "Sala" },
        { by: "user-1", at: "2026-12-02T10:00:00.000Z" }
      )
    ).toEqual({
      origen: "manual",
      zona: "Sala",
      cantidadOrigen: "override",
      cantidadPor: "user-1",
      cantidadEn: "2026-12-02T10:00:00.000Z"
    });
  });

  it("starts from nothing when the fields are not an object", () => {
    for (const current of [null, undefined, [], "x"]) {
      expect(withCantidadOrigen(current, { by: "u", at: "t" })).toMatchObject({
        cantidadOrigen: "override"
      });
    }
  });
});
