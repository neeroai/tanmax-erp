// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useAction, useLoaderQuery } from "@carbon/query";
import {
  Alert,
  AlertDescription,
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
  SplitButton,
  Tabs,
  TabsList,
  TabsTrigger,
  Textarea
} from "@carbon/react";
import { RichText, useRichText } from "@carbon/react/RichText";
import { Trans, useLingui } from "@lingui/react/macro";
import { useNumberFormatter } from "@react-aria/i18n";
import {
  forwardRef,
  type KeyboardEvent,
  useImperativeHandle,
  useRef,
  useState
} from "react";
import {
  LuEllipsis,
  LuPaperclip,
  LuSend,
  LuSparkles,
  LuX
} from "react-icons/lu";
import { PhoneActionBar } from "~/components/Layout/Mobile/ChromeSlots";
import type { loader as templatesLoader } from "~/routes/x+/inbox+/_list.$conversationId.templates";
import { path } from "~/utils/path";
import {
  attachmentsFit,
  canClose,
  formatFileSize,
  isChatChannel,
  replyWindow,
  MAX_REPLY_ATTACHMENT_BYTES,
  type ReplyMode,
  type ReplyVariant,
  recipientSummary,
  replyRecipients,
  replySubjectFor,
  threadAddresses
} from "../../inbox.utils";
import AddressField from "./AddressField";
import PromptDialog from "./PromptDialog";
import ReplaceDraftDialog from "./ReplaceDraftDialog";
import type { ComposerTab, ConversationData } from "./types";
import { useNowIso } from "./useNowIso";
import { useRichTextValue } from "./useRichTextValue";
import { useStagedUploads } from "./useStagedUploads";
import { toastFieldError } from "./useTicketAction";

/** A text the page suggests (a forward, an AI draft) for the composer to show. */
export type ComposerDraft = {
  tab: ComposerTab;
  text: string;
  to?: string[];
  subject?: string;
  forward?: boolean;
  /** Files of this conversation's earlier messages to send again. */
  attachmentIds?: string[];
};

export type ComposerHandle = {
  /** Opens the composer and puts the cursor in it. */
  focus: () => void;
  /** Opens the composer with this content; asks first when something is already written. */
  setDraft: (draft: ComposerDraft) => void;
};

/** One paragraph per line, the editor's document for a plain text. */
const docOf = (text: string) => ({
  type: "doc",
  content: text.split("\n").map((line) => ({
    type: "paragraph",
    ...(line ? { content: [{ type: "text", text: line }] } : {})
  }))
});

type Edits = Partial<
  Record<
    ReplyMode,
    { to?: string[]; cc?: string[]; bcc?: string[]; subject?: string }
  >
>;

/** The foot of the page: reply, reply to all and internal note, with addresses, files and the send menu. */
const Composer = forwardRef<
  ComposerHandle,
  {
    data: ConversationData;
    tab: ComposerTab;
    onTabChange: (tab: ComposerTab) => void;
    caseId: string | null;
    /** Shows «Draft with AI» (email and chat replies) when given. */
    onDraftWithAI?: () => void;
    isDrafting?: boolean;
  }
>(function Composer(
  { data, tab, onTabChange, caseId, onDraftWithAI, isDrafting },
  ref
) {
  const { t } = useLingui();
  const percent = useNumberFormatter({ style: "percent" });
  const {
    conversation,
    messages,
    accounts,
    settings,
    viewer,
    signature,
    attachments
  } = data;
  const textarea = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => ({
    focus: openAndFocus,
    setDraft: (draft) => {
      if (hasWork) setPendingDraft(draft);
      else applyDraft(draft);
    }
  }));
  const nowIso = useNowIso(60_000);
  const staged = useStagedUploads(data.conversation.id);

  // Closed until a button, the shortcuts or a draft opens it; hiding keeps it mounted.
  const [open, setOpen] = useState(false);
  const [editingRecipients, setEditingRecipients] = useState(false);
  const [keptIds, setKeptIds] = useState<string[]>([]);
  const [pendingDraft, setPendingDraft] = useState<ComposerDraft | null>(null);

  const [body, setBody] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [forward, setForward] = useState(false);
  const [edits, setEdits] = useState<Edits>({});
  const [showBcc, setShowBcc] = useState(false);
  const [proposing, setProposing] = useState(false);
  const [template, setTemplate] = useState({ name: "", language: "es_MX" });
  const rich = useRichText("");
  const richText = useRichTextValue(rich);

  const send = useAction({ onSuccess: reset, onSettled: toastFieldError });
  const note = useAction({
    onSuccess: () => {
      setBody("");
      setFiles([]);
      setOpen(false);
    },
    onSettled: toastFieldError
  });

  function reset() {
    setBody("");
    rich?.commands.clearContent(true);
    setFiles([]);
    setKeptIds([]);
    setEdits({});
    setEditingRecipients(false);
    setForward(false);
    setOpen(false);
  }

  function openAndFocus() {
    setOpen(true);
    requestAnimationFrame(() => {
      if (textarea.current) textarea.current.focus();
      else rich?.commands.focus();
    });
  }

  function openAs(next: ComposerTab) {
    // A hidden forward stays a forward: its text and files are not for the customer.
    if (forward && hasWork && next !== "note") {
      openAndFocus();
      return;
    }
    setForward(false);
    onTabChange(next);
    openAndFocus();
  }

  function applyDraft(draft: ComposerDraft) {
    const isNoteDraft = draft.tab === "note" || channel === "Internal";
    const inEditor = isEmail && !isNoteDraft && !needsTemplate;
    const draftMode: ReplyMode = draft.forward
      ? "forward"
      : draft.tab === "replyAll"
        ? "replyAll"
        : "reply";
    setForward(Boolean(draft.forward));
    onTabChange(draft.tab);
    setFiles([]);
    setKeptIds(isNoteDraft ? [] : (draft.attachmentIds ?? []));
    setEdits(
      draft.to || draft.subject
        ? { [draftMode]: { to: draft.to, subject: draft.subject } }
        : {}
    );
    setEditingRecipients(false);
    rich?.commands.clearContent(true);
    setBody("");
    if (inEditor) {
      if (draft.text) rich?.commands.setContent(docOf(draft.text));
    } else {
      setBody(draft.text);
    }
    openAndFocus();
  }

  const channel = conversation.channel;
  const isEmail = channel === "Email";
  const isChat = isChatChannel(channel);
  const isNote = tab === "note" || channel === "Internal";
  const mode: ReplyMode = forward
    ? "forward"
    : tab === "replyAll"
      ? "replyAll"
      : "reply";
  const own = accounts
    .filter((a) => a.channel === "Email")
    .map((a) => a.address);
  const defaults = replyRecipients({
    mode,
    messages,
    ownAddresses: own,
    contactEmail: conversation.contactEmail
  });
  const edit = edits[mode] ?? {};
  const to = edit.to ?? defaults.to;
  const cc = edit.cc ?? defaults.cc;
  const bcc = edit.bcc ?? [];
  const subject = edit.subject ?? replySubjectFor(mode, conversation.subject);
  const setEdit = (patch: NonNullable<Edits[ReplyMode]>) =>
    setEdits((e) => ({ ...e, [mode]: { ...e[mode], ...patch } }));

  const replies = replyWindow(channel, conversation.lastInboundAt, nowIso);
  const needsTemplate = replies === "template";
  const isClosed = replies === "closed";
  // Email replies are written in the editor; chats and notes stay plain text.
  const writeInEditor = isEmail && !isNote && !needsTemplate;
  const draft = writeInEditor ? richText : body;
  const kept = keptIds.map((id) => {
    const row = attachments.find((a) => a.id === id);
    return { id, name: row?.name ?? id, size: row?.size ?? 0 };
  });
  const sizes = [...files.map((f) => f.size), ...kept.map((k) => k.size)];
  const total = sizes.reduce((sum, n) => sum + n, 0);
  const fits = attachmentsFit(sizes);
  const mayClose = canClose(viewer, conversation, settings);
  const hasWork =
    body.trim().length > 0 ||
    richText.trim().length > 0 ||
    files.length > 0 ||
    keptIds.length > 0 ||
    Object.keys(edits).length > 0;
  const suggestions = threadAddresses(messages, conversation.contactEmail, own);

  const canSend =
    viewer.canWrite &&
    !staged.isUploading &&
    !isClosed &&
    fits &&
    (needsTemplate
      ? template.name.trim().length > 0
      : draft.trim().length > 0 ||
        (isChat && (files.length > 0 || kept.length > 0))) &&
    (!isEmail || to.length > 0);
  const canNote =
    !staged.isUploading && fits && (body.trim().length > 0 || files.length > 0);

  async function submit(variant: ReplyVariant, proposeNote?: string) {
    const form = new FormData();
    form.set("mode", mode);
    form.set("variant", variant);
    if (caseId) form.set("caseId", caseId);
    if (isEmail) {
      for (const a of to) form.append("to", a);
      for (const a of cc) form.append("cc", a);
      for (const a of bcc) form.append("bcc", a);
      form.set("subject", subject);
    }
    form.set("body", draft);
    if (writeInEditor)
      form.set("bodyDoc", JSON.stringify(rich?.getJSON() ?? {}));
    if (needsTemplate) {
      form.set("templateName", template.name.trim());
      form.set("templateLanguage", template.language.trim());
    }
    if (proposeNote) form.set("proposeNote", proposeNote);
    for (const id of keptIds) form.append("attachmentIds", id);
    if (!(await staged.attach(form, files))) return;
    send.submit(form, {
      method: "post",
      action: path.to.inboxConversationSend(conversation.id),
      encType: "multipart/form-data"
    });
  }

  async function submitNote() {
    const form = new FormData();
    form.set("body", body);
    if (caseId) form.set("caseId", caseId);
    if (!(await staged.attach(form, files))) return;
    note.submit(form, {
      method: "post",
      action: path.to.inboxConversationNote(conversation.id),
      encType: "multipart/form-data"
    });
  }

  function startForward() {
    const last = messages
      .filter((m) => m.deliveryStatus !== "Cancelled")
      .at(-1);
    const heading = t`Forwarded message`;
    const from = t({ message: "From", context: "email header" });
    const subjectLabel = t`Subject`;
    const lines = last
      ? [
          "",
          `---------- ${heading} ----------`,
          `${from}: ${last.fromName ?? ""} <${last.fromAddress ?? ""}>`,
          `${subjectLabel}: ${last.subject ?? conversation.subject ?? ""}`,
          "",
          ...(last.bodyText ?? "").split("\n")
        ]
      : [];
    const draftFor: ComposerDraft = {
      tab: "reply",
      text: lines.join("\n"),
      forward: true
    };
    if (hasWork) setPendingDraft(draftFor);
    else applyDraft(draftFor);
  }

  // Ctrl or Cmd + Enter sends, or adds the note, only when its button is enabled.
  function onShortcut(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
    if (isNote ? !canNote || note.isPending : !canSend || send.isPending)
      return;
    e.preventDefault();
    e.stopPropagation();
    if (isNote) void submitNote();
    else void submit("send");
  }

  if (!viewer.canWrite) {
    return (
      <p className="border-t p-3 text-sm text-muted-foreground">
        <Trans>You can read this ticket but not answer it.</Trans>
      </p>
    );
  }

  const openers = (
    <>
      {channel !== "Internal" && (
        <Button variant="secondary" onClick={() => openAs("reply")}>
          <Trans>Reply</Trans>
        </Button>
      )}
      {isEmail && (
        <Button variant="secondary" onClick={() => openAs("replyAll")}>
          <Trans>Reply all</Trans>
        </Button>
      )}
      <Button variant="secondary" onClick={() => openAs("note")}>
        <Trans>Internal note</Trans>
      </Button>
    </>
  );

  return (
    <div
      className={cn(
        "border-t bg-background p-3",
        !open && "max-md:hidden",
        open && "max-md:fixed max-md:inset-0 max-md:z-50 max-md:overflow-y-auto"
      )}
      onKeyDownCapture={onShortcut}
    >
      {!open && (
        <>
          <div className="flex items-center gap-2 max-md:hidden">{openers}</div>
          {/* On a phone they take the place of the app's floating menu. */}
          <PhoneActionBar className="[&_button]:h-11 [&_button]:min-w-0 [&_button]:flex-1 [&_button]:px-2">
            {openers}
          </PhoneActionBar>
        </>
      )}
      <div className={open ? "space-y-2" : "hidden"}>
        <div className="flex items-center gap-2 max-md:flex-wrap">
          <Tabs
            value={isNote ? "note" : tab}
            onValueChange={(v) => {
              setForward(false);
              onTabChange(v as ComposerTab);
            }}
          >
            <TabsList>
              {channel !== "Internal" && (
                <TabsTrigger value="reply">
                  <Trans>Reply</Trans>
                </TabsTrigger>
              )}
              {isEmail && (
                <TabsTrigger value="replyAll">
                  <Trans>Reply all</Trans>
                </TabsTrigger>
              )}
              <TabsTrigger value="note">
                <Trans>Internal note</Trans>
              </TabsTrigger>
            </TabsList>
          </Tabs>
          {isEmail && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton
                  aria-label={t`More reply options`}
                  icon={<LuEllipsis />}
                  variant="ghost"
                  size="sm"
                />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onClick={startForward}>
                  <Trans>Forward</Trans>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {forward && !isNote && (
            <span className="text-xs text-muted-foreground">
              <Trans>Forwarding</Trans>
            </span>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto max-md:order-first max-md:ml-0 max-md:h-11 max-md:w-full max-md:justify-start"
            onClick={() => setOpen(false)}
          >
            <Trans>Hide</Trans>
          </Button>
        </div>

        {isEmail && !isNote && !editingRecipients && to.length > 0 && (
          <div className="flex items-center gap-2 text-sm">
            <span className="min-w-0 flex-1 truncate">
              <span className="text-muted-foreground">
                <Trans>to</Trans>
              </span>{" "}
              {recipientSummary(to).shown.join(", ")}
              {recipientSummary(to).more > 0 &&
                ` ${t`and ${recipientSummary(to).more} more`}`}
              {cc.length > 0 && (
                <span className="text-muted-foreground">
                  {" "}
                  · <Trans>{cc.length} in copy</Trans>
                </span>
              )}
            </span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setEditingRecipients(true)}
            >
              <Trans>Edit</Trans>
            </Button>
          </div>
        )}
        {isEmail && !isNote && (editingRecipients || to.length === 0) && (
          <div className="space-y-1">
            <AddressField
              label={t`To`}
              values={to}
              suggestions={suggestions}
              onChange={(v) => setEdit({ to: v })}
            />
            <AddressField
              label={t`Cc`}
              values={cc}
              suggestions={suggestions}
              onChange={(v) => setEdit({ cc: v })}
            />
            {showBcc ? (
              <AddressField
                label={t`Bcc`}
                values={bcc}
                suggestions={suggestions}
                onChange={(v) => setEdit({ bcc: v })}
              />
            ) : (
              <button
                type="button"
                className="text-xs text-muted-foreground hover:text-foreground"
                onClick={() => setShowBcc(true)}
              >
                <Trans>Add Bcc</Trans>
              </button>
            )}
            <input
              aria-label={t`Subject`}
              value={subject}
              onChange={(e) => setEdit({ subject: e.target.value })}
              className="w-full bg-transparent py-1 text-sm outline-none max-md:text-base"
            />
          </div>
        )}

        {(replies === "person" || isClosed) && !isNote && (
          <Alert variant="warning">
            <AlertDescription>
              {isClosed ? (
                <Trans>
                  Seven days passed since the customer's last message. Meta no
                  longer allows a reply here.
                </Trans>
              ) : (
                <Trans>
                  More than 24 hours passed since the customer's last message.
                  Only a person may reply, until day 7.
                </Trans>
              )}
            </AlertDescription>
          </Alert>
        )}

        {viewer.canWrite && needsTemplate && !isNote && (
          <WhatsappTemplatePicker
            conversationId={conversation.id}
            template={template}
            onChange={setTemplate}
          />
        )}

        {writeInEditor && <RichText editor={rich} className="min-h-[120px]" />}

        {!((needsTemplate || isClosed) && !isNote) && !writeInEditor && (
          <Textarea
            ref={textarea}
            rows={4}
            maxLength={isNote ? 10000 : undefined}
            value={body}
            placeholder={
              isNote ? t`Write an internal note` : t`Write your reply`
            }
            onChange={(e) => setBody(e.target.value)}
          />
        )}

        {isEmail && !isNote && signature && (
          <p className="whitespace-pre-wrap text-xs text-muted-foreground">
            -- {signature}
          </p>
        )}

        {!isNote && kept.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {kept.map((k) => (
              <li
                key={k.id}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs shadow-button-base"
              >
                <LuPaperclip aria-hidden />
                <span className="max-w-40 truncate">{k.name}</span>
                <span className="text-muted-foreground tabular-nums">
                  {formatFileSize(k.size)}
                </span>
                <IconButton
                  aria-label={t`Remove ${k.name}`}
                  icon={<LuX />}
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setKeptIds((list) => list.filter((id) => id !== k.id))
                  }
                />
              </li>
            ))}
          </ul>
        )}

        {files.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {files.map((f, i) => (
              <li
                key={`${f.name}-${i}`}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs shadow-button-base"
              >
                <span className="max-w-40 truncate">{f.name}</span>
                <span className="text-muted-foreground tabular-nums">
                  {formatFileSize(f.size)}
                </span>
                <IconButton
                  aria-label={t`Remove ${f.name}`}
                  icon={<LuX />}
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setFiles((list) => list.filter((_, j) => j !== i))
                  }
                />
              </li>
            ))}
          </ul>
        )}
        {!fits && (
          <p className="text-xs text-destructive">
            <Trans>
              The files are over {formatFileSize(MAX_REPLY_ATTACHMENT_BYTES)}{" "}
              together ({formatFileSize(total)}).
            </Trans>
          </p>
        )}

        {staged.isUploading && (
          <p className="text-xs text-muted-foreground tabular-nums">
            <Trans>Uploading files… {percent.format(staged.progress)}</Trans>
          </p>
        )}
        {staged.error && (
          <p className="text-xs text-destructive">{staged.error}</p>
        )}

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
              <LuPaperclip aria-hidden />
              <Trans>Attach</Trans>
              <input
                type="file"
                multiple
                className="sr-only"
                onChange={(e) => {
                  // Read before the reset: the updater runs after it, on an empty list.
                  const picked = Array.from(e.target.files ?? []);
                  setFiles((list) => [...list, ...picked]);
                  e.target.value = "";
                }}
              />
            </label>
            {onDraftWithAI && !isNote && (isEmail || isChat) && !isClosed && (
              <Button
                variant="ghost"
                size="sm"
                leftIcon={<LuSparkles />}
                isLoading={isDrafting}
                onClick={onDraftWithAI}
              >
                <Trans>Draft with AI</Trans>
              </Button>
            )}
          </div>
          {isNote ? (
            <Button
              leftIcon={<LuSend />}
              isDisabled={!canNote}
              isLoading={note.isPending || staged.isUploading}
              onClick={() => void submitNote()}
            >
              <Trans>Add note</Trans>
            </Button>
          ) : (
            <SplitButton
              leftIcon={<LuSend />}
              isDisabled={!canSend}
              isLoading={send.isPending || staged.isUploading}
              onClick={() => void submit("send")}
              dropdownItems={[
                {
                  label: t`Send and close`,
                  disabled: !mayClose,
                  onClick: () => void submit("close")
                },
                {
                  label: t`Send and propose closing`,
                  onClick: () => setProposing(true)
                }
              ]}
            >
              <Trans>Send</Trans>
            </SplitButton>
          )}
        </div>
        <PromptDialog
          open={proposing}
          title={t`Send and propose closing`}
          label={t`What was delivered?`}
          submitLabel={t`Send and propose`}
          min={3}
          max={500}
          onClose={() => setProposing(false)}
          onSubmit={(answer) => {
            setProposing(false);
            void submit("proposeClose", answer);
          }}
        />
        <ReplaceDraftDialog
          open={pendingDraft !== null}
          onClose={() => setPendingDraft(null)}
          onReplace={() => {
            if (pendingDraft) applyDraft(pendingDraft);
            setPendingDraft(null);
          }}
        />
      </div>
    </div>
  );
});

/** Mounted only when a writer needs a WhatsApp template, so View-only users never trigger a 403 GET. */
function WhatsappTemplatePicker({
  conversationId,
  template,
  onChange
}: {
  conversationId: string;
  template: { name: string; language: string };
  onChange: (next: { name: string; language: string }) => void;
}) {
  const { t } = useLingui();
  const templates = useLoaderQuery<typeof templatesLoader>(
    path.to.inboxConversationTemplates(conversationId)
  );
  const approved = templates.data?.data ?? null;

  return (
    <Alert variant="warning">
      <AlertDescription className="space-y-2">
        <p>
          <Trans>
            The 24 hour window is closed. Only an approved template can be sent
            now.
          </Trans>
        </p>
        {approved ? (
          <ul className="space-y-1">
            {approved.map((tpl) => {
              const unusable = tpl.variables > 0;
              const key = `${tpl.name}/${tpl.language}`;
              return (
                <li key={key}>
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="radio"
                      name="whatsapp-template"
                      disabled={unusable}
                      checked={
                        template.name === tpl.name &&
                        template.language === tpl.language
                      }
                      onChange={() =>
                        onChange({
                          name: tpl.name,
                          language: tpl.language
                        })
                      }
                    />
                    <span className="min-w-0">
                      <span className="font-medium">{tpl.name}</span>{" "}
                      <span className="text-xs text-muted-foreground">
                        {tpl.language}
                      </span>
                      {tpl.body && (
                        <span className="block whitespace-pre-wrap break-words text-xs text-muted-foreground">
                          {tpl.body}
                        </span>
                      )}
                      {unusable && (
                        <span className="block text-xs text-muted-foreground">
                          <Trans>
                            It has variables: it cannot be sent from here yet.
                          </Trans>
                        </span>
                      )}
                    </span>
                  </label>
                </li>
              );
            })}
            {approved.length === 0 && (
              <li className="text-xs text-muted-foreground">
                <Trans>This number has no approved templates.</Trans>
              </li>
            )}
          </ul>
        ) : (
          <>
            {templates.isFetching ? (
              <p className="text-xs text-muted-foreground">
                <Trans>Loading templates…</Trans>
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                <Trans>
                  The templates could not be read: type the approved name.
                </Trans>
              </p>
            )}
            <div className="flex gap-2">
              <input
                aria-label={t`Template name`}
                placeholder={t`Template name`}
                value={template.name}
                onChange={(e) =>
                  onChange({ ...template, name: e.target.value })
                }
                className="h-8 flex-1 rounded-lg bg-background px-2 text-sm shadow-button-base max-md:h-11 max-md:text-base"
              />
              <input
                aria-label={t`Language`}
                placeholder="es_MX"
                value={template.language}
                onChange={(e) =>
                  onChange({ ...template, language: e.target.value })
                }
                className="h-8 w-20 rounded-lg bg-background px-2 text-sm shadow-button-base max-md:h-11 max-md:text-base"
              />
            </div>
          </>
        )}
      </AlertDescription>
    </Alert>
  );
}

export default Composer;
