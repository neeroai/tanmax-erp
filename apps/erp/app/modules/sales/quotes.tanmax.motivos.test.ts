// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  DISCARD_MOTIVES,
  discardMotive,
  discardReason
} from "./quotes.tanmax.descarte";

describe("discard motives (COT-E13)", () => {
  it("are the seven Javier approved, in order", () => {
    expect(DISCARD_MOTIVES).toEqual([
      "Precio",
      "Tiempo de entrega",
      "Eligió a la competencia",
      "El cliente canceló el proyecto",
      "Sin respuesta del cliente",
      "Duplicada o capturada por error",
      "Otro"
    ]);
  });

  it("keeps the motive readable after an optional note", () => {
    expect(discardReason("Precio", "  ")).toBe("Precio");
    expect(discardReason("Otro", " cambió de marca ")).toBe(
      "Otro: cambió de marca"
    );
    for (const motive of DISCARD_MOTIVES) {
      expect(discardMotive(discardReason(motive, ""))).toBe(motive);
      expect(discardMotive(discardReason(motive, "nota"))).toBe(motive);
    }
  });

  it("does not guess the motive of an older free text", () => {
    expect(discardMotive("Precio alto")).toBeNull();
  });
});
