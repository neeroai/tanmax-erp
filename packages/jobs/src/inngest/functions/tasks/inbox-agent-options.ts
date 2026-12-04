// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// The menu, the buttons after a reply, the link buttons and the survey: what goes
// to WhatsApp and what a tap means. Pure. Ids decide; titles are only shown.

export type AgentOption = {
  id: string;
  title: string;
  description: string;
  answer: string;
  url: string | null;
  instructions: string;
  isQuickReply: boolean;
  /** Offered when the customer sends a photo or a document. */
  isFileReply?: boolean;
};

export type AgentMenu = {
  menuMessage: string;
  menuLabel: string;
  nextStepMessage: string;
  /** Asked when a file arrives; empty = not asked. */
  fileMessage?: string;
  options: AgentOption[];
};

/** A message with buttons: what the thread shows and what WhatsApp gets. */
export type InteractiveReply = { text: string; interactive: object };

const OPTION_PREFIX = "option:";
export const MENU_REPLY_ID = "menu";
const MAX_ROWS = 10;
/** WhatsApp shows three buttons: two options and the menu. */
const MAX_QUICK = 2;
const MAX_BUTTONS = 3;
const GREETINGS = [
  "hola",
  "buenas",
  "buen dia",
  "buenos dias",
  "buenas tardes",
  "buenas noches",
  "hi",
  "hello"
];

export const hasMenu = (m: AgentMenu) =>
  m.options.length > 0 && m.menuMessage.trim() !== "" && m.menuLabel !== "";

export function isGreeting(text: string): boolean {
  const plain = text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L} ]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return GREETINGS.includes(plain);
}

/** The tapped option of this account, or null for a tap that is not one. */
export function tappedOption(
  replyOptionId: string | null,
  options: AgentOption[]
): AgentOption | null {
  if (!replyOptionId?.startsWith(OPTION_PREFIX)) return null;
  const id = replyOptionId.slice(OPTION_PREFIX.length);
  return options.find((o) => o.id === id) ?? null;
}

export function offered(titles: string[]): string {
  return `[${titles.join(" | ")}]`;
}

export function menuReply(m: AgentMenu): InteractiveReply {
  const rows = m.options.slice(0, MAX_ROWS);
  return {
    text: `${m.menuMessage.trim()}\n${offered(rows.map((o) => o.title))}`,
    interactive: {
      type: "list",
      body: { text: m.menuMessage.trim() },
      action: {
        button: m.menuLabel.slice(0, 20),
        sections: [
          {
            title: m.menuLabel.slice(0, 24),
            rows: rows.map((o) => ({
              id: `${OPTION_PREFIX}${o.id}`,
              title: o.title,
              ...(o.description ? { description: o.description } : {})
            }))
          }
        ]
      }
    }
  };
}

export function buttonsReply(
  body: string,
  buttons: { id: string; title: string }[]
): InteractiveReply {
  return {
    text: `${body}\n${offered(buttons.map((x) => x.title))}`,
    interactive: {
      type: "button",
      body: { text: body },
      action: {
        buttons: buttons.map((x) => ({
          type: "reply",
          reply: { id: x.id, title: x.title.slice(0, 20) }
        }))
      }
    }
  };
}

/** An option that only opens a page: its answer with the link as a button. */
export function linkReply(o: AgentOption): InteractiveReply | null {
  if (!o.url) return null;
  const body = o.answer.trim() || o.description.trim() || o.title;
  return {
    text: `${body}\n${o.url}`,
    interactive: {
      type: "cta_url",
      body: { text: body },
      action: {
        name: "cta_url",
        parameters: { display_text: o.title, url: o.url }
      }
    }
  };
}

/**
 * The buttons that follow a reply, or null: none after a question, a hand-over,
 * another message with buttons, or when the same ones were the last thing said.
 */
export function nextStep(
  m: AgentMenu,
  s: { reply: string; handedOff: boolean; sent: boolean; lastText: string }
): InteractiveReply | null {
  if (!hasMenu(m) || !m.nextStepMessage.trim()) return null;
  if (s.handedOff || s.sent) return null;
  if ((s.reply.trim().split("\n").at(-1) ?? "").includes("?")) return null;
  const step = buttonsReply(m.nextStepMessage.trim(), [
    ...m.options
      .filter((o) => o.isQuickReply)
      .slice(0, MAX_QUICK)
      .map((o) => ({ id: `${OPTION_PREFIX}${o.id}`, title: o.title })),
    { id: MENU_REPLY_ID, title: m.menuLabel }
  ]);
  return s.lastText.trim() === step.text ? null : step;
}

/** Asks what the file is, or null when the account does not ask. */
export function fileReply(m: AgentMenu): InteractiveReply | null {
  const choices = m.options.filter((o) => o.isFileReply).slice(0, MAX_BUTTONS);
  if (!m.fileMessage?.trim() || choices.length === 0) return null;
  return buttonsReply(
    m.fileMessage.trim(),
    choices.map((o) => ({ id: `${OPTION_PREFIX}${o.id}`, title: o.title }))
  );
}

export const HANDOFF_YES_ID = "handoff:yes";
export const HANDOFF_NO_ID = "handoff:no";

// deuda: button labels are Spanish only; a company with customers in another
// language needs them in inboxAgentProfile.
const YES_NO = { yes: "Sí, por favor", no: "No, sigo aquí" };
const SCORE_LABELS: Record<SurveyScore, string> = {
  Good: "Bien",
  Fair: "Regular",
  Poor: "Mal"
};

/** Asks before a person takes the chat. */
export function confirmHandoffReply(message: string): InteractiveReply {
  return buttonsReply(message.trim(), [
    { id: HANDOFF_YES_ID, title: YES_NO.yes },
    { id: HANDOFF_NO_ID, title: YES_NO.no }
  ]);
}

/** The same link again, with the reminder in place of its text. */
export function linkFollowUp(
  message: string,
  interactive: Record<string, unknown>
): InteractiveReply {
  return {
    text: message.trim(),
    interactive: { ...interactive, body: { text: message.trim() } }
  };
}

export const SURVEY_THANKS = "¡Gracias por tu respuesta!";

export type SurveyScore = "Good" | "Fair" | "Poor";
const SURVEY = /^survey:([A-Za-z0-9_-]+):(Good|Fair|Poor)$/;

export function surveyReply(
  message: string,
  conversationId: string
): InteractiveReply {
  return buttonsReply(
    message.trim(),
    (["Good", "Fair", "Poor"] as const).map((score) => ({
      id: `survey:${conversationId}:${score}`,
      title: SCORE_LABELS[score]
    }))
  );
}

export function surveyAnswer(
  replyOptionId: string | null
): { conversationId: string; score: SurveyScore } | null {
  const m = SURVEY.exec(replyOptionId ?? "");
  return m
    ? { conversationId: m[1] as string, score: m[2] as SurveyScore }
    : null;
}
