// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { looseValidator, returnNull } from "./_inert";

export const elementEarnedValueValidator: any = looseValidator();
export const projectControlSettingsValidator: any = looseValidator();
export const stopWorkValidator: any = looseValidator();
export type BudgetCheckInput = any;
export type BudgetCheckResult = any;
export const stopWorkEnd = returnNull;
