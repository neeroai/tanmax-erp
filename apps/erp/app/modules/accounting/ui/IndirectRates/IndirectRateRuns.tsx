// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { placeholderComponent } from "@tanmax/plataforma/_inert";

export type IndirectRateRunRow = any;
export type LockedPeriod = any;
const Default = placeholderComponent<{
  onFiscalYearChange?: (value: string) => void;
}>("IndirectRateRuns");
export default Default;
