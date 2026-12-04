// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  missingRequirements,
  type RequirementMark,
  requirementRefusal,
  requirementStates,
  takesRequirements
} from "./orders.tanmax.requisitos";

const mark = (
  requirement: string,
  met: boolean,
  createdAt: string
): RequirementMark => ({
  id: createdAt,
  requirement,
  met,
  note: null,
  hasFile: met,
  createdBy: "u",
  createdAt
});

describe("order requirements (PED-G1, G2)", () => {
  it("are four and all missing with no mark", () => {
    const states = requirementStates([]);
    expect(states.map((s) => s.code)).toEqual([
      "planos_fichas",
      "cotizacion_firmada",
      "oc_sp_cliente",
      "datos_faltantes"
    ]);
    expect(missingRequirements(states)).toHaveLength(4);
    expect(states.every((s) => s.state === "missing")).toBe(true);
  });

  it("take the latest mark, in any order", () => {
    const states = requirementStates([
      mark("planos_fichas", true, "2026-12-02T10:00:00Z"),
      mark("planos_fichas", false, "2026-12-03T10:00:00Z"),
      mark("oc_sp_cliente", true, "2026-12-03T10:00:00Z"),
      mark("oc_sp_cliente", false, "2026-12-01T10:00:00Z")
    ]);
    expect(states[0]!.state).toBe("pending");
    expect(states[2]!.state).toBe("met");
    expect(missingRequirements(states)).toHaveLength(3);
  });

  it("compares instants, not text", () => {
    const states = requirementStates([
      mark("planos_fichas", true, "2026-12-02T23:30:00-06:00"),
      mark("planos_fichas", false, "2026-12-03T01:00:00Z")
    ]);
    expect(states[0]!.state).toBe("met");
  });
});

describe("what a mark needs (PED-G2)", () => {
  const base = { met: true, note: null, hasFile: false } as const;

  it("a met document needs its file", () => {
    for (const requirement of [
      "planos_fichas",
      "cotizacion_firmada",
      "oc_sp_cliente"
    ] as const) {
      expect(requirementRefusal({ ...base, requirement })).toBe("file");
      expect(
        requirementRefusal({ ...base, requirement, hasFile: true })
      ).toBeNull();
      expect(
        requirementRefusal({ ...base, requirement, met: false })
      ).toBeNull();
    }
  });

  it("pending customer data says which data is missing", () => {
    const requirement = "datos_faltantes" as const;
    expect(requirementRefusal({ ...base, requirement, met: false })).toBe(
      "note"
    );
    expect(
      requirementRefusal({ ...base, requirement, met: false, note: "RFC" })
    ).toBeNull();
    expect(requirementRefusal({ ...base, requirement })).toBeNull();
  });
});

describe("a production order (PED-G4)", () => {
  it("carries none", () => {
    expect(takesRequirements("produccion")).toBe(false);
    expect(takesRequirements("unico")).toBe(true);
    expect(takesRequirements(null)).toBe(true);
  });
});
