// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  Badge,
  Button,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  Spinner
} from "@carbon/react";
import {
  DEFAULT_CURRENCY_DECIMALS,
  formatDate,
  formatMoney,
  formatPercent
} from "@carbon/utils";
import { Trans, useLingui } from "@lingui/react/macro";
import { useEffect } from "react";
import { LuFile } from "react-icons/lu";
import { Link, useFetcher } from "react-router";
import type { loader } from "~/routes/x+/quote+/$quoteId.revisions";
import { path } from "~/utils/path";
import type { RevisionChange } from "../../quotes.tanmax.historial";
import QuoteStatus from "./QuoteStatus";

const money = (value: number | null) =>
  value === null
    ? "—"
    : formatMoney(value, "en-US", "USD", DEFAULT_CURRENCY_DECIMALS);
const date = (value: string | null) =>
  value ? formatDate(value, undefined, "es-MX") : "—";

function Change({ change }: { change: RevisionChange }) {
  const { t } = useLingui();
  const [label, from, to] =
    change.field === "total"
      ? [
          t({ message: "Total", context: "quote" }),
          money(change.from),
          money(change.to)
        ]
      : change.field === "descuentoPct"
        ? [
            t({ message: "Discount", context: "quote" }),
            formatPercent(change.from / 100, "en-US"),
            formatPercent(change.to / 100, "en-US")
          ]
        : [
            t({ message: "Valid until", context: "quote" }),
            date(change.from),
            date(change.to)
          ];
  return (
    <li className="tabular-nums">
      {label}: {from} → {to}
    </li>
  );
}

/** «rev. N»: every revision of the folio and what changed in each (COT-D15). */
export default function QuoteRevisions({
  quoteId,
  open,
  onClose,
  onIssue
}: {
  quoteId: string;
  open: boolean;
  onClose: () => void;
  /** Absent when this quote cannot be revised. */
  onIssue?: () => void;
}) {
  const { t } = useLingui();
  const fetcher = useFetcher<typeof loader>();
  useEffect(() => {
    if (open) fetcher.load(path.to.quoteRevisions(quoteId));
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [open, quoteId]);
  const revisions = fetcher.data?.revisions;

  return (
    <Modal open={open} onOpenChange={(next) => (next ? null : onClose())}>
      <ModalContent size="large">
        <ModalHeader>
          <ModalTitle>
            <Trans context="quote">Revisions</Trans>
          </ModalTitle>
        </ModalHeader>
        <ModalBody>
          {revisions ? (
            <ul className="flex max-h-[60dvh] flex-col divide-y overflow-y-auto">
              {revisions.map((revision) => {
                const number = revision.revisionId;
                return (
                  <li
                    key={revision.id}
                    className="flex flex-col gap-2 py-3 first:pt-0"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        className="font-medium underline-offset-4 hover:underline"
                        to={path.to.quoteDetails(revision.id)}
                        onClick={onClose}
                      >
                        {t({
                          message: `rev. ${number}`,
                          context: "quote"
                        })}
                      </Link>
                      <QuoteStatus
                        status={
                          revision.status as Parameters<
                            typeof QuoteStatus
                          >[0]["status"]
                        }
                      />
                      {revision.id === quoteId ? (
                        <Badge variant="outline">
                          <Trans context="quote">This one</Trans>
                        </Badge>
                      ) : null}
                      <span className="ml-auto font-medium tabular-nums">
                        {money(revision.total)}
                      </span>
                      <Button
                        variant="secondary"
                        leftIcon={<LuFile />}
                        onClick={() =>
                          window.open(
                            path.to.file.quote(revision.id),
                            "_blank",
                            "noopener"
                          )
                        }
                      >
                        <Trans context="quote">PDF</Trans>
                      </Button>
                    </div>
                    <p className="text-sm text-muted-foreground tabular-nums">
                      {date(revision.fecha)} ·{" "}
                      {t({ message: "Valid until", context: "quote" })}{" "}
                      {date(revision.vigencia)}
                    </p>
                    {revision.changes.length > 0 ? (
                      <ul className="text-sm">
                        {revision.changes.map((change) => (
                          <Change key={change.field} change={change} />
                        ))}
                      </ul>
                    ) : revision.revisionId > 0 ? (
                      <p className="text-sm text-muted-foreground">
                        <Trans context="quote">
                          Same total, discount and validity as the one before.
                        </Trans>
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : fetcher.state === "idle" && fetcher.data?.error ? (
            <p role="alert" className="text-sm text-destructive">
              <Trans context="quote">Could not load the revisions.</Trans>
            </p>
          ) : (
            <div className="flex justify-center py-8">
              <Spinner />
            </div>
          )}
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" onClick={onClose}>
            <Trans>Close</Trans>
          </Button>
          {onIssue ? (
            <Button
              onClick={() => {
                onClose();
                onIssue();
              }}
            >
              <Trans context="quote">Issue revision</Trans>
            </Button>
          ) : null}
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
