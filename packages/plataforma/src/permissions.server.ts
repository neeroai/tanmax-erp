// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import {
  clampLevel,
  LEVELS,
  levelOf,
  moduleId,
  pagesOf
} from "@carbon/database/access";
import type { ModuleEnum } from "@carbon/database/access";
import {
  type GrantInput,
  type GrantSubject,
  readGrants,
  removeGrant,
  replaceGrants
} from "@carbon/database/access-write";
import type { KyselyDatabase, KyselyTx } from "@carbon/database/client";
import { type Kysely, sql } from "kysely";

export type EmployeeTypeWrite = {
  companyId: string;
  actorId: string;
  employeeType: { id?: string; name: string; [key: string]: any };
  grants: readonly GrantInput[];
  ip?: string | null;
  [key: string]: any;
};

/** One change to a subject's grants: the whole set, one grant gone, or none. */
export type AccessChange =
  | { set: readonly GrantInput[] }
  | { remove: { module: ModuleEnum; page: string | null } }
  | { keep: true };

type Refusal = { category: string; message: string; cause?: unknown };

class GrantRefusal extends Error {
  constructor(readonly refusal: Refusal) {
    super(refusal.message);
  }
}

const refuse = (category: string, message: string): never => {
  throw new GrantRefusal({ category, message });
};

/** The outcome of a write: its refusal, or a failure as a refusal the person reads. */
function outcomeOf(err: unknown): { error: Refusal } {
  if (err instanceof GrantRefusal) return { error: err.refusal };
  const message = err instanceof Error ? err.message : String(err);
  // A refusal raised by the staff functions (tanmax_refuse_unmapped_type).
  if (message.includes("Tanmax roles")) {
    return { error: { category: "validation", message } };
  }
  return {
    error: {
      category: "internal",
      message: "No se pudo guardar el acceso",
      cause: err
    }
  };
}

/**
 * Clears the cached claims of `userIds` once the transaction commits: pg_net
 * sends the event only on commit, and the tanmax-staff-claims job clears them
 * (twice, 30 s apart). A rolled-back write sends nothing.
 */
async function queueClaimsClear(tx: KyselyTx, userIds: string[]) {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return;
  await sql`SELECT util.send_inngest_event('carbon/tanmax-staff.claims-changed', ${JSON.stringify({ userIds: ids })}::jsonb)`.execute(
    tx
  );
}

/** Who a role's grants reach: the company's employees on that type. */
async function employeesOfType(
  tx: KyselyTx,
  companyId: string,
  employeeTypeId: string
): Promise<string[]> {
  const rows = await tx
    .selectFrom("employee")
    .select("id")
    .where("companyId", "=", companyId)
    .where("employeeTypeId", "=", employeeTypeId)
    .execute();
  return rows.map((row) => row.id);
}

async function readEmployeeType(tx: KyselyTx, companyId: string, id: string) {
  return tx
    .selectFrom("employeeType")
    .select(["id", "systemType", "protected"])
    .where("id", "=", id)
    .where("companyId", "=", companyId)
    .executeTakeFirst();
}

/**
 * Rename an employee type and replace its grants, in one transaction. The
 * Admin type holds Full by itself and takes no grants; a protected type keeps
 * its name. Tanmax creates no types: each one is a role.
 */
export async function saveEmployeeType(
  _client: unknown,
  pg: Kysely<KyselyDatabase>,
  input: EmployeeTypeWrite
): Promise<{ id: string; error: Refusal | null }> {
  const { companyId, actorId, employeeType, grants } = input;
  try {
    const id = await pg.transaction().execute(async (tx) => {
      const typeId = employeeType.id;
      if (typeId) {
        const current = await readEmployeeType(tx, companyId, typeId);
        if (!current) refuse("notFound", "Employee type not found");
        if (current?.systemType === "Admin") {
          refuse(
            "rule",
            "The Admin type holds every permission and takes no grants"
          );
        }
        if (!current?.protected) {
          await tx
            .updateTable("employeeType")
            .set({ name: employeeType.name, updatedAt: sql`now()` })
            .where("id", "=", typeId)
            .where("companyId", "=", companyId)
            .execute();
        }
      } else {
        // Tanmax (PLA-E17): each employee type is a role of backoffice_users,
        // so a new type could never be given to anyone.
        refuse(
          "rule",
          "En Tanmax los tipos de empleado son los roles: Admin, Solo lectura y Técnico"
        );
      }
      await replaceGrants(tx, {
        companyId,
        subject: { employeeTypeId: typeId as string },
        grants,
        userId: actorId
      });
      await queueClaimsClear(
        tx,
        await employeesOfType(tx, companyId, typeId as string)
      );
      return typeId as string;
    });
    return { id, error: null };
  } catch (err) {
    return { id: "", ...outcomeOf(err) };
  }
}

/** Delete an employee type nobody is on. Protected types stay. */
export async function deleteEmployeeType(
  _client: unknown,
  input: { companyId: string; id: string; pg: Kysely<KyselyDatabase> }
): Promise<{ error: Refusal | null }> {
  const { pg } = input;
  try {
    await pg.transaction().execute(async (tx) => {
      const current = await readEmployeeType(tx, input.companyId, input.id);
      if (!current) refuse("notFound", "Employee type not found");
      if (current?.protected || current?.systemType) {
        refuse("rule", "This employee type is protected");
      }
      if ((await employeesOfType(tx, input.companyId, input.id)).length > 0) {
        refuse("conflict", "Move the people on this type to another one first");
      }
      await tx
        .deleteFrom("permission")
        .where("companyId", "=", input.companyId)
        .where("employeeTypeId", "=", input.id)
        .execute();
      await tx
        .deleteFrom("employeeType")
        .where("id", "=", input.id)
        .where("companyId", "=", input.companyId)
        .execute();
    });
    return { error: null };
  } catch (err) {
    return outcomeOf(err);
  }
}

/**
 * The one writer of grants. A person's employee type is their Tanmax role:
 * it changes in public.backoffice_users (tanmax_set_staff_type), whose trigger
 * moves the type and its group (PLA-E17). API keys stay refused while their
 * screen is unavailable in Tanmax v1.
 */
export async function writeAccessGrants(
  _client: unknown,
  pg: Kysely<KyselyDatabase>,
  args: {
    companyId: string;
    subject: GrantSubject;
    change: AccessChange;
    employeeType?: string;
    actor?: ActorLike;
    actorId?: string;
    subjectRow?: (tx: Kysely<KyselyDatabase>) => Promise<unknown>;
    [key: string]: any;
  }
): Promise<{ error: Refusal | null }> {
  const { companyId, subject, change, employeeType, subjectRow } = args;
  const actor: ActorLike = args.actor ?? { type: "system" };
  try {
    if ("apiKeyId" in subject) {
      refuse("rule", "No disponible en Tanmax v1");
    }
    if ("userId" in subject) {
      // The person must be an employee of the company the actor acts in: the
      // staff row is global, so this is the only company scope it gets.
      const member = await pg
        .selectFrom("employee")
        .select("id")
        .where("id", "=", subject.userId)
        .where("companyId", "=", companyId)
        .executeTakeFirst();
      if (!member) refuse("notFound", "Person not found");
      const refusal =
        (await adminRemovalRefusal(pg, {
          companyId,
          actor,
          userIds: [subject.userId]
        })) ??
        (employeeType
          ? await adminTypeChangeRefusal(pg, {
              companyId,
              actor,
              typeIds: [employeeType]
            })
          : null);
      if (refusal) refuse(refusal.category, refusal.message);
    }
    if ("employeeTypeId" in subject) {
      const type = await readEmployeeType(
        pg as unknown as KyselyTx,
        companyId,
        subject.employeeTypeId
      );
      if (!type) refuse("notFound", "Employee type not found");
      if (type?.systemType === "Admin" && !("keep" in change)) {
        refuse(
          "rule",
          "The Admin type holds every permission and takes no grants"
        );
      }
    }

    await pg.transaction().execute(async (tx) => {
      if (subjectRow) await subjectRow(tx);
      if ("userId" in subject && employeeType) {
        const moved = await sql<{
          ok: boolean;
        }>`SELECT public.tanmax_set_staff_type(${subject.userId}::uuid, ${employeeType}) AS ok`.execute(
          tx
        );
        if (!moved.rows[0]?.ok) {
          refuse(
            "rule",
            "Esta persona no está en la lista de personal de Tanmax: dala de alta en Usuarios"
          );
        }
      }
      if ("set" in change) {
        await replaceGrants(tx, {
          companyId,
          subject,
          grants: change.set,
          userId: args.actorId ?? actor.userId ?? "system"
        });
      } else if ("remove" in change) {
        await removeGrant(tx, {
          companyId,
          subject,
          module: change.remove.module,
          page: change.remove.page
        });
      }
      await queueClaimsClear(
        tx,
        "userId" in subject
          ? [subject.userId]
          : await employeesOfType(
              tx,
              companyId,
              (subject as { employeeTypeId: string }).employeeTypeId
            )
      );
    });
    return { error: null };
  } catch (err) {
    return outcomeOf(err);
  }
}

/**
 * The bulk permission edit (the update-permissions job), for one person:
 * replaces their grants, or with `addOnly` adds each grant they lack or hold
 * lower. Only an Admin's edit is applied: the job runs as the service role and
 * must not widen the gate the request passed.
 */
type HeldGrant = {
  module: string;
  page: string | null;
  level: GrantInput["level"];
};

/**
 * A bulk «Add»: the person's grants after raising, page by page, every level
 * the request asks for above what they hold today (their own grants first,
 * then their role's). It never lowers a page: a request at or below the level
 * held, inherited or not, stores nothing.
 */
export function addOnlyGrants(args: {
  admin: boolean;
  person: readonly HeldGrant[];
  role: readonly HeldGrant[];
  requested: readonly GrantInput[];
}): GrantInput[] {
  const key = (module: string, page: string | null) =>
    `${module}:${page ?? ""}`;
  const result = new Map<string, GrantInput>(
    args.person.map((g) => [
      key(g.module, g.page),
      { module: g.module, page: g.page, level: g.level } as GrantInput
    ])
  );
  if (args.admin) return [...result.values()];
  const held = (grants: readonly HeldGrant[], subject: "person" | "role") =>
    grants.flatMap((g) => (g.level ? [{ ...g, level: g.level, subject }] : []));
  const subject = {
    grants: [...held(args.person, "person"), ...held(args.role, "role")]
  };
  for (const grant of args.requested) {
    if (grant.level === null) continue;
    const module = moduleId(grant.module);
    if (!module) continue;
    for (const page of grant.page ? [grant.page] : pagesOf(module)) {
      const wanted = clampLevel(page, grant.level);
      const current = result.get(key(grant.module, page))?.level;
      const floor = current ?? levelOf(subject, page).level;
      if (LEVELS.indexOf(wanted) > LEVELS.indexOf(floor)) {
        result.set(key(grant.module, page), {
          module: grant.module,
          page,
          level: wanted
        } as GrantInput);
      }
    }
  }
  return [...result.values()];
}

export async function updatePermissions(
  _client: unknown,
  pg: Kysely<KyselyDatabase>,
  input: {
    id: string;
    companyId: string;
    addOnly?: boolean;
    grants: readonly GrantInput[];
    actorId: string;
    ip?: string | null;
  }
): Promise<{ success: boolean; message: string }> {
  if (
    !(await actorIsAdmin(pg, input.companyId, {
      type: "user",
      userId: input.actorId
    }))
  ) {
    return { success: false, message: "Only an Admin's bulk edit is applied" };
  }
  let grants: readonly GrantInput[] = input.grants;
  if (input.addOnly) {
    const type = await pg
      .selectFrom("employee")
      .innerJoin("employeeType", "employeeType.id", "employee.employeeTypeId")
      .select(["employeeType.id", "employeeType.systemType"])
      .where("employee.id", "=", input.id)
      .where("employee.companyId", "=", input.companyId)
      .executeTakeFirst();
    if (!type) return { success: false, message: "Employee not found" };
    const [person, role] = await Promise.all([
      readGrants(pg, input.companyId, { userId: input.id }),
      readGrants(pg, input.companyId, { employeeTypeId: type.id })
    ]);
    grants = addOnlyGrants({
      admin: type.systemType === "Admin",
      person,
      role,
      requested: input.grants
    });
  }
  const written = await writeAccessGrants(null, pg, {
    companyId: input.companyId,
    subject: { userId: input.id },
    change: { set: grants },
    actor: { type: "user", userId: input.actorId },
    actorId: input.actorId
  });
  return written.error
    ? { success: false, message: written.error.message }
    : { success: true, message: "Permissions updated" };
}

/** Roles and people may hold grants in Tanmax v1; API keys may not yet. */
export async function subjectEntitlement(
  _client: unknown,
  _companyId: string,
  subjectType: string
): Promise<{ error: Refusal | null }> {
  return subjectType === "key"
    ? { error: { category: "rule", message: "No disponible en Tanmax v1" } }
    : { error: null };
}

/**
 * Maps the outcome of a grant write to the caller's refusal: `null` when it
 * went through, otherwise `ctx.error(...)` carrying the write's message. The
 * value is an error, a `{ error }` result, or a promise of either.
 */
export async function grantWriteRefusal(
  ctx: { error: (...args: any[]) => any },
  value: unknown
): Promise<any> {
  const outcome: any = await value;
  if (outcome === null || outcome === undefined) return null;
  if (outcome instanceof Error) return outcome;
  const error = "error" in Object(outcome) ? outcome.error : outcome;
  if (!error) return null;
  if (error instanceof Error) return error;
  const category = typeof error.category === "string" ? error.category : "rule";
  return ctx.error(
    category,
    typeof error.message === "string"
      ? error.message
      : "No disponible en Tanmax v1",
    error
  );
}

type ActorLike = {
  type: string;
  userId?: string;
  createdBy?: string;
  [key: string]: any;
};

async function actorIsAdmin(
  pg: Kysely<KyselyDatabase>,
  companyId: string,
  actor: ActorLike
): Promise<boolean> {
  if (actor.type === "system") return true;
  const userId = actor.type === "user" ? actor.userId : actor.createdBy;
  if (!userId) return false;
  const row = await pg
    .selectFrom("employee")
    .innerJoin("employeeType", "employeeType.id", "employee.employeeTypeId")
    .select("employeeType.id")
    .where("employee.id", "=", userId)
    .where("employee.companyId", "=", companyId)
    .where("employeeType.systemType", "=", "Admin")
    .executeTakeFirst();
  return row !== undefined;
}

/** Supabase client (`.from`) or Kysely (`.selectFrom`): callers pass either. */
type AdminReader = { from: (table: any) => any } | Kysely<KyselyDatabase>;

/** Ids among `userIds` whose employee type in the company is the Admin system type. */
async function adminIds(
  client: AdminReader,
  companyId: string,
  userIds: string[]
): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  if ("selectFrom" in client) {
    const rows = await client
      .selectFrom("employee")
      .innerJoin("employeeType", "employeeType.id", "employee.employeeTypeId")
      .select("employee.id")
      .where("employee.companyId", "=", companyId)
      .where("employee.id", "in", userIds)
      .where("employeeType.systemType", "=", "Admin")
      .execute();
    return new Set(rows.map((row) => row.id));
  }
  const rows = await client
    .from("employee")
    .select("id, employeeType!inner(systemType)")
    .eq("companyId", companyId)
    .in("id", userIds)
    .eq("employeeType.systemType", "Admin");
  if (rows.error) throw new Error("Could not read the company's admins");
  return new Set((rows.data ?? []).map((row: { id: string }) => row.id));
}

/** Whether the user is an Admin of the company. A failed read throws (never grants). */
export async function isCompanyAdmin(
  client: AdminReader,
  companyId: string,
  userId: string | null | undefined
): Promise<boolean> {
  if (!userId) return false;
  return (await adminIds(client, companyId, [userId])).has(userId);
}

/** The Admins among `userIds` (callers skip them unless the actor is an Admin). */
export async function adminsAmong(
  client: AdminReader,
  companyId: string,
  userIds: string[]
): Promise<Set<string>> {
  return adminIds(client, companyId, userIds);
}

const ADMIN_ONLY = {
  category: "forbidden",
  message: "Only an Admin can change an Admin's access"
};

/** Refuses a non-Admin actor touching people who are Admins. */
export async function adminRemovalRefusal(
  pg: Kysely<KyselyDatabase>,
  input: { companyId: string; actor: ActorLike; userIds: string[] }
): Promise<{ category: string; message: string } | null> {
  if (await actorIsAdmin(pg, input.companyId, input.actor)) return null;
  const admin = await pg
    .selectFrom("employee")
    .innerJoin("employeeType", "employeeType.id", "employee.employeeTypeId")
    .select("employee.id")
    .where("employee.companyId", "=", input.companyId)
    .where("employee.id", "in", input.userIds)
    .where("employeeType.systemType", "=", "Admin")
    .executeTakeFirst();
  return admin ? ADMIN_ONLY : null;
}

/** Refuses a non-Admin actor setting or replacing the Admin employee type. */
export async function adminTypeChangeRefusal(
  pg: Kysely<KyselyDatabase>,
  input: {
    companyId: string;
    actor: ActorLike;
    typeIds: (string | null | undefined)[];
  }
): Promise<{ category: string; message: string } | null> {
  if (await actorIsAdmin(pg, input.companyId, input.actor)) return null;
  const ids = input.typeIds.filter((id): id is string => !!id);
  if (ids.length === 0) return null;
  const admin = await pg
    .selectFrom("employeeType")
    .select("id")
    .where("id", "in", ids)
    .where("systemType", "=", "Admin")
    .executeTakeFirst();
  return admin ? ADMIN_ONLY : null;
}
