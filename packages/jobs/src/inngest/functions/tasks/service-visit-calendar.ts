// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Ported from Tanmax's lib/plataforma/correo/calendario.ts.
import { z } from "zod";

const email = z.email().max(254);
const instant = z.iso.datetime({ offset: true });
// CR, LF and tab are encoded or folded; other control bytes are invalid text.
const safeText = z
  .string()
  // oxlint-disable-next-line no-control-regex
  .refine((value) => !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value));
const event = z
  .strictObject({
    uid: safeText.pipe(z.string().min(1).max(1000)),
    sequence: z.number().int().min(0).max(2147483647),
    method: z.enum(["REQUEST", "CANCEL"]),
    startsAt: instant,
    endsAt: instant,
    stamp: instant,
    title: safeText.pipe(z.string().min(1).max(2000)),
    description: safeText.pipe(z.string().max(10000)),
    location: safeText.pipe(z.string().max(2000)).nullable(),
    organizer: z.strictObject({
      name: safeText.pipe(z.string().min(1).max(500)),
      email
    }),
    attendee: z.strictObject({
      name: safeText.pipe(z.string().max(500)).nullable(),
      email
    })
  })
  .refine((value) => Date.parse(value.endsAt) > Date.parse(value.startsAt));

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
  return new Date(value)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}
function fold(line: string) {
  const lines: string[] = [];
  let part = "",
    bytes = 0;
  for (const character of line) {
    const size = Buffer.byteLength(character, "utf8");
    if (bytes + size > 75) {
      lines.push(part);
      part = " ";
      bytes = 1;
    }
    part += character;
    bytes += size;
  }
  lines.push(part);
  return lines.join("\r\n");
}

/** Pure formatter: the caller must persist a stable UID, ordered sequence and
 * immutable envelope before attempting delivery. This does not send mail. */
export function renderServiceVisitCalendar(input: unknown) {
  const parsed = event.safeParse(input);
  if (!parsed.success) return null;
  const v = parsed.data;
  const attendeeName =
    v.attendee.name === null ? "" : `;CN=${parameter(v.attendee.name)}`;
  const lines = [
    "BEGIN:VCALENDAR",
    "PRODID:-//Tanmax//Citas//ES",
    "VERSION:2.0",
    "CALSCALE:GREGORIAN",
    `METHOD:${v.method}`,
    "BEGIN:VEVENT",
    `UID:${text(v.uid)}`,
    `SEQUENCE:${v.sequence}`,
    `DTSTAMP:${date(v.stamp)}`,
    `DTSTART:${date(v.startsAt)}`,
    `DTEND:${date(v.endsAt)}`,
    `SUMMARY:${text(v.title)}`,
    `DESCRIPTION:${text(v.description)}`,
    ...(v.location === null ? [] : [`LOCATION:${text(v.location)}`]),
    `ORGANIZER;CN=${parameter(v.organizer.name)}:mailto:${v.organizer.email}`,
    `ATTENDEE${attendeeName};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=FALSE:mailto:${v.attendee.email}`,
    `STATUS:${v.method === "REQUEST" ? "CONFIRMED" : "CANCELLED"}`,
    "TRANSP:OPAQUE",
    ...(v.method === "REQUEST"
      ? [
          "BEGIN:VALARM",
          "ACTION:DISPLAY",
          "DESCRIPTION:Recordatorio de visita",
          "TRIGGER:-PT1H",
          "END:VALARM"
        ]
      : []),
    "END:VEVENT",
    "END:VCALENDAR"
  ];
  return {
    filename: "invitacion.ics",
    contentType: `text/calendar; charset=utf-8; method=${v.method}`,
    content: `${lines.map(fold).join("\r\n")}\r\n`
  };
}
