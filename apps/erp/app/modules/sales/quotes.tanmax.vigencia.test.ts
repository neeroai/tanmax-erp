// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  diasRestantes,
  notaDeVigencia,
  resolveVigencia,
  validVigencia
} from "./quotes.tanmax.vigencia";

// 2026-12-02 12:00 in Mexico City.
const now = new Date("2026-12-02T18:00:00Z");

describe("vigencia at approval (COT-C14)", () => {
  it("is approval plus 15 days when the executive set no date", () => {
    expect(resolveVigencia("Draft", null, now)).toBe("2026-12-17");
  });

  it("is the date the executive set", () => {
    expect(resolveVigencia("Draft", "2027-01-31", now)).toBe("2027-01-31");
    expect(resolveVigencia("Draft", "2026-12-02", now)).toBe("2026-12-02");
  });

  it("ignores a date that already passed", () => {
    expect(resolveVigencia("Draft", "2026-12-01", now)).toBe("2026-12-17");
  });

  it("stays as approved when a sent quote is sent again", () => {
    expect(resolveVigencia("Sent", "2026-11-20", now)).toBe("2026-11-20");
  });
});

describe("the date the executive types", () => {
  it("takes today or later, and empty for the default", () => {
    expect(validVigencia("2026-12-02", now)).toBe(true);
    expect(validVigencia("", now)).toBe(true);
    expect(validVigencia(null, now)).toBe(true);
  });

  it("refuses a past or impossible date", () => {
    expect(validVigencia("2026-12-01", now)).toBe(false);
    expect(validVigencia("2026-13-40", now)).toBe(false);
  });
});

describe("days left", () => {
  it("counts whole days, 0 on the last one, negative after", () => {
    expect(diasRestantes("2026-12-17", "2026-12-02")).toBe(15);
    expect(diasRestantes("2026-12-02", "2026-12-02")).toBe(0);
    expect(diasRestantes("2026-12-01", "2026-12-02")).toBe(-1);
    expect(diasRestantes(null, "2026-12-02")).toBeNull();
  });
});

describe("the validity note of the PDF", () => {
  it("keeps the standard note for 15 days, states the date for any other", () => {
    expect(notaDeVigencia("2026-12-17", "2026-12-02")).toBe(
      "La vigencia de esta cotización es de 15 días."
    );
    expect(notaDeVigencia("2027-01-31", "2026-12-02")).toBe(
      "Esta cotización es válida hasta el 31/01/2027."
    );
  });
});
