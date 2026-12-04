// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { equals } from "@carbon/utils";

/** One revision of a folio, as the revision panel lists it (COT-D15). */
export type QuoteRevision = {
  id: string;
  revisionId: number;
  status: string;
  /** When it was approved, else when it was created (YYYY-MM-DD). */
  fecha: string;
  vigencia: string | null;
  /** null when a partida has no price: the total is not known. */
  total: number | null;
  descuentoPct: number;
};

export type RevisionChange =
  | { field: "total"; from: number | null; to: number | null }
  | { field: "descuentoPct"; from: number; to: number }
  | { field: "vigencia"; from: string | null; to: string | null };

const sameNumber = (a: number | null, b: number | null) =>
  a === null || b === null ? a === b : equals(a, b);

/** What changed from one revision to the next. */
export function revisionChanges(
  from: QuoteRevision,
  to: QuoteRevision
): RevisionChange[] {
  const changes: RevisionChange[] = [];
  if (!sameNumber(from.total, to.total)) {
    changes.push({ field: "total", from: from.total, to: to.total });
  }
  if (!equals(from.descuentoPct, to.descuentoPct)) {
    changes.push({
      field: "descuentoPct",
      from: from.descuentoPct,
      to: to.descuentoPct
    });
  }
  if (from.vigencia !== to.vigencia) {
    changes.push({ field: "vigencia", from: from.vigencia, to: to.vigencia });
  }
  return changes;
}

/** Newest first, each with what changed since the one before it. */
export function revisionHistory(
  revisions: readonly QuoteRevision[]
): (QuoteRevision & { changes: RevisionChange[] })[] {
  const ordered = [...revisions].sort((a, b) => a.revisionId - b.revisionId);
  return ordered
    .map((revision, index) => {
      const previous = ordered[index - 1];
      return {
        ...revision,
        changes: previous ? revisionChanges(previous, revision) : []
      };
    })
    .reverse();
}
