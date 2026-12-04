// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { pagesOf } from "@carbon/database/access";
import { describe, expect, it } from "vitest";
import { addOnlyGrants } from "./permissions.server";

const base = (overrides: Partial<Parameters<typeof addOnlyGrants>[0]> = {}) =>
  addOnlyGrants({ admin: false, person: [], role: [], requested: [], ...overrides });

describe("addOnlyGrants", () => {
  it("stores nothing when the role already gives more than the request", () => {
    expect(
      base({
        role: [{ module: "Sales", page: null, level: "Full" }],
        requested: [{ module: "Sales", page: "sales.quotes", level: "View" }]
      })
    ).toEqual([]);
  });

  it("raises a page above what the role gives", () => {
    expect(
      base({
        role: [{ module: "Sales", page: null, level: "View" }],
        requested: [{ module: "Sales", page: "sales.quotes", level: "Edit" }]
      })
    ).toEqual([{ module: "Sales", page: "sales.quotes", level: "Edit" }]);
  });

  it("keeps a higher override of the person", () => {
    const person = [{ module: "Sales", page: "sales.quotes", level: "Full" as const }];
    expect(
      base({
        person,
        requested: [{ module: "Sales", page: "sales.quotes", level: "View" }]
      })
    ).toEqual(person);
  });

  it("applies a module request only to the pages it raises", () => {
    const result = base({
      role: [{ module: "Sales", page: "sales.customers", level: "Full" }],
      requested: [{ module: "Sales", page: null, level: "View" }]
    });
    const raised = pagesOf("sales").filter((page) => page !== "sales.customers");
    expect(result.map((g) => g.page).sort()).toEqual([...raised].sort());
    expect(result.every((g) => g.level === "View")).toBe(true);
  });

  it("leaves an Admin's grants as they are", () => {
    expect(
      base({
        admin: true,
        requested: [{ module: "Sales", page: "sales.quotes", level: "Full" }]
      })
    ).toEqual([]);
  });
});
