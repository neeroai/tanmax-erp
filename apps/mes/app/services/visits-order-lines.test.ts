// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Database } from "@carbon/database";
import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { getVisitOrderLines, getVisitPieces } from "./visits.service";

it("reads every order line within the visit's company and order, and retains piece links", async () => {
  const lines = [
    ...Array.from({ length: 1001 }, (_, index) => ({
      id: `line-${String(index).padStart(4, "0")}`,
      description: `Window ${index}`,
      saleQuantity: 1,
      companyId: "company-1",
      salesOrderId: "order-1"
    })),
    {
      id: "other-order",
      description: "Other",
      saleQuantity: 1,
      companyId: "company-1",
      salesOrderId: "order-2"
    },
    {
      id: "other-company",
      description: "Other",
      saleQuantity: 1,
      companyId: "company-2",
      salesOrderId: "order-1"
    }
  ];
  const pieces = [
    ...Array.from({ length: 1001 }, (_, index) => ({
      id: `piece-${String(index).padStart(4, "0")}`,
      companyId: "company-1",
      serviceVisitId: "visit-1",
      label: "Window",
      area: null,
      width: 1,
      height: 2,
      salesOrderLineId: `line-${String(index).padStart(4, "0")}`
    })),
    {
      id: "other-visit",
      companyId: "company-1",
      serviceVisitId: "visit-2",
      label: "Other",
      area: null,
      width: 1,
      height: 2,
      salesOrderLineId: null
    },
    {
      id: "other-company",
      companyId: "company-2",
      serviceVisitId: "visit-1",
      label: "Other",
      area: null,
      width: 1,
      height: 2,
      salesOrderLineId: null
    }
  ];
  const fetch: typeof globalThis.fetch = async (input) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input
          : input.url
    );
    const data = url.pathname.endsWith("salesOrderLine") ? lines : pieces;
    const filtered = data.filter((row) =>
      ["companyId", "salesOrderId", "serviceVisitId"].every((column) => {
        const value = url.searchParams.get(column);
        return !value || value === `eq.${Reflect.get(row, column)}`;
      })
    );
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Math.min(1000, Number(url.searchParams.get("limit") ?? 1000));
    const columns = (url.searchParams.get("select") ?? "*").split(",");
    const page = filtered
      .slice(offset, offset + limit)
      .map((row) =>
        Object.fromEntries(
          columns.map((column) => [
            column.trim(),
            Reflect.get(row, column.trim())
          ])
        )
      );
    return new Response(JSON.stringify(page), {
      headers: { "Content-Type": "application/json" }
    });
  };
  const client = createClient<Database>("http://localhost:54321", "anon", {
    global: { fetch }
  });
  const order = await getVisitOrderLines(client, "company-1", "order-1");
  expect(order.error).toBeNull();
  expect(order.data).toHaveLength(1001);
  expect(order.data?.at(-1)).toEqual({
    id: "line-1000",
    description: "Window 1000",
    saleQuantity: 1
  });
  const measured = await getVisitPieces(client, "company-1", "visit-1");
  expect(measured.error).toBeNull();
  expect(measured.data).toHaveLength(1001);
  expect(measured.data?.at(-1)?.salesOrderLineId).toBe("line-1000");
});
