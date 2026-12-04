// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { ServiceContext } from "@carbon/api/service-fn.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sql } from "kysely";
import { expect } from "vitest";
import { observeLegacyAppointmentInventory } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

databaseTest(
  "legacy inventory requires an active integration editor in the mapped company",
  async () => {
    const f = await alwaysPostFixture();
    const staff = crypto.randomUUID();
    const company = crypto.randomUUID();
    const sourceId = crypto.randomUUID();
    let bookingId = crypto.randomUUID();
    const assignmentId = crypto.randomUUID();
    let resourceId = crypto.randomUUID();
    let sourceReads = 0;
    const legacy = {
      from() {
        sourceReads++;
        return {
          select() {
            return this;
          },
          eq() {
            return this;
          },
          order() {
            return this;
          },
          async range() {
            return {
              data: [
                {
                  id: sourceId,
                  empresa_id: company,
                  estado: "agendada",
                  work_status: "ready",
                  authorization_status: "approved",
                  version: 0,
                  bookings: [
                    {
                      id: bookingId,
                      status: "cancelled",
                      version: 0,
                      replaces_booking_id: null,
                      assignmentCount: [{ count: 1 }],
                      assignments: [
                        {
                          id: assignmentId,
                          resource_id: resourceId,
                          role: "primary",
                          is_primary: true,
                          slot: '["2027-01-04 09:00+00","2027-01-04 10:00+00")',
                          blocks_capacity: false,
                          resource: { empresa_id: null, kind: "person" },
                        },
                      ],
                    },
                  ],
                  bookingCount: [{ count: 1 }],
                },
              ],
              count: 1,
              error: null,
            };
          },
        };
      },
    } as unknown as SupabaseClient;
    const ctx = {
      actor: { type: "user", userId: staff, role: "employee" },
      company: { id: f.companyId },
      asSystem: { pg: f.db },
      can: () => true,
    } as unknown as ServiceContext;
    try {
      await seed(f, async (trx) => {
        await sql`INSERT INTO "user" (id, email) VALUES (${staff}, ${`${staff}@identity.invalid`})`.execute(
          trx,
        );
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        await sql`INSERT INTO "employeeType" (id, name, "companyId") VALUES (${`${f.prefix}-type`}, 'Type', ${f.companyId})`.execute(
          trx,
        );
        await sql`INSERT INTO employee (id, "companyId", "employeeTypeId", active) VALUES (${staff}, ${f.companyId}, ${`${f.prefix}-type`}, true)`.execute(
          trx,
        );
        await sql`SET LOCAL session_replication_role = origin`.execute(trx);
        await sql`INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES (${staff}, ${f.companyId}, 'employee')`.execute(
          trx,
        );
        await sql`INSERT INTO "serviceVisitLegacyCustomer" ("companyId", "customerId", "legacyCompanyId", "createdBy")
        VALUES (${f.companyId}, ${f.customerId}, ${company}::uuid, ${USER})`.execute(trx);
      });
      expect(
        await observeLegacyAppointmentInventory(ctx, legacy, { legacyCompanyId: company }),
      ).toEqual({ ok: false, reason: "forbidden" });
      expect(sourceReads).toBe(0);
      await sql`INSERT INTO permission ("companyId", "userId", module, page, level, "createdBy")
      VALUES (${f.companyId}, ${staff}, 'Settings', 'settings.integrations', 'Edit', ${USER})`.execute(
        f.db,
      );
      const result = await observeLegacyAppointmentInventory(ctx, legacy, {
        legacyCompanyId: company,
      });
      expect(result.ok && result.appointments[0].hasCarbonIdentity).toBe(false);
      expect(result.ok && result.coverageProven).toBe(false);
      expect(sourceReads).toBe(1);
      await seed(f, async (trx) => {
        await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${`${f.prefix}-visit-type`}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(
          trx,
        );
        await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, status, "companyId", "createdBy")
        VALUES (${`${f.prefix}-visit`}, ${`${f.prefix}-visit-type`}, ${f.customerId}, '2027-01-04', 'Morning', 'Pending', ${f.companyId}, ${USER})`.execute(
          trx,
        );
        await sql`INSERT INTO "serviceVisitLegacyAppointment" ("companyId", "serviceVisitId", "externalId", "createdBy")
        VALUES (${f.companyId}, ${`${f.prefix}-visit`}, ${sourceId}::uuid, ${USER})`.execute(trx);
      });
      const mapped = await observeLegacyAppointmentInventory(ctx, legacy, {
        legacyCompanyId: company,
      });
      expect(mapped.ok && mapped.appointments[0].hasCarbonIdentity).toBe(true);
      expect(mapped.ok && mapped.appointments[0].bookings[0].hasCarbonIdentity).toBe(false);
      expect(sourceReads).toBe(2);
      await seed(f, async (trx) => {
        await sql`INSERT INTO "serviceVisitReservation" (id, "companyId", "serviceVisitId", integration, "externalId", "createdBy")
        VALUES (${`${f.prefix}-reservation`}, ${f.companyId}, ${`${f.prefix}-visit`}, 'legacy-citas', ${bookingId}::uuid, ${USER})`.execute(
          trx,
        );
        await sql`INSERT INTO "serviceVisitResource" (id, "companyId", "externalId", "resourceType", active, "createdBy")
        VALUES (${`${f.prefix}-resource`}, ${f.companyId}, ${resourceId}::uuid, 'person', false, ${USER})`.execute(
          trx,
        );
        await sql`INSERT INTO "serviceVisitReservationResource" ("companyId", "reservationId", "resourceId", "externalAssignmentId", "startsAt", "endsAt", "blocksCapacity", "createdBy")
        VALUES (${f.companyId}, ${`${f.prefix}-reservation`}, ${`${f.prefix}-resource`}, ${assignmentId}::uuid,
          '2027-01-04 09:00+00', '2027-01-04 10:00+00', false, ${USER})`.execute(trx);
      });
      const linked = await observeLegacyAppointmentInventory(ctx, legacy, {
        legacyCompanyId: company,
      });
      expect(linked.ok && linked.appointments[0].bookings[0].hasCarbonIdentity).toBe(true);
      expect(linked.ok && linked.appointments[0].bookings[0].assignments[0].hasCarbonIdentity).toBe(
        true,
      );
      resourceId = crypto.randomUUID();
      const wrongResource = await observeLegacyAppointmentInventory(ctx, legacy, {
        legacyCompanyId: company,
      });
      expect(wrongResource.ok && wrongResource.appointments[0].bookings[0].hasCarbonIdentity).toBe(
        true,
      );
      expect(
        wrongResource.ok &&
          wrongResource.appointments[0].bookings[0].assignments[0].hasCarbonIdentity,
      ).toBe(false);
      bookingId = crypto.randomUUID();
      const wrongBooking = await observeLegacyAppointmentInventory(ctx, legacy, {
        legacyCompanyId: company,
      });
      expect(wrongBooking.ok && wrongBooking.appointments[0].bookings[0].hasCarbonIdentity).toBe(
        false,
      );
      expect(
        wrongBooking.ok &&
          wrongBooking.appointments[0].bookings[0].assignments[0].hasCarbonIdentity,
      ).toBe(false);
      expect(sourceReads).toBe(5);
      expect(
        await observeLegacyAppointmentInventory(
          { ...ctx, company: { ...ctx.company, id: crypto.randomUUID() } },
          legacy,
          { legacyCompanyId: company },
        ),
      ).toEqual({ ok: false, reason: "forbidden" });
      expect(sourceReads).toBe(5);
      await sql`DELETE FROM permission WHERE "companyId" = ${f.companyId} AND "userId" = ${staff} AND page = 'settings.integrations'`.execute(
        f.db,
      );
      expect(
        await observeLegacyAppointmentInventory(ctx, legacy, { legacyCompanyId: company }),
      ).toEqual({ ok: false, reason: "forbidden" });
      expect(sourceReads).toBe(5);
      await sql`INSERT INTO permission ("companyId", "userId", module, page, level, "createdBy")
      VALUES (${f.companyId}, ${staff}, 'Settings', 'settings.integrations', 'Edit', ${USER})`.execute(
        f.db,
      );
      await sql`UPDATE employee SET active = false WHERE id = ${staff} AND "companyId" = ${f.companyId}`.execute(
        f.db,
      );
      expect(
        await observeLegacyAppointmentInventory(ctx, legacy, { legacyCompanyId: company }),
      ).toEqual({ ok: false, reason: "forbidden" });
      expect(sourceReads).toBe(5);
    } finally {
      await f.cleanup();
    }
  },
);
