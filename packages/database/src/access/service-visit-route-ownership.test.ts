// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { pageOfUrl } from "./registry";

describe("service visit page ownership", () => {
  it.each([
    "/x/service-jobs/visits",
    "/x/service-jobs/visit-requests",
    "/x/service-jobs/visit-notices",
    "/x/service-visit-request/request-a",
    "/x/service-visit-request/request-a/options"
  ])("maps %s to the visit permission", (path) => {
    expect(pageOfUrl(path)).toBe("service.visits");
  });
  it("retains the job and schedule permissions on their own routes", () => {
    expect(pageOfUrl("/x/service-jobs")).toBe("service.jobs");
    expect(pageOfUrl("/x/service-jobs/schedule")).toBe("service.schedule");
  });
});
