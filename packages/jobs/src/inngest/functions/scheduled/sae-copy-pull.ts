// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Kysely, KyselyDatabase } from "@carbon/database/client";
import { redis } from "@carbon/kv";
import { trigger } from "@carbon/lib/trigger";
import { getLogger } from "@carbon/logger";
import { NotificationEvent } from "@carbon/notifications";
import { sql } from "kysely";
import { getJobDatabaseClient } from "../../../db";
import { inngest } from "../../client";
import { COPY_STALE_MINUTES, copyStopped } from "./sae-copy-arrival";

const log = getLogger("jobs", "sae-copy-pull");

type Db = Kysely<KyselyDatabase>;

/** The SAE tables Carbon reads from the copy (scripts/sae-inbound-pull.ts DEFAULT_TABLES). */
export const SAE_COPY_TABLES = [
  "CONC01",
  "CLIE01",
  "CUEN_M01",
  "CUEN_DET01",
  "FACTF01",
  "PAR_FACTF01",
  "CFDI01",
  "FACTC01",
  "FACTP01",
  "PAR_FACTP01"
];

/** Rows one call lands; a run makes at most MAX_CALLS of them per source. */
const ROWS_PER_CALL = 20000;
const MAX_CALLS = 25;
/** Bridge changes per batch. */
const BRIDGE_BATCH = 1000;
/** A bridge change is read once older than this, so a writer still open cannot be passed. */
const BRIDGE_LAG = "2 minutes";
/** One notice per source per day. */
const NOTICE_TTL_SECONDS = 24 * 60 * 60;

export type PullResult = {
  read: number;
  landed: number;
  withoutKey: number;
  more: boolean;
  copyLastArrival: string | null;
};

async function pullSae(
  db: Db,
  companyId: string,
  sourceId: string
): Promise<PullResult> {
  const { rows } = await sql<{ r: PullResult }>`
    select sae_pull_from_copy(${companyId}, ${sourceId}, ${SAE_COPY_TABLES}::text[], ${ROWS_PER_CALL}) as r
  `.execute(db);
  return rows[0]!.r;
}

/** One bridge batch: the changes after the cursor, landed by bridge_apply, which moves it. */
async function pullBridge(
  db: Db,
  companyId: string,
  source: string
): Promise<{ read: number; lastSeq: string }> {
  const { rows } = await sql<{ read: number; lastSeq: string }>`
    with b as (
      select o.seq, o.table_name, o.op, o.pk, o.row
        from public.bridge_outbox o
       where o.seq > coalesce((select c."lastSeq" from "bridgeCursor" c
                                where c."companyId" = ${companyId} and c."source" = ${source}), 0)
         and o.at < now() - ${BRIDGE_LAG}::interval
       order by o.seq
       limit ${BRIDGE_BATCH}
    )
    select (select count(*) from b)::int as "read",
           bridge_apply(${companyId}, ${source}, coalesce(
             (select jsonb_agg(jsonb_build_object('seq', seq, 'table', table_name, 'op', op, 'pk', pk, 'row', row) order by seq) from b),
             '[]'::jsonb))::text as "lastSeq"
  `.execute(db);
  return rows[0]!;
}

async function notifyCopyStopped(
  db: Db,
  companyId: string,
  sourceId: string,
  lastArrival: string | null
) {
  const key = `sae-copy:${companyId}:${sourceId}:stopped`;
  if ((await redis.set(key, "1", "EX", NOTICE_TTL_SECONDS, "NX")) !== "OK")
    return;
  try {
    // Who runs sales orders in full: the people who act on SAE.
    const { rows } = await sql<{ userId: string }>`
      select e."id" as "userId" from "employee" e
       where e."companyId" = ${companyId}
         and util.access_level(e."id", null, e."companyId", 'sales.salesOrders') >= 'Full'::"permissionLevel"
    `.execute(db);
    if (rows.length === 0) {
      log.error("The SAE copy stopped and nobody can be told", { companyId });
      return;
    }
    await trigger("notify", {
      event: NotificationEvent.IntegrationSync,
      companyId,
      documentId: sourceId,
      title: "The SAE copy stopped arriving",
      body: `Nothing new has come from SAE in ${COPY_STALE_MINUTES} minutes${lastArrival ? ` (last batch ${lastArrival})` : ""}. Check that the sync agent is running on the SAE server.`,
      recipient: { type: "users", userIds: rows.map((r) => r.userId) }
    });
  } catch (error) {
    // Nothing was queued: free the day's slot so the next run tells someone.
    await redis.del(key).catch((delError: unknown) =>
      log.error("Failed to release the SAE copy notice key", {
        companyId,
        error: delError
      })
    );
    throw error;
  }
}

export const saeCopyPullFunction = inngest.createFunction(
  { id: "sae-copy-pull", retries: 2, concurrency: { limit: 1 } },
  { cron: "*/5 * * * *" },
  async ({ step }) => {
    const db = getJobDatabaseClient();
    const work = await step.run("find-sources", async () => {
      const sae = await sql<{ companyId: string; id: string }>`
        select "companyId", "id" from "saeSource" where "active" order by "companyId"
      `.execute(db);
      const bridge = await sql<{ companyId: string; source: string }>`
        select "companyId", "source" from "bridgeCursor" order by "companyId", "source"
      `.execute(db);
      return { sae: sae.rows, bridge: bridge.rows };
    });

    const summary: Record<string, number> = {};

    for (const s of work.sae) {
      let last: PullResult | null = null;
      for (let i = 0; i < MAX_CALLS; i++) {
        last = await step.run(`sae-${s.companyId}-${s.id}-${i}`, () =>
          pullSae(db, s.companyId, s.id)
        );
        summary[`sae:${s.id}`] = (summary[`sae:${s.id}`] ?? 0) + last.landed;
        if (!last.more) break;
      }
      const arrival = last?.copyLastArrival ?? null;
      await step.run(`sae-${s.companyId}-${s.id}-arrival`, async () => {
        const arrivalMs = arrival === null ? null : Date.parse(arrival);
        if (!copyStopped(arrivalMs, Date.now())) return { stopped: false };
        log.error("The SAE copy stopped arriving", {
          companyId: s.companyId,
          sourceId: s.id,
          lastArrival: arrival
        });
        await notifyCopyStopped(db, s.companyId, s.id, arrival);
        return { stopped: true };
      });
    }

    for (const b of work.bridge) {
      for (let i = 0; i < MAX_CALLS; i++) {
        const r = await step.run(`bridge-${b.companyId}-${b.source}-${i}`, () =>
          pullBridge(db, b.companyId, b.source)
        );
        summary[`bridge:${b.source}`] =
          (summary[`bridge:${b.source}`] ?? 0) + r.read;
        if (r.read < BRIDGE_BATCH) break;
      }
    }

    return summary;
  }
);
