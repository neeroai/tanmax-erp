// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Tanmax ERP v1 renders in Spanish by default (DEFAULT_LANGUAGE "es"), so a
// message marked for translation without a Spanish string shows English on
// screen. Every msgid in the Spanish catalogs carries a msgstr.
const untranslated = (catalog: string) =>
  readFileSync(join(__dirname, "../locales/es", `${catalog}.po`), "utf8")
    .split(/\n\n+/)
    .filter(
      (entry) => /^msgid "/m.test(entry) && !/^msgid ""\nmsgstr/m.test(entry)
    )
    .filter(
      (entry) => /^msgstr ""$/m.test(entry) && !/^msgstr ""\n"/m.test(entry)
    )
    .map((entry) => entry.match(/^msgid "(.*)"$/m)?.[1] ?? entry);

describe("Spanish catalogs", () => {
  it.each(["erp", "mes"])(
    "translate every message of the %s catalog",
    (catalog) => {
      expect(untranslated(catalog)).toEqual([]);
    }
  );
});
