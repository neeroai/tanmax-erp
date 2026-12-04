// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import { getCarbonServiceRole } from "@carbon/auth/client.server";
import { isUnsafeStoragePath, storage } from "@carbon/files";
import type { LoaderFunctionArgs } from "react-router";
import type { RECEIPT_MIME_TYPES } from "~/modules/sales/orders.tanmax.reglas";
import { getDownPaymentReceipt } from "~/modules/sales/sales.service";

const notFound = () => new Response("Not found", { status: 404 });

const EXTENSION: Record<(typeof RECEIPT_MIME_TYPES)[number], string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp"
};

/**
 * A down payment's receipt, streamed from the private bucket. The storage path
 * and URL never reach the browser; the order must be the caller's company's.
 */
export async function loader({ request, params }: LoaderFunctionArgs) {
  const { client, companyId } = await authorize(request, {
    "sales.salesOrders": "View"
  });
  const { id, downPaymentId } = params;
  if (!id || !downPaymentId) throw notFound();

  const order = await client
    .from("salesOrder")
    .select("id")
    .eq("id", id)
    .eq("companyId", companyId)
    .maybeSingle();
  if (order.error || !order.data) throw notFound();

  const receipt = await getDownPaymentReceipt(
    client,
    companyId,
    id,
    downPaymentId
  );
  const path = receipt.data?.receiptPath;
  const mime = receipt.data?.receiptMimeType as
    | (typeof RECEIPT_MIME_TYPES)[number]
    | undefined;
  if (receipt.error || !path || !mime || !(mime in EXTENSION)) {
    throw notFound();
  }
  // The stored path is trusted only inside this order's own folder, the one
  // `downPaymentReceiptFolder` names.
  if (
    !path.startsWith(`${companyId}/sales-order-down-payments/${id}/`) ||
    isUnsafeStoragePath(path)
  ) {
    throw notFound();
  }

  const file = await storage(getCarbonServiceRole())
    .company(companyId)
    .download(path);
  if (file.error || !file.data) throw notFound();

  return new Response(file.data.stream(), {
    headers: {
      "Content-Type": mime,
      "Content-Length": String(file.data.size),
      "Content-Disposition": `inline; filename="receipt-${downPaymentId.replace(/[^A-Za-z0-9_-]/g, "")}.${EXTENSION[mime]}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store"
    }
  });
}
