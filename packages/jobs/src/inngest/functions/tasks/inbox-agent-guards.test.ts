// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  agentTakesBack,
  claimedActions,
  isAgentRateLimited,
  isMenuWord,
  isOptOutWord,
  MAX_COMPANY_TURNS_24H,
  MAX_TURNS_10M,
  MAX_TURNS_1H,
  reviewReply,
  sessionExpired,
  silenceReason
} from "./inbox-agent-guards";

// Mexico City is UTC-6 all year.
const at = (local: string) => `${local}:00-06:00`;
const now = at("2026-10-21T12:00");

describe("who the agent does not answer", () => {
  const base = {
    attendedBy: "Agent" as const,
    handoffAt: null,
    optOutAt: null,
    lastTeamAt: null,
    now
  };
  it("answers a chat it owns", () => {
    expect(silenceReason(base)).toBeNull();
  });
  it("stays silent while a person owns the chat", () => {
    expect(
      silenceReason({ ...base, attendedBy: "Person", handoffAt: now })
    ).toBe("person");
  });
  it("stays silent after an opt-out", () => {
    expect(silenceReason({ ...base, optOutAt: "2026-10-01T00:00:00Z" })).toBe(
      "opt-out"
    );
  });
  it("stays silent for 3 hours after the team wrote", () => {
    expect(silenceReason({ ...base, lastTeamAt: at("2026-10-21T10:00") })).toBe(
      "team-recent"
    );
    expect(
      silenceReason({ ...base, lastTeamAt: at("2026-10-21T08:59") })
    ).toBeNull();
  });
});

describe("a chat the team left goes back to the agent", () => {
  const base = { attendedBy: "Person" as const, now };
  it.each([
    ["59 minutes after the hand-over", "2026-10-21T11:01", null, false],
    ["1 hour after the hand-over", "2026-10-21T11:00", null, true],
    [
      "a reply from before the hand-over does not count",
      "2026-10-21T11:00",
      "2026-10-21T08:00",
      true
    ],
    [
      "2:59 after the team's reply",
      "2026-10-21T08:00",
      "2026-10-21T09:01",
      false
    ],
    [
      "3 hours after the team's reply",
      "2026-10-21T08:00",
      "2026-10-21T09:00",
      true
    ]
  ])("%s", (_name, handoff, team, expected) => {
    expect(
      agentTakesBack({
        ...base,
        handoffAt: at(handoff),
        lastTeamAt: team ? at(team) : null
      })
    ).toBe(expected);
  });
  it("never takes a chat that was a person's from the start", () => {
    expect(agentTakesBack({ ...base, handoffAt: null, lastTeamAt: null })).toBe(
      false
    );
    expect(
      agentTakesBack({
        ...base,
        handoffAt: null,
        lastTeamAt: at("2026-10-21T08:00")
      })
    ).toBe(false);
    expect(
      agentTakesBack({
        ...base,
        handoffAt: null,
        lastTeamAt: at("2026-10-21T11:30")
      })
    ).toBe(false);
  });
  it("is false for a chat the agent already owns", () => {
    expect(
      agentTakesBack({
        attendedBy: "Agent",
        handoffAt: null,
        lastTeamAt: null,
        now
      })
    ).toBe(false);
  });
});

describe("session", () => {
  it("ends after 3 hours without a customer message", () => {
    expect(sessionExpired(null, now)).toBe(true);
    expect(sessionExpired(at("2026-10-21T09:00"), now)).toBe(true);
    expect(sessionExpired(at("2026-10-21T09:01"), now)).toBe(false);
  });
});

describe("words answered without the model", () => {
  it.each(["menú", "Volver", "¡INICIO!", "menu principal"])(
    "%s is the menu",
    (w) => expect(isMenuWord(w)).toBe(true)
  );
  it.each(["baja", "STOP", "Darme de baja."])("%s is an opt-out", (w) =>
    expect(isOptOutWord(w)).toBe(true)
  );
  it("a sentence is neither", () => {
    expect(isMenuWord("quiero ver el menú de telas")).toBe(false);
    expect(isOptOutWord("la persiana se baja sola")).toBe(false);
  });
});

describe("rate limiting", () => {
  it("allows turns below all thresholds", () => {
    expect(
      isAgentRateLimited({
        turnsLast10m: MAX_TURNS_10M - 1,
        turnsLast1h: MAX_TURNS_1H - 1,
        companyTurnsLast24h: MAX_COMPANY_TURNS_24H - 1
      })
    ).toBeNull();
  });

  it("blocks per conversation at 10m or 1h caps", () => {
    expect(
      isAgentRateLimited({
        turnsLast10m: MAX_TURNS_10M,
        turnsLast1h: MAX_TURNS_10M,
        companyTurnsLast24h: 10
      })
    ).toBe("conversation");
    expect(
      isAgentRateLimited({
        turnsLast10m: 0,
        turnsLast1h: MAX_TURNS_1H,
        companyTurnsLast24h: 10
      })
    ).toBe("conversation");
  });

  it("blocks per company at 24h cap", () => {
    expect(
      isAgentRateLimited({
        turnsLast10m: 0,
        turnsLast1h: 0,
        companyTurnsLast24h: MAX_COMPANY_TURNS_24H
      })
    ).toBe("company");
  });
});

describe("what a reply may never say", () => {
  it.each([
    "Cuesta $1,200",
    "Son 500 pesos",
    "Total 200 EUR",
    "Son 50 euros",
    "Tienes 10% de descuento",
    "10% discount today",
    "5% off",
    "Más 16% IVA",
    "50% deposit",
    "Deposita a la CLABE 012180001234567890",
    "Cuenta 012180001234567890",
    "IBAN ES9121000418450200051332"
  ])("blocks money/bank detail: %s", (t) =>
    expect(reviewReply(t)).toEqual({ ok: false, reason: "money" })
  );

  it.each([
    "Tela 100% blackout",
    "Malla solar 5% apertura",
    "Poliéster 99.9% reciclado"
  ])("allows product spec percentage: %s", (t) =>
    expect(reviewReply(t)).toEqual({ ok: true })
  );

  it("a date no tool returned (Spanish and English)", () => {
    expect(reviewReply("Vamos el 24 de octubre")).toEqual({
      ok: false,
      reason: "date"
    });
    expect(reviewReply("Vamos el 24 de octubre", ["24 de octubre"])).toEqual({
      ok: true
    });
    expect(reviewReply("We can visit on October 24")).toEqual({
      ok: false,
      reason: "date"
    });
    expect(reviewReply("We can visit on October 24", ["October 24"])).toEqual({
      ok: true
    });
    expect(reviewReply("Available starting May 5th")).toEqual({
      ok: false,
      reason: "date"
    });
    expect(reviewReply("You may call us anytime")).toEqual({ ok: true });
  });

  it.each([
    "Tubo de 1/2 pulgada",
    "Perfil de 1/4",
    "Medida 3/4",
    "Tornillo 1/8",
    "3/8 de pulgada",
    "5/8",
    "7/8",
    "1/3 del rollo",
    "2/3"
  ])("allows fractional measurement: %s", (t) =>
    expect(reviewReply(t)).toEqual({ ok: true })
  );

  it.each([
    "Vamos el 3/4",
    "Queda para el 3/4",
    "See you on 3/4",
    "Fecha 3/4/2026"
  ])("blocks fraction used as date: %s", (t) =>
    expect(reviewReply(t)).toEqual({ ok: false, reason: "date" })
  );

  it("that something was approved or booked (Spanish and English)", () => {
    expect(reviewReply("Tu visita quedó agendada")).toEqual({
      ok: false,
      reason: "approval"
    });
    expect(reviewReply("Tu visita no está confirmada")).toEqual({ ok: true });
    expect(reviewReply("Your visit is confirmed")).toEqual({
      ok: false,
      reason: "approval"
    });
    expect(reviewReply("Your order has been approved")).toEqual({
      ok: false,
      reason: "approval"
    });
    expect(reviewReply("Your appointment was scheduled")).toEqual({
      ok: false,
      reason: "approval"
    });
    expect(reviewReply("Your visit is not confirmed")).toEqual({ ok: true });
  });
});

describe("a reply that claims an action", () => {
  it("is caught when no tool did it (Spanish and English)", () => {
    expect(claimedActions("Ya te transferí con un asesor", [])).toEqual([
      "transfer_to_person"
    ]);
    expect(claimedActions("Guardé tus datos", [])).toEqual(["save_contact"]);
    expect(claimedActions("I've saved your details", [])).toEqual([
      "save_contact"
    ]);
    expect(claimedActions("I've transferred you to an advisor", [])).toEqual([
      "transfer_to_person"
    ]);
    expect(claimedActions("I scheduled your appointment", [])).toEqual([
      "book_visit"
    ]);
    expect(claimedActions("I've sent you the link", [])).toEqual(["send_link"]);
  });
  it("passes when the tool ran", () => {
    expect(
      claimedActions("Ya te transferí con un asesor", ["transfer_to_person"])
    ).toEqual([]);
    expect(claimedActions("I've saved your details", ["save_contact"])).toEqual(
      []
    );
    expect(
      claimedActions("I've transferred you to an advisor", [
        "transfer_to_person"
      ])
    ).toEqual([]);
    expect(claimedActions("I've sent you the link", ["send_link"])).toEqual([]);
  });
});
