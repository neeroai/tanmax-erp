// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { defineServiceFn } from "@carbon/api/service-fn.server";
import { trigger } from "@carbon/jobs";
import { getLogger } from "@carbon/logger";
import * as models from "./inbox.models";
import * as service from "./inbox.service";
import { unwrapResult as unwrap } from "./inbox.service";

const logger = getLogger("erp", "inbox");

const READ = { "inbox.conversations": "View" } as const;
const WRITE = { "inbox.conversations": "Edit" } as const;
const SETTINGS = { "inbox.settings": "Edit" } as const;

// Reads

/** List the conversations of a view, grouped, with the total of each group. */
export const listConversations = defineServiceFn({
  input: models.listConversationsValidator,
  permission: READ,
  async run(ctx, input) {
    if (input.view === "direction" && !ctx.can({ "inbox.direction": "View" })) {
      return ctx.error("forbidden", "The Direction view is for authorizers");
    }
    return unwrap(
      ctx,
      await service.listConversations(
        ctx.asSystem.pg,
        ctx.company.id,
        ctx.auditUserId,
        input
      )
    );
  }
});

/** The count of every view of the inbox. */
export const getInboxViewCounts = defineServiceFn({
  input: models.emptyValidator,
  permission: READ,
  async run(ctx) {
    return unwrap(
      ctx,
      await service.viewCounts(ctx.asSystem.pg, ctx.company.id, ctx.auditUserId)
    );
  }
});

/** One conversation with its messages, notes, events, cases and attachments. */
export const getConversation = defineServiceFn({
  input: models.conversationIdValidator,
  permission: READ,
  async run(ctx, { conversationId }) {
    return unwrap(
      ctx,
      await service.getConversation(
        ctx.asCaller.supabase,
        ctx.asSystem.pg,
        ctx.company.id,
        conversationId
      )
    );
  }
});

/** The company's inbox settings (the defaults while none is saved). */
export const getInboxSettings = defineServiceFn({
  input: models.emptyValidator,
  permission: { anyOf: models.inboxModuleGate("View") },
  async run(ctx) {
    return unwrap(
      ctx,
      await service.getInboxSettings(ctx.asCaller.supabase, ctx.company.id)
    );
  }
});

/** The case types a case can be filed under. */
export const listInboxCaseTypes = defineServiceFn({
  input: models.emptyValidator,
  permission: { anyOf: models.inboxModuleGate("View") },
  async run(ctx) {
    return unwrap(
      ctx,
      await service.listCaseTypes(ctx.asCaller.supabase, ctx.company.id)
    );
  }
});

/** The mailboxes and numbers the inbox receives on. */
export const listInboxAccounts = defineServiceFn({
  input: models.emptyValidator,
  permission: { anyOf: models.inboxModuleGate("View") },
  async run(ctx) {
    return unwrap(
      ctx,
      await service.listAccounts(ctx.asCaller.supabase, ctx.company.id)
    );
  }
});

/** The company's active employees, for assigning a ticket. */
export const listInboxTeam = defineServiceFn({
  input: models.emptyValidator,
  permission: { anyOf: models.inboxModuleGate("View") },
  async run(ctx) {
    return unwrap(
      ctx,
      await service.listTeam(ctx.asCaller.supabase, ctx.company.id)
    );
  }
});

/** The company's holidays, which the response clock skips. */
export const listInboxHolidays = defineServiceFn({
  input: models.emptyValidator,
  permission: { "inbox.settings": "View" },
  async run(ctx) {
    return unwrap(
      ctx,
      await service.listHolidays(ctx.asCaller.supabase, ctx.company.id)
    );
  }
});

/** The caller's own signature. */
export const getInboxSignature = defineServiceFn({
  input: models.emptyValidator,
  permission: READ,
  async run(ctx) {
    return unwrap(
      ctx,
      await service.getSignature(
        ctx.asCaller.supabase,
        ctx.company.id,
        ctx.auditUserId
      )
    );
  }
});

/** The Direction view: tickets proposed for closing or overdue, for authorizers. */
export const listDirectionConversations = defineServiceFn({
  input: models.listConversationsValidator.omit({ view: true }),
  permission: { "inbox.direction": "View" },
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.listConversations(
        ctx.asSystem.pg,
        ctx.company.id,
        ctx.auditUserId,
        { ...input, view: "direction" }
      )
    );
  }
});

// Ticket writes

/** Give open conversations to an employee. */
export const assignConversations = defineServiceFn({
  input: models.assignConversationsValidator,
  permission: WRITE,
  async run(ctx, { conversationIds, assignee }) {
    const result = await service.assignConversations(ctx.asSystem.pg, {
      ...service.whoOf(ctx),
      ids: conversationIds,
      assignee
    });
    if (!result.error)
      await service.notifyMoved(ctx, "assigned", result.data.moved);
    return unwrap(ctx, result);
  }
});

/** Take open conversations for yourself. */
export const takeConversations = defineServiceFn({
  input: models.takeConversationsValidator,
  permission: WRITE,
  async run(ctx, { conversationIds }) {
    const result = await service.takeConversations(ctx.asSystem.pg, {
      ...service.whoOf(ctx),
      ids: conversationIds
    });
    return unwrap(ctx, result);
  }
});

/**
 * Close open conversations.
 *
 * @remarks
 * Refused for a conversation the caller may not close: when the company keeps
 * closing to authorizers, only inbox.direction at Edit closes, plus the
 * assignee of an internal ticket.
 */
export const closeConversations = defineServiceFn({
  input: models.closeConversationsValidator,
  permission: WRITE,
  async run(ctx, { conversationIds }) {
    const settings = await service.getInboxSettings(
      ctx.asCaller.supabase,
      ctx.company.id
    );
    if (settings.error) {
      return ctx.error(
        "internal",
        "Failed to read the settings",
        settings.error
      );
    }
    const result = await service.closeConversations(ctx.asSystem.pg, {
      ...service.whoOf(ctx),
      ids: conversationIds,
      actor: service.actorOf(ctx),
      settings: settings.data
    });
    if (result.data && result.data.moved.length === 0) {
      return ctx.error("forbidden", "You may not close these conversations");
    }
    return unwrap(ctx, result);
  }
});

/** Reopen a closed conversation. */
export const reopenConversation = defineServiceFn({
  input: models.reopenConversationValidator,
  permission: WRITE,
  async run(ctx, { conversationId }) {
    return unwrap(
      ctx,
      await service.reopenConversation(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        conversationId
      })
    );
  }
});

/** Propose closing a conversation, with the reason (3 to 500 characters). */
export const proposeCloseConversation = defineServiceFn({
  input: models.proposeCloseValidator,
  permission: WRITE,
  async run(ctx, input) {
    const result = await service.proposeClose(ctx.asSystem.pg, {
      ...service.whoOf(ctx),
      ...input
    });
    if (!result.error)
      await service.notifyMoved(ctx, "closeProposed", result.data.moved);
    return unwrap(ctx, result);
  }
});

/** Send a close proposal back to the team. */
export const returnCloseConversation = defineServiceFn({
  input: models.returnCloseValidator,
  permission: WRITE,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.returnClose(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        ...input,
        isAuthorizer: ctx.can({ "inbox.direction": "Edit" })
      })
    );
  }
});

/** Mark conversations as spam. */
export const markConversationsSpam = defineServiceFn({
  input: models.markSpamValidator,
  permission: WRITE,
  async run(ctx, { conversationIds }) {
    return unwrap(
      ctx,
      await service.markSpam(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        ids: conversationIds
      })
    );
  }
});

/** Take conversations out of spam or of the notices. */
export const markConversationsNotSpam = defineServiceFn({
  input: models.notSpamValidator,
  permission: WRITE,
  async run(ctx, { conversationIds }) {
    return unwrap(
      ctx,
      await service.notSpam(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        ids: conversationIds
      })
    );
  }
});

/** Undo an assign or a take: each ticket goes back to who had it, unless someone moved it since. */
export const restoreConversationAssignees = defineServiceFn({
  input: models.restoreAssigneesValidator,
  permission: WRITE,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.restoreAssignees(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        ...input
      })
    );
  }
});

/** Mark conversations as read by the caller. */
export const markConversationsRead = defineServiceFn({
  input: models.markReadValidator,
  permission: READ,
  async run(ctx, { conversationIds }) {
    return unwrap(
      ctx,
      await service.markRead(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        ids: conversationIds
      })
    );
  }
});

/** Set the follow-up day of a conversation. */
export const setConversationFollowUp = defineServiceFn({
  input: models.setFollowUpValidator,
  permission: WRITE,
  async run(ctx, { conversationId, followUpDate }) {
    return unwrap(
      ctx,
      await service.setFollowUp(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        conversationId,
        followUpDate,
        actor: service.actorOf(ctx),
        isAuthorizer: service.authorizerLookup(ctx.company.id)
      })
    );
  }
});

/** Clear the follow-up day of a conversation. */
export const clearConversationFollowUp = defineServiceFn({
  input: models.clearFollowUpValidator,
  permission: WRITE,
  async run(ctx, { conversationId }) {
    return unwrap(
      ctx,
      await service.setFollowUp(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        conversationId,
        followUpDate: null,
        actor: service.actorOf(ctx),
        isAuthorizer: service.authorizerLookup(ctx.company.id)
      })
    );
  }
});

/** Transfer a conversation to another employee, with an optional note. */
export const transferConversation = defineServiceFn({
  input: models.transferValidator,
  permission: WRITE,
  async run(ctx, input) {
    if (
      input.followUpDate &&
      !(await service.mayMoveFollowUp(ctx.asSystem.pg, {
        companyId: ctx.company.id,
        conversationId: input.conversationId,
        actor: service.actorOf(ctx),
        isAuthorizer: service.authorizerLookup(ctx.company.id)
      }))
    ) {
      return ctx.error("forbidden", "You may not move this follow-up day");
    }
    const result = await service.transfer(
      ctx.asSystem.pg,
      { ...service.whoOf(ctx), ...input },
      ctx.asSystem.supabase
    );
    if (!result.error)
      await service.notifyMoved(ctx, "assigned", result.data.moved);
    return unwrap(ctx, result);
  }
});

/** Say whether a person or the agent attends a conversation. */
export const setConversationAttendedBy = defineServiceFn({
  input: models.setAttendedByValidator,
  permission: WRITE,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.setAttendedBy(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        ...input
      })
    );
  }
});

/** Say who the conversation is with: customer, supplier, internal or a system. */
export const setConversationCounterparty = defineServiceFn({
  input: models.setCounterpartyValidator,
  permission: WRITE,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.setCounterparty(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        ...input
      })
    );
  }
});

/** Link a conversation to a customer, or unlink it. */
export const linkConversationCustomer = defineServiceFn({
  input: models.linkCustomerValidator,
  permission: WRITE,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.linkCustomer(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        ...input
      })
    );
  }
});

/** Find quotes or sales orders of this company by their readable id, to link to a case. */
export const searchInboxLinkDocuments = defineServiceFn({
  input: models.searchLinkDocumentsValidator,
  permission: WRITE,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.searchLinkDocuments(ctx.asSystem.pg, {
        companyId: ctx.company.id,
        ...input
      })
    );
  }
});

/** The approved WhatsApp templates of the number a conversation is on, read from the gateway. */
export const listInboxWhatsappTemplates = defineServiceFn({
  input: models.conversationIdValidator,
  permission: WRITE,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.listWhatsappTemplates(
        ctx.asSystem.pg,
        { companyId: ctx.company.id, conversationId: input.conversationId },
        service.whatsappGateway()
      )
    );
  }
});

/** Add an internal note to a conversation or one of its cases. */
export const addConversationNote = defineServiceFn({
  input: models.addNoteValidator,
  permission: WRITE,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.addNote(ctx.asSystem.pg, ctx.asSystem.supabase, {
        ...service.whoOf(ctx),
        ...input
      })
    );
  }
});

// Cases

/** Open a case on a conversation. */
export const openConversationCase = defineServiceFn({
  input: models.openCaseValidator,
  permission: WRITE,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.openCase(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        ...input
      })
    );
  }
});

/** Set the type of a case; the caller confirms it. */
export const setConversationCaseType = defineServiceFn({
  input: models.setCaseTypeValidator,
  permission: WRITE,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.setCaseType(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        ...input
      })
    );
  }
});

/** Move a case to another status. */
export const setConversationCaseStatus = defineServiceFn({
  input: models.setCaseStatusValidator,
  permission: WRITE,
  async run(ctx, input) {
    const settings = await service.getInboxSettings(
      ctx.asCaller.supabase,
      ctx.company.id
    );
    if (settings.error) {
      return ctx.error(
        "internal",
        "Failed to read the settings",
        settings.error
      );
    }
    return unwrap(
      ctx,
      await service.setCaseStatus(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        ...input,
        actor: service.actorOf(ctx),
        settings: settings.data
      })
    );
  }
});

/** The other conversations of the same contact (same email or phone), newest first. */
export const listContactConversations = defineServiceFn({
  input: models.conversationIdValidator,
  permission: READ,
  async run(ctx, { conversationId }) {
    return unwrap(
      ctx,
      await service.listContactConversations(ctx.asSystem.pg, {
        companyId: ctx.company.id,
        conversationId
      })
    );
  }
});

/** A reply drafted by the AI for a person to review. It is never sent by itself. */
export const draftConversationReply = defineServiceFn({
  input: models.conversationIdValidator,
  permission: WRITE,
  async run(ctx, { conversationId }) {
    return unwrap(
      ctx,
      await service.draftReply(ctx.asSystem.pg, {
        companyId: ctx.company.id,
        conversationId
      })
    );
  }
});

/** Edit the next step, what is missing, and the quote or order of a case. */
export const setConversationCaseFields = defineServiceFn({
  input: models.setCaseFieldsValidator,
  permission: WRITE,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.setCaseFields(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        ...input
      })
    );
  }
});

/** Discard a case, with the reason. */
export const discardConversationCase = defineServiceFn({
  input: models.discardCaseValidator,
  permission: WRITE,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.discardCase(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        ...input
      })
    );
  }
});

/** Merge a case into another; its messages and notes follow. */
export const mergeConversationCase = defineServiceFn({
  input: models.mergeCaseValidator,
  permission: WRITE,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.mergeCase(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        ...input
      })
    );
  }
});

/** Create an internal ticket: for whom, what, by when, and the detail. */
export const createInternalTicket = defineServiceFn({
  input: models.createInternalTicketValidator,
  permission: WRITE,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.createInternalTicket(
        ctx.asSystem.pg,
        ctx.asSystem.supabase,
        {
          ...service.whoOf(ctx),
          ...input
        }
      )
    );
  }
});

// Settings

/** Save the inbox settings: hours, who closes, the default assignee. */
export const upsertInboxSettings = defineServiceFn({
  input: models.upsertInboxSettingsValidator,
  permission: SETTINGS,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.upsertInboxSettings(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        values: input,
        isAuthorizer: service.authorizerLookup(ctx.company.id)
      })
    );
  }
});

/** Add a holiday the response clock skips. */
export const addInboxHoliday = defineServiceFn({
  input: models.addHolidayValidator,
  permission: SETTINGS,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.addHoliday(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        ...input
      })
    );
  }
});

/** Remove a holiday. */
export const removeInboxHoliday = defineServiceFn({
  input: models.removeHolidayValidator,
  permission: SETTINGS,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.removeHoliday(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        ...input
      })
    );
  }
});

/** Create or edit a mailbox or number the inbox receives on. */
export const upsertInboxAccount = defineServiceFn({
  input: models.upsertAccountValidator,
  permission: SETTINGS,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.upsertAccount(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        values: input
      })
    );
  }
});

/** Delete a mailbox or number. */
export const deleteInboxAccount = defineServiceFn({
  input: models.deleteAccountValidator,
  permission: { "inbox.settings": "Full" },
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.deleteAccount(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        ...input
      })
    );
  }
});

/** Create or edit a case type. */
export const upsertInboxCaseType = defineServiceFn({
  input: models.upsertCaseTypeValidator,
  permission: SETTINGS,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.upsertCaseType(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        values: input,
        isAuthorizer: service.authorizerLookup(ctx.company.id)
      })
    );
  }
});

/** Delete a case type. */
export const deleteInboxCaseType = defineServiceFn({
  input: models.deleteCaseTypeValidator,
  permission: { "inbox.settings": "Full" },
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.deleteCaseType(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        ...input
      })
    );
  }
});

/** Save the caller's own signature. */
export const upsertInboxSignature = defineServiceFn({
  input: models.upsertSignatureValidator,
  permission: WRITE,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.upsertSignature(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        ...input
      })
    );
  }
});

// The conversation page

/**
 * Reply to a conversation: the reply is written as Scheduled and leaves after
 * the undo window. `variant` also closes the conversation (when the caller may)
 * or proposes closing it with a note.
 *
 * @remarks
 * WhatsApp free text is refused once the 24 hour window is closed; send an
 * approved template then. The files together stay within 20 MB.
 */
export const sendConversationReply = defineServiceFn({
  input: models.sendReplyValidator,
  permission: WRITE,
  async run(ctx, input) {
    const settings = await service.getInboxSettings(
      ctx.asCaller.supabase,
      ctx.company.id
    );
    if (settings.error) {
      return ctx.error(
        "internal",
        "Failed to read the settings",
        settings.error
      );
    }
    const sent = await service.sendReply(
      ctx.asSystem.pg,
      ctx.asSystem.supabase,
      {
        ...service.whoOf(ctx),
        input,
        actor: service.actorOf(ctx),
        settings: settings.data
      }
    );
    if (sent.error) return unwrap(ctx, sent);
    // After the commit: the job waits the undo window, then sends.
    // A failed trigger leaves the reply Scheduled: `inbox-send-sweep` starts it.
    try {
      await trigger(
        "inbox-send",
        {
          companyId: ctx.company.id,
          messageId: sent.data.messageId,
          ...(input.template ? { template: input.template } : {})
        },
        { id: sent.data.messageId }
      );
    } catch (error) {
      logger.error("Could not start the send of a reply; the sweep will", {
        messageId: sent.data.messageId,
        error
      });
    }
    return unwrap(ctx, sent);
  }
});

/**
 * Forward files of a conversation by email as a NEW email conversation on the
 * default email account (the sender job picks the channel from the
 * conversation, so a WhatsApp one cannot send email).
 *
 * @remarks
 * The files are copied, not moved. Every id must belong to a message of
 * `conversationId`; the files together stay within 20 MB.
 */
export const forwardConversationFiles = defineServiceFn({
  input: models.forwardFilesValidator,
  permission: WRITE,
  async run(ctx, input) {
    const sent = await service.forwardConversationFiles(
      ctx.asSystem.pg,
      ctx.asSystem.supabase,
      { ...service.whoOf(ctx), ...input }
    );
    if (sent.error) return unwrap(ctx, sent);
    try {
      await trigger(
        "inbox-send",
        { companyId: ctx.company.id, messageId: sent.data.messageId },
        { id: sent.data.messageId }
      );
    } catch (error) {
      logger.error("Could not start the send of a forward; the sweep will", {
        messageId: sent.data.messageId,
        error
      });
    }
    return unwrap(ctx, sent);
  }
});

/** Cancel a reply that has not left yet (inside its undo window). */
export const undoConversationReply = defineServiceFn({
  input: models.undoReplyValidator,
  permission: WRITE,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.undoReply(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        ...input
      })
    );
  }
});

/** Delete an internal note; only its author may. */
export const deleteConversationNote = defineServiceFn({
  input: models.deleteNoteValidator,
  permission: WRITE,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.deleteNote(ctx.asSystem.pg, ctx.asSystem.supabase, {
        ...service.whoOf(ctx),
        ...input
      })
    );
  }
});

/** Mark a conversation unread for the caller. */
export const markConversationUnread = defineServiceFn({
  input: models.markUnreadValidator,
  permission: READ,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.markUnread(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        ...input
      })
    );
  }
});

/** The HTML of one message, for the sandboxed frame. */
export const getConversationMessageHtml = defineServiceFn({
  input: models.messageHtmlValidator,
  permission: READ,
  async run(ctx, { conversationId, messageId }) {
    const result = await service.getMessageHtml(
      ctx.asCaller.supabase,
      ctx.asSystem.supabase,
      ctx.company.id,
      conversationId,
      messageId
    );
    if (!result.error && !result.data) {
      return ctx.error("notFound", "Message not found");
    }
    return unwrap(ctx, result);
  }
});

/** A short-lived link to an attachment of a conversation. */
export const getConversationAttachmentUrl = defineServiceFn({
  input: models.attachmentUrlValidator,
  permission: READ,
  async run(ctx, { conversationId, attachmentId }) {
    const result = await service.getAttachmentUrl(
      ctx.asCaller.supabase,
      ctx.asSystem.supabase,
      ctx.company.id,
      conversationId,
      attachmentId
    );
    if (!result.error && !result.data) {
      return ctx.error("notFound", "Attachment not found");
    }
    return unwrap(ctx, result);
  }
});

/** What the conversation page needs of the caller: write access, direction level, who set the follow-up. */
export const getInboxViewerRights = defineServiceFn({
  input: models.conversationIdValidator,
  permission: READ,
  async run(ctx, { conversationId }) {
    return unwrap(
      ctx,
      await service.getViewerRights(ctx.asSystem.pg, ctx, conversationId)
    );
  }
});

// The chat agent

/** What the agent says on each chat account. */
export const listInboxAgentProfiles = defineServiceFn({
  input: models.emptyValidator,
  permission: { "inbox.settings": "View" },
  async run(ctx) {
    return unwrap(
      ctx,
      await service.listAgentProfiles(ctx.asCaller.supabase, ctx.company.id)
    );
  }
});

/** The approved answers the agent may use. */
export const listInboxKnowledge = defineServiceFn({
  input: models.emptyValidator,
  permission: { "inbox.settings": "View" },
  async run(ctx) {
    return unwrap(
      ctx,
      await service.listKnowledge(ctx.asCaller.supabase, ctx.company.id)
    );
  }
});

/** The menu options of the agent, by account. */
export const listInboxAgentOptions = defineServiceFn({
  input: models.emptyValidator,
  permission: { "inbox.settings": "View" },
  async run(ctx) {
    return unwrap(
      ctx,
      await service.listAgentOptions(ctx.asCaller.supabase, ctx.company.id)
    );
  }
});

/** Create or edit a menu option of the agent. */
export const saveInboxAgentOption = defineServiceFn({
  input: models.saveAgentOptionValidator,
  permission: SETTINGS,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.saveAgentOption(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        values: input
      })
    );
  }
});

/** Delete a menu option of the agent. */
export const deleteInboxAgentOption = defineServiceFn({
  input: models.deleteAgentOptionValidator,
  permission: { "inbox.settings": "Full" },
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.deleteAgentOption(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        ...input
      })
    );
  }
});

/** Save what the agent says on one chat account. */
export const saveInboxAgentProfile = defineServiceFn({
  input: models.saveAgentProfileValidator,
  permission: SETTINGS,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.saveAgentProfile(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        values: input
      })
    );
  }
});

/** Create or edit an approved answer. */
export const saveInboxKnowledge = defineServiceFn({
  input: models.saveKnowledgeValidator,
  permission: SETTINGS,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.saveKnowledge(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        values: input
      })
    );
  }
});

/** Delete an approved answer. */
export const deleteInboxKnowledge = defineServiceFn({
  input: models.deleteKnowledgeValidator,
  permission: { "inbox.settings": "Full" },
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.deleteKnowledge(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        ...input
      })
    );
  }
});

// Reports

/** Closed, discarded and merged cases, with filters and paging. */
export const listInboxHistory = defineServiceFn({
  input: models.listInboxHistoryValidator,
  permission: READ,
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.listHistory(ctx.asSystem.pg, ctx.company.id, {
        q: input.q ?? "",
        state: input.state ?? "",
        caseTypeId: input.caseTypeId ?? "",
        owner: input.owner ?? "",
        from: input.from ?? "",
        to: input.to ?? "",
        page: input.page
      })
    );
  }
});

/** First-response and close times by channel and by owner, in business hours. */
export const getInboxResponseTimes = defineServiceFn({
  input: models.responseTimesValidator,
  permission: { anyOf: models.inboxReportsGate("View") },
  async run(ctx, { period }) {
    return unwrap(
      ctx,
      await service.responseTimesReport(ctx.asSystem.pg, ctx.company.id, period)
    );
  }
});

/** How often a person kept the case type the AI chose. */
export const getInboxAiAccuracy = defineServiceFn({
  input: models.aiAccuracyValidator,
  permission: { anyOf: models.inboxReportsGate("View") },
  async run(ctx, { days }) {
    return unwrap(
      ctx,
      await service.aiAccuracyReport(ctx.asSystem.pg, ctx.company.id, days)
    );
  }
});

/** The default owner of each case type, with its volume of the last 30 days. */
export const listInboxAssignmentRules = defineServiceFn({
  input: models.emptyValidator,
  permission: { anyOf: models.inboxReportsGate("View") },
  async run(ctx) {
    return unwrap(
      ctx,
      await service.listAssignmentRules(ctx.asSystem.pg, ctx.company.id)
    );
  }
});

/** Set the default owner of several case types at once; it applies to new conversations only. */
export const saveInboxAssignmentRules = defineServiceFn({
  input: models.assignmentRulesValidator,
  permission: { anyOf: models.inboxReportsGate("Edit") },
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.saveAssignmentRules(ctx.asSystem.pg, {
        ...service.whoOf(ctx),
        ...input,
        isAuthorizer: service.authorizerLookup(ctx.company.id)
      })
    );
  }
});
