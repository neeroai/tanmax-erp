// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Textarea
} from "@carbon/react";
import { getLocalTimeZone, today } from "@internationalized/date";
import { Trans, useLingui } from "@lingui/react/macro";
import { useState } from "react";
import { LuChevronDown } from "react-icons/lu";
import { Link } from "react-router";
import Assignee from "~/components/Assignee";
import { DateTime } from "~/components/DateTime";
import { usePermissions } from "~/hooks";
import { useCompanyTimeZone } from "~/hooks/useCompanyTimeZone";
import { useCustomers } from "~/stores";
import { path } from "~/utils/path";
import {
  canClose,
  canSetFollowUp,
  type InboxChannel,
  isAuthorizer,
  isChatChannel,
  missingDataDraft,
  originLabel,
  overdueReason,
  replyWindow
} from "../../inbox.utils";
import { useChannelLabel } from "../List/ChannelGlyph";
import AiCard from "./AiCard";
import type { ComposerDraft } from "./Composer";
import CustomerDialog from "./CustomerDialog";
import CustomerVisits from "./CustomerVisits";
import LinkDialog from "./LinkDialog";
import PromptDialog from "./PromptDialog";
import TransferDialog from "./TransferDialog";
import { type ConversationData, isActiveCase } from "./types";
import { useCaseStatusLabels, useCounterpartyLabels } from "./useInboxLabels";
import { useNowIso } from "./useNowIso";
import { useTicketAction } from "./useTicketAction";

type Dialog =
  | "propose"
  | "ready"
  | "return"
  | "transfer"
  | "openCase"
  | "discard"
  | "customer"
  | "quote"
  | "salesOrder"
  | null;

function Row({
  label,
  children
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr] items-start gap-2 py-1.5 text-sm">
      <span className="pt-1 text-muted-foreground">{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** The ticket's state and its handles: status, type, assignee, follow-up, next step, what is missing, links and cases. */
export default function TicketPanel({
  data,
  selectedCaseId,
  onSelectCase,
  onDraft
}: {
  data: ConversationData;
  selectedCaseId: string | null;
  onSelectCase: (id: string) => void;
  /** Puts a text in the composer for a person to review and send. */
  onDraft: (draft: ComposerDraft) => void;
}) {
  const { t } = useLingui();
  const permissions = usePermissions();
  const { conversation, cases, caseTypes, settings, viewer } = data;
  const [dialog, setDialog] = useState<Dialog>(null);
  const close = () => setDialog(null);
  const action = useTicketAction(conversation.id, { onSuccess: close });
  const timeZone = useCompanyTimeZone();
  const nowIso = useNowIso(60_000);
  const [customers] = useCustomers();

  const activeCases = cases.filter(isActiveCase);
  const selected =
    cases.find((c) => c.id === selectedCaseId) ?? activeCases[0] ?? null;
  const open = conversation.status === "Open";
  const proposed = Boolean(conversation.closeProposedAt);
  const mayClose = canClose(viewer, conversation, settings);
  const mayFollowUp = canSetFollowUp(viewer, {
    assignee: conversation.assignee,
    followUpSetBy: conversation.followUpSetBy,
    followUpSetByAuthorizer: data.followUpSetByAuthorizer
  });
  const overdue = overdueReason(
    conversation,
    nowIso,
    today(timeZone || getLocalTimeZone()).toString()
  );
  const write = viewer.canWrite;
  const origin = isChatChannel(conversation.channel)
    ? originLabel(conversation.origin)
    : null;
  const windowOpen = ["open", "person"].includes(
    replyWindow(conversation.channel, conversation.lastInboundAt, nowIso)
  );
  const statusLabels = useCaseStatusLabels();
  const channelLabel = useChannelLabel();
  const counterparties = useCounterpartyLabels();
  const caseType = caseTypes.find((c) => c.id === selected?.caseTypeId);

  return (
    <div className="space-y-1 p-4">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Badge variant="gray">#{conversation.ticketNumber}</Badge>
        {overdue && (
          <Badge variant="red">
            {overdue === "response"
              ? t`Overdue: response`
              : t`Overdue: follow-up`}
          </Badge>
        )}
        {proposed && <Badge variant="yellow">{t`Close proposed`}</Badge>}
      </div>

      {(conversation.isSpam || conversation.isNoise) && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 p-3 text-sm">
          <span>
            {conversation.isSpam
              ? t`Marked as spam`
              : t`The filter set it aside as a notice`}
          </span>
          {write && (
            <Button
              size="sm"
              variant="secondary"
              isLoading={action.isPending}
              onClick={() => action.submit("notSpam")}
            >
              <Trans>Move to the inbox</Trans>
            </Button>
          )}
        </div>
      )}

      <AiCard data={data} selected={selected} onDraft={onDraft} />

      <Row label={t`Status`}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="sm"
              variant="secondary"
              rightIcon={<LuChevronDown />}
              isDisabled={!write}
            >
              {open
                ? t({ message: "Open", context: "inbox status" })
                : t({ message: "Closed", context: "inbox status" })}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {open && mayClose && (
              <DropdownMenuItem onClick={() => action.submit("close")}>
                <Trans>Close</Trans>
              </DropdownMenuItem>
            )}
            {open && !proposed && (
              <DropdownMenuItem onClick={() => setDialog("propose")}>
                <Trans>Propose closing</Trans>
              </DropdownMenuItem>
            )}
            {open &&
              proposed &&
              conversation.closeProposedBy === viewer.userId && (
                <DropdownMenuItem onClick={() => action.submit("returnClose")}>
                  <Trans>Withdraw proposal</Trans>
                </DropdownMenuItem>
              )}
            {open && proposed && isAuthorizer(viewer) && (
              <DropdownMenuItem onClick={() => setDialog("return")}>
                <Trans>Return to the team</Trans>
              </DropdownMenuItem>
            )}
            {!open && (
              <DropdownMenuItem onClick={() => action.submit("reopen")}>
                <Trans>Reopen</Trans>
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {proposed && conversation.closeProposedNote && (
          <p className="mt-1 text-xs text-muted-foreground">
            {conversation.closeProposedNote}
          </p>
        )}
        {open && conversation.responseDueAt && (
          <p className="mt-1 text-xs text-muted-foreground">
            <Trans>
              Answer by{" "}
              <DateTime value={conversation.responseDueAt} variant="absolute" />
            </Trans>
          </p>
        )}
      </Row>

      {selected && (
        <Row label={t`Case`}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="sm"
                variant="secondary"
                rightIcon={<LuChevronDown />}
                isDisabled={!write || selected.status === "Discarded"}
              >
                {statusLabels[selected.status]}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {(["Team", "Waiting"] as const)
                .filter((s) => s !== selected.status)
                .map((s) => (
                  <DropdownMenuItem
                    key={s}
                    onClick={() =>
                      action.submit("setCaseStatus", {
                        caseId: selected.id,
                        status: s
                      })
                    }
                  >
                    {statusLabels[s]}
                  </DropdownMenuItem>
                ))}
              {selected.status !== "Ready" && (
                <DropdownMenuItem onClick={() => setDialog("ready")}>
                  {statusLabels.Ready}
                </DropdownMenuItem>
              )}
              {selected.status !== "Closed" && mayClose && (
                <DropdownMenuItem
                  onClick={() =>
                    action.submit("setCaseStatus", {
                      caseId: selected.id,
                      status: "Closed"
                    })
                  }
                >
                  <Trans>Close this case</Trans>
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          {selected.status === "Waiting" && selected.reviewAt && (
            <p className="mt-1 text-xs text-muted-foreground">
              <Trans>
                Comes back{" "}
                <DateTime value={selected.reviewAt} variant="absolute" />
              </Trans>
            </p>
          )}
        </Row>
      )}

      {isChatChannel(conversation.channel) && (
        <Row label={t`Answered by`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="pt-1">
              {conversation.attendedBy === "Agent"
                ? t`The AI agent`
                : t`A person`}
            </span>
            {write && open && (
              <Button
                size="sm"
                variant="secondary"
                isLoading={action.isPending}
                onClick={() =>
                  action.submit("setAttendedBy", {
                    attendedBy:
                      conversation.attendedBy === "Agent" ? "Person" : "Agent"
                  })
                }
              >
                {conversation.attendedBy === "Agent"
                  ? t`Answer myself`
                  : t`Give it to the AI`}
              </Button>
            )}
          </div>
          {origin && (
            <p className="mt-1 truncate text-xs text-muted-foreground">
              {origin.url ? (
                <a
                  className="underline"
                  href={origin.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {origin.title ?? t`Came from an ad`}
                </a>
              ) : origin.type === "direct" ? (
                t`Wrote directly`
              ) : (
                (origin.title ?? origin.type)
              )}
            </p>
          )}
        </Row>
      )}

      <Row label={t`With`}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="sm"
              variant="secondary"
              rightIcon={<LuChevronDown />}
              isDisabled={!write}
            >
              {conversation.counterparty
                ? counterparties[conversation.counterparty]
                : t`Not set`}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {(
              Object.keys(counterparties) as (keyof typeof counterparties)[]
            ).map((key) => (
              <DropdownMenuItem
                key={key}
                onClick={() =>
                  action.submit("setCounterparty", { counterparty: key })
                }
              >
                {counterparties[key]}
              </DropdownMenuItem>
            ))}
            {conversation.counterparty && (
              <DropdownMenuItem
                onClick={() => action.submit("setCounterparty")}
              >
                <Trans>Not set</Trans>
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </Row>

      <Row label={t`Type`}>
        {selected ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="sm"
                variant="secondary"
                rightIcon={<LuChevronDown />}
                isDisabled={!write}
              >
                {caseType?.name ?? t`No type`}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {caseTypes
                .filter((c) => c.active)
                .map((c) => (
                  <DropdownMenuItem
                    key={c.id}
                    onClick={() =>
                      action.submit("setCaseType", {
                        caseId: selected.id,
                        caseTypeId: c.id
                      })
                    }
                  >
                    {c.name}
                  </DropdownMenuItem>
                ))}
              {selected.caseTypeId && (
                <DropdownMenuItem
                  onClick={() =>
                    action.submit("setCaseType", { caseId: selected.id })
                  }
                >
                  <Trans>No type</Trans>
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            isDisabled={!write}
            onClick={() => setDialog("openCase")}
          >
            <Trans>Open a case</Trans>
          </Button>
        )}
      </Row>

      <Row label={t`Assigned`}>
        <div className="flex flex-wrap items-center gap-2">
          <Assignee
            id={conversation.id}
            table="inboxConversation"
            size="sm"
            value={conversation.assignee ?? undefined}
            isReadOnly={!write || !open}
            onAssign={(userId) =>
              userId && action.submit("assign", { assignee: userId })
            }
          />
          {write && open && conversation.assignee !== viewer.userId && (
            <Button
              size="sm"
              variant="secondary"
              isLoading={action.isPending}
              onClick={() => action.submit("take")}
            >
              <Trans>Take</Trans>
            </Button>
          )}
        </div>
      </Row>

      <Row label={t`Follow-up`}>
        <div className="flex flex-wrap items-center gap-2">
          <FollowUp
            date={conversation.followUpDate}
            overdue={overdue === "followUp"}
            disabled={!write || !open || !mayFollowUp}
            onSet={(date) =>
              action.submit("setFollowUp", { followUpDate: date })
            }
            onClear={() => action.submit("clearFollowUp")}
          />
          {write && open && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setDialog("transfer")}
            >
              <Trans context="inbox action">Transfer</Trans>
            </Button>
          )}
        </div>
      </Row>

      {selected && (
        <>
          <Row label={t`Next step`}>
            <InlineText
              key={`next-${selected.id}`}
              value={selected.nextStep ?? ""}
              placeholder={t`Add the next step`}
              rows={2}
              disabled={!write}
              onSave={(text) =>
                action.submit("setNextStep", {
                  caseId: selected.id,
                  nextStep: text
                })
              }
            />
          </Row>
          <Row label={t`Missing`}>
            <InlineText
              key={`missing-${selected.id}`}
              value={selected.missing.join("\n")}
              placeholder={t`One item per line`}
              rows={3}
              disabled={!write}
              asList
              onSave={(text) =>
                action.submit("setMissing", {
                  caseId: selected.id,
                  missing: text
                })
              }
            />
            {write &&
              windowOpen &&
              conversation.channel !== "Internal" &&
              selected.missing.length > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  className="mt-1"
                  onClick={() =>
                    onDraft({
                      tab: "reply",
                      text: missingDataDraft(selected.missing, {
                        greeting: t`Hello,`,
                        ask: t`To continue we need:`
                      })
                    })
                  }
                >
                  <Trans>Ask for the data</Trans>
                </Button>
              )}
          </Row>
        </>
      )}

      <Row label={t`Linked`}>
        <div className="space-y-1 text-sm">
          {conversation.customerId ? (
            <Link
              className="block truncate underline"
              to={path.to.customerDetails(conversation.customerId)}
            >
              {customers.find((c) => c.id === conversation.customerId)?.name ??
                t`Customer`}
            </Link>
          ) : null}
          {selected?.quoteId && (
            <div className="flex items-center gap-2">
              <Link
                className="block underline"
                to={path.to.quote(selected.quoteId)}
              >
                <Trans>Quote</Trans>
              </Link>
              {write && isActiveCase(selected) && (
                <button
                  type="button"
                  className="text-xs text-muted-foreground hover:text-foreground"
                  onClick={() =>
                    action.submit("clearQuote", { caseId: selected.id })
                  }
                >
                  <Trans>Unlink quote</Trans>
                </button>
              )}
            </div>
          )}
          {selected?.salesOrderId && (
            <div className="flex items-center gap-2">
              <Link
                className="block underline"
                to={path.to.salesOrder(selected.salesOrderId)}
              >
                <Trans>Sales order</Trans>
              </Link>
              {write && isActiveCase(selected) && (
                <button
                  type="button"
                  className="text-xs text-muted-foreground hover:text-foreground"
                  onClick={() =>
                    action.submit("clearSalesOrder", { caseId: selected.id })
                  }
                >
                  <Trans>Unlink sales order</Trans>
                </button>
              )}
            </div>
          )}
          {write && selected && isActiveCase(selected) && (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setDialog("quote")}
              >
                {selected.quoteId ? t`Change quote` : t`Link a quote`}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setDialog("salesOrder")}
              >
                {selected.salesOrderId
                  ? t`Change sales order`
                  : t`Link a sales order`}
              </Button>
            </div>
          )}
          {write && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setDialog("customer")}
            >
              {conversation.customerId
                ? t`Change customer`
                : t`Link a customer`}
            </Button>
          )}
          {selected &&
            isActiveCase(selected) &&
            conversation.customerId &&
            !data.visits &&
            !data.visitsFailed &&
            permissions.has({ "service.visits": "Create" }) && (
              <Button asChild size="sm" variant="secondary">
                <Link
                  to={`${path.to.serviceVisitNew}?${new URLSearchParams({ customerId: conversation.customerId })}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Trans context="visit">Schedule visit</Trans>
                </Link>
              </Button>
            )}
        </div>
      </Row>

      {conversation.customerId && (data.visits || data.visitsFailed) && (
        <Row label={t({ message: "Visits", context: "visit" })}>
          <CustomerVisits
            data={data}
            salesOrderId={selected?.salesOrderId ?? null}
          />
        </Row>
      )}

      {cases.length > 0 && (
        <Row label={t`Cases`}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="sm"
                variant="secondary"
                rightIcon={<LuChevronDown />}
              >
                {cases.length === 1 ? t`1 case` : t`${cases.length} cases`}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-56">
              {cases.map((c) => (
                <DropdownMenuItem key={c.id} onClick={() => onSelectCase(c.id)}>
                  <span className="truncate">
                    {c.title || t`Untitled case`}
                  </span>
                  <span className="ml-2 text-xs text-muted-foreground">
                    {statusLabels[c.status]}
                  </span>
                </DropdownMenuItem>
              ))}
              {write && selected && isActiveCase(selected) && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => setDialog("discard")}>
                    <Trans>Discard this case</Trans>
                  </DropdownMenuItem>
                  {activeCases
                    .filter((c) => c.id !== selected.id)
                    .map((c) => (
                      <DropdownMenuItem
                        key={`merge-${c.id}`}
                        onClick={() => {
                          // The merged case ends discarded: stay on the one that goes on.
                          onSelectCase(c.id);
                          action.submit("mergeCase", {
                            caseId: selected.id,
                            intoCaseId: c.id
                          });
                        }}
                      >
                        {t`Merge into ${c.title || t`Untitled case`}`}
                      </DropdownMenuItem>
                    ))}
                </>
              )}
              {write && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => setDialog("openCase")}>
                    <Trans>Open another case</Trans>
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </Row>
      )}

      {data.otherConversations.length > 0 && (
        <Row label={t`Same contact`}>
          <ul className="space-y-1">
            {data.otherConversations.map((c) => (
              <li key={c.id} className="truncate">
                <Link
                  className="underline"
                  to={path.to.inboxConversation(c.id)}
                >
                  #{c.ticketNumber}
                </Link>{" "}
                <span className="text-muted-foreground">
                  {c.subject || channelLabel(c.channel as InboxChannel)}
                </span>
              </li>
            ))}
          </ul>
        </Row>
      )}

      <PromptDialog
        open={dialog === "ready"}
        title={t`Ready to close`}
        label={t`What was delivered?`}
        submitLabel={t`Mark as ready`}
        min={3}
        max={500}
        isPending={action.isPending}
        onClose={close}
        onSubmit={(note) =>
          selected &&
          action.submit("setCaseStatus", {
            caseId: selected.id,
            status: "Ready",
            note
          })
        }
      />
      <PromptDialog
        open={dialog === "propose"}
        title={t`Propose closing`}
        label={t`What was delivered?`}
        submitLabel={t`Propose`}
        min={3}
        max={500}
        isPending={action.isPending}
        onClose={close}
        onSubmit={(note) => action.submit("proposeClose", { note })}
      />
      <PromptDialog
        open={dialog === "return"}
        title={t`Return to the team`}
        label={t`Reason (optional)`}
        submitLabel={t({ message: "Return", context: "inbox action" })}
        min={0}
        max={500}
        isPending={action.isPending}
        onClose={close}
        onSubmit={(reason) => action.submit("returnClose", { reason })}
      />
      <PromptDialog
        open={dialog === "discard"}
        title={t`Discard case`}
        label={t`Why?`}
        submitLabel={t`Discard`}
        min={3}
        max={500}
        isPending={action.isPending}
        onClose={close}
        onSubmit={(reason) => {
          if (!selected) return;
          const next = activeCases.find((c) => c.id !== selected.id);
          if (next) onSelectCase(next.id);
          action.submit("discardCase", { caseId: selected.id, reason });
        }}
      />
      <PromptDialog
        open={dialog === "openCase"}
        title={t`Open a case`}
        description={t`Give the case a title.`}
        label={t`Title`}
        submitLabel={t`Open`}
        min={1}
        max={200}
        isPending={action.isPending}
        onClose={close}
        onSubmit={(title) => action.submit("openCase", { title })}
      />
      <TransferDialog
        open={dialog === "transfer"}
        conversationId={conversation.id}
        currentAssignee={conversation.assignee}
        mayFollowUp={mayFollowUp}
        onClose={close}
      />
      <LinkDialog
        open={dialog === "quote"}
        documentType="quote"
        customerId={conversation.customerId}
        isPending={action.isPending}
        onClose={close}
        onSubmit={(quoteId) =>
          selected &&
          action.submit("setQuote", { caseId: selected.id, quoteId })
        }
      />
      <LinkDialog
        open={dialog === "salesOrder"}
        documentType="salesOrder"
        customerId={conversation.customerId}
        isPending={action.isPending}
        onClose={close}
        onSubmit={(salesOrderId) =>
          selected &&
          action.submit("setSalesOrder", { caseId: selected.id, salesOrderId })
        }
      />
      <CustomerDialog
        open={dialog === "customer"}
        current={conversation.customerId}
        isPending={action.isPending}
        onClose={close}
        onSubmit={(customerId) => action.submit("linkCustomer", { customerId })}
      />
    </div>
  );
}

function FollowUp({
  date,
  overdue,
  disabled,
  onSet,
  onClear
}: {
  date: string | null;
  overdue: boolean;
  disabled: boolean;
  onSet: (date: string) => void;
  onClear: () => void;
}) {
  const { t } = useLingui();
  const [value, setValue] = useState("");
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="secondary" isDisabled={disabled}>
          {date ? (
            <span className={overdue ? "text-destructive" : undefined}>
              <DateTime value={date.slice(0, 10)} variant="date" />
            </span>
          ) : (
            t`Set a day`
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="space-y-2 p-3">
        <input
          type="date"
          aria-label={t`Follow-up day`}
          value={value || (date ?? "").slice(0, 10)}
          onChange={(e) => setValue(e.target.value)}
          className="h-9 w-full rounded-lg bg-background px-2 text-sm shadow-button-base max-md:h-11 max-md:text-base"
        />
        <div className="flex gap-2">
          <Button size="sm" isDisabled={!value} onClick={() => onSet(value)}>
            <Trans>Save</Trans>
          </Button>
          {date && (
            <Button size="sm" variant="secondary" onClick={onClear}>
              <Trans>Clear</Trans>
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Text that shows as plain text until it is clicked, then edits with Save and Cancel. */
function InlineText({
  value,
  placeholder,
  rows,
  disabled,
  asList,
  onSave
}: {
  value: string;
  placeholder: string;
  rows: number;
  disabled: boolean;
  asList?: boolean;
  onSave: (text: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  if (draft === null) {
    const lines = asList ? value.split("\n").filter(Boolean) : [];
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={() => setDraft(value)}
        className="w-full rounded-lg px-1 py-0.5 text-left hover:bg-accent disabled:hover:bg-transparent"
      >
        {value ? (
          asList ? (
            <ul className="list-disc pl-4">
              {lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : (
            <span className="whitespace-pre-wrap break-words">{value}</span>
          )
        ) : (
          <span className="text-muted-foreground">{placeholder}</span>
        )}
      </button>
    );
  }
  return (
    <div className="space-y-2">
      <Textarea
        rows={rows}
        value={draft}
        autoFocus
        onChange={(e) => setDraft(e.target.value)}
      />
      <div className="flex gap-2">
        <Button
          size="sm"
          onClick={() => {
            onSave(draft);
            setDraft(null);
          }}
        >
          <Trans>Save</Trans>
        </Button>
        <Button size="sm" variant="solid" onClick={() => setDraft(null)}>
          <Trans>Cancel</Trans>
        </Button>
      </div>
    </div>
  );
}
