// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only. Carbon shows it when
// the plan lacks role authoring; Tanmax v1 has no plans (companyHasFeature is
// always true), so the route never reaches it and it renders nothing.

export default function EmployeeTypesUpgradeOverlay() {
  return null;
}
