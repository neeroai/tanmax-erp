// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { getQuoteDisplayId } from "@carbon/documents/utils";
import {
  Button,
  Copy,
  DropdownMenuIcon,
  DropdownMenuItem,
  DropdownMenuSeparator,
  Input,
  InputGroup,
  InputRightElement,
  MENU_ITEM_SHORTCUTS,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  toast,
  toastError,
  useDisclosure,
  useViewport
} from "@carbon/react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useEffect, useState } from "react";
import {
  LuCheck,
  LuCircleX,
  LuCopy,
  LuHistory,
  LuFile,
  LuLoaderCircle
} from "react-icons/lu";
import { Link, useFetcher, useNavigate, useParams } from "react-router";
import { RevisionSuffix } from "~/components";
import { useAuditLog } from "~/components/AuditLog";
import { useDocumentEditModal } from "~/components/DocumentEditModal";
import { usePanels } from "~/components/Layout";
import { RecordAction, RecordHeader } from "~/components/Layout/RecordHeader";
import { usePermissions, useRouteData, useUser } from "~/hooks";
import { primaryAction } from "~/modules/sales/quotes.tanmax.accion";
import { quoteTotalsFromRows } from "~/modules/sales/quotes.tanmax.agregados";
import type { QuoteBlocker } from "~/modules/sales/quotes.tanmax.bloqueos";
import { isDiscardable } from "~/modules/sales/quotes.tanmax.descarte";
import { EDITABLE_STATUSES } from "~/modules/sales/quotes.tanmax.estados";
import {
  currentRevisionId,
  isCurrentRevision,
  REVISABLE_STATUSES
} from "~/modules/sales/quotes.tanmax.revisiones";
import { quoteToSalesOrderPermission } from "~/modules/shared/shared.utils";
import { path } from "~/utils/path";
import { isSinPlano } from "../../quotes.tanmax.alta";
import {
  readGlobalDiscount,
  withGlobalDiscount
} from "../../quotes.tanmax.totales";
import type {
  Opportunity,
  Quotation,
  QuotationLine,
  QuotationPrice,
  QuotationShipment
} from "../../types";
import DiscardRequestDialog, {
  useCanRequestDiscard
} from "./DiscardRequestDialog";
import QuoteBlockers from "./QuoteBlockers";
import QuoteCopyModal from "./QuoteCopyModal";
import QuoteFinalizeModal from "./QuoteFinalizeModal";
import QuoteRevisions from "./QuoteRevisions";
import { SaveStatusText, useQuoteSaveStatus } from "./QuoteSaveStatus";
import QuoteStatus from "./QuoteStatus";
import QuoteToOrderDrawer from "./QuoteToOrderDrawer";

const QuoteHeader = () => {
  const { t } = useLingui();
  const permissions = usePermissions();
  const { quoteId } = useParams();
  if (!quoteId) throw new Error("quoteId not found");
  const documentEdit = useDocumentEditModal("quote", quoteId);

  const { company } = useUser();
  const { toggleExplorer, toggleProperties } = usePanels();

  const routeData = useRouteData<{
    quote: Quotation;
    revisionIds?: number[];
    blockers?: QuoteBlocker[];
    lifecycle?: string;
    vigencia?: string;
    conversationId?: string | null;
    lines: QuotationLine[];
    opportunity: Opportunity;
    customer: { name: string | null } | null;
    prices: QuotationPrice[];
    shipment: QuotationShipment;
  }>(path.to.quote(quoteId));

  const eligibleLines = routeData?.lines.filter(
    (line) => line.status !== "No Quote"
  );

  const finalizeModal = useDisclosure();
  const convertToOrderModal = useDisclosure();
  const shareModal = useDisclosure();
  const createRevisionModal = useDisclosure();
  const copyModal = useDisclosure();
  const revisionsModal = useDisclosure();
  const [asRevision, setAsRevision] = useState(false);

  const statusFetcher = useFetcher<{}>();
  const discardModal = useDisclosure();
  const canRequestDiscard = useCanRequestDiscard();

  const { trigger: auditLogTrigger, drawer: auditLogDrawer } = useAuditLog({
    entityType: "salesQuote",
    entityId: quoteId,
    companyId: company.id,
    variant: "dropdown"
  });

  // Phones lead the action bar with the step the desktop highlights; Lost
  // sits beside Won while the quote is out with the customer.
  const isDraft = routeData?.quote?.status === "Draft";
  const isExpired = routeData?.quote?.status === "Expired";
  // A quote replaced by a newer revision (COT-D7) offers no action.
  const revisionIds = routeData?.revisionIds ?? [];
  const isCurrent = isCurrentRevision(
    routeData?.quote?.revisionId ?? 0,
    revisionIds
  );
  const supersededBy = currentRevisionId(revisionIds) + 1;
  // Only a quote in review is editable; «Guardar» is hidden otherwise.
  const editable =
    isCurrent && EDITABLE_STATUSES.includes(routeData?.quote?.status ?? "");
  const saveStatus = useQuoteSaveStatus();
  // Commits the field being edited: its blur saves it.
  const save = () => {
    (document.activeElement as HTMLElement | null)?.blur();
  };
  const canIssueRevision =
    isCurrent &&
    REVISABLE_STATUSES.includes(routeData?.quote?.status ?? "") &&
    permissions.has({ "sales.quotes": "Create" });
  const issueRevision = () => {
    setAsRevision(true);
    createRevisionModal.onOpen();
  };
  const primary = primaryAction(
    routeData?.lifecycle ?? routeData?.quote?.status ?? "",
    isCurrent
  );
  const navigate = useNavigate();
  const salesOrderId = routeData?.opportunity?.salesOrders?.[0]?.id;
  const { isPhone } = useViewport();
  const isReopenDisabled =
    !isCurrent ||
    isDraft ||
    (routeData?.opportunity?.salesOrders.length ?? 0) > 0 ||
    statusFetcher.state !== "idle" ||
    !permissions.has({ "sales.quotes": "Edit" });
  const reopen = () => {
    statusFetcher.submit(
      { status: "Draft" },
      {
        method: "post",
        action: path.to.quoteStatus(quoteId)
      }
    );
  };
  const menuItems = (
    <>
      {auditLogTrigger}
      <DropdownMenuSeparator />
      <DropdownMenuItem
        shortcut={MENU_ITEM_SHORTCUTS.copy}
        onClick={() => {
          setAsRevision(false);
          createRevisionModal.onOpen();
        }}
      >
        <DropdownMenuIcon icon={<LuCopy />} />
        <Trans context="quote">Duplicate quote</Trans>
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={!permissions.has({ "sales.quotes": "Create" })}
        onClick={copyModal.onOpen}
      >
        <DropdownMenuIcon icon={<LuCopy />} />
        <Trans context="quote">Copy to another customer</Trans>
      </DropdownMenuItem>
      <DropdownMenuItem onClick={revisionsModal.onOpen}>
        <DropdownMenuIcon icon={<LuHistory />} />
        <Trans context="quote">Revisions</Trans>
      </DropdownMenuItem>
      <DropdownMenuItem disabled={isReopenDisabled} onClick={reopen}>
        <DropdownMenuIcon icon={<LuLoaderCircle />} />
        <Trans>Reopen</Trans>
      </DropdownMenuItem>
      {/* Not offered below 640 px (COT-E11). */}
      {canRequestDiscard ? (
        <DropdownMenuItem
          destructive
          disabled={
            !isCurrent ||
            !isDiscardable(routeData?.quote?.status ?? "") ||
            !permissions.has({ "sales.quotes": "Edit" })
          }
          onClick={discardModal.onOpen}
        >
          <DropdownMenuIcon icon={<LuCircleX />} />
          <Trans context="quote">Discard</Trans>
        </DropdownMenuItem>
      ) : null}
    </>
  );
  // COT-E7: «Vencida» is the computed label; the stored status stays.
  const statusBadge = (
    <QuoteStatus
      status={
        (routeData?.lifecycle ?? routeData?.quote?.status) as Parameters<
          typeof QuoteStatus
        >[0]["status"]
      }
    />
  );
  const blockers = routeData?.blockers ?? [];
  const { total, incompleto } = quoteTotalsFromRows(
    (routeData?.lines ?? [])
      .filter((line) => line.status !== "No Quote")
      .map((line) => ({
        id: line.id!,
        quantity: line.quantity,
        customFields: line.customFields
      })),
    routeData?.prices ?? [],
    readGlobalDiscount(routeData?.quote?.customFields)
  );
  // The ID with its revision (desktop title).
  const titleNode = (
    <span className="flex items-center gap-0">
      <span>{routeData?.quote?.quoteId}</span>
      <RevisionSuffix revisionId={routeData?.quote?.revisionId} />
    </span>
  );
  // Phones: the customer under the hero, then the revision the app bar
  // title (the ID alone) does not show.
  const revisionId = routeData?.quote?.revisionId ?? 0;
  const versionNumber = revisionId + 1;
  const heroSubtitle =
    [
      routeData?.customer?.name,
      routeData?.quote
        ? t({ message: `Version ${versionNumber}`, context: "quote" })
        : null
    ]
      .filter(Boolean)
      .join(" · ") || undefined;
  return (
    <>
      <RecordHeader
        title={titleNode}
        subtitle={heroSubtitle}
        titleTo={path.to.quoteDetails(quoteId)}
        copyValue={getQuoteDisplayId(routeData?.quote)}
        menu={menuItems}
        status={statusBadge}
        onToggleExplorer={toggleExplorer}
        onToggleProperties={toggleProperties}
        actions={
          <>
            {isSinPlano(routeData?.quote?.customFields) ? null : (
              <RecordAction slot="overflow">
                <Button
                  variant="secondary"
                  isDisabled
                  title={t({ message: "Prototype", context: "quote" })}
                >
                  <Trans context="quote">Drawing</Trans>
                </Button>
              </RecordAction>
            )}
            <RecordAction slot="overflow">
              <Button
                variant="secondary"
                isDisabled={!routeData?.conversationId}
                title={
                  routeData?.conversationId
                    ? undefined
                    : t({
                        message:
                          "No Inbox conversation is linked to this quote",
                        context: "quote"
                      })
                }
                onClick={() => {
                  if (routeData?.conversationId)
                    navigate(
                      path.to.inboxConversation(routeData.conversationId)
                    );
                }}
              >
                <Trans context="quote">Chat</Trans>
              </Button>
            </RecordAction>
            <RecordAction slot="icon">
              {/* No asChild: on phones the icon presentation adds its own child to the Slot. */}
              <Button
                variant="secondary"
                leftIcon={<LuFile />}
                onClick={() =>
                  window.open(path.to.file.quote(quoteId), "_blank", "noopener")
                }
              >
                <Trans context="quote">PDF</Trans>
              </Button>
            </RecordAction>
            {editable ? (
              <RecordAction slot="overflow">
                <Button
                  variant="secondary"
                  isDisabled={saveStatus.phase === "saving"}
                  onClick={save}
                >
                  <Trans context="quote">Save</Trans>
                </Button>
                <SaveStatusText status={saveStatus} />
              </RecordAction>
            ) : null}
            {primary ? (
              <RecordAction slot="primary">
                {primary === "order" ? (
                  <Button
                    variant={salesOrderId ? "primary" : "secondary"}
                    isDisabled={!salesOrderId}
                    title={
                      salesOrderId
                        ? undefined
                        : t({ message: "No linked order", context: "quote" })
                    }
                    onClick={() => navigate(path.to.salesOrder(salesOrderId!))}
                  >
                    <Trans context="quote">View order</Trans>
                  </Button>
                ) : primary === "approve" ? (
                  <div className="flex w-full flex-col gap-2">
                    {/* Below 640 px the blockers sit right above the button (COT-J1). */}
                    {isPhone ? <QuoteBlockers blockers={blockers} /> : null}
                    <Button
                      variant="primary"
                      className="max-sm:h-11 max-sm:w-full"
                      isDisabled={
                        !permissions.has({ "sales.quotes": "Create" }) ||
                        blockers.length > 0
                      }
                      onClick={finalizeModal.onOpen}
                    >
                      <Trans context="quote">Approve and send</Trans>
                    </Button>
                  </div>
                ) : primary === "revise" ? (
                  <Button
                    variant="primary"
                    isDisabled={!canIssueRevision}
                    onClick={issueRevision}
                  >
                    <Trans context="quote">Issue revision</Trans>
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    isDisabled={!permissions.has(quoteToSalesOrderPermission)}
                    onClick={convertToOrderModal.onOpen}
                  >
                    <Trans context="quote">Convert to order</Trans>
                  </Button>
                )}
              </RecordAction>
            ) : null}
            {primary === "revise" ? (
              <RecordAction slot="overflow">
                <Button
                  variant="secondary"
                  isDisabled={!permissions.has(quoteToSalesOrderPermission)}
                  onClick={convertToOrderModal.onOpen}
                >
                  <Trans context="quote">Convert to order</Trans>
                </Button>
              </RecordAction>
            ) : isCurrent ? (
              <RecordAction slot="overflow">
                <Button
                  variant="secondary"
                  isDisabled={!canIssueRevision}
                  onClick={issueRevision}
                >
                  <Trans context="quote">Issue revision</Trans>
                </Button>
              </RecordAction>
            ) : (
              <RecordAction slot="overflow">
                <span className="text-sm text-muted-foreground">
                  {t({
                    message: `Replaced by revision ${supersededBy}`,
                    context: "quote"
                  })}
                </span>
              </RecordAction>
            )}

            {/* Phones: an Expired quote has no other step, so Reopen (also
                in the ⋯ menu) leads the action bar. */}
            {isPhone && isExpired && (
              <RecordAction slot="primary">
                <Button
                  leftIcon={<LuLoaderCircle />}
                  isDisabled={isReopenDisabled}
                  isLoading={
                    statusFetcher.state !== "idle" &&
                    statusFetcher.formData?.get("status") === "Draft"
                  }
                  onClick={reopen}
                >
                  <Trans>Reopen</Trans>
                </Button>
              </RecordAction>
            )}
          </>
        }
      />
      <QuoteFinalizeModal
        open={finalizeModal.isOpen}
        quote={routeData?.quote}
        blockers={blockers}
        vigencia={routeData?.vigencia ?? null}
        total={incompleto ? null : total}
        customerName={routeData?.customer?.name ?? null}
        onClose={finalizeModal.onClose}
        // @ts-expect-error TS2339 - TODO: fix type
        defaultCc={routeData?.defaultCc ?? []}
      />
      <DiscardRequestDialog
        quoteIds={discardModal.isOpen ? [quoteId] : []}
        open={discardModal.isOpen}
        onClose={discardModal.onClose}
      />
      <QuoteCopyModal
        quoteId={quoteId}
        open={copyModal.isOpen}
        onClose={copyModal.onClose}
      />
      <QuoteRevisions
        quoteId={quoteId}
        open={revisionsModal.isOpen}
        onClose={revisionsModal.onClose}
        onIssue={canIssueRevision ? issueRevision : undefined}
      />
      <CreateRevisionModal
        open={createRevisionModal.isOpen}
        quote={routeData?.quote}
        asRevision={asRevision}
        onClose={createRevisionModal.onClose}
      />
      <ShareQuoteModal
        open={shareModal.isOpen}
        id={quoteId}
        externalLinkId={routeData?.quote.externalLinkId ?? undefined}
        onClose={shareModal.onClose}
      />
      {/* we use isOpen so we don't lose state */}
      <QuoteToOrderDrawer
        isOpen={convertToOrderModal.isOpen}
        onClose={convertToOrderModal.onClose}
        quote={routeData?.quote!}
        lines={eligibleLines ?? []}
        pricing={withGlobalDiscount(
          routeData?.prices ?? [],
          readGlobalDiscount(routeData?.quote?.customFields)
        )}
      />
      {auditLogDrawer}
      {documentEdit.modal}
    </>
  );
};

export default QuoteHeader;

function CreateRevisionModal({
  open,
  quote,
  asRevision,
  onClose
}: {
  open: boolean;
  quote?: Quotation;
  asRevision: boolean;
  onClose: () => void;
}) {
  if (!quote) return null;
  return (
    <Modal open={open} onOpenChange={onClose}>
      <ModalContent>
        <CreateRevisionBody
          quote={quote}
          asRevision={asRevision}
          onClose={onClose}
        />
      </ModalContent>
    </Modal>
  );
}

function CreateRevisionBody({
  quote,
  asRevision,
  onClose
}: {
  quote: Quotation;
  asRevision: boolean;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const [newQuoteId, setNewQuoteId] = useState<string | null>(null);
  const fetcher = useFetcher<
    | { success: false; message: string }
    | { success: true; data: { newQuoteId: string } }
  >();

  useEffect(() => {
    if (fetcher.data?.success === false) {
      toastError(fetcher.data.message, fetcher.data);
    }

    if (fetcher.data?.success === true) {
      toast.success(
        asRevision
          ? t({ message: "Revision issued", context: "quote" })
          : t({ message: "Quote duplicated", context: "quote" })
      );
      setNewQuoteId(fetcher.data?.data.newQuoteId ?? null);
    }
    // oxlint-disable-next-line react/exhaustive-deps -- suppressed due to migration
  }, [fetcher.data?.success, t]);

  return (
    <>
      <ModalHeader>
        <ModalTitle>
          {asRevision ? (
            <Trans context="quote">Issue revision</Trans>
          ) : (
            <Trans context="quote">Duplicate quote</Trans>
          )}
        </ModalTitle>
        <ModalDescription>
          {asRevision ? (
            <Trans context="quote">
              A new editable revision is created, and this one stays as sent.
            </Trans>
          ) : (
            <Trans context="quote">Create a quote with a new folio</Trans>
          )}
        </ModalDescription>
      </ModalHeader>
      {newQuoteId ? (
        <>
          <ModalBody>
            <div className="flex flex-col items-center justify-center py-8">
              <div>
                <LuCheck className="w-16 h-16 text-green-500" />
              </div>
              <h2 className="animate-fade-in">
                <Trans>The quote has been created</Trans>
              </h2>
            </div>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={onClose}>
              <Trans>Cancel</Trans>
            </Button>
            <Button asChild>
              <Link to={path.to.quoteDetails(newQuoteId)}>
                <Trans>Open</Trans>
              </Link>
            </Button>
          </ModalFooter>
        </>
      ) : (
        <ModalFooter>
          <Button variant="secondary" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <fetcher.Form
            method="post"
            action={path.to.quoteDuplicate(quote.id!)}
          >
            <input type="hidden" name="quoteId" value={quote?.id ?? ""} />
            <input
              type="hidden"
              name="asRevision"
              value={asRevision ? "true" : "false"}
            />
            <Button
              isLoading={fetcher.state !== "idle"}
              isDisabled={fetcher.state !== "idle"}
              variant="primary"
              type="submit"
            >
              {asRevision ? (
                <Trans context="quote">Issue revision</Trans>
              ) : (
                <Trans context="quote">Duplicate quote</Trans>
              )}
            </Button>
          </fetcher.Form>
        </ModalFooter>
      )}
    </>
  );
}

function ShareQuoteModal({
  open,
  id,
  externalLinkId,
  onClose
}: {
  open: boolean;
  id?: string;
  externalLinkId?: string;
  onClose: () => void;
}) {
  const { t } = useLingui();
  if (!externalLinkId) return null;
  if (typeof window === "undefined") return null;

  const digitalQuoteUrl = `${window.location.origin}${path.to.externalQuote(
    externalLinkId
  )}`;
  return (
    <Modal
      open={open}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      <ModalContent>
        <ModalHeader>
          <ModalTitle>
            <Trans>Share Quote</Trans>
          </ModalTitle>
          <ModalDescription>
            <Trans>Copy this link to share the quote with a customer</Trans>
          </ModalDescription>
        </ModalHeader>
        <ModalBody>
          <InputGroup>
            <Input aria-label={t`Share link`} value={digitalQuoteUrl} />
            <InputRightElement>
              <Copy text={digitalQuoteUrl} />
            </InputRightElement>
          </InputGroup>
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" onClick={onClose}>
            <Trans>Close</Trans>
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
