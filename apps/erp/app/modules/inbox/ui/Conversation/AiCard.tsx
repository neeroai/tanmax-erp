// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useAction } from "@carbon/query";
import { Button, toast } from "@carbon/react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useRef, useState } from "react";
import { LuSparkles } from "react-icons/lu";
import { path } from "~/utils/path";
import {
  canClose,
  cardEmailTo,
  type InboxCardAction,
  parseAiCard,
  isChatChannel
} from "../../inbox.utils";
import type { InboxCase } from "../../types";
import type { ComposerDraft } from "./Composer";
import PromptDialog from "./PromptDialog";
import { type ConversationData, isActiveCase } from "./types";
import { useTicketAction } from "./useTicketAction";

const UNDO_MS = 8000;

/**
 * What the AI proposes for a case: the summary, what is pending and the actions
 * it suggests, the recommended one first. Nothing happens until a person
 * clicks; an email only opens the composer with the text.
 */
export default function AiCard({
  data,
  selected,
  onDraft
}: {
  data: ConversationData;
  /** The panel's case. The card stays mounted when it changes, so a case it closed still offers its undo. */
  selected: InboxCase | null;
  onDraft: (draft: ComposerDraft) => void;
}) {
  const { t } = useLingui();
  const { conversation, cases, messages, settings, viewer } = data;
  const [closing, setClosing] = useState(false);
  const [correcting, setCorrecting] = useState(false);
  const card = parseAiCard(selected?.aiCard ?? null);
  const undo = useTicketAction(conversation.id);
  // The case as it was when the action was clicked; by the answer it has changed.
  const before = useRef<Pick<InboxCase, "id" | "status" | "closeNote"> | null>(
    null
  );
  const action = useTicketAction(conversation.id, {
    onSuccess: () => {
      setClosing(false);
      const was = before.current;
      toast.success(
        t`Done`,
        was
          ? {
              duration: UNDO_MS,
              action: {
                label: t`Undo`,
                onClick: () =>
                  undo.submit("setCaseStatus", {
                    caseId: was.id,
                    status: was.status,
                    note: was.closeNote
                  })
              }
            }
          : undefined
      );
    }
  });
  const merge = useTicketAction(conversation.id);
  const step = useTicketAction(conversation.id);
  const note = useAction({ onSuccess: () => setCorrecting(false) });
  if (!card || !selected) return null;

  const current = selected;
  const usable = viewer.canWrite && isActiveCase(current);
  const siblings = cases.filter((c) => isActiveCase(c) && c.id !== current.id);
  const addNote = (body: string) => {
    const form = new FormData();
    form.set("body", body);
    form.set("caseId", current.id);
    note.submit(form, {
      method: "post",
      action: path.to.inboxConversationNote(conversation.id),
      encType: "multipart/form-data"
    });
  };

  function available(a: InboxCardAction): boolean {
    switch (a.kind) {
      case "customer_email":
        return (
          isChatChannel(conversation.channel) ||
          (conversation.channel === "Email" &&
            cardEmailTo(a.to, messages, settings.teamDomains) !== null)
        );
      case "wait_customer":
        return current.status !== "Waiting";
      case "propose_close":
        return current.status !== "Ready";
      case "close":
        return canClose(viewer, conversation, settings);
      case "merge_cases":
        return siblings.length === 1;
      case "internal_task":
        return true;
      default:
        return false;
    }
  }

  function run(a: InboxCardAction) {
    before.current = {
      id: current.id,
      status: current.status,
      closeNote: current.closeNote
    };
    switch (a.kind) {
      case "customer_email": {
        const to = cardEmailTo(a.to, messages, settings.teamDomains);
        onDraft({
          tab: "reply",
          text: a.body,
          ...(conversation.channel === "Email" && to ? { to: [to] } : {}),
          ...(a.subject ? { subject: a.subject } : {})
        });
        return;
      }
      case "internal_task":
        addNote([a.label, a.body].filter(Boolean).join("\n\n"));
        step.submit("setNextStep", { caseId: current.id, nextStep: a.label });
        return;
      case "wait_customer":
        action.submit("setCaseStatus", {
          caseId: current.id,
          status: "Waiting",
          returnInDays: a.returnInDays > 0 ? String(a.returnInDays) : undefined
        });
        return;
      case "propose_close":
        setClosing(true);
        return;
      case "close":
        action.submit("setCaseStatus", {
          caseId: current.id,
          status: "Closed"
        });
        return;
      case "merge_cases":
        if (siblings[0]) {
          merge.submit("mergeCase", {
            caseId: current.id,
            intoCaseId: siblings[0].id
          });
        }
        return;
    }
  }

  const actions = usable
    ? card.actions
        .filter(available)
        .sort((a, b) => Number(b.vote) - Number(a.vote))
    : [];

  return (
    <section
      aria-label={t`AI proposal`}
      className="mb-3 space-y-2 rounded-lg bg-muted/50 p-3 text-sm"
    >
      <h3 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <LuSparkles aria-hidden />
        <Trans>AI proposal</Trans>
      </h3>
      <p className="whitespace-pre-wrap break-words">{card.proposal}</p>
      {card.quote && (
        <blockquote className="border-l-2 pl-2 text-muted-foreground">
          “{card.quote.text}”
          <span className="block text-xs">{card.quote.from}</span>
        </blockquote>
      )}
      {card.alerts.length > 0 && (
        <ul className="list-disc pl-4 text-destructive">
          {card.alerts.map((alert) => (
            <li key={alert}>{alert}</li>
          ))}
        </ul>
      )}
      {card.pending.items.length > 0 && (
        <div>
          <p className="font-medium">{card.pending.title || t`Pending`}</p>
          <ul className="list-disc pl-4">
            {card.pending.items.map((item) => (
              <li key={`${item.text}-${item.state}`}>
                {item.text}
                {item.detail && (
                  <span className="text-muted-foreground">
                    {" "}
                    · {item.detail}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {(card.history.length > 0 || card.unknown) && (
        <details>
          <summary className="cursor-pointer text-muted-foreground">
            <Trans>What happened</Trans>
          </summary>
          <ul className="mt-1 space-y-0.5">
            {card.history.map((h) => (
              <li key={`${h.date}-${h.text}`}>
                <span className="text-muted-foreground">{h.date}</span> {h.text}
              </li>
            ))}
          </ul>
          {card.unknown && (
            <p className="mt-1 text-muted-foreground">
              <Trans>Not known: {card.unknown}</Trans>
            </p>
          )}
        </details>
      )}
      {actions.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {actions.map((a, i) => (
            <div key={`${a.kind}-${a.label}`}>
              <Button
                size="sm"
                variant={i === 0 && a.vote ? "primary" : "secondary"}
                className="h-auto min-h-8 w-full justify-start whitespace-normal py-1.5 text-left"
                isDisabled={
                  action.isPending || note.isPending || merge.isPending
                }
                onClick={() => run(a)}
              >
                {a.label}
              </Button>
              {a.effect && (
                <p className="px-1 text-xs text-muted-foreground">{a.effect}</p>
              )}
            </div>
          ))}
        </div>
      )}
      {viewer.canWrite && (
        <Button size="sm" variant="ghost" onClick={() => setCorrecting(true)}>
          <Trans>This is not right</Trans>
        </Button>
      )}
      <PromptDialog
        open={closing}
        title={t`Ready to close`}
        label={t`What was delivered?`}
        submitLabel={t`Mark as ready`}
        min={3}
        max={500}
        isPending={action.isPending}
        onClose={() => setClosing(false)}
        onSubmit={(text) =>
          action.submit("setCaseStatus", {
            caseId: current.id,
            status: "Ready",
            note: text
          })
        }
      />
      <PromptDialog
        open={correcting}
        title={t`What did the AI get wrong?`}
        description={t`It stays as an internal note and the AI reads it next time.`}
        label={t`Correction`}
        submitLabel={t`Save`}
        min={3}
        max={500}
        isPending={note.isPending}
        onClose={() => setCorrecting(false)}
        onSubmit={(text) => addNote(`IA: ${text}`)}
      />
    </section>
  );
}
