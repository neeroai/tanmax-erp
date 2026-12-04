// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Pedidos: the down payment, the ordered authorizations and the cancellation
// request. The database enforces all of it (sales-order-down-payments.sql);
// this only decides what to offer and how a refusal reads.

import { msg } from "@lingui/core/macro";
import { z } from "zod";

export const ORDER_APPROVAL_STEPS = [
  "Supply",
  "Production",
  "Delivery"
] as const;
export type OrderApprovalStep = (typeof ORDER_APPROVAL_STEPS)[number];

export const ORDER_APPROVALS = [
  ...ORDER_APPROVAL_STEPS,
  "Cancellation"
] as const;
export type OrderApproval = (typeof ORDER_APPROVALS)[number];

export const orderApprovalDocument = {
  Supply: "salesOrderSupply",
  Production: "salesOrderProduction",
  Delivery: "salesOrderDelivery",
  Cancellation: "salesOrderCancellation"
} as const satisfies Record<OrderApproval, string>;

export const orderApprovalLabel = {
  Supply: msg({ message: "Supply", context: "order" }),
  Production: msg({ message: "Production", context: "order" }),
  Delivery: msg({ message: "Delivery", context: "order" }),
  Cancellation: msg({ message: "Cancellation", context: "order" })
} as const;

export const ORDER_TYPES = ["unico", "base", "produccion"] as const;

/**
 * What an order asks for when it is created (PED-A4, A5, F7). A production order
 * names the base order it is drawn from.
 */
export const orderCreationValidator = z
  .object({
    proyecto: z.string().trim().min(1, "The project is required").max(200),
    closeDate: z.iso.date("The close date is required"),
    deliveryDate: z.iso.date().nullish(),
    tipo: z.enum(ORDER_TYPES),
    baseOrderId: z.string().min(1).nullish()
  })
  .refine((order) => order.tipo !== "produccion" || !!order.baseOrderId, {
    message: "A production order names its base order",
    path: ["baseOrderId"]
  });

export type OrderCreation = z.infer<typeof orderCreationValidator>;

/** The reason «Medida no cuadra» files its cancellation with (PED-E2). */
export const MEASURE_MISMATCH_REASON = "La medida no cuadra";

export const RECEIPT_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp"
] as const;
export const RECEIPT_MAX_BYTES = 4 * 1024 * 1024;
/** Two decimals, up to twelve whole digits, above zero. */
const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;

/** The amount typed, or null when it is not money above zero. */
export function parseDownPaymentAmount(raw: unknown): number | null {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!AMOUNT.test(text)) return null;
  const amount = Number(text);
  return amount > 0 ? amount : null;
}

/** Why a receipt file is refused, or null. */
export function receiptRefusal(file: {
  size: number;
  type: string;
}): string | null {
  if (file.size <= 0) return "The receipt is empty";
  if (file.size > RECEIPT_MAX_BYTES) return "The receipt is larger than 4 MB";
  return (RECEIPT_MIME_TYPES as readonly string[]).includes(file.type)
    ? null
    : "The receipt must be a PDF or an image";
}

/** A production order is not charged: no down payment, no authorizations. */
export function takesDownPayment(order: {
  status: string;
  tipo: string | null;
}): boolean {
  return order.status !== "Cancelled" && order.tipo !== "produccion";
}

export type StepState = "approved" | "pending" | "ready" | "waiting";

/**
 * Each authorization in order: given, requested, ready to be given, or waiting
 * for what comes before it.
 */
export function orderSteps(order: {
  status: string;
  hasDownPayment: boolean;
  approved: readonly OrderApproval[];
  pending: readonly OrderApproval[];
}): { step: OrderApprovalStep; state: StepState }[] {
  const ready = {
    Supply: order.hasDownPayment,
    Production:
      order.approved.includes("Supply") && order.status === "Measured",
    Delivery: order.approved.includes("Production")
  };
  return ORDER_APPROVAL_STEPS.map((step) => ({
    step,
    state: order.approved.includes(step)
      ? "approved"
      : order.pending.includes(step)
        ? "pending"
        : ready[step]
          ? "ready"
          : "waiting"
  }));
}

/** The step the order can ask for now, or null. */
export function nextStep(
  steps: readonly { step: OrderApprovalStep; state: StepState }[]
): OrderApprovalStep | null {
  return steps.find((s) => s.state === "ready")?.step ?? null;
}

/** The database's refusals by code, as the person reads them. */
export const orderRefusal = {
  DOWN_PAYMENT_NOT_APPLICABLE: msg({
    message: "This order takes no down payment",
    context: "order"
  }),
  DOWN_PAYMENT_DECIDED: msg({
    message: "This down payment was already decided",
    context: "order"
  }),
  APPROVAL_NEEDS_DOWN_PAYMENT: msg({
    message: "Supply needs a validated down payment",
    context: "order"
  }),
  APPROVAL_OUT_OF_ORDER: msg({
    message: "The previous authorization is missing",
    context: "order"
  }),
  APPROVAL_NOT_MEASURED: msg({
    message: "Production is authorized once the order is measured",
    context: "order"
  }),
  APPROVAL_NEEDS_NOTE: msg({
    message: "Delivery needs a note confirming the credit",
    context: "order"
  }),
  APPROVAL_NOT_APPLICABLE: msg({
    message: "This order takes no authorization",
    context: "order"
  }),
  CANCELLATION_NEEDS_REASON: msg({
    message: "A cancellation needs a reason",
    context: "order"
  }),
  ORDER_WITHOUT_DOWN_PAYMENT: msg({
    message: "Production needs a validated down payment",
    context: "order"
  }),
  ORDER_WITHOUT_PRODUCTION_APPROVAL: msg({
    message: "Production needs its authorization",
    context: "order"
  }),
  ORDER_EXCEEDS_BASE: msg({
    message: "The production orders exceed the base order",
    context: "order"
  }),
  ORDER_BASE_NOT_FOUND: msg({
    message: "The base order was not found or is cancelled",
    context: "order"
  }),
  ORDER_FROZEN: msg({
    message: "Production is authorized: the order is no longer edited",
    context: "order"
  }),
  ORDER_NOT_EDITABLE: msg({
    message: "This order can no longer be edited",
    context: "order"
  }),
  ORDER_VERSION_STALE: msg({
    message: "The order changed. Reload it",
    context: "order"
  }),
  ORDER_WITHOUT_LINES: msg({
    message: "An order keeps at least one product",
    context: "order"
  }),
  ORDER_CANCELLATION_NOT_APPROVED: msg({
    message: "Cancelling needs an approved request",
    context: "order"
  }),
  ORDER_SAE_NOT_APPROVED: msg({
    message: "Only an approved order goes to SAE",
    context: "order"
  }),
  ORDER_SAE_ZERO_AMOUNT: msg({
    message: "An order worth nothing does not go to SAE",
    context: "order"
  }),
  ORDER_CUSTOMER_NOT_IN_SAE: msg({
    message: "Register the customer in SAE first",
    context: "order"
  }),
  ORDER_SAE_RELEASE_NOT_APPROVED: msg({
    message: "Sending this order to SAE needs an approved request",
    context: "order"
  }),
  SAE_NOT_RELEASED: msg({
    message: "Send the order to SAE first",
    context: "order"
  }),
  SAE_NOT_IN_COPY: msg({
    message:
      "The SAE copy does not have that document yet. Try again after the next copy",
    context: "order"
  }),
  SAE_RFC_DIFFERS: msg({
    message: "That SAE account has a different RFC than this customer",
    context: "order"
  }),
  SAE_KEY_TAKEN: msg({
    message: "That SAE key belongs to another record",
    context: "order"
  }),
  SAE_QUOTE_LINES_NOT_COPIED: msg({
    message:
      "Quote keys cannot be confirmed yet: the SAE copy has no quote lines",
    context: "order"
  }),
  EXCHANGE_RATE_STALE: msg({
    message: "The exchange rate is out of date. Update it and try again",
    context: "order"
  })
} as const;

export type OrderRefusalCode = keyof typeof orderRefusal;

/** The refusal code a database message carries («CODE: text»), or null. */
export function orderRefusalCode(
  message: string | null | undefined
): OrderRefusalCode | null {
  const code = /\b([A-Z]+(?:_[A-Z]+)+):/.exec(message ?? "")?.[1];
  return code && code in orderRefusal ? (code as OrderRefusalCode) : null;
}
