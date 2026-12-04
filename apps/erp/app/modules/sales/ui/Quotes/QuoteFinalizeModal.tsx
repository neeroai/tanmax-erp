// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { getQuoteDisplayId } from "@carbon/documents/utils";
import { ValidatedForm } from "@carbon/form";
import {
  Button,
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  VStack
} from "@carbon/react";
import {
  DEFAULT_CURRENCY_DECIMALS,
  formatDate,
  formatMoney
} from "@carbon/utils";
import { Trans, useLingui } from "@lingui/react/macro";
import { useRuleViolations } from "@tanmax/plataforma/rules";
import { useState } from "react";
import { LuFileText } from "react-icons/lu";
import { useParams } from "react-router";
import {
  Boolean,
  CustomerContact,
  EmailRecipients,
  Hidden,
  Input,
  TextArea
} from "~/components/Form";
import { useCompanySettings } from "~/hooks/useCompanySettings";
import { useIntegrations } from "~/hooks/useIntegrations";
import { path } from "~/utils/path";
import type { QuoteBlocker } from "../../quotes.tanmax.bloqueos";
import { MAX_MESSAGE, MAX_SUBJECT } from "../../quotes.tanmax.correo";
import { hasFolio } from "../../quotes.tanmax.envio";
import { quoteFinalizeValidator } from "../../sales.models";
import type { Quotation } from "../../types";
import QuoteBlockers from "./QuoteBlockers";

type QuoteFinalizeModalProps = {
  open?: boolean;
  onClose: () => void;
  quote?: Quotation;
  blockers: readonly QuoteBlocker[];
  /** The last valid day (YYYY-MM-DD). */
  vigencia: string | null;
  /** null: a line has no price, shown «—». */
  total: number | null;
  customerName: string | null;
  defaultCc?: string[];
};

/** «Aprobar y enviar»: the one act that gives the folio, the PDF and the email (COT-D14). */
const QuoteFinalizeModal = ({
  open = true,
  onClose,
  ...props
}: QuoteFinalizeModalProps) => (
  <Drawer
    open={open}
    onOpenChange={(open) => {
      if (!open) onClose();
    }}
  >
    <DrawerContent size="md" overlay={false}>
      <QuoteFinalizeBody onClose={onClose} {...props} />
    </DrawerContent>
  </Drawer>
);

const QuoteFinalizeBody = ({
  quote,
  blockers,
  vigencia,
  total,
  customerName,
  onClose,
  defaultCc = []
}: Omit<QuoteFinalizeModalProps, "open">) => {
  const { t } = useLingui();
  const { quoteId } = useParams();
  if (!quoteId) throw new Error("quoteId not found");

  // A quote that breaks a sales rule opens the shared violations modal.
  const ruleViolations = useRuleViolations({
    action: path.to.quoteFinalize(quoteId),
    onSuccess: onClose
  });
  const { fetcher } = ruleViolations;
  const isSubmitting = fetcher.state !== "idle";
  const canEmail = useIntegrations().has("email");
  const digitalQuoteEnabled = useCompanySettings()?.digitalQuoteEnabled;
  const [contactMissingEmail, setContactMissingEmail] = useState(false);

  const custom = (quote?.customFields ?? {}) as Record<string, unknown>;
  const project =
    (typeof custom.proyecto === "string" && custom.proyecto) ||
    customerName ||
    "";
  const folio =
    quote?.quoteId && hasFolio(quote.quoteId) ? getQuoteDisplayId(quote) : "";
  const until = vigencia ? formatDate(vigencia, undefined, "es-MX") : "—";
  const label = t({ message: "Quote", context: "quote" });
  const subject = folio ? `${label} ${folio}` : label;

  return (
    <ValidatedForm
      method="post"
      validator={quoteFinalizeValidator}
      action={path.to.quoteFinalize(quoteId)}
      defaultValues={{
        notification: canEmail ? "Email" : "None",
        customerContact: quote?.customerContactId ?? undefined,
        cc: defaultCc,
        subject: project ? `${subject} · ${project}` : subject,
        message: [
          t({ message: "Hello:", context: "quote" }),
          t({
            message: `Here is the quote for ${project}, valid until ${until}.`,
            context: "quote"
          }),
          t({ message: "Best regards.", context: "quote" })
        ].join("\n\n"),
        emailOrderOnAcceptance: true
      }}
      fetcher={fetcher}
      className="flex min-h-0 flex-1 flex-col"
    >
      <DrawerHeader>
        <DrawerTitle>
          <Trans context="quote">Approve and send</Trans>
        </DrawerTitle>
        <p className="text-sm text-muted-foreground">
          <Trans context="quote">
            The PDF is created with its folio and sent to the customer in the
            same act.
          </Trans>
        </p>
        <p className="text-sm font-medium tabular-nums">
          {t({ message: "Total", context: "quote" })}{" "}
          {total === null
            ? "—"
            : formatMoney(total, "en-US", "USD", DEFAULT_CURRENCY_DECIMALS)}
          {" · "}
          {t({ message: `valid until ${until}`, context: "quote" })}
        </p>
      </DrawerHeader>
      <DrawerBody>
        <VStack spacing={4}>
          <Hidden name="notification" value={canEmail ? "Email" : "None"} />
          {canEmail ? (
            <>
              <CustomerContact
                name="customerContact"
                label={t({ message: "To", context: "quote" })}
                customer={quote?.customerId ?? undefined}
                warnIfNoEmail
                onMissingEmailChange={setContactMissingEmail}
              />
              {/* A phone sends with the defaults: nothing to edit (COT-J1). */}
              <div className="flex w-full flex-col gap-4 max-sm:hidden">
                <EmailRecipients
                  name="cc"
                  label={t({ message: "CC", context: "quote" })}
                  type="employee"
                  customerId={quote?.customerId ?? undefined}
                />
                <Input
                  name="subject"
                  label={t({ message: "Subject", context: "quote" })}
                  maxLength={MAX_SUBJECT}
                />
                <TextArea
                  name="message"
                  label={t({ message: "Message", context: "quote" })}
                  rows={7}
                  maxLength={MAX_MESSAGE}
                />
              </div>
              <p className="text-sm text-muted-foreground sm:hidden">
                <Trans context="quote">Default subject and message</Trans>
              </p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              <Trans context="quote">
                Email is not set up, so the quote is approved without sending.
              </Trans>
            </p>
          )}
          <div className="flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2">
            <span className="text-sm">
              <Trans context="quote">Quote PDF</Trans>
            </span>
            <Button variant="secondary" leftIcon={<LuFileText />} asChild>
              <a
                href={path.to.file.quote(quoteId)}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Trans context="quote">View PDF</Trans>
              </a>
            </Button>
          </div>
          {canEmail && digitalQuoteEnabled ? (
            <Boolean
              name="emailOrderOnAcceptance"
              label={t`Send order confirmation`}
              description={t`Emails the sales order to the customer when they accept this quote online.`}
              bordered
            />
          ) : (
            <Hidden name="emailOrderOnAcceptance" value="on" />
          )}
          {blockers.length > 0 ? (
            <QuoteBlockers blockers={blockers} />
          ) : (
            <p className="w-full rounded-md bg-muted px-3 py-2 text-sm">
              <Trans context="quote">Nothing blocks the approval.</Trans>
            </p>
          )}
        </VStack>
      </DrawerBody>
      <DrawerFooter>
        <Button variant="secondary" onClick={onClose}>
          <Trans>Cancel</Trans>
        </Button>
        <Button
          isDisabled={
            isSubmitting ||
            blockers.length > 0 ||
            (canEmail && contactMissingEmail)
          }
          isLoading={isSubmitting}
          type="submit"
        >
          {canEmail ? (
            <Trans context="quote">Approve and send</Trans>
          ) : (
            <Trans context="quote">Approve</Trans>
          )}
        </Button>
      </DrawerFooter>
      <ruleViolations.ViolationModal />
    </ValidatedForm>
  );
};

export default QuoteFinalizeModal;
