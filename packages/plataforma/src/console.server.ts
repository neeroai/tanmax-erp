// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

// Call sites: (settings.server.ts
// updatePeopleSettings, users.server.ts addConsoleOperator / resetConsoleOperatorPin,
// MES middleware/user.ts, x+/_layout.tsx, console.pin-in.tsx, console.toggle.tsx)
// and the AGPL schema (20260319000000_console-mode, 20260926141957_employee-pin).

import { randomInt } from "node:crypto";
import type { Database } from "@carbon/database";
import { type GrantInput, replaceGrants } from "@carbon/database/access-write";
import type { KyselyDatabase, KyselyTx } from "@carbon/database/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import { type Kysely, sql } from "kysely";

type Db = Kysely<KyselyDatabase>;
type Refusal = { category: string; message: string; cause?: unknown };

const CONSOLE_OPERATOR = "Console Operator";

/** What a console operator does at a shop-floor terminal: run jobs, move stock, record quality. */
export const CONSOLE_OPERATOR_GRANTS: readonly GrantInput[] = [
  { module: "Production", page: null, level: "Edit" },
  { module: "Inventory", page: null, level: "Edit" },
  { module: "Quality", page: null, level: "Edit" },
  { module: "Resources", page: null, level: "View" },
  { module: "People", page: null, level: "View" }
];

/** A new 4-digit PIN (`set_employee_pin` accepts exactly `^[0-9]{4}$`). */
export function generateConsolePin(): string {
  return randomInt(0, 10_000).toString().padStart(4, "0");
}

/**
 * Store a person's PIN as a bcrypt hash; their old PIN stops working at once.
 * Throws when the PIN is malformed or the person is no employee of the company.
 */
export async function setEmployeePin(
  db: Db | KyselyTx,
  args: {
    employeeId: string;
    companyId: string;
    pin: string;
    updatedBy: string;
  }
): Promise<void> {
  await sql`SELECT public.set_employee_pin(${args.employeeId}, ${args.companyId}, ${args.pin}, ${args.updatedBy})`.execute(
    db
  );
}

/** Whether the person has a PIN, and whether `pin` matches it. */
export async function verifyEmployeePin(
  db: Db,
  args: { employeeId: string; companyId: string; pin: string }
): Promise<{ hasPin: boolean; valid: boolean }> {
  const { rows } = await sql<{ valid: boolean }>`
    SELECT ep."pinHash" = extensions.crypt(${args.pin}, ep."pinHash") AS valid
    FROM "employeePin" ep
    WHERE ep."employeeId" = ${args.employeeId}
      AND ep."companyId" = ${args.companyId}`.execute(db);
  const row = rows[0];
  if (!row) return { hasPin: false, valid: false };
  return { hasPin: true, valid: /^[0-9]{4}$/.test(args.pin) && row.valid };
}

/**
 * Whether console mode is on for the company. Tanmax v1 has no plans, so the
 * flag alone decides. Pass `consoleEnabled` when the caller already read it.
 * `null` means the setting could not be read: the caller keeps its session.
 */
export async function isConsoleModeEnabledForCompany(
  client: SupabaseClient<Database>,
  companyId: string,
  options?: { consoleEnabled?: boolean }
): Promise<boolean | null> {
  if (options?.consoleEnabled !== undefined) return options.consoleEnabled;
  const { data, error } = await client
    .from("companySettings")
    .select("consoleEnabled")
    .eq("id", companyId)
    .maybeSingle();
  if (error) return null;
  return data?.consoleEnabled ?? false;
}

/** The company's Console Operator type, created with its grants when missing. */
async function ensureConsoleOperatorType(
  tx: KyselyTx,
  companyId: string,
  actorId: string
): Promise<void> {
  const existing = await tx
    .selectFrom("employeeType")
    .select("id")
    .where("companyId", "=", companyId)
    .where("systemType", "=", CONSOLE_OPERATOR)
    .executeTakeFirst();
  if (existing) return;
  const created = await tx
    .insertInto("employeeType")
    .values({
      companyId,
      name: CONSOLE_OPERATOR,
      protected: true,
      systemType: CONSOLE_OPERATOR
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  await replaceGrants(tx, {
    companyId,
    subject: { employeeTypeId: created.id },
    grants: CONSOLE_OPERATOR_GRANTS,
    userId: actorId
  });
}

/** A PIN for the person turning console mode on, when they are staff without one. */
async function firstPinFor(
  pg: Db,
  companyId: string,
  userId: string,
  actorId: string
): Promise<string | null> {
  // Lock the person, then read their PIN: two enables at once must not both
  // set one, or the first PIN shown would already be replaced.
  return pg.transaction().execute(async (tx) => {
    const employee = await tx
      .selectFrom("employee")
      .select("active")
      .where("id", "=", userId)
      .where("companyId", "=", companyId)
      .forUpdate()
      .executeTakeFirst();
    if (!employee?.active) return null;
    const existing = await tx
      .selectFrom("employeePin")
      .select("employeeId")
      .where("employeeId", "=", userId)
      .where("companyId", "=", companyId)
      .executeTakeFirst();
    if (existing) return null;
    const pin = generateConsolePin();
    await setEmployeePin(tx, {
      employeeId: userId,
      companyId,
      pin,
      updatedBy: actorId
    });
    return pin;
  });
}

/**
 * Turn console mode on or off. On creates the Console Operator type and, for
 * a signed-in employee without a PIN, a PIN returned once. Console mode stays
 * on when that PIN fails: `pinError` says why.
 */
export async function updateConsoleSetting(
  _client: SupabaseClient<Database>,
  pg: Db,
  args: {
    companyId: string;
    consoleEnabled: boolean;
    actorId: string;
    pinUserId?: string;
  }
): Promise<{
  error: Refusal | null;
  pin: string | null;
  pinError: string | null;
}> {
  const { companyId, consoleEnabled, actorId, pinUserId } = args;
  try {
    const updated = await pg.transaction().execute(async (tx) => {
      const row = await tx
        .updateTable("companySettings")
        .set({ consoleEnabled })
        .where("id", "=", companyId)
        .returning("id")
        .executeTakeFirst();
      if (!row) return false;
      if (consoleEnabled)
        await ensureConsoleOperatorType(tx, companyId, actorId);
      return true;
    });
    if (!updated) {
      return {
        error: { category: "notFound", message: "Company settings not found" },
        pin: null,
        pinError: null
      };
    }
  } catch (cause) {
    return {
      error: {
        category: "internal",
        message: "Failed to update console mode",
        cause
      },
      pin: null,
      pinError: null
    };
  }

  if (!consoleEnabled || !pinUserId) {
    return { error: null, pin: null, pinError: null };
  }
  try {
    const pin = await firstPinFor(pg, companyId, pinUserId, actorId);
    return { error: null, pin, pinError: null };
  } catch {
    return {
      error: null,
      pin: null,
      pinError:
        "Console mode is on, but your PIN could not be created. Ask an admin to reset it."
    };
  }
}
