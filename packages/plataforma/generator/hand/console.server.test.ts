// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Database } from "@carbon/database";
import type { KyselyDatabase } from "@carbon/database/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  type CompiledQuery,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler
} from "kysely";
import { describe, expect, it } from "vitest";
import {
  generateConsolePin,
  isConsoleModeEnabledForCompany,
  updateConsoleSetting,
  verifyEmployeePin
} from "./console.server";

type Row = Record<string, unknown>;

/** A Kysely whose every statement is recorded and answered by `answer`. */
function recordingDb(answer: (sql: string) => Row[]) {
  const log: { sql: string; parameters: readonly unknown[] }[] = [];
  const connection = {
    async executeQuery(query: CompiledQuery) {
      log.push({ sql: query.sql, parameters: query.parameters });
      return { rows: answer(query.sql) } as never;
    },
    // oxlint-disable-next-line require-yield
    async *streamQuery() {
      throw new Error("not used");
    }
  };
  const db = new Kysely<KyselyDatabase>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createIntrospector: (k) => new PostgresIntrospector(k),
      createQueryCompiler: () => new PostgresQueryCompiler(),
      createDriver: () => ({
        init: async () => {},
        acquireConnection: async () => connection,
        beginTransaction: async () => {},
        commitTransaction: async () => {},
        rollbackTransaction: async () => {},
        releaseConnection: async () => {},
        destroy: async () => {}
      })
    }
  });
  return { db, log };
}

const client = null as unknown as SupabaseClient<Database>;

describe("generateConsolePin", () => {
  it("always returns the 4 digits set_employee_pin accepts", () => {
    for (let i = 0; i < 200; i++) {
      expect(generateConsolePin()).toMatch(/^[0-9]{4}$/);
    }
  });
});

describe("verifyEmployeePin", () => {
  it("reports no PIN when the person has none, scoped to the company", async () => {
    const { db, log } = recordingDb(() => []);
    await expect(
      verifyEmployeePin(db, { employeeId: "u1", companyId: "c1", pin: "1234" })
    ).resolves.toEqual({ hasPin: false, valid: false });
    expect(log[0]?.parameters).toEqual(["1234", "u1", "c1"]);
  });

  it("refuses a malformed PIN even if the hash comparison says true", async () => {
    const { db } = recordingDb(() => [{ valid: true }]);
    await expect(
      verifyEmployeePin(db, { employeeId: "u1", companyId: "c1", pin: "12a4" })
    ).resolves.toEqual({ hasPin: true, valid: false });
  });
});

describe("isConsoleModeEnabledForCompany", () => {
  it("answers null, not false, when the setting cannot be read", async () => {
    const failing = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: { message: "x" } })
          })
        })
      })
    } as unknown as SupabaseClient<Database>;
    await expect(isConsoleModeEnabledForCompany(failing, "c1")).resolves.toBe(
      null
    );
  });
});

describe("updateConsoleSetting", () => {
  it("refuses a company with no settings row and creates nothing", async () => {
    const { db, log } = recordingDb(() => []);
    const result = await updateConsoleSetting(client, db, {
      companyId: "c1",
      consoleEnabled: true,
      actorId: "u1",
      pinUserId: "u1"
    });
    expect(result.error?.category).toBe("notFound");
    expect(log.some((q) => q.sql.includes('insert into "employeeType"'))).toBe(
      false
    );
  });

  it("creates the Console Operator type and a first PIN for the person turning it on", async () => {
    const { db, log } = recordingDb((sql) => {
      if (sql.startsWith('update "companySettings"')) return [{ id: "c1" }];
      if (sql.startsWith('insert into "employeeType"')) return [{ id: "et1" }];
      if (sql.startsWith('select "active" from "employee"'))
        return [{ active: true }];
      return [];
    });
    const result = await updateConsoleSetting(client, db, {
      companyId: "c1",
      consoleEnabled: true,
      actorId: "u1",
      pinUserId: "u1"
    });
    expect(result.error).toBeNull();
    expect(result.pin).toMatch(/^[0-9]{4}$/);
    const insert = log.find((q) =>
      q.sql.startsWith('insert into "employeeType"')
    );
    expect(insert?.parameters).toContain("Console Operator");
    const lock = log.find((q) => q.sql.startsWith('select "active"'));
    expect(lock?.sql).toContain("for update");
    const setPin = log.find((q) => q.sql.includes("set_employee_pin"));
    expect(setPin?.parameters).toEqual(["u1", "c1", result.pin, "u1"]);
  });

  it("gives no PIN to a person who already has one", async () => {
    const { db, log } = recordingDb((sql) => {
      if (sql.startsWith('update "companySettings"')) return [{ id: "c1" }];
      if (sql.startsWith('select "id" from "employeeType"'))
        return [{ id: "et1" }];
      if (sql.startsWith('select "active" from "employee"'))
        return [{ active: true }];
      if (sql.startsWith('select "employeeId" from "employeePin"'))
        return [{ employeeId: "u1" }];
      return [];
    });
    const result = await updateConsoleSetting(client, db, {
      companyId: "c1",
      consoleEnabled: true,
      actorId: "u1",
      pinUserId: "u1"
    });
    expect(result).toEqual({ error: null, pin: null, pinError: null });
    expect(log.some((q) => q.sql.includes("set_employee_pin"))).toBe(false);
  });
});
