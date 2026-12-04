// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { renderServiceVisitCalendar } from "./service-visit-calendar";

const input = {
  uid: "cita-synthetic@tanmax.ai",
  sequence: 3,
  method: "REQUEST",
  startsAt: "2027-01-04T09:00:00-06:00",
  endsAt: "2027-01-04T11:00:00-06:00",
  stamp: "2026-12-01T00:00:00Z",
  title: "Visita, persianas",
  description: "Primera línea\nSegunda; línea",
  location: null,
  organizer: { name: "Tanmax", email: "calendar@synthetic.invalid" },
  attendee: { name: null, email: "client@synthetic.invalid" }
};

describe("visit calendar attachment", () => {
  it("renders the exact interval, stable identity and escaped content", () => {
    const result = renderServiceVisitCalendar(input);
    expect(result?.contentType).toBe(
      "text/calendar; charset=utf-8; method=REQUEST"
    );
    expect(result?.content).toContain(
      "UID:cita-synthetic@tanmax.ai\r\nSEQUENCE:3\r\n"
    );
    expect(result?.content).toContain(
      "DTSTART:20270104T150000Z\r\nDTEND:20270104T170000Z\r\n"
    );
    expect(result?.content).toContain("SUMMARY:Visita\\, persianas\r\n");
    expect(result?.content).toContain(
      "DESCRIPTION:Primera línea\\nSegunda\\; línea\r\n"
    );
  });
  it("uses cancellation with the same UID and no reminder", () => {
    const result = renderServiceVisitCalendar({
      ...input,
      method: "CANCEL",
      sequence: 4
    });
    expect(result?.content).toContain("METHOD:CANCEL\r\n");
    expect(result?.content).toContain(
      "UID:cita-synthetic@tanmax.ai\r\nSEQUENCE:4\r\n"
    );
    expect(result?.content).toContain("STATUS:CANCELLED\r\n");
    expect(result?.content).not.toContain("BEGIN:VALARM");
  });
  it("folds UTF-8 lines by octets and prevents injected properties", () => {
    const result = renderServiceVisitCalendar({
      ...input,
      title: `${"á".repeat(90)}\r\nATTENDEE:evil`
    });
    expect(result).not.toBeNull();
    const lines = result!.content.split("\r\n");
    expect(lines.every((line) => Buffer.byteLength(line, "utf8") <= 75)).toBe(
      true
    );
    expect(lines.filter((line) => line.startsWith("ATTENDEE")).length).toBe(1);
    expect(result!.content.replace(/\r\n /g, "")).toContain("\\nATTENDEE:evil");
  });
  it("rejects malformed mailboxes, invalid intervals and unsafe sequence values", () => {
    expect(
      renderServiceVisitCalendar({
        ...input,
        organizer: { ...input.organizer, email: "a@b.invalid\r\nX:evil" }
      })
    ).toBeNull();
    expect(
      renderServiceVisitCalendar({ ...input, endsAt: input.startsAt })
    ).toBeNull();
    expect(renderServiceVisitCalendar({ ...input, sequence: -1 })).toBeNull();
    expect(
      renderServiceVisitCalendar({ ...input, startsAt: "2027-01-04" })
    ).toBeNull();
    expect(
      renderServiceVisitCalendar({ ...input, title: "invalid\u0000text" })
    ).toBeNull();
  });
});
