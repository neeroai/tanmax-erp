// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Database } from "@carbon/database";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { resolveLegacyVisitCustomer } from "./service.service";

type Row = Record<string, string | boolean>;
type Tables = Record<string, Row[]>;

function fixtures(): Tables {
  return {
    clients: [
      {
        id: "legacy-client",
        empresa_id: "legacy-company",
        auth_user_id: "legacy-user",
        status: "active"
      }
    ],
    serviceVisitLegacyCustomer: [
      {
        legacyCompanyId: "legacy-company",
        companyId: "company",
        customerId: "customer"
      }
    ],
    serviceVisitLegacyIdentity: [
      {
        legacyCompanyId: "legacy-company",
        legacyUserId: "legacy-user",
        legacyClientId: "legacy-client",
        companyId: "company",
        customerId: "customer",
        userId: "user"
      }
    ],
    customerAccount: [
      { id: "user", customerId: "customer", companyId: "company", active: true }
    ],
    customer: [{ id: "customer", companyId: "company" }],
    userToCompany: [{ userId: "user", companyId: "company", role: "customer" }]
  };
}

function client(
  tables: Tables,
  failingTable?: string,
  clientCount?: number | null
) {
  return {
    auth: {
      getUser: async (token: string) =>
        token === "valid"
          ? { data: { user: { id: "legacy-user" } }, error: null }
          : { data: { user: null }, error: {} }
    },
    from(table: string) {
      const filters: [string, string | boolean][] = [];
      return {
        select() {
          return this;
        },
        eq(column: string, value: string | boolean) {
          filters.push([column, value]);
          return this;
        },
        async limit(count: number) {
          const matched = tables[table].filter((row) =>
            filters.every(([key, value]) => row[key] === value)
          );
          return {
            data: matched.slice(0, count),
            count:
              table === "clients" && clientCount !== undefined
                ? clientCount
                : matched.length,
            error: failingTable === table ? {} : null
          };
        }
      };
    }
  };
}

async function resolve(tables: Tables, token = "valid", failingTable?: string) {
  const stub = client(tables, failingTable);
  return resolveLegacyVisitCustomer(
    stub as unknown as SupabaseClient,
    stub as unknown as SupabaseClient<Database>,
    token
  );
}

describe("legacy visit customer identity", () => {
  it("requires a verified token and an active, unambiguous legacy client", async () => {
    expect((await resolve(fixtures())).ok).toBe(true);
    expect(await resolve(fixtures(), "invalid")).toEqual({
      ok: false,
      reason: "unauthorized"
    });
    const inactive = fixtures();
    inactive.clients[0].status = "inactive";
    expect(await resolve(inactive)).toEqual({ ok: false, reason: "forbidden" });
    const duplicate = fixtures();
    duplicate.clients.push({ ...duplicate.clients[0], id: "other" });
    expect(await resolve(duplicate)).toEqual({
      ok: false,
      reason: "forbidden"
    });
  });

  it("refuses ambiguous mappings, mismatched accounts and cross-company customers", async () => {
    const duplicateCompany = fixtures();
    duplicateCompany.serviceVisitLegacyCustomer.push({
      ...duplicateCompany.serviceVisitLegacyCustomer[0],
      companyId: "other"
    });
    expect(await resolve(duplicateCompany)).toEqual({
      ok: false,
      reason: "forbidden"
    });
    const duplicateCustomer = fixtures();
    duplicateCustomer.serviceVisitLegacyIdentity.push({
      ...duplicateCustomer.serviceVisitLegacyIdentity[0],
      userId: "other"
    });
    expect(await resolve(duplicateCustomer)).toEqual({
      ok: false,
      reason: "forbidden"
    });
    const missingMembership = fixtures();
    missingMembership.userToCompany = [];
    expect(await resolve(missingMembership)).toEqual({
      ok: false,
      reason: "forbidden"
    });
    const wrongRole = fixtures();
    wrongRole.userToCompany[0].role = "employee";
    expect(await resolve(wrongRole)).toEqual({
      ok: false,
      reason: "forbidden"
    });
    const inactiveAccount = fixtures();
    inactiveAccount.customerAccount[0].active = false;
    expect(await resolve(inactiveAccount)).toEqual({
      ok: false,
      reason: "forbidden"
    });
    const wrongAccount = fixtures();
    wrongAccount.customerAccount[0].customerId = "other";
    expect(await resolve(wrongAccount)).toEqual({
      ok: false,
      reason: "forbidden"
    });
    const wrongCompany = fixtures();
    wrongCompany.customer[0].companyId = "other";
    expect(await resolve(wrongCompany)).toEqual({
      ok: false,
      reason: "forbidden"
    });
  });

  it("fails closed when an identity lookup fails", async () => {
    expect(
      await resolve(fixtures(), "valid", "serviceVisitLegacyIdentity")
    ).toEqual({ ok: false, reason: "unavailable" });
  });
});

it("refuses an incomplete client count or a hidden duplicate despite one returned row", async () => {
  const run = (count: number | null) => {
    const stub = client(fixtures(), undefined, count);
    return resolveLegacyVisitCustomer(
      stub as unknown as SupabaseClient,
      stub as unknown as SupabaseClient<Database>,
      "valid"
    );
  };
  expect(await run(null)).toEqual({ ok: false, reason: "unavailable" });
  expect(await run(2)).toEqual({ ok: false, reason: "forbidden" });
});
