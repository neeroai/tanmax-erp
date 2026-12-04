// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { GateLevel } from "@carbon/database/access";
import { z } from "zod";
import { zfd } from "zod-form-data";

export const inboxChannels = [
  "Email",
  "WhatsApp",
  "Instagram",
  "Messenger",
  "Internal"
] as const;
export const inboxTabs = ["Open", "Closed", "All"] as const;
export const inboxOrders = [
  "lastActivity",
  "created",
  "waitingSince",
  "followUp"
] as const;
export const inboxGroups = ["overdue", "team", "customer", "proposed"] as const;
export const inboxAttendedByValues = ["Person", "Agent"] as const;
export const inboxCounterparties = [
  "Customer",
  "Supplier",
  "Internal",
  "System"
] as const;
export const inboxCaseStatuses = [
  "Team",
  "Waiting",
  "Ready",
  "Closed",
  "Discarded"
] as const;

const id = z.string().min(1);
/** A form's required text: an empty field arrives as undefined, so the message covers both. */
const required = (max: number, message: string) =>
  zfd.text(z.string({ error: message }).trim().min(1, message).max(max));
const ids = z.array(id).min(1).max(500);
const isoDay = z
  .string({ error: "Choose a date" })
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const time = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, "Use HH:MM");

/** The note a close proposal carries: 3 to 500 characters once trimmed. */
export const closeProposalNote = z
  .string()
  .trim()
  .min(3, "Say why in at least 3 characters")
  .max(500, "At most 500 characters");

// Reads

export const listConversationsValidator = z.object({
  view: z.string().default("mine"),
  tab: z.enum(inboxTabs).default("Open"),
  channel: z.enum(inboxChannels).optional(),
  order: z.enum(inboxOrders).default("lastActivity"),
  search: z.string().max(200).optional(),
  group: z.enum(inboxGroups).optional(),
  limit: z.number().int().min(1).max(200).default(50),
  offset: z.number().int().min(0).default(0)
});

export const conversationIdValidator = z.object({ conversationId: id });

// Ticket writes

export const assignConversationsValidator = z.object({
  conversationIds: ids,
  assignee: id
});

export const takeConversationsValidator = z.object({ conversationIds: ids });

export const closeConversationsValidator = z.object({ conversationIds: ids });

export const reopenConversationValidator = conversationIdValidator;

export const proposeCloseValidator = z.object({
  conversationId: id,
  note: closeProposalNote
});

export const returnCloseValidator = z.object({
  conversationId: id,
  reason: z.string().trim().max(500).optional()
});

export const markSpamValidator = z.object({ conversationIds: ids });

export const notSpamValidator = z.object({ conversationIds: ids });

/** Undo of an assign or a take: who had each ticket, while it is still `from`'s. */
export const restoreAssigneesValidator = z.object({
  from: id,
  moves: z
    .array(z.object({ conversationId: id, assignee: id.nullable() }))
    .min(1)
    .max(200)
});

export const markReadValidator = z.object({ conversationIds: ids });

export const setFollowUpValidator = z.object({
  conversationId: id,
  followUpDate: isoDay
});

export const clearFollowUpValidator = conversationIdValidator;

/** A file a reply, a note or a new ticket carries, read by the route from the form. */
export const replyFileValidator = z.object({
  name: z.string().min(1).max(255),
  contentType: z.string().max(200).nullable(),
  data: z.instanceof(Uint8Array)
});

/** A large file the browser put in the staging bucket; the service reads it back, checks the path and removes it. */
export const stagedFileValidator = z.object({
  path: z.string().min(1).max(400),
  name: z.string().min(1).max(255),
  contentType: z.string().max(200).nullable()
});

export const transferValidator = z.object({
  conversationId: id,
  assignee: id,
  /** Why it changes hands: the new assignee reads it as a note. */
  note: z.string().trim().min(3, "Write the reason").max(2000),
  followUpDate: isoDay.optional(),
  files: z.array(replyFileValidator).max(20).default([]),
  stagedFiles: z.array(stagedFileValidator).max(20).default([])
});

export const setAttendedByValidator = z.object({
  conversationId: id,
  attendedBy: z.enum(inboxAttendedByValues)
});

export const setCounterpartyValidator = z.object({
  conversationId: id,
  counterparty: z.enum(inboxCounterparties).nullable()
});

export const linkCustomerValidator = z.object({
  conversationId: id,
  customerId: id.nullable()
});

export const addNoteValidator = z.object({
  conversationId: id,
  caseId: id.optional(),
  /** May be empty when the note carries files. */
  body: z.string().trim().max(10000).default(""),
  files: z.array(replyFileValidator).max(20).default([]),
  stagedFiles: z.array(stagedFileValidator).max(20).default([])
});

// Cases

export const openCaseValidator = z.object({
  conversationId: id,
  caseTypeId: id.optional(),
  title: z.string().trim().min(1, "Give the case a title").max(200)
});

export const setCaseTypeValidator = z.object({
  conversationId: id,
  caseId: id,
  caseTypeId: id.nullable()
});

export const setCaseStatusValidator = z
  .object({
    conversationId: id,
    caseId: id,
    status: z.enum(inboxCaseStatuses),
    closeNote: z.string().trim().max(500).optional(),
    /** Business days until a waiting case comes back. */
    returnInDays: z.number().int().min(1).max(30).optional()
  })
  .refine((v) => v.status !== "Ready" || (v.closeNote?.length ?? 0) >= 3, {
    message: "A case ready to close needs a note",
    path: ["closeNote"]
  });

export const setCaseFieldsValidator = z.object({
  conversationId: id,
  caseId: id,
  nextStep: z.string().trim().max(500).nullable().optional(),
  missing: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
  quoteId: id.nullable().optional(),
  salesOrderId: id.nullable().optional()
});

export const searchLinkDocumentsValidator = z.object({
  documentType: z.enum(["quote", "salesOrder"]),
  term: z.string().trim().max(60),
  /** With no term, the newest documents of this customer. */
  customerId: id.optional()
});

export const discardCaseValidator = z.object({
  conversationId: id,
  caseId: id,
  reason: z.string().trim().min(3, "Say why").max(500)
});

export const mergeCaseValidator = z
  .object({ conversationId: id, caseId: id, intoCaseId: id })
  .refine((v) => v.caseId !== v.intoCaseId, {
    message: "A case cannot merge into itself",
    path: ["intoCaseId"]
  });

// Internal tickets: Para, Qué, Para cuándo, Detalle.

export const createInternalTicketValidator = z.object({
  assignee: id,
  subject: z.string().trim().min(1, "Say what is needed").max(200),
  followUpDate: isoDay,
  detail: z.string().trim().max(10000).optional(),
  files: z.array(replyFileValidator).max(20).default([])
});

export const internalTicketForm = z.object({
  assignee: required(100, "Choose a person"),
  subject: required(200, "Say what is needed"),
  followUpDate: zfd.text(isoDay),
  detail: zfd.text(z.string().trim().max(10000).optional()),
  files: zfd
    .repeatableOfType(zfd.file(z.instanceof(File).optional()))
    .optional()
});

// Settings

export const upsertInboxSettingsValidator = z
  .object({
    onlyAuthorizerCloses: z.boolean().optional(),
    responseHours: z.number().positive().max(240).optional(),
    reviewDays: z.number().int().min(1).max(60).optional(),
    businessHoursStart: time.optional(),
    businessHoursEnd: time.optional(),
    businessDays: z
      .array(z.number().int().min(1).max(7))
      .min(1)
      .max(7)
      .optional(),
    defaultAssignee: id.nullable().optional(),
    teamDomains: z
      .array(z.string().trim().toLowerCase().min(3).max(100))
      .max(50)
      .optional()
  })
  .refine(
    (v) =>
      !v.businessHoursStart ||
      !v.businessHoursEnd ||
      v.businessHoursEnd > v.businessHoursStart,
    {
      message: "Closing time must be after opening",
      path: ["businessHoursEnd"]
    }
  );

export const inboxSettingsForm = z.object({
  onlyAuthorizerCloses: zfd.checkbox(),
  responseHours: zfd.numeric(z.number().positive().max(240)),
  reviewDays: zfd.numeric(z.number().int().min(1).max(60)),
  businessHoursStart: zfd.text(time),
  businessHoursEnd: zfd.text(time),
  businessDays: zfd.repeatable(
    z.array(zfd.numeric(z.number().int().min(1).max(7))).min(1)
  ),
  defaultAssignee: zfd.text(id.optional()),
  teamDomains: zfd.repeatable(z.array(z.string().trim().toLowerCase()))
});

export const addHolidayValidator = z.object({
  date: isoDay,
  name: z.string().trim().min(1).max(100)
});

export const removeHolidayValidator = z.object({ date: isoDay });

export const upsertAccountValidator = z.object({
  id: id.optional(),
  channel: z.enum(inboxChannels),
  address: z.string().trim().min(1).max(200),
  label: z.string().trim().min(1).max(100),
  showAsView: z.boolean().default(false),
  agentEnabled: z.boolean().default(false),
  classifyCaseTypes: z.boolean().default(true),
  isDefault: z.boolean().default(false),
  active: z.boolean().default(true)
});

export const accountForm = z.object({
  id: zfd.text(id.optional()),
  channel: zfd.text(z.enum(inboxChannels)),
  address: required(200, "Address is required"),
  label: required(100, "Label is required"),
  showAsView: zfd.checkbox(),
  agentEnabled: zfd.checkbox(),
  classifyCaseTypes: zfd.checkbox(),
  isDefault: zfd.checkbox(),
  active: zfd.checkbox()
});

export const deleteAccountValidator = z.object({ id });

export const upsertCaseTypeValidator = z.object({
  id: id.optional(),
  name: z.string().trim().min(1).max(100),
  defaultAssignee: id.nullable().optional(),
  active: z.boolean().default(true)
});

export const caseTypeForm = z.object({
  id: zfd.text(id.optional()),
  name: required(100, "Name is required"),
  defaultAssignee: zfd.text(id.optional()),
  active: zfd.checkbox()
});

export const deleteCaseTypeValidator = z.object({ id });

export const upsertSignatureValidator = z.object({
  signature: z.string().max(5000)
});

export const emptyValidator = z.object({});

// The conversation page: replies, undo, notes, message bodies

export const replyModes = ["reply", "replyAll", "forward"] as const;
export const replyVariants = ["send", "close", "proposeClose"] as const;

const emailAddress = z.string().trim().email("Not an email address").max(320);

export const sendReplyValidator = z.object({
  conversationId: id,
  mode: z.enum(replyModes).default("reply"),
  variant: z.enum(replyVariants).default("send"),
  caseId: id.optional(),
  to: z.array(emailAddress).max(50).default([]),
  cc: z.array(emailAddress).max(50).default([]),
  bcc: z.array(emailAddress).max(50).default([]),
  subject: z.string().trim().max(300).optional(),
  body: z.string().trim().max(50000).default(""),
  /** Email only: the editor's document as JSON text. The server builds the HTML and the plain text from it. */
  bodyDoc: z.string().max(200000).optional(),
  /** WhatsApp only: the approved template that opens a closed 24 h window. */
  template: z
    .object({
      name: z
        .string()
        .trim()
        .min(1)
        .max(512)
        .regex(/^[a-z0-9_]+$/, "Use the approved template's name"),
      language: z
        .string()
        .trim()
        .regex(
          /^[a-z]{2,3}(_[A-Za-z]{2,4})?$/,
          "Use a language code like es_MX"
        )
    })
    .optional(),
  /** What was delivered: required with «Enviar y proponer cierre». */
  proposeNote: closeProposalNote.optional(),
  /** Files of this conversation's earlier messages to send again (a forward). */
  attachmentIds: z.array(id).max(20).default([]),
  files: z.array(replyFileValidator).max(20).default([]),
  stagedFiles: z.array(stagedFileValidator).max(20).default([])
});

/** Forward stored files by email as a new conversation (from a WhatsApp one, whose sender cannot send email). */
export const forwardFilesValidator = z.object({
  conversationId: id,
  attachmentIds: z.array(id).min(1, "Choose a file").max(20),
  to: z.array(emailAddress).min(1, "Add a recipient").max(50),
  subject: z.string().trim().min(1, "Write a subject").max(300),
  body: z.string().trim().max(50000).default("")
});

export const forwardFilesForm = z.object({
  attachmentIds: zfd.repeatableOfType(z.string()).optional(),
  to: zfd.repeatableOfType(z.string()).optional(),
  subject: zfd.text(z.string().optional()),
  body: zfd.text(z.string().optional())
});

/** The upload route: one file the browser wants to stage, by name and declared size. */
export const stageUploadForm = z.object({
  name: z.string().trim().min(1).max(255),
  size: zfd.numeric(
    z
      .number()
      .int()
      .min(1)
      .max(20 * 1024 * 1024)
  )
});

export const undoReplyValidator = z.object({
  conversationId: id,
  messageId: id
});

export const deleteNoteValidator = z.object({
  conversationId: id,
  noteId: id
});

export const messageHtmlValidator = z.object({
  conversationId: id,
  messageId: id
});

export const attachmentUrlValidator = z.object({
  conversationId: id,
  attachmentId: id
});

/** What the composer posts: lists arrive as repeated fields, files as File parts. */
export const replyForm = z.object({
  mode: zfd.text(z.enum(replyModes).default("reply")),
  variant: zfd.text(z.enum(replyVariants).default("send")),
  caseId: zfd.text(id.optional()),
  to: zfd.repeatableOfType(z.string()).optional(),
  cc: zfd.repeatableOfType(z.string()).optional(),
  bcc: zfd.repeatableOfType(z.string()).optional(),
  subject: zfd.text(z.string().optional()),
  body: zfd.text(z.string().optional()),
  bodyDoc: zfd.text(z.string().optional()),
  templateName: zfd.text(z.string().optional()),
  templateLanguage: zfd.text(z.string().optional()),
  proposeNote: zfd.text(z.string().optional()),
  attachmentIds: zfd.repeatableOfType(z.string()).optional(),
  /** JSON `[{ path, name, contentType }]`: large files the browser staged. */
  stagedFiles: zfd.text(z.string().max(20000).optional()),
  files: zfd
    .repeatableOfType(zfd.file(z.instanceof(File).optional()))
    .optional()
});

export const noteForm = z.object({
  caseId: zfd.text(id.optional()),
  body: zfd.text(z.string().trim().max(10000).optional()),
  stagedFiles: zfd.text(z.string().max(20000).optional()),
  files: zfd
    .repeatableOfType(zfd.file(z.instanceof(File).optional()))
    .optional()
});

/** The ticket panel's writes: one intent per form, one service function each. */
export const ticketIntents = [
  "take",
  "assign",
  "close",
  "reopen",
  "proposeClose",
  "returnClose",
  "setFollowUp",
  "clearFollowUp",
  "transfer",
  "setCaseType",
  "setNextStep",
  "setMissing",
  "linkCustomer",
  "openCase",
  "discardCase",
  "mergeCase",
  "deleteNote",
  "markUnread",
  "setQuote",
  "clearQuote",
  "setSalesOrder",
  "clearSalesOrder",
  "setCaseStatus",
  "setAttendedBy",
  "setCounterparty",
  "notSpam"
] as const;

export const ticketForm = z.object({
  intent: z.enum(ticketIntents),
  caseId: zfd.text(id.optional()),
  intoCaseId: zfd.text(id.optional()),
  assignee: zfd.text(id.optional()),
  note: zfd.text(z.string().optional()),
  /** Files of a transfer: small ones in the form, large ones staged first. */
  stagedFiles: zfd.text(z.string().max(20000).optional()),
  files: zfd
    .repeatableOfType(zfd.file(z.instanceof(File).optional()))
    .optional(),
  noteId: zfd.text(id.optional()),
  caseTypeId: zfd.text(id.optional()),
  title: zfd.text(z.string().optional()),
  followUpDate: zfd.text(z.string().optional()),
  reason: zfd.text(z.string().optional()),
  nextStep: zfd.text(z.string().optional()),
  /** One missing item per line. */
  missing: zfd.text(z.string().optional()),
  customerId: zfd.text(id.optional()),
  quoteId: zfd.text(id.optional()),
  salesOrderId: zfd.text(id.optional()),
  status: zfd.text(z.enum(inboxCaseStatuses).optional()),
  returnInDays: zfd.numeric(z.number().int().min(1).max(30).optional()),
  attendedBy: zfd.text(z.enum(inboxAttendedByValues).optional()),
  counterparty: zfd.text(z.enum(inboxCounterparties).optional())
});

export const markUnreadValidator = conversationIdValidator;

// Settings pages

/** The General page: the domains arrive as one text, one per line or comma. */
export const generalSettingsForm = inboxSettingsForm
  .omit({ teamDomains: true })
  .extend({ teamDomainsText: zfd.text(z.string().max(5000).optional()) });

export const holidayForm = z.object({
  intent: z.enum(["add", "remove"]),
  date: zfd.text(isoDay),
  name: zfd.text(z.string().trim().max(100).optional())
});

export const accountIntentForm = z.object({
  intent: z.enum(["save", "delete"]),
  id: zfd.text(id.optional()),
  channel: zfd.text(
    z.enum(["Email", "WhatsApp", "Instagram", "Messenger"]).optional()
  ),
  address: zfd.text(z.string().trim().max(200).optional()),
  label: zfd.text(z.string().trim().max(100).optional()),
  showAsView: zfd.checkbox(),
  agentEnabled: zfd.checkbox(),
  classifyCaseTypes: zfd.checkbox(),
  isDefault: zfd.checkbox(),
  active: zfd.checkbox()
});

export const caseTypeIntentForm = z.object({
  intent: z.enum(["save", "delete"]),
  id: zfd.text(id.optional()),
  name: zfd.text(z.string().trim().max(100).optional()),
  defaultAssignee: zfd.text(id.optional()),
  active: zfd.checkbox()
});

/** A signature is at most 500 characters: the sender job cuts it there. */
export const signatureForm = z.object({
  signature: zfd.text(z.string().max(500, "At most 500 characters").optional())
});

// Reports

/** Who reads the direction reports and the assignment rules: the authorizer, or whoever runs the inbox settings. A literal, so the MCP manifest can read it. */
export const inboxReportsGate = <L extends GateLevel>(level: L) =>
  [{ "inbox.direction": level }, { "inbox.settings": level }] as const;

/** Anyone who holds at least one inbox page at `level`. A literal, so the MCP manifest can read it. */
export const inboxModuleGate = <L extends GateLevel>(level: L) =>
  [
    { "inbox.conversations": level },
    { "inbox.direction": level },
    { "inbox.settings": level }
  ] as const;

export const inboxHistoryStates = ["Closed", "Discarded", "Merged"] as const;
const optionalId = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/);

export const listInboxHistoryValidator = z.object({
  q: z.string().trim().max(200).optional(),
  state: z.enum(inboxHistoryStates).optional(),
  caseTypeId: optionalId.optional(),
  owner: optionalId.optional(),
  from: isoDay.optional(),
  to: isoDay.optional(),
  page: z.number().int().min(0).max(10_000).default(0)
});

export const inboxTimingPeriods = ["today", "7", "30"] as const;
export const responseTimesValidator = z.object({
  period: z.enum(inboxTimingPeriods).default("today")
});

export const aiAccuracyValidator = z.object({
  days: z.union([z.literal(7), z.literal(30)]).default(7)
});

/** Who gets the new conversations of each case type; each case type once. */
export const assignmentRulesValidator = z.object({
  changes: z
    .array(z.object({ caseTypeId: id, assignee: id.nullable() }))
    .min(1)
    .max(60)
    .refine(
      (list) => new Set(list.map((c) => c.caseTypeId)).size === list.length,
      "Each case type once"
    )
});

// The chat agent

const agentText = z.string().trim().max(1000).default("");

export const saveAgentProfileValidator = z.object({
  accountId: id,
  instructions: z.string().trim().max(8000).default(""),
  consentMessage: agentText,
  handoffMessage: agentText,
  outOfHoursMessage: agentText,
  resumeMessage: agentText,
  fallbackMessage: z.string().trim().min(1).max(1000),
  errorMessage: agentText,
  optOutMessage: agentText,
  canHandOff: z.boolean().default(true),
  handoffAssignee: id.nullable().optional(),
  confirmHandoffMessage: agentText,
  menuMessage: agentText,
  menuLabel: z.string().trim().max(20).default(""),
  nextStepMessage: agentText,
  linkFollowUpMessage: agentText,
  surveyMessage: agentText,
  fileMessage: agentText.default("")
});

const OPTION_SAYS_NOTHING =
  "Write an answer, a link or what the agent should do";
const optionSays = (o: {
  answer?: string | null;
  url?: string | null;
  instructions?: string | null;
}) => Boolean(o.answer || o.url || o.instructions);
const httpsUrl = z.string().trim().url().startsWith("https://").max(500);

/** One menu option of the agent; the limits are WhatsApp's. */
export const saveAgentOptionValidator = z
  .object({
    id: id.optional(),
    accountId: id,
    title: z.string().trim().min(1).max(20),
    description: z.string().trim().max(72).default(""),
    answer: agentText,
    url: httpsUrl.nullable().optional(),
    instructions: agentText,
    isQuickReply: z.boolean().default(false),
    isFileReply: z.boolean().default(false),
    sortOrder: z.number().int().min(0).max(1000).default(0),
    active: z.boolean().default(true)
  })
  .refine(optionSays, { message: OPTION_SAYS_NOTHING, path: ["answer"] });

export const deleteAgentOptionValidator = z.object({ id });

export const saveKnowledgeValidator = z.object({
  id: id.optional(),
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(8000),
  source: z.string().trim().max(300).nullable().optional(),
  active: z.boolean().default(true)
});

export const deleteKnowledgeValidator = z.object({ id });

const agentTextField = zfd.text(z.string().trim().max(1000).optional());

export const agentProfileForm = z.object({
  intent: z.literal("profile"),
  accountId: required(100, "Account is required"),
  instructions: zfd.text(z.string().trim().max(8000).optional()),
  consentMessage: agentTextField,
  handoffMessage: agentTextField,
  outOfHoursMessage: agentTextField,
  resumeMessage: agentTextField,
  fallbackMessage: required(1000, "Fallback message is required"),
  errorMessage: agentTextField,
  optOutMessage: agentTextField,
  canHandOff: zfd.checkbox(),
  handoffAssignee: zfd.text(id.optional()),
  confirmHandoffMessage: agentTextField,
  menuMessage: agentTextField,
  menuLabel: zfd.text(z.string().trim().max(20).optional()),
  nextStepMessage: agentTextField,
  linkFollowUpMessage: agentTextField,
  surveyMessage: agentTextField,
  fileMessage: agentTextField
});

export const agentOptionForm = z
  .object({
    intent: z.literal("option"),
    id: zfd.text(id.optional()),
    accountId: required(100, "Account is required"),
    title: required(20, "Title is required"),
    description: zfd.text(z.string().trim().max(72).optional()),
    answer: agentTextField,
    url: zfd.text(httpsUrl.optional()),
    instructions: agentTextField,
    isQuickReply: zfd.checkbox(),
    isFileReply: zfd.checkbox(),
    sortOrder: zfd.numeric(z.number().int().min(0).max(1000).default(0)),
    active: zfd.checkbox()
  })
  .refine(optionSays, { message: OPTION_SAYS_NOTHING, path: ["answer"] });

export const knowledgeForm = z.object({
  intent: z.literal("knowledge"),
  id: zfd.text(id.optional()),
  title: required(200, "Title is required"),
  body: required(8000, "Answer is required"),
  source: zfd.text(z.string().trim().max(300).optional()),
  active: zfd.checkbox()
});

export const agentSettingsForm = z.discriminatedUnion("intent", [
  agentProfileForm,
  knowledgeForm,
  agentOptionForm,
  z.object({ intent: z.literal("deleteOption"), id: zfd.text(id) }),
  z.object({ intent: z.literal("deleteKnowledge"), id: zfd.text(id) })
]);
