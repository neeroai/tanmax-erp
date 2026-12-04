// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { ServiceContext } from "@carbon/api/service-fn.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sql } from "kysely";
import { expect } from "vitest";
import type { FrozenLegacyRequest } from "../../app/modules/service/service.legacy-frozen-requests";
import { importFrozenInitialLegacyRequest } from "../../app/modules/service/service.service";
import { stageFrozenLegacyRequestHistory } from "../../app/modules/service/service.service";
import { createLegacyCustomerVisitRequest, listCustomerVisitRequestsForStaff, listLegacyCustomerVisitRequests } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest(
  "imports an unbooked legacy customer request once without emitting historical notices",
  async () => {
    const f = await alwaysPostFixture(),
      staff = crypto.randomUUID(),
      company = crypto.randomUUID();
    const concurrentDb = await connectLocalTestDatabase({ maxConnections: 4 });
    const client = crypto.randomUUID(),
      legacyUser = crypto.randomUUID(),
      worksite = crypto.randomUUID(),
      sourceOrder = crypto.randomUUID(),
      id = crypto.randomUUID();
    const source: FrozenLegacyRequest = {
      id,
      source: "customer",
      source_ref: null,
      requester_kind: "customer",
      requester_id: client,
      empresa_id: company,
      obra_id: worksite,
      contacto_id: null,
      pedido_id: sourceOrder,
      cotizacion_id: null,
      tipo_code: "servicio",
      description: "Synthetic request",
      context: { worksite_resolution: "resolved" },
      status: "under_review",
      cita_id: null,
      reason: null,
      idempotency_key: crypto.randomUUID(),
      version: 2,
      submitted_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-02T00:00:00Z",
      request_kind: "initial",
      booking_id: null,
      windows: [
        {
          id: crypto.randomUUID(),
          starts_at: "2027-01-05T09:00:00Z",
          ends_at: "2027-01-05T10:00:00Z",
          timezone: "UTC",
          rank: 1,
          created_at: "2026-12-01T00:00:00Z",
        },
      ],
      events: [
        {
          id: crypto.randomUUID(),
          event_type: "cita_request.submitted",
          from_status: null,
          to_status: "submitted",
          actor_kind: "customer",
          actor_id: client,
          source: "customer",
          reason: null,
          payload: { type: "servicio" },
          correlation_id: null,
          idempotency_key: "synthetic-event-key",
          occurred_at: "2026-12-01T00:00:00Z",
        },
      ],
    };
    const legacy = {
      rpc() {
        return {
          async abortSignal() {
            return {
              error: null,
              data: { total: 1, rows: [source], next_after: null, source_fenced: true },
            };
          },
        };
      },
    } as unknown as SupabaseClient;
    const ctx = {
      actor: { type: "user", userId: staff, role: "employee" },
      auditUserId: staff,
      company: { id: f.companyId },
      asSystem: { pg: concurrentDb },
      can: () => true,
    } as unknown as ServiceContext;
    try {
      await seed(f, async (trx) => {
        await sql`INSERT INTO "user" (id,email) VALUES (${staff},${`${staff}@synthetic.invalid`})`.execute(
          trx,
        );
        await sql`SET LOCAL session_replication_role=replica`.execute(trx);
        await sql`INSERT INTO "employeeType" (id,name,"companyId") VALUES (${`${f.prefix}-staff-type`},'Type',${f.companyId})`.execute(
          trx,
        );
        await sql`INSERT INTO employee (id,"companyId","employeeTypeId",active) VALUES (${staff},${f.companyId},${`${f.prefix}-staff-type`},true)`.execute(
          trx,
        );
        await sql`SET LOCAL session_replication_role=origin`.execute(trx);
        await sql`INSERT INTO "userToCompany" ("userId","companyId",role) VALUES (${staff},${f.companyId},'employee'),(${USER},${f.companyId},'customer')`.execute(
          trx,
        );
        await sql`INSERT INTO "customerAccount" (id,"customerId","companyId",active) VALUES (${USER},${f.customerId},${f.companyId},true)`.execute(
          trx,
        );
        await sql`INSERT INTO permission ("companyId","userId",module,page,level,"createdBy") VALUES (${f.companyId},${staff},'Settings','settings.integrations','Edit',${USER})`.execute(
          trx,
        );
        await sql`INSERT INTO "serviceVisitLegacyCustomer" ("companyId","customerId","legacyCompanyId","createdBy") VALUES (${f.companyId},${f.customerId},${company}::uuid,${USER})`.execute(
          trx,
        );
      });
      const input = { legacyCompanyId: company, externalRequestId: id };
      expect(
        await stageFrozenLegacyRequestHistory(ctx, legacy, { legacyCompanyId: company }),
      ).toEqual({ ok: true, count: 1, coverageProven: false });
      expect(await importFrozenInitialLegacyRequest(ctx, input)).toEqual({
        ok: false,
        reason: "unreconciled",
      });
      await seed(f, async (trx) => {
        await sql`INSERT INTO "serviceVisitLegacyIdentity" ("companyId","customerId","userId","legacyCompanyId","legacyUserId","legacyClientId","createdBy") VALUES (${f.companyId},${f.customerId},${USER},${company}::uuid,${legacyUser}::uuid,${client}::uuid,${USER})`.execute(
          trx,
        );
        await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${`${f.prefix}-visit-type`},'Service','Service',${f.companyId},${USER})`.execute(
          trx,
        );
        await sql`INSERT INTO "serviceVisitLegacyType" ("companyId","visitTypeId","externalCode","createdBy") VALUES (${f.companyId},${`${f.prefix}-visit-type`},'servicio',${USER})`.execute(
          trx,
        );
        await sql`INSERT INTO "salesOrder" (id,"salesOrderId","customerId","currencyCode","exchangeRate","locationId","companyId","createdBy") VALUES (${`${f.prefix}-order`},'SO-SYNTHETIC',${f.customerId},'USD',1,${f.locationId},${f.companyId},${USER})`.execute(
          trx,
        );
        await sql`INSERT INTO "serviceVisitLegacyOrder" ("companyId","customerId","salesOrderId","externalId","createdBy") VALUES (${f.companyId},${f.customerId},${`${f.prefix}-order`},${sourceOrder}::uuid,${USER})`.execute(
          trx,
        );
        await sql`INSERT INTO address (id,"addressLine1","companyId") VALUES (${`${f.prefix}-address`},'Synthetic',${f.companyId})`.execute(
          trx,
        );
        await sql`INSERT INTO "customerLocation" (id,name,"customerId","addressId","companyId") VALUES (${`${f.prefix}-site`},'Site',${f.customerId},${`${f.prefix}-address`},${f.companyId})`.execute(
          trx,
        );
        await sql`INSERT INTO "serviceVisitLegacyLocation" ("companyId","customerId","customerLocationId","externalId","createdBy") VALUES (${f.companyId},${f.customerId},${`${f.prefix}-site`},${worksite}::uuid,${USER})`.execute(
          trx,
        );
      });
      expect(await importFrozenInitialLegacyRequest(ctx, input)).toEqual({
        ok: false,
        reason: "unreconciled",
      });
      await sql`UPDATE "serviceVisitLegacyLocation" SET "sourceObservedAt"=now(), "sourceSnapshot"=${JSON.stringify(
        {
          name: "Site",
          address: {},
          timezone: "UTC",
          resolutionStatus: "resolved",
          active: true,
        },
      )}::jsonb WHERE "companyId"=${f.companyId} AND "externalId"=${worksite}::uuid`.execute(f.db);
      const customer = {
        ok: true as const,
        companyId: f.companyId,
        customerId: f.customerId,
        userId: USER,
        legacyCompanyId: company,
        legacyClientId: client,
        legacyUserId: legacyUser,
      };
      const submission = {
        visitTypeId: `${f.prefix}-visit-type`,
        customerLocationId: `${f.prefix}-site`,
        locationDraft: null,
        customerContactId: null,
        salesOrderId: `${f.prefix}-order`,
        quoteId: null,
        description: source.description,
        preferredWindows: [
          {
            startsAt: "2027-01-05T09:00:00Z",
            endsAt: "2027-01-05T10:00:00Z",
            timezone: "UTC",
            rank: 1,
          },
        ],
        sourceRef: null,
        idempotencyKey: source.idempotency_key,
        context: source.context,
      };
      const [firstAttempt, secondAttempt, replay, newRequest] = await Promise.all([
        importFrozenInitialLegacyRequest(ctx, input),
        importFrozenInitialLegacyRequest(ctx, input),
        createLegacyCustomerVisitRequest(concurrentDb, customer, submission),
        createLegacyCustomerVisitRequest(concurrentDb, customer, {
          ...submission,
          idempotencyKey: `${f.prefix}-new-synthetic-key`,
        }),
      ]);
      const results = [firstAttempt, secondAttempt];
      expect(replay).toEqual({ ok: false, reason: "unavailable" });
      expect(newRequest.ok).toBe(true);
      if (!newRequest.ok) throw new Error("synthetic new request failed");
      const first = results.find((result) => result.ok && result.created);
      expect(first?.ok).toBe(true);
      if (!first?.ok) throw new Error("synthetic import failed");
      expect(results).toContainEqual({ ok: true, id: first.id, created: false });
      const facts = await sql<{
        status: string;
        version: number;
        windows: string;
        events: string;
        deliveries: string;
      }>`SELECT r.status::text,r.version,
      (SELECT count(*)::text FROM "serviceVisitRequestWindow" w WHERE w."requestId"=r.id AND w."companyId"=r."companyId") AS windows,
      (SELECT count(*)::text FROM "serviceVisitRequestEvent" e WHERE e."requestId"=r.id AND e."companyId"=r."companyId") AS events,
      (SELECT count(*)::text FROM "serviceVisitRequestDelivery" d JOIN "serviceVisitRequestEvent" e ON e.id=d."eventId" AND e."companyId"=d."companyId" WHERE e."requestId"=r.id AND e."companyId"=r."companyId") AS deliveries
      FROM "serviceVisitRequest" r WHERE r.id=${first.id} AND r."companyId"=${f.companyId}`.execute(
        f.db,
      );
      expect(facts.rows).toEqual([
        { status: "under_review", version: 2, windows: "1", events: "0", deliveries: "0" },
      ]);
      const preserved = await sql<{
        sourceMatches: boolean;
        windowMatches: boolean;
        identityMatches: boolean;
      }>`SELECT
        EXISTS(SELECT 1 FROM "serviceVisitLegacyRequestSnapshot" s WHERE s."companyId"=${f.companyId}
          AND s."externalRequestId"=${id}::uuid AND s.snapshot=${JSON.stringify(source)}::jsonb) AS "sourceMatches",
        EXISTS(SELECT 1 FROM "serviceVisitRequestWindow" w WHERE w."companyId"=${f.companyId} AND w."requestId"=${first.id}
          AND w.rank=1 AND w."startsAt"='2027-01-05T09:00:00Z'::timestamptz AND w."endsAt"='2027-01-05T10:00:00Z'::timestamptz AND w.timezone='UTC') AS "windowMatches",
        EXISTS(SELECT 1 FROM "serviceVisitLegacyRequest" m WHERE m."companyId"=${f.companyId}
          AND m."requestId"=${first.id} AND m."externalRequestId"=${id}::uuid) AS "identityMatches"`.execute(
        f.db,
      );
      expect(preserved.rows).toEqual([
        { sourceMatches: true, windowMatches: true, identityMatches: true },
      ]);
      const auditTime = await sql<{ sourceMatches: boolean; importIsLater: boolean }>`SELECT
        "sourceSubmittedAt"='2026-12-01T00:00:00Z'::timestamptz AS "sourceMatches",
        "createdAt">"sourceSubmittedAt" AS "importIsLater" FROM "serviceVisitRequest"
        WHERE id=${first.id} AND "companyId"=${f.companyId}`.execute(f.db);
      expect(auditTime.rows).toEqual([{ sourceMatches: true, importIsLater: true }]);
      await expect(sql`UPDATE "serviceVisitRequest" SET "sourceSubmittedAt"=now() WHERE id=${first.id} AND "companyId"=${f.companyId}`.execute(f.db)).rejects.toThrow(/VISIT_REQUEST_SOURCE_TIME_IMMUTABLE/);
      await expect(sql`UPDATE "serviceVisitRequest" SET "requestPayload"='{}'::jsonb WHERE id=${first.id} AND "companyId"=${f.companyId}`.execute(f.db)).rejects.toThrow(/VISIT_REQUEST_SOURCE_TIME_IMMUTABLE/);
      await expect(f.db.transaction().execute(async (trx) => {
        await sql`SET LOCAL "app.backup_load"='on'`.execute(trx);
        await sql`DELETE FROM "serviceVisitLegacyRequestSnapshot" WHERE "companyId"=${f.companyId} AND "externalRequestId"=${id}::uuid`.execute(trx);
      })).rejects.toThrow(/serviceVisitRequest_source_snapshot_fkey/);
      const staffList = await listCustomerVisitRequestsForStaff(ctx, { limit: 100, cursor: null });
      expect(staffList.ok && staffList.rows.find((row) => row.id === first.id)?.createdAt).toBe("2026-12-01T00:00:00.000000Z");
      const newMapping = await sql<{ requestId: string }>`SELECT "requestId" FROM "serviceVisitLegacyRequest"
        WHERE "companyId"=${f.companyId} AND "externalRequestId"=${newRequest.id}::uuid`.execute(f.db);
      const latest = await listCustomerVisitRequestsForStaff(ctx, { limit: 1, cursor: null });
      expect(latest.ok && latest.rows[0]?.id).toBe(newMapping.rows[0]?.requestId);
      if (!latest.ok || !latest.rows[0]) throw new Error("synthetic latest request missing");
      const older = await listCustomerVisitRequestsForStaff(ctx, { limit: 1, cursor: { createdAt: latest.rows[0].createdAt, id: latest.rows[0].id } });
      expect(older.ok && older.rows[0]?.id).toBe(first.id);
      const customerList = await listLegacyCustomerVisitRequests(f.db, customer, { projection: "public-contract" });
      expect(customerList.ok && customerList.requests.find((row) => row.id === id)?.submittedAt).toBe("2026-12-01T00:00:00.000000Z");
      const linked = {
        ...source,
        id: crypto.randomUUID(),
        cita_id: crypto.randomUUID(),
        status: "converted" as const,
      };
      await sql`INSERT INTO "serviceVisitLegacyRequestSnapshot" ("companyId","customerId","legacyCompanyId","externalRequestId","sourceVersion",snapshot,"createdBy")
      VALUES (${f.companyId},${f.customerId},${company}::uuid,${linked.id}::uuid,${linked.version},${JSON.stringify(linked)}::jsonb,${staff})`.execute(
        f.db,
      );
      expect(
        await importFrozenInitialLegacyRequest(ctx, { ...input, externalRequestId: linked.id }),
      ).toEqual({ ok: false, reason: "unreconciled" });
      const pending = {
        ...source,
        id: crypto.randomUUID(),
        context: { worksite_resolution: "pending" },
      };
      await sql`INSERT INTO "serviceVisitLegacyRequestSnapshot" ("companyId","customerId","legacyCompanyId","externalRequestId","sourceVersion",snapshot,"createdBy")
        VALUES (${f.companyId},${f.customerId},${company}::uuid,${pending.id}::uuid,${pending.version},${JSON.stringify(pending)}::jsonb,${staff})`.execute(
        f.db,
      );
      expect(
        await importFrozenInitialLegacyRequest(ctx, { ...input, externalRequestId: pending.id }),
      ).toEqual({ ok: false, reason: "unreconciled" });
      expect(
        await importFrozenInitialLegacyRequest(
          { ...ctx, company: { ...ctx.company, id: crypto.randomUUID() } },
          input,
        ),
      ).toEqual({ ok: false, reason: "forbidden" });
      await expect(f.db.transaction().execute(async (trx) => {
        await sql`DELETE FROM company WHERE id=${f.companyId}`.execute(trx);
        await sql`SET CONSTRAINTS ALL IMMEDIATE`.execute(trx);
        throw new Error("rollback synthetic purge");
      })).rejects.toThrow("rollback synthetic purge");
    } finally {
      await concurrentDb.destroy();
      await f.cleanup();
    }
  },
);
