// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useInterval } from "@carbon/react";
import { getLocalTimeZone, now } from "@internationalized/date";
import { useState } from "react";

const readNow = () => now(getLocalTimeZone()).toAbsoluteString();

/** The current instant as an ISO string, refreshed every `everyMs` (null stops it). */
export function useNowIso(everyMs: number | null): string {
  const [nowIso, setNowIso] = useState(readNow);
  useInterval(() => setNowIso(readNow()), everyMs);
  return nowIso;
}
