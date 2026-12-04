// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { readNull } from "./_inert";

export const getStripeInvoiceIdForCharge = readNull;

export type StripeConnectPaymentResult =
  | { status: "skipped"; reason: string }
  | { status: "recorded"; paymentId: string };

export function recordStripeConnectPayment(
  ..._args: any[]
): Promise<StripeConnectPaymentResult> {
  return Promise.resolve({
    status: "skipped",
    reason: "No disponible en Tanmax v1"
  });
}
export function voidStripeConnectPayment(
  ..._args: any[]
): Promise<StripeConnectPaymentResult> {
  return Promise.resolve({
    status: "skipped",
    reason: "No disponible en Tanmax v1"
  });
}
