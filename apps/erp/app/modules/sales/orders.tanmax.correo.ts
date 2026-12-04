// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax v1: Tanmax gets one email per created order (PED-A9). Expected values:
// tanmax-admin lib/motores/avisos/email/notify-tanmax-approval.ts.

/** The addresses of a comma-separated setting; an empty one sends nothing. */
export function recipientsOf(setting: string | undefined): string[] {
  return [
    ...new Set(
      (setting ?? "")
        .split(",")
        .map((email) => email.trim())
        .filter(Boolean)
    )
  ];
}

/** What the email says. An unknown total is a dash, never zero. */
export function orderCreatedEmail(order: {
  folio: string;
  customer: string | null;
  total: string | null;
  url: string;
}) {
  return {
    subject: `Pedido ${order.folio} creado`,
    heading: "Pedido creado",
    preview: `Pedido ${order.folio} creado`,
    reference: order.folio,
    message: `Se creó el pedido ${order.folio}.`,
    ctaLabel: "Ver pedido",
    ctaUrl: order.url,
    details: [
      { label: "Cliente", value: order.customer || "—" },
      { label: "Total", value: order.total ?? "—" }
    ]
  };
}
