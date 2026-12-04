// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  isSinPlano,
  newQuoteFields,
  newQuoteValidator
} from "./quotes.tanmax.alta";

const answers = {
  customerId: "c1",
  proyecto: " Oficinas Polanco ",
  alcance: "Persianas del piso 12",
  ciudad: "",
  motorizacion: "no_se"
};

describe("quote without a drawing (COT-F7, COT-F8)", () => {
  it("needs the customer, the project and the scope", () => {
    expect(newQuoteValidator.safeParse(answers).success).toBe(true);
    for (const key of ["customerId", "proyecto", "alcance"]) {
      expect(
        newQuoteValidator.safeParse({ ...answers, [key]: "  " }).success
      ).toBe(key === "customerId");
      expect(
        newQuoteValidator.safeParse({ ...answers, [key]: "" }).success
      ).toBe(false);
    }
  });

  it("takes only the three motorization answers", () => {
    expect(
      newQuoteValidator.safeParse({ ...answers, motorizacion: "otro" }).success
    ).toBe(false);
  });

  it("uses the customer's city when none was typed", () => {
    const form = newQuoteValidator.parse(answers);
    expect(newQuoteFields(form, "Monterrey")).toEqual({
      proyecto: "Oficinas Polanco",
      alcance: "Persianas del piso 12",
      ciudad: "Monterrey",
      motorizacion: "no_se",
      sinPlano: true
    });
    expect(
      newQuoteFields({ ...form, ciudad: "Puebla" }, "Monterrey").ciudad
    ).toBe("Puebla");
    expect(newQuoteFields(form, null).ciudad).toBeNull();
  });

  it("only a quote made by hand has no drawing", () => {
    expect(isSinPlano({ sinPlano: true })).toBe(true);
    expect(isSinPlano({ proyecto: "Torre" })).toBe(false);
    expect(isSinPlano(null)).toBe(false);
  });
});
