// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.
import type { SyncProviderCapabilities } from "./index";

export function resolveCapabilities(..._args: any[]): SyncProviderCapabilities {
  return {};
}
