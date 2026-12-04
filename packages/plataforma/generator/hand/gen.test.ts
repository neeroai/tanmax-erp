// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("refuses numeric placeholders before writing any output", () => {
  const temp = mkdtempSync(join(tmpdir(), "plataforma-gen-"));
  try {
    const generator = join(temp, "packages/plataforma/generator");
    const src = join(temp, "packages/plataforma/src");
    mkdirSync(generator, { recursive: true });
    mkdirSync(src, { recursive: true });
    copyFileSync(fileURLToPath(new URL("../gen.mjs", import.meta.url)), join(generator, "gen.mjs"));
    const sentinel = join(src, "sentinel.ts");
    writeFileSync(sentinel, "unchanged");
    const inputs = [
      { "@tanmax/plataforma/numeric-fixture-not-in-repo": { names: { EXAMPLE_LIMIT: "value" } } },
      {}, {}, { EXAMPLE_LIMIT: "number::0" }
    ].map((value, index) => {
      const file = join(temp, `${index}.json`);
      writeFileSync(file, JSON.stringify(value));
      return file;
    });
    const result = spawnSync("node", [join(generator, "gen.mjs"), ...inputs], { encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("numeric-fixture-not-in-repo: EXAMPLE_LIMIT");
    expect(readFileSync(sentinel, "utf8")).toBe("unchanged");
    expect(() => readFileSync(join(src, "numeric-fixture-not-in-repo.ts"))).toThrow();
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

// Fable review of 0bfa5ccac: an over.json zero and an untyped numeric-looking name also reach the output as 0.
it.each([
  ["an over.json zero", { EXAMPLE_LIMIT: "number::0" }, {}, "EXAMPLE_LIMIT"],
  ["a numeric name missing from consts.json", {}, {}, "EXAMPLE_TIMEOUT"],
  ["a MAX_ name missing from consts.json", {}, {}, "MAX_RETRY_WAVES"]
])("refuses %s", (_label, over, consts, name) => {
  const temp = mkdtempSync(join(tmpdir(), "plataforma-gen-"));
  try {
    const generator = join(temp, "packages/plataforma/generator");
    mkdirSync(generator, { recursive: true });
    copyFileSync(fileURLToPath(new URL("../gen.mjs", import.meta.url)), join(generator, "gen.mjs"));
    const inputs = [{ "@tanmax/plataforma/numeric-fixture-not-in-repo": { names: { [name]: "value" } } }, over, {}, consts].map((value, index) => {
      const file = join(temp, `${index}.json`);
      writeFileSync(file, JSON.stringify(value));
      return file;
    });
    const result = spawnSync("node", [join(generator, "gen.mjs"), ...inputs], { encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`numeric-fixture-not-in-repo: ${name}`);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
