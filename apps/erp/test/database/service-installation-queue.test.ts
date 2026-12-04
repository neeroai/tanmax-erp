// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { getOrdersToInstall } from "../../app/modules/service/service.server";
import { getOrdersToInstall as getInstallationCandidates } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import {
  operationContext,
  patientServiceRoleClient,
  postgrestTest
} from "./fixtures/local-supabase";

postgrestTest("installation queue includes an eligible order after more than one page of base orders", async () => {
  const client = patientServiceRoleClient()!;
  const f = await alwaysPostFixture();
  const other = await alwaysPostFixture();
  const eligible = `${f.prefix}-eligible`;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode",
        "exchangeRate", "locationId", status, "customFields", "companyId", "createdBy")
        SELECT ${`${f.prefix}-base-`} || lpad(n::text, 4, '0'), 'BASE-' || n::text,
          ${f.customerId}, 'USD', 1, ${f.locationId}, 'Ready', '{"tipo":"base"}'::jsonb, ${f.companyId}, ${USER}
        FROM generate_series(1, 1001) n`.execute(trx);
      await sql`INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode",
        "exchangeRate", "locationId", status, "companyId", "createdBy")
        VALUES (${eligible}, 'READY', ${f.customerId}, 'USD', 1, ${f.locationId}, 'Ready', ${f.companyId}, ${USER})`.execute(trx);
    });
    await seed(other, async (trx) => {
      await sql`INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode",
        "exchangeRate", "locationId", status, "companyId", "createdBy")
        VALUES (${`${other.prefix}-eligible`}, 'OTHER', ${other.customerId}, 'USD', 1, ${other.locationId}, 'Ready', ${other.companyId}, ${USER})`.execute(trx);
    });
    const result = await getOrdersToInstall(operationContext(f, client, USER), {});
    expect(result.error).toBeNull();
    expect(result.data?.map((order) => order.id)).toEqual([eligible]);
  } finally {
    await other.cleanup();
    await f.cleanup();
  }
});

postgrestTest("installation queue reads every visit of an order before deciding it is free", async () => {
  const client = patientServiceRoleClient()!;
  const f = await alwaysPostFixture();
  const orderId = `${f.prefix}-order`;
  const typeId = `${f.prefix}-installation`;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode",
        "exchangeRate", "locationId", status, "companyId", "createdBy")
        VALUES (${orderId}, 'READY', ${f.customerId}, 'USD', 1, ${f.locationId}, 'Ready', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${typeId}, 'Installation', 'Installation', ${f.companyId}, ${USER})`.execute(trx);
      // Each installation must start pending and release its order before the
      // next one is created; seed real transitions rather than bypassing guards.
      await sql`SELECT set_config('test.visit_prefix', ${`${f.prefix}-visit-`}, true),
        set_config('test.visit_type', ${typeId}, true),
        set_config('test.visit_customer', ${f.customerId}, true),
        set_config('test.visit_order', ${orderId}, true),
        set_config('test.visit_company', ${f.companyId}, true),
        set_config('test.visit_user', ${USER}, true)`.execute(trx);
      await sql`DO $$
        DECLARE visit_id text;
        BEGIN
          FOR n IN 1..1000 LOOP
            visit_id := current_setting('test.visit_prefix') || lpad(n::text, 4, '0');
            INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "salesOrderId",
              "visitDate", slot, status, "companyId", "createdBy")
              VALUES (visit_id, current_setting('test.visit_type'), current_setting('test.visit_customer'),
                current_setting('test.visit_order'), '2027-01-04', 'Morning', 'Pending',
                current_setting('test.visit_company'), current_setting('test.visit_user'));
            UPDATE "serviceVisit" SET status = 'Cancelled', reason = 'Rescheduled'
              WHERE id = visit_id AND "companyId" = current_setting('test.visit_company');
          END LOOP;
        END $$`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "salesOrderId",
        "visitDate", slot, status, "companyId", "createdBy")
        VALUES (${`${f.prefix}-visit-1001`}, ${typeId}, ${f.customerId}, ${orderId},
          '2027-01-04', 'Morning', 'Pending', ${f.companyId}, ${USER})`.execute(trx);
      await sql`UPDATE "serviceVisit" SET status = 'Scheduled'
        WHERE id = ${`${f.prefix}-visit-1001`} AND "companyId" = ${f.companyId}`.execute(trx);
    });

    const candidates = await getInstallationCandidates(client, f.companyId);
    expect(candidates.error).toBeNull();
    expect(candidates.data?.find((order) => order.id === orderId)?.visits).toHaveLength(1001);
    const queue = await getOrdersToInstall(operationContext(f, client, USER), {});
    expect(queue.error).toBeNull();
    expect(queue.data?.some((order) => order.id === orderId)).toBe(false);
  } finally {
    await f.cleanup();
  }
});
