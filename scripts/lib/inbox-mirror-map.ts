// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Pure mapping from the old Inbox v2 rows (inbox_hilos, inbox_mensajes,
// inbox_solicitudes, ...) to the Carbon inbox rows. No I/O: scripts/inbox-mirror.ts
// reads, calls these, and writes.

export const INT_MAX = 2147483647;

// ─── Ids ───────────────────────────────────────────────────────────────────────

export type IdKind =
  | "conversation"
  | "case"
  | "caseType"
  | "message"
  | "note"
  | "messageAttachment"
  | "noteAttachment"
  | "conversationEvent"
  | "caseEvent";

const ID_PREFIX: Record<IdKind, string> = {
  conversation: "v2ic",
  case: "v2ik",
  caseType: "v2ict",
  message: "v2im",
  note: "v2in",
  messageAttachment: "v2ia",
  noteAttachment: "v2ian",
  conversationEvent: "v2ie",
  caseEvent: "v2ies"
};

/** The id a v2 row gets in Carbon: stable, so a re-run hits the same row. */
export function targetId(kind: IdKind, oldId: string): string {
  return `${ID_PREFIX[kind]}_${oldId.toLowerCase()}`;
}

// ─── Enum maps (the only place a value is translated) ──────────────────────────

export const CHANNEL_MAP: Record<string, string> = {
  correo: "Email",
  whatsapp: "WhatsApp",
  interno: "Internal"
};
export const CONVERSATION_STATUS_MAP: Record<string, string> = {
  abierto: "Open",
  cerrado: "Closed"
};
export const ATTENDED_BY_MAP: Record<string, string> = {
  ia: "Agent",
  humano: "Person"
};
export const DIRECTION_MAP: Record<string, string> = {
  entrante: "Inbound",
  saliente_equipo: "Outbound",
  saliente_bandeja: "Outbound"
};
// 'enviando' is Failed on purpose: a Sending row would be sent again by the new scheduler.
export const DELIVERY_STATUS_MAP: Record<string, string> = {
  enviando: "Failed",
  enviado: "Sent",
  fallido: "Failed"
};
export const CASE_STATUS_MAP: Record<string, string> = {
  equipo: "Team",
  esperando_cliente: "Waiting",
  listo: "Ready",
  cerrado: "Closed",
  descartado: "Discarded"
};
// The legacy `estado` of a case, used only when estado_caso is null.
export const CASE_LEGACY_STATE_MAP: Record<string, string> = {
  nueva: "Team",
  tomada: "Team",
  esperando_datos: "Waiting",
  descartada: "Discarded",
  unida: "Discarded"
};
export const COUNTERPARTY_MAP: Record<string, string> = {
  cliente: "Customer",
  proveedor: "Supplier",
  interno: "Internal",
  sistema: "System"
};
export const CASE_ORIGIN_VALUES = ["manual", "toma", "devolucion"];

export type EventMapping =
  | { kind: "event"; type: string; data: Record<string, unknown> }
  | { kind: "skip"; reason: string };

/** Values of a thread event `tipo` and, for the ones that read it, of `despues`. */
export const CONVERSATION_EVENT_TYPES = [
  "asignado",
  "estado",
  "cierre_propuesto",
  "cierre_devuelto",
  "spam",
  "atiende"
];
export const CASE_EVENT_TYPES = [
  "creada",
  "estado",
  "asignada",
  "pedido",
  "empresa",
  "caso",
  "cotizacion",
  "contraparte"
];

// ─── Unmapped values ───────────────────────────────────────────────────────────

export type Unmapped = { table: string; column: string; value: string };

export type Distincts = {
  hilosCanal: (string | null)[];
  hilosEstado: (string | null)[];
  hilosAtiende: (string | null)[];
  mensajesDireccion: (string | null)[];
  mensajesEstadoEnvio: (string | null)[];
  casosEstado: (string | null)[];
  casosEstadoCaso: (string | null)[];
  casosContraparte: (string | null)[];
  casosOrigen: (string | null)[];
  /** [tipo, despues] pairs. */
  eventos: [string, string | null][];
  casoEventos: [string, string | null][];
};

function check(
  out: Unmapped[],
  table: string,
  column: string,
  values: (string | null)[],
  allowed: string[],
  allowNull = true
) {
  for (const v of values) {
    if (v === null) {
      if (!allowNull) out.push({ table, column, value: "NULL" });
      continue;
    }
    if (!allowed.includes(v)) out.push({ table, column, value: v });
  }
}

/** Every distinct source value the maps do not know. Apply refuses when this is not empty. */
export function findUnmapped(d: Distincts): Unmapped[] {
  const out: Unmapped[] = [];
  check(out, "inbox_hilos", "canal", d.hilosCanal, Object.keys(CHANNEL_MAP), false);
  check(out, "inbox_hilos", "estado", d.hilosEstado, Object.keys(CONVERSATION_STATUS_MAP), false);
  check(out, "inbox_hilos", "atiende", d.hilosAtiende, Object.keys(ATTENDED_BY_MAP));
  check(out, "inbox_mensajes", "direccion", d.mensajesDireccion, Object.keys(DIRECTION_MAP), false);
  check(out, "inbox_mensajes", "estado_envio", d.mensajesEstadoEnvio, Object.keys(DELIVERY_STATUS_MAP));
  check(
    out,
    "inbox_solicitudes",
    "estado",
    d.casosEstado,
    Object.keys(CASE_LEGACY_STATE_MAP),
    false
  );
  check(out, "inbox_solicitudes", "estado_caso", d.casosEstadoCaso, Object.keys(CASE_STATUS_MAP));
  check(out, "inbox_solicitudes", "contraparte", d.casosContraparte, Object.keys(COUNTERPARTY_MAP));
  check(out, "inbox_solicitudes", "origen", d.casosOrigen, CASE_ORIGIN_VALUES);
  for (const [tipo, despues] of d.eventos) {
    if (!CONVERSATION_EVENT_TYPES.includes(tipo)) {
      out.push({ table: "inbox_eventos", column: "tipo", value: tipo });
    } else if (tipo === "estado" && !["abierto", "cerrado", "pospuesto"].includes(despues ?? "")) {
      out.push({ table: "inbox_eventos", column: "despues(estado)", value: String(despues) });
    } else if (tipo === "spam" && !["true", "false"].includes(despues ?? "")) {
      out.push({ table: "inbox_eventos", column: "despues(spam)", value: String(despues) });
    } else if (tipo === "atiende" && !["ia", "humano"].includes(despues ?? "")) {
      out.push({ table: "inbox_eventos", column: "despues(atiende)", value: String(despues) });
    }
  }
  for (const [tipo, despues] of d.casoEventos) {
    if (!CASE_EVENT_TYPES.includes(tipo)) {
      out.push({ table: "inbox_solicitud_eventos", column: "tipo", value: tipo });
    } else if (tipo === "caso" && !Object.keys(CASE_STATUS_MAP).includes(despues ?? "")) {
      out.push({ table: "inbox_solicitud_eventos", column: "despues(caso)", value: String(despues) });
    } else if (tipo === "contraparte" && !Object.keys(COUNTERPARTY_MAP).includes(despues ?? "")) {
      out.push({
        table: "inbox_solicitud_eventos",
        column: "despues(contraparte)",
        value: String(despues)
      });
    }
  }
  const seen = new Set<string>();
  return out.filter((u) => {
    const k = `${u.table}|${u.column}|${u.value}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// ─── Ticket numbers ────────────────────────────────────────────────────────────

/** The old number is the new one. A value Carbon cannot hold is an error, never a renumbering. */
export function ticketNumberFor(numero: number | string): number {
  const n = typeof numero === "string" ? Number(numero) : numero;
  if (!Number.isInteger(n) || n < 1 || n > INT_MAX) {
    throw new Error(`Ticket number ${numero} does not fit inboxConversation.ticketNumber`);
  }
  return n;
}

// ─── Users ─────────────────────────────────────────────────────────────────────

export type UserMap = Record<string, string>;

/**
 * The new user id for an old backoffice user: by id, then by lower-cased email.
 * null when the map does not know them (the caller decides: null column or fallback).
 */
export function resolveUser(
  map: UserMap,
  oldId: string | null | undefined,
  oldEmail?: string | null
): string | null {
  if (!oldId) return null;
  const byId = map[oldId] ?? map[oldId.toLowerCase()];
  if (byId) return byId;
  if (oldEmail) {
    const byEmail = map[oldEmail.toLowerCase()] ?? map[oldEmail];
    if (byEmail) return byEmail;
  }
  return null;
}

export type MapContext = {
  companyId: string;
  /** createdBy when the old row has no mappable author. */
  fallbackUser: string;
  /** createdBy of an event with no actor (the clock, the channels). */
  systemUser: string;
  userMap: UserMap;
  /** old user id -> email, read from the source. */
  emails: Map<string, string>;
  /** Called for every old user id with no mapping. */
  miss: (oldId: string) => void;
};

export function user(ctx: MapContext, oldId: string | null | undefined): string | null {
  if (!oldId) return null;
  const hit = resolveUser(ctx.userMap, oldId, ctx.emails.get(oldId));
  if (!hit) ctx.miss(oldId);
  return hit;
}

export function author(ctx: MapContext, oldId: string | null | undefined): string {
  return user(ctx, oldId) ?? ctx.fallbackUser;
}

// ─── Helpers ───────────────────────────────────────────────────────────────────

const lookup = (map: Record<string, string>, table: string, column: string, v: string) => {
  const hit = map[v];
  if (hit === undefined) throw new Error(`Unmapped ${table}.${column} = ${v}`);
  return hit;
};

/** A close proposal needs a note of 3 or more characters (inboxConversation_closeProposal_note). */
export function closeProposalNote(note: string | null | undefined): string {
  const t = (note ?? "").trim();
  return t.length >= 3 ? t : "Sin nota (v2)";
}

/** Extension-safe file name for a storage path. */
export function safeFileName(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  return (cleaned || "file").slice(0, 120);
}

/** Where the copied file must land in the "private" bucket (same scheme the new app writes). */
export function attachmentPath(
  companyId: string,
  conversationId: string,
  parentId: string,
  attachmentId: string,
  name: string
): string {
  return `${companyId}/inbox/${conversationId}/${parentId}/${attachmentId}_${safeFileName(name)}`;
}

export function caseTypeName(slug: string): string {
  return slug;
}

/** The case type of a workflow slug: an existing type with that name, else the deterministic one. */
export function caseTypeIdFor(slug: string, existingByName: Map<string, string>): string {
  return existingByName.get(slug.toLowerCase()) ?? targetId("caseType", slug.replace(/[^a-z0-9-]/gi, "-"));
}

/** Old `datos` [{campo, etiqueta, valor, fuente}] -> the CaseDatum list the new code reads. */
export function caseData(datos: unknown): { field: string; label: string; value: string; source: string }[] {
  if (!Array.isArray(datos)) return [];
  const out: { field: string; label: string; value: string; source: string }[] = [];
  for (const d of datos) {
    if (!d || typeof d !== "object") continue;
    const o = d as Record<string, unknown>;
    if (typeof o.campo !== "string") continue;
    const v = o.valor;
    if (v === null || v === undefined) continue;
    out.push({
      field: o.campo,
      label: typeof o.etiqueta === "string" ? o.etiqueta : o.campo,
      value: typeof v === "string" ? v : JSON.stringify(v),
      source: typeof o.fuente === "string" ? o.fuente : ""
    });
  }
  return out;
}

// ─── Rows ──────────────────────────────────────────────────────────────────────

export type HiloRow = {
  id: string;
  numero: number | string;
  asunto: string | null;
  canal: string;
  cuenta: string | null;
  estado: string;
  asignado_a: string | null;
  contacto_email: string | null;
  contacto_nombre: string | null;
  contacto_telefono: string | null;
  es_ruido: boolean;
  es_spam: boolean;
  atiende: string | null;
  cierre_propuesto_por: string | null;
  cierre_propuesto_at: string | null;
  cierre_propuesto_nota: string | null;
  esperando_desde: string | null;
  ultimo_mensaje_at: string;
  ultimo_entrante_at: string | null;
  created_at: string;
  seguimiento_el: string | null;
  seguimiento_por: string | null;
  seguimiento_fijado_at: string | null;
  origen: unknown;
  cerrado_por: string | null;
  cerrado_at: string | null;
  contraparte: string | null;
  vence_at: string | null;
};

export function mapConversation(r: HiloRow, ctx: MapContext) {
  const status = lookup(CONVERSATION_STATUS_MAP, "inbox_hilos", "estado", r.estado);
  const channel = lookup(CHANNEL_MAP, "inbox_hilos", "canal", r.canal);
  // Only WhatsApp is attended by the agent in the new app; the old default 'ia' on mail means nothing.
  const attendedBy =
    channel === "WhatsApp" && r.atiende
      ? lookup(ATTENDED_BY_MAP, "inbox_hilos", "atiende", r.atiende)
      : "Person";
  const proposed = r.cierre_propuesto_at && status === "Open";
  const open = status === "Open";
  const responseDueAt = open && r.esperando_desde ? r.vence_at : null;
  const followUpDate = r.seguimiento_el;
  return {
    id: targetId("conversation", r.id),
    companyId: ctx.companyId,
    channel,
    account: r.cuenta,
    subject: r.asunto,
    status,
    assignee: user(ctx, r.asignado_a),
    contactName: r.contacto_nombre,
    contactEmail: r.contacto_email,
    contactPhone: r.contacto_telefono,
    isNoise: r.es_ruido,
    isSpam: r.es_spam,
    waitingSince: open ? r.esperando_desde : null,
    lastMessageAt: r.ultimo_mensaje_at,
    lastInboundAt: r.ultimo_entrante_at,
    ticketNumber: ticketNumberFor(r.numero),
    responseDueAt,
    followUpDate,
    followUpSetBy: user(ctx, r.seguimiento_por),
    followUpSetAt: r.seguimiento_fijado_at,
    closeProposedAt: proposed ? r.cierre_propuesto_at : null,
    closeProposedBy: proposed ? user(ctx, r.cierre_propuesto_por) : null,
    closeProposedNote: proposed ? closeProposalNote(r.cierre_propuesto_nota) : null,
    closedAt: status === "Closed" ? (r.cerrado_at ?? r.ultimo_mensaje_at) : null,
    closedBy: status === "Closed" ? user(ctx, r.cerrado_por) : null,
    attendedBy,
    counterparty: r.contraparte
      ? lookup(COUNTERPARTY_MAP, "inbox_solicitudes", "contraparte", r.contraparte)
      : null,
    origin: r.origen ?? null,
    // The old app already sent these notices; the new sweep must not send them again.
    overdueNoticeFor: responseDueAt,
    followUpNoticeFor: followUpDate,
    createdBy: ctx.fallbackUser,
    createdAt: r.created_at
  };
}

export type SolicitudRow = {
  id: string;
  hilo_id: string;
  workflow_id: string | null;
  estado: string;
  titulo: string;
  datos: unknown;
  faltantes: string[] | null;
  motivo_descarte: string | null;
  unida_a: string | null;
  estado_caso: string | null;
  proxima_accion: string | null;
  estado_caso_at: string | null;
  origen: string | null;
  proceso_confirmado_por: string | null;
  revisar_at: string | null;
  cierre_nota: string | null;
  cierre_por: string | null;
  cierre_at: string | null;
  created_at: string;
  updated_at: string | null;
};

/** The case status: estado_caso, else the legacy estado; a discarded/merged legacy estado always wins. */
export function caseStatusFor(estado: string, estadoCaso: string | null): string {
  if (estado === "descartada" || estado === "unida") return "Discarded";
  if (estadoCaso) return lookup(CASE_STATUS_MAP, "inbox_solicitudes", "estado_caso", estadoCaso);
  return lookup(CASE_LEGACY_STATE_MAP, "inbox_solicitudes", "estado", estado);
}

export function mapCase(
  r: SolicitudRow,
  ctx: MapContext,
  caseTypeIds: Map<string, string>
) {
  const status = caseStatusFor(r.estado, r.estado_caso);
  const merged = r.estado === "unida" && r.unida_a;
  return {
    id: targetId("case", r.id),
    companyId: ctx.companyId,
    conversationId: targetId("conversation", r.hilo_id),
    caseTypeId: r.workflow_id ? (caseTypeIds.get(r.workflow_id) ?? null) : null,
    status,
    title: r.titulo,
    nextStep: r.proxima_accion,
    missing: r.faltantes ?? [],
    data: caseData(r.datos),
    typeConfirmedBy: user(ctx, r.proceso_confirmado_por),
    reviewAt: status === "Waiting" ? r.revisar_at : null,
    closeNote:
      status === "Ready"
        ? closeProposalNote(r.cierre_nota)
        : status === "Closed"
          ? r.cierre_nota
          : null,
    closedAt: status === "Closed" ? (r.cierre_at ?? r.estado_caso_at ?? r.updated_at) : null,
    closedBy: status === "Closed" ? user(ctx, r.cierre_por) : null,
    discardReason:
      status === "Discarded"
        ? ((r.motivo_descarte && r.motivo_descarte.trim()) ||
          (merged ? "Merged in v2" : "Discarded in v2 (no reason recorded)"))
        : null,
    // Set by the second pass, once every case exists.
    mergedIntoId: null as string | null,
    origin: r.origen,
    createdBy: ctx.fallbackUser,
    createdAt: r.created_at
  };
}

/** Second pass: the merge target of a merged case. */
export function mergeLink(r: SolicitudRow): { id: string; mergedIntoId: string } | null {
  if (r.estado !== "unida" || !r.unida_a) return null;
  return { id: targetId("case", r.id), mergedIntoId: targetId("case", r.unida_a) };
}

export type MensajeRow = {
  id: string;
  hilo_id: string;
  direccion: string;
  resend_email_id: string | null;
  clave: string;
  message_id: string | null;
  in_reply_to: string | null;
  referencias: string[] | null;
  de: string | null;
  de_nombre: string | null;
  para: string[] | null;
  cc: string[] | null;
  cco: string[] | null;
  buzones: string[] | null;
  asunto: string | null;
  texto: string | null;
  html: string | null;
  es_ruido: boolean;
  enviado_por: string | null;
  estado_envio: string | null;
  error_envio: string | null;
  marca_envio: string | null;
  recibido_at: string;
  created_at: string;
  por_agente: boolean | null;
  solicitud_id: string | null;
};

export function mapMessage(r: MensajeRow, ctx: MapContext) {
  const direction = lookup(DIRECTION_MAP, "inbox_mensajes", "direccion", r.direccion);
  const delivery = r.estado_envio
    ? lookup(DELIVERY_STATUS_MAP, "inbox_mensajes", "estado_envio", r.estado_envio)
    : null;
  const sentBy = user(ctx, r.enviado_por);
  return {
    id: targetId("message", r.id),
    companyId: ctx.companyId,
    conversationId: targetId("conversation", r.hilo_id),
    direction,
    externalId: r.resend_email_id,
    dedupeKey: r.clave,
    messageId: r.message_id,
    inReplyTo: r.in_reply_to,
    referenceIds: r.referencias ?? [],
    fromAddress: r.de,
    fromName: r.de_nombre,
    toAddresses: r.para ?? [],
    ccAddresses: r.cc ?? [],
    bccAddresses: r.cco ?? [],
    mailboxes: r.buzones ?? [],
    subject: r.asunto,
    bodyText: r.texto,
    bodyHtml: r.html,
    isNoise: r.es_ruido,
    deliveryStatus: delivery,
    deliveryError:
      r.estado_envio === "enviando"
        ? (r.error_envio ?? "Left sending in v2 at the cutover")
        : r.error_envio,
    sendToken: r.marca_envio,
    sentBy,
    receivedAt: r.recibido_at,
    caseId: r.solicitud_id ? targetId("case", r.solicitud_id) : null,
    byAgent: r.por_agente ?? false,
    createdBy: sentBy ?? ctx.fallbackUser,
    createdAt: r.created_at
  };
}

export type NotaRow = {
  id: string;
  hilo_id: string;
  autor: string;
  texto: string;
  borrada_at: string | null;
  created_at: string;
};

/** A deleted note is not mirrored (Carbon has no soft delete): null. */
export function mapNote(r: NotaRow, ctx: MapContext) {
  if (r.borrada_at) return null;
  return {
    id: targetId("note", r.id),
    companyId: ctx.companyId,
    conversationId: targetId("conversation", r.hilo_id),
    body: r.texto,
    createdBy: author(ctx, r.autor),
    createdAt: r.created_at
  };
}

export type AdjuntoRow = {
  id: string;
  parent_id: string; // mensaje_id or nota_id
  hilo_id: string;
  nombre: string;
  tipo: string | null;
  tamano: number | string | null;
  content_id: string | null;
  blob_path: string | null;
  transcripcion: string | null;
  created_at: string;
};

export function mapAttachment(r: AdjuntoRow, ctx: MapContext, parent: "message" | "note") {
  const kind: IdKind = parent === "message" ? "messageAttachment" : "noteAttachment";
  const id = targetId(kind, r.id);
  const parentId = targetId(parent === "message" ? "message" : "note", r.parent_id);
  const size = r.tamano === null ? null : Number(r.tamano);
  const path = r.blob_path
    ? attachmentPath(ctx.companyId, targetId("conversation", r.hilo_id), parentId, id, r.nombre)
    : null;
  return {
    row: {
      id,
      companyId: ctx.companyId,
      messageId: parent === "message" ? parentId : null,
      noteId: parent === "note" ? parentId : null,
      name: r.nombre,
      contentType: r.tipo,
      size: size !== null && Number.isInteger(size) && size <= INT_MAX ? size : null,
      contentId: r.content_id,
      storagePath: path,
      transcript: r.transcripcion,
      createdBy: ctx.fallbackUser,
      createdAt: r.created_at
    },
    /** What the storage copy needs: the old file and where it must land. */
    manifest: r.blob_path ? { attachmentId: id, from: r.blob_path, to: path, contentType: r.tipo } : null
  };
}

export type EventoRow = {
  id: string;
  hilo_id: string;
  actor: string | null;
  tipo: string;
  antes: string | null;
  despues: string | null;
  created_at: string;
};

export function mapConversationEvent(
  tipo: string,
  antes: string | null,
  despues: string | null,
  ctx: MapContext
): EventMapping {
  switch (tipo) {
    case "asignado":
      return {
        kind: "event",
        type: "Assigned",
        data: { from: user(ctx, antes), to: user(ctx, despues) }
      };
    case "estado":
      if (despues === "cerrado") return { kind: "event", type: "Closed", data: {} };
      if (despues === "abierto") return { kind: "event", type: "Reopened", data: {} };
      if (despues === "pospuesto") return { kind: "skip", reason: "estado pospuesto (no snooze in v3)" };
      throw new Error(`Unmapped inbox_eventos estado = ${despues}`);
    case "cierre_propuesto":
      return { kind: "event", type: "CloseProposed", data: { note: despues } };
    case "cierre_devuelto":
      return { kind: "event", type: "CloseReturned", data: { note: despues } };
    case "spam":
      if (despues === "true") return { kind: "event", type: "Spam", data: {} };
      if (despues === "false") return { kind: "event", type: "NotSpam", data: {} };
      throw new Error(`Unmapped inbox_eventos spam = ${despues}`);
    case "atiende":
      return {
        kind: "event",
        type: "AttendedBy",
        data: {
          from: antes ? lookup(ATTENDED_BY_MAP, "inbox_eventos", "atiende", antes) : null,
          to: despues ? lookup(ATTENDED_BY_MAP, "inbox_eventos", "atiende", despues) : null
        }
      };
    default:
      throw new Error(`Unmapped inbox_eventos tipo = ${tipo}`);
  }
}

export function mapCaseEvent(tipo: string, antes: string | null, despues: string | null): EventMapping {
  switch (tipo) {
    case "creada":
      return { kind: "event", type: "CaseOpened", data: {} };
    case "estado":
      if (despues === "descartada") return { kind: "event", type: "CaseDiscarded", data: {} };
      if (despues === "unida") return { kind: "event", type: "CaseMerged", data: {} };
      return { kind: "skip", reason: "legacy case estado" };
    case "caso":
      return {
        kind: "event",
        type: "CaseStatus",
        data: {
          from: antes ? lookup(CASE_STATUS_MAP, "inbox_solicitud_eventos", "caso", antes) : null,
          to: lookup(CASE_STATUS_MAP, "inbox_solicitud_eventos", "caso", despues ?? "")
        }
      };
    case "contraparte":
      return {
        kind: "event",
        type: "Counterparty",
        data: {
          from: antes ? lookup(COUNTERPARTY_MAP, "inbox_solicitud_eventos", "contraparte", antes) : null,
          to: lookup(COUNTERPARTY_MAP, "inbox_solicitud_eventos", "contraparte", despues ?? "")
        }
      };
    case "empresa":
      return { kind: "event", type: "CustomerLinked", data: { legacyCompanyId: despues } };
    case "asignada":
      return { kind: "skip", reason: "case owner (a case has no owner in v3)" };
    case "pedido":
    case "cotizacion":
      return { kind: "skip", reason: `${tipo} link (not mirrored)` };
    default:
      throw new Error(`Unmapped inbox_solicitud_eventos tipo = ${tipo}`);
  }
}

export function mapEvent(
  r: { id: string; hilo_id: string; solicitud_id?: string | null; actor: string | null; tipo: string; antes: string | null; despues: string | null; at: string },
  ctx: MapContext,
  scope: "conversation" | "case"
) {
  const m =
    scope === "conversation"
      ? mapConversationEvent(r.tipo, r.antes, r.despues, ctx)
      : mapCaseEvent(r.tipo, r.antes, r.despues);
  if (m.kind === "skip") return { skip: m.reason, row: null };
  const actor = user(ctx, r.actor) ?? ctx.systemUser;
  return {
    skip: null,
    row: {
      id: targetId(scope === "conversation" ? "conversationEvent" : "caseEvent", r.id),
      companyId: ctx.companyId,
      conversationId: targetId("conversation", r.hilo_id),
      caseId: scope === "case" && r.solicitud_id ? targetId("case", r.solicitud_id) : null,
      type: m.type,
      data: m.data,
      createdBy: actor,
      createdAt: r.at
    }
  };
}
