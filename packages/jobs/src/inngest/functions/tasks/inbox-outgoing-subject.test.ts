// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { expect, it } from "vitest";
import { outgoingSubject } from "./inbox-channels";

it.each([
  ["Drawings", "Drawings", "Drawings"],
  ["Fwd: Quote", "Quote", "Fwd: Quote"],
  ["Re: Quote", "Quote", "Re: Quote"],
  ["  ", "Quote", "Re: Quote"],
  [null, "Quote", "Re: Quote"],
  [null, null, "Re: (no subject)"]
])(
  "subject %j with the conversation's %j goes out as %j",
  (subject, conversation, expected) => {
    expect(outgoingSubject(subject, conversation)).toBe(expected);
  }
);
