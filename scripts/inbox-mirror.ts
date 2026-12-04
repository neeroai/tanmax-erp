// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

/**
 * Mirrors the Inbox v2 history (inbox_hilos, inbox_mensajes, inbox_solicitudes, ...)
 * into the Carbon inbox tables, keeping every ticket number. Run by hand at cutover.
 *
 *   tsx scripts/inbox-mirror.ts --source-url-env V2_DATABASE_URL --target-url-env TARGET_DATABASE_URL \
 *     --company <companyId> --user <fallback userId> [--user-map users.json] [--manifest files.ndjson] [--apply]
 *
 * Default is a dry run: everything executes inside one transaction that is rolled back,
 * so the counts are the real ones (inserted vs updated) and nothing is kept.
 * --apply writes, one transaction per batch of 500 rows.
 *
 * Idempotent: every target id is derived from the old id (scripts/lib/inbox-mirror-map.ts
 * targetId), writes are INSERT ... ON CONFLICT (id, companyId) DO UPDATE, and a row that
 * already matches is skipped. Ticket numbers are written explicitly; the BEFORE INSERT
 * trigger inboxConversation_number only assigns max+1 when ticketNumber is NULL.
 *
 * The four triggers that would re-run v2 history through the new rules (a message
 * re-opening a thread, a case moving the assignee, ...) are disabled inside each
 * batch's transaction and enabled again before it ends. Needs the table owner.
 */

import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { loadDotEnv } from "./lib/local-script-config";
import {
  type AdjuntoRow,
  type Distincts,
  type HiloRow,
  type MapContext,
  type MensajeRow,
  type NotaRow,
  type SolicitudRow,
  type UserMap,
  caseTypeIdFor,
  caseTypeName,
  findUnmapped,
  mapAttachment,
  mapCase,
  mapConversation,
  mapEvent,
  mapMessage,
  mapNote,
  mergeLink,
  resolveUser,
  targetId,
  ticketNumberFor
} from "./lib/inbox-mirror-map";

const BATCH = 500;
const TRIGGERS: [string, string][] = [
  ["inboxMessage", "inboxMessage_effects"],
  ["inboxConversation", "inboxConversation_before"],
  ["inboxConversation", "inboxConversation_effects"],
  ["inboxCase", "inboxCase_route"]
];

type Row = Record<string, unknown>;
type Db = {
  connect(): Promise<void>;
  end(): Promise<void>;
  query(text: string, values?: unknown[]): Promise<{ rows: Row[]; rowCount: number | null }>;
};

const requireFromDatabase = createRequire(
  new URL("../packages/database/package.json", import.meta.url)
);
const { Client } = requireFromDatabase("pg") as {
  Client: new (config: { connectionString: string }) => Db;
};

// ─── Arguments ─────────────────────────────────────────────────────────────────

class Refusal extends Error {}
class Skip {
  constructor(readonly reason: string) {}
}

const { values: args } = parseArgs({
  options: {
    "source-url-env": { type: "string" },
    "target-url-env": { type: "string" },
    "source-schema": { type: "string", default: "public" },
    company: { type: "string" },
    user: { type: "string" },
    "user-map": { type: "string" },
    manifest: { type: "string" },
    "dry-run": { type: "boolean", default: false },
    apply: { type: "boolean", default: false }
  }
});

function required(name: "source-url-env" | "target-url-env" | "company" | "user"): string {
  const v = args[name];
  if (!v) throw new Refusal(`--${name} is required`);
  return v;
}

function urlFromEnv(flag: "source-url-env" | "target-url-env"): string {
  const name = required(flag);
  const v = process.env[name];
  if (!v) throw new Refusal(`Environment variable ${name} (from --${flag}) is not set`);
  return v;
}

// ─── Counters ──────────────────────────────────────────────────────────────────

type Count = {
  read: number;
  inserted: number;
  updated: number;
  skipped: number;
  skipReasons: Record<string, number>;
};
const counts = new Map<string, Count>();
function count(label: string): Count {
  let c = counts.get(label);
  if (!c) {
    c = { read: 0, inserted: 0, updated: 0, skipped: 0, skipReasons: {} };
    counts.set(label, c);
  }
  return c;
}
function skip(label: string, reason: string, n = 1) {
  if (n === 0) return;
  const c = count(label);
  c.skipped += n;
  c.skipReasons[reason] = (c.skipReasons[reason] ?? 0) + n;
}

// ─── SQL builders ──────────────────────────────────────────────────────────────

type Col = { name: string; type: string; cast?: string };
const t = (name: string): Col => ({ name, type: "text" });
const ts = (name: string): Col => ({ name, type: "timestamptz" });
const en = (name: string, cast: string): Col => ({ name, type: "text", cast });
const tarr = (name: string): Col => ({ name, type: "text[]" });
const bool = (name: string): Col => ({ name, type: "boolean" });
const js = (name: string): Col => ({ name, type: "jsonb" });
const int = (name: string): Col => ({ name, type: "integer" });
const date = (name: string): Col => ({ name, type: "date" });

const q = (s: string) => `"${s}"`;

/** INSERT ... SELECT from one jsonb array, update only when something differs. */
function upsertSql(table: string, cols: Col[], conflict: string[]): string {
  const names = cols.map((c) => q(c.name)).join(", ");
  const defs = cols.map((c) => `${q(c.name)} ${c.type}`).join(", ");
  const exprs = cols
    .map((c) => (c.cast ? `r.${q(c.name)}::${q(c.cast)}` : `r.${q(c.name)}`))
    .join(", ");
  const updatable = cols.filter((c) => !conflict.includes(c.name));
  const sets = updatable.map((c) => `${q(c.name)} = EXCLUDED.${q(c.name)}`).join(", ");
  const left = updatable.map((c) => `x.${q(c.name)}`).join(", ");
  const right = updatable.map((c) => `EXCLUDED.${q(c.name)}`).join(", ");
  return `INSERT INTO ${q(table)} AS x (${names})
SELECT ${exprs} FROM jsonb_to_recordset($1::jsonb) AS r(${defs})
ON CONFLICT (${conflict.map(q).join(", ")}) DO UPDATE SET ${sets}
WHERE (${left}) IS DISTINCT FROM (${right})
RETURNING (xmax = 0) AS inserted`;
}

// ─── Source reads ──────────────────────────────────────────────────────────────

const HILOS_SQL = `
select h.id::text as id, h.numero::text as numero, h.asunto, h.canal, h.cuenta, h.estado,
  h.asignado_a::text as asignado_a, h.contacto_email, h.contacto_nombre, h.contacto_telefono,
  h.es_ruido, h.es_spam, h.atiende, h.cierre_propuesto_por::text as cierre_propuesto_por,
  h.cierre_propuesto_at::text as cierre_propuesto_at, h.cierre_propuesto_nota,
  h.esperando_desde::text as esperando_desde, h.ultimo_mensaje_at::text as ultimo_mensaje_at,
  h.ultimo_entrante_at::text as ultimo_entrante_at, h.created_at::text as created_at,
  h.seguimiento_el::text as seguimiento_el, h.seguimiento_por::text as seguimiento_por,
  h.seguimiento_fijado_at::text as seguimiento_fijado_at, h.origen,
  ev.actor::text as cerrado_por, ev.created_at::text as cerrado_at,
  (select s.contraparte from inbox_solicitudes s
    where s.hilo_id = h.id and s.contraparte is not null order by s.created_at desc limit 1) as contraparte,
  (select min(s.vence_at)::text from inbox_solicitudes s
    where s.hilo_id = h.id and s.estado_caso = 'equipo') as vence_at,
  h.id::text as _key
from inbox_hilos h
left join lateral (
  select e.actor, e.created_at from inbox_eventos e
  where e.hilo_id = h.id and e.tipo = 'estado' and e.despues = 'cerrado'
  order by e.created_at desc limit 1
) ev on true
where h.id::text > $1 order by h.id::text limit ${BATCH}`;

const SOLICITUDES_SQL = `
select s.id::text as id, s.hilo_id::text as hilo_id, s.workflow_id, s.estado, s.titulo, s.datos,
  s.faltantes, s.motivo_descarte, s.unida_a::text as unida_a, s.estado_caso, s.proxima_accion,
  s.estado_caso_at::text as estado_caso_at, s.origen,
  s.proceso_confirmado_por::text as proceso_confirmado_por, s.revisar_at::text as revisar_at,
  s.cierre_nota, s.cierre_por::text as cierre_por, s.cierre_at::text as cierre_at,
  s.created_at::text as created_at, s.updated_at::text as updated_at, s.id::text as _key
from inbox_solicitudes s where s.id::text > $1 order by s.id::text limit ${BATCH}`;

const MENSAJES_SQL = `
select m.id::text as id, m.hilo_id::text as hilo_id, m.direccion, m.resend_email_id, m.clave,
  m.message_id, m.in_reply_to, m.referencias, m.de, m.de_nombre, m.para, m.cc, m.cco, m.buzones,
  m.asunto, m.texto, m.html, m.es_ruido, m.enviado_por::text as enviado_por, m.estado_envio,
  m.error_envio, m.marca_envio::text as marca_envio, m.recibido_at::text as recibido_at,
  m.created_at::text as created_at, m.por_agente, m.solicitud_id::text as solicitud_id,
  m.id::text as _key
from inbox_mensajes m where m.id::text > $1 order by m.id::text limit ${BATCH}`;

const NOTAS_SQL = `
select n.id::text as id, n.hilo_id::text as hilo_id, n.autor::text as autor, n.texto,
  n.borrada_at::text as borrada_at, n.created_at::text as created_at, n.id::text as _key
from inbox_notas n where n.id::text > $1 order by n.id::text limit ${BATCH}`;

const MENSAJE_ADJUNTOS_SQL = `
select a.id::text as id, a.mensaje_id::text as parent_id, m.hilo_id::text as hilo_id, a.nombre,
  a.tipo, a.tamano::text as tamano, a.content_id, a.blob_path, a.transcripcion,
  a.created_at::text as created_at, a.id::text as _key
from inbox_adjuntos a join inbox_mensajes m on m.id = a.mensaje_id
where a.id::text > $1 order by a.id::text limit ${BATCH}`;

const NOTA_ADJUNTOS_SQL = `
select a.id::text as id, a.nota_id::text as parent_id, n.hilo_id::text as hilo_id, a.nombre,
  a.tipo, a.tamano::text as tamano, null::text as content_id, a.blob_path, null::text as transcripcion,
  a.created_at::text as created_at, a.id::text as _key
from inbox_nota_adjuntos a join inbox_notas n on n.id = a.nota_id
where n.borrada_at is null and a.id::text > $1 order by a.id::text limit ${BATCH}`;

const EVENTOS_SQL = `
select e.id::text as id, e.hilo_id::text as hilo_id, null::text as solicitud_id,
  e.actor::text as actor, e.tipo, e.antes, e.despues, e.created_at::text as at, e.id::text as _key
from inbox_eventos e where e.id::text > $1 order by e.id::text limit ${BATCH}`;

const CASO_EVENTOS_SQL = `
select e.id::text as id, s.hilo_id::text as hilo_id, e.solicitud_id::text as solicitud_id,
  e.actor::text as actor, e.tipo, e.antes, e.despues, e."at"::text as at, e.id::text as _key
from inbox_solicitud_eventos e join inbox_solicitudes s on s.id = e.solicitud_id
where e.id::text > $1 order by e.id::text limit ${BATCH}`;

const LECTURAS_SQL = `
select l.hilo_id::text as hilo_id, l.backoffice_id::text as backoffice_id,
  l.leido_at::text as leido_at, (l.hilo_id::text || '|' || l.backoffice_id::text) as _key
from inbox_lecturas l where (l.hilo_id::text || '|' || l.backoffice_id::text) > $1
order by (l.hilo_id::text || '|' || l.backoffice_id::text) limit ${BATCH}`;

async function readDistincts(source: Db): Promise<Distincts> {
  const one = async (sql: string) => (await source.query(sql)).rows.map((r) => (r.v as string | null));
  const pairs = async (sql: string) =>
    (await source.query(sql)).rows.map((r) => [r.tipo, r.despues] as [string, string | null]);
  return {
    hilosCanal: await one("select distinct canal as v from inbox_hilos"),
    hilosEstado: await one("select distinct estado as v from inbox_hilos"),
    hilosAtiende: await one("select distinct atiende as v from inbox_hilos"),
    mensajesDireccion: await one("select distinct direccion as v from inbox_mensajes"),
    mensajesEstadoEnvio: await one("select distinct estado_envio as v from inbox_mensajes"),
    casosEstado: await one("select distinct estado as v from inbox_solicitudes"),
    casosEstadoCaso: await one("select distinct estado_caso as v from inbox_solicitudes"),
    casosContraparte: await one("select distinct contraparte as v from inbox_solicitudes"),
    casosOrigen: await one("select distinct origen as v from inbox_solicitudes"),
    eventos: await pairs(
      "select distinct tipo, case when tipo in ('estado','spam','atiende') then despues end as despues from inbox_eventos"
    ),
    casoEventos: await pairs(
      "select distinct tipo, case when tipo in ('caso','contraparte') then despues end as despues from inbox_solicitud_eventos"
    )
  };
}

// ─── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  loadDotEnv();
  if (args["dry-run"] && args.apply) throw new Refusal("Pass --dry-run or --apply, not both");
  const apply = args.apply === true;
  const sourceUrl = urlFromEnv("source-url-env");
  const targetUrl = urlFromEnv("target-url-env");
  const companyId = required("company");
  const fallbackUser = required("user");
  const schema = args["source-schema"] ?? "public";
  if (!/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Refusal(`Bad --source-schema ${schema}`);
  const userMap: UserMap = args["user-map"]
    ? (JSON.parse(readFileSync(args["user-map"], "utf8")) as UserMap)
    : {};

  const source = new Client({ connectionString: sourceUrl });
  const target = new Client({ connectionString: targetUrl });
  await source.connect();
  await target.connect();
  try {
    await source.query("select set_config('search_path', $1, false)", [schema]);
    await source.query("set default_transaction_read_only = on");
    await run(source, target, { apply, companyId, fallbackUser, userMap });
  } finally {
    await source.end();
    await target.end();
  }
}

async function run(
  source: Db,
  target: Db,
  o: { apply: boolean; companyId: string; fallbackUser: string; userMap: UserMap }
) {
  const { apply, companyId, fallbackUser, userMap } = o;
  console.log(`Mode: ${apply ? "APPLY (commits per batch)" : "DRY RUN (one transaction, rolled back)"}`);

  // ── Preflight: nothing is written until every check passes ──
  const company = await target.query('select 1 from "company" where "id" = $1', [companyId]);
  if (company.rows.length === 0) throw new Refusal(`Company ${companyId} does not exist in the target`);

  const wanted = new Set<string>([fallbackUser, ...Object.values(userMap)]);
  const found = await target.query('select "id" from "user" where "id" = any($1::text[])', [[...wanted, "system"]]);
  const have = new Set(found.rows.map((r) => r.id as string));
  const missingUsers = [...wanted].filter((u) => !have.has(u));
  if (missingUsers.length > 0) {
    throw new Refusal(`Users not in the target "user" table: ${missingUsers.join(", ")}`);
  }
  const systemUser = have.has("system") ? "system" : fallbackUser;

  const unmapped = findUnmapped(await readDistincts(source));
  if (unmapped.length > 0) {
    const lines = unmapped.map((u) => `  ${u.table}.${u.column} = ${u.value}`).join("\n");
    throw new Refusal(`Unmapped source values (add them to the maps, then re-run):\n${lines}`);
  }

  const emails = new Map<string, string>();
  try {
    for (const r of (await source.query("select id::text as id, email from backoffice_users")).rows) {
      if (r.email) emails.set(r.id as string, r.email as string);
    }
  } catch {
    console.log("backoffice_users not readable: users resolve by id only");
  }

  const numeros = (await source.query("select id::text as id, numero::text as numero from inbox_hilos")).rows;
  const tickets = numeros.map((r) => ({ id: targetId("conversation", r.id as string), ticket: ticketNumberFor(r.numero as string) }));
  const collisions: string[] = [];
  for (let i = 0; i < tickets.length; i += BATCH) {
    const res = await target.query(
      `select r.ticket from jsonb_to_recordset($2::jsonb) as r(id text, ticket int)
       join "inboxConversation" c on c."companyId" = $1 and c."ticketNumber" = r.ticket and c."id" <> r.id`,
      [companyId, JSON.stringify(tickets.slice(i, i + BATCH))]
    );
    for (const r of res.rows) collisions.push(`ticket #${r.ticket} is already used by another conversation`);
  }
  const keys = (
    await source.query(
      "select id::text as id, clave, resend_email_id, marca_envio::text as marca_envio from inbox_mensajes"
    )
  ).rows.map((r) => ({
    id: targetId("message", r.id as string),
    dedupe: r.clave,
    ext: r.resend_email_id,
    tok: r.marca_envio
  }));
  for (let i = 0; i < keys.length; i += BATCH) {
    const res = await target.query(
      `select r.dedupe from jsonb_to_recordset($2::jsonb) as r(id text, dedupe text, ext text, tok text)
       join "inboxMessage" m on m."companyId" = $1 and m."id" <> r.id
        and (m."dedupeKey" = r.dedupe or (r.ext is not null and m."externalId" = r.ext)
          or (r.tok is not null and m."sendToken" = r.tok))`,
      [companyId, JSON.stringify(keys.slice(i, i + BATCH))]
    );
    for (const r of res.rows) collisions.push(`message ${r.dedupe} already exists under another id`);
  }
  if (collisions.length > 0) {
    throw new Refusal(`Target collisions:\n  ${collisions.slice(0, 50).join("\n  ")}`);
  }

  // ── Case types: one per workflow slug, reusing a type with the same name ──
  const slugs = (await source.query("select distinct workflow_id from inbox_solicitudes where workflow_id is not null")).rows.map((r) => r.workflow_id as string);
  const existing = new Map<string, string>(
    (await target.query('select "id", "name" from "inboxCaseType" where "companyId" = $1', [companyId])).rows.map(
      (r) => [(r.name as string).toLowerCase(), r.id as string]
    )
  );
  const caseTypeIds = new Map<string, string>(slugs.map((s) => [s, caseTypeIdFor(s, existing)]));

  // ── Mapping context ──
  const userMisses = new Map<string, number>();
  const ctx: MapContext = {
    companyId,
    fallbackUser,
    systemUser,
    userMap,
    emails,
    miss: (id) => userMisses.set(id, (userMisses.get(id) ?? 0) + 1)
  };

  // ── Writing ──
  const manifest: Row[] = [];
  const mergeLinks: { id: string; mergedIntoId: string }[] = [];

  async function inBatch<T>(fn: () => Promise<T>): Promise<T> {
    if (apply) await target.query("BEGIN");
    try {
      for (const [table, name] of TRIGGERS) await target.query(`ALTER TABLE ${q(table)} DISABLE TRIGGER ${q(name)}`);
      const result = await fn();
      for (const [table, name] of TRIGGERS) await target.query(`ALTER TABLE ${q(table)} ENABLE TRIGGER ${q(name)}`);
      if (apply) await target.query("COMMIT");
      return result;
    } catch (e) {
      if (apply) await target.query("ROLLBACK");
      throw e;
    }
  }

  async function write(label: string, table: string, cols: Col[], conflict: string[], rows: Row[]) {
    if (rows.length === 0) return;
    const res = await inBatch(() => target.query(upsertSql(table, cols, conflict), [JSON.stringify(rows)]));
    const c = count(label);
    const inserted = res.rows.filter((r) => r.inserted === true).length;
    c.inserted += inserted;
    c.updated += res.rows.length - inserted;
    const unchanged = rows.length - res.rows.length;
    if (unchanged > 0) skip(label, "already mirrored, unchanged", unchanged);
  }

  async function mirror<S extends Row>(
    label: string,
    sql: string,
    table: string,
    cols: Col[],
    conflict: string[],
    transform: (r: S) => Row | null | Skip
  ) {
    let cursor = "";
    for (;;) {
      const page = (await source.query(sql, [cursor])).rows as S[];
      if (page.length === 0) break;
      count(label).read += page.length;
      const out: Row[] = [];
      for (const r of page) {
        const m = transform(r);
        if (m === null) skip(label, "deleted in v2");
        else if (m instanceof Skip) skip(label, m.reason);
        else out.push(m);
      }
      await write(label, table, cols, conflict, out);
      cursor = page[page.length - 1]._key as string;
      if (page.length < BATCH) break;
    }
  }

  if (apply === false) await target.query("BEGIN");
  try {
    // Case types
    {
      const label = "inboxCaseType";
      count(label).read = slugs.length;
      const fresh = slugs.filter((s) => !existing.has(s.toLowerCase()));
      skip(label, "reused an existing type by name", slugs.length - fresh.length);
      await write(
        label,
        "inboxCaseType",
        [t("id"), t("companyId"), t("name"), bool("active"), t("createdBy")],
        ["id", "companyId"],
        fresh.map((s) => ({
          id: caseTypeIds.get(s),
          companyId,
          name: caseTypeName(s),
          active: true,
          createdBy: fallbackUser
        }))
      );
    }

    await mirror<HiloRow & Row>(
      "inboxConversation",
      HILOS_SQL,
      "inboxConversation",
      [
        t("id"), t("companyId"), en("channel", "inboxChannel"), t("account"), t("subject"),
        en("status", "inboxConversationStatus"), t("assignee"), t("contactName"), t("contactEmail"),
        t("contactPhone"), bool("isNoise"), bool("isSpam"), ts("waitingSince"), ts("lastMessageAt"),
        ts("lastInboundAt"), int("ticketNumber"), ts("responseDueAt"), date("followUpDate"),
        t("followUpSetBy"), ts("followUpSetAt"), ts("closeProposedAt"), t("closeProposedBy"),
        t("closeProposedNote"), ts("closedAt"), t("closedBy"), en("attendedBy", "inboxAttendedBy"),
        en("counterparty", "inboxCounterparty"), js("origin"), ts("overdueNoticeFor"),
        date("followUpNoticeFor"), t("createdBy"), ts("createdAt")
      ],
      ["id", "companyId"],
      (r) => mapConversation(r, ctx)
    );

    await mirror<SolicitudRow & Row>(
      "inboxCase",
      SOLICITUDES_SQL,
      "inboxCase",
      [
        t("id"), t("companyId"), t("conversationId"), t("caseTypeId"), en("status", "inboxCaseStatus"),
        t("title"), t("nextStep"), tarr("missing"), js("data"), t("typeConfirmedBy"), ts("reviewAt"),
        t("closeNote"), ts("closedAt"), t("closedBy"), t("discardReason"), t("origin"), t("createdBy"),
        ts("createdAt")
      ],
      ["id", "companyId"],
      (r) => {
        const link = mergeLink(r);
        if (link) mergeLinks.push(link);
        const { mergedIntoId: _ignored, ...row } = mapCase(r, ctx, caseTypeIds);
        return row;
      }
    );

    // Second pass: merge targets, once every case exists.
    for (let i = 0; i < mergeLinks.length; i += BATCH) {
      const slice = mergeLinks.slice(i, i + BATCH);
      const res = await inBatch(() =>
        target.query(
          `UPDATE "inboxCase" k SET "mergedIntoId" = r."mergedIntoId"
           FROM jsonb_to_recordset($2::jsonb) AS r(id text, "mergedIntoId" text)
           WHERE k."companyId" = $1 AND k."id" = r.id AND k."mergedIntoId" IS DISTINCT FROM r."mergedIntoId"`,
          [companyId, JSON.stringify(slice)]
        )
      );
      const c = count("inboxCase.mergedIntoId");
      c.read += slice.length;
      c.updated += res.rowCount ?? 0;
      c.skipped += slice.length - (res.rowCount ?? 0);
    }

    await mirror<MensajeRow & Row>(
      "inboxMessage",
      MENSAJES_SQL,
      "inboxMessage",
      [
        t("id"), t("companyId"), t("conversationId"), en("direction", "inboxMessageDirection"),
        t("externalId"), t("dedupeKey"), t("messageId"), t("inReplyTo"), tarr("referenceIds"),
        t("fromAddress"), t("fromName"), tarr("toAddresses"), tarr("ccAddresses"), tarr("bccAddresses"),
        tarr("mailboxes"), t("subject"), t("bodyText"), t("bodyHtml"), bool("isNoise"),
        en("deliveryStatus", "inboxDeliveryStatus"), t("deliveryError"), t("sendToken"), t("sentBy"),
        ts("receivedAt"), t("caseId"), bool("byAgent"), t("createdBy"), ts("createdAt")
      ],
      ["id", "companyId"],
      (r) => mapMessage(r, ctx)
    );

    await mirror<NotaRow & Row>(
      "inboxNote",
      NOTAS_SQL,
      "inboxNote",
      [t("id"), t("companyId"), t("conversationId"), t("body"), t("createdBy"), ts("createdAt")],
      ["id", "companyId"],
      (r) => mapNote(r, ctx)
    );

    const attachmentCols = [
      t("id"), t("companyId"), t("messageId"), t("noteId"), t("name"), t("contentType"), int("size"),
      t("contentId"), t("storagePath"), t("transcript"), t("createdBy"), ts("createdAt")
    ];
    for (const [label, sql, parent] of [
      ["inboxAttachment(message)", MENSAJE_ADJUNTOS_SQL, "message"],
      ["inboxAttachment(note)", NOTA_ADJUNTOS_SQL, "note"]
    ] as const) {
      await mirror<AdjuntoRow & Row>(label, sql, "inboxAttachment", attachmentCols, ["id", "companyId"], (r) => {
        const a = mapAttachment(r, ctx, parent);
        if (a.manifest) manifest.push(a.manifest);
        return a.row;
      });
    }

    const eventCols = [
      t("id"), t("companyId"), t("conversationId"), t("caseId"), en("type", "inboxEventType"),
      js("data"), t("createdBy"), ts("createdAt")
    ];
    for (const [label, sql, scope] of [
      ["inboxEvent(conversation)", EVENTOS_SQL, "conversation"],
      ["inboxEvent(case)", CASO_EVENTOS_SQL, "case"]
    ] as const) {
      await mirror<Row & { id: string; hilo_id: string; actor: string | null; tipo: string; antes: string | null; despues: string | null; at: string }>(
        label,
        sql,
        "inboxEvent",
        eventCols,
        ["id", "companyId"],
        (r) => {
          const m = mapEvent(r, ctx, scope);
          return m.row ?? new Skip(m.skip as string);
        }
      );
    }

    await mirror<Row>(
      "inboxRead",
      LECTURAS_SQL,
      "inboxRead",
      [t("conversationId"), t("userId"), t("companyId"), ts("readAt")],
      ["conversationId", "userId", "companyId"],
      (r) => {
        const mapped = resolveUser(userMap, r.backoffice_id as string, emails.get(r.backoffice_id as string));
        if (!mapped) {
          ctx.miss(r.backoffice_id as string);
          return new Skip("reader not in the user map");
        }
        return {
          conversationId: targetId("conversation", r.hilo_id as string),
          userId: mapped,
          companyId,
          readAt: r.leido_at
        };
      }
    );
  } catch (e) {
    if (apply === false) await target.query("ROLLBACK");
    throw e;
  }
  if (apply === false) await target.query("ROLLBACK");

  // ── Report ──
  console.log("\nTable".padEnd(30) + "read  inserted  updated  skipped");
  for (const [label, c] of counts) {
    console.log(
      `${label.padEnd(29)} ${String(c.read).padStart(4)} ${String(c.inserted).padStart(9)} ${String(c.updated).padStart(8)} ${String(c.skipped).padStart(8)}`
    );
    for (const [reason, n] of Object.entries(c.skipReasons)) console.log(`    skipped ${n}: ${reason}`);
  }
  console.log("Unmapped enum values: none (apply refuses otherwise)");
  console.log(
    `Users with no mapping: ${userMisses.size === 0 ? "none" : [...userMisses].map(([id, n]) => `${id} (x${n})`).join(", ")}`
  );
  if (args.manifest) {
    writeFileSync(args.manifest, manifest.map((m) => JSON.stringify(m)).join("\n") + (manifest.length ? "\n" : ""));
    console.log(`Attachment manifest: ${manifest.length} files -> ${args.manifest}`);
  } else if (manifest.length > 0) {
    console.log(`${manifest.length} attachments need their file copied (re-run with --manifest <file>)`);
  }
  if (!apply) console.log("\nDry run: nothing was kept. Re-run with --apply to write.");
}

main().catch((e) => {
  if (e instanceof Refusal) {
    console.error(`REFUSED: ${e.message}`);
    process.exit(2);
  }
  console.error(e);
  process.exit(1);
});
