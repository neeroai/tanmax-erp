// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax v1: the discard request (COT-E3, COT-E11). The executive requests with
// a reason; the holder of «autoriza» decides elsewhere. The reason, author and
// time live in quote.customFields.descarte.

import { canTransition } from "./quotes.tanmax.estados";

export const DISCARD_REASON_REQUIRED =
  "A reason is required to request a discard.";

/** The fixed reasons of a discard, in the order shown (COT-E13). */
export const DISCARD_MOTIVES = [
  "Precio",
  "Tiempo de entrega",
  "Eligió a la competencia",
  "El cliente canceló el proyecto",
  "Sin respuesta del cliente",
  "Duplicada o capturada por error",
  "Otro"
] as const;

export type DiscardMotive = (typeof DISCARD_MOTIVES)[number];

const NOTE_SEPARATOR = ": ";

/** The stored reason: the fixed motive first, then the optional note. */
export function discardReason(motive: DiscardMotive, note: string): string {
  const trimmed = note.trim();
  return trimmed ? `${motive}${NOTE_SEPARATOR}${trimmed}` : motive;
}

/** The fixed motive of a stored reason, or null for one typed before the list. */
export function discardMotive(reason: string): DiscardMotive | null {
  return (
    DISCARD_MOTIVES.find(
      (motive) =>
        reason === motive || reason.startsWith(`${motive}${NOTE_SEPARATOR}`)
    ) ?? null
  );
}

/** The reason trimmed, or null when it is empty or not text. */
export function normalizeReason(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const reason = raw.trim();
  return reason === "" ? null : reason;
}

/** Why a status change is refused for lack of a reason, or null. */
export function discardRefusal(status: string, reason: unknown): string | null {
  return status === "Discard Requested" && normalizeReason(reason) === null
    ? DISCARD_REASON_REQUIRED
    : null;
}

/** A discard can be requested wherever the state machine allows it. */
export function isDiscardable(status: string): boolean {
  return canTransition(status, "Discard Requested");
}

export type Descarte = { motivo: string; por: string; en: string };

type CustomFields = Record<string, unknown>;

/** The quote's custom fields with the request added; the others stay. */
export function withDescarte(
  current: unknown,
  entry: { reason: string; by: string; at: string }
): CustomFields {
  const base =
    current && typeof current === "object" && !Array.isArray(current)
      ? (current as CustomFields)
      : {};
  return {
    ...base,
    descarte: { motivo: entry.reason, por: entry.by, en: entry.at }
  };
}

/** What the record shows, only while the quote is Discard Requested or Cancelled. */
export function readDescarte(
  customFields: unknown,
  status: string
): Descarte | null {
  if (status !== "Discard Requested" && status !== "Cancelled") return null;
  const raw = (customFields as CustomFields | null)?.descarte as
    | Partial<Descarte>
    | undefined;
  if (!raw || typeof raw !== "object") return null;
  if (typeof raw.motivo !== "string" || raw.motivo === "") return null;
  return {
    motivo: raw.motivo,
    por: typeof raw.por === "string" ? raw.por : "",
    en: typeof raw.en === "string" ? raw.en : ""
  };
}
