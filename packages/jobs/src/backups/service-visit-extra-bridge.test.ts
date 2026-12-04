// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { assertNoForeignServiceVisitBridge } from "./service-visit-bridge";

const names = [
  "serviceVisitSourceAttachment",
  "serviceVisitSourceAttachmentCopy",
  "serviceVisitEmailPublication",
  "serviceVisitHistoricalPolicyReconciliation"
];

describe("foreign visit evidence and publication backups", () => {
  it.each(names)(
    "refuses %s from the manifest or data, while allowing own backups",
    (name) => {
      const backup = (rows: number, data: unknown[]) => ({
        manifest: { tables: [{ name, rows }] },
        data: { [name]: data }
      });
      expect(() =>
        assertNoForeignServiceVisitBridge(backup(1, []), true)
      ).toThrow(/explicit reconciliation/);
      expect(() =>
        assertNoForeignServiceVisitBridge(backup(0, [{}]), true)
      ).toThrow(/explicit reconciliation/);
      expect(() =>
        assertNoForeignServiceVisitBridge(backup(1, []), false)
      ).not.toThrow();
      expect(() =>
        assertNoForeignServiceVisitBridge(backup(0, []), true)
      ).not.toThrow();
    }
  );
});
