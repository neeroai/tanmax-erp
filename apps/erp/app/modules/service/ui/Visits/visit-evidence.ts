// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { getDocumentType } from "@carbon/files";

/** Storage returns folders too; the signature is rendered separately. */
export function splitVisitEvidence<
  T extends { id: string | null; name: string }
>(files: T[]) {
  const photos: T[] = [];
  const documents: T[] = [];
  for (const file of files) {
    if (file.id === null || file.name === "signature.png") continue;
    (getDocumentType(file.name) === "Image" ? photos : documents).push(file);
  }
  return { photos, documents };
}
