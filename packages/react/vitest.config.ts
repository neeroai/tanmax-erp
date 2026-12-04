// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import base from "@carbon/config/vitest";
import { defineConfig, mergeConfig } from "vitest/config";

// Every component marks its copy with `@lingui/react/macro` (DS-4), which the
// apps compile through the Lingui Vite plugin. A component test renders without
// that plugin or an I18nProvider, so the setup file stands in for the macro.
export default mergeConfig(
  base,
  defineConfig({ test: { setupFiles: ["./vitest.setup.ts"] } })
);
