// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  DEFAULT_TABLES,
  Refusal,
  parseOptions,
  toBalances,
  toBatchElement, hasKey
} from "./sae-inbound-pull";

const base = [
  "--source-url-env",
  "SRC",
  "--target-url-env",
  "TGT",
  "--company",
  "c1",
  "--source",
  "sas1"
];
const ephemeral = [...base.slice(0, 6), "--ephemeral-source"];

describe("parseOptions", () => {
  it("parses with defaults", () => {
    expect(parseOptions(base)).toEqual({
      sourceUrlEnv: "SRC",
      targetUrlEnv: "TGT",
      company: "c1",
      source: "sas1",
      ephemeralSource: false,
      tables: DEFAULT_TABLES,
      since: null,
      batch: 1000,
      reconcile: false,
      apply: false
    });
  });
  it("reads tables, since, batch, reconcile and apply", () => {
    const o = parseOptions([
      ...base,
      "--tables",
      "CONC01, CUEN_M01",
      "--since",
      "2026-12-01T00:00:00Z",
      "--batch",
      "50",
      "--reconcile",
      "--apply"
    ]);
    expect(o).toMatchObject({
      tables: ["CONC01", "CUEN_M01"],
      since: "2026-12-01T00:00:00Z",
      batch: 50,
      reconcile: true,
      apply: true
    });
  });
  it("accepts an ephemeral source in a dry run", () => {
    expect(parseOptions(ephemeral)).toMatchObject({
      ephemeralSource: true,
      source: null
    });
  });
  it.each([
    ["a missing company", base.filter((_, i) => i !== 4 && i !== 5)],
    ["neither source", ephemeral.slice(0, 6)],
    ["both sources", [...base, "--ephemeral-source"]],
    ["an ephemeral source with --apply", [...ephemeral, "--apply"]],
    ["a bad batch", [...base, "--batch", "0"]],
    ["a bad since", [...base, "--since", "yesterday-ish"]]
  ])("refuses %s", (_name, argv) => {
    expect(() => parseOptions(argv)).toThrow(Refusal);
  });
});

describe("toBatchElement", () => {
  it("maps a live row", () => {
    expect(
      toBatchElement({
        tabla: "CONC01",
        llave: "10",
        version_sae: "2026-12-01 10:00:00.123456+00",
        datos: { NUM_CPTO: 10 },
        eliminado_at: null
      })
    ).toEqual({
      table: "CONC01",
      key: "10",
      version: "2026-12-01 10:00:00.123456+00",
      data: { NUM_CPTO: 10 },
      deleted: false
    });
  });
  it("marks a deleted row and keeps a missing version null", () => {
    expect(
      toBatchElement({
        tabla: "CUEN_M01",
        llave: "k",
        version_sae: null,
        datos: {},
        eliminado_at: "2026-12-02 00:00:00+00"
      })
    ).toMatchObject({ version: null, deleted: true });
  });
});

describe("toBalances", () => {
  it("maps 1 and 2 to MXN and USD, skips and counts the rest", () => {
    expect(
      toBalances([
        { cve_clie: "     C1", num_moned: 2, sum: "60.00" },
        { cve_clie: "     C2", num_moned: 1, sum: 1850.5 },
        { cve_clie: "     C3", num_moned: 3, sum: "5" },
        { cve_clie: "     C4", num_moned: 3, sum: "7" }
      ])
    ).toEqual({
      balances: [
        { account: "     C1", currency: "USD", balance: "60.00" },
        { account: "     C2", currency: "MXN", balance: "1850.5" }
      ],
      skipped: { "3": 2 }
    });
  });
});

describe("hasKey", () => {
  it("a blank SAE key is not landed, a spaced one is", () => {
    expect(hasKey({ llave: "" })).toBe(false);
    expect(hasKey({ llave: "   " })).toBe(false);
    expect(hasKey({ llave: "      C1" })).toBe(true);
  });
});
