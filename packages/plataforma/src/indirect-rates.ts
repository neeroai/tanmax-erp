// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { inertValue, looseValidator, returnEmptyArray } from "./_inert";

export const indirectBaseTypes: any = inertValue();
export const indirectPoolAccountValidator: any = looseValidator();
export const indirectPoolTypes: any = inertValue();
export const indirectRateEntryValidator: any = looseValidator();
export const indirectRatesFieldErrors = returnEmptyArray;
export const ICE_SCHEDULES: any = inertValue();
export const indirectPoolValidator: any = looseValidator();
export const contractRateCeilingValidator: any = looseValidator();

import { z } from "zod";

export const burdenSettingsValidator = z.object({}).catchall(z.any());
