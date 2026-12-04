// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it, vi } from "vitest";
import { wipeAndLoad } from "../inngest/functions/tasks/company-restore";
import { assertNoForeignServiceVisitBridge } from "./service-visit-bridge";

const backup = (name: string, count: number, data: unknown[] = []) => ({
  manifest: { tables: [{ name, rows: count }] },
  data: { [name]: data }
});

describe("foreign service visit bridge backups", () => {
  it.each([
    "serviceVisitLegacyIdentity",
    "serviceVisitLegacyAppointment",
    "serviceVisitLegacyConfirmation",
    "serviceVisitConfirmationCommand",
    "serviceVisitConfirmationDelivery",
    "serviceVisitRequest",
    "serviceVisitRequestDelivery",
    "serviceVisitReservation",
    "serviceVisitReservationResource",
    "serviceVisitResource",
    "serviceSaeOrderMapping",
    "serviceSaeSnapshot"
  ])(
    "refuses %s before a foreign restore can touch the database",
    async (name) => {
      const db = { transaction: vi.fn() };
      await expect(
        wipeAndLoad(db as never, {} as never, backup(name, 1) as never, {
          companyId: "target",
          userId: "user",
          remap: true,
          includeGroup: false,
          targetGroupId: null
        })
      ).rejects.toThrow(/explicit reconciliation/);
      expect(db.transaction).not.toHaveBeenCalled();
    }
  );

  it("checks rows in both the manifest and data, while allowing an own restore", () => {
    expect(() =>
      assertNoForeignServiceVisitBridge(
        backup("serviceVisitResource", 0, [{}]),
        true
      )
    ).toThrow(/explicit reconciliation/);
    expect(() =>
      assertNoForeignServiceVisitBridge(
        backup("serviceVisitResource", 1),
        false
      )
    ).not.toThrow();
    expect(() =>
      assertNoForeignServiceVisitBridge(backup("serviceVisitResource", 0), true)
    ).not.toThrow();
    expect(() =>
      assertNoForeignServiceVisitBridge(backup("serviceVisit", 1), true)
    ).not.toThrow();
  });
});
