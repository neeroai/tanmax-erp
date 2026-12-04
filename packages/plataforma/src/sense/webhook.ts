// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { createHmac, timingSafeEqual } from "node:crypto";

export function verifySenseWebhook({
  signature,
  body,
  secret
}: {
  signature: string | null;
  body: string;
  secret: string;
}): boolean {
  if (!signature || typeof secret !== "string" || !secret) return false;
  const match = /^t=(\d+),v1=([a-f\d]{64})$/i.exec(signature);
  if (!match) return false;
  const expected = createHmac("sha256", secret)
    .update(`${match[1]}.${body}`)
    .digest();
  const actual = Buffer.from(match[2]!, "hex");
  return timingSafeEqual(expected, actual);
}

/**
 * A Sense delivery read as an event: null when it is not one (no object or no
 * `type`). Only a live `station.status_changed` names a station to sync; a test
 * delivery or another event type is acknowledged with no station.
 */
export function readSenseEvent(
  payload: unknown
): { type: string; stationId: string | null } | null {
  if (!payload || typeof payload !== "object") return null;
  const event = payload as {
    type?: unknown;
    test?: unknown;
    data?: { device_id?: unknown };
  };
  if (typeof event.type !== "string" || !event.type) return null;
  const deviceId = event.data?.device_id;
  const stationId =
    event.type === "station.status_changed" &&
    event.test !== true &&
    typeof deviceId === "string" &&
    deviceId
      ? deviceId
      : null;
  return { type: event.type, stationId };
}
