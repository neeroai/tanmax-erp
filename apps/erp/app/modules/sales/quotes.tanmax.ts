// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { msg } from "@lingui/core/macro";
import { OVERDUE } from "./quotes.tanmax.ciclo";

// Tanmax v1 prototype: quote list tabs and status labels.

export const quoteTabs = [
  {
    key: "revision",
    label: msg({ message: "In review", context: "quote" }),
    statuses: ["Measuring", "Draft"]
  },
  {
    key: "porenviar",
    label: msg({ message: "To send", context: "quote" }),
    statuses: ["Approved"]
  },
  {
    key: "enviadas",
    label: msg({ message: "Sent quotes", context: "quote" }),
    statuses: ["Sent", "Viewed"]
  },
  {
    key: "aceptadas",
    label: msg({ message: "Accepted quotes", context: "quote" }),
    statuses: ["Accepted"]
  },
  {
    // Plus the sent ones whose vigencia is over: see tabOf.
    key: "vencidas",
    label: msg({ message: "Expired quotes", context: "quote" }),
    statuses: ["Expired"]
  },
  {
    key: "pedido",
    label: msg({ message: "With order", context: "quote" }),
    statuses: ["Ordered", "Partial"]
  },
  {
    key: "nomedir",
    label: msg({ message: "Could not measure", context: "quote" }),
    statuses: ["Technical Exception"]
  },
  {
    key: "descartadas",
    label: msg({ message: "Discarded quotes", context: "quote" }),
    statuses: ["Discard Requested", "Lost", "Cancelled"]
  },
  {
    key: "todas",
    label: msg({ message: "All", context: "quote" }),
    statuses: null as string[] | null
  }
] as const;

export type QuoteTabKey = (typeof quoteTabs)[number]["key"];

export function getTabStatuses(estado: string | null): string[] | null {
  const tab = quoteTabs.find((t) => t.key === estado);
  return tab ? (tab.statuses as string[] | null) : null;
}

/**
 * The tab and board column a quote is in. `shown` is the lifecycle state: a
 * sent quote whose vigencia is over counts as overdue, not as sent.
 */
export function tabOf(
  status: string | null | undefined,
  shown: string | null | undefined
): QuoteTabKey | null {
  if (shown === OVERDUE) return "vencidas";
  return (
    quoteTabs.find((tab) =>
      (tab.statuses as readonly string[] | null)?.includes(status ?? "")
    )?.key ?? null
  );
}

export const quoteStatusLabel = {
  Measuring: msg({ message: "Measuring plan", context: "quote" }),
  "Technical Exception": msg({
    message: "Could not measure",
    context: "quote"
  }),
  Approved: msg({ message: "Approved - to send", context: "quote" }),
  Viewed: msg({ message: "Viewed by customer", context: "quote" }),
  Accepted: msg({ message: "Accepted", context: "quote" }),
  "Discard Requested": msg({ message: "Discard requested", context: "quote" }),
  Draft: msg({ message: "In review", context: "quote" }),
  Sent: msg({ message: "Sent", context: "quote" }),
  Ordered: msg({ message: "Order", context: "quote" }),
  Partial: msg({ message: "Partial order", context: "quote" }),
  Lost: msg({ message: "Discarded", context: "quote" }),
  Cancelled: msg({ message: "Discarded", context: "quote" }),
  Expired: msg({ message: "Expired", context: "quote" })
} as const;

export type QuoteListAggregate = {
  producto: string | null;
  cliente?: string | null;
  m2: number;
  total: number;
  /** A line has no price: the total leaves it out. */
  incompleto?: boolean;
  /** The lifecycle label to show: the stored status, or "Overdue" (COT-E7). */
  estado?: string;
  /** The folio's expected close date, its mark and whether it was received (PED-I4, PED-I5). */
  cierre?: string | null;
  marca?: "soon" | "past" | null;
  recibida?: boolean | null;
  /** Days left of the vigencia while the customer has the quote (COT-C14). */
  quedan?: number | null;
};

/** Tanmax v1: IVA rate applied on top of a quote subtotal. */
export const IVA_RATE = 0.16;

/** Tanmax v1 chip colors: Expired amber, Lost and Cancelled red (both read "Discarded"). */
export const quoteStatusColorTanmax = {
  Measuring: "gray",
  "Technical Exception": "orange",
  Approved: "blue",
  Viewed: "blue",
  Accepted: "green",
  "Discard Requested": "red",
  Draft: "gray",
  Sent: "blue",
  Ordered: "green",
  Partial: "green",
  Lost: "red",
  Cancelled: "red",
  Expired: "orange"
} as const;
