// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { type QuoteRevision, revisionHistory } from "./quotes.tanmax.historial";

const rev = (
  revisionId: number,
  extra: Partial<QuoteRevision> = {}
): QuoteRevision => ({
  id: `q${revisionId}`,
  revisionId,
  status: "Sent",
  fecha: "2026-12-02",
  vigencia: "2026-12-17",
  total: 116,
  descuentoPct: 0,
  ...extra
});

describe("revisions of a folio (COT-D15)", () => {
  it("lists the newest first", () => {
    expect(
      revisionHistory([rev(1), rev(0), rev(2)]).map((r) => r.revisionId)
    ).toEqual([2, 1, 0]);
  });

  it("says what changed since the one before", () => {
    const [second, first] = revisionHistory([
      rev(0),
      rev(1, { total: 104.4, descuentoPct: 10, vigencia: "2027-01-31" })
    ]);
    expect(first!.changes).toEqual([]);
    expect(second!.changes).toEqual([
      { field: "total", from: 116, to: 104.4 },
      { field: "descuentoPct", from: 0, to: 10 },
      { field: "vigencia", from: "2026-12-17", to: "2027-01-31" }
    ]);
  });

  it("says nothing when nothing changed", () => {
    expect(revisionHistory([rev(0), rev(1)])[0]!.changes).toEqual([]);
  });

  it("treats an unknown total as unknown, never as zero", () => {
    expect(
      revisionHistory([rev(0, { total: null }), rev(1, { total: 0 })])[0]!
        .changes
    ).toEqual([{ field: "total", from: null, to: 0 }]);
    expect(
      revisionHistory([rev(0, { total: null }), rev(1, { total: null })])[0]!
        .changes
    ).toEqual([]);
  });
});
