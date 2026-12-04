// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { expect, it } from "vitest";
import { formatServiceVisitWindow } from "../../../../packages/documents/src/email/ServiceVisitAcknowledgmentEmail";

it("shows both calendar days and daylight-saving offsets in the customer's zone", () => {
  const boundary = formatServiceVisitWindow({ startsAt: "2027-01-01T05:30:00Z", endsAt: "2027-01-01T06:30:00Z", timezone: "America/Mexico_City", rank: 1 });
  expect(boundary).toMatch(/31.*2026/);
  expect(boundary).toMatch(/1.*2027/);
  expect(boundary).toContain("America/Mexico_City");
  const repeatedHour = formatServiceVisitWindow({ startsAt: "2026-11-01T05:30:00Z", endsAt: "2026-11-01T06:30:00Z", timezone: "America/New_York", rank: 1 });
  expect(repeatedHour).toContain("GMT-4");
  expect(repeatedHour).toContain("GMT-5");
  expect(repeatedHour).toContain("America/New_York");
});
