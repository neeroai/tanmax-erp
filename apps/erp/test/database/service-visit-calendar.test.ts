// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { serviceVisitCalendar } from "../../../../packages/documents/src/email/serviceVisitCalendar";

describe("visit calendar invitations", () => {
  const visit = { uid: "visit-123@example.invalid", sequence: 4, method: "REQUEST", start: "2099-01-05T09:00:00-06:00",
    end: "2099-01-05T10:00:00-06:00", stamp: "2099-01-01T00:00:00Z", summary: "Visita, \"ABC\";\nNueva línea",
    description: "á".repeat(90), location: "Proyecto; Norte", organizerName: 'Empresa "Uno"',
    organizerEmail: "sender@example.invalid", attendeeEmail: "client@example.invalid", attendeeName: "Cliente" };
  it("creates an interoperable request, update and cancellation for one UID", () => {
    const created = serviceVisitCalendar(visit);
    const updated = serviceVisitCalendar({ ...visit, sequence: 5, start: "2099-01-06T09:00:00-06:00", end: "2099-01-06T10:00:00-06:00" });
    const cancelled = serviceVisitCalendar({ ...visit, sequence: 6, method: "CANCEL" });
    expect(created?.contentType).toBe("text/calendar; charset=utf-8; method=REQUEST");
    expect(created?.content).toContain("DTSTART:20990105T150000Z\r\nDTEND:20990105T160000Z");
    expect(created?.content).toContain("SUMMARY:Visita\\, \"ABC\"\\;\\nNueva línea");
    expect(created?.content).toContain('ORGANIZER;CN="Empresa ^\'Uno^\'":mailto:sender@example.invalid');
    expect(created?.content.split("\r\n").every((line) => new TextEncoder().encode(line).length <= 75)).toBe(true);
    for (const result of [created, updated, cancelled]) expect(result?.content).toContain("UID:visit-123@example.invalid");
    expect(updated?.content).toContain("SEQUENCE:5");
    expect(updated?.content).toContain("DTSTART:20990106T150000Z\r\nDTEND:20990106T160000Z");
    expect(cancelled?.contentType).toContain("method=CANCEL");
    expect(cancelled?.content).toContain("METHOD:CANCEL\r\n");
    expect(cancelled?.content).toContain("STATUS:CANCELLED");
  });
  it("refuses missing or inconsistent facts instead of inventing a duration or identity", () => {
    expect(serviceVisitCalendar({ ...visit, end: null })).toBeNull();
    expect(serviceVisitCalendar({ ...visit, end: visit.start })).toBeNull();
    expect(serviceVisitCalendar({ ...visit, uid: "visit\r\nINJECTED:1" })).toBeNull();
    expect(serviceVisitCalendar({ ...visit, organizerEmail: "not-an-email" })).toBeNull();
  });
});
