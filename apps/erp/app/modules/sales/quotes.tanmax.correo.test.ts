// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { cleanMessage, cleanSubject } from "./quotes.tanmax.correo";

describe("the approve email", () => {
  it("keeps a typed subject and message", () => {
    expect(cleanSubject(" Torre Norte ", "Quote COT-001001")).toBe(
      "Torre Norte"
    );
    expect(cleanMessage(" Hola\n\nGracias ")).toBe("Hola\n\nGracias");
  });

  it("falls back when the subject or the message is empty", () => {
    expect(cleanSubject("  ", "Quote COT-001001")).toBe("Quote COT-001001");
    expect(cleanSubject(undefined, "Quote COT-001001")).toBe(
      "Quote COT-001001"
    );
    expect(cleanMessage("  ")).toBeNull();
  });

  it("a subject is one line, so nothing else reaches the mail headers", () => {
    expect(cleanSubject("Hola\r\nBcc: otro@x.com", "Quote")).toBe(
      "Hola Bcc: otro@x.com"
    );
  });
});
