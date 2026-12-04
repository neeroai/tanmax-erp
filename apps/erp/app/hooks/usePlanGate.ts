// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { usePlan } from "@carbon/react";
import {
  type GateSpec,
  planMeetsRequirement,
  resolveRequirement
} from "@tanmax/plataforma/plan";
import { useFlags } from "~/hooks/useFlags";

export function usePlanGate(spec: GateSpec) {
  const currentPlan = usePlan();
  const { isCloud } = useFlags();

  const requirement = resolveRequirement(spec);
  // Tanmax: single-tenant instance, every feature is enabled (the Community
  // edition used to gate the plan-restricted features here).
  const isGated = isCloud && !planMeetsRequirement(currentPlan, requirement);

  return { isGated, plan: currentPlan, allowedPlans: requirement };
}
