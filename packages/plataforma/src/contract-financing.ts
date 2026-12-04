// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { looseValidator } from "./_inert";

export type FinancingOverride = any;
export const SF1443_LINE_LABELS: Record<string, any> = {};
export type Sf1443Line = any;
export const financingApproveValidator: any = looseValidator();
export const financingOverrideValidator: any = looseValidator();
export const contractFinancingRateValidator: any = looseValidator();
export const contractFinancingTermsValidator: any = looseValidator();
export const financingRequestValidator: any = looseValidator();
export const pbpEventCompleteValidator: any = looseValidator();
export const pbpEventValidator: any = looseValidator();

// .ai/plans/2026-10-12-wbs-interop-and-contract-financing.md:526: whole dollars.
export const SF1443_WHOLE_DOLLAR_SCALE = 0;
