// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { ServiceContext } from "@carbon/api/service-fn.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import {
  checkLegacyChangeAuthorizer,
  getLegacyChangeAuthority
} from "./service.service";

const userId = "11111111-1111-4111-8111-111111111111";
const legacyId = "22222222-2222-4222-8222-222222222222";
const ctx = {
  actor: { type: "user", role: "employee", userId },
  auditUserId: userId
} as unknown as ServiceContext;
const row = {
  id: legacyId,
  auth_user_id: userId,
  role: "admin",
  active: true,
  puede_autorizar: true
};
const legacy = (
  data: unknown[],
  error: unknown = null,
  count: number | null = data.length
) =>
  ({
    from: () => ({
      select() {
        return this;
      },
      eq() {
        return this;
      },
      limit() {
        return this;
      },
      async abortSignal() {
        return { data, count, error };
      }
    })
  }) as unknown as SupabaseClient;

it("allows only the active legacy holder of autoriza and refuses ambiguous or unavailable identities", async () => {
  expect(await checkLegacyChangeAuthorizer(ctx, legacy([row]))).toEqual({
    ok: true,
    legacyBackofficeUserId: legacyId
  });
  for (const changed of [
    { role: "executive" },
    { active: false },
    { puede_autorizar: false },
    { auth_user_id: crypto.randomUUID() }
  ])
    expect(
      await checkLegacyChangeAuthorizer(ctx, legacy([{ ...row, ...changed }]))
    ).toEqual({ ok: false, reason: "forbidden" });
  expect(await checkLegacyChangeAuthorizer(ctx, legacy([row, row]))).toEqual({
    ok: false,
    reason: "forbidden"
  });
  expect(
    await checkLegacyChangeAuthorizer(
      ctx,
      legacy([], { message: "unavailable" })
    )
  ).toEqual({ ok: false, reason: "unavailable" });
  expect(await checkLegacyChangeAuthorizer(ctx, null)).toEqual({
    ok: false,
    reason: "unavailable"
  });
  expect(
    await checkLegacyChangeAuthorizer(ctx, legacy([row], null, null))
  ).toEqual({ ok: false, reason: "unavailable" });
  expect(
    await checkLegacyChangeAuthorizer(ctx, legacy([row], null, 2))
  ).toEqual({ ok: false, reason: "forbidden" });
  expect(
    await checkLegacyChangeAuthorizer(
      { ...ctx, auditUserId: crypto.randomUUID() },
      legacy([row])
    )
  ).toEqual({ ok: false, reason: "forbidden" });
});

it("rejects two active authority holders while ignoring inactive historical holders", async () => {
  const other = {
    ...row,
    id: crypto.randomUUID(),
    auth_user_id: crypto.randomUUID()
  };
  const filtered = (records: Array<Record<string, unknown>>) =>
    ({
      from: () => {
        const filters: Array<[string, unknown]> = [];
        return {
          select() {
            return this;
          },
          eq(key: string, value: unknown) {
            filters.push([key, value]);
            return this;
          },
          limit() {
            return this;
          },
          async abortSignal() {
            const matched = records.filter((item) =>
              filters.every(([key, value]) => item[key] === value)
            );
            return {
              data: matched.slice(0, 2),
              count: matched.length,
              error: null
            };
          }
        };
      }
    }) as unknown as SupabaseClient;
  expect(
    (
      await getLegacyChangeAuthority(
        filtered([row, { ...other, active: false }])
      )
    ).ok
  ).toBe(true);
  expect(await getLegacyChangeAuthority(filtered([row, other]))).toEqual({
    ok: false,
    reason: "forbidden"
  });
  expect(
    await checkLegacyChangeAuthorizer(ctx, filtered([row, other]))
  ).toEqual({ ok: false, reason: "forbidden" });
});
