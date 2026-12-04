// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import { getCarbonServiceRole } from "@carbon/auth/client.server";
import { storage } from "@carbon/files";
import { getLogger } from "@carbon/logger";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import {
  type OrderActionResult,
  orderFailure
} from "~/modules/sales/orders.tanmax.historial";
import {
  type RECEIPT_MIME_TYPES,
  receiptRefusal
} from "~/modules/sales/orders.tanmax.reglas";
import {
  requirementMarkInput,
  requirementRefusal
} from "~/modules/sales/orders.tanmax.requisitos";
import { requirementFileFolder } from "~/modules/sales/sales.service";

const logger = getLogger("erp", "sales-order-requirement");

const EXTENSION: Record<(typeof RECEIPT_MIME_TYPES)[number], string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp"
};

const refused = (result: OrderActionResult, status = 400) =>
  data(result, { status });

/**
 * Marks one requirement. Everything is checked before the file is stored, and
 * the file is removed again when the mark cannot be written.
 */
export async function action({ request, params }: ActionFunctionArgs) {
  const { client, companyId, api } = await authorize(request, {
    "sales.salesOrders": "Edit"
  });
  const { orderId } = params;
  if (!orderId) throw new Response("Not found", { status: 404 });

  const form = await request.formData();
  const raw = form.get("file");
  const file = raw instanceof File && raw.size > 0 ? raw : null;
  if (file) {
    const fileRefusal = receiptRefusal(file);
    if (fileRefusal) return refused(orderFailure(null, "file", fileRefusal));
  }
  const mime = file ? (file.type as (typeof RECEIPT_MIME_TYPES)[number]) : null;
  const filePath = mime
    ? `${requirementFileFolder(companyId, orderId)}${crypto.randomUUID()}.${EXTENSION[mime]}`
    : null;
  const met = form.get("met");
  const input = requirementMarkInput.safeParse({
    salesOrderId: orderId,
    requirement: form.get("requirement"),
    met: met === "yes" ? true : met === "no" ? false : undefined,
    note: String(form.get("note") ?? "").trim() || null,
    filePath,
    fileMimeType: mime
  });
  if (!input.success) return refused(orderFailure(null, "edit"));
  const missing = requirementRefusal({ ...input.data, hasFile: file !== null });
  if (missing) {
    return refused(orderFailure(null, missing === "file" ? "file" : "notes"));
  }

  const order = await client
    .from("salesOrder")
    .select("id")
    .eq("id", orderId)
    .eq("companyId", companyId)
    .maybeSingle();
  if (order.error || !order.data) {
    throw new Response("Not found", { status: 404 });
  }

  const bucket = storage(getCarbonServiceRole()).company(companyId);
  if (file && filePath && mime) {
    const upload = await bucket.upload(filePath, file, {
      contentType: mime,
      upsert: false
    });
    if (upload.error) {
      logger.error("Failed to store a requirement file", {
        companyId,
        orderId,
        error: upload.error
      });
      return refused(orderFailure(null, "file"), 500);
    }
  }

  const result = await api.sales.markSalesOrderRequirement(input.data);
  if (result.error) {
    if (filePath) {
      const removed = await bucket.remove([filePath]);
      if (removed.error) {
        logger.error("Failed to remove an orphaned requirement file", {
          companyId,
          orderId,
          error: removed.error
        });
      }
    }
    return refused(orderFailure(result.error.message), 409);
  }
  return data<OrderActionResult>({ ok: true });
}
