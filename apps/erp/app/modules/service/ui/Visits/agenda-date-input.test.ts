// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { expect, it } from "vitest";
import { visitAgendaDate } from "./agenda-period";

it("uses the company day when an agenda link has no valid calendar date", () => {
  expect(visitAgendaDate(null, "2027-01-04")).toBe("2027-01-04");
  expect(visitAgendaDate("", "2027-01-04")).toBe("2027-01-04");
  expect(visitAgendaDate("2027-02-30", "2027-01-04")).toBe("2027-01-04");
  expect(visitAgendaDate("not-a-date", "2027-01-04")).toBe("2027-01-04");
  expect(visitAgendaDate("2028-02-29", "2027-01-04")).toBe("2028-02-29");
});
