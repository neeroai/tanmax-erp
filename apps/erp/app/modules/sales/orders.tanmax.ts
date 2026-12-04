// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { msg } from "@lingui/core/macro";
import { computeTotales } from "./quotes.tanmax.totales";

// Tanmax v1 Pedidos: order list tabs, state labels, colors and transitions.
// Mapping: confirmado=Confirmed, en_medicion=Measuring, medido=Measured,
// en_produccion=In Production, listo=Ready, instalado=Installed,
// facturado=Invoiced, cancelado=Cancelled.

export const ALL_ORDER_STATUSES = [
  "Draft",
  "Needs Approval",
  "Confirmed",
  "Measuring",
  "Measured",
  "In Production",
  "In Progress",
  "Ready",
  "To Ship and Invoice",
  "To Ship",
  "To Invoice",
  "Completed",
  "Installed",
  "Invoiced",
  "Closed",
  "Cancelled"
] as const;

export type OrderStatus = (typeof ALL_ORDER_STATUSES)[number];

export const orderTabs = [
  {
    key: "porautorizar",
    label: msg({ message: "To authorize", context: "order" }),
    statuses: ["Draft", "Needs Approval", "Confirmed", "Measuring", "Measured"]
  },
  {
    key: "produccion",
    label: msg({ message: "In production", context: "order" }),
    statuses: ["In Production", "In Progress"]
  },
  {
    key: "terminados",
    label: msg({ message: "Finished", context: "order" }),
    statuses: [
      "Ready",
      "To Ship and Invoice",
      "To Ship",
      "To Invoice",
      "Completed"
    ]
  },
  {
    key: "cerrados",
    label: msg({ message: "Closed orders", context: "order" }),
    statuses: ["Installed", "Invoiced", "Closed"]
  },
  {
    key: "cancelados",
    label: msg({ message: "Cancelled orders", context: "order" }),
    statuses: ["Cancelled"]
  },
  {
    key: "todos",
    label: msg({ message: "All", context: "order" }),
    statuses: null as string[] | null
  }
] as const;

export type OrderTabKey = (typeof orderTabs)[number]["key"];

export function getOrderTabStatuses(estado: string | null): string[] | null {
  const tab = orderTabs.find((t) => t.key === estado);
  return tab ? (tab.statuses as string[] | null) : null;
}

export const orderStatusLabel = {
  Draft: msg({ message: "Draft", context: "order" }),
  "Needs Approval": msg({ message: "Needs approval", context: "order" }),
  Confirmed: msg({ message: "Confirmed", context: "order" }),
  Measuring: msg({ message: "Measuring", context: "order" }),
  Measured: msg({ message: "Measured", context: "order" }),
  "In Production": msg({ message: "In production", context: "order" }),
  "In Progress": msg({ message: "In progress", context: "order" }),
  Ready: msg({ message: "Ready", context: "order" }),
  "To Ship and Invoice": msg({
    message: "To ship and invoice",
    context: "order"
  }),
  "To Ship": msg({ message: "To ship", context: "order" }),
  "To Invoice": msg({ message: "To invoice", context: "order" }),
  Completed: msg({ message: "Completed", context: "order" }),
  Installed: msg({ message: "Installed", context: "order" }),
  Invoiced: msg({ message: "Invoiced", context: "order" }),
  Closed: msg({ message: "Closed", context: "order" }),
  Cancelled: msg({ message: "Cancelled", context: "order" })
} as const;

export const orderStatusColorTanmax = {
  Draft: "gray",
  "Needs Approval": "yellow",
  Confirmed: "blue",
  Measuring: "blue",
  Measured: "blue",
  "In Production": "orange",
  "In Progress": "orange",
  Ready: "green",
  "To Ship and Invoice": "orange",
  "To Ship": "orange",
  "To Invoice": "blue",
  Completed: "green",
  Installed: "green",
  Invoiced: "gray",
  Closed: "gray",
  Cancelled: "red"
} as const;

/** The only moves Tanmax allows; Invoiced and Cancelled are terminal. */
export const ORDER_TRANSITIONS: Record<string, readonly string[]> = {
  Confirmed: ["Measuring", "Measured", "Cancelled"],
  Measuring: ["Measured", "Cancelled"],
  Measured: ["In Production", "Cancelled"],
  "In Production": ["Ready", "Cancelled"],
  Ready: ["Installed", "Cancelled"],
  Installed: ["Invoiced", "Cancelled"],
  Invoiced: [],
  Cancelled: []
};

/** Carbon-only states have no Tanmax moves, except to Cancelled. */
/** A pedido converted from a quote is born «confirmado», as today (main
 * repo supabase/migrations/518_pedidos_citas_shadow.sql:65). */
export const ORDER_STATUS_FROM_QUOTE = "Confirmed" satisfies OrderStatus;

export function canTransitionOrder(from: string, to: string): boolean {
  if (from === to) return false;
  if (from === "Invoiced" || from === "Cancelled") return false;
  const allowed = ORDER_TRANSITIONS[from];
  if (allowed) return allowed.includes(to);
  return to === "Cancelled";
}

/** The Tanmax row-level type of an order (customFields.tipo). */
export const orderTipoLabel = {
  unico: msg({ message: "Single", context: "order" }),
  base: msg({ message: "Base", context: "order" }),
  produccion: msg({ message: "Production", context: "order" })
} as const;

export type OrderPartida = {
  cantidad: number;
  /** null: the line has no price yet; it shows «—», never $0. */
  precio: number | null;
  /** Discount in percent (0-100). */
  desc: number;
};

const toLines = (partidas: OrderPartida[]) =>
  partidas.map((p) => ({
    cantidad: p.cantidad,
    unitPrice: p.precio,
    descuentoPct: p.desc
  }));

/** The line amount after discount, rounded once; null when the line has no price. */
export function orderPartidaImporte(partida: OrderPartida): number | null {
  return computeTotales(toLines([partida])).lines[0].importe;
}

/** Subtotal, IVA 16% and total as the engine computes them (computeTotales); unpriced lines add nothing. */
export function orderTotals(partidas: OrderPartida[]) {
  const totals = computeTotales(toLines(partidas));
  return {
    subtotal: totals.subtotal,
    descuento: totals.descuentoPct,
    iva: totals.iva,
    total: totals.total,
    incompleto: totals.incompleto,
    unpriced: partidas.filter((p) => p.precio === null).length
  };
}
