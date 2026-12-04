// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import { validator } from "@carbon/form";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import { ticketForm } from "~/modules/inbox/inbox.models";
import { readUploads } from "~/modules/inbox/inbox.service";
import { parseStagedFiles } from "~/modules/inbox/inbox.utils";

/** One write of the ticket panel, chosen by `intent`: each is a single service call. */
export async function action(args: ActionFunctionArgs) {
  const { api } = await authorize(args.request, {
    "inbox.conversations": "Edit"
  });
  const { conversationId } = args.params;
  if (!conversationId) throw new Error("Could not find conversationId");
  const input = await validator(ticketForm).request(args);
  if ("invalid" in input) return input.invalid;
  const form = input.data;
  const conversationIds = [conversationId];
  const caseId = form.caseId ?? "";

  switch (form.intent) {
    case "take":
      return api.inbox.takeConversations({ conversationIds });
    case "assign":
      return api.inbox.assignConversations({
        conversationIds,
        assignee: form.assignee ?? ""
      });
    case "close":
      return api.inbox.closeConversations({ conversationIds });
    case "reopen":
      return api.inbox.reopenConversation({ conversationId });
    case "proposeClose":
      return api.inbox.proposeCloseConversation({
        conversationId,
        note: form.note ?? ""
      });
    case "returnClose":
      return api.inbox.returnCloseConversation({
        conversationId,
        reason: form.reason
      });
    case "setFollowUp":
      return api.inbox.setConversationFollowUp({
        conversationId,
        followUpDate: form.followUpDate ?? ""
      });
    case "clearFollowUp":
      return api.inbox.clearConversationFollowUp({ conversationId });
    case "transfer": {
      const stagedFiles = parseStagedFiles(form.stagedFiles);
      if (!stagedFiles) {
        return data(
          { success: false, message: "The staged files are not valid" },
          { status: 400 }
        );
      }
      return api.inbox.transferConversation({
        conversationId,
        assignee: form.assignee ?? "",
        note: form.note ?? "",
        followUpDate: form.followUpDate,
        files: await readUploads(form.files),
        stagedFiles
      });
    }
    case "setCaseStatus":
      return api.inbox.setConversationCaseStatus({
        conversationId,
        caseId,
        status: form.status ?? "Team",
        closeNote: form.note,
        returnInDays: form.returnInDays
      });
    case "setAttendedBy":
      return api.inbox.setConversationAttendedBy({
        conversationId,
        attendedBy: form.attendedBy ?? "Person"
      });
    case "setCounterparty":
      return api.inbox.setConversationCounterparty({
        conversationId,
        counterparty: form.counterparty ?? null
      });
    case "notSpam":
      return api.inbox.markConversationsNotSpam({ conversationIds });
    case "setCaseType":
      return api.inbox.setConversationCaseType({
        conversationId,
        caseId,
        caseTypeId: form.caseTypeId ?? null
      });
    case "setNextStep":
      return api.inbox.setConversationCaseFields({
        conversationId,
        caseId,
        nextStep: form.nextStep?.trim() || null
      });
    case "setMissing":
      return api.inbox.setConversationCaseFields({
        conversationId,
        caseId,
        missing: (form.missing ?? "")
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean)
      });
    case "linkCustomer":
      return api.inbox.linkConversationCustomer({
        conversationId,
        customerId: form.customerId ?? null
      });
    case "openCase":
      return api.inbox.openConversationCase({
        conversationId,
        caseTypeId: form.caseTypeId,
        title: form.title ?? ""
      });
    case "discardCase":
      return api.inbox.discardConversationCase({
        conversationId,
        caseId,
        reason: form.reason ?? ""
      });
    case "mergeCase":
      return api.inbox.mergeConversationCase({
        conversationId,
        caseId,
        intoCaseId: form.intoCaseId ?? ""
      });
    case "deleteNote":
      return api.inbox.deleteConversationNote({
        conversationId,
        noteId: form.noteId ?? ""
      });
    case "setQuote":
      return api.inbox.setConversationCaseFields({
        conversationId,
        caseId,
        quoteId: form.quoteId ?? null
      });
    case "clearQuote":
      return api.inbox.setConversationCaseFields({
        conversationId,
        caseId,
        quoteId: null
      });
    case "setSalesOrder":
      return api.inbox.setConversationCaseFields({
        conversationId,
        caseId,
        salesOrderId: form.salesOrderId ?? null
      });
    case "clearSalesOrder":
      return api.inbox.setConversationCaseFields({
        conversationId,
        caseId,
        salesOrderId: null
      });
    case "markUnread":
      return api.inbox.markConversationUnread({ conversationId });
  }
}
