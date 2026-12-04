// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  type AgentMenu,
  type AgentOption,
  buttonsReply,
  hasMenu,
  isGreeting,
  linkFollowUp,
  linkReply,
  menuReply,
  nextStep,
  surveyAnswer,
  surveyReply,
  tappedOption
} from "./inbox-agent-options";

const option = (o: Partial<AgentOption>): AgentOption => ({
  id: "o1",
  title: "Cotizar",
  description: "Cotiza en línea",
  answer: "",
  url: null,
  instructions: "",
  isQuickReply: true,
  ...o
});
const menu = (m: Partial<AgentMenu> = {}): AgentMenu => ({
  menuMessage: "Selecciona una opción:",
  menuLabel: "Menú",
  nextStepMessage: "¿Qué más hacemos?",
  options: [
    option({}),
    option({ id: "o2", title: "Garantía", isQuickReply: false }),
    option({ id: "o3", title: "Pedido" })
  ],
  ...m
});

describe("menu", () => {
  it("lists at most ten options by id", () => {
    const many = Array.from({ length: 14 }, (_, n) =>
      option({ id: `x${n}`, title: `T${n}` })
    );
    const list = menuReply(menu({ options: many })).interactive as {
      action: { sections: { rows: { id: string }[] }[] };
    };
    expect(list.action.sections[0]?.rows).toHaveLength(10);
    expect(list.action.sections[0]?.rows[0]?.id).toBe("option:x0");
  });
  it("is off without options or text", () => {
    expect(hasMenu(menu({ options: [] }))).toBe(false);
    expect(hasMenu(menu({ menuMessage: " " }))).toBe(false);
  });
  it("a tap only counts for an option of the account", () => {
    expect(tappedOption("option:o2", menu().options)?.title).toBe("Garantía");
    expect(tappedOption("option:other", menu().options)).toBeNull();
    expect(tappedOption("survey:c1:Good", menu().options)).toBeNull();
  });
  it("a bare greeting is recognized, a request is not", () => {
    expect(isGreeting("¡Hola!")).toBe(true);
    expect(isGreeting("Buenos días")).toBe(true);
    expect(isGreeting("hola quiero cotizar")).toBe(false);
  });
});

describe("the buttons after a reply", () => {
  const s = { reply: "Con un paño seco.", handedOff: false, sent: false };
  it("offer two quick options and the menu", () => {
    const step = nextStep(menu(), { ...s, lastText: "" });
    expect(step?.text).toBe("¿Qué más hacemos?\n[Cotizar | Pedido | Menú]");
    const { buttons } = (
      step?.interactive as {
        action: { buttons: { reply: { id: string } }[] };
      }
    ).action;
    expect(buttons.map((x) => x.reply.id)).toEqual([
      "option:o1",
      "option:o3",
      "menu"
    ]);
  });
  it.each([
    ["a question", { reply: "¿Qué medida tiene?" }],
    ["a hand-over", { handedOff: true }],
    ["another message with buttons", { sent: true }],
    [
      "the same buttons",
      { lastText: "¿Qué más hacemos?\n[Cotizar | Pedido | Menú]" }
    ]
  ])("do not follow %s", (_, change) => {
    expect(nextStep(menu(), { ...s, lastText: "", ...change })).toBeNull();
  });
});

describe("links", () => {
  it("go as a link button with the answer", () => {
    const r = linkReply(
      option({ url: "https://x.example", answer: "Cotiza aquí:" })
    );
    expect(r?.text).toBe("Cotiza aquí:\nhttps://x.example");
    expect(r?.interactive).toMatchObject({ type: "cta_url" });
    expect(linkReply(option({}))).toBeNull();
  });
});

describe("survey", () => {
  it("reads back the score of its own buttons", () => {
    const { buttons } = (
      surveyReply("¿Cómo te atendimos?", "ic_1").interactive as {
        action: { buttons: { reply: { id: string } }[] };
      }
    ).action;
    expect(surveyAnswer(buttons[2]?.reply.id ?? null)).toEqual({
      conversationId: "ic_1",
      score: "Poor"
    });
  });
  it("ignores anything else", () => {
    expect(surveyAnswer("option:o1")).toBeNull();
    expect(surveyAnswer("survey:ic_1:Great")).toBeNull();
    expect(surveyAnswer(null)).toBeNull();
  });
});

it("the reminder repeats the link with its own text", () => {
  const link = linkReply(option({ url: "https://x.example" }));
  const again = linkFollowUp("¿Lo terminas?", {
    ...(link?.interactive as Record<string, unknown>)
  });
  expect(again).toMatchObject({
    text: "¿Lo terminas?",
    interactive: {
      type: "cta_url",
      body: { text: "¿Lo terminas?" },
      action: { parameters: { url: "https://x.example" } }
    }
  });
});

it("a button title is cut where WhatsApp cuts it", () => {
  const { buttons } = (
    buttonsReply("x", [{ id: "a", title: "Programar una instalación" }])
      .interactive as { action: { buttons: { reply: { title: string } }[] } }
  ).action;
  expect(buttons[0]?.reply.title).toHaveLength(20);
});
