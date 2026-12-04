// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// What code enforces on the WhatsApp agent, whatever the model says: when it
// stays silent, and what a reply may never carry. Pure; instants are ISO strings.

import { parseAbsolute } from "@internationalized/date";

/** Hours after a team message during which the agent stays out. */
export const TEAM_QUIET_HOURS = 3;
/** Hours a handed-over chat waits for the team's first answer. */
export const HANDOFF_WAIT_HOURS = 1;
/** Hours without a customer message that end the agent's session. */
export const SESSION_HOURS = 3;

function hoursPassed(since: string, now: string, hours: number): boolean {
  return (
    parseAbsolute(since, "UTC")
      .add({ hours })
      .compare(parseAbsolute(now, "UTC")) <= 0
  );
}

export type ChatOwner = {
  attendedBy: "Person" | "Agent";
  handoffAt: string | null;
  lastTeamAt: string | null;
  now: string;
};

/** A person owns the chat but left it: 1 h with no answer, or 3 h after their last message. */
export function agentTakesBack(c: ChatOwner): boolean {
  if (c.attendedBy !== "Person" || c.handoffAt === null) return false;
  const answered =
    c.lastTeamAt !== null &&
    parseAbsolute(c.lastTeamAt, "UTC").compare(
      parseAbsolute(c.handoffAt, "UTC")
    ) >= 0;
  if (answered)
    return hoursPassed(c.lastTeamAt as string, c.now, TEAM_QUIET_HOURS);
  return hoursPassed(c.handoffAt, c.now, HANDOFF_WAIT_HOURS);
}

export const MAX_TURNS_10M = 6;
export const MAX_TURNS_1H = 15;
export const MAX_COMPANY_TURNS_24H = 500;

export type RateLimitCounts = {
  turnsLast10m: number;
  turnsLast1h: number;
  companyTurnsLast24h: number;
};

export type RateLimitReason = "conversation" | "company";

/** Stops runaway bot loops (per chat) and daily spend spikes (per company). */
export function isAgentRateLimited(
  counts: RateLimitCounts
): RateLimitReason | null {
  if (
    counts.turnsLast10m >= MAX_TURNS_10M ||
    counts.turnsLast1h >= MAX_TURNS_1H
  ) {
    return "conversation";
  }
  if (counts.companyTurnsLast24h >= MAX_COMPANY_TURNS_24H) {
    return "company";
  }
  return null;
}

export type SilenceReason = "person" | "opt-out" | "team-recent";

export function silenceReason(
  c: ChatOwner & { optOutAt: string | null }
): SilenceReason | null {
  if (c.attendedBy === "Person" && !agentTakesBack(c)) return "person";
  if (c.optOutAt) return "opt-out";
  if (c.lastTeamAt && !hoursPassed(c.lastTeamAt, c.now, TEAM_QUIET_HOURS))
    return "team-recent";
  return null;
}

export function sessionExpired(
  previousInboundAt: string | null,
  now: string
): boolean {
  return (
    !previousInboundAt || hoursPassed(previousInboundAt, now, SESSION_HOURS)
  );
}

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isMenuWord(text: string): boolean {
  return [
    "menu",
    "volver",
    "inicio",
    "menu principal",
    "ayuda",
    "help"
  ].includes(normalize(text));
}

export function isOptOutWord(text: string): boolean {
  return ["baja", "stop", "darme de baja"].includes(normalize(text));
}

const MONEY =
  /([$€]\s?\d)|\b(mxn|usd|eur|pesos|dolares|dólares|euros|clabe|iban)\b|\b\d{18}\b|\b\d+(?:[.,]\d+)?\s?%\s*(?:de\s+)?(?:descuento|off|anticipo|enganche|iva|comisi[oó]n|inter[eé]s|discount|deposit|tax)\b/i;
const MONTHS =
  "enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre|january|february|march|april|may|june|july|august|september|october|november|december";
const DATE = new RegExp(
  `\\b\\d{1,2}\\s+de\\s+(${MONTHS})\\b|\\b(${MONTHS})\\s+\\d{1,2}(?:st|nd|rd|th)?\\b|\\b\\d{1,2}[/-]\\d{1,2}(?<year>[/-]\\d{2,4})?\\b`,
  "gi"
);
const SMALL_FRACTIONS = new Set([
  "1/2",
  "1/4",
  "3/4",
  "1/8",
  "3/8",
  "5/8",
  "7/8",
  "1/3",
  "2/3"
]);
const DATE_PREFIX = /(?:^|[^\p{L}])(?:el|para\s+el|del|on)\s+$/iu;
const APPROVAL =
  /(?<![\p{L}])(?:(?<!no )(qued[oó]|queda|est[aá]|fue|ya est[aá]) (aprobad|autorizad|confirmad|agendad|programad)[oa]s?|(?<!not )(?:is|was|has been|have been|are|were|it's|it is|already)(?:\s+(?:now|already))?\s+(?:approved|authori[sz]ed|confirmed|booked|scheduled))(?![\p{L}])/iu;

export type ReplyReview =
  | { ok: true }
  | { ok: false; reason: "money" | "date" | "approval" };

/** `allowedDates`: dates exactly as a tool of this turn wrote them. */
export function reviewReply(
  text: string,
  allowedDates: readonly string[] = []
): ReplyReview {
  if (MONEY.test(text)) return { ok: false, reason: "money" };
  if (APPROVAL.test(text)) return { ok: false, reason: "approval" };
  const allowed = new Set(allowedDates.map(normalize));
  for (const m of text.matchAll(DATE)) {
    const raw = m[0];
    // Small fractions like "3/4" are measurements unless paired with a year or a date preposition.
    if (
      SMALL_FRACTIONS.has(raw) &&
      !m.groups?.year &&
      !DATE_PREFIX.test(text.slice(0, m.index ?? 0))
    ) {
      continue;
    }
    if (!allowed.has(normalize(raw))) return { ok: false, reason: "date" };
  }
  return { ok: true };
}

// `\b` does not read «é» as a letter, so word edges are Unicode lookarounds.
const claim = (p: string) => new RegExp(`(?<![\\p{L}])${p}(?![\\p{L}])`, "iu");

const CLAIMS: { pattern: RegExp; tool: string }[] = [
  {
    pattern: claim(
      "(?:(registr[eé]|guard[eé]) (tus|los) datos|(?:i(?:'ve| have)?\\s+)?(?:saved|recorded|registered|stored)\\s+(?:your|the)\\s+(?:details|info|information|contact(?:\\s+info(?:rmation)?)?|data))"
    ),
    tool: "save_contact"
  },
  {
    pattern: claim(
      "(?:te (transfer[ií]|pas[eé])|ya te conect[eé]|(?:i(?:'ve| have| am|'m)?\\s+)?(?:transferred|connected|handed(?:\\s+you)?\\s+over|transferring|connecting|passing)\\s+(?:you\\s+)?(?:to|with)\\s+(?:an?\\s+(?:agent|advisor|person|human|representative)|someone|the\\s+team)|(?:i(?:'ve| have)?\\s+)?(?:transferred|connected|handed\\s+over)\\s+you)"
    ),
    tool: "transfer_to_person"
  },
  // No tool of this agent books a visit or sends a link, so claiming one is always wrong.
  {
    pattern: claim(
      "(?:(agend[eé]|program[eé]|reserv[eé]|cancel[eé] (tu|la) cita)|(?:i(?:'ve| have)?\\s+)?(?:booked|scheduled|reserved|cancell?ed)\\s+(?:your|the|an)\\s+(?:visit|appointment|meeting|call))"
    ),
    tool: "book_visit"
  },
  {
    pattern: claim(
      "(?:te (envi[eé]|mand[eé]|comparto) (el |tu )?(enlace|link|liga)|(?:i(?:'ve| have)?\\s+)?(?:sent|shared|sending|sharing)\\s+(?:you\\s+)?(?:the|your|a)\\s+link)"
    ),
    tool: "send_link"
  }
];

/** Tools a reply claims to have used that did not run this turn. Empty = consistent. */
export function claimedActions(
  text: string,
  toolsRun: readonly string[]
): string[] {
  return CLAIMS.filter(
    (c) => c.pattern.test(text) && !toolsRun.includes(c.tool)
  ).map((c) => c.tool);
}
