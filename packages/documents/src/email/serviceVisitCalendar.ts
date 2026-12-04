// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Calendar event data must be a verified, immutable visit snapshot. The caller
// supplies a stable UID and monotonically increasing revision for one visit.
import { parseAbsolute } from "@internationalized/date";
import { z } from "zod";

const inputSchema = z.strictObject({
  uid: z
    .string()
    .min(1)
    .max(200)
    .refine((s) => !/[\r\n]/.test(s)),
  sequence: z.number().int().min(0).max(2_147_483_647),
  method: z.enum(["REQUEST", "CANCEL"]),
  start: z.iso.datetime({ offset: true }),
  end: z.iso.datetime({ offset: true }),
  stamp: z.iso.datetime({ offset: true }),
  summary: z.string().min(1).max(500),
  description: z.string().max(10000),
  location: z.string().max(500).nullable(),
  organizerName: z.string().min(1).max(500),
  organizerEmail: z.email(),
  attendeeEmail: z.email(),
  attendeeName: z.string().max(500).nullable()
});

function text(value: string) {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}
function parameter(value: string) {
  return `"${value
    .replace(/\^/g, "^^")
    .replace(/\r\n|\r|\n/g, "^n")
    .replace(/"/g, "^'")}"`;
}
function date(value: string) {
  return parseAbsolute(value, "UTC")
    .toAbsoluteString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z");
}
/** RFC 5545 folds lines at 75 UTF-8 octets, counting continuation whitespace. */
function fold(value: string) {
  const encoder = new TextEncoder();
  const lines: string[] = [];
  let line = "",
    bytes = 0;
  for (const character of value) {
    const size = encoder.encode(character).length;
    if (bytes + size > 75) {
      lines.push(line);
      line = " ";
      bytes = 1;
    }
    line += character;
    bytes += size;
  }
  lines.push(line);
  return lines.join("\r\n");
}

export function serviceVisitCalendar(raw: unknown) {
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success) return null;
  const v = parsed.data;
  try {
    if (parseAbsolute(v.end, "UTC").compare(parseAbsolute(v.start, "UTC")) <= 0)
      return null;
    const attendee =
      v.attendeeName === null ? "" : `;CN=${parameter(v.attendeeName)}`;
    const lines = [
      "BEGIN:VCALENDAR",
      "PRODID:-//Carbon//Service Visit//EN",
      "VERSION:2.0",
      "CALSCALE:GREGORIAN",
      `METHOD:${v.method}`,
      "BEGIN:VEVENT",
      `UID:${text(v.uid)}`,
      `SEQUENCE:${v.sequence}`,
      `DTSTAMP:${date(v.stamp)}`,
      `DTSTART:${date(v.start)}`,
      `DTEND:${date(v.end)}`,
      `SUMMARY:${text(v.summary)}`,
      `DESCRIPTION:${text(v.description)}`,
      ...(v.location === null ? [] : [`LOCATION:${text(v.location)}`]),
      `ORGANIZER;CN=${parameter(v.organizerName)}:mailto:${v.organizerEmail}`,
      `ATTENDEE${attendee};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=FALSE:mailto:${v.attendeeEmail}`,
      `STATUS:${v.method === "REQUEST" ? "CONFIRMED" : "CANCELLED"}`,
      "TRANSP:OPAQUE",
      "END:VEVENT",
      "END:VCALENDAR"
    ];
    return {
      filename: "visit.ics",
      contentType: `text/calendar; charset=utf-8; method=${v.method}`,
      content: `${lines.map(fold).join("\r\n")}\r\n`
    };
  } catch {
    return null;
  }
}
