// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  fechaDeAprobacion,
  hasFolio,
  vigenciaHasta
} from "./quotes.tanmax.envio";

describe("hasFolio", () => {
  it("accepts COT- plus six digits", () => {
    expect(hasFolio("COT-001001")).toBe(true);
  });
  it("refuses Carbon's own number, a short folio and empty", () => {
    expect(hasFolio("Q000015")).toBe(false);
    expect(hasFolio("COT-1001")).toBe(false);
    expect(hasFolio("")).toBe(false);
  });
  it("refuses extra characters around the folio", () => {
    expect(hasFolio("COT-0010011")).toBe(false);
    expect(hasFolio(" COT-001001")).toBe(false);
  });
});

describe("vigenciaHasta", () => {
  it("counts from the Mexico City date, not the UTC one", () => {
    expect(vigenciaHasta(new Date("2026-12-01T05:30:00Z"))).toBe("2026-12-15");
  });
  it("uses the same day once it is the 1st in Mexico City", () => {
    expect(vigenciaHasta(new Date("2026-12-01T18:00:00Z"))).toBe("2026-12-16");
  });
  it("rolls over month and year", () => {
    expect(vigenciaHasta(new Date("2026-12-20T18:00:00Z"))).toBe("2027-01-04");
  });
});

describe("fechaDeAprobacion", () => {
  it("is the vigencia minus 15 days", () => {
    expect(fechaDeAprobacion("2027-01-04")).toBe("2026-12-20");
    expect(fechaDeAprobacion("2026-12-15")).toBe("2026-11-30");
  });
});
