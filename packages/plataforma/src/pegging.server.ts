// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

// Call sites: @carbon/planning runMrp (`MrpDeps`: companyHasPlanningGroups, writeGroupPegs, run in
// the planning-action transaction under the company's planning lock), production.service.ts runMRP,
// the jobs MRP cron, demo-planning; projects.server.ts createManualPeg and upsertPlanningGroup.
// Semantics: .claude/rules/mrp-system.md (Planning groups and pegging), projects-system.md (Peg
// states), .ai/specs/2026-10-03-projects.md (Phase 3 live pegging). Tanmax has no plans: the
// planning groups feature is always on.

import type { Database } from "@carbon/database";
import type { DB } from "@carbon/database/client";
import { datetime, round } from "@carbon/utils";
import type { SupabaseClient } from "@supabase/supabase-js";
import { type Kysely, sql } from "kysely";
import type { GroupPegInput } from "./pegging";

type PegState = Database["public"]["Enums"]["projectPegState"];
type PegSupplyType = Database["public"]["Enums"]["projectPegSupplyType"];
type DemandSourceType = Database["public"]["Enums"]["demandSourceType"];
type PriorityRule = Database["public"]["Enums"]["planningGroupPriorityRule"];

/** A current (not superseded) peg, as the writer reads it. */
export type CurrentPeg = {
  id: string;
  planningGroupId: string;
  itemId: string;
  locationId: string;
  projectId: string;
  projectElementId: string | null;
  demandSourceType: DemandSourceType;
  demandSourceId: string;
  needDate: string | null;
  supplyType: PegSupplyType;
  supplyId: string;
  parentPegId: string | null;
  quantity: number;
  state: PegState;
  exception: string | null;
};

/** A peg this run wants. `parentRef` names the Job peg a split component demand came from. */
export type PlannedPeg = Omit<
  CurrentPeg,
  "id" | "parentPegId" | "state" | "exception"
> & {
  ref: string;
  parentRef: string | null;
};

type Demand = {
  projectId: string;
  projectElementId: string | null;
  priority: number;
  sourceType: DemandSourceType;
  sourceId: string;
  needDate: string;
  quantity: number;
  parentSupply?: { supplyType: "Job"; supplyId: string };
};
type Supply = {
  supplyType: "Stock" | PegSupplyType;
  supplyId: string;
  ownerProjectId: string | null;
  availableDate: string;
  quantity: number;
};

const EPS = 1e-9;
const q = (value: number) => round(value, 6);
const DEMAND_GONE = "The demand this peg covered is no longer planned";

/** Pegs that hang on a supply, by `supplyType|supplyId`. */
const inputKey = (input: {
  planningGroupId: string;
  itemId: string;
  locationId: string;
}) => `${input.planningGroupId}|${input.itemId}|${input.locationId}`;
const demandMatches = (peg: CurrentPeg, demand: Demand) =>
  peg.demandSourceType === demand.sourceType &&
  peg.demandSourceId === demand.sourceId &&
  peg.projectId === demand.projectId;

function byRule(rule: PriorityRule) {
  return (a: Demand, b: Demand) => {
    const date = a.needDate.localeCompare(b.needDate);
    const priority = a.priority - b.priority;
    const first =
      rule === "Project Priority" ? priority || date : date || priority;
    return (
      first ||
      a.sourceId.localeCompare(b.sourceId) ||
      a.projectId.localeCompare(b.projectId)
    );
  };
}

const bySupplyOrder = (a: Supply, b: Supply) =>
  Number(a.supplyType !== "Stock") - Number(b.supplyType !== "Stock") ||
  a.availableDate.localeCompare(b.availableDate) ||
  a.supplyId.localeCompare(b.supplyId);

/**
 * Peg each group segment's grouped supply to its member demands (pure).
 *
 * Each member first covers its demand with its own stock and supply, with no
 * peg. A Hard peg is kept and takes nothing (its stock is the member's own). A
 * Manual peg keeps its supply and its demand; when its demand is gone it gets
 * an exception instead of moving. The rest of the demand takes the grouped
 * supply (no owner) in the group's priority rule order, stock first and then
 * by arrival date. A grouped job's component demand (no project) is split by
 * the job's pegs, in proportion to the job's quantity.
 */
export function planGroupPegs(args: {
  inputs: readonly GroupPegInput[];
  current: readonly CurrentPeg[];
  priorityRuleByGroup: Readonly<Record<string, PriorityRule | string>>;
  priorityByProject: Readonly<Record<string, number>>;
}): {
  pegs: PlannedPeg[];
  exceptions: { id: string; exception: string | null }[];
} {
  const pegs: PlannedPeg[] = [];
  const exceptions: { id: string; exception: string | null }[] = [];
  let nextRef = 0;

  const fixed = args.current.filter(
    (peg) => peg.state === "Hard" || peg.state === "Manual"
  );
  const fixedByInput = new Map<string, CurrentPeg[]>();
  for (const peg of fixed)
    fixedByInput.set(inputKey(peg), [
      ...(fixedByInput.get(inputKey(peg)) ?? []),
      peg
    ]);

  // Where each grouped job is a supply, and its quantity: its component demand
  // waits until the job's own segment is pegged.
  const jobQuantity = new Map<string, number>();
  const jobInput = new Map<string, string>();
  for (const input of args.inputs) {
    for (const supply of input.supplies as Supply[]) {
      if (supply.supplyType !== "Job") continue;
      jobQuantity.set(
        supply.supplyId,
        (jobQuantity.get(supply.supplyId) ?? 0) + supply.quantity
      );
      jobInput.set(supply.supplyId, inputKey(input));
    }
  }
  // A job's pegs: this run's (by ref) or, for a job this run does not plan, the stored ones (by id).
  const jobPegs = new Map<
    string,
    {
      ref: string | null;
      id: string | null;
      projectId: string;
      projectElementId: string | null;
      quantity: number;
    }[]
  >();
  // Hard pegs are left out: they are the received part, and the component
  // demand left is the pending part's (the job's quantity in this run).
  for (const peg of args.current) {
    if (
      peg.state === "Hard" ||
      peg.supplyType !== "Job" ||
      jobInput.has(peg.supplyId)
    )
      continue;
    jobPegs.set(peg.supplyId, [
      ...(jobPegs.get(peg.supplyId) ?? []),
      {
        ref: null,
        id: peg.id,
        projectId: peg.projectId,
        projectElementId: peg.projectElementId,
        quantity: peg.quantity
      }
    ]);
  }
  for (const peg of fixed) {
    if (
      peg.state !== "Manual" ||
      peg.supplyType !== "Job" ||
      !jobInput.has(peg.supplyId)
    )
      continue;
    jobPegs.set(peg.supplyId, [
      ...(jobPegs.get(peg.supplyId) ?? []),
      {
        ref: null,
        id: peg.id,
        projectId: peg.projectId,
        projectElementId: peg.projectElementId,
        quantity: peg.quantity
      }
    ]);
  }

  const pending = [...args.inputs];
  const done = new Set<string>();
  while (pending.length > 0) {
    // An input is ready when every grouped job its component demand hangs on is pegged.
    let index = pending.findIndex((input) =>
      (input.demands as Demand[]).every((demand) => {
        const job = demand.parentSupply?.supplyId;
        const home = job ? jobInput.get(job) : undefined;
        return !home || home === inputKey(input) || done.has(home);
      })
    );
    if (index < 0) index = 0; // a cycle: peg on what is known
    const [input] = pending.splice(index, 1) as [GroupPegInput];
    done.add(inputKey(input));
    pegSegment(input);
  }
  // A Manual peg whose whole segment left the plan: its demand is gone too.
  for (const peg of fixed) {
    if (
      peg.state === "Manual" &&
      !done.has(inputKey(peg)) &&
      peg.exception !== DEMAND_GONE
    ) {
      exceptions.push({ id: peg.id, exception: DEMAND_GONE });
    }
  }
  return { pegs, exceptions };

  function pegSegment(input: GroupPegInput) {
    const rule = (args.priorityRuleByGroup[input.planningGroupId] ??
      "Earliest Need") as PriorityRule;
    const demands: Demand[] = [];
    for (const demand of input.demands as Demand[]) {
      if (demand.projectId) {
        demands.push({
          ...demand,
          priority:
            demand.priority ?? args.priorityByProject[demand.projectId] ?? 100
        });
        continue;
      }
      // A grouped job's component demand: split by the job's pegs.
      const job = demand.parentSupply?.supplyId;
      const parents = job ? (jobPegs.get(job) ?? []) : [];
      const total =
        (job && jobQuantity.get(job)) ||
        parents.reduce((sum, peg) => sum + peg.quantity, 0);
      if (total <= EPS) continue;
      for (const parent of parents) {
        const quantity = q((demand.quantity * parent.quantity) / total);
        if (quantity <= EPS) continue;
        demands.push({
          ...demand,
          projectId: parent.projectId,
          projectElementId: parent.projectElementId,
          priority: args.priorityByProject[parent.projectId] ?? 100,
          quantity,
          parentRef: parent.ref ?? `id:${parent.id}`
        } as Demand & { parentRef: string });
      }
    }
    const left = new Map<Demand, number>(
      demands.map((demand) => [demand, demand.quantity])
    );
    const supplies = [...(input.supplies as Supply[])].sort(bySupplyOrder);
    const supplyLeft = new Map<Supply, number>(
      supplies.map((supply) => [supply, supply.quantity])
    );

    // Manual pegs keep their supply and their demand.
    for (const peg of fixedByInput.get(inputKey(input)) ?? []) {
      if (peg.state !== "Manual") continue;
      const covered = demands.filter((demand) => demandMatches(peg, demand));
      if (covered.length === 0) {
        if (peg.exception !== DEMAND_GONE)
          exceptions.push({ id: peg.id, exception: DEMAND_GONE });
      } else if (peg.exception === DEMAND_GONE) {
        exceptions.push({ id: peg.id, exception: null });
      }
      let need = peg.quantity;
      for (const demand of covered) {
        const take = Math.min(need, left.get(demand) ?? 0);
        left.set(demand, q((left.get(demand) ?? 0) - take));
        need = q(need - take);
      }
      let hold = peg.quantity;
      for (const supply of supplies) {
        if (
          supply.supplyType !== peg.supplyType ||
          supply.supplyId !== peg.supplyId
        )
          continue;
        const take = Math.min(hold, supplyLeft.get(supply) ?? 0);
        supplyLeft.set(supply, q((supplyLeft.get(supply) ?? 0) - take));
        hold = q(hold - take);
      }
    }

    // Each member covers itself first from its own stock and supply: no peg.
    for (const demand of [...demands].sort(byRule(rule))) {
      for (const supply of supplies) {
        if (supply.ownerProjectId !== demand.projectId) continue;
        const take = Math.min(
          left.get(demand) ?? 0,
          supplyLeft.get(supply) ?? 0
        );
        if (take <= EPS) continue;
        left.set(demand, q((left.get(demand) ?? 0) - take));
        supplyLeft.set(supply, q((supplyLeft.get(supply) ?? 0) - take));
      }
    }

    // The rest takes grouped supply, in the group's priority order.
    for (const demand of [...demands].sort(byRule(rule))) {
      for (const supply of supplies) {
        if (supply.ownerProjectId || supply.supplyType === "Stock") continue;
        const take = q(
          Math.min(left.get(demand) ?? 0, supplyLeft.get(supply) ?? 0)
        );
        if (take <= EPS) continue;
        left.set(demand, q((left.get(demand) ?? 0) - take));
        supplyLeft.set(supply, q((supplyLeft.get(supply) ?? 0) - take));
        const ref = `r${nextRef++}`;
        pegs.push({
          ref,
          parentRef:
            (demand as Demand & { parentRef?: string }).parentRef ?? null,
          planningGroupId: input.planningGroupId,
          itemId: input.itemId,
          locationId: input.locationId,
          projectId: demand.projectId,
          projectElementId: demand.projectElementId ?? null,
          demandSourceType: demand.sourceType,
          demandSourceId: demand.sourceId,
          needDate: demand.needDate ?? null,
          supplyType: supply.supplyType as PegSupplyType,
          supplyId: supply.supplyId,
          quantity: take
        });
        if (supply.supplyType === "Job") {
          jobPegs.set(supply.supplyId, [
            ...(jobPegs.get(supply.supplyId) ?? []),
            {
              ref,
              id: null,
              projectId: demand.projectId,
              projectElementId: demand.projectElementId ?? null,
              quantity: take
            }
          ]);
        }
      }
    }
  }
}

const identity = (
  peg: Omit<PlannedPeg, "ref" | "parentRef">,
  parentPegId: string | null
) =>
  [
    peg.planningGroupId,
    peg.itemId,
    peg.locationId,
    peg.projectId,
    peg.projectElementId ?? "",
    peg.demandSourceType,
    peg.demandSourceId,
    peg.needDate ?? "",
    peg.supplyType,
    peg.supplyId,
    parentPegId ?? "",
    String(q(peg.quantity))
  ].join("|");

/**
 * Compare this run's pegs with the current Soft pegs: an identical one is
 * kept, a current Soft peg no plan matches is superseded, the rest is new.
 * A peg whose parent is new is new too (its parent gets a new id).
 */
export function diffPegs(
  planned: readonly PlannedPeg[],
  current: readonly CurrentPeg[]
) {
  const open = new Map<string, CurrentPeg[]>();
  for (const peg of current) {
    if (peg.state !== "Soft") continue;
    const key = identity(peg, peg.parentPegId);
    open.set(key, [...(open.get(key) ?? []), peg]);
  }
  const keptIdByRef = new Map<string, string>();
  const insert: PlannedPeg[] = [];
  const parentId = (ref: string | null): string | null | undefined =>
    ref === null
      ? null
      : ref.startsWith("id:")
        ? ref.slice(3)
        : keptIdByRef.get(ref);
  // Parents before children: a child's identity names its parent's id.
  const ordered = [...planned].sort(
    (a, b) => Number(a.parentRef !== null) - Number(b.parentRef !== null)
  );
  for (const peg of ordered) {
    const parent = parentId(peg.parentRef);
    const match =
      parent === undefined ? undefined : open.get(identity(peg, parent))?.pop();
    if (match) keptIdByRef.set(peg.ref, match.id);
    else insert.push(peg);
  }
  const supersede = [...open.values()].flat().map((peg) => peg.id);
  return { keep: keptIdByRef, insert, supersede };
}

/**
 * The new pegs in insert order: a peg goes in a wave after its parent's, so its
 * parent has an id by then (a chain of grouped jobs nests more than one level).
 * A parent that is kept or stored (`id:`) is ready from the start.
 */
export function insertWaves(
  insert: readonly PlannedPeg[],
  keptRefs: ReadonlySet<string>
): PlannedPeg[][] {
  const placed = new Set<string>();
  const waves: PlannedPeg[][] = [];
  let waiting = [...insert];
  while (waiting.length > 0) {
    const ready = (peg: PlannedPeg) =>
      peg.parentRef === null ||
      peg.parentRef.startsWith("id:") ||
      keptRefs.has(peg.parentRef) ||
      placed.has(peg.parentRef);
    const wave = waiting.filter(ready);
    if (wave.length === 0)
      throw new Error("A peg's parent is missing from the run");
    waiting = waiting.filter((peg) => !ready(peg));
    for (const peg of wave) placed.add(peg.ref);
    waves.push(wave);
  }
  return waves;
}

const BATCH = 500;
const chunks = <T>(values: readonly T[]) => {
  const out: T[][] = [];
  for (let i = 0; i < values.length; i += BATCH)
    out.push(values.slice(i, i + BATCH));
  return out;
};

const CURRENT_COLUMNS = [
  "id",
  "planningGroupId",
  "itemId",
  "locationId",
  "projectId",
  "projectElementId",
  "demandSourceType",
  "demandSourceId",
  "needDate",
  "supplyType",
  "supplyId",
  "parentPegId",
  "quantity",
  "state",
  "exception"
] as const;

/**
 * The MRP run's peg diff-writer, inside the planning-action transaction. It
 * locks the company's current Soft and Manual pegs before reading them, so a
 * receipt hardening a peg waits; supersedes with one `now()` and the run id;
 * inserts parents before their split children. Returns the counts it wrote.
 */
export async function writeGroupPegs(
  trx: Kysely<DB>,
  args: {
    companyId: string;
    userId: string;
    runId: string;
    inputs: GroupPegInput[];
    priorityRuleByGroup: Record<string, string>;
    priorityByProject: Record<string, number>;
  }
) {
  const { companyId, userId, runId } = args;
  const locked = await trx
    .selectFrom("projectPeg")
    .select(CURRENT_COLUMNS)
    .where("companyId", "=", companyId)
    .where("supersededAt", "is", null)
    .where("state", "in", ["Soft", "Manual"])
    .orderBy("id")
    .forUpdate()
    .execute();
  const hard = await trx
    .selectFrom("projectPeg")
    .select(CURRENT_COLUMNS)
    .where("companyId", "=", companyId)
    .where("supersededAt", "is", null)
    .where("state", "=", "Hard")
    .execute();
  const current = [...locked, ...hard].map((row) => ({
    ...row,
    quantity: Number(row.quantity)
  })) as CurrentPeg[];

  const { pegs, exceptions } = planGroupPegs({
    inputs: args.inputs,
    current,
    priorityRuleByGroup: args.priorityRuleByGroup,
    priorityByProject: args.priorityByProject
  });
  const { keep, insert, supersede } = diffPegs(pegs, current);

  let superseded = 0;
  for (const ids of chunks(supersede)) {
    const rows = await trx
      .updateTable("projectPeg")
      .set({ supersededAt: sql`now()`, supersededByRunId: runId })
      .where("companyId", "=", companyId)
      .where("id", "in", ids)
      .where("supersededAt", "is", null)
      .where("state", "=", "Soft")
      .returning("id")
      .execute();
    if (rows.length !== ids.length)
      throw new Error("A peg changed while MRP was writing pegs");
    superseded += rows.length;
  }

  // Parents first: a split child stores its parent's new id.
  const newIdByRef = new Map<string, string>();
  const parentIdOf = (ref: string | null) =>
    ref === null
      ? null
      : ref.startsWith("id:")
        ? ref.slice(3)
        : (keep.get(ref) ?? newIdByRef.get(ref) ?? null);
  for (const wave of insertWaves(insert, new Set(keep.keys()))) {
    for (const batch of chunks(wave)) {
      const rows = await trx
        .insertInto("projectPeg")
        .values(
          batch.map(({ ref, parentRef, ...peg }) => ({
            ...peg,
            companyId,
            parentPegId: parentIdOf(parentRef),
            state: "Soft" as const,
            createdBy: userId,
            createdByRunId: runId
          }))
        )
        .returning("id")
        .execute();
      // PostgreSQL returns a multi-row INSERT's rows in VALUES order.
      for (const [i, peg] of batch.entries())
        newIdByRef.set(peg.ref, rows[i]!.id);
    }
  }

  for (const { id, exception } of exceptions) {
    const rows = await trx
      .updateTable("projectPeg")
      .set({ exception })
      .where("companyId", "=", companyId)
      .where("id", "=", id)
      .where("state", "=", "Manual")
      .where("supersededAt", "is", null)
      .returning("id")
      .execute();
    if (rows.length !== 1)
      throw new Error("A manual peg changed while MRP was writing pegs");
  }

  return {
    pegsKept: keep.size,
    pegsSuperseded: superseded,
    pegsInserted: insert.length,
    pegExceptions: exceptions.length
  };
}

/** MRP's planning group functions. Tanmax has no plans, so the feature is always on. */
export const planningGroupMrpDeps = {
  companyHasPlanningGroups: async (
    _client: SupabaseClient<Database>,
    _companyId: string
  ) => true,
  writeGroupPegs
};

type GroupResult = {
  data: Database["public"]["Tables"]["planningGroup"]["Row"] | null;
  error: { message: string; code?: string; [key: string]: any } | null;
  [key: string]: any;
};

/**
 * Create a planning group, or update one of this company. Refuses a location
 * of another company and an exception project without project stock (a refusal
 * carries no `code`: its message is for the person).
 */
export async function upsertPlanningGroup(
  client: SupabaseClient<Database>,
  group: {
    id?: string;
    name: string;
    locationId: string;
    excessRule: Database["public"]["Enums"]["planningGroupExcessRule"];
    exceptionProjectId?: string | null;
    priorityRule: PriorityRule;
    active: boolean;
    companyId: string;
    createdBy?: string;
    updatedBy?: string;
  }
): Promise<GroupResult> {
  const { id, companyId, createdBy, updatedBy, ...fields } = group;
  const location = await client
    .from("location")
    .select("id")
    .eq("id", fields.locationId)
    .eq("companyId", companyId)
    .maybeSingle();
  if (location.error) return { data: null, error: location.error };
  if (!location.data)
    return {
      data: null,
      error: { message: "Choose a location of this company" }
    };

  const exceptionProjectId =
    fields.excessRule === "Exception Project"
      ? (fields.exceptionProjectId ?? null)
      : null;
  if (fields.excessRule === "Exception Project") {
    if (!exceptionProjectId)
      return {
        data: null,
        error: { message: "Choose the project that takes the excess" }
      };
    const project = await client
      .from("project")
      .select("id, projectStock")
      .eq("id", exceptionProjectId)
      .eq("companyId", companyId)
      .maybeSingle();
    if (project.error) return { data: null, error: project.error };
    if (!project.data?.projectStock) {
      return {
        data: null,
        error: { message: "The exception project must have project stock" }
      };
    }
  }

  const values = { ...fields, exceptionProjectId };
  if (id) {
    const updated = await client
      .from("planningGroup")
      .update({ ...values, updatedBy, updatedAt: datetime.timestamp() })
      .eq("id", id)
      .eq("companyId", companyId)
      .select("*")
      .maybeSingle();
    if (updated.error) return { data: null, error: updated.error };
    if (!updated.data)
      return { data: null, error: { message: "Planning group not found" } };
    return { data: updated.data, error: null };
  }
  if (!createdBy)
    return { data: null, error: { message: "createdBy is required" } };
  const inserted = await client
    .from("planningGroup")
    .insert({ ...values, companyId, createdBy })
    .select("*")
    .single();
  if (inserted.error) return { data: null, error: inserted.error };
  return { data: inserted.data, error: null };
}

const CHANGED = "The peg has changed. Reload the page.";
const CLOSED_JOB: Database["public"]["Enums"]["jobStatus"][] = [
  "Completed",
  "Cancelled",
  "Closed"
];

/**
 * A planner's override: replace a current Soft peg with a Manual peg on
 * another open PO line or job of the same group, item and location, for
 * `quantity` (at most the peg's), with a reason. What the Manual peg does not
 * take stays a Soft peg on the original supply. One transaction: the peg is
 * locked, then the target's open quantity is checked against its other pegs.
 */
export async function createManualPeg(
  client: SupabaseClient<Database>,
  pg: Kysely<DB>,
  input: {
    projectId: string;
    pegId: string;
    supplyType: "Purchase Order Line" | "Job";
    supplyId: string;
    quantity: number;
    manualReason: string;
    companyId: string;
    userId: string;
  }
): Promise<{ id?: string; error?: string }> {
  const { companyId } = input;
  // The caller's own read: a project they cannot see is not theirs to re-peg.
  const project = await client
    .from("project")
    .select("id")
    .eq("id", input.projectId)
    .eq("companyId", companyId)
    .maybeSingle();
  if (project.error) return { error: project.error.message };
  if (!project.data) return { error: "Project not found" };

  return pg.transaction().execute(async (trx) => {
    const peg = await trx
      .selectFrom("projectPeg")
      .selectAll()
      .where("id", "=", input.pegId)
      .where("companyId", "=", companyId)
      .where("projectId", "=", input.projectId)
      .where("supersededAt", "is", null)
      .forUpdate()
      .executeTakeFirst();
    if (!peg || peg.state !== "Soft") return { error: CHANGED };
    const pegQuantity = Number(peg.quantity);
    if (input.quantity > pegQuantity + EPS)
      return { error: "The quantity is more than the peg holds" };
    if (
      peg.supplyType === input.supplyType &&
      peg.supplyId === input.supplyId
    ) {
      return { error: "Choose a different supply than the peg's own" };
    }

    let open: number | null = null;
    if (input.supplyType === "Purchase Order Line") {
      const line = await trx
        .selectFrom("purchaseOrderLine")
        .select(["quantityToReceive"])
        .where("id", "=", input.supplyId)
        .where("companyId", "=", companyId)
        .where("planningGroupId", "=", peg.planningGroupId)
        .where("itemId", "=", peg.itemId)
        .where("locationId", "=", peg.locationId)
        .forUpdate()
        .executeTakeFirst();
      open = line ? Number(line.quantityToReceive ?? 0) : null;
    } else {
      const job = await trx
        .selectFrom("job")
        .select(["quantity", "quantityReceivedToInventory", "status"])
        .where("id", "=", input.supplyId)
        .where("companyId", "=", companyId)
        .where("planningGroupId", "=", peg.planningGroupId)
        .where("itemId", "=", peg.itemId)
        .where("locationId", "=", peg.locationId)
        .forUpdate()
        .executeTakeFirst();
      // The good units still to come (production quantity adds the scrap allowance).
      open =
        job && !CLOSED_JOB.includes(job.status)
          ? Number(job.quantity) - Number(job.quantityReceivedToInventory ?? 0)
          : null;
    }
    if (open === null || open <= EPS)
      return {
        error:
          "Choose an open purchase order line or job of this planning group"
      };

    const pegged = await trx
      .selectFrom("projectPeg")
      .select((eb) =>
        eb.fn
          .coalesce(eb.fn.sum<number>("quantity"), sql<number>`0`)
          .as("total")
      )
      .where("companyId", "=", companyId)
      .where("supplyType", "=", input.supplyType)
      .where("supplyId", "=", input.supplyId)
      .where("supersededAt", "is", null)
      .executeTakeFirst();
    if (Number(pegged?.total ?? 0) + input.quantity > open + EPS) {
      return { error: "The supply does not have that much left to peg" };
    }

    const superseded = await trx
      .updateTable("projectPeg")
      .set({ supersededAt: sql`now()` })
      .where("id", "=", peg.id)
      .where("companyId", "=", companyId)
      .where("supersededAt", "is", null)
      .where("state", "=", "Soft")
      .returning("id")
      .executeTakeFirst();
    if (!superseded) return { error: CHANGED };

    const base = {
      companyId,
      planningGroupId: peg.planningGroupId,
      itemId: peg.itemId,
      locationId: peg.locationId,
      projectId: peg.projectId,
      projectElementId: peg.projectElementId,
      demandSourceType: peg.demandSourceType,
      demandSourceId: peg.demandSourceId,
      needDate: peg.needDate,
      parentPegId: peg.parentPegId,
      createdBy: input.userId
    };
    const manual = await trx
      .insertInto("projectPeg")
      .values({
        ...base,
        supplyType: input.supplyType,
        supplyId: input.supplyId,
        quantity: input.quantity,
        state: "Manual",
        manualReason: input.manualReason
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const rest = q(pegQuantity - input.quantity);
    if (rest > EPS) {
      await trx
        .insertInto("projectPeg")
        .values({
          ...base,
          supplyType: peg.supplyType,
          supplyId: peg.supplyId,
          quantity: rest,
          state: "Soft"
        })
        .execute();
    }
    return { id: manual.id };
  });
}
