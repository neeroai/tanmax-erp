// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import { getCarbonServiceRole } from "@carbon/auth/client.server";
import { storage } from "@carbon/files";
import { getLogger } from "@carbon/logger";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import { z } from "zod";
import {
  type OrderActionResult,
  orderFailure
} from "~/modules/sales/orders.tanmax.historial";
import {
  parseDownPaymentAmount,
  type RECEIPT_MIME_TYPES,
  receiptRefusal,
  takesDownPayment
} from "~/modules/sales/orders.tanmax.reglas";
import { downPaymentReceiptFolder } from "~/modules/sales/sales.service";

const logger = getLogger("erp", "sales-order-down-payment");

const EXTENSION: Record<(typeof RECEIPT_MIME_TYPES)[number], string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp"
};

const refused = (result: OrderActionResult, status = 400) =>
  data(result, { status });

/**
 * Registers a down payment: validates the amount, the date and the receipt on
 * the server, stores the receipt in the order's folder of the private bucket,
 * and removes it again when the record cannot be written.
 */
export async function action({ request, params }: ActionFunctionArgs) {
  const { client, companyId, api } = await authorize(request, {
    "sales.salesOrders": "Edit"
  });
  const { orderId } = params;
  if (!orderId) throw new Response("Not found", { status: 404 });

  const form = await request.formData();
  const amount = parseDownPaymentAmount(form.get("amount"));
  if (amount === null) return refused(orderFailure(null, "amount"));
  const date = z.iso.date().safeParse(form.get("paymentDate"));
  if (!date.success) return refused(orderFailure(null, "date"));
  const file = form.get("receipt");
  if (!(file instanceof File)) return refused(orderFailure(null, "file"));
  const fileRefusal = receiptRefusal(file);
  if (fileRefusal) return refused(orderFailure(null, "file", fileRefusal));

  const order = await client
    .from("salesOrder")
    .select("id, status, customFields")
    .eq("id", orderId)
    .eq("companyId", companyId)
    .maybeSingle();
  if (order.error || !order.data) {
    throw new Response("Not found", { status: 404 });
  }
  const tipo =
    (order.data.customFields as { tipo?: string } | null)?.tipo ?? null;
  if (!takesDownPayment({ status: order.data.status, tipo })) {
    return refused(
      orderFailure("DOWN_PAYMENT_NOT_APPLICABLE: no down payment"),
      409
    );
  }

  const mime = file.type as (typeof RECEIPT_MIME_TYPES)[number];
  const receiptPath = `${downPaymentReceiptFolder(companyId, orderId)}${crypto.randomUUID()}.${EXTENSION[mime]}`;
  const bucket = storage(getCarbonServiceRole()).company(companyId);
  const upload = await bucket.upload(receiptPath, file, {
    contentType: mime,
    upsert: false
  });
  if (upload.error) {
    logger.error("Failed to store a down payment receipt", {
      companyId,
      orderId,
      error: upload.error
    });
    return refused(orderFailure(null, "file"), 500);
  }

  const result = await api.sales.registerSalesOrderDownPayment({
    salesOrderId: orderId,
    amount,
    paymentDate: date.data,
    receiptPath,
    receiptMimeType: mime
  });
  if (result.error) {
    const removed = await bucket.remove([receiptPath]);
    if (removed.error) {
      logger.error("Failed to remove an orphaned down payment receipt", {
        companyId,
        orderId,
        error: removed.error
      });
    }
    return refused(orderFailure(result.error.message), 409);
  }
  return data<OrderActionResult>({ ok: true });
}
