// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { noRawColorsInReact } from "./no-raw-colors-in-react";

const scan = (contents: string, file = "packages/react/src/Badge.tsx") =>
  noRawColorsInReact.scan(file, contents).map((v) => v.snippet);

describe("noRawColorsInReact", () => {
  it("flags Badge's green variant as it was before f7d1f3955d3b", () => {
    // git show f7d1f3955d3b^:packages/react/src/Badge.tsx
    const before = `        green:\n          "border-emerald-600/20 bg-emerald-500/10 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400 dark:border-emerald-500/20",\n`;
    expect(scan(before)).toEqual([
      "border-emerald-600/20",
      "bg-emerald-500/10",
      "text-emerald-700",
      "bg-emerald-500/15",
      "text-emerald-400",
      "border-emerald-500/20"
    ]);
    const after = `        green: "border-success/20 bg-success-subtle text-success",\n`;
    expect(scan(after)).toEqual([]);
  });

  it("flags palette classes and hex, rgb() and hsl() literals in a component", () => {
    expect(
      scan(
        `const a = "text-emerald-700 dark:bg-white/10 border-black";\nconst b = "#96262b";\nconst c = "shadow-[0_0_0_1px_rgba(0,0,0,1)]";\nconst d = "hsl(0 0% 5%)";\n`
      )
    ).toEqual([
      "text-emerald-700",
      "bg-white/10",
      "border-black",
      "#96262b",
      "rgba(",
      "hsl(0"
    ]);
  });

  it("accepts token classes and variables", () => {
    expect(
      scan(
        `const a = "bg-warning-subtle text-warning border-border bg-scrim/40 shadow-overlay";\nconst b = "hsl(var(--border) / 0.5)";\nconst c = "color-mix(in oklab, var(--status-info-fg) 20%, transparent)";\nconst d = "[&_line[stroke='#ccc']]:stroke-border";\n`
      )
    ).toEqual([]);
  });

  it("skips content-color files, tests and code outside packages/react", () => {
    const literal = `const a = "#ff0000 text-red-500";\n`;
    expect(scan(literal, "packages/react/src/ColorPicker.tsx")).toEqual([]);
    expect(
      scan(literal, "packages/react/src/__tests__/Badge.test.tsx")
    ).toEqual([]);
    expect(scan(literal, "apps/erp/app/components/Chart.tsx")).toEqual([]);
  });
});
