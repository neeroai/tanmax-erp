// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import type { ColumnInfo, TableInfo } from "./company-backup";
import { rewriteStoragePath } from "./company-backup";
import { buildRowTransforms } from "./company-backup.transforms";

const column: ColumnInfo = {
  name: "signaturePath",
  dataType: "text",
  udtName: "text",
  isNullable: true,
  isGenerated: false,
  hasDefault: false
};

function signatureTransform(
  tableName: string,
  remap: boolean,
  templateIndustryId?: string
) {
  const table: TableInfo = {
    name: tableName,
    columns: [column],
    scope: { kind: "direct", column: "companyId" },
    scopeColumn: "companyId",
    pkColumns: ["id"],
    uniqueColumns: ["id"],
    hasId: true,
    foreignKeys: []
  };
  const idRewrite = new Map([["visit-old", "visit-new"]]);
  const [transform] = buildRowTransforms(table, [column], {
    remap,
    sourceCompanyId: "source",
    companyId: "target",
    userId: "user",
    targetGroupId: null,
    idMaps: new Map(),
    idRewrite,
    templateIndustryId
  });
  return { transform: transform!, idRewrite };
}

describe("visit signature restoration", () => {
  for (const path of [
    "source/service-visit/visit-old/signature.png",
    "source/service-visit/visit-old/signatures/attempt.png"
  ]) {
    it(`preserves the own-restore path and follows the copied asset: ${path}`, () => {
      expect(signatureTransform("serviceVisit", false).transform(path)).toBe(
        path
      );
      const { transform, idRewrite } = signatureTransform("serviceVisit", true);
      expect(transform(path)).toBe(
        rewriteStoragePath(path, "source", "target", idRewrite)
      );
      expect(transform(path)).toBe(
        path.replace("source/", "target/").replace("visit-old", "visit-new")
      );
    });

    it(`keeps the shared template asset path: ${path}`, () => {
      const { transform } = signatureTransform("serviceVisit", true, "demo");
      expect(transform(path)).toBe(path.replace("source/", "_templates/demo/"));
    });
  }

  it("does not change another table's signature or a null value", () => {
    const other = signatureTransform("serviceJob", true).transform;
    const visit = signatureTransform("serviceVisit", true).transform;
    expect(other("source/signature.png")).toBe("source/signature.png");
    expect(visit(null)).toBeNull();
  });
});
