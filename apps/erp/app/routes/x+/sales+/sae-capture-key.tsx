// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import { z } from "zod";
import { orderRefusalCode } from "~/modules/sales/orders.tanmax.reglas";

export type CaptureKeyResult =
  | { ok: true; result: "Confirmed" | "Mismatch" }
  | {
      ok: false;
      code: ReturnType<typeof orderRefusalCode>;
    };

const capture = z.object({
  recordType: z.enum(["customer", "quote", "salesOrder"]),
  recordId: z.string().min(1),
  // Kept exactly as typed: SAE keys carry meaningful spaces.
  saeKey: z.string()
});

export async function action({ request }: ActionFunctionArgs) {
  const { api } = await authorize(request, { "sales.salesOrders": "Edit" });
  const form = await request.formData();
  const input = capture.safeParse({
    recordType: form.get("recordType"),
    recordId: form.get("recordId"),
    saeKey: form.get("saeKey")
  });
  if (!input.success || input.data.saeKey.trim() === "") {
    return data<CaptureKeyResult>({ ok: false, code: null }, { status: 400 });
  }
  const result = await api.sales.captureSaeKey(input.data);
  if (result.error) {
    return data<CaptureKeyResult>(
      { ok: false, code: orderRefusalCode(result.error.message) },
      { status: 409 }
    );
  }
  return data<CaptureKeyResult>({ ok: true, result: result.data });
}
