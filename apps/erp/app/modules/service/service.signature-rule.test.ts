// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { expect, it } from "vitest";
import { visitTypeValidator } from "./service.visits";

it("preserves callers without a signature option and accepts explicit choices", () => {
  const oldInput = { name: "Service", kind: "Service", durationMinutes: 60, wholeDay: false, active: true };
  const oldResult = visitTypeValidator.safeParse(oldInput);
  expect(oldResult.success).toBe(true);
  if (oldResult.success) expect(oldResult.data.signatureRequirement).toBeUndefined();
  expect(visitTypeValidator.safeParse({ ...oldInput, signatureRequirement: "required" }).success).toBe(true);
  expect(visitTypeValidator.safeParse({ ...oldInput, signatureRequirement: "optional" }).success).toBe(true);
  expect(visitTypeValidator.safeParse({ ...oldInput, signatureRequirement: "unknown" }).success).toBe(false);
});

it("accepts explicit company requirements and refuses an incomplete or oversized configuration", () => {
  const base = { name: "Service", kind: "Service", durationMinutes: 60, wholeDay: false, active: true };
  const configured = { ...base, completionConfigured: "yes", completionChecklist: "Measure\nClean",
    completionBefore: 1, completionAfter: 2, completionGeneral: 0 };
  expect(visitTypeValidator.safeParse(configured).success).toBe(true);
  expect(visitTypeValidator.safeParse({ ...configured, completionBefore: 21 }).success).toBe(false);
  expect(visitTypeValidator.safeParse({ ...configured, completionGeneral: undefined }).success).toBe(false);
  expect(visitTypeValidator.safeParse({ ...configured, completionChecklist: Array(31).fill("Task").join("\n") }).success).toBe(false);
  expect(visitTypeValidator.safeParse(base).success).toBe(true);
});
