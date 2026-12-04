// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { getVisitOrders } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";
import {
  patientServiceRoleClient,
  postgrestTest
} from "./fixtures/local-supabase";

postgrestTest(
  "the visit form can select an old draft order after the first page",
  async () => {
    const client = patientServiceRoleClient()!;
    const f = await alwaysPostFixture();
    const other = await alwaysPostFixture();
    try {
      await seed(f, async (trx) => {
        await sql`INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode",
        "exchangeRate", "locationId", status, "companyId", "createdBy")
        SELECT ${`${f.prefix}-order-`} || lpad(n::text, 4, '0'), 'ORDER-' || n::text,
          ${f.customerId}, 'USD', 1, ${f.locationId}, 'Draft', ${f.companyId}, ${USER}
        FROM generate_series(1, 1001) n`.execute(trx);
        await sql`INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode",
        "exchangeRate", "locationId", status, "companyId", "createdBy")
        VALUES (${`${f.prefix}-cancelled`}, 'CANCELLED', ${f.customerId}, 'USD',
          1, ${f.locationId}, 'Cancelled', ${f.companyId}, ${USER})`.execute(
          trx
        );
      });
      const orders = await getVisitOrders(client, f.companyId, f.customerId);
      expect(orders.error).toBeNull();
      expect(orders.data).toHaveLength(1001);
      expect(
        orders.data?.some((order) => order.id === `${f.prefix}-order-1001`)
      ).toBe(true);
      expect(
        orders.data?.some((order) => order.id === `${f.prefix}-cancelled`)
      ).toBe(false);
      const wrongCompany = await getVisitOrders(
        client,
        other.companyId,
        f.customerId
      );
      expect(wrongCompany.error).toBeNull();
      expect(wrongCompany.data).toEqual([]);
    } finally {
      await other.cleanup();
      await f.cleanup();
    }
  }
);

databaseTest(
  "a draft order accepts a measurement but not an installation",
  async () => {
    const f = await alwaysPostFixture();
    const orderId = `${f.prefix}-draft`;
    try {
      await seed(f, async (trx) => {
        await sql`INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode",
        "exchangeRate", "locationId", status, "companyId", "createdBy")
        VALUES (${orderId}, 'DRAFT-1', ${f.customerId}, 'USD', 1, ${f.locationId}, 'Draft', ${f.companyId}, ${USER})`.execute(
          trx
        );
        await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy") VALUES
        (${`${f.prefix}-measure`}, 'Measurement', 'Measurement', ${f.companyId}, ${USER}),
        (${`${f.prefix}-install`}, 'Installation', 'Installation', ${f.companyId}, ${USER})`.execute(
          trx
        );
      });
      const createVisit = (typeId: string) =>
        sql`INSERT INTO "serviceVisit"
      ("visitTypeId", "customerId", "salesOrderId", "visitDate", slot, "companyId", "createdBy")
      VALUES (${typeId}, ${f.customerId}, ${orderId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(
          f.db
        );
      await createVisit(`${f.prefix}-measure`);
      await expect(createVisit(`${f.prefix}-install`)).rejects.toThrow(
        /VISIT_ORDER_NOT_READY/
      );
      const { rows } = await sql<{
        visitTypeId: string;
      }>`SELECT "visitTypeId" FROM "serviceVisit"
      WHERE "salesOrderId" = ${orderId} AND "companyId" = ${f.companyId}`.execute(
        f.db
      );
      expect(rows).toEqual([{ visitTypeId: `${f.prefix}-measure` }]);
    } finally {
      await f.cleanup();
    }
  }
);
