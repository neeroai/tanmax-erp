// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { expect, it } from "vitest";
import { splitVisitEvidence } from "./visit-evidence";

it("shows images and documents while keeping the signature and folders separate", () => {
  const files = [
    { id: "1", name: "before.jpeg" },
    { id: "2", name: "drawing.avif" },
    { id: "3", name: "measures.xlsx" },
    { id: "4", name: "work.pdf" },
    { id: "5", name: "signature.png" },
    { id: null, name: "nested.pdf" }
  ];

  expect(splitVisitEvidence(files)).toEqual({
    photos: [files[0], files[1]],
    documents: [files[2], files[3]]
  });
});
