// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  lineEditRefusal,
  PRECIO_MINIMO_COTIZABLE,
  planLineFields,
  quotableRefusal,
  readLineFields,
  withManualOrigen
} from "./quotes.tanmax.campos";

const by = "user-1";
const at = "2026-12-02T10:00:00Z";

describe("planLineFields", () => {
  it("sets the second-level fields and keeps the other custom fields", () => {
    const plan = planLineFields({
      current: { origen: "manual", otro: 1 },
      edit: {
        zona: " Recámaras ",
        alcance: "Incluye instalación",
        baseMetraje: "de acuerdo a plano",
        incluyeMotor: true
      },
      by,
      at
    });
    expect(plan).toEqual({
      ok: true,
      customFields: {
        origen: "manual",
        otro: 1,
        zona: "Recámaras",
        alcance: "Incluye instalación",
        baseMetraje: "de acuerdo a plano",
        incluyeMotor: true
      }
    });
  });

  it("clears a text field sent empty", () => {
    const plan = planLineFields({
      current: { zona: "A" },
      edit: { zona: "  " },
      by,
      at
    });
    expect(plan.ok && plan.customFields.zona).toBeNull();
  });

  it("appends an observación and never rewrites the earlier ones", () => {
    const first = { texto: "uno", por: "u0", en: "2026-12-01T00:00:00Z" };
    const plan = planLineFields({
      current: { observaciones: [first] },
      edit: { observacion: " dos " },
      by,
      at
    });
    expect(plan.ok && plan.customFields.observaciones).toEqual([
      first,
      { texto: "dos", por: by, en: at }
    ]);
  });

  it("refuses an empty observación and an empty edit", () => {
    expect(
      planLineFields({ current: {}, edit: { observacion: "  " }, by, at }).ok
    ).toBe(false);
    expect(planLineFields({ current: {}, edit: {}, by, at }).ok).toBe(false);
  });

  it("refuses a non-boolean incluyeMotor", () => {
    expect(
      planLineFields({
        current: {},
        edit: { incluyeMotor: "si" as never },
        by,
        at
      }).ok
    ).toBe(false);
  });
});

describe("readLineFields", () => {
  it("reads empties as null and an empty list", () => {
    expect(readLineFields(null)).toEqual({
      zona: null,
      alcance: null,
      baseMetraje: null,
      incluyeMotor: null,
      observaciones: [],
      origen: null,
      marca: null,
      modelo: null
    });
  });

  it("drops malformed observaciones", () => {
    const ok = { texto: "a", por: "u", en: "t" };
    expect(
      readLineFields({ observaciones: [ok, "x", { texto: 1 }] }).observaciones
    ).toEqual([ok]);
  });
});

describe("withManualOrigen", () => {
  it("records origen manual", () => {
    expect(withManualOrigen({ a: 1 })).toEqual({ a: 1, origen: "manual" });
  });
});

describe("quotableRefusal (COT-B11)", () => {
  it("needs an active item priced above 1", () => {
    expect(PRECIO_MINIMO_COTIZABLE).toBe(1);
    expect(quotableRefusal({ active: true, unitSalePrice: 1.01 })).toBeNull();
    expect(
      quotableRefusal({ active: false, unitSalePrice: 500 })
    ).not.toBeNull();
    expect(quotableRefusal({ active: true, unitSalePrice: 1 })).not.toBeNull();
    expect(quotableRefusal({ active: true, unitSalePrice: 0 })).not.toBeNull();
    expect(
      quotableRefusal({ active: true, unitSalePrice: null })
    ).not.toBeNull();
  });
});

describe("lineEditRefusal", () => {
  const draft = { status: "Draft", revisionId: 0, revisionIds: [0] };
  it("allows a current quote in review", () => {
    expect(lineEditRefusal(draft)).toBeNull();
    expect(
      lineEditRefusal({ ...draft, status: "Technical Exception" })
    ).toBeNull();
  });
  it("refuses a quote that is not editable", () => {
    for (const status of ["Approved", "Sent", "Ordered", "Discard Requested"])
      expect(lineEditRefusal({ ...draft, status })).not.toBeNull();
  });
  it("refuses a replaced revision", () => {
    expect(lineEditRefusal({ ...draft, revisionIds: [0, 1] })).toMatch(
      /replaced/i
    );
  });
});
