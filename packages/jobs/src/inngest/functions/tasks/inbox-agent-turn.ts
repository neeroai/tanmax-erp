// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// One turn of the WhatsApp agent: what it answers to one customer message. The
// database and the model come in as arguments, so every rule is tested without them.

import {
  agentTakesBack,
  claimedActions,
  isMenuWord,
  isOptOutWord,
  reviewReply,
  sessionExpired,
  silenceReason
} from "./inbox-agent-guards";
import {
  type AgentMenu,
  type AgentOption,
  confirmHandoffReply,
  fileReply,
  HANDOFF_YES_ID,
  hasMenu,
  isGreeting,
  linkReply,
  MENU_REPLY_ID,
  menuReply,
  nextStep,
  tappedOption
} from "./inbox-agent-options";
import { UNTRUSTED_RULE, untrusted } from "./inbox-ai-prompts";

export type AgentProfile = {
  instructions: string;
  consentMessage: string;
  handoffMessage: string;
  outOfHoursMessage: string;
  resumeMessage: string;
  fallbackMessage: string;
  errorMessage: string;
  optOutMessage: string;
  canHandOff: boolean;
  /** Empty: hands over without asking first. */
  confirmHandoffMessage?: string;
};

export type AgentTurnInput = {
  now: string;
  /** The message's text, or its voice note's transcript. */
  text: string;
  history?: { from: "customer" | "agent" | "team"; text: string }[];
  attendedBy: "Person" | "Agent";
  handoffAt: string | null;
  lastTeamAt: string | null;
  previousInboundAt: string | null;
  hasNewerInbound: boolean;
  windowOpen: boolean;
  withinHours: boolean;
  contact: { optOutAt: string | null; consentSentAt: string | null };
  profile: AgentProfile;
  /** The id of the tapped button or list row. */
  replyOptionId?: string | null;
  /** The message carries a photo or a PDF. */
  sentFile?: boolean;
  menu?: AgentMenu;
};

export type ContactData = {
  name?: string;
  organization?: string;
  email?: string;
  city?: string;
};

export type AgentStore = {
  /** Person → Agent, only if the chat is still as it was read. */
  takeBack(): Promise<boolean>;
  handOff(reason: string): Promise<boolean>;
  saveContact(data: ContactData): Promise<void>;
  optOut(): Promise<void>;
  consentSent(): Promise<void>;
  searchKnowledge(question: string): Promise<{ title: string; body: string }[]>;
};

export type AgentTools = {
  search_knowledge(i: { question: string }): Promise<unknown>;
  save_contact(i: ContactData): Promise<unknown>;
  transfer_to_person?(i: { reason: string }): Promise<unknown>;
  /** Only when an option of the account has a link. */
  send_link?(i: { option: string }): Promise<unknown>;
};

export type AgentModel = (
  p: { system: string; prompt: string },
  tools: AgentTools
) => Promise<{ text: string; inputTokens: number; outputTokens: number }>;

export type AgentTurnResult = {
  status: "Replied" | "Silent";
  reason: string | null;
  replies: string[];
  /** Same positions as `replies`: what WhatsApp gets instead of plain text, or null. */
  interactive?: (object | null)[];
  tools: string[];
  inputTokens: number;
  outputTokens: number;
};

const NEVER = `Never give prices, discounts, percentages, dates or bank details. Never say something was approved, booked or confirmed. Never invent a link. Answer product and service questions only with what search_knowledge returns; when it returns nothing, say the question was noted and the team will answer in this chat. Write short chat messages in the customer's language, one question at a time.`;

export function agentPrompt(
  i: AgentTurnInput,
  option: AgentOption | null = null
): {
  system: string;
  prompt: string;
} {
  const history = (i.history ?? [])
    .map((h) =>
      h.from === "customer"
        ? `customer: ${untrusted(h.text)}`
        : `${h.from === "team" ? "a person of the team" : "you"}: ${h.text}`
    )
    .join("\n");
  return {
    system: [
      i.profile.instructions,
      NEVER,
      i.profile.canHandOff
        ? "Call transfer_to_person only when the customer explicitly asks for a person; never offer it."
        : "Only you answer this chat: there is nobody to hand it over to.",
      ...(option
        ? [
            `The customer tapped the option "${option.title}". ${option.instructions || option.description}`
          ]
        : []),
      ...(links(i.menu).length
        ? [
            `Links you can send with send_link, by option: ${links(i.menu)
              .map((o) => o.title)
              .join(", ")}.`
          ]
        : []),
      UNTRUSTED_RULE
    ].join("\n\n"),
    prompt: `${history ? `Earlier messages:\n${history}\n\n` : ""}Now: ${i.now}\nInside business hours: ${i.withinHours ? "yes" : "no"}\nAnswer this customer message:\n${untrusted(i.text.trim() || "[The customer sent a file without text]")}`
  };
}

const retryRule = (claimed: string[]) =>
  `Your last answer said you had done something (${claimed.join(", ")}) that did not happen. Do it with its tool now, or answer without saying you did it.`;

const links = (menu: AgentMenu | undefined) =>
  (menu?.options ?? []).filter((o) => o.url);

const sameTitle = (a: string, b: string) =>
  a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

const silent = (reason: string): AgentTurnResult => ({
  status: "Silent",
  reason,
  replies: [],
  tools: [],
  inputTokens: 0,
  outputTokens: 0
});

/** Throws when the model fails; the caller retries the turn. */
export async function runAgentTurn(
  i: AgentTurnInput,
  store: AgentStore,
  model: AgentModel
): Promise<AgentTurnResult> {
  if (i.hasNewerInbound) return silent("newer-message");
  if (!i.windowOpen) return silent("window-closed");
  const reason = silenceReason({
    attendedBy: i.attendedBy,
    handoffAt: i.handoffAt,
    optOutAt: i.contact.optOutAt,
    lastTeamAt: i.lastTeamAt,
    now: i.now
  });
  if (reason) return silent(reason);

  const { profile, menu } = i;
  const replies: string[] = [];
  const interactive: (object | null)[] = [];
  const say = (text: string, buttons: object | null = null) => {
    if (!text.trim()) return;
    replies.push(text.trim());
    interactive.push(buttons);
  };
  const done = (tools: string[], inputTokens = 0, outputTokens = 0) => ({
    status: "Replied" as const,
    reason: null,
    replies,
    ...(interactive.some(Boolean) ? { interactive } : {}),
    tools,
    inputTokens,
    outputTokens
  });
  const sayMenu = () => {
    if (!menu) return;
    const list = menuReply(menu);
    say(list.text, list.interactive);
  };
  const askFile = menu && i.sentFile ? fileReply(menu) : null;
  /** The buttons after the last thing said, when they apply. */
  const offerNext = (reply: string, isHandedOff = false) => {
    if (!menu || !reply) return;
    if (askFile && !isHandedOff && !interactive.some(Boolean)) {
      say(askFile.text, askFile.interactive);
      return;
    }
    const lastText = (i.history ?? []).findLast(
      (h) => h.from !== "customer"
    )?.text;
    const step = nextStep(menu, {
      reply,
      handedOff: isHandedOff,
      sent: interactive.some(Boolean),
      lastText: lastText ?? ""
    });
    if (step) say(step.text, step.interactive);
  };

  if (agentTakesBack(i)) {
    // A person may have written since the read: they keep the chat.
    if (!(await store.takeBack())) return silent("person");
    say(profile.resumeMessage);
  }
  if (isOptOutWord(i.text)) {
    await store.optOut();
    say(profile.optOutMessage);
    return done([]);
  }
  const owesConsent =
    !i.contact.consentSentAt && profile.consentMessage.trim() !== "";
  if (owesConsent) say(profile.consentMessage);

  const tap = i.replyOptionId ?? null;
  if (tap === HANDOFF_YES_ID && profile.canHandOff) {
    if (!(await store.handOff("The customer confirmed")))
      return silent("person");
    say(i.withinHours ? profile.handoffMessage : profile.outOfHoursMessage);
    if (owesConsent) await store.consentSent();
    return done(["transfer_to_person"]);
  }
  const option = menu ? tappedOption(tap, menu.options) : null;
  const wantsMenu =
    !!menu &&
    hasMenu(menu) &&
    (tap === MENU_REPLY_ID ||
      isMenuWord(i.text) ||
      (isGreeting(i.text) && sessionExpired(i.previousInboundAt, i.now)));
  const optionLink = option ? linkReply(option) : null;
  if (wantsMenu || optionLink || option?.answer.trim()) {
    if (wantsMenu) sayMenu();
    else if (optionLink) say(optionLink.text, optionLink.interactive);
    else if (option) {
      say(option.answer);
      offerNext(option.answer);
    }
    if (owesConsent) await store.consentSent();
    return done(optionLink && !wantsMenu ? ["send_link"] : []);
  }

  if (askFile && !i.text.trim()) {
    say(askFile.text, askFile.interactive);
    if (owesConsent) await store.consentSent();
    return done([]);
  }

  const ran: string[] = [];
  let handedOff = false;
  let askedHandoff = false;
  const tools: AgentTools = {
    async search_knowledge({ question }) {
      ran.push("search_knowledge");
      return store.searchKnowledge(question);
    },
    async save_contact(data) {
      await store.saveContact(data);
      ran.push("save_contact");
      return { saved: true };
    },
    ...(profile.canHandOff
      ? {
          async transfer_to_person({ reason: why }: { reason: string }) {
            if (profile.confirmHandoffMessage?.trim()) {
              const ask = confirmHandoffReply(profile.confirmHandoffMessage);
              if (!replies.includes(ask.text)) say(ask.text, ask.interactive);
              askedHandoff = true;
              return { transferred: false, askedTheCustomer: true };
            }
            handedOff = await store.handOff(why);
            if (handedOff) ran.push("transfer_to_person");
            return { transferred: handedOff };
          }
        }
      : {}),
    ...(links(menu).length
      ? {
          async send_link({ option: title }: { option: string }) {
            const chosen = links(menu).find((o) => sameTitle(o.title, title));
            const link = chosen ? linkReply(chosen) : null;
            if (!link)
              return {
                sent: false,
                options: links(menu).map((o) => o.title)
              };
            if (!replies.includes(link.text)) {
              say(link.text, link.interactive);
              ran.push("send_link");
            }
            return { sent: true };
          }
        }
      : {})
  };

  let out: Awaited<ReturnType<AgentModel>>;
  try {
    out = await model(agentPrompt(i, option), tools);
  } catch (error) {
    // The chat already moved: a retry would find a person and tell the customer nothing.
    if (!handedOff) throw error;
    out = { text: "", inputTokens: 0, outputTokens: 0 };
  }
  // It says it did something no tool did: one more try, with the claim named.
  const unbacked =
    handedOff || askedHandoff || ran.includes("send_link")
      ? []
      : claimedActions(out.text, ran);
  if (unbacked.length > 0) {
    const first = out;
    const p = agentPrompt(i, option);
    try {
      const second = await model(
        { ...p, system: `${p.system}\n\n${retryRule(unbacked)}` },
        tools
      );
      out = {
        text: second.text,
        inputTokens: first.inputTokens + second.inputTokens,
        outputTokens: first.outputTokens + second.outputTokens
      };
    } catch {
      // The first answer stays, and the guard below replaces it.
    }
  }
  // Only now: a turn that failed before this point still owes the notice.
  if (owesConsent) await store.consentSent();
  if (handedOff) {
    say(i.withinHours ? profile.handoffMessage : profile.outOfHoursMessage);
    return done(ran, out.inputTokens, out.outputTokens);
  }
  const text = out.text.trim();
  // The customer answers with the buttons: nothing else is said.
  if (askedHandoff) return done(ran, out.inputTokens, out.outputTokens);
  // The link already answers: what the model adds is not sent.
  if (ran.includes("send_link"))
    return done(ran, out.inputTokens, out.outputTokens);
  const safe =
    text && reviewReply(text).ok && claimedActions(text, ran).length === 0;
  const reply = safe ? text : profile.fallbackMessage;
  say(reply);
  offerNext(reply);
  return done(ran, out.inputTokens, out.outputTokens);
}
