// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

/**
 * Copies changes from another system's bridge_outbox into this database by calling
 * bridge_apply, in batches, until nothing is left.
 *
 *   tsx scripts/bridge-pull.ts --source-url-env <ENV NAME> --target-url-env <ENV NAME> \
 *     --company <companyId> --source <name> [--batch 1000] [--apply]
 *
 * Default is a dry run: each batch runs in a target transaction that is rolled back,
 * and the cursor is kept in memory so the loop still advances. --apply commits each
 * batch in its own transaction. Safe to repeat: bridge_apply skips seqs at or below its cursor.
 *
 * A Supabase source URL with sslmode=require fails with SELF_SIGNED_CERT_IN_CHAIN in pg;
 * append uselibpqcompat=true to it (measured 2026-12-04 against tanmax.ai: 22,886 changes in 10 s).
 */

import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { loadDotEnv } from "./lib/local-script-config";

type Row = Record<string, unknown>;
type Db = {
  connect(): Promise<void>;
  end(): Promise<void>;
  query(
    text: string,
    values?: unknown[]
  ): Promise<{ rows: Row[]; rowCount: number | null }>;
};

export class Refusal extends Error {}

export type Change = {
  seq: number | string;
  table: string;
  op: string;
  pk?: unknown;
  row?: unknown;
};

export type Options = {
  sourceUrlEnv: string;
  targetUrlEnv: string;
  company: string;
  source: string;
  batch: number;
  apply: boolean;
};

const DEFAULT_BATCH = 1000;

// ─── Arguments ─────────────────────────────────────────────────────────────────

export function parseOptions(argv: string[]): Options {
  const { values } = parseArgs({
    args: argv,
    options: {
      "source-url-env": { type: "string" },
      "target-url-env": { type: "string" },
      company: { type: "string" },
      source: { type: "string" },
      batch: { type: "string", default: String(DEFAULT_BATCH) },
      apply: { type: "boolean", default: false }
    }
  });
  const need = (
    name: "source-url-env" | "target-url-env" | "company" | "source"
  ): string => {
    const v = values[name];
    if (!v) throw new Refusal(`--${name} is required`);
    return v;
  };
  const batchText = values.batch ?? String(DEFAULT_BATCH);
  const batch = Number(batchText);
  if (!/^\d+$/.test(batchText) || !Number.isSafeInteger(batch) || batch < 1) {
    throw new Refusal(`--batch must be a positive integer, got ${batchText}`);
  }
  return {
    sourceUrlEnv: need("source-url-env"),
    targetUrlEnv: need("target-url-env"),
    company: need("company"),
    source: need("source"),
    batch,
    apply: values.apply === true
  };
}

export function urlFromEnv(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name];
  if (!v) throw new Refusal(`Environment variable ${name} is not set`);
  return v;
}

// ─── Batch handling ────────────────────────────────────────────────────────────

/** The seq of the last change; refuses when any seq is not greater than the one before it (or the cursor). */
export function checkBatch(batch: Change[], cursor: number): number {
  let last = cursor;
  for (const c of batch) {
    const seq = Number(c.seq);
    if (!Number.isSafeInteger(seq) || seq <= last) {
      throw new Refusal(
        `Source returned seq ${String(c.seq)} which is not greater than ${last}`
      );
    }
    last = seq;
  }
  return last;
}

export type Summary = Record<string, Record<string, number>>;

/** Changes per table and op. */
export function summarize(batch: Change[], into: Summary = {}): Summary {
  for (const c of batch) {
    const t = (into[c.table] ??= {});
    t[c.op] = (t[c.op] ?? 0) + 1;
  }
  return into;
}

export function formatSummary(summary: Summary): string[] {
  return Object.keys(summary)
    .sort()
    .map((table) => {
      const ops = summary[table]!;
      const parts = Object.keys(ops)
        .sort()
        .map((op) => `${op}=${ops[op]}`);
      return `  ${table.padEnd(40)} ${parts.join(" ")}`;
    });
}

// ─── Main ──────────────────────────────────────────────────────────────────────

function loadClient(): new (config: { connectionString: string }) => Db {
  const requireFromDatabase = createRequire(
    new URL("../packages/database/package.json", import.meta.url)
  );
  return (
    requireFromDatabase("pg") as {
      Client: new (config: { connectionString: string }) => Db;
    }
  ).Client;
}

async function main() {
  loadDotEnv();
  const opts = parseOptions(process.argv.slice(2));
  const sourceUrl = urlFromEnv(process.env, opts.sourceUrlEnv);
  const targetUrl = urlFromEnv(process.env, opts.targetUrlEnv);

  const Client = loadClient();
  const source = new Client({ connectionString: sourceUrl });
  const target = new Client({ connectionString: targetUrl });
  await source.connect();
  await target.connect();
  try {
    await source.query("set default_transaction_read_only = on");
    await run(source, target, opts);
  } finally {
    await source.end();
    await target.end();
  }
}

async function run(source: Db, target: Db, opts: Options) {
  const stored = await target.query(
    `select "lastSeq" from "bridgeCursor" where "companyId" = $1 and "source" = $2`,
    [opts.company, opts.source]
  );
  let cursor = Number(stored.rows[0]?.lastSeq ?? 0);
  const startCursor = cursor;
  let landed = 0;
  const summary: Summary = {};

  for (;;) {
    const fetched = await source.query(
      `select seq, table_name as "table", op, pk, row from public.bridge_outbox where seq > $1 order by seq limit $2`,
      [cursor, opts.batch]
    );
    const batch = fetched.rows as Change[];
    if (batch.length === 0) break;
    const last = checkBatch(batch, cursor);

    await target.query("BEGIN");
    try {
      await target.query(`select bridge_apply($1, $2, $3::jsonb)`, [
        opts.company,
        opts.source,
        JSON.stringify(batch)
      ]);
      await target.query(opts.apply ? "COMMIT" : "ROLLBACK");
    } catch (e) {
      await target.query("ROLLBACK");
      throw e;
    }
    // In a dry run the rollback undid the cursor, so it only advances here.
    cursor = last;
    landed += batch.length;
    summarize(batch, summary);
  }

  console.log(
    `${opts.apply ? "Applied" : "Dry run, would land"} ${landed} changes`
  );
  console.log(`Cursor: ${startCursor} -> ${cursor}`);
  for (const line of formatSummary(summary)) console.log(line);
  if (!opts.apply)
    console.log("\nDry run: nothing was kept. Re-run with --apply to write.");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((e) => {
    if (e instanceof Refusal) {
      console.error(`REFUSED: ${e.message}`);
      process.exit(2);
    }
    console.error(e);
    process.exit(1);
  });
}
