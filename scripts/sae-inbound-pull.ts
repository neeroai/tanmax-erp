// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

/**
 * Copies the SAE copy (public.sae_espejo in another Postgres) into this database by calling
 * sae_inbound_apply, in batches, and optionally compares each account's balance with the
 * copy's v_sae_saldos by calling sae_receivable_reconcile.
 *
 *   tsx scripts/sae-inbound-pull.ts --source-url-env <ENV NAME> --target-url-env <ENV NAME> \
 *     --company <companyId> (--source <saeSourceId> | --ephemeral-source) \
 *     [--tables CONC01,CUEN_M01,...] [--since <ISO timestamp>] [--batch 1000] [--reconcile] [--apply]
 *
 * Default is a dry run: everything runs in ONE target transaction that is rolled back at the
 * end, so --reconcile sees the rows landed in the same run. --apply commits each batch; the
 * reconcile commits on its own. --ephemeral-source (dry run only) creates a throwaway saeSource
 * inside that transaction and uses its id; it disappears with the rollback.
 * Safe to repeat: sae_inbound_apply never takes an older version over a newer one.
 *
 * A Supabase source URL with sslmode=require fails with SELF_SIGNED_CERT_IN_CHAIN in pg;
 * append uselibpqcompat=true to it (see the header of bridge-pull.ts).
 */

import { randomBytes } from "node:crypto";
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

export type SourceRow = {
  tabla: string;
  llave: string;
  version_sae: string | null;
  datos: unknown;
  eliminado_at: string | null;
};

export type BatchElement = {
  table: string;
  key: string;
  version: string | null;
  data: unknown;
  deleted: boolean;
};

export type SaldoRow = {
  cve_clie: string;
  num_moned: number | string | null;
  sum: number | string | null;
};

export type Balance = { account: string; currency: string; balance: string };

export type Options = {
  sourceUrlEnv: string;
  targetUrlEnv: string;
  company: string;
  source: string | null;
  ephemeralSource: boolean;
  tables: string[];
  since: string | null;
  batch: number;
  reconcile: boolean;
  apply: boolean;
};

const DEFAULT_BATCH = 1000;
export const DEFAULT_TABLES = [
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
const CURRENCIES: Record<string, string> = { "1": "MXN", "2": "USD" };

// ─── Arguments ─────────────────────────────────────────────────────────────────

export function parseOptions(argv: string[]): Options {
  const { values } = parseArgs({
    args: argv,
    options: {
      "source-url-env": { type: "string" },
      "target-url-env": { type: "string" },
      company: { type: "string" },
      source: { type: "string" },
      "ephemeral-source": { type: "boolean", default: false },
      tables: { type: "string" },
      since: { type: "string" },
      batch: { type: "string", default: String(DEFAULT_BATCH) },
      reconcile: { type: "boolean", default: false },
      apply: { type: "boolean", default: false }
    }
  });
  const need = (name: "source-url-env" | "target-url-env" | "company"): string => {
    const v = values[name];
    if (!v) throw new Refusal(`--${name} is required`);
    return v;
  };
  const batchText = values.batch ?? String(DEFAULT_BATCH);
  const batch = Number(batchText);
  if (!/^\d+$/.test(batchText) || !Number.isSafeInteger(batch) || batch < 1) {
    throw new Refusal(`--batch must be a positive integer, got ${batchText}`);
  }
  const ephemeralSource = values["ephemeral-source"] === true;
  const source = values.source ?? null;
  const apply = values.apply === true;
  if (ephemeralSource === (source !== null)) {
    throw new Refusal("Give exactly one of --source and --ephemeral-source");
  }
  if (ephemeralSource && apply) {
    throw new Refusal("--ephemeral-source is for a dry run; it cannot be used with --apply");
  }
  let tables = DEFAULT_TABLES;
  if (values.tables !== undefined) {
    tables = values.tables
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    if (tables.length === 0) throw new Refusal("--tables names no table");
  }
  let since: string | null = null;
  if (values.since !== undefined) {
    if (Number.isNaN(Date.parse(values.since))) {
      throw new Refusal(`--since is not a timestamp: ${values.since}`);
    }
    since = values.since;
  }
  return {
    sourceUrlEnv: need("source-url-env"),
    targetUrlEnv: need("target-url-env"),
    company: need("company"),
    source,
    ephemeralSource,
    tables,
    since,
    batch,
    reconcile: values.reconcile === true,
    apply
  };
}

export function urlFromEnv(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name];
  if (!v) throw new Refusal(`Environment variable ${name} is not set`);
  return v;
}

// ─── Mapping ───────────────────────────────────────────────────────────────────

/** One sae_espejo row as an element of sae_inbound_apply's batch. */
/** A row SAE keeps with a blank key cannot be pointed at. */
export function hasKey(row: Pick<SourceRow, "llave">): boolean {
  return (row.llave ?? "").trim() !== "";
}

export function toBatchElement(row: SourceRow): BatchElement {
  return {
    table: row.tabla,
    key: row.llave,
    version: row.version_sae ?? null,
    data: row.datos,
    deleted: row.eliminado_at !== null && row.eliminado_at !== undefined
  };
}

/** v_sae_saldos grouped per account and currency as sae_receivable_reconcile's balances; other currencies are counted. */
export function toBalances(rows: SaldoRow[]): {
  balances: Balance[];
  skipped: Record<string, number>;
} {
  const balances: Balance[] = [];
  const skipped: Record<string, number> = {};
  for (const r of rows) {
    const currency = CURRENCIES[String(r.num_moned)];
    if (!currency) {
      const k = String(r.num_moned);
      skipped[k] = (skipped[k] ?? 0) + 1;
      continue;
    }
    balances.push({
      account: r.cve_clie,
      currency,
      balance: String(r.sum ?? 0)
    });
  }
  return { balances, skipped };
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
  const read: Record<string, number> = {};
  let landed = 0;
  let withoutKey = 0;
  let sourceId = opts.source ?? "";

  // A dry run is one transaction, rolled back at the end; --apply commits per batch.
  if (!opts.apply) await target.query("BEGIN");
  try {
    if (opts.ephemeralSource) {
      const made = await target.query(
        `insert into "saeSource" ("companyId", "name", "serverFingerprint", "databaseName", "active")
         values ($1, 'ephemeral', $2, 'copy', false) returning "id"`,
        [opts.company, `ephemeral-${randomBytes(8).toString("hex")}`]
      );
      sourceId = String(made.rows[0]!.id);
    }

    // Keyset paging; timestamps travel as text so microseconds survive.
    let cursor: [string, string, string] | null = null;
    for (;;) {
      const params: unknown[] = [opts.tables];
      const where = [`tabla = any($1)`];
      if (opts.since) {
        params.push(opts.since);
        where.push(`actualizado_at >= $${params.length}::timestamptz`);
      }
      if (cursor) {
        params.push(cursor[0], cursor[1], cursor[2]);
        where.push(
          `(actualizado_at, tabla, llave) > ($${params.length - 2}::timestamptz, $${params.length - 1}, $${params.length})`
        );
      }
      params.push(opts.batch);
      const fetched = await source.query(
        `select tabla, llave, version_sae::text as version_sae, datos, eliminado_at::text as eliminado_at,
                actualizado_at::text as actualizado_at
           from public.sae_espejo
          where ${where.join(" and ")}
          order by actualizado_at, tabla, llave
          limit $${params.length}`,
        params
      );
      const rows = fetched.rows as (SourceRow & { actualizado_at: string })[];
      if (rows.length === 0) break;
      const last = rows[rows.length - 1]!;
      cursor = [last.actualizado_at, last.tabla, last.llave];
      for (const r of rows) read[r.tabla] = (read[r.tabla] ?? 0) + 1;
      // SAE keeps a few rows with a blank key (one CLIE01 row in the copy on
      // 2026-12-04): nothing can point at them, so they are counted, not landed.
      const keyed = rows.filter(hasKey);
      withoutKey += rows.length - keyed.length;

      if (opts.apply) await target.query("BEGIN");
      try {
        const res = await target.query(
          `select sae_inbound_apply($1, $2, $3::jsonb) as n`,
          [opts.company, sourceId, JSON.stringify(keyed.map(toBatchElement))]
        );
        landed += Number(res.rows[0]!.n);
        if (opts.apply) await target.query("COMMIT");
      } catch (e) {
        if (opts.apply) await target.query("ROLLBACK");
        throw e;
      }
    }

    console.log(`${opts.apply ? "Applied" : "Dry run, would land"}:`);
    for (const t of Object.keys(read).sort())
      console.log(`  read ${t.padEnd(14)} ${read[t]}`);
    console.log(`Rows read: ${Object.values(read).reduce((a, b) => a + b, 0)}`);
    console.log(`Rows landed: ${landed}`);
    if (withoutKey > 0) console.log(`Rows without a key, not landed: ${withoutKey}`);

    if (opts.reconcile) await reconcile(source, target, opts, sourceId);
    if (!opts.apply) await target.query("ROLLBACK");
  } catch (e) {
    if (!opts.apply) await target.query("ROLLBACK").catch(() => {});
    throw e;
  }
  if (!opts.apply)
    console.log("\nDry run: nothing was kept. Re-run with --apply to write.");
}

async function reconcile(source: Db, target: Db, opts: Options, sourceId: string) {
  const saldos = await source.query(
    `select cve_clie, num_moned, sum(saldo) as sum from public.v_sae_saldos group by 1, 2`
  );
  const { balances, skipped } = toBalances(saldos.rows as SaldoRow[]);
  const cut = `copy-${new Date().toISOString()}`;

  if (opts.apply) await target.query("BEGIN");
  let differ: number;
  try {
    const res = await target.query(
      `select sae_receivable_reconcile($1, $2, $3, $4::jsonb) as n`,
      [opts.company, sourceId, cut, JSON.stringify(balances)]
    );
    differ = Number(res.rows[0]!.n);
    if (opts.apply) await target.query("COMMIT");
  } catch (e) {
    if (opts.apply) await target.query("ROLLBACK");
    throw e;
  }

  const sourceTotals: Record<string, number> = {};
  for (const b of balances)
    sourceTotals[b.currency] = (sourceTotals[b.currency] ?? 0) + Number(b.balance);
  const held = await target.query(
    `select "currencyCode" as currency, sum(sign * amount)::text as total from "saeReceivable"
      where "companyId" = $1 and "sourceId" = $2 group by 1`,
    [opts.company, sourceId]
  );
  const targetTotals: Record<string, string> = {};
  for (const r of held.rows) targetTotals[String(r.currency)] = String(r.total);

  console.log(`\nReconcile (${cut}):`);
  console.log(`Accounts compared: ${balances.length}`);
  console.log(`Accounts that differ: ${differ}`);
  for (const c of [
    ...new Set([...Object.keys(sourceTotals), ...Object.keys(targetTotals)])
  ].sort()) {
    console.log(
      `  ${c}: source ${sourceTotals[c] ?? 0} target ${targetTotals[c] ?? 0}`
    );
  }
  const skippedKeys = Object.keys(skipped);
  if (skippedKeys.length > 0) {
    console.log(
      `Skipped currencies: ${skippedKeys.map((k) => `${k} (${skipped[k]} accounts)`).join(", ")}`
    );
  }
  const diffs = await target.query(
    `select "recordId" as account, "differences"->>'currency' as currency,
            "differences"->'balance'->>'expected' as expected, "differences"->'balance'->>'actual' as actual
       from "saeReconciliation"
      where "companyId" = $1 and "sourceId" = $2 and "recordType" = 'saeAccount' and "status" = 'Open'
      order by 1, 2 limit 10`,
    [opts.company, sourceId]
  );
  for (const d of diffs.rows) {
    console.log(
      `  differs: account ${JSON.stringify(d.account)} ${d.currency} expected ${d.expected} actual ${d.actual}`
    );
  }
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
