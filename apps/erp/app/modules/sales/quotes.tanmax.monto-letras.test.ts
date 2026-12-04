// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { montoEnLetras } from "./quotes.tanmax.monto-letras";

describe("montoEnLetras", () => {
  it("writes the amount as Tanmax's sheet does", () => {
    expect(montoEnLetras(20128.53)).toBe(
      "VEINTE MIL CIENTO VEINTIOCHO DÓLARES 53/100 USD"
    );
    expect(montoEnLetras(635.41)).toBe(
      "SEISCIENTOS TREINTA Y CINCO DÓLARES 41/100 USD"
    );
  });
  it("handles zero, mil, apócope and a cent that rounds up", () => {
    expect(montoEnLetras(0)).toBe("CERO DÓLARES 00/100 USD");
    expect(montoEnLetras(1000)).toBe("MIL DÓLARES 00/100 USD");
    expect(montoEnLetras(21000)).toBe("VEINTIÚN MIL DÓLARES 00/100 USD");
    expect(montoEnLetras(1.999)).toBe("DOS DÓLARES 00/100 USD");
  });
});
