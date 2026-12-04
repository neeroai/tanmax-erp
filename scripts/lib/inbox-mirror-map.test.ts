// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  type Distincts,
  type HiloRow,
  type MapContext,
  type SolicitudRow,
  caseStatusFor,
  findUnmapped,
  mapAttachment,
  mapCase,
  mapCaseEvent,
  mapConversation,
  mapMessage,
  mapNote,
  resolveUser,
  targetId,
  ticketNumberFor
} from "./inbox-mirror-map";

const misses: string[] = [];
const ctx: MapContext = {
  companyId: "co1",
  fallbackUser: "fallback",
  systemUser: "system",
  userMap: { "old-ana": "new-ana", "bea@tanmax.ai": "new-bea" },
  emails: new Map([["old-bea", "Bea@Tanmax.ai"]]),
  miss: (id) => misses.push(id)
};

const hilo: HiloRow = {
  id: "AAAA-1",
  numero: 1042,
  asunto: "Cotización",
  canal: "whatsapp",
  cuenta: "5215500000000",
  estado: "abierto",
  asignado_a: "old-ana",
  contacto_email: null,
  contacto_nombre: "Luis",
  contacto_telefono: "+5215511111111",
  es_ruido: false,
  es_spam: false,
  atiende: "humano",
  cierre_propuesto_por: "old-bea",
  cierre_propuesto_at: "2026-11-30 10:00:00+00",
  cierre_propuesto_nota: "ok",
  esperando_desde: "2026-11-30 09:00:00+00",
  ultimo_mensaje_at: "2026-11-30 09:00:00+00",
  ultimo_entrante_at: "2026-11-30 09:00:00+00",
  created_at: "2026-11-01 09:00:00+00",
  seguimiento_el: "2026-12-05",
  seguimiento_por: "old-ana",
  seguimiento_fijado_at: "2026-11-30 11:00:00+00",
  origen: { ctwa: "x" },
  cerrado_por: null,
  cerrado_at: null,
  contraparte: "proveedor",
  vence_at: "2026-11-30 13:00:00+00"
};

describe("ticket numbers", () => {
  it("keeps the old number", () => {
    expect(ticketNumberFor(1042)).toBe(1042);
    expect(ticketNumberFor("77")).toBe(77);
    expect(mapConversation(hilo, ctx).ticketNumber).toBe(1042);
  });
  it("refuses a number the column cannot hold instead of renumbering", () => {
    expect(() => ticketNumberFor(2147483648)).toThrow("does not fit");
    expect(() => ticketNumberFor(0)).toThrow("does not fit");
  });
});

describe("ids", () => {
  it("are stable and lower-cased, one prefix per table", () => {
    expect(targetId("conversation", "AAAA-1")).toBe("v2ic_aaaa-1");
    expect(targetId("noteAttachment", "x")).toBe("v2ian_x");
    expect(targetId("messageAttachment", "x")).toBe("v2ia_x");
  });
});

describe("users", () => {
  it("resolves by id, then by email, else null", () => {
    expect(resolveUser(ctx.userMap, "old-ana")).toBe("new-ana");
    expect(resolveUser(ctx.userMap, "old-bea", "Bea@Tanmax.ai")).toBe("new-bea");
    expect(resolveUser(ctx.userMap, "old-zed", "zed@x.com")).toBeNull();
    expect(resolveUser(ctx.userMap, null)).toBeNull();
  });
  it("falls back for createdBy, nulls an unmapped nullable user and reports it", () => {
    misses.length = 0;
    const note = mapNote(
      { id: "n1", hilo_id: "h1", autor: "old-zed", texto: "hola", borrada_at: null, created_at: "t" },
      ctx
    );
    expect(note?.createdBy).toBe("fallback");
    const conv = mapConversation({ ...hilo, asignado_a: "old-zed" }, ctx);
    expect(conv.assignee).toBeNull();
    expect(misses).toEqual(["old-zed", "old-zed"]);
  });
  it("does not mirror a deleted note", () => {
    expect(
      mapNote({ id: "n1", hilo_id: "h1", autor: "old-ana", texto: "x", borrada_at: "t", created_at: "t" }, ctx)
    ).toBeNull();
  });
});

describe("conversation", () => {
  it("maps an open WhatsApp thread with a close proposal and a follow-up", () => {
    const c = mapConversation(hilo, ctx);
    expect(c).toMatchObject({
      id: "v2ic_aaaa-1",
      channel: "WhatsApp",
      status: "Open",
      assignee: "new-ana",
      attendedBy: "Person",
      counterparty: "Supplier",
      waitingSince: "2026-11-30 09:00:00+00",
      responseDueAt: "2026-11-30 13:00:00+00",
      overdueNoticeFor: "2026-11-30 13:00:00+00",
      followUpDate: "2026-12-05",
      followUpNoticeFor: "2026-12-05",
      closeProposedBy: "new-bea",
      closeProposedNote: "Sin nota (v2)",
      closedAt: null
    });
  });
  it("keeps a closed thread closed, with no clock and no proposal", () => {
    const c = mapConversation(
      { ...hilo, estado: "cerrado", cerrado_at: "2026-11-29 08:00:00+00", cerrado_por: "old-ana" },
      ctx
    );
    expect(c).toMatchObject({
      status: "Closed",
      closedAt: "2026-11-29 08:00:00+00",
      closedBy: "new-ana",
      waitingSince: null,
      responseDueAt: null,
      closeProposedAt: null
    });
  });
  it("is attended by a Person on email whatever the old default said", () => {
    expect(mapConversation({ ...hilo, canal: "correo", atiende: "ia" }, ctx).attendedBy).toBe("Person");
    expect(mapConversation({ ...hilo, atiende: "ia" }, ctx).attendedBy).toBe("Agent");
  });
});

describe("cases", () => {
  const sol: SolicitudRow = {
    id: "S1",
    hilo_id: "AAAA-1",
    workflow_id: "cotizacion",
    estado: "tomada",
    titulo: "Persianas",
    datos: [{ campo: "m2", etiqueta: "Metros", valor: 12, fuente: "mensaje" }],
    faltantes: ["medidas"],
    motivo_descarte: null,
    unida_a: null,
    estado_caso: "esperando_cliente",
    proxima_accion: "Pedir medidas",
    estado_caso_at: null,
    origen: "manual",
    proceso_confirmado_por: "old-ana",
    revisar_at: "2026-12-03 15:00:00+00",
    cierre_nota: null,
    cierre_por: null,
    cierre_at: null,
    created_at: "2026-11-02 00:00:00+00",
    updated_at: null
  };
  it("maps status, data and links", () => {
    const k = mapCase(sol, ctx, new Map([["cotizacion", "ict1"]]));
    expect(k).toMatchObject({
      id: "v2ik_s1",
      conversationId: "v2ic_aaaa-1",
      caseTypeId: "ict1",
      status: "Waiting",
      nextStep: "Pedir medidas",
      missing: ["medidas"],
      typeConfirmedBy: "new-ana",
      reviewAt: "2026-12-03 15:00:00+00"
    });
    expect(k.data).toEqual([{ field: "m2", label: "Metros", value: "12", source: "mensaje" }]);
  });
  it("derives the status from the legacy estado when estado_caso is empty; discarded wins", () => {
    expect(caseStatusFor("nueva", null)).toBe("Team");
    expect(caseStatusFor("esperando_datos", null)).toBe("Waiting");
    expect(caseStatusFor("unida", "equipo")).toBe("Discarded");
  });
  it("gives a Ready case a close note and a Discarded one a reason, so the checks hold", () => {
    expect(mapCase({ ...sol, estado_caso: "listo" }, ctx, new Map()).closeNote).toBe("Sin nota (v2)");
    expect(mapCase({ ...sol, estado: "descartada", estado_caso: "descartado" }, ctx, new Map()).discardReason).toBe(
      "Discarded in v2 (no reason recorded)"
    );
  });
});

describe("messages and attachments", () => {
  it("turns a v2 'enviando' into Failed so the new scheduler never re-sends it", () => {
    const m = mapMessage(
      {
        id: "M1", hilo_id: "AAAA-1", direccion: "saliente_bandeja", resend_email_id: null, clave: "k1",
        message_id: null, in_reply_to: null, referencias: null, de: "a@x", de_nombre: null, para: ["b@x"],
        cc: null, cco: ["c@x"], buzones: null, asunto: null, texto: "hi", html: null, es_ruido: false,
        enviado_por: "old-ana", estado_envio: "enviando", error_envio: null, marca_envio: "tok",
        recibido_at: "t", created_at: "t", por_agente: null, solicitud_id: "S1"
      },
      ctx
    );
    expect(m).toMatchObject({
      direction: "Outbound",
      deliveryStatus: "Failed",
      deliveryError: "Left sending in v2 at the cutover",
      bccAddresses: ["c@x"],
      sentBy: "new-ana",
      caseId: "v2ik_s1",
      dedupeKey: "k1"
    });
  });
  it("plans the storage path and the manifest for a file, and none for a missing one", () => {
    const base = {
      id: "A1", parent_id: "M1", hilo_id: "AAAA-1", nombre: "Plano final (1).pdf", tipo: "application/pdf",
      tamano: "5000000000", content_id: null, transcripcion: null, created_at: "t"
    };
    const a = mapAttachment({ ...base, blob_path: "https://blob.example/x.pdf" }, ctx, "message");
    expect(a.row.storagePath).toBe("co1/inbox/v2ic_aaaa-1/v2im_m1/v2ia_a1_Plano_final_1_.pdf");
    expect(a.row.size).toBeNull();
    expect(a.manifest?.from).toBe("https://blob.example/x.pdf");
    expect(mapAttachment({ ...base, blob_path: null }, ctx, "note").manifest).toBeNull();
  });
});

describe("events", () => {
  it("maps case status changes and skips what v3 has no place for", () => {
    expect(mapCaseEvent("caso", "equipo", "listo")).toEqual({
      kind: "event", type: "CaseStatus", data: { from: "Team", to: "Ready" }
    });
    expect(mapCaseEvent("pedido", null, "x")).toEqual({ kind: "skip", reason: "pedido link (not mirrored)" });
  });
});

describe("unmapped values", () => {
  const clean: Distincts = {
    hilosCanal: ["correo", "whatsapp"], hilosEstado: ["abierto"], hilosAtiende: ["ia", null],
    mensajesDireccion: ["entrante"], mensajesEstadoEnvio: [null, "enviado"], casosEstado: ["nueva"],
    casosEstadoCaso: ["equipo", null], casosContraparte: [null], casosOrigen: [null],
    eventos: [["estado", "cerrado"], ["spam", "true"]], casoEventos: [["caso", "listo"]]
  };
  it("is empty when every value is known", () => {
    expect(findUnmapped(clean)).toEqual([]);
  });
  it("lists every unknown value once, so apply can refuse", () => {
    const u = findUnmapped({
      ...clean,
      hilosCanal: ["instagram", "instagram"],
      hilosEstado: ["pospuesto"],
      eventos: [["prioridad", null], ["spam", "quizá"]],
      casoEventos: [["caso", "archivado"]]
    });
    expect(u).toEqual([
      { table: "inbox_hilos", column: "canal", value: "instagram" },
      { table: "inbox_hilos", column: "estado", value: "pospuesto" },
      { table: "inbox_eventos", column: "tipo", value: "prioridad" },
      { table: "inbox_eventos", column: "despues(spam)", value: "quizá" },
      { table: "inbox_solicitud_eventos", column: "despues(caso)", value: "archivado" }
    ]);
  });
});
