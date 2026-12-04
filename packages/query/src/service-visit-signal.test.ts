// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { expect, it } from "vitest";
import { companyTopic } from "./companyTopic";
import { matchesFilter } from "./realtimeFilter";

it("revalidates filtered visit pages from the identifier-free signal", () => {
  const signal = { ids: null, parents: null };
  expect(companyTopic("a", "serviceVisit")).toBe("company:a:serviceVisitSignal");
  expect(companyTopic("a", "serviceVisitPiece")).toBe("company:a:serviceVisitPieceSignal");
  expect(companyTopic("a", "serviceVisitEvent")).toBe("company:a:serviceVisitEventSignal");
  expect(matchesFilter("id=eq.visit-a", signal)).toBe(true);
  expect(matchesFilter("serviceVisitId=eq.visit-a", signal)).toBe(true);
  expect(companyTopic("a", "crew")).toBe("company:a:crew");
});
