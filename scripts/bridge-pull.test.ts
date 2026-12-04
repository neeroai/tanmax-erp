// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  Refusal,
  checkBatch,
  formatSummary,
  parseOptions,
  summarize,
  urlFromEnv
} from "./bridge-pull";

const base = [
  "--source-url-env",
  "SRC",
  "--target-url-env",
  "TGT",
  "--company",
  "c1",
  "--source",
  "legacy"
];

describe("parseOptions", () => {
  it("parses with defaults", () => {
    expect(parseOptions(base)).toEqual({
      sourceUrlEnv: "SRC",
      targetUrlEnv: "TGT",
      company: "c1",
      source: "legacy",
      batch: 1000,
      apply: false
    });
  });
  it("reads --batch and --apply", () => {
    const o = parseOptions([...base, "--batch", "50", "--apply"]);
    expect(o.batch).toBe(50);
    expect(o.apply).toBe(true);
  });
  it("refuses a missing company", () => {
    expect(() =>
      parseOptions(base.filter((_, i) => i !== 4 && i !== 5))
    ).toThrow(Refusal);
  });
  it("refuses a bad batch", () => {
    expect(() => parseOptions([...base, "--batch", "0"])).toThrow(Refusal);
    expect(() => parseOptions([...base, "--batch", "x"])).toThrow(Refusal);
  });
});

describe("urlFromEnv", () => {
  it("refuses a missing variable without printing a value", () => {
    expect(() => urlFromEnv({}, "SRC")).toThrow(Refusal);
    expect(urlFromEnv({ SRC: "postgres://x" }, "SRC")).toBe("postgres://x");
  });
});

describe("checkBatch", () => {
  it("returns the last seq", () => {
    expect(
      checkBatch(
        [
          { seq: "6", table: "a", op: "I" },
          { seq: 9, table: "a", op: "U" }
        ],
        5
      )
    ).toBe(9);
  });
  it("refuses a seq not greater than the cursor or the previous one", () => {
    expect(() => checkBatch([{ seq: 5, table: "a", op: "I" }], 5)).toThrow(
      Refusal
    );
    expect(() =>
      checkBatch(
        [
          { seq: 7, table: "a", op: "I" },
          { seq: 7, table: "a", op: "U" }
        ],
        5
      )
    ).toThrow(Refusal);
  });
});

describe("summarize", () => {
  it("counts per table and op", () => {
    const s = summarize([
      { seq: 1, table: "b", op: "I" },
      { seq: 2, table: "a", op: "I" },
      { seq: 3, table: "a", op: "I" },
      { seq: 4, table: "a", op: "D" }
    ]);
    expect(s).toEqual({ a: { I: 2, D: 1 }, b: { I: 1 } });
    const lines = formatSummary(s);
    expect(lines[0]).toContain("D=1 I=2");
    expect(lines[1]).toContain("I=1");
  });
});
