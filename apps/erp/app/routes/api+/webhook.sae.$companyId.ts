// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { getCarbonServiceRole } from "@carbon/auth/client.server";
import { fetchAllRecords } from "@carbon/database";
import { fromAbsolute } from "@internationalized/date";
import { getWebhookSigningSecret } from "@tanmax/plataforma/integrations/secrets";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import { getIntegration } from "~/modules/settings/settings.service";
import { verifySaeSignature } from "~/utils/sae-signature.server";
import { parseSaeSnapshot } from "~/utils/sae-snapshot";

export const config = { runtime: "nodejs" };

/** A complete delivery signs the company and exact bytes, not parsed JSON. */
export async function action({ request, params }: ActionFunctionArgs) {
  const companyId = params.companyId;
  const timestamp = request.headers.get("x-neerosync-timestamp");
  const signature = request.headers.get("x-neerosync-signature");
  if (
    !companyId ||
    !timestamp ||
    !/^\d{1,12}$/.test(timestamp) ||
    !signature ||
    !/^v1=[a-f0-9]{64}$/.test(signature)
  ) {
    return data({ success: false }, { status: 401 });
  }
  const signedSeconds = Number(timestamp);
  // Whole seconds since the epoch, as the signature counts them.
  const currentSeconds = Math.trunc(
    (performance.timeOrigin + performance.now()) / 1000
  );
  if (Math.abs(currentSeconds - signedSeconds) > 300) {
    return data({ success: false }, { status: 401 });
  }
  const declaredSize = Number(request.headers.get("content-length") ?? 0);
  if (declaredSize > 20_000_000)
    return data({ success: false }, { status: 413 });
  const chunks: Buffer[] = [];
  let received = 0;
  const reader = request.body?.getReader();
  if (reader) {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      received += chunk.value.byteLength;
      if (received > 20_000_000) {
        await reader.cancel();
        return data({ success: false }, { status: 413 });
      }
      chunks.push(Buffer.from(chunk.value));
    }
  }
  const body = Buffer.concat(chunks, received);

  const client = getCarbonServiceRole();
  const integration = await getIntegration(client, "sae", companyId);
  if (integration.error) return data({ success: false }, { status: 503 });
  if (!integration.data?.active)
    return data({ success: false }, { status: 401 });
  let secret: string | null;
  try {
    secret = await getWebhookSigningSecret(
      client,
      companyId,
      "sae",
      integration.data
    );
  } catch {
    return data({ success: false }, { status: 503 });
  }
  if (
    !verifySaeSignature({
      body,
      companyId,
      timestamp,
      signature,
      secret,
      nowSeconds: currentSeconds
    })
  )
    return data({ success: false }, { status: 401 });

  let parsed: unknown;
  try {
    parsed = JSON.parse(body.toString("utf8"));
  } catch {
    parsed = null;
  }
  const result = parseSaeSnapshot(parsed, companyId);
  if (result.type === "mappings") {
    const rows = await fetchAllRecords(() =>
      client
        .from("serviceSaeOrderMapping")
        .select("salesOrderId, folio")
        .eq("companyId", companyId)
        .order("id", { ascending: true })
    );
    if (rows.error) return data({ success: false }, { status: 503 });
    return { success: true, mappings: rows.data };
  }
  if (result.type === "invalid") {
    // Only an authenticated delivery can invalidate a snapshot. Its signed
    // timestamp prevents an old failed delivery from invalidating a newer one.
    await client.rpc("service_sae_apply_snapshot", {
      p_company_id: companyId,
      p_captured_at: fromAbsolute(
        signedSeconds * 1000,
        "UTC"
      ).toAbsoluteString(),
      p_complete: false,
      p_orders: []
    });
    return data({ success: false }, { status: 400 });
  }
  const complete = result.complete;
  const applied = await client.rpc("service_sae_apply_snapshot", {
    p_company_id: companyId,
    p_captured_at: result.data.capturedAt,
    p_complete: complete,
    p_orders: result.data.orders
  });
  if (applied.error) {
    // This may also fail, so the last good snapshot still expires by its own
    // captured time; an older failed capture cannot invalidate a newer one.
    await client.rpc("service_sae_apply_snapshot", {
      p_company_id: companyId,
      p_captured_at: result.data.capturedAt,
      p_complete: false,
      p_orders: []
    });
    return data({ success: false }, { status: 409 });
  }
  return { success: true, applied: applied.data, complete };
}
